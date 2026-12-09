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

let keeper = null;
let MvuRef = null;
let salt = '';
let persist = null;
let installed = false;
let lastError = '';
let mvuFrom = '';          // 命中的候选名（window.Mvu / parent.Mvu …），诊断用
let lastSeen = [];         // 最后一次探测看到过哪些候选

/**
 * 找 MVU。注意这是**时序敏感**的：插件在页面加载时就执行，而 MVU 由角色卡脚本
 * 在进入会话后才注入。1.19 把扩展激活提前到 hooks.activate，于是插件更容易
 * 「先跑一步」，一次查不到就永久放弃 —— 表现为面板一直提示「未检测到 MVU」。
 *
 * 所以这里只负责「查」，能不能查到由调用方用 startMvuWatch() 反复来问。
 */
function resolveMvu() {
    const cands = [];
    const push = (obj, label) => { if (obj) cands.push({ obj, label }); };
    try { push(window.Mvu, 'window.Mvu'); } catch (e) { /* 跨域 */ }
    try { if (window.parent && window.parent !== window) push(window.parent.Mvu, 'parent.Mvu'); } catch (e) { /* noop */ }
    try { if (window.top && window.top !== window) push(window.top.Mvu, 'top.Mvu'); } catch (e) { /* noop */ }
    try { push(globalThis.Mvu, 'globalThis.Mvu'); } catch (e) { /* noop */ }
    // 酒馆助手 4.x 可能把它挂在 TavernHelper 命名空间下
    try { push(window.TavernHelper && window.TavernHelper.Mvu, 'TavernHelper.Mvu'); } catch (e) { /* noop */ }
    try { push(window.parent && window.parent.TavernHelper && window.parent.TavernHelper.Mvu, 'parent.TavernHelper.Mvu'); } catch (e) { /* noop */ }
    // 下面几个只用于诊断：它们存在与否决定「读不到 MVU 时还能不能走变量 API 的退路」。
    // 没有 getCurrentMvuData，所以不会被选中，但会出现在 seen 里。
    try { push(window.MVU, 'window.MVU'); } catch (e) { /* noop */ }
    try { push(window.TavernHelper, 'TavernHelper'); } catch (e) { /* noop */ }
    try { push(window.parent && window.parent.TavernHelper, 'parent.TavernHelper'); } catch (e) { /* noop */ }

    for (let i = 0; i < cands.length; i++) {
        const c = cands[i];
        if (c.obj && typeof c.obj.getCurrentMvuData === 'function') return { mvu: c.obj, from: c.label };
    }
    // 没找到也把「看到过哪些候选」带回去，方便诊断
    return { mvu: null, from: '', seen: cands.map(c => c.label) };
}

/** 诊断用：当前能看到的 MVU 候选与最终命中。 */
export function probeMvu() {
    const r = resolveMvu();
    return { hit: r.from || null, seen: r.seen || [] };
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
        if (r.mvu) {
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
        return { ok: false, reason: 'no-mvu', seen: lastSeen };
    }

    let cache = {};
    try { cache = (typeof deps.load === 'function' ? deps.load() : {}) || {}; } catch (e) { cache = {}; }
    persist = typeof deps.save === 'function' ? deps.save : null;
    salt = (typeof deps.getSalt === 'function' ? deps.getSalt() : '') || '';

    keeper = ItemKeeper.install({
        Mvu: MvuRef,
        eventOn: typeof deps.eventOn === 'function' ? deps.eventOn : undefined,
        bus: deps.bus,
        salt,
        debug: !!deps.debug,
        // 世界规则包：传函数而不是快照，玩家重新解析规则后不必重装 keeper。
        // 不传时 item-keeper 内部退回内置的命定之诗刻度。
        pack: typeof deps.getPack === 'function' ? deps.getPack : deps.pack,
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
        if (typeof MvuRef.replaceCurrentMvuData === 'function') MvuRef.replaceCurrentMvuData(data);
    } catch (e) {
        console.warn('[WOA] 写回 stat_data 失败（数据已在内存中生效，下一轮由 MVU 落盘）', e);
    }

    return { ok: true, summary: ItemKeeper.describeAction({ kind: act.kind, ...res }), detail: res };
}

/**
 * 只读快照：给角色页 / 背包页。
 * 返回的都是「派生后的视图」，不含原始 stat_data 引用。
 */
export function getSnapshot() {
    if (!isReady()) return null;
    const data = currentData();
    if (!data || !data.stat_data) return null;
    let rec = { items: {} };
    try { rec = keeper.reconcile(data.stat_data); } catch (e) {}
    const items = rec.items || {};
    const d = ItemKeeper.derive(data.stat_data, items);

    const view = (list, bucket) => list
        .filter(n => items[bucket + ':' + n] && !items[bucket + ':' + n].archived)
        .map(n => {
            const it = items[bucket + ':' + n];
            return {
                name: n,
                slot: it.slot,
                quality: it.quality,
                unique: !!it.unique,
                count: it.count,
                base: it.base,
                bonus: it.bonus,
                mods: it.mods,
                effects: it.effects,
                parsed: it.parsed !== false,
                raw: it.raw || '',
            };
        });

    const buckets = ItemKeeper.readBuckets(data.stat_data);
    return {
        hero: d,
        bag: view(Object.keys(buckets.bag), 'bag'),
        equip: view(Object.keys(buckets.equip), 'equip'),
        skills: view(Object.keys(buckets.skill), 'skill'),
        pools: readPools(data.stat_data),
        discovered: ItemKeeper.discover(data.stat_data),
    };
}

/** 当前值 / 上限：角色页三条血条用。字段名照抄卡（生命值 / 法力值 / 体力值）。 */
function readPools(statData) {
    const hero = (statData && statData['主角']) || (statData && statData['角色']) || {};
    const pick = (key, label) => {
        const o = hero[key] || {};
        const up = o['上限'] || {};
        const max = Number(up['_基础'] || 0) + Number(up['额外'] || 0);
        return {
            label,
            cur: Number(o['当前'] != null ? o['当前'] : max),
            max,
            extra: Number(up['额外'] || 0),
        };
    };
    return { hp: pick('生命值', 'HP'), mp: pick('法力值', 'MP'), sp: pick('体力值', 'SP') };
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

/** 给生产系统用：拿到 Mvu 引用，避免重复探测。 */
export function getMvu() { return MvuRef; }
