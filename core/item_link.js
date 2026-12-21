import {appearanceOf} from '../src/appearance.js';
import { formatItem } from '../src/protocol_format.js';
/**
 * core/item_link.js — 物品接管与插件的接线层
 * ============================================================================
 * 三件事：
 *   1) 把 ItemKeeper 装进插件（注入存储 / 事件总线 / 世界盐），不依赖酒馆助手的 eventOn
 *   2) 给 UI 提供 executeAction()：改 stat_data → 写回当前楼 → 返回一行人话
 *   3) 提供只读快照 getSnapshot()：角色页/背包页渲染用
 *
 * 权限边界（来自备忘录 §39.6 / §41.3）：
 *   只写  主角.{背包, 装备, 技能}（增删）、主角.{生命/法力/体力}.上限.额外
 *   只读  等级 / 生命层级 / 五维 / 属性点 / 金钱 / 关系
 *   不碰  *.上限._基础（角色卡脚本独占）、生命层级（按等级强制）
 */

import ItemKeeper from '../src/item-keeper.js';
import { readPartyUnits, relationRoster, skillFields } from './party.js';
let keeper = null;
let MvuRef = null;
let salt = '';
let persist = null;
let getCache = () => ({});
let installed = false;
let lastError = '';
let mvuFrom = '';          // 命中的候选名（window.Mvu / parent.Mvu …），诊断用
let lastSeen = [];         // 最后一次探测看到过哪些候选
let packRef = null;        // () => 当前世界规则包（属性原名、品质、槽位都从这里来）

/** 当前世界规则包；没接就返回 null，调用方各自回落内置刻度。 */
function packNow() {
    try { return typeof packRef === 'function' ? packRef() : null; } catch (_) { return null; }
}

/**
 * 找 MVU。注意这是**时序敏感**的：插件在页面加载时就执行，而 MVU 由角色卡脚本
 * 在进入会话后才注入。1.19 把扩展激活提前到 hooks.activate，于是插件更容易
 * 「先跑一步」，一次查不到就永久放弃 —— 表现为面板一直提示「未检测到 MVU」。
 *
 * 所以这里只负责「查」，能不能查到由调用方用 startMvuWatch() 反复来问。
 */
/** 酒馆助手（TavernHelper）提供了哪些变量 API —— 决定「读不到 Mvu 对象时还能不能走变量退路」。 */
function tavernCaps() {
    const out = {
        has: false, getVariables: false, replaceVariables: false,
        updateVariables: false, insertOrAssign: false, st: false, where: '',
    };
    const pick = (th, label) => {
        if (!th || out.has) return;
        out.has = true;
        out.where = label;
        out.getVariables = typeof th.getVariables === 'function';
        out.replaceVariables = typeof th.replaceVariables === 'function';
        out.updateVariables = typeof th.updateVariables === 'function';
        out.insertOrAssign = typeof th.insertOrAssignVariables === 'function';
    };
    try { pick(window.TavernHelper, 'window.TavernHelper'); } catch (e) { /* noop */ }
    try { if (window.parent && window.parent !== window) pick(window.parent.TavernHelper, 'parent.TavernHelper'); } catch (e) { /* noop */ }
    try { out.st = !!(window.SillyTavern && typeof window.SillyTavern.getContext === 'function'); } catch (e) { /* noop */ }
    return out;
}

/**
 * 扫消息 iframe。
 *
 * 角色卡的状态栏脚本（`[MVU]脚本加载成功` 那条）是跑在**消息 iframe** 里的，
 * 酒馆助手 4.x 默认把 `<script>` 放进 srcdoc iframe 执行。于是 `Mvu` 挂在那个
 * iframe 的 window 上，插件所在的顶层 window 根本看不到 —— 这解释了「卡里 HP 正常、
 * 插件却说没有 MVU」。srcdoc 同源，父页面可以直接拿到 contentWindow。
 */
function scanFrames() {
    const hits = [];
    let total = 0;
    if (typeof document === 'undefined' || !document.querySelectorAll) return { hits, total };
    let frames = [];
    try { frames = Array.prototype.slice.call(document.querySelectorAll('iframe')); } catch (e) { return { hits, total }; }
    total = frames.length;
    const grab = (w, label) => {
        try {
            if (!w) return;
            if (w.Mvu && typeof w.Mvu.getCurrentMvuData === 'function') hits.push({ obj: w.Mvu, label });
        } catch (e) { /* 跨域 */ }
    };
    for (let i = 0; i < frames.length && i < 40; i++) {
        let w = null;
        try { w = frames[i].contentWindow; } catch (e) { continue; }
        grab(w, 'iframe[' + i + '].Mvu');
        // 消息 iframe 里还可能再套一层
        try {
            const sub = (w.document && w.document.querySelectorAll)
                ? Array.prototype.slice.call(w.document.querySelectorAll('iframe')) : [];
            for (let j = 0; j < sub.length && j < 10; j++) {
                let sw = null;
                try { sw = sub[j].contentWindow; } catch (e) { continue; }
                grab(sw, 'iframe[' + i + '][' + j + '].Mvu');
            }
        } catch (e) { /* 跨域 */ }
    }
    return { hits, total };
}

/**
 * 变量 API 适配器：与 Mvu 对象同接口（getCurrentMvuData / replaceCurrentMvuData），
 * 底下走酒馆助手的 getVariables / replaceVariables。只在拿不到 Mvu 对象时才用。
 *
 * 导出是为了单测：这段逻辑决定「到底算不算读到变量」，错了会让下游拿到空壳角色。
 */
export function makeVarAdapter(th, caps) {
    if (!th || !caps.getVariables) return null;
    const opt = { type: 'message', message_id: 'latest' };
    return {
        __woaAdapter: 'tavern-variables',
        getCurrentMvuData() {
            const v = th.getVariables(opt);
            if (!v || typeof v !== 'object') return null;
            const sd = v.stat_data;
            // 只有真的拿到本卡的 stat_data 才算读到。
            // 早期版本在拿不到时返回 { stat_data: {} }，下游 getSnapshot() 只判
            // 「有没有 stat_data」，于是把一个空壳当成「有主角」——面板显示全 0，
            // 开战还能开出一场 0 血的战斗。宁可返回 null，让上层走「没有 MVU」分支。
            if (sd && typeof sd === 'object' && Object.keys(sd).length) return v;
            return null;
        },
        replaceCurrentMvuData(data) {
            if (typeof th.replaceVariables === 'function') return th.replaceVariables(data, opt);
            if (typeof th.updateVariables === 'function') return th.updateVariables(data, opt);
            return undefined;
        },
    };
}

/**
 * 真的能读到变量吗？
 *
 * 「有 getCurrentMvuData 函数」不等于「读得到数据」：手机 TT / 酒馆助手兼容层
 * 上 window.Mvu 常常只是个空壳（对象在、函数在，但返回 null 或空 stat_data）。
 * 旧代码只看函数存在就认定命中，于是既不回落变量 API，也不启动等待 ——
 * 表现出来就是「MVU 命中：window.Mvu」和「未检测到 MVU 变量」同时出现。
 */
function readStatData(mvu) {
    try {
        if (!mvu || typeof mvu.getCurrentMvuData !== 'function') return null;
        const d = mvu.getCurrentMvuData();
        if (!d || typeof d !== 'object') return null;
        const sd = d.stat_data;
        if (!sd || typeof sd !== 'object') return null;
        if (!Object.keys(sd).length) return null;
        return d;
    } catch (_) { return null; }
}

function resolveMvu() {
    const cands = [];
    const emptyHits = [];    // 对象在、但读不到变量的候选（诊断用）
    const push = (obj, label) => { if (obj) cands.push({ obj, label }); };
    try { push(window.Mvu, 'window.Mvu'); } catch (e) { /* 跨域 */ }
    try { if (window.parent && window.parent !== window) push(window.parent.Mvu, 'parent.Mvu'); } catch (e) { /* noop */ }
    try { if (window.top && window.top !== window) push(window.top.Mvu, 'top.Mvu'); } catch (e) { /* noop */ }
    try { push(globalThis.Mvu, 'globalThis.Mvu'); } catch (e) { /* noop */ }
    // 酒馆助手 4.x 可能把它挂在 TavernHelper 命名空间下
    try { push(window.TavernHelper && window.TavernHelper.Mvu, 'TavernHelper.Mvu'); } catch (e) { /* noop */ }
    try { push(window.parent && window.parent.TavernHelper && window.parent.TavernHelper.Mvu, 'parent.TavernHelper.Mvu'); } catch (e) { /* noop */ }
    // 下面几个只用于诊断：它们存在与否决定「读不到 MVU 时还能不能走变量 API 的退路」。
    try { push(window.MVU, 'window.MVU'); } catch (e) { /* noop */ }
    try { push(window.TavernHelper, 'TavernHelper'); } catch (e) { /* noop */ }
    try { push(window.parent && window.parent.TavernHelper, 'parent.TavernHelper'); } catch (e) { /* noop */ }

    // 诊断信息一律带上：命中路径也要能看出「酒馆助手有没有 API」
    const caps = tavernCaps();
    const seen = cands.map(x => x.label);

    for (let i = 0; i < cands.length; i++) {
        const c = cands[i];
        if (!c.obj || typeof c.obj.getCurrentMvuData !== 'function') continue;
        if (readStatData(c.obj)) return { mvu: c.obj, from: c.label, seen, caps, emptyHits };
        emptyHits.push(c.label);
    }

    // 第二层：消息 iframe（同样要能读到数据才算命中）
    const fr = scanFrames();
    for (const h of (fr.hits || [])) {
        if (readStatData(h.obj)) return { mvu: h.obj, from: h.label, seen, frames: fr, caps, emptyHits };
        emptyHits.push(h.label);
    }

    // 第三层：酒馆助手的变量 API 适配器
    let th = null;
    try { th = window.TavernHelper || (window.parent && window.parent.TavernHelper) || null; } catch (e) { th = null; }
    const adapter = makeVarAdapter(th, caps);
    if (adapter) {
        return { mvu: adapter, from: 'tavern-variables', seen, frames: fr, caps, adapted: true, emptyHits };
    }

    // 没找到也把「看到过哪些候选」带回去，方便诊断
    return { mvu: null, from: '', seen, frames: fr, caps, emptyHits };
}

/** 诊断用：当前能看到的 MVU 候选与最终命中。 */
export function probeMvu() {
    const r = resolveMvu();
    const fr = r.frames || { hits: [], total: 0 };
    const apiKeys = ['getVariables', 'replaceVariables', 'updateVariables', 'insertOrAssign'];
    return {
        hit: r.from || null,
        seen: r.seen || [],
        // 对象在但读不到变量：面板要能把这句话显示出来，否则只会看到「没检测到」
        emptyHits: r.emptyHits || [],
        frames: fr.total,
        frameHits: fr.hits.length,
        adapted: !!r.adapted,
        th: r.caps ? (r.caps.has ? ('有 · ' + r.caps.where) : '无') : '未探测',
        thApi: r.caps ? (apiKeys.filter(k => r.caps[k]).join('/') || '无') : '未探测',
    };
}

/* ---------------------------------------------------------------- MVU 等待 */

let watchTimer = null;
let watchCount = 0;

/**
 * MVU 由角色卡脚本在进入会话后才注入，而插件在页面加载时就跑完了。
 * 所以「查一次查不到就永久放弃」是错的 —— 1.19 把扩展激活提前后尤其明显。
 *
 * 这里轮询等待：发现 MVU 就停表并回调，让调用方补装物品 / 生产 / 战斗。
 *
 * @param {(from:string)=>void} onReady
 * @param {object} [opts] { intervalMs=1500, maxTries=40 }
 */
export function startMvuWatch(onReady, opts = {}) {
    if (watchTimer) return { ok: true, already: true };
    const intervalMs = Math.max(500, Number(opts.intervalMs) || 1500);
    const maxTries = Math.max(1, Number(opts.maxTries) || 40);   // 40 × 1.5s ≈ 1 分钟

    watchCount = 0;

    const tick = () => {
        watchCount += 1;
        const r = resolveMvu();
        // 与 installItemLink 同一把尺子：必须真的读得到 stat_data 才算就绪。
        // 空壳 Mvu 命中时不触发回调，继续等，避免每 1.5 秒白装一次。
        if (r.mvu && readStatData(r.mvu)) {
            stopMvuWatch();
            mvuFrom = r.from || '';
            console.info('[WOA] 检测到 MVU（' + mvuFrom + '），补装物品与生产');
            try { if (onReady) onReady(mvuFrom); } catch (e) { console.warn('[WOA] MVU 就绪回调失败', e); }
            return;
        }
        lastSeen = r.seen || [];
        if (watchCount >= maxTries) {
            stopMvuWatch();
            console.info('[WOA] 等待 MVU 超时（' + maxTries + ' 次），物品与生产保持关闭。'
                + (lastSeen.length ? '探测到的候选：' + lastSeen.join(' / ') : '一个候选都没看到'));
        }
    };

    watchTimer = setInterval(tick, intervalMs);
    tick();   // 已就绪就别等这一拍
    return { ok: true, intervalMs, maxTries };
}

export function stopMvuWatch() {
    if (watchTimer) { clearInterval(watchTimer); watchTimer = null; }
}

/**
 * 切换聊天时把物品接线彻底复位。
 * keeper 的 store/salt 都是闭包在第一次挂载时的，换聊天不重装就会继续读写
 * 上一个聊天的存档；全局单例标记也要一起清，否则 ItemKeeper.install 会
 * 直接把旧 keeper 还回来。
 */
export function resetItemLink() {
    stopMvuWatch();
    installed = false;
    keeper = null;
    MvuRef = null;
    persist = null;
    getCache = () => ({});
    salt = '';
    packRef = null;
    lastError = '';
    mvuFrom = '';
    lastSeen = [];
    try {
        delete globalThis.__WOA_ITEM_KEEPER_INSTALLED__;
        delete globalThis.__WOA_ITEM_KEEPER__;
    } catch (_) { /* noop */ }
    return { ok: true };
}

export function getMvuWatchDiag() {
    return { watching: !!watchTimer, tries: watchCount, from: mvuFrom, seen: lastSeen.slice() };
}

/**
 * @param {object} deps
 *   bus       宿主事件总线（st_adapter 探测出来的 eventSource）
 *   load()    同步返回上次存档（可为 {}）—— 用来恢复 archived 标记
 *   save(v)   异步落盘
 *   getSalt() 返回世界盐（一般用角色名+卡版本）
 */
export function installItemLink(deps = {}) {
    if (installed) return { ok: true, already: true, keeper };
    const probe = resolveMvu();
    MvuRef = deps.Mvu || probe.mvu;
    mvuFrom = deps.Mvu ? 'injected' : (probe.from || '');
    lastSeen = probe.seen || [];
    if (!MvuRef) {
        lastError = 'no-mvu';
        return { ok: false, reason: 'no-mvu', seen: lastSeen, emptyHits: probe.emptyHits || [] };
    }
    // 找到了对象、但读不到变量 → 视为「还没就绪」，不能当成成功挂载。
    // 否则面板会一直是空角色，而且因为 installed 已置位，等待也不会再启动。
    if (!readStatData(MvuRef)) {
        lastError = 'no-data';
        MvuRef = null;
        mvuFrom = '';
        return { ok: false, reason: 'no-data', seen: lastSeen, emptyHits: probe.emptyHits || [] };
    }

    let cache = {};
    getCache = () => cache;
    try { cache = (typeof deps.load === 'function' ? deps.load() : {}) || {}; } catch (e) { cache = {}; }
    persist = typeof deps.save === 'function' ? deps.save : null;
    salt = (typeof deps.getSalt === 'function' ? deps.getSalt() : '') || '';
    // 传函数不传快照：玩家重新解析世界规则后，属性名 / 品质立刻跟着变。
    packRef = typeof deps.getPack === 'function' ? deps.getPack : null;

    keeper = ItemKeeper.install({
        Mvu: MvuRef,
        eventOn: typeof deps.eventOn === 'function' ? deps.eventOn : undefined,
        bus: deps.bus,
        salt,
        debug: !!deps.debug,
        // 世界规则包：传函数而不是快照，玩家重新解析规则后不必重装 keeper。
        // 不传时 item-keeper 内部退回内置的命定之诗刻度。
        pack: typeof deps.getPack === 'function' ? deps.getPack : deps.pack,
        // 协议反查用：当前世界编译出的 term/alias；没有就只用内置 61 条名称。
        // 内存缓存 + 异步落盘：数值本身由确定性种子决定，丢了也能从 stat_data 重算，
        // 持久化只为记住 archived / uid，所以不必强一致。
        store: {
            get: () => cache,
            set: (v) => { cache = v; try { persist && persist(v); } catch (e) {} },
        },
        onReconcile: typeof deps.onReconcile === 'function' ? deps.onReconcile : undefined,
    });

    installed = !!keeper;
    if (!keeper) { lastError = 'install-failed'; return { ok: false, reason: 'install-failed' }; }
    return { ok: true, keeper, mode: globalThis.__WOA_ITEM_KEEPER_MODE__ };
}

/** 当前是否能操作（Mvu 可用 + keeper 已装）。 */
export function isReady() {
    return !!(keeper && MvuRef);
}

function currentData() {
    if (!MvuRef) return null;
    try { return MvuRef.getCurrentMvuData(); } catch (e) { return null; }
}

function itemsOf(data) {
    try { return keeper.reconcile(data.stat_data).items; } catch (e) { return {}; }
}

/**
 * 执行一次界面动作：先改数据，再让调用方决定要不要告诉 AI。
 * @returns {{ok:boolean, summary?:string, reason?:string}}
 */
export async function executeAction(act) {
    if (!isReady()) return { ok: false, reason: 'not-ready' };
    const data = currentData();
    if (!data || !data.stat_data) return { ok: false, reason: 'no-data' };

    const items = itemsOf(data);
    let res = null;
    try {
        switch (act.kind) {
            case 'equip':
                res = ItemKeeper.equipItem(data.stat_data, items, act.name, act.position);
                break;
            case 'unequip':
                res = ItemKeeper.unequipItem(data.stat_data, items, act.name);
                break;
            case 'use':
                res = ItemKeeper.useItem(data.stat_data, items, act.name, act.times);
                break;
            case 'attr':
                res = ItemKeeper.addAttrPoint(data.stat_data, act.attr, act.points);
                break;
            default:
                return { ok: false, reason: 'unknown-kind' };
        }
    } catch (e) {
        console.error('[WOA] 动作执行异常', act, e);
        return { ok: false, reason: 'exception', error: String(e && e.message || e) };
    }

    if (!res || res.ok === false) return res || { ok: false, reason: 'no-result' };

    // 写回当前楼 → 状态栏（角色卡自带的那套）立刻重渲染
    try {
        if (typeof MvuRef.replaceCurrentMvuData === 'function') await MvuRef.replaceCurrentMvuData(data);
    } catch (e) {
        return { ok:false, reason:'write_failed', summary:'变量写回失败，请刷新后核对装备。' };
    }

    return { ok: true, summary: ItemKeeper.describeAction({ kind: act.kind, ...res }), detail: res };
}

/**
 * 收战结算：把本场用掉的消耗品从背包扣掉。
 * 只扣数量、不结算治疗/回蓝 —— 战斗里已经按卡面数值算过一次，
 * 这里再算就是双份；战斗结束时生命值本来也会整块写回。
 */
export function consumeByName(names) {
    if (!isReady()) return { ok: false, reason: 'not-ready' };
    const data = currentData();
    if (!data || !data.stat_data) return { ok: false, reason: 'no-data' };
    const items = itemsOf(data);
    const done = [];
    (Array.isArray(names) ? names : []).forEach((n) => {
        try {
            const r = ItemKeeper.useItem(data.stat_data, items, n, 1, { silent: true });
            if (r && r.ok) done.push(n);
        } catch (_) { /* noop */ }
    });
    if (done.length) {
        try {
            if (typeof MvuRef.replaceCurrentMvuData === 'function') MvuRef.replaceCurrentMvuData(data);
        } catch (e) { console.warn('[WOA] 消耗品写回失败', e); }
    }
    return { ok: true, consumed: done.length };
}

/**
 * 只读快照：给角色页 / 背包页。
 * 返回的都是「派生后的视图」，不含原始 stat_data 引用。
 */
export function selectCompanion(name,enabled) {
    if (!isReady() || !relationRoster(currentData()?.stat_data).some(r=>r.name===name)) return false;
    const cache=getCache();
    cache.companions={...cache.companions,[name]:!!enabled};
    persist?.(cache);
    return true;
}

export function getSnapshot() {
    if (!isReady()) return null;
    const data = currentData();
    if (!data || !data.stat_data) return null;
    let rec = { items: {} };
    try { rec = keeper.reconcile(data.stat_data); } catch (e) {}
    return buildSnapshot(data, rec);
}

// 只在查看档案时派生。独立的物品记录不进入主角仓库，也不写回关系变量。
export function companionSnapshot(name) {
    if (!name || !isReady()) return null;
    const rel = currentData()?.stat_data?.关系列表;
    if (!rel || !Object.prototype.hasOwnProperty.call(rel,name) || !rel[name]) return null;
    const member = JSON.parse(JSON.stringify(rel[name]));
    const data = {stat_data:{主角:{...member,姓名:name}}};
    const local = ItemKeeper.createKeeper({random:false, pack:packNow});
    const view = buildSnapshot(data, local.reconcile(data.stat_data), true);
    view.hero.name = name;
    view.presence = member.在场===true?'在场':member.在场===false?'离场':'在场未知';
    view.bonded = member.命定契约===true;
    return view;
}

function buildSnapshot(data, rec, companion=false) {
    const items = rec.items || {};
    const d = ItemKeeper.derive(data.stat_data, items, packNow());

    const view = (list, bucket) => list
        .filter(n => items[bucket + ':' + n] && !items[bucket + ':' + n].archived)
        .map(n => {
            const it = items[bucket + ':' + n];
            return {
                name: n,
                slot: it.slot,
                position: it.fields?.位置 || it.fields?.position || it.position || '',
                ...(bucket==='skill' ? skillFields(buckets.skill[n]) : {}),
                quality: it.quality,
                unique: !!it.unique,
                count: it.count,
                base: it.base,
                bonus: it.bonus,
                mods: it.mods,
                effects: it.effects,
                // v1.10 词条：战斗只认这一份（id + lv）
                lex: Array.isArray(it.lex) ? it.lex : [],
                // 协议格式的展示字段（基础条目 + 效果行），由引擎渲染，UI 只负责画
                proto: formatItem(it),
                parsed: it.parsed !== false,
                raw: it.raw || '',
                // 卡里写的原文：类型 / 标签 / 描述 / 效果文本。
                // 卡面与物品详情要靠它们，不带着就只能显示品质和随机词条。
                type: it.type || '',
                tags: Array.isArray(it.tags) ? it.tags : [],
                desc: it.desc || '',
                effectText: it.effectText || '',
                fields: it.fields || null,
            };
        });

    const buckets = ItemKeeper.readBuckets(data.stat_data);
    const _keys = Object.keys(data.stat_data || {});
    // 第一个键不一定是谁（常见是「事件」），按特征挑主角
    const _heroKey = _keys.find(k => /主角|玩家|用户|主控|hero|main/i.test(k))
        || _keys.find(k => { const v = data.stat_data[k]; return v && (v['背包'] || v['生命值'] || v['装备']); })
        || _keys[0] || '';
    const heroName = ItemKeeper.discover(data.stat_data)?.heroKey || _heroKey;
    const source = data.stat_data[heroName] || {};
    const labels = v => [v].flat().filter(x=>typeof x==='string' && x);
    d.appearance = appearanceOf(source);
    d.race = String(source.种族 || '');
    d.classes = labels(source.职业);
    d.identities = labels(source.身份);

    return {
        hero: d,
        heroName,
        bag: view(Object.keys(buckets.bag), 'bag'),
        equip: view(Object.keys(buckets.equip), 'equip'),
        skills: view(Object.keys(buckets.skill), 'skill'),
        // 消耗品 → 战斗卡（卡池用）：治疗/回蓝能抠出来的才进来
        items: ItemKeeper.consumableCards(data.stat_data, items),
        pools: readPools(data.stat_data),
        effects: readEffects(data.stat_data),
        discovered: ItemKeeper.discover(data.stat_data),
        // 队伍成员（v2.17）：战斗里这些人的数值必须与状态栏一致，所以从 MVU 读，
        // 不交给正文 AI 现编。读不到就是空数组。
        roster: companion ? [] : relationRoster(data.stat_data,getCache().companions),
        party: companion ? [] : readParty(data.stat_data, d),
    };
}

/** 队伍读取的兜底包装：任何异常都当「没有队伍」，绝不让角色页整页崩掉。 */
function readParty(statData, hero) {
    try {
        return readPartyUnits(statData, packNow(), { choices: getCache().companions, exclude: [(hero && hero.name) || ''] });
    } catch (_) { return []; }
}

/** 当前值 / 上限：角色页三条血条用。字段名照抄卡（生命值 / 法力值 / 体力值）。 */
function readPools(statData) {
    // 角色层用结构发现的结果，不再写死「主角 / 角色」——
    // 换一张把角色叫「玩家信息 / 角色数据」的卡，这里以前会读出三条 0。
    let hero = {};
    try {
        const d = ItemKeeper.discover(statData || {});
        if (d && d.heroKey) hero = (statData && statData[d.heroKey]) || {};
    } catch (_) { hero = {}; }
    if (!hero || typeof hero !== 'object') hero = {};

    const KEYS = {
        HP: ['生命值', '生命', '血量', 'HP', 'hp'],
        MP: ['法力值', '法力', '魔力', '灵力', 'MP', 'mp'],
        SP: ['体力值', '体力', '精力', '耐力', 'SP', 'sp'],
    };
    const pick = (label) => {
        const keys = KEYS[label] || [label];
        let o = {};
        for (let i = 0; i < keys.length; i++) {
            const v = hero[keys[i]];
            if (v && typeof v === 'object') { o = v; break; }
        }
        const up = o['上限'] || {};
        const max = Number(up['_基础'] || 0) + Number(up['额外'] || 0);
        return {
            label,
            cur: Number(o['当前'] != null ? o['当前'] : max),
            max,
            extra: Number(up['额外'] || 0),
        };
    };
    return { hp: pick('HP'), mp: pick('MP'), sp: pick('SP') };
}

/** 卡内状态效果 → 数组；角色页只展示，不写回。 */
function readEffects(statData) {
    try {
        const d = ItemKeeper.discover(statData || {});
        const hero = (d && d.heroKey && statData[d.heroKey]) || {};
        const raw = hero['状态效果'];
        if (Array.isArray(raw)) return raw.slice();
        if (!raw || typeof raw !== 'object') return [];
        return Object.keys(raw).map((name) => {
            const v = raw[name] || {};
            return {
                name,
                type: String(v['类型'] || ''),
                effect: String(v['效果'] || ''),
                stacks: Number(v['层数'] || 1),
                remain: String(v['剩余时间'] || ''),
                source: String(v['来源'] || ''),
            };
        });
    } catch (_) { return []; }
}

/** 手动重建（切聊天 / 导入旧档 / 宿主没给事件时兜底）。 */
export function resync() {
    if (!isReady()) return null;
    const data = currentData();
    if (!data || !data.stat_data) return null;
    try { return keeper.reconcile(data.stat_data); } catch (e) { return null; }
}

export function getItemLinkDiag() {
    return {
        installed,
        ready: isReady(),
        salt,
        mode: globalThis.__WOA_ITEM_KEEPER_MODE__ || '',
        lastError,
    };
}

/** 给生产系统用：拿到已安装的 keeper（forge / reconcile / 读桶）。 */
export function getKeeper() { return keeper; }

/**
 * 当前卡把「角色层」放在哪个字段上（主角 / 角色 / 角色数据 / player…）。
 * 战斗收战写回、资源池读取都需要它 —— 写死「主角」在换卡时会静默失效。
 */
export function heroKeyOf(statData) {
    try {
        const d = ItemKeeper.discover(statData || {});
        return (d && d.heroKey) || null;
    } catch (_) { return null; }
}

/** 给生产系统用：拿到 Mvu 引用，避免重复探测。 */
export function getMvu() { return MvuRef; }
