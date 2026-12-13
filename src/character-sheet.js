/**
 * src/character-sheet.js — 插件自己的角色数据模型（纯函数）
 * ============================================================================
 * 为什么要有这一层：
 *   原型角色页需要「11 个细分装备槽 / 五维检定 / 战斗修正 / 状态效果」，
 *   而原角色卡的 MVU 只保证「背包 / 装备 / 技能 / 三资源 / 五维」。
 *   如果 UI 继续直接读 stat_data，就会永远被原卡字段限制。
 *
 * 约定：
 *   · 这份 CharacterSheet 是插件 UI 的显示模型，不等于 MVU schema；
 *   · 从 MVU 快照「导入」，缺的字段给空值，不凭空编数值；
 *   · 以后要加插件影子状态，只扩这份模型，不先改原卡 MVU。
 *
 * 这个文件不碰 DOM / 网络 / MVU，node 可直接测。
 */

export const SHEET_VERSION = 1;

/** 原型里的细分槽。UI 先按这套渲染；卡里没有位置信息时落到 body/main/other。 */
export const SLOT_DEFS = [
    { key: 'head', label: '头' },
    { key: 'hands', label: '手' },
    { key: 'body', label: '身' },
    { key: 'legs', label: '腿' },
    { key: 'feet', label: '鞋' },
    { key: 'main', label: '主' },
    { key: 'off', label: '副' },
    { key: 'neck', label: '项链' },
    { key: 'ring', label: '戒指' },
    { key: 'waist', label: '腰带' },
    { key: 'other', label: '其它' },
];

const SLOT_KEYS = SLOT_DEFS.reduce((m, x) => (m[x.key] = true, m), {});

function str(v) { return v === undefined || v === null ? '' : String(v); }
function num(v, d) { const n = Number(v); return isFinite(n) ? n : (d || 0); }
function arr(v) { return Array.isArray(v) ? v : []; }
function obj(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }

/** 空表：所有字段都有确定形状，UI 不需要到处判 undefined。 */
export function emptySheet() {
    const slots = {};
    SLOT_DEFS.forEach(s => { slots[s.key] = []; });
    return {
        v: SHEET_VERSION,
        identity: { name: '', race: '', classes: [], identities: [], tier: '', level: 1, portrait: '' },
        attrs: {},
        attrSlots: {},
        derived: { atk: 0, def: 0, check: 0, tierCoef: 0, attrPoints: 0, checks: {}, combat: {}, craftChecks: 0 },
        pools: {
            hp: { cur: 0, max: 0, extra: 0 },
            mp: { cur: 0, max: 0, extra: 0 },
            sp: { cur: 0, max: 0, extra: 0 },
        },
        equipment: { list: [], slots, loose: [] },
        bag: [],
        skills: [],
        effects: [],
        craft: { profession: '', skills: [], recipes: [] },
        // 临时角色只活在当前聊天/战斗；默认空，由战斗层写入，不落 MVU。
        temporary: [],
        source: { importedAt: 0, heroKey: '', scope: '', sheetVersion: SHEET_VERSION },
    };
}

/** 物品槽位是否属于“穿戴”而不是背包消耗品/材料。 */
export function isEquippableSlot(slot) {
    const s = String(slot || '');
    return s === 'weapon' || s === 'armor' || s === 'trinket' || s === 'accessory' || s === 'other';
}

/**
 * 物品记录 → 统一形状（不重算数值，只搬字段）。
 * position 必须保留：`slotKeyOf` 靠「左腰系挂 / 戒指 / 头」细分槽位；
 * 旧版本把它丢了，结果所有饰品都掉进 other，装备栏看起来是空的。
 */
function normalizeItem(it) {
    it = obj(it);
    return {
        name: str(it.name || it['名称']),
        slot: str(it.slot || ''),
        quality: str(it.quality || it['品质'] || ''),
        type: str(it.type || it['类型'] || ''),
        tags: arr(it.tags).slice(),
        desc: str(it.desc || it['描述'] || ''),
        position: str(it.position || it['位置'] || ''),
        base: obj(it.base),
        bonus: obj(it.bonus),
        mods: arr(it.mods).slice(),
        effects: arr(it.effects).slice(),
        lex: arr(it.lex).slice(),
        proto: obj(it.proto),
        count: num(it.count, 1),
        position: str(it.position || it['位置'] || ''),
        parsed: it.parsed !== false,
        raw: str(it.raw || ''),
        fields: obj(it.fields),
    };
}

/** 物品落在原型哪个细分槽。没有位置信息时用大类兜底，不硬猜。 */
export function slotKeyOf(it) {
    it = obj(it);
    const slot = str(it.slot);
    const pos = str(it.position || it['位置']);
    if (slot === 'weapon') {
        // 「左腰系挂」是佩戴位置，不是左手；只有明确副手/左手/盾才进副槽。
        return /左手|副手|盾|双持|off/i.test(pos) ? 'off' : 'main';
    }
    if (slot === 'armor') {
        if (/头|盔|帽/.test(pos)) return 'head';
        if (/手|腕|臂|护腕/.test(pos)) return 'hands';
        if (/腿|裤|裙/.test(pos)) return 'legs';
        if (/鞋|靴|足/.test(pos)) return 'feet';
        if (/腰|带|束/.test(pos)) return 'waist';
        return 'body';
    }
    if (slot === 'trinket' || slot === 'accessory') {
        if (/戒/.test(pos)) return 'ring';
        if (/项链|吊坠|护符|颈/.test(pos)) return 'neck';
        return 'other';
    }
    return 'other';
}

function normalizePools(pools) {
    const p = obj(pools);
    const one = (x) => ({
        cur: num(x && x.cur),
        max: num(x && x.max),
        extra: num(x && x.extra),
    });
    return { hp: one(p.hp), mp: one(p.mp), sp: one(p.sp) };
}

/**
 * 从现有 MVU 快照导入。只读取，不写回，不生成随机数值。
 * @param {object} snap item_link.getSnapshot() 的返回
 * @param {object} [opts] { now, scope, heroKey }
 */
export function importFromSnapshot(snap, opts = {}) {
    const s = obj(snap);
    const hero = obj(s.hero);
    const out = emptySheet();

    out.identity = {
        name: str(hero.name || s.heroName || ''),
        race: str(hero.race || ''),
        classes: arr(hero.classes || hero['职业']).slice(),
        identities: arr(hero.identities || hero['身份']).slice(),
        tier: str(hero.tier || ''),
        level: num(hero.level, 1),
        portrait: str(hero.portrait || ''),
    };
    out.attrs = Object.assign({}, obj(hero.attrs));
    out.attrSlots = Object.assign({}, obj(hero.attrSlots));
    out.derived = {
        atk: num(hero.equipAtk),
        def: num(hero.equipDef),
        check: num(hero.equipCheck),
        tierCoef: num(hero.tierCoef),
        attrPoints: num(hero.attrPoints),
        checks: Object.assign({}, obj(hero.checks)),
        combat: Object.assign({}, obj(hero.combat)),
        craftChecks: num(hero.craftChecks),
    };
    out.pools = normalizePools(s.pools);

    out.equipment.list = arr(s.equip).map(normalizeItem).filter(it => isEquippableSlot(it.slot));
    out.equipment.list.forEach((it) => {
        const k = slotKeyOf(it);
        const target = SLOT_KEYS[k] ? k : 'other';
        out.equipment.slots[target].push(it);
        if (target === 'other') out.equipment.loose.push(it);
    });
    // 卡/正文偶尔把消耗品误塞进「装备」；它们不能占装备位，放回背包供使用。
    const strayEquip = arr(s.equip).map(normalizeItem).filter(it => !isEquippableSlot(it.slot));
    out.bag = arr(s.bag).map(normalizeItem).concat(strayEquip);
    out.skills = arr(s.skills).map(normalizeItem);
    out.effects = arr(s.effects || hero.effects || hero['状态效果']).slice();
    out.temporary = arr(s.temporary).slice();
    out.craft = {
        profession: str(s.craft && s.craft.profession),
        skills: arr(s.craft && s.craft.skills).slice(),
        recipes: arr(s.craft && s.craft.recipes).slice(),
    };
    out.source = {
        importedAt: num(opts.now, Date.now()),
        heroKey: str(opts.heroKey || s.heroName || ''),
        scope: str(opts.scope || ''),
        sheetVersion: SHEET_VERSION,
    };
    return out;
}

/** 合并补丁：对象浅合并、数组替换；用于以后插件影子状态写回。 */
export function mergeSheet(base, patch) {
    const b = base && base.v ? base : emptySheet();
    const p = obj(patch);
    const out = Object.assign({}, b, p);
    out.v = SHEET_VERSION;
    out.identity = Object.assign({}, b.identity, obj(p.identity));
    out.attrs = Object.assign({}, b.attrs, obj(p.attrs));
    out.attrSlots = Object.assign({}, b.attrSlots, obj(p.attrSlots));
    out.derived = Object.assign({}, b.derived, obj(p.derived));
    const pp = obj(p.pools);
    out.pools = {
        hp: Object.assign({}, b.pools.hp, obj(pp.hp)),
        mp: Object.assign({}, b.pools.mp, obj(pp.mp)),
        sp: Object.assign({}, b.pools.sp, obj(pp.sp)),
    };
    out.equipment = Object.assign({}, b.equipment, obj(p.equipment));
    out.craft = Object.assign({}, b.craft, obj(p.craft));
    out.source = Object.assign({}, b.source, obj(p.source));
    return out;
}

/** 最小结构校验；UI 先用它挡坏数据，不把异常数据当正常渲染。 */
export function validateSheet(sheet) {
    const errors = [];
    if (!sheet || typeof sheet !== 'object') return { ok: false, errors: ['不是对象'] };
    if (num(sheet.v) !== SHEET_VERSION) errors.push('版本不是 ' + SHEET_VERSION);
    if (!sheet.identity || typeof sheet.identity !== 'object') errors.push('identity 缺失');
    if (!sheet.attrs || typeof sheet.attrs !== 'object') errors.push('attrs 缺失');
    if (!sheet.pools || typeof sheet.pools !== 'object') errors.push('pools 缺失');
    if (!sheet.equipment || !sheet.equipment.slots || typeof sheet.equipment.slots !== 'object') {
        errors.push('equipment.slots 缺失');
    }
    ['bag', 'skills', 'effects', 'temporary'].forEach((k) => {
        if (!Array.isArray(sheet[k])) errors.push(k + ' 不是数组');
    });
    return { ok: errors.length === 0, errors };
}

export default { SHEET_VERSION, SLOT_DEFS, emptySheet, importFromSnapshot, mergeSheet, validateSheet, slotKeyOf, isEquippableSlot };
