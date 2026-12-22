import {appearanceOf} from '../src/appearance.js';
/**
 * core/battle_signal.js — BATTLE_SIGNAL 解析与完整敌人面板（P1-4）
 * ============================================================================
 * 协议（见 prompts/source/bridge_combat.txt）约定：正文 AI 在「交手前」停笔，并在最后一行
 * 输出机器可读信号。v1.2 起，敌人/临时友方带完整角色面板（属性、资源、技能、装备、
 * 道具），因为这些本来就在角色卡的 <char_info> 生成规则里：
 *
 *   <!-- BATTLE_SIGNAL: {"foes":[{"name":"灰骨守卫","level":3,"属性":{...},"资源":{...},"技能":[...],"装备":[...],"道具":[...]}]} -->
 *
 * 这个模块只做五件事，纯函数、不碰宿主、不调 AI：
 *   1) 从一段正文里把信号抠出来（只认最后一个，与 MAP_SIGNAL 同规矩）
 *   2) 校验字段（名字/等级/数量），坏字段给可读原因而不是抛异常
 *   3) 识别角色生成面板的中英文键（属性/资源/技能/装备/道具）
 *   4) 把技能、装备、道具接进引擎能直接吃的数据；不替 AI 造武器/技能/道具
 *   5) 只有缺少五维的旧信号才按层级基准兜底
 *
 * 带完整面板的敌人按面板结算（不再按旧 BANDS 夹紧）；这样角色的装备、技能和资源
 * 不会和角色生成结果打架。缺五维的旧信号仍保留旧的层级兜底，避免兼容路径突然失效。
 */

import ItemKeeper from '../src/item-keeper.js';
import { parseItemProtocol } from '../src/lexicon_parse.js';
import { readSkills } from './party.js';
import { ATTRS, attrsForLevel, poolsFor } from '../src/core_numbers.js';

/** 文档里信号的起始标记。改字必须同步 ui/hide 与 st_adapter 的剥离正则。 */
export const MARK = 'BATTLE_SIGNAL';

/** 一次信号里最多容几个敌人（含 count 展开）。再多就不是遭遇战，是攻城。 */
export const MAX_UNITS = 9;
/** 单个敌人数量的上限。 */
export const MAX_COUNT = 9;

/**
 * 临时友方上限（v2.17）。
 * 主角 + 卡内队友通常已经 1~4 人，再塞更多就没法在配牌界面里看清了。
 * 注意：这里只限「AI 现场生成的临时帮手」，卡内队友不走这条。
 */
export const MAX_FRIENDS = 4;

/** 层级基准表（与 combat_link.suggestEnemy 同一份，单源在此）。 */
export const BANDS = {
    hp: [350, 700, 1400, 3500, 7000, 14000, 35000],
    atk: [15, 65, 150, 330, 850, 1900, 4500],
    def: [100, 200, 300, 600, 1200, 2400, 4000],
};

function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
function toInt(v, dflt) {
    const n = Number(v);
    return Number.isFinite(n) ? Math.round(n) : dflt;
}
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

/** 层级下标 0-6（Lv1-4 → 0）。 */
export function tierIndex(level) {
    return clamp(Math.ceil(clamp(toInt(level, 1), 1, 99) / 4) - 1, 0, BANDS.hp.length - 1);
}

/** 某一层级的基准值。 */
export function bandOf(level) {
    const i = tierIndex(level);
    return { hp: BANDS.hp[i], atk: BANDS.atk[i], def: BANDS.def[i] };
}

/**
 * 把 AI 给的数值夹进「同层级合理范围」：基准 ×0.6 ~ ×1.6。
 * 缺省就用基准。夹紧过就记一条 warning，让玩家知道模型吹过头了。
 */
function clampStat(value, base, label, name, warnings) {
    const lo = Math.round(base * 0.6);
    const hi = Math.round(base * 1.6);
    if (value === undefined || value === null || value === '') return base;
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) {
        warnings.push(name + ' 的 ' + label + ' 不是正数，已按基准 ' + base + ' 处理');
        return base;
    }
    const out = clamp(Math.round(n), lo, hi);
    if (out !== Math.round(n)) {
        warnings.push(name + ' 的 ' + label + ' ' + n + ' 超出基准区间 [' + lo + ',' + hi + ']，已夹紧为 ' + out);
    }
    return out;
}

/* ------------------------------------------------------------------ 完整角色面板 */

const ATTR_ALIASES = {
    str: ['str', '力量', 'strength'],
    agi: ['agi', '敏捷', 'agility'],
    con: ['con', '体质', 'constitution'],
    int: ['int', '智力', 'intelligence'],
    spi: ['spi', 'per', '精神', 'spirit'],
};
const POOL_ALIASES = {
    hp: ['hp', 'HP', '生命', '生命值'],
    mp: ['mp', 'MP', '法力', '法力值', '魔力', '灵力'],
    sp: ['sp', 'SP', '体力', '体力值', '耐力', '精力'],
};
const KNOWN_TARGETS = new Set(['自身', '单体敌方', '2名敌方', '3名敌方', '全体敌方', '单体友方', '全体友方', '环境']);

/** 面板里的数值可能写成「基础3+层级1+分配1=5」，也可能直接是 5。 */
function panelNumber(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    if (v == null) return null;
    if (typeof v === 'object') {
        for (const k of ['total', 'value', 'max', 'cur', '合计', '总计', '总', '最终', '结果']) {
            if (v[k] != null) {
                const n = panelNumber(v[k]);
                if (n != null) return n;
            }
        }
        return null;
    }
    let s = String(v).trim();
    if (!s) return null;
    const eq = s.lastIndexOf('=');
    if (eq >= 0) s = s.slice(eq + 1);
    const m = s.match(/-?\d+(?:\.\d+)?/g);
    if (!m) return null;
    const n = Number(m[m.length - 1]);
    return Number.isFinite(n) ? n : null;
}

function readSignalAttrs(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const out = {};
    let any = false;
    ATTRS.forEach(k => {
        const key = Object.keys(raw).find(x => ATTR_ALIASES[k].includes(x));
        if (!key) return;
        const n = panelNumber(raw[key]);
        if (n == null) return;
        out[k] = Math.max(0, n);
        any = true;
    });
    if (!any) return null;
    ATTRS.forEach(k => { if (out[k] == null) out[k] = 0; });
    return out;
}

function readPoolValue(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    if (v && typeof v === 'object') {
        const n = panelNumber(v.max != null ? v.max : (v.cur != null ? v.cur : v['上限'] != null ? v['上限'] : v['当前']));
        return n;
    }
    return panelNumber(v);
}

function readSignalResources(f) {
    const out = { hp: null, mp: null, sp: null };
    const res = (f && (f.资源 || f.resources)) || null;
    Object.keys(POOL_ALIASES).forEach(k => {
        const keys = POOL_ALIASES[k];
        let v;
        if (res && typeof res === 'object') v = keys.find(x => res[x] !== undefined);
        if (v !== undefined) out[k] = readPoolValue(res[v]);
        if (out[k] == null) {
            const top = keys.find(x => f && f[x] !== undefined);
            if (top !== undefined) out[k] = readPoolValue(f[top]);
        }
    });
    return out;
}

function readList(raw) {
    if (Array.isArray(raw)) {
        return raw.map(x => (typeof x === 'string' ? { 名称: x } : x)).filter(x => x && typeof x === 'object');
    }
    if (!raw || typeof raw !== 'object') return [];
    return Object.keys(raw).map(k => {
        const v = raw[k];
        if (!v || typeof v !== 'object') return typeof v === 'string' ? { 名称: k, 类型: v } : null;
        const o = Object.assign({}, v);
        if (!o.name && !o.名称 && !o.姓名) o.名称 = k;
        return o;
    }).filter(Boolean);
}

function tagsOf(it) {
    const t = it && (it.标签 !== undefined ? it.标签 : it.tags);
    if (t == null) return [];
    if (Array.isArray(t)) return t.map(String);
    if (typeof t === 'object') return Object.keys(t).map(k => k + ':' + t[k]);
    return [String(t)];
}

function readTaggedNumber(it, names) {
    for (const n of names) {
        if (it && it[n] !== undefined) {
            const v = panelNumber(it[n]);
            if (v != null) return v;
        }
    }
    for (const tag of tagsOf(it)) {
        for (const n of names) {
            const m = String(tag).match(new RegExp(n + '\\s*[:：]?\\s*([+-]?\\d+(?:\\.\\d+)?)'));
            if (m) return Number(m[1]) || 0;
        }
    }
    return 0;
}

/**
 * 装备：基础攻防/检定/资源加成从字段/标签/新协议效果行读（cardBaseOf 统一解析），
 * 词条从协议效果读；不替 AI 造任何装备。
 */
function readSignalEquipment(f) {
    const rawList = readList(f && (f.equipment !== undefined ? f.equipment : (f.equip !== undefined ? f.equip : f.装备)));
    let atk = 0, def = 0, hit = 0, eva = 0;
    const lex = [];
    const list = rawList.map(it => {
        const slot = ItemKeeper.slotOf(it, 'equip', null);
        const base = ItemKeeper.cardBaseOf(it, slot) || {};
        atk += Number(base.atk) || 0;
        def += Number(base.def) || 0;
        // 饰品基础检定（［精神检定：+3］）与主角路径的 equipCheck→hit 同口径。
        hit += Number(base.check) || 0;
        hit += readTaggedNumber(it, ['命中', 'hit']);
        eva += readTaggedNumber(it, ['闪避', 'eva']);
        parseItemProtocol(it, null).lex.forEach(x => lex.push(x));
        // 把解析出的基础值/资源加成随装备带给引擎（不改 AI 原对象，复制一份）。
        const bonus = {};
        if (base.hp != null) bonus.hp = base.hp;
        if (base.mp != null) bonus.mp = base.mp;
        if (base.sp != null) bonus.sp = base.sp;
        const out = { ...it };
        if (Object.keys(base).length) out.base = base;
        if (Object.keys(bonus).length) out.bonus = bonus;
        return out;
    });
    return { list, atk, def, hit, eva, lex };
}

function effectTargets(text) {
    return [...String(text || '').matchAll(/[［\[]\s*(自身|单体敌方|2名敌方|3名敌方|全体敌方|单体友方|全体友方|环境)\s*[］\]]/g)]
        .map(m => m[1]);
}

function enrichSignalSkill(skill) {
    if (!skill || typeof skill !== 'object') return skill;
    const eff = String(skill.effectText || '');
    const tags = tagsOf(skill).join(' ');
    if (!skill.dmgType) {
        const m = (eff + ' ' + tags).match(/(物理|灼热|冰冷|锐风|磐岩|幽冥|精神)\s*伤害?/);
        if (m) skill.dmgType = m[1];
    }
    if (!KNOWN_TARGETS.has(String(skill.target || '').trim())) {
        const ts = effectTargets(eff);
        const pick = ts.find(t => t !== '自身') || ts[0];
        if (pick) skill.target = pick;
        else if (skill.passive) skill.target = '自身';
        else if (skill.kind === 'atk') skill.target = '单体敌方';
        else if (/治疗|增益/.test(tags)) skill.target = '单体友方';
        else if (/伤害|减益|控制/.test(tags)) skill.target = '单体敌方';
    }
    if (!skill.kind && !skill.passive) {
        skill.kind = (Number(skill.power) > 0 || /伤害/.test(tags) || /伤害/.test(eff)) ? 'atk' : 'act';
    }
    return skill;
}

function readSignalSkills(f) {
    const raw = f && (f.skills !== undefined ? f.skills : f.技能);
    if (!raw) return [];
    const bag = (Array.isArray(raw) || typeof raw === 'object') ? raw : [raw];
    const list = readSkills({ skills: bag });
    list.forEach(enrichSignalSkill);
    return list;
}

function readSignalItems(f) {
    const raw = f && (f.items !== undefined ? f.items : (f.道具 !== undefined ? f.道具 : f.物品));
    return ItemKeeper.consumableCardsFromItems(readList(raw));
}

/* ------------------------------------------------------------------ 抽取 */

/**
 * 抠出正文里所有 BATTLE_SIGNAL 的 JSON 原文。
 * 与 MAP_SIGNAL 一样：注释被 HTML 包着，正文模型偶尔会多打几个空格或换行。
 */
export function extractSignals(text) {
    const s = String(text == null ? '' : text);
    const re = new RegExp('<!--\\s*' + MARK + '\\s*:\\s*([\\s\\S]+?)\\s*-->', 'g');
    const out = [];
    let m;
    while ((m = re.exec(s)) !== null) {
        out.push({ raw: m[0], body: m[1].trim(), index: m.index, end: m.index + m[0].length });
    }
    return out;
}

/** 从正文里取最后一个信号；没有就返回 null。 */
export function lastSignalBody(text) {
    const all = extractSignals(text);
    return all.length ? all[all.length - 1].body : null;
}

/* ------------------------------------------------------------------ 解析 */

/**
 * 解析单个单位（敌人与临时友方共用同一套规则）。
 *
 * 带完整五维/资源面板时按 AI 给的角色面板结算；装备、技能、道具只从信号读，
 * 缺了就为空，不在引擎里凭空生成。完全没有五维的旧信号才按旧层级基准兜底。
 *
 * @returns {{unit:object, count:number}|null}
 */
function parseUnit(f, idx, label, side, warnings, errors) {
    if (!isObj(f)) { errors.push(label + '[' + idx + '] 不是对象'); return null; }
    const rawName = f.name !== undefined ? f.name : (f['名称'] !== undefined ? f['名称'] : f['姓名']);
    const name = String(rawName == null ? '' : rawName).trim().slice(0, 24);
    if (!name) { errors.push(label + '[' + idx + '] 缺少 name'); return null; }

    // 等级：优先 level；只有 tier（境界体系）时按「一层 4 级」折算
    let level = toInt(f.level !== undefined ? f.level : f['等级'], 0);
    const tierRaw = f.tier !== undefined ? f.tier : f['生命层级'];
    if (!level && tierRaw != null) {
        const mt = String(tierRaw).match(/\d+/);
        const t = toInt(mt ? mt[0] : tierRaw, 0);
        if (t > 0) level = clamp(t, 1, 25) * 4 - 3;
    }
    level = clamp(level || 1, 1, 99);

    const count = clamp(toInt(f.count, 1), 1, MAX_COUNT);
    const band = bandOf(level);

    const fullAttrs = readSignalAttrs(f.attrs !== undefined ? f.attrs : f['属性']);
    const res = readSignalResources(f);
    const equipment = readSignalEquipment(f);
    const skills = readSignalSkills(f);
    const items = readSignalItems(f);
    const autoPools = poolsFor(fullAttrs || attrsForLevel(level, 'normal'), level);

    // 信号带了完整面板（至少带五维）时，以 AI/角色生成面板为准，不再按旧基准夹紧；
    // 没带五维的旧信号保留原来的兜底，避免兼容路径突然失效。
    let attrs, hp, mp, sp, atk, def, hit, eva;
    if (fullAttrs) {
        attrs = fullAttrs;
        hp = res.hp != null ? res.hp : autoPools.hp;
        mp = res.mp != null ? res.mp : autoPools.mp;
        sp = res.sp != null ? res.sp : autoPools.sp;
        atk = f.atk !== undefined ? panelNumber(f.atk) : (f['攻击'] !== undefined ? panelNumber(f['攻击']) : null);
        def = f.def !== undefined ? panelNumber(f.def) : (f['防御'] !== undefined ? panelNumber(f['防御']) : null);
        hit = f.hit !== undefined ? panelNumber(f.hit) : (f['命中'] !== undefined ? panelNumber(f['命中']) : null);
        eva = f.eva !== undefined ? panelNumber(f.eva) : (f['闪避'] !== undefined ? panelNumber(f['闪避']) : null);
        atk = atk != null ? atk : equipment.atk;
        def = def != null ? def : equipment.def;
        hit = hit != null ? hit : equipment.hit;
        eva = eva != null ? eva : equipment.eva;
        hp = Math.max(1, hp);
        mp = Math.max(0, mp);
        sp = Math.max(0, sp);
        atk = Math.max(0, atk);
        def = Math.max(0, def);
        hit = Math.max(0, hit);
        eva = Math.max(0, eva);
    } else {
        hp = clampStat(f.hp, band.hp, 'HP', name, warnings);
        atk = clampStat(f.atk, band.atk, '攻击', name, warnings);
        def = clampStat(f.def, band.def, '防御', name, warnings);
        attrs = attrsForLevel(level, 'normal');
    }

    const unit = {
        appearance: appearanceOf(f),
        name, level,
        tier: Math.ceil(level / 4),
        side,
        atk, def,
        attrs,
        hp: { cur: hp, max: hp },
        lex: equipment.lex,
        skills,
        items,
        equipment: equipment.list,
    };
    if (fullAttrs) {
        unit.mp = { cur: mp, max: mp };
        unit.sp = { cur: sp, max: sp };
        unit.hit = hit;
        unit.eva = eva;
    }
    if (f.boss === true || f.isBoss === true) unit.boss = true;
    return { unit, count };
}

/**
 * 把一批 spec 展开成单位数组（处理 count 与上限）。
 * @returns {number} 实际收下的个数
 */
function expandUnits(list, label, side, sink, max, warnings, errors) {
    let capped = false;
    for (let i = 0; i < list.length; i++) {
        const p = parseUnit(list[i], i, label, side, warnings, errors);
        if (!p) continue;
        for (let c = 0; c < p.count; c++) {
            if (sink.length >= max) { capped = true; break; }
            sink.push(c === 0 ? p.unit : {
                ...p.unit,
                // 多只同名加编号，否则 UI 里两个「霜狼」分不清，选目标会乱
                name: p.unit.name + '·' + (c + 1),
                hp: { cur: p.unit.hp.max, max: p.unit.hp.max },
            });
        }
        if (sink.length >= max) { capped = capped || i+1<list.length; break; }
    }
    return capped;
}

/* ------------------------------------------------------------------ 解析 */

/**
 * 解析一段 BATTLE_SIGNAL JSON，并展开 count、归一完整角色面板。
 *
 * v2.17 起支持 `friends`（剧情中临时帮玩家的角色，AI 现场生成）：
 *   <!-- BATTLE_SIGNAL: {"friends":[{"name":"游侠 凯","level":5}],"foes":[…]}
 * 注意：`friends` 只放「卡里没有的临时帮手」。卡内队伍由 core/party.js 从 MVU 读，
 * 不走这里 —— 否则同一批人会算两遍。
 *
 * @param {string} body 信号 JSON 原文（不含 <!-- -->）
 * @param {object} [pack] 世界规则包（保留给旧调用；层级/夹紧仍走内置表）
 * @returns {{ok:boolean, enemies:Array, allies:Array, errors:string[], warnings:string[], raw:string}}
 */
export function parseSignalBody(body, pack) {
    const errors = [];
    const warnings = [];
    const empty = { ok: false, enemies: [], allies: [], errors, warnings, raw: String(body == null ? '' : body) };
    if (!body) { errors.push('信号为空'); return empty; }

    let json = null;
    try {
        json = JSON.parse(body);
    } catch (e) {
        // 模型常写中文引号或漏引号，这里给可读提示，顺便给出前 40 字
        errors.push('信号不是合法 JSON（注意必须用半角英文引号与冒号）：' + String(e && e.message || e)
            + ' · 原文开头：' + String(body).slice(0, 40));
        return empty;
    }
    if (!isObj(json)) { errors.push('信号根节点必须是对象'); return empty; }

    const foes = json.foes;
    if (!Array.isArray(foes) || !foes.length) {
        errors.push('foes 必须是非空数组');
        return empty;
    }

    const enemies = [];
    const allies = [];

    // ---- 临时友方（可选）----
    const friends = json.friends;
    if (friends !== undefined && friends !== null) {
        if (!Array.isArray(friends)) {
            errors.push('friends 必须是数组（没有就整个省略，不要写 null）');
        } else if (friends.length) {
            const cappedF = expandUnits(friends, 'friends', 'ally', allies, MAX_FRIENDS, warnings, errors);
            if (cappedF) warnings.push('临时友方超过 ' + MAX_FRIENDS + ' 个，多余的已丢弃');
        }
    }

    // ---- 敌人（必填）----
    const cappedE = expandUnits(foes, 'foes', 'enemy', enemies, MAX_UNITS, warnings, errors);
    if (cappedE) warnings.push('敌人数超过 ' + MAX_UNITS + ' 个，多余的已丢弃');

    if (!enemies.length) {
        if (!errors.length) errors.push('foes 里没有可用的敌人');
        return empty;
    }
    return { ok: true, enemies, allies, errors, warnings, raw: String(body) };
}

/**
 * 从整段正文里解析战斗信号。
 * @returns {{ok:boolean, enemies:Array, errors:string[], warnings:string[], raw:string, count?:number}}
 */
export function parseBattleSignal(text, pack) {
    const all = extractSignals(text);
    if (!all.length) {
        return { ok: false, enemies: [], errors: [], warnings: [], raw: '', none: true };
    }
    const last = all[all.length - 1];
    const r = parseSignalBody(last.body, pack);
    if (all.length > 1 && r.ok) {
        r.warnings = r.warnings.concat(['正文里有 ' + all.length + ' 个 BATTLE_SIGNAL，只处理最后一个']);
    }
    // 信号之后还有正文 = 违反了「交手前停笔」，记 warning 但照样处理
    const tail = String(text == null ? '' : text).slice(last.end).trim();
    if (r.ok && tail) {
        r.warnings = r.warnings.concat(['BATTLE_SIGNAL 之后仍有正文（协议要求它是最后一行）']);
    }
    return { ...r, count: all.length };
}

/* ------------------------------------------------------------------ 待战 */

let pending = null;

/**
 * 收下一条待战遭遇（P1-5 的对战按钮读它）。
 * floor / sendDate 是触发楼层的锚点：交战牌固定在那一楼，不跟新楼层跑。
 */
export function setPendingEncounter(signal, sourceText, meta = {}) {
    const floor = Number.isInteger(meta?.floor)
        ? meta.floor
        : (Number.isInteger(signal?.floor) ? signal.floor : null);
    pending = {
        at: Date.now(),
        enemies: (signal && signal.enemies) || [],
        // 临时友方（AI 现场生成，卡里没有）。卡内队友不在这里，由 core/party.js 读。
        allies: (signal && signal.allies) || [],
        warnings: (signal && signal.warnings) || [],
        raw: (signal && signal.raw) || '',
        excerpt: String(sourceText == null ? '' : sourceText).slice(0, 400),
        floor,
        sendDate: meta?.sendDate ?? signal?.sendDate ?? null,
    };
    return pending;
}

export function getPendingEncounter() {
    return pending;
}

export function clearPendingEncounter() {
    const had = !!pending;
    pending = null;
    return had;
}

/**
 * 在聊天里找最后一条带合法 BATTLE_SIGNAL 的 AI 消息。
 * 用于旧存档恢复（旧版逃跑成功会把待战清空、只留下战果牌）。
 */
export function findLatestBattleSignalInChat(chat, pack) {
    if (!Array.isArray(chat)) return null;
    for (let i = chat.length - 1; i >= 0; i--) {
        const m = chat[i];
        if (!m || m.is_user || m.is_system || typeof m.mes !== 'string') continue;
        const sig = parseBattleSignal(m.mes, pack);
        if (sig.ok) return { sig, message: m, index: i };
    }
    return null;
}

/**
 * 旧版自动逃跑的精确锚点：玩家回复里带着那句「逃跑检定」，往上一楼找 BATTLE_SIGNAL。
 * 找不到那条回复时再退回「聊天里最后一条信号」。
 */
export function findLegacyFleeTriggerInChat(chat, pack) {
    if (!Array.isArray(chat)) return null;
    let userIndex = -1;
    for (let i = chat.length - 1; i >= 0; i--) {
        const m = chat[i];
        if (m && m.is_user && typeof m.mes === 'string'
            && m.mes.includes('玩家未进入战斗') && m.mes.includes('逃跑检定：')) {
            userIndex = i;
            break;
        }
    }
    if (userIndex >= 0) {
        for (let i = userIndex - 1; i >= 0; i--) {
            const m = chat[i];
            if (!m || m.is_user || m.is_system || typeof m.mes !== 'string') continue;
            const sig = parseBattleSignal(m.mes, pack);
            if (sig.ok) return { sig, message: m, index: i };
        }
    }
    return findLatestBattleSignalInChat(chat, pack);
}

export default {
    MARK, MAX_UNITS, MAX_COUNT, BANDS,
    tierIndex, bandOf, extractSignals, lastSignalBody,
    parseSignalBody, parseBattleSignal,
    setPendingEncounter, getPendingEncounter, clearPendingEncounter,
    findLatestBattleSignalInChat, findLegacyFleeTriggerInChat,
};
