/**
 * core/craft_link.js — 生产系统与插件的接线层
 * ============================================================================
 * 把 src/craft-keeper.js（纯计算）接到真实存档上：
 *
 *   1) 读 stat_data → 收集「修正值」：装备、背包奇物、被动技能、勾选的主动技能
 *   2) 校验材料（在不在背包、品质够不够、数量够不够）与资源（HP/MP/SP）
 *   3) Craft.craft() 掷骰判定 → 成功/精益求精/失败/大失败
 *   4) 扣材料 + 扣资源（含技能消耗）
 *   5) 新配方 → keeper.forge() 生成品质原型 → 写入背包
 *      老配方 → 直接复用配方快照（一模一样，不重掷）
 *   6) 落盘配方 → 写回当前楼 → 状态栏立刻刷新
 *   7) 把「发生了什么」交给 core/injector.js，等玩家发送后贴在他那句话后面
 *
 * 权限边界同 item_link：只写 主角.{背包,装备,技能,生命值.当前,法力值.当前,体力值.当前}
 * 与插件私有存储。五维、等级、经验、金钱一律只读。
 */

import Craft from '../src/craft-keeper.js';
import ItemKeeper from '../src/item-keeper.js';
import { professionSources, sceneContext } from '../src/craft-rules.js';
import { queueSection } from './injector.js';

let MvuRef = null;
let keeper = null;
let packRef = null;        // () => 世界规则包：属性原名要从卡里来，不能写死五维
let persist = null;
let loadRecipes = null;
let salt = '';
let installed = false;
let lastError = '';
let reportMode = 'queue';   // 'queue'（默认，贴到玩家消息后） | 'none'

const RECIPE_BAG = 'craftrecipes';

/* ------------------------------------------------------------------ 安装 */

export function installCraftLink(deps = {}) {
    if (installed) return { ok: true, already: true };
    MvuRef = deps.Mvu || null;
    keeper = deps.keeper || null;
    persist = typeof deps.save === 'function' ? deps.save : null;
    loadRecipes = typeof deps.load === 'function' ? deps.load : null;
    salt = deps.salt || '';
    packRef = typeof deps.getPack === 'function' ? deps.getPack : null;
    reportMode = deps.reportMode || 'queue';
    if (!MvuRef) { lastError = 'no-mvu'; return { ok: false, reason: 'no-mvu' }; }
    if (!keeper) { lastError = 'no-keeper'; return { ok: false, reason: 'no-keeper' }; }
    installed = true;
    restoreCrafted();
    return { ok: true };
}

/**
 * 重开存档后，把配方里的产物快照重新登记给 item-keeper。
 * 否则做成攻 176 的剑，下次进游戏会被按名字哈希重算成 150。
 */
function restoreCrafted() {
    const map = allRecipes();
    Object.keys(map).forEach(k => {
        const r = map[k];
        const out = r && r.output;
        if (!out || out.base === undefined) return;
        try {
            ItemKeeper.registerCrafted({
                name: out.name, quality: out.quality, slot: out.slot,
                base: out.base, mods: out.mods, effects: out.effects,
            });
        } catch (e) { /* noop */ }
    });
}

export function isCraftReady() { return !!(installed && MvuRef && keeper); }

/** 切聊天时复位生产接线：配方/产物快照不能跨聊天复用。 */
export function resetCraftLink() {
    installed = false;
    MvuRef = null;
    keeper = null;
    persist = null;
    loadRecipes = null;
    salt = '';
    lastError = '';
    reportMode = 'queue';
    try { ItemKeeper.forgetCrafted(); } catch (_) { /* noop */ }
    return { ok: true };
}

export function setCraftReportMode(mode) {
    if (['queue', 'none'].indexOf(mode) >= 0) reportMode = mode;
    return reportMode;
}

/* ------------------------------------------------------------ 存档与配方 */

function currentData() {
    try { return MvuRef.getCurrentMvuData(); } catch (e) { return null; }
}

function allRecipes() {
    try { return (loadRecipes && loadRecipes()) || {}; } catch (e) { return {}; }
}

function saveRecipes(map) {
    try { persist && persist(map); } catch (e) { /* noop */ }
}

export function listRecipes() {
    const map = allRecipes();
    return Object.keys(map).map(k => {
        const r = map[k];
        return {
            key: k,
            name: (r.output && r.output.name) || (r.spec && r.spec.name) || '',
            quality: (r.output && r.output.quality) || (r.spec && r.spec.quality) || '',
            type: r.type || '',
            industry: (r.spec && r.spec.industry) || '',
            uses: r.uses || 0,
            lastGrade: r.lastGrade || '',
            createdAt: r.createdAt || 0,
        };
    }).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export function getRecipe(key) { return allRecipes()[key] || null; }

export function deleteRecipe(key) {
    const map = allRecipes();
    if (!map[key]) return { ok: false, reason: 'not-found' };
    delete map[key];
    saveRecipes(map);
    return { ok: true };
}

/* ------------------------------------------------------------ 资源与修正 */

const RES_KEYS = {
    hp: ['生命值', '生命', 'HP', 'hp', '血量', '生命值当前'],
    mp: ['法力值', '法力', 'MP', 'mp', '魔力值', '魔力', '法力值当前'],
    sp: ['体力值', '体力', 'SP', 'sp', '耐力', '体力值当前'],
};

function heroOf(statData) {
    try {
        const d = ItemKeeper.discover(statData);
        if (d && d.heroKey && statData[d.heroKey]) return statData[d.heroKey];
    } catch (e) { /* noop */ }
    return statData['主角'] || {};
}

/** 当前 HP/MP/SP：与角色页状态栏同一套字段，优先读当前值，缺当前时退上限。 */
function poolsOf(hero) {
    const keys = {
        hp: ['生命值', '生命', '血量', 'HP', 'hp'],
        mp: ['法力值', '法力', '魔力', '魔力值', 'MP', 'mp'],
        sp: ['体力值', '体力', '精力', '耐力', 'SP', 'sp'],
    };
    const out = { hp: 0, mp: 0, sp: 0 };
    ['hp', 'mp', 'sp'].forEach(k => {
        let o = null;
        for (const key of keys[k]) {
            const v = hero && hero[key];
            if (v && typeof v === 'object') { o = v; break; }
            if (typeof v === 'number') { out[k] = v; return; }
        }
        if (!o) {
            const direct = hero && (hero['当前' + k.toUpperCase()] ?? hero[k.toUpperCase()]);
            if (direct != null) out[k] = Number(direct) || 0;
            return;
        }
        const up = o['上限'] || {};
        const max = Number(up['_基础'] || 0) + Number(up['额外'] || 0);
        const cur = o['当前'] ?? o['当前值'] ?? o['现值'];
        out[k] = Number(cur != null ? cur : max) || 0;
    });
    return out;
}

function spendPool(hero, k, amount) {
    if (!amount) return;
    for (const key of RES_KEYS[k]) {
        const v = hero[key];
        if (v && typeof v === 'object') {
            const cur = Number(v['当前'] ?? 0) || 0;
            v['当前'] = Math.max(0, cur - amount);
            return;
        }
        if (typeof v === 'number') { hero[key] = Math.max(0, v - amount); return; }
    }
}

function recOf(recs, bucket, name) {
    if (!recs) return null;
    return recs[bucket + ':' + name] || null;
}

/**
 * 收集所有「非装备也生效」的修正来源。
 *   - 装备栏全部
 *   - 背包全部（骰子、护符这类奇物，不穿也生效；材料/消耗品自然没有词条）
 *   - 技能：被动常驻；主动只算玩家本轮勾选的
 */
function buildSources(statData, recs, useSkills) {
    const buckets = ItemKeeper.readBuckets(statData);
    const sources = [];

    Object.keys(buckets.equip || {}).forEach(n => {
        sources.push({ name: n, bucket: 'equip', item: buckets.equip[n], rec: recOf(recs, 'equip', n) });
    });
    Object.keys(buckets.bag || {}).forEach(n => {
        const item = buckets.bag[n];
        const rec = recOf(recs, 'bag', n);
        // 背包里也有「必须穿上才生效」的东西：武器和护甲躺着不算。
        // 其余（骰子、护符这类奇物，以及材料）不装备也生效——用户明确要求算上。
        // 注意：卡里的物品名是 map 的 key，条目本身没有「名称」字段，判槽位时要补上。
        let slot = (rec && rec.slot) || '';
        if (!slot) {
            try { slot = ItemKeeper.slotOf(Object.assign({ 名称: n }, item), 'bag'); } catch (e) { slot = ''; }
        }
        if (slot === 'weapon' || slot === 'armor') return;
        sources.push({ name: n, bucket: 'bag', item, rec });
    });

    const skills = {};
    Object.keys(buckets.skill || {}).forEach(n => {
        skills[n] = Object.assign({}, buckets.skill[n], { __rec: recOf(recs, 'skill', n) });
    });
    return { sources, skills, buckets };
}

/* ------------------------------------------------------------ 材料校验 */

function normName(s) { return String(s || '').replace(/\s+/g, '').trim(); }

/** 在背包里找一种材料：先精确，再去空格，最后前缀包含。 */
function findInBag(bag, name) {
    if (!bag) return null;
    const n = normName(name);
    if (Object.prototype.hasOwnProperty.call(bag, name)) return { field: name, item: bag[name] };
    const keys = Object.keys(bag);
    for (const k of keys) {
        if (normName(k) === n) return { field: k, item: bag[k] };
    }
    for (const k of keys) {
        const nk = normName(k);
        if (nk && n && (nk.indexOf(n) >= 0 || n.indexOf(nk) >= 0)) return { field: k, item: bag[k] };
    }
    return null;
}

function qIdx(q) {
    const i = Craft.QUALITY_ORDER.indexOf(String(q || '').trim());
    return i < 0 ? 1 : i + 1;
}

/* -------------------------------------------------------------- 上下文 */

/**
 * 装配一次检定的完整上下文：五维、层级、修正值、技能、资源。
 * @returns {object} { attrs, tier, level, mods, sources, skills, plan, pools, buckets, items }
 */
function buildContext(statData, useSkills) {
    const buckets = ItemKeeper.readBuckets(statData);
    let items = {};
    try { items = keeper.reconcile(statData).items || {}; } catch (e) { items = {}; }

    const pack = (function () { try { return typeof packRef === 'function' ? packRef() : null; } catch (_) { return null; } })();
    let hero = {};
    try { hero = ItemKeeper.derive(statData, items, pack); } catch (e) { hero = {}; }

    // 属性名用卡里的原词（修仙是根骨/悟性/神识），写死五维会让换卡后的检定恒为 0
    const attrNames = (pack && Array.isArray(pack.attrs) && pack.attrs.length)
        ? pack.attrs : ['力量', '敏捷', '体质', '智力', '精神'];
    const attrs = {};
    attrNames.forEach(n => { attrs[n] = 0; });
    Object.assign(attrs, hero.attrs || {});
    // derive().tierIndex 是 0-based 数组下标（0=一层），骰池要的是 1-7
    const tier = Math.max(1, Math.min(7, Number(hero.tierIndex || 0) + 1));

    const heroObj = heroOf(statData);
    const pools = poolsOf(heroObj);

    const { sources: baseSources, skills } = buildSources(statData, items, useSkills);
    // 工坊只让带 [生产][行业] 双标签的技能进入检定计划；
    // 未标生产但效果里写了“生产检定”的战斗技能不能在后台偷偷给工坊加值。
    const craftSkills = {};
    Object.keys(skills).forEach(n => {
        if (isProductionSkill(skills[n])) craftSkills[n] = skills[n];
    });
    const plan = Craft.planSkills(craftSkills, useSkills, pools);
    const profession = professionSources(hero);
    const scene = sceneContext(statData);

    const sources = baseSources.concat(profession.sources || [], scene.sources || [], plan.sources || []);
    const mods = Craft.collectMods(sources, { attrs: Object.keys(attrs) });

    // 定向锻造（修订版 §10.5 C）：从本轮实际启用的生产技能里解析绑定的词缀。
    // 只认玩家勾选/被动的技能——没启用的技能不该隔空生效。
    const dirs = [];
    (plan.sources || []).forEach(src => {
        if (!src || src.bucket !== 'skill' || !src.item) return;
        const d = Craft.parseDirectedForge(src.item);
        if (d) dirs.push(Object.assign({ skill: src.name }, d));
    });

    return {
        attrs, tier, level: hero.level || 1,
        hp: hero.hpMax || pools.hp, mp: hero.mpMax || pools.mp, sp: hero.spMax || pools.sp,
        pools, hero: heroObj, skills, plan, sources, mods, buckets, items,
        profession, scene, sceneAdvantage: !!scene.advantage,
        directedForges: dirs,
    };
}

/** 技能标签：生产技能必须同时带 [生产] 与行业标签，不能再靠描述猜。 */
function skillTagText(item) {
    const v = item && (item['标签'] || item.tags || item['tag']);
    const parts = Array.isArray(v) ? v : [v];
    return parts.filter(Boolean).map(x => String(x).replace(/[\[\]【】]/g, ' ')).join(' ');
}
function hasSkillTag(item, tag) {
    const text = skillTagText(item);
    return new RegExp('(^|\\s)' + tag + '(\\s|$)').test(text);
}
function isProductionSkill(item) {
    return hasSkillTag(item, '生产') && ['锻造', '炼金', '烹饪', '裁缝'].some(x => hasSkillTag(item, x));
}

/** 技能清单：给 UI 勾选用。 */
export function listSkills() {
    const data = currentData();
    if (!data || !data.stat_data) return [];
    const ctx = buildContext(data.stat_data, []);
    return Object.keys(ctx.skills).map(n => {
        const item = ctx.skills[n];
        const cost = Craft.parseCost(item['消耗']);
        const passive = Craft.isPassiveSkill(item);
        const mods = Craft.collectMods([{ name: n, bucket: 'skill', item, rec: item.__rec }], { attrs: Object.keys(ctx.attrs) });
        return {
            name: n,
            type: passive ? '被动' : '主动',
            passive,
            production: isProductionSkill(item),
            cost,
            costText: String(item['消耗'] || '无'),
            quality: String(item['品质'] || ''),
            bonus: {
                attr: mods.attr,
                craft: mods.craft,
                dc: mods.dc,
                labels: mods.detail.reduce((a, d) => a.concat(d.labels), []),
            },
            affordable: cost.hp <= ctx.pools.hp && cost.mp <= ctx.pools.mp && cost.sp <= ctx.pools.sp,
        };
    });
}

/**
 * 预检。不改任何数据，只回答「能不能开工、缺什么、能加多少」。
 * @param {object} spec
 * @param {object} [opts] { useSkills: string[] }
 */
export function precheck(spec, opts = {}) {
    const s = Craft.normalizeSpec(spec);
    const data = currentData();
    if (!data || !data.stat_data) return { ok: false, reason: 'no-data', missing: [], short: [], lowQuality: [] };

    const ctx = buildContext(data.stat_data, opts.useSkills || []);
    const bag = ctx.buckets.bag || {};
    const missing = [], short = [], lowQuality = [];

    s.materials.forEach(m => {
        const hit = findInBag(bag, m.name);
        if (!hit) { missing.push({ name: m.name, need: m.count }); return; }
        // 数量与品质都必须走兼容读取：别名卡写的是 count / rarity，
        // 直接摸「数量」会读成 1，把「够 10 个」误报成「不足」。
        const have = ItemKeeper.countOf(hit.item);
        if (have < m.count) short.push({ name: m.name, need: m.count, have });
        const ownQ = ItemKeeper.qualityOf(hit.item);
        const hasQ = qIdx(ownQ);
        const needQ = qIdx(m.quality);
        if (hasQ < needQ) lowQuality.push({ name: m.name, need: m.quality, have: ownQ });
    });

    const dc = Craft.computeDC(s, { dcReduce: ctx.mods.dc });

    // 固定值 T = 核心属性 + 该属性检定 + 生产检定 + 身份/职业
    const attrVal = Number(ctx.attrs[s.coreAttr] || 0);
    const attrMod = Number(ctx.mods.attr[s.coreAttr] || 0);
    const craftMod = Number(ctx.mods.craft || 0);
    const fixed = attrVal + attrMod + craftMod;

    // 资源：制作消耗 + 勾选技能的消耗（被技能调度拦下的也计入，否则玩家看不出缺在哪）
    const base = Craft.resourceCost(s, 1, { costReduce: ctx.mods.costReduce });
    const blocked = (ctx.plan && ctx.plan.blocked) || [];
    const blockedCost = blocked.reduce((a, b) => ({
        hp: a.hp + (b.cost.hp || 0), mp: a.mp + (b.cost.mp || 0), sp: a.sp + (b.cost.sp || 0),
    }), { hp: 0, mp: 0, sp: 0 });
    const skillCost = {
        hp: (ctx.plan && ctx.plan.cost && ctx.plan.cost.hp) || 0,
        mp: (ctx.plan && ctx.plan.cost && ctx.plan.cost.mp) || 0,
        sp: (ctx.plan && ctx.plan.cost && ctx.plan.cost.sp) || 0,
    };
    const need = {
        hp: base.hp + skillCost.hp + blockedCost.hp,
        mp: base.mp + skillCost.mp + blockedCost.mp,
        sp: base.sp + skillCost.sp + blockedCost.sp,
    };
    const lack = [];
    if (need.hp > ctx.pools.hp) lack.push('HP');
    if (need.mp > ctx.pools.mp) lack.push('MP');
    if (need.sp > ctx.pools.sp) lack.push('SP');
    const time = Craft.craftTime(s, 1, { timeReduce: ctx.mods.timeReduce });

    return {
        // 品质不足只触发降级，不是禁止制作；缺料/缺资源由独立字段判断。
        ok: missing.length === 0 && short.length === 0,
        spec: s, dc, missing, short, lowQuality,
        needDC: dc.total,
        downgraded: !!dc.downgraded,
        outputQuality: dc.quality,
        time,
        profession: (ctx.profession && ctx.profession.entries) || [],
        scene: ctx.scene || { labels: [], advantage: false },
        sceneAdvantage: ctx.sceneAdvantage,
        bonus: {
            attr: s.coreAttr, attrVal, attrMod, craftMod,
            fixed, max: fixed + 20,          // 满骰
            parts: [
                { label: s.coreAttr, value: attrVal },
                { label: s.coreAttr + '检定', value: attrMod },
                { label: '生产检定', value: craftMod },
            ].filter(x => x.value !== 0 || x.label === s.coreAttr),
            detail: ctx.mods.detail,
            dcReduce: ctx.mods.dc,
            refineBonus: ctx.mods.refine,
            timeReduce: ctx.mods.timeReduce,
        },
        // 满骰也够不到 → 提示「需要更强的装备/技能」，而不是「不可制作」
        reachable: fixed + 20 >= dc.total,
        skills: listSkills(),
        skillPlan: ctx.plan,
        resources: {
            need, have: ctx.pools,
            base: { hp: base.hp, mp: base.mp, sp: base.sp },
            skill: skillCost,
            blockedCost,
            ok: lack.length === 0 && blocked.length === 0,
            lack,
            blocked,
        },
    };
}

/* ------------------------------------------------------------ 主流程 */

/**
 * 执行一次生产。
 * @param {object} o
 *   o.spec      配方草案（见 Craft.normalizeSpec）
 *   o.times     件数，默认 1
 *   o.useSkills 本轮手动启用的主动技能名数组
 *   o.dryRun    只算不落地（UI 预览用）
 *   o.rng       可选随机源（测试用）
 */
export async function craftNow(o = {}) {
    if (!isCraftReady()) return { ok: false, reason: 'not-ready' };
    const data = currentData();
    if (!data || !data.stat_data) return { ok: false, reason: 'no-data' };

    const spec = Craft.normalizeSpec(o.spec);
    const times = Math.max(1, Math.round(Number(o.times) || 1));
    const useSkills = Array.isArray(o.useSkills) ? o.useSkills : [];

    // 1) 预检
    const pre = precheck(spec, { useSkills });
    if (!pre.ok) return { ok: false, reason: 'materials', pre };
    if (!pre.resources.ok) return { ok: false, reason: 'resources', pre };

    // 2) 掷骰（先不改数据）
    const ctx = buildContext(data.stat_data, useSkills);
    const known = allRecipes();
    const res = Craft.craft({
        spec,
        ctx: {
            attrs: ctx.attrs, tier: ctx.tier, mods: ctx.mods,
            sceneAdvantage: ctx.sceneAdvantage,
        },
        known, times, rng: o.rng, pack: o.pack,
    });
    res.spec = spec;
    res.skillPlan = ctx.plan;
    res.profession = (ctx.profession && ctx.profession.entries) || [];
    res.scene = ctx.scene || { labels: [], advantage: false };
    // 定向锻造：成功才生效（协议：制作失败不消耗，保留到下一次对应成功制作）。
    if (res.ok && ctx.directedForges && ctx.directedForges.length) {
        res.directedForge = Craft.directedForgeCheck(ctx.directedForges, spec, res.quality);
    }

    if (o.dryRun) {
        res.promptLine = Craft.promptLine(res);
        res.summary = Craft.describe(res);
        return res;
    }

    // 3) 深拷贝后再改：失败要能整份丢弃，不能污染内存里的 stat_data
    const next = JSON.parse(JSON.stringify(data));
    const nb = ItemKeeper.readBuckets(next.stat_data);
    const bag = nb.bag || {};
    const heroNext = heroOf(next.stat_data);

    // 3.1 扣材料（失败也要扣：卡里失败损耗 50%）
    // 走 ItemKeeper.consumeFromBag：它认数量别名（数量/数目/count/qty），
    // 并在数组形态的背包里 splice 原数组。以前这里直接 `item['数量'] -= n`
    // 再 `delete bag[名]`，数组卡上材料会扣不掉。
    (res.consume || []).forEach(c => {
        const r = ItemKeeper.consumeFromBag(nb, c.name, c.count);
        if (!r || !r.ok) {
            // 预检已拦过「材料不够」，这里再失败说明背包在两步之间被改了。
            // 不静默吞掉：记下来，日志里能看到。
            console.warn('[WOA] 扣料未命中：' + c.name + '（' + (r && r.reason) + '）');
        }
    });

    // 3.2 扣资源（制作消耗 + 技能消耗）
    const rc = res.resources || { hp: 0, mp: 0, sp: 0 };
    const sc = (ctx.plan && ctx.plan.cost) || { hp: 0, mp: 0, sp: 0 };
    spendPool(heroNext, 'hp', (rc.hp || 0) + (sc.hp || 0));
    spendPool(heroNext, 'mp', (rc.mp || 0) + (sc.mp || 0));
    spendPool(heroNext, 'sp', (rc.sp || 0) + (sc.sp || 0));

    // 3.3 成功才产出
    if (res.ok) {
        let outName = '';
        let outQuality = res.quality;
        let outSlot = spec.slot || 'material';

        if (res.needsForge) {
            const forged = keeper.forge(
                { 名称: spec.name, 品质: res.quality, 类型: spec.form || spec.slot || '' },
                'bag', salt, o.pack,
                // 生产只出「品质原型」：数值、词条与描述交给正文 AI 补全。
                { slot: spec.slot || undefined, prototypeOnly: true }
            );
            outName = spec.name;
            forged.count = Number(forged.count || 1);
            forged.form = spec.form || '';
            forged.category = spec.category || '';
            res.output = forged;
            res.needsForge = false;
            // 把「这一件」定型，之后背包→装备、重开存档都不再重掷
            try { ItemKeeper.registerCrafted(forged); } catch (e) { /* noop */ }
        } else if (res.output) {
            outName = res.output.name;
            outQuality = res.output.quality || outQuality;
            outSlot = res.output.slot || outSlot;
            try { ItemKeeper.registerCrafted(res.output); } catch (e) { /* noop */ }
        }
        if (!outName) outName = spec.name || '未命名产物';

        // 写回背包：必须走 ItemKeeper.addToBag —— 它会按容器形态分别处理
        // （数组 push / 对象赋值），同名则累加数量（数量字段也可能是 count/数目）
        const added = ItemKeeper.addToBag(nb, outName, {
            '品质': outQuality,
            '类型': slotLabel(outSlot),
            '来源': '插件制作',
        }, times);
        if (added && added.ok === false) {
            console.warn('[WOA] 产物写入背包失败：' + added.reason);
        }
        res.writtenName = outName;

        // 3.4 存配方（首次成功才存；已存在则累加使用次数）
        const key = Craft.recipeKey(spec);
        const map = allRecipes();
        const prev = map[key];
        map[key] = {
            key,
            spec: cleanSpec(spec),
            output: res.output && res.output.base !== undefined
                ? { name: outName, quality: outQuality, slot: outSlot, base: res.output.base, mods: res.output.mods || [], effects: res.output.effects || [] }
                : (prev && prev.output) || { name: outName, quality: outQuality, slot: outSlot },
            type: spec.type,
            grade: res.grade,
            createdAt: (prev && prev.createdAt) || Date.now(),
            uses: ((prev && prev.uses) || 0) + 1,
            lastGrade: res.grade,
            lastAt: Date.now(),
        };
        saveRecipes(map);
        res.recipe = map[key];
    }

    // 4) 写回当前楼
    try {
        if (typeof MvuRef.replaceCurrentMvuData === 'function') MvuRef.replaceCurrentMvuData(next);
    } catch (e) {
        console.warn('[WOA] 生产写回失败（数据已在内存生效）', e);
    }

    // 5) 排队注入：等玩家发消息时贴到他那句话后面
    res.promptLine = Craft.promptLine(res);
    res.summary = Craft.describe(res);
    res.queued = report(res.promptLine, res);
    return res;
}

function cleanSpec(s) {
    return {
        type: s.type, name: s.name, industry: s.industry, quality: s.quality,
        coreAttr: s.coreAttr, slot: s.slot, formCategory: s.category, form: s.form,
        materials: (s.materials || []).map(m => ({ name: m.name, quality: m.quality, count: m.count, traits: m.traits || [] })),
        tools: (s.tools || []).map(t => ({ name: t.name, dc: t.dc })),
    };
}

function slotLabel(slot) {
    return Craft.SLOT_LABEL[slot] || '材料';
}

/* ---------------------------------------------------------------- 注入 */

/**
 * 统一走 core/injector.js：
 *   玩家发送后，插件把「生产过程和既定结果」贴在他这句话后面。
 *   玩家看不到（宿主正则隐藏），正文 AI 看得到。
 */
function report(line, res) {
    if (!line || reportMode === 'none') return false;
    try {
        return queueSection('craft', [line]);
    } catch (e) {
        console.warn('[WOA] 生产结果排队失败', e);
        return false;
    }
}

/* ---------------------------------------------------------------- 诊断 */

export function getCraftDiag() {
    const map = allRecipes();
    return {
        installed,
        ready: isCraftReady(),
        reportMode,
        recipes: Object.keys(map).length,
        lastError,
        salt,
    };
}

/** 给设置页/控制台看的静态表（DC 基准、行业映射、品质档）。 */
export function craftTables() {
    return {
        baseDC: Craft.BASE_DC,
        industry: Craft.INDUSTRY,
        types: Craft.TYPES,
        grades: Craft.GRADES,
        qualities: Craft.QUALITY_ORDER,
        refineGap: Craft.REFINE_GAP,
        slotLabel: Craft.SLOT_LABEL,
        forms: Craft.CRAFT_FORMS || {},
        exp: Craft.CRAFT_EXP || {},
    };
}
