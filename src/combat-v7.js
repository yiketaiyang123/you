import {compileGear,gearEngine} from './gear_combat.js';
/**
 * src/combat-v7.js — 新战斗引擎（v7）
 * ============================================================================
 * 规则依据：
 *   docs/战斗词条表.md（v1.10 · 61 条）
 *   docs/物品技能生成协议.md（技能 / 目标 / 范围 / 伤害）
 *   已敲定方案/04_UI原型/battle_v7.html
 *
 * 与旧 combat-keeper 的关系：
 *   不复用旧的三击配牌流程。旧文件只留着做历史测试；战斗页与新测试台只走这里。
 *
 * 光环 / 领域（docs/战斗词条表.md §7）：
 *   光环状态「不按回合计时」，只认载体是否有效（§7.10）。载体失效（施法者倒下 /
 *   装备卸下）当场移除该 auraId 的全部状态并写一行战报。
 *
 * 边界：纯计算，不碰 DOM / MVU / AI。结果通过 events + lines 返回。
 */

import { realmRules } from './realm_rules.js';
import { LEXICON, LEXICON_BY_ID, resolveLexRef, valueAt, usableAt } from './lexicon_data.js';
import {
    TIER_COEF as CORE_TIER_COEF, poolsFor, attrReduceRate, armorReduceRate,
} from './core_numbers.js';
import { resolveElements, cardElementInfo, refreshResolvedEffect } from './element_resolver.js';
import { ELEMENT_BY_KEY, ELEMENT_TO_ATTRIBUTE, RARITY_SLOTS } from './element_data.js';
import { normalizeCoreFunction } from './element_effects.js';
import { resolvedError, ELEMENT_RULE_VERSION, describeElementStatus } from './resolved_effect.js';

export const V7_VERSION = '1.0';
export const BEATS_PER_ROUND = 1;       // v7：一个单位一回合只行动一次
export const FRONT_LIMIT = 3;            // 单体技能只够得到前 3 名存活
export const DEF_K = 2000;

/**
 * 评级表 —— 照卡内《战斗协议》「评级(按总值)」逐档对齐：
 *   ≥30 超暴击 2.0 ｜ ≥25 强暴击 1.6 ｜ ≥20 暴击 1.3 ｜ 11-19 有效 1.0
 *   ｜ 8-10 勉强 0.8 ｜ 4-7 擦伤 0.3 ｜ ≤3 失手 0
 * （2026-12-14 修正：原表 ≥25 是 1.5「重击」、8-10 是 0.6「擦伤」、4-7 是 0.4，与协议不符。）
 */
export const GRADES = [
    { min: 30, rate: 2.0, word: '超暴击' },
    { min: 25, rate: 1.6, word: '强暴击' },
    { min: 20, rate: 1.3, word: '暴击' },
    { min: 11, rate: 1.0, word: '有效' },
    { min: 8, rate: 0.8, word: '勉强' },
    { min: 4, rate: 0.3, word: '擦伤' },
];

const ATTRS = ['str', 'agi', 'con', 'int', 'spi'];
const ATTR_CN = { str: '力量', agi: '敏捷', con: '体质', int: '智力', spi: '精神' };
const ELEM = { str: '灼热', agi: '锐风', con: '磐岩', int: '冰冷', spi: '幽冥' };
const RANGE_CAP = { 普通: 2, 优良: 3, 稀有: 4, 史诗: 5, 传说: 6, 神话: 8 };

/**
 * 属性键归一：词条表（lexicon_data）用 **per** 表示精神，引擎五维用 **spi**
 * （与角色快照 / UI 的五维一致）。两边必须认成同一个属性，否则 8 条精神词条
 * （6 条对抗 + 检定+/检定−）会静默取不到属性值——对抗变成纯掷骰、检定加值恒为 0。
 */
function attrKey(k) { return String(k || '') === 'per' ? 'spi' : String(k || ''); }

function num(v, d = 0) {
    const n = Number(v);
    return Number.isFinite(n) ? n : d;
}
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

/* ============================ 随机 ============================ */

function hash32(str) {
    let h = 2166136261 >>> 0;
    const s = String(str);
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
}
function mulberry32(a) {
    let t = a >>> 0;
    return function () {
        t = (t + 0x6D2B79F5) >>> 0;
        let r = Math.imul(t ^ (t >>> 15), 1 | t);
        r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
        return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
}
export function rngFrom(seed) {
    const r = mulberry32(hash32(seed));
    return {
        next: r,
        d20: () => 1 + Math.floor(r() * 20),
    };
}

/* ============================ 单位 ============================ */

function normAttrs(a) {
    const src = a || {};
    const out = {};
    ATTRS.forEach(k => { out[k] = num(src[k] ?? src[ATTR_CN[k]]); });
    // 词条表用 per 表示精神；角色快照 / 卡面也可能直接写 per
    out.spi = num(src.spi ?? src.per ?? src[ATTR_CN.spi]);
    return out;
}
function pool(v, fallback) {
    const n = num(v, NaN);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : Math.floor(fallback);
}
function normalizeLex(list) {
    return (Array.isArray(list) ? list : []).flatMap(x => {
        const ref = resolveLexRef(x);
        if (!ref) return [];
        const turns = Number(x?.turns);
        const target = x && x.target ? String(x.target) : '';
        return [{ ...ref, used: Math.max(0, Math.round(num(x?.used))),
            ...(target ? { target } : {}),
            turns: Number.isFinite(turns) && turns >= 1 ? Math.round(turns) : undefined }];
    });
}

export const DOMAIN_LV = { '领域': 4, '法则': 5, '权柄': 6 };
/** 装备光环等级按武器品质取（§7.5）：史诗 1 / 传说 2 / 神话 3。 */
export const EQUIP_AURA_LV = { '史诗': 1, '传说': 2, '神话': 3 };

/**
 * 装备光环词条归一化（§7.1 §7.4 §7.5 §7.10）。
 * 硬限制：只有「自身有 1–3 级版本」（起始等级 ≤ 3）的词条能转装备光环，
 * 所以断江 / 乱星 / 镇天 / 真实伤害 / 忽盾 / 绝对命中永远进不了武器光环。
 * 不合规矩的条目直接丢掉，不报错——生成侧该拦，引擎只保证不结算出逆天光环。
 */
function normalizeAuraLex(list) {
    return (Array.isArray(list) ? list : []).map(x => {
        if (typeof x === 'string') return { id: x, lv: 1, src: '' };
        return {
            id: String(x && (x.id || x.name) || ''),
            lv: clamp(Math.round(num(x && x.lv, 1)), 1, 3),
            src: String(x && (x.src || x.from || x.equip) || ''),
        };
    }).filter(x => {
        const entry = LEXICON_BY_ID.get(x.id);
        return !!entry && entry.lvMin <= 3;
    });
}
function tierIndex(level) {
    return clamp(Math.ceil(num(level, 1) / 4) - 1, 0, 6);
}
/** 战斗层级系数：与 core_numbers.TIER_COEF 同一张表（单源）。 */
function tierCoef(level) { return CORE_TIER_COEF[tierIndex(level)] || CORE_TIER_COEF[0]; }

// MVU 的原始技能只有标签，测试台技能则已经带有结构化 domain。
function prepareSkill(skill) {
    if (!skill || typeof skill !== 'object') return skill;
    skill = normalizeElementSpec(skill);
    const tags = (Array.isArray(skill.tags) ? skill.tags : [skill.tags]).join(' ');
    const kind = tags.match(/(?:特性\s*[:：]\s*|^|[［\[\s])(领域|法则|权柄)(?=$|[］\]\s])/u)?.[1];
    if (skill.domain || !kind || /被动/.test(skill.type || '')) return skill;
    const entries = normalizeLex(skill.lex).map(({id,lv})=>({id,lv}));
    if (!entries.length) return skill;
    return { ...skill, kind: skill.kind || 'act', target: skill.target || '全体友方',
        domain: { kind, name: skill.name, lv: DOMAIN_LV[kind], entries } };
}

/* ============================ 元素效果接入 ============================ */

// 基础词条仅使用自己的等级，不占元素槽。旧卡未声明时沿用原效果。
export const ACTION_VALUES = {
    预攻:[8,12,16,22,30,40], 援护:[10,15,20,30,40,50],
    治疗:[5,8,12,16,21,28], 迅捷:[2,4,6,8,11,14], 招架:[12,18,25,32,40,50],
};
export function actionAffix(c) {
    let input = c.basicAffix ?? c.baseAffix ?? c['基础词条'] ?? c.fields?.['基础词条'];
    if (input == null) {
        for (const text of [c.effectText,c['效果'],c.fields?.['效果'],c.raw,c.desc]) {
            const lines=String(text||'').match(/基础词条[ \t]*[:：][^\r\n]*/g);
            if(!lines)continue;
            if(lines.length!==1)return {error:'动作技能只能有一条基础词条'};
            input=lines[0].replace(/^基础词条[ \t]*[:：]/,'').trim();
            break;
        }
    }
    if(input==null)return null;
    const m = typeof input === 'object' ? [null,input.lv??input.level,input.name] :
        String(input).trim().match(/^[［【\[]?\s*([ⅠⅡⅢⅣⅤⅥ1-6])\s*(预攻|援护|治疗|迅捷|招架)\s*[］】\]]?$/);
    const lv = Number(m?.[1]) || ' ⅠⅡⅢⅣⅤⅥ'.indexOf(String(m?.[1]));
    const name=m?.[2], value=ACTION_VALUES[name]?.[lv-1];
    return value ? {name,lv,value} : {error:'基础词条须为一条Ⅰ至Ⅵ级动作词条'};
}
function useAffix(st, f, card, targets) {
    const a=card.basicAffix;
    if(!a)return;
    const {name,lv,value}=a;
    const recipients=['援护','治疗'].includes(name)?targets:[f];
    for(const t of recipients){
        const s={id:'action-'+name,sign:'pos',lv,name,turns:2};
        let healed=0;
        if(name==='治疗'){
            healed=activeHeal(st,f,t,card,t.hp.max*value/100*(1-healReduceOf(st,t)));
            statHeal(st,t,healed);
        }else{
            if(name==='援护') Object.assign(s,{id:'cover-from:'+f.id,coverFrom:f.id,coverPct:value});
            if(name==='预攻') s.preAttack=value;
            if(name==='迅捷') s.mods={init:value};
            if(name==='招架') s.parry=value;
            addStatus(t,s);
        }
        pushLine(st,f.name+' · '+name+' → '+t.name+' '+(name==='治疗'?'+'+healed:name==='迅捷'?'先攻 +'+value:value+'%'));
        pushEvent(st,{kind:'action-affix',actorId:f.id,targetId:t.id,name,level:lv,skill:card.name,amount:value,heal:healed,value:healed});
    }
}

function inferCardKind(c) {
    if (!c) return 'atk';
    if(!c.kind && actionAffix(c))return 'act';
    return c.kind || (num(c.power) > 0 ? 'atk'
        : c.heal > 0 ? 'heal'
            : c.slotCost === 'action' ? 'act' : 'atk');
}

function textOfCardSpec(c) {
    if (!c || typeof c !== 'object') return '';
    const parts = [];
    const add = v => {
        if (v == null) return;
        if (typeof v === 'string') parts.push(v);
        else if (Array.isArray(v)) parts.push(v.map(String).join(' '));
        else if (typeof v === 'object') parts.push(JSON.stringify(v));
    };
    ['tags', 'tag', 'type', 'effectText', 'desc', 'raw', 'elementsText', 'name'].forEach(k => add(c[k]));
    return parts.join(' ');
}

function coreFunctionOfSpec(c, kind) {
    if (!c) return '功能';
    const explicit = c.coreFunction ?? c.core_function ?? c['核心功能'];
    if (explicit != null && explicit !== '') return normalizeCoreFunction(explicit);
    const m = textOfCardSpec(c).match(/核心功能\s*[:：]\s*(伤害|治疗|控制|增益|减益|功能)/);
    if (m) return m[1];
    if (kind === 'heal') return '治疗';
    if (kind === 'atk' || kind === 'basic') return '伤害';
    const m2 = textOfCardSpec(c).match(/(控制|减益|增益|治疗|功能)/);
    return m2 ? m2[1] : '功能';
}

/* ============================ 原始中文字段标准化 ============================ */

const SPEC_QUALITY_KEYS = ['quality', 'q', 'rarity', '品质', '稀有度', '品阶', '品级'];
const SPEC_ATTR_CN = ['力量', '敏捷', '体质', '智力', '精神'];

/** 品质：中文「品质」与英文 quality/q/rarity 等价。 */
function specQuality(c) {
    if (!c || typeof c !== 'object') return '';
    for (const k of SPEC_QUALITY_KEYS) {
        const v = c[k];
        if (v == null) continue;
        const s = String(v).trim();
        if (s) return s;
    }
    return '';
}

/** 属性词 → 中文五维（力量/敏捷/体质/智力/精神）；不认识的返回 ''。 */
function specAttrLabel(v) {
    if (v == null || v === '' || typeof v === 'object') return '';
    const s = String(v).trim();
    if (!s) return '';
    if (ATTR_CN[s]) return s;
    const key = attrKey(s.toLowerCase());
    return ATTR_CN[key] || '';
}

/**
 * 从标签里提取关联属性。
 * 只认「单独成项」的标签（［力量］ / 力量 / ［关联属性：力量］）；
 * ［力量检定：+5］ 这类词条不是关联属性，不能拿来顶首元素校验。
 */
function specAttrFromTags(raw) {
    if (raw == null) return '';
    const items = [];
    const collect = (v, depth) => {
        if (v == null || depth > 3) return;
        if (Array.isArray(v)) { v.forEach(x => collect(x, depth + 1)); return; }
        if (typeof v === 'object') {
            Object.keys(v).forEach(k => { if (v[k] !== false && v[k] != null) items.push(String(k)); });
            return;
        }
        items.push(String(v));
    };
    collect(raw, 0);
    for (const item of items) {
        const brackets = item.match(/[［\[【]([^［］\[\]【】]+)[］\]】]/g);
        const parts = brackets && brackets.length
            ? brackets.map(b => b.replace(/^[［\[【]\s*|\s*[］\]】]$/g, ''))
            : [item];
        for (const part of parts) {
            const s = String(part).trim();
            if (SPEC_ATTR_CN.includes(s)) return s;
            const m = s.match(/^(?:关联属性|属性|attribute)\s*[:：]\s*(力量|敏捷|体质|智力|精神)$/i);
            if (m) return m[1];
        }
    }
    return '';
}

/** 关联属性：attribute/associatedAttribute/关联属性 优先，其次 attr，最后标签里的 ［力量］。 */
function specAttribute(c) {
    if (!c || typeof c !== 'object') return '';
    for (const k of ['attribute', 'associatedAttribute', '关联属性']) {
        const v = c[k];
        if (v == null || v === '' || typeof v === 'object') continue;
        const s = String(v).trim();
        if (s) return specAttrLabel(s) || s;   // 不认识的显式关联属性交给解析器报「未知关联属性」
    }
    const a = specAttrLabel(c.attr) || specAttrLabel(c['属性']);
    if (a) return a;
    return specAttrFromTags(c.tags != null ? c.tags : (c.tag != null ? c.tag : c['标签']));
}

function specEffectText(raw, depth = 0) {
    if (raw == null || depth > 4) return '';
    if (typeof raw === 'string') return raw.replace(/\\n/g, '\n');
    if (Array.isArray(raw)) return raw.map(x => specEffectText(x, depth + 1)).filter(Boolean).join('\n');
    if (typeof raw === 'object') {
        return Object.keys(raw).map(k => {
            const v = raw[k];
            return (typeof v === 'string' || typeof v === 'number') ? (k + '：' + v) : specEffectText(v, depth + 1);
        }).filter(Boolean).join('\n');
    }
    return String(raw);
}

/**
 * 进入引擎的原始装备/技能（中文键）→ 统一标准化成引擎读的规范字段。
 *   品质→quality、关联属性/标签里的［力量］→attribute、名称→name、元素→elements、
 *   标签→tags、类型→type（原词原义，后续靠 equipCarrierOf 判武器/防具/饰品）、
 *   效果/效果行/effect(s)→effectText、描述→desc。
 * 只做字段别名与格式归一，不替调用方补规则或数值：缺品质、槽位不符、首元素不符
 * 仍由 cardElementInfo / resolveElements 原样拒绝。
 */
function normalizeElementSpec(c) {
    if (!c || typeof c !== 'object') return c;
    const has = v => v !== undefined && v !== null && v !== '';
    let out = null;
    const set = (k, v) => {
        if (!has(v)) return;
        if (out === null) out = { ...c };
        out[k] = v;
    };
    const name = has(c.name) ? c.name : (c.n || c['名称'] || c['名字'] || c['技能名'] || c['技能名称']);
    if (!has(c.name) && has(name)) set('name', String(name));
    const q = specQuality(c);
    if (q && c.quality !== q) set('quality', q);
    const attr = specAttribute(c);
    if (attr && c.attribute !== attr) set('attribute', attr);
    if (!has(c.tags)) {
        if (has(c['标签'])) set('tags', c['标签']);
        else if (has(c.tag)) set('tags', c.tag);
    }
    if (!has(c.type) && has(c['类型'])) set('type', c['类型']);
    if (!has(c.elements)) {
        if (has(c['元素'])) set('elements', c['元素']);
        else if (has(c.element)) set('elements', c.element);
    }
    if (!has(c.effectText)) {
        const rawFx = c['效果'] !== undefined ? c['效果']
            : (c['效果行'] !== undefined ? c['效果行']
                : (c.effect !== undefined ? c.effect : c.effects));
        const fx = specEffectText(rawFx);
        if (fx) set('effectText', fx);
    }
    if (!has(c.desc) && has(c['描述'])) set('desc', String(c['描述']));
    if (!has(c.target) && !has(c.targetMode) && has(c['目标'])) set('target', c['目标']);
    if (!has(c.coreFunction) && has(c['核心功能'])) set('coreFunction', c['核心功能']);
    if (!has(c.power) && has(c['威力'])) set('power', c['威力']);
    return out || c;
}

function equipCarrierOf(item) {
    if (!item || typeof item !== 'object') return 'accessory';
    const parts = [item.slot, item.slotName, item.equipSlot, item.type, item.类型, item['类型'], item['部位']]
        .filter(v => v != null && v !== '').map(String);
    const t = parts.join(' ');
    if (/武器|weapon|主手|副手|剑|刀|枪|斧|锤|弓|弩|法杖|杖|匕|刃|拳套|法器|魔导书|水晶球|法书|鞭|锏|戟|矛|镰|棍/i.test(t)) return 'weapon';
    // 防具：协议里的具体形态（重甲/轻甲/披风/盾/头盔/靴…）都要归到 armor，
    // 否则披风、斗篷这类会被误当成饰品，防御类元素效果走错载体。
    if (/防具|护具|护甲|装甲|armou?r|甲|衣|袍|服|披风|斗篷|盾|盔|帽|靴|鞋|手套|护腕|护手|护腿|面罩|腰带|belt|cloak|robe|boots?|shoes?|helmet|helm|shield|glove|gauntlet|greave/i.test(t)) return 'armor';
    if (/饰品|首饰|配件|accessory|jewel(?:le)?ry|trinket|戒|项链|吊坠|护符|徽章|手镯|镯|玉佩|耳环|耳坠|印记/i.test(t)) return 'accessory';
    return 'accessory';
}

function cardCarrierOf(c, kind) {
    if (!c) return 'action';
    if (c.passive) return 'passive';
    if (c.item) return 'consumable';
    if (kind === 'atk' || kind === 'basic') return 'attack';
    return 'action';
}

/** 把一个卡牌/技能/装备规格解析成 ResolvedEffect；失败返回统一错误对象。 */
export function resolveSpecToEffect(c, owner, elements, carrierOverride) {
    if (!c) return resolvedError('缺少卡牌数据');
    c = normalizeElementSpec(c);
    const kind = inferCardKind(c);
    const carrier = carrierOverride || cardCarrierOf(c, kind);
    const coreFunction = coreFunctionOfSpec(c, kind);
    const targetMode = normalizeTarget(c);
    const q = specQuality(c);
    const attribute = specAttribute(c) || undefined;
    try {
        return resolveElements({
            elements,
            attribute,
            rarity: q, readExisting:true,
            coreFunction,
            carrier,
            targetMode,
            domainOption: c.domainOption ?? c.domainChoice,
            lawOption: c.lawOption ?? c.lawChoice,
            authorityOption: c.authorityOption ?? c.authorityChoice,
            promotion: c.promotion ?? c.rank,
        });
    } catch (err) {
        return resolvedError(err && err.message ? err.message : String(err));
    }
}

function exceedsQuality(spec){
    const limit=RARITY_SLOTS[specQuality(spec)];
    if(!limit)return false;
    return [spec.resolvedEffect?.elements,cardElementInfo(spec).elements].some(list=>Array.isArray(list)&&list.some(e=>e.level>limit));
}
function attachResolvedSpec(spec, owner, carrierOverride) {
    if (!spec || typeof spec !== 'object') return spec;
    const s = normalizeElementSpec(spec);
    if(exceedsQuality(s))return {...s,resolvedEffect:resolvedError('元素等级超过品质上限')};
    if (s.resolvedEffect) {
        const cached=s.resolvedEffect;
        if(carrierOverride==='armor'&&!cached.gear&&cached.elements?.length)
            return {...s,resolvedEffect:resolveSpecToEffect(s,owner,cached.elements,carrierOverride)};
        return {...s,resolvedEffect:refreshResolvedEffect(cached)};
    }
    const info = cardElementInfo(s);
    if (!info.has) return s;
    const eff = info.elements
        ? resolveSpecToEffect(s, owner, info.elements, carrierOverride)
        : resolvedError(info.error || '无法解析元素文本');
    return { ...s, resolvedEffect: eff, hasElementData: true };
}

/** 把卡牌上的元素解析结果挂到单位身上，刷新后直接复用，不重新解析正文。 */
function attachResolvedList(list, owner, carrierOverride, equipMode) {
    return (Array.isArray(list) ? list : []).map(s => {
        if (!s || typeof s !== 'object') return s;
        const carrier = equipMode ? equipCarrierOf(s) : carrierOverride;
        const r = attachResolvedSpec(s, owner, carrier);
        if (r && r.resolvedEffect && !r.hasElementData) return { ...r, hasElementData: true };
        return r;
    });
}

export function createFighter(spec = {}) {
    const level = clamp(Math.round(num(spec.level, 1)), 1, 99);
    // HP / MP / SP 上限：调用方给了就用给的；没给才照《角色生成》换算
    // （HP = 体质×100×HP乘数 + 五维总和；MP = (智+精)×50×MP/SP乘数；SP = (力+敏)×50×MP/SP乘数）。
    // 旧兜底是 100×层级系数 —— 那是伤害缩放系数，不是资源乘数，且漏了五维总和。
    const auto = poolsFor(normAttrs(spec.attrs), level);
    const hpMax = pool(spec.hp && spec.hp.max, auto.hp);
    const mpMax = pool(spec.mp && spec.mp.max, auto.mp);
    const spMax = pool(spec.sp && spec.sp.max, auto.sp);
    const rawSkills = [
        ...(Array.isArray(spec.skills) ? spec.skills : []),
        ...(Array.isArray(spec.passiveSkills) ? spec.passiveSkills.map(s => (s && typeof s === 'object' ? { passive: true, ...s } : s)) : []),
    ];
    const rawEquip = Array.isArray(spec.equip) ? spec.equip.slice()
        : (Array.isArray(spec.equipment) ? spec.equipment.slice() : []);
    const f = {
        id: String(spec.id || spec.name || ('u' + Math.random().toString(36).slice(2, 7))),
        name: String(spec.name || '无名者'),
        side: spec.side === 'enemy' ? 'enemy' : 'ally',
        level,
        tier: num(spec.tier, tierIndex(level) + 1),
        pos: Math.max(1, Math.round(num(spec.pos, 1))),
        attrs: normAttrs(spec.attrs),
        atk: num(spec.atk),
        def: num(spec.def),
        hit: num(spec.hit),
        eva: num(spec.eva),
        hp: { cur: clamp(num(spec.hp && spec.hp.cur, hpMax), 0, hpMax), max: hpMax },
        mp: { cur: clamp(num(spec.mp && spec.mp.cur, mpMax), 0, mpMax), max: mpMax },
        sp: { cur: clamp(num(spec.sp && spec.sp.cur, spMax), 0, spMax), max: spMax },
        shield: Math.max(0, num(spec.shield)),
        lex: normalizeLex([...(Array.isArray(spec.lex)?spec.lex:[]), ...rawSkills.filter(s=>s?.passive && !s.craftOnly).flatMap(s=>s.lex || [])]),
        // 装备光环（§7.1）：只有武器能带，拿在身上就生效、无需释放。
        // 每条记 src（装备实例名），auraId = 持有者 + 装备实例 + 词条位。
        auraLex: normalizeAuraLex(spec.auraLex),
        status: [],
        skills: rawSkills.filter(s => s && !s.passive && !s.craftOnly).map(prepareSkill),
        passiveSkills: rawSkills.filter(s => s && s.passive && !s.craftOnly).slice(),
        // 装备/武器/防具/饰品的元素组合：只编译成持有者的常驻效果，不占行动槽。
        equip: rawEquip,
        items: Array.isArray(spec.items) ? spec.items.slice() : [],
        elementEffects: [],
        elementTriggers: { onHit: [], onAttacked: [] },
        // 单位来源标记（v2.17）：卡内队友 / AI 临时友方。
        // 收战只写主角一个人，UI 也要靠它区分「卡里的人」和「AI 现编的人」。
        boss: spec.boss === true || spec.isBoss === true,
        clusterSize: Math.max(1,Math.min(30,Math.floor(num(spec.clusterSize,1)))),
        appearance: spec.appearance || {},
        fromCard: spec.fromCard === true,
        fromAI: spec.fromAI === true,
        cd: {},
        uses: {},
        alive: true,
        slots: { attack: false, action: false },
        guard: 0,
        turnCount: 0,
        // 敌方意图（每回合开始由 refreshIntents 填）：确定的攻击牌预告
        intent: '',
        intentKind: 'idle',
        intentCard: '',
    };
    f.alive = f.hp.cur > 0;
    // 元素解析结果挂在卡牌上随战斗存档一起保存；刷新后不重掷、不重解析正文。
    f.skills = attachResolvedList(f.skills, f, null);
    f.items = attachResolvedList(f.items, f, 'consumable');
    f.passiveSkills = attachResolvedList(f.passiveSkills, f, 'passive');
    f.equip = attachResolvedList(f.equip, f, null, true);
    compileElementPassives(f);
    return f;
}

/* ============================ 词条读取 ============================ */

/**
 * 单位当前生效的词条：常驻 lex + 由技能/道具挂上的状态词条。
 * 同一个词条同名只取最高等级（状态刷新，不叠层）。
 */
export function lexRefs(unit) {
    const out = [];
    (unit && unit.lex || []).forEach(item => {
        const entry = LEXICON_BY_ID.get(item.id);
        if (entry && usableAt(entry, item.lv)) out.push({ entry, lv: item.lv, item });
    });
    (unit && unit.status || []).forEach(s => {
        if (!s || !s.lexId) return;
        const entry = LEXICON_BY_ID.get(s.lexId);
        const lv = s.lv || 1;
        if (entry && usableAt(entry, lv)) out.push({ entry, lv, item: s });
    });
    return out;
}
/** 词条数值：优先用正文里写出的绝对值，缺省才按等级查表。 */
function refValue(ref) {
    if (!ref) return 0;
    const raw = ref.value != null ? ref.value : (ref.item && ref.item.value);
    const explicit = Number(raw);
    if (raw != null && raw !== '' && Number.isFinite(explicit)) return explicit;
    return num(valueAt(ref.entry, ref.lv));
}
function lexValues(unit, hook) {
    return lexRefs(unit).filter(x => x.entry.hook === hook);
}
function lexSum(unit, hook) {
    return lexValues(unit, hook).reduce((a, x) => a + refValue(x), 0);
}
function attrBonus(unit, attr) {
    const key = attrKey(attr);
    return lexRefs(unit).reduce((a, x) => {
        if (x.entry.hook !== 'check_up' && x.entry.hook !== 'check_down') return a;
        if (attrKey(x.entry.attr) !== key) return a;
        const v = refValue(x);
        return a + (x.entry.hook === 'check_down' ? -v : v);
    }, 0);
}
function statusAttrBonus(unit, attr) {
    const key = attrKey(attr);
    const alt = key === 'spi' ? 'per' : key;      // 状态里可能还留着 per 写法
    return (unit && unit.status || []).reduce((a, s) => {
        if (!s || !s.attr) return a;
        return a + num(s.attr[key] ?? s.attr[alt]);
    }, 0);
}
function statMods(unit) {
    const out = { hit: 0, eva: 0, init: 0, resist: 0, dmgIn: 0 };
    lexRefs(unit).forEach(ref => {
        const entry = ref.entry;
        const v = refValue(ref);
        switch (entry.hook) {
            case 'hit_up': out.hit += v; break;
            case 'hit_down': out.hit -= v; break;
            case 'eva_up': out.eva += v; break;
            case 'eva_down': out.eva -= v; break;
            case 'init_up': out.init += v; break;
            case 'fortify': out.dmgIn += v; break;
            case 'resist_up': out.resist += v; break;
            case 'resist_down': out.resist -= v; break;
            default: break;
        }
    });
    (unit && unit.status || []).forEach(s => {
        if (s && s.mods) {
            out.hit += num(s.mods.hit);
            out.eva += num(s.mods.eva);
            out.init += num(s.mods.init);
            out.resist += num(s.mods.resist);
            out.dmgIn += num(s.mods.dmgIn);
        }
    });
    return out;
}
function hasLex(unit, hook) { return lexValues(unit, hook).length > 0; }
function firstLex(unit, hooks) {
    const names = Array.isArray(hooks) ? hooks : [hooks];
    return lexRefs(unit).find(x => names.includes(x.entry.hook)) || null;
}
/* ============================ 目标 / 卡 ============================ */

const TARGET_MAP = [
    [/^自身$/, 'self'],
    [/^单体友方$/, 'ally'],
    [/^2名友方$|^2个友方$/, 'twoAllies'],
    [/^全体友方$|^友方全体$/, 'allAllies'],
    [/^单体敌方$/, 'enemy'],
    [/^全体敌方$|^敌方全体$/, 'allEnemies'],
    [/^2名敌方$|^2个敌方$/, 'twoEnemies'],
    [/^3名敌方$|^3个敌方$/, 'threeEnemies'],
    [/^环境$/, 'environment'],
];

export function normalizeTarget(spec = {}) {
    const raw = String(spec.target || spec.targetMode || '').trim();
    const en = {
        self: 'self', ally: 'ally', twoAllies: 'twoAllies', allAllies: 'allAllies', enemy: 'enemy',
        allEnemies: 'allEnemies', twoEnemies: 'twoEnemies', threeEnemies: 'threeEnemies',
        environment: 'environment',
    };
    if (en[raw]) return en[raw];
    // AOE 标记优先于单目标字样：battle_v7 的原型用 aoe/aoeBuff/teamBuff 表示全体。
    if (spec.aoeBuff) return 'allEnemies';
    if (spec.teamBuff) return 'allAllies';
    if (spec.aoe) return /友|ally/i.test(raw) ? 'allAllies' : 'allEnemies';
    for (const [re, mode] of TARGET_MAP) if (re.test(raw)) return mode;
    if (spec.self) return 'self';
    // 旧存档中未指定施用对象的自用药水，不能推断成指向队友的治疗牌。
    if (!raw && spec.item && (spec.kind === 'heal' || spec.heal > 0)) return 'self';
    if (spec.kind === 'defend' || spec.kind === 'flee') return 'self';
    if (spec.kind === 'heal' || spec.heal > 0) return 'ally';
    return 'enemy';
}
function targetCount(mode) {
    if (mode === 'twoEnemies' || mode === 'twoAllies') return 2;
    if (mode === 'threeEnemies') return 3;
    if (mode === 'allEnemies' || mode === 'allAllies') return Infinity;
    return 1;
}
function parseRange(card) {
    let r = num(card.range, 0);
    if (!r && card.tags) {
        const m = String(card.tags).match(/范围\s*[:：]\s*(\d+)/);
        if (m) r = num(m[1]);
    }
    return Math.max(0, r);
}
/**
 * 协议技能把伤害写成效果行（［60%物理伤害］），数值不在 base.power 里。
 * 卡池对象可能只带 effectText / effects / desc，所以这里补读一次。
 * 多行 60% = 多段；单行 100% = 一段。显式 pct/hits 永远优先。
 */
function damagePatternFrom(card) {
    if (card && (card.pct != null || card.multiplier != null || card.damagePct != null)) {
        return { pct: num(card.pct ?? card.multiplier ?? card.damagePct, 1), hits: Math.max(1, num(card.hits, 1)) };
    }
    const bits = [];
    const add = v => { if (v != null) bits.push(typeof v === 'string' ? v : JSON.stringify(v)); };
    add(card && card.effectText);
    add(card && card.desc);
    add(card && card.tags);
    add(card && card.raw);
    add(card && card.effects);
    const text = bits.join(' ');
    const matches = [...text.matchAll(/(\d+(?:\.\d+)?)\s*%\s*(?:物理|灼热|冰冷|锐风|磐岩|幽冥|精神)?\s*伤害/g)]
        .map(m => num(m[1]) / 100).filter(v => v > 0);
    if (matches.length) return { pct: Math.max(...matches), hits: Math.max(1, matches.length) };
    return { pct: 1, hits: Math.max(1, num(card.hits, 1)) };
}
function cardSlot(card) {
    if (!card) return 'action';
    if (card.kind === 'atk' || card.kind === 'basic') return 'attack';
    return 'action';
}
function normalizeCard(input, owner) {
    if (!input) return null;
    const c = normalizeElementSpec(typeof input === 'string' ? { name: input } : Object.assign({}, input));
    const name = String(c.name || c.n || c['名称'] || c['名字'] || '').trim();
    if (!name) return null;
    const kind = inferCardKind(c);
    const pat = damagePatternFrom(c);
    const targetMode = normalizeTarget(c);
    const rawRange = parseRange(c);
    const q = specQuality(c);
    const range = q && RANGE_CAP[q] ? Math.min(rawRange, RANGE_CAP[q]) : rawRange;
    const costRaw = c.cost != null ? c.cost : (c.base && c.base.cost);
    const costMp = c.item && kind==='heal' ? 0 : Number(c.mp != null ? c.mp : (costRaw && typeof costRaw === 'object' ? costRaw.mp : costRaw)) || 0;
    const costSp = Number(c.sp != null ? c.sp : (costRaw && typeof costRaw === 'object' ? costRaw.sp : 0)) || 0;
    const elementInfo = cardElementInfo(c);
    let resolvedEffect = refreshResolvedEffect(c.resolvedEffect) || null;
    if(exceedsQuality(c)) resolvedEffect=resolvedError('元素等级超过品质上限');
    if (!resolvedEffect && elementInfo.has) {
        resolvedEffect = elementInfo.elements
            ? resolveSpecToEffect(c, owner, elementInfo.elements)
            : resolvedError(elementInfo.error || '无法解析元素文本');
    }
    const hasElementData = elementInfo.has || !!c.resolvedEffect;
    const elementAttrKey = elementInfo.elements && elementInfo.elements[0]
        ? ELEMENT_BY_KEY[elementInfo.elements[0].key].attrKey : null;
    return {
        ...c,
        name,
        kind,
        basicAffix: actionAffix(c),
        speed: c.speed || c.costSlot || (kind === 'atk' ? 'attack' : 'action'),
        power: num(c.power || (c.base && c.base.power)),
        absoluteDamage: Math.max(0, num(c.absoluteDamage)),
        pct: Math.max(0, pat.pct),
        hits: Math.max(1, c.hits != null ? num(c.hits, 1) : pat.hits),
        heal: num(c.heal || (c.base && c.base.heal)),
        shield: num(c.shield),
        cost: {
            mp: Math.max(0, costMp),
            sp: Math.max(0, costSp),
        },
        cd: Math.max(0, num(c.cd)),
        uses: Math.max(0, num(c.uses)),
        aoe: !!c.aoe || targetMode === 'allEnemies' || targetMode === 'allAllies',
        targetMode,
        targetCount: targetCount(targetMode),
        range,
        attr: c.attr || (c.mainAttr) || elementAttrKey || null,
        dmgType: c.dmgType || String(c.effectText||c.效果||'').match(/灼热|锐风|磐岩|冰冷|幽冥/)?.[0] || null,
        lex: normalizeLex(c.lex).map(x => ({ ...x, entry: LEXICON_BY_ID.get(x.id) })).filter(x => x.entry),
        ownerId: owner ? owner.id : '',
        resolvedEffect,
        hasElementData,
    };
}
export function cardsOf(unit) {
    const out = [];
    (unit && unit.skills || []).forEach(s => {
        const c = normalizeCard(s, unit);
        if (c) out.push(c);
    });
    (unit && unit.items || []).forEach(s => {
        const c = normalizeCard(Object.assign({ item: true }, s), unit);
        if (c) out.push(c);
    });
    if (!out.some(c => c.basic)) out.push(normalizeCard({ name: '普通攻击', kind: 'atk', basic: true, power: 0 }, unit));
    if (!out.some(c => c.kind === 'defend')) out.push(normalizeCard({ name: '防御', kind: 'defend', target: 'self' }, unit));
    return out;
}

/** 将元素卡编译为可供 UI、战斗日志和战斗执行层复用的解析结果。 */
export function resolveCardEffect(card, owner = null) {
    if (!card || typeof card !== 'object') return null;
    const c = normalizeElementSpec(card);
    const info = cardElementInfo(c);
    if (!info.has) return refreshResolvedEffect(c.resolvedEffect) || null;
    if (!info.elements) return resolvedError(info.error || '无法解析元素文本');
    return resolveSpecToEffect(c, owner, info.elements);
}

/* ============================ 战斗状态 ============================ */

export function createBattle(opts = {}) {
    const seed = String(opts.seed || Date.now());
    const st = {
        v: 7,
        elementRulesVersion:ELEMENT_RULE_VERSION,
        seed,
        name: opts.name || '遭遇战',
        round: 0,
        beat: 0,
        beatsPerRound: 1,
        actions: 0,
        phase: 'round',
        order: [],
        turnIndex: -1,
        activeId: '',
        allies: (opts.allies || []).map(s => createFighter({ ...s, side: 'ally' })),
        enemies: (opts.enemies || []).map(s => createFighter({ ...s, side: 'enemy' })),
        lines: [],
        events: [],
        itemUses: [],
        auras: [],
        zones: [],
        // 我方战果统计（结算面板用）：造成/承受/治疗/命中数/出手数/最重一击/出牌数
        stat: { dealt: 0, taken: 0, heal: 0, hit: 0, all: 0, best: 0, acts: 0 },
        over: false,
        outcome: '',
        startedAt: Date.now(),
        focusFire: opts.focusFire || '',
        // 队友 id → 指定支援目标 id（原型 S.support）；空对象表示没人被指定
        support: (opts.support && typeof opts.support === 'object') ? { ...opts.support } : {},
        tactic: opts.tactic || 'focus',
        rngSeed: seed,
    };
    // 装备光环：拿在身上就生效，无需释放（§7.1）。开战即挂到同侧全体。
    allFighters(st).forEach(f => {
        (f.auraLex || []).forEach((x, i) => {
            applyAura(st, {
                kind: 'equip',
                ownerId: f.id,
                source: x.src || '武器',
                name: (x.src || '武器') + '的光环',
                auraId: ['equip', f.id, x.src || '', x.id, i].join(':'),
                entries: [{ id: x.id, lv: x.lv }],
            });
        });
    });
    beginRound(st);
    return st;
}

/** Recompile old saved skills and passive carriers without replaying historical actions. */
export function refreshBattleElements(st){
    if(!st||st.elementRulesVersion===ELEMENT_RULE_VERSION)return st;
    for(const f of allFighters(st)){
        f.skills=attachResolvedList(f.skills,f);
        f.items=attachResolvedList(f.items,f,'consumable');
        f.passiveSkills=attachResolvedList(f.passiveSkills,f,'passive');
        f.equip=attachResolvedList(f.equip,f,null,true);
        f.status=(f.status||[]).filter(s=>!String(s.id).startsWith('elem-static:'));
        compileElementPassives(f);
    }
    for(const aura of st.auras||[]){
        if(!aura.elementDomain)continue;
        const owner=findFighter(st,aura.ownerId);
        const card=owner?.skills.find(c=>c.name===aura.source),eff=card?.resolvedEffect;
        if(!eff?.valid||!eff.domain?.eligible)continue;
        aura.effectChain=eff.effectChain.map(e=>({...e,group:true}));
        aura.ruleMods=eff.domain.ruleMods.map(m=>({...m}));
        aura.options=eff.domain.options;
        aura.choice=eff.domain.choice;
        aura.visualDescription=eff.domain.visualDescription;
    }
    st.elementRulesVersion=ELEMENT_RULE_VERSION;
    return st;
}

export function allFighters(st, aliveOnly = false) {
    const list = (st.allies || []).concat(st.enemies || []);
    return aliveOnly ? list.filter(f => f && f.alive) : list;
}
export function sideOf(st, side, aliveOnly = true) {
    const list = side === 'enemy' ? (st.enemies || []) : (st.allies || []);
    return aliveOnly ? list.filter(f => f && f.alive) : list;
}
export function findFighter(st, id) {
    return allFighters(st).find(f => f.id === id || f.name === id) || null;
}
export function currentFighter(st) {
    return findFighter(st, st.activeId);
}
function rngFor(st, salt) {
    return rngFrom([st.seed, st.round, st.beat, st.actions, salt].join('|'));
}
function pushLine(st, line) {
    if (!line) return;
    st.lines.push(String(line));
}
function pushEvent(st, ev) {
    st.events.push(Object.assign({ round: st.round, beat: st.beat }, ev));
}

/* ============================ 统计（我方战果） ============================ */

function statOf(st) {
    if (!st.stat) st.stat = { dealt: 0, taken: 0, heal: 0, hit: 0, all: 0, best: 0, acts: 0 };
    return st.stat;
}
/** 一次攻击检定（命中或失手都算一次出手）。 */
function statSwing(st, actor, hit) {
    if (!actor || actor.side !== 'ally') return;
    const s = statOf(st);
    s.all += 1;
    if (hit) s.hit += 1;
}
/** 一笔伤害：按「谁造成 / 谁承受」分别计入我方战果。 */
function statDamage(st, actor, target, dmg) {
    const n = Math.max(0, Math.round(num(dmg)));
    if (!n) return;
    const s = statOf(st);
    if (actor && actor.side === 'ally') {
        s.dealt += n;
        if (n > s.best) s.best = n;
    }
    if (target && target.side === 'ally') s.taken += n;
}
function statHeal(st, target, amount) {
    if (!target || target.side !== 'ally') return;
    statOf(st).heal += Math.max(0, Math.round(num(amount)));
}
function statAct(st, actor) {
    if (!actor || actor.side !== 'ally') return;
    statOf(st).acts += 1;
}

/* ============================ 状态 ============================ */

function statusValue(entry, lv) {
    return num(valueAt(entry, lv));
}
function statusFromEntry(entry, lv, turns) {
    if (!entry) return null;
    const t = Math.max(1, Math.round(num(turns, 1)));
    const s = {
        id: 'lex-' + entry.id,
        lexId: entry.id,
        name: entry.name,
        lv,
        turns: t,
        t,
    };
    const v = statusValue(entry, lv);
    switch (entry.hook) {
        case 'dot_pct': s.dotPct = v; break;
        case 'heal': s.healPct = v; break;
        case 'shield': s.shieldPct = v; break;
        case 'fortify': s.dmgIn = v; break;
        case 'block': s.reducePct = v; s.perHit = true; break;
        case 'deflect': s.reducePct = v; s.perHit = true; break;
        case 'thorns': s.thornsPct = v; break;
        case 'cover': s.coverPct = v; break;
        case 'counter': s.counterDmg = v; break;
        case 'assist': s.assistDmg = v; break;
        case 'sure_hit': s.sureHit = true; break;
        case 'check_up': case 'check_down': s.attr = { [attrKey(entry.attr)]: entry.hook === 'check_down' ? -v : v }; break;
        case 'hit_up': s.mods = { hit: v }; break;
        case 'hit_down': s.mods = { hit: -v }; break;
        case 'eva_up': s.mods = { eva: v }; break;
        case 'eva_down': s.mods = { eva: -v }; break;
        case 'init_up': s.mods = { init: v }; break;
        case 'resist_up': s.mods = { resist: v }; break;
        case 'resist_down': s.mods = { resist: -v }; break;
        case 'guard_shield': case 'guard_heal':
            s.guard = true;
            s.guardPct = v;
            s.guardKind = entry.hook;
            s.guardBuff = entry.onGuardBuff;
            s.maxTrigger = entry.maxTrigger || 3;
            s.used = 0;
            break;
        case 'interrupt_action': case 'disrupt_attack': case 'suppress_both':
            s.interrupt = true;
            s.interruptDmg = v;
            break;
        case 'armor_pen': s.armorPenPct = v; break;
        case 'ignore_shield': s.ignoreShieldPct = v; break;
        case 'flat_dmg': s.flat = v; break;
        case 'true_dmg': s.trueDmg = v; break;
        default: break;
    }
    return s;
}
function statusStrength(s){
    return ['dotFlat','armorPenPct','healReducePct','thornsPct','counterDmg','regen','charge','stunActions']
        .reduce((sum,key)=>sum+Math.abs(num(s[key])),0)+Object.values(s.mods||{}).reduce((sum,v)=>sum+Math.abs(num(v)),0);
}
function addStatus(unit, s) {
    if (!unit || !s || !s.id) return null;
    // 光环状态不按回合计时（§7.10）：turns 恒为 Infinity，载体失效才移除。
    const isAura = s.aura === true;
    const turns = isAura ? Infinity : Math.max(1, Math.round(num(s.turns ?? s.t, 1)));
    const old = unit.status.find(x => x.id === s.id);
    if (old) {
        // 同名取更高等级；持续时间取较长者；不叠加
        const newer=s.lv>old.lv||(s.lv===old.lv&&String(s.id).startsWith('elem-')&&
            (num(s.levelSum)>num(old.levelSum)||(num(s.levelSum)===num(old.levelSum)&&statusStrength(s)>statusStrength(old))));
        if (newer) {
            const duration=isAura?Infinity:Math.max(turns,old.turns||0);
            Object.assign(old,s,{turns:duration,t:duration});
        } else if (!old.aura) {
            old.turns = Math.max(old.turns || 0, turns);
            old.t = old.turns;
        }
        return old;
    }
    const item = Object.assign({}, s, { turns, t: turns });
    unit.status.push(item);
    return item;
}
/** 普通驱散：光环驱不掉（§7.10 第 2 条）。 */
function removeStatus(unit, id) {
    if (!unit) return;
    // 光环、常驻被动（装备/武器/防具/饰品编译出来的）都不吃普通驱散。
    unit.status = unit.status.filter(s => s.id !== id || s.aura || s.permanent || s.elementDomain);
}
function tickStatus(st, unit) {
    if (!unit || !unit.alive) return;
    if(unit.soulDue<=st.round){kill(unit);realms.onDeath(st,unit);pushLine(st,unit.name+'魂影消散');return}
    let dotLoss=0;
    const dotLines = [];
    const before = unit.hp.cur;
    unit.status.slice().forEach(s => {
        if (!s) return;
        if (s.dotPct > 0) {
            const dmg = Math.max(1, Math.round(unit.hp.max * s.dotPct / 100));
            dotLoss-=applyHp(st, unit, -dmg);
            dotLines.push(`${unit.name}受【${s.name}】${dmg}`);
        }
        if (s.dotFlat > 0) {
            const dmg=Math.max(1,Math.round(num(s.dotFlat)+num(s.gearTick)));
            delete s.gearTick;
            const real=-applyHp(st,unit,-dmg);
            dotLoss+=real;
            const actor=findFighter(st,s.sourceId);
            statDamage(st,actor,unit,real);
            dotLines.push(`${unit.name}受【${s.name}】${real}`);
            pushEvent(st,{kind:'element-damage',source:'dot',actorId:actor?.id||'',targetId:unit.id,target:unit.name,
                effectId:s.effectId||'',skill:s.skill||'',name:s.name,value:-real,element:s.element});
        }
        if (s.healPct > 0) {
            const heal = Math.max(1, Math.round(unit.hp.max * s.healPct / 100 * (1 - healReduceOf(st, unit))));
            applyHp(st, unit, heal);
        }
        if (s.shieldPct > 0) {
            applyShield(unit, unit.hp.max * s.shieldPct / 100);
        }
        if(s.regen>0){
            const real=applyHp(st,unit,Math.max(1,Math.round(s.regen*(1-healReduceOf(st,unit)))));
            statHeal(st,unit,real);
            pushEvent(st,{kind:'element-heal',source:'regen',targetId:unit.id,target:unit.name,name:s.name,value:real,effectId:s.effectId||''});
        }
        // 格挡/偏斜是「按次」消耗，由受击时扣；不要被回合开始提前扣掉。
        // 光环状态两者都不扣：只认载体（§7.10 第 1 条）。
        if (!s.stunActions && !s.perHit && !s.aura && !s.permanent) s.turns = Math.max(0, num(s.turns) - 1);
    });
    const expired=unit.status.filter(s=>!s.aura&&!s.permanent&&s.turns<=0);
    unit.status = unit.status.filter(s => s.aura || s.permanent || s.turns > 0);
    if (unit.status.some(s => s.id === 'shield')) {
        // 护盾状态到期时清空护盾池
    } else if (!lexRefs(unit).some(x => x.entry.hook === 'shield')) {
        unit.shield = 0;
    }
    realms.expiry(st,unit,expired,dotLoss);
    if (dotLines.length) dotLines.forEach(l => pushLine(st, l));
    if (unit.hp.cur !== before && unit.hp.cur <= 0) kill(unit);
}

function kill(unit) {
    if (!unit) return;
    unit.hp.cur = 0;
    unit.alive = false;
    unit.slots = { attack: true, action: true };
}

/* ============================ 光环 / 领域（§7） ============================ */

/**
 * 挂一个光环：把 entries 作为状态挂到受益单位，每条记 auraId（§7.9 ①）。
 * 受益范围 = 持有者同侧的全体存活单位（装备光环与技能光环都是「全体生效」）。
 * 光环状态不按回合计时，载体失效才移除。
 */
export function applyAura(st, opts = {}) {
    if (!st) return null;
    const owner = findFighter(st, opts.ownerId);
    if (!owner) return null;
    const entries = normalizeLex(opts.entries).map(x => {
        const e = LEXICON_BY_ID.get(x && x.id);
        return e ? { entry: e, lv: clamp(Math.round(num(x.lv, 1)), 1, 6) } : null;
    }).filter(Boolean);
    if (!entries.length) return null;
    const kind = opts.kind === 'equip' ? 'equip' : 'skill';
    const source = String(opts.source || '');
    const auraId = String(opts.auraId
        || [kind, owner.id, source, entries.map(x => x.entry.id).join('+')].join(':'));
    // 同一 auraId 重复施放：先摘掉旧的，避免同名状态叠两层
    if ((st.auras || []).some(a => a.auraId === auraId)) removeAura(st, auraId, true);
    const aura = {
        auraId,
        kind,
        ownerId: owner.id,
        ownerName: owner.name,
        name: String(opts.name || (kind === 'equip' ? (source || '装备') + '的光环' : '领域')),
        source,
        side: owner.side,
        entries: entries.map(x => ({ id: x.entry.id, lv: x.lv })),
    };
    const beneficiaries = sideOf(st, owner.side, true);
    beneficiaries.forEach(u => {
        aura.entries.forEach(({ id, lv }) => {
            const s = statusFromEntry(LEXICON_BY_ID.get(id), lv, 1);
            if (!s) return;
            s.aura = true;
            s.auraId = auraId;
            addStatus(u, s);
        });
    });
    if (!Array.isArray(st.auras)) st.auras = [];
    st.auras.push(aura);
    pushLine(st, kind === 'equip'
        ? `${aura.name}生效，${beneficiaries.length}名友方获得光环`
        : `${owner.name}展开【${aura.name}】，${beneficiaries.length}名友方获得光环`);
    pushEvent(st, {
        kind: 'aura', auraId, name: aura.name, ownerId: owner.id, owner: owner.name,
        side: owner.side, count: beneficiaries.length, auraKind: kind,
    });
    return aura;
}

/** 摘掉一个光环：移除该 auraId 的全部状态（§7.9 ③）。 */
export function removeAura(st, auraId, silent) {
    if (!st || !auraId) return false;
    const aura = (st.auras || []).find(a => a.auraId === auraId);
    allFighters(st).forEach(f => {
        f.status = (f.status || []).filter(s => s.auraId !== auraId);
    });
    // 元素领域挂出的区域也随领域一起消散。
    if (Array.isArray(st.zones)) st.zones = st.zones.filter(z => !z || z.auraId !== auraId);
    st.auras = (st.auras || []).filter(a => a.auraId !== auraId);
    // 同名光环只显示最高级。原载体消失时，从仍在场的载体恢复被覆盖的词条。
    if (aura) {
        const entries = Array.isArray(aura.entries) ? aura.entries : [];
        const affected = new Set(entries.map(x => x.id));
        for (const other of st.auras) {
            if (other.side !== aura.side || !findFighter(st, other.ownerId)?.alive) continue;
            for (const { id, lv } of (Array.isArray(other.entries) ? other.entries : [])) {
                if (!affected.has(id)) continue;
                for (const unit of sideOf(st, other.side, true)) {
                    if (unit.status.some(s => s.aura && s.lexId === id && s.lv >= lv)) continue;
                    const status = statusFromEntry(LEXICON_BY_ID.get(id), lv, 1);
                    if (status) addStatus(unit, { ...status, aura: true, auraId: other.auraId });
                }
            }
        }
    }
    if (aura && !silent) {
        const reason = aura.kind === 'equip' ? '装备已卸下' : '施法者倒下';
        pushLine(st, `${aura.name} 消散 —— ${reason}`);
        pushEvent(st, { kind: 'aura-end', auraId, name: aura.name, ownerId: aura.ownerId, owner: aura.ownerName, reason });
    }
    return !!aura;
}

/**
 * 载体检查（§7.9 ③）：每击开始前 + 每回合开始调用。
 * 技能光环要求施法者存活且在場；装备光环要求持有者存活且装备未卸下。
 * @returns {number} 本次移除的光环数
 */
export function checkAuras(st) {
    if (!st || !Array.isArray(st.auras) || !st.auras.length) return 0;
    const dead = st.auras.filter(a => {
        const owner = findFighter(st, a.ownerId);
        if (!owner || !owner.alive) return true;
        if (a.kind === 'equip' && owner.auraOff === true) return true;
        return false;
    });
    dead.forEach(a => removeAura(st, a.auraId, false));
    return dead.length;
}

/* ============================ 元素组合战斗 ============================ */

function attrKeyOfAttribute(name) {
    if (!name) return 'str';
    if (ATTR_CN[name]) return name;
    return { 力量: 'str', 敏捷: 'agi', 体质: 'con', 智力: 'int', 精神: 'spi', per: 'spi' }[name] || name;
}
function statusArmorPenPct(unit) {
    // 旧词条状态带 lexId，已经由 lexSum / firstLex 计入，不能重复相加。
    return (unit && unit.status || []).reduce((a, s) => a + (s && !s.lexId ? num(s.armorPenPct) : 0), 0);
}
function statusThornsPct(unit) {
    return (unit && unit.status || []).reduce((a, s) => a + (s && !s.lexId ? num(s.thornsPct) : 0), 0);
}
function statusCounterDmg(unit) {
    return (unit && unit.status || []).reduce((a, s) => a + (s && !s.lexId ? num(s.counterDmg) : 0), 0);
}
function healReduceOf(st, unit) {
    const pct = (unit && unit.status || []).reduce((a, s) => a + num(s && s.healReducePct), 0);
    return 1-(1-clamp(pct,0,90)/100)*realms.healFactor(st,unit);
}

/** 把武器/防具/饰品/被动技能的元素组合编译成持有者的常驻效果与触发器。 */
export function compileElementPassives(f) {
    if (!f) return f;
    f.elementTriggers = { onHit: [], onAttacked: [] };
    f.elementEffects = [];
    compileGear(f);
    const sources = [];
    (f.passiveSkills || []).forEach(s => {
        if (s && s.resolvedEffect && s.resolvedEffect.valid !== false) {
            sources.push({ name: s.name || '被动', eff: s.resolvedEffect, carrier: 'passive' });
        }
    });
    (f.equip || []).forEach(s => {
        if (s && s.resolvedEffect && s.resolvedEffect.valid !== false) {
            sources.push({ name: s.name || s.equipmentName || '装备', eff: s.resolvedEffect, carrier: s.resolvedEffect.carrier || 'accessory' });
        }
    });
    for (const src of sources) {
        const eff = src.eff;
        for (const entry of (eff.effectChain || [])) {
            for (let i = 0; i < (entry.ops || []).length; i++) {
                const op = entry.ops[i];
                if (!op || !op.when || op.when === 'now') continue;
                const meta = {
                    effectId: entry.effectId, effectName: entry.name, tier: entry.tier,
                    tierIndex: entry.tierIndex, levelSum: entry.levelSum, style: entry.style,
                    attribute: eff.attribute || '', contestBonus: num(entry.numbers && entry.numbers.contestBonus),
                    sourceName: src.name, carrier: src.carrier,
                };
                if (op.when === 'static') {
                    const sid = ['elem-static', src.name, entry.tierIndex, op.id || i,
                        op.mods ? Object.keys(op.mods).join('') : (op.thornsPct != null ? 't' : (op.counterDmg != null ? 'c' : ''))].join(':');
                    const st = {
                        id: sid, name: op.name || '元素常驻', sign: 'pos', turns: 2, t: 2,
                        permanent: true, lv: entry.tierIndex || 1,
                    };
                    if (op.mods) st.mods = { ...op.mods };
                    if (op.thornsPct != null) st.thornsPct = op.thornsPct;
                    if (op.counterDmg != null) st.counterDmg = op.counterDmg;
                    addStatus(f, st);
                    f.elementEffects.push({ ...meta, when: 'static', opId: op.id || '', statusId: sid });
                } else if (op.when === 'onHit' || op.when === 'onAttacked') {
                    const trigger = { ...meta, when: op.when, op, opIndex: i };
                    f.elementTriggers[op.when].push(trigger);
                    f.elementEffects.push({ ...meta, when: op.when, opId: op.id || '', opKind: op.op });
                }
            }
        }
    }
    return f;
}

// Configure the learned copy. Never mutate the template or another fighter's card.
export function chooseRealm(st,owner,skill,choices){
    if(!owner||!allFighters(st).includes(owner)||st.over||owner.uses[skill])return false;
    const index=owner.skills.findIndex(c=>c.name===skill);
    const card=owner.skills[index],domain=card?.resolvedEffect?.domain;
    if(!domain?.eligible)return false;
    const updated={...card};
    for(const [level,options] of Object.entries(domain.options)){
        if(!options.some(o=>o.name===choices[level]))return false;
        updated[level+'Option']=choices[level];
    }
    const result=resolveCardEffect(updated,owner);
    if(!result?.valid)return false;
    owner.skills[index]={...updated,resolvedEffect:result,realmChosen:true};
    return true;
}

export function elementDomainSpecOf(card) {
    if (!card || !card.resolvedEffect) return null;
    const d = card.resolvedEffect.domain;
    if (!d || !d.eligible || !d.rank) return null;
    return d;
}
function elementDomainAuraId(owner, spec) {
    return ['skill', owner.id, 'element-domain', spec.element || '', spec.rank || '', spec.name || ''].join(':');
}

function dealElementDamage(st, actor, target, amount, meta = {}) {
    if (!st || !target || !target.alive || !(num(amount) > 0)) return 0;
    const base = realms.mitigate(st,target,Math.max(1,Math.round(num(amount))));
    const absorbed = absorbShield(target, base, 0);
    if(absorbed&&actor&&!target.shield&&meta.source!=='gear')gear.trigger(st,target,actor,'break',meta);
    if(absorbed)realms.broken(st,target,actor,absorbed);
    const real = applyHp(st, target, -(base - absorbed));
    const dealt = Math.max(0, -real);
    if (actor) statDamage(st, actor, target, dealt);
    const label = meta.name || meta.effectName || '元素效果';
    pushLine(st, `${actor ? actor.name : '领域'}对${target.name}触发【${label}】追加 ${dealt} 点${absorbed ? `（护盾吸收 ${absorbed}）` : ''}`);
    pushEvent(st, {
        kind: 'element-damage', actorId: actor ? actor.id : '', actor: actor ? actor.name : '',
        targetId: target.id, target: target.name, skill: meta.skill || '', effectId: meta.effectId || '',
        name: label, tier: meta.tier || '', tierIndex: meta.tierIndex || 0, style: meta.style || '',element:meta.element||'',
        value: -dealt, absorbed, source: meta.source || '', fromId:meta.fromId,hop:meta.hop,
    });
    if(meta.gearSegment&&actor&&target.alive)gear.trigger(st,actor,target,meta.gearSegment,{card:meta.card,amount:dealt+absorbed,
        chill:meta.entry?.ops.find(o=>o.chill)});
    return dealt;
}

function elementContest(st, actor, target, op, meta = {}) {
    const casterKey = attrKeyOfAttribute(meta.attribute);
    const resistKey = attrKey(op.resistAttr || 'con');
    const bonus = num(meta.contestBonus, 0) - (op.id==='elem-stagger'&&realms.active(st,target,'土').some(a=>realms.has(a,'不动'))?4:0);
    const salt = ['element', meta.effectId || '', meta.opId || op.id || op.name || '', actor.id, target.id, st.round, st.beat].join(':');
    const mine = rngFor(st, 'element-contest:' + salt).d20() + finalAttr(actor, casterKey) + (actor.gear?.checks[casterKey]||0) + bonus;
    const theirs = rngFor(st, 'element-resist:' + salt).d20() + finalAttr(target, resistKey) + (target.gear?.checks[resistKey]||0) + num(statMods(target).resist);
    const pass = mine >= theirs;
    pushLine(st, `${actor.name}对${target.name}的【${op.name || '元素控制'}】属性对抗：${mine} 对 ${theirs}［${pass ? '成功' : '被抵抗'}］`);
    pushEvent(st, {
        kind: 'element-contest', actorId: actor.id, actor: actor.name, targetId: target.id, target: target.name,
        skill: meta.skill || '', effectId: meta.effectId || '', name: op.name || '',
        pass, mine, theirs, bonus, d20: mine - finalAttr(actor, casterKey) - (actor.gear?.checks[casterKey]||0) - bonus, d20Target: theirs - finalAttr(target, resistKey) - (target.gear?.checks[resistKey]||0) - num(statMods(target).resist),
    });
    return { pass, mine, theirs };
}

function applyElementStatusFromOp(st, actor, victim, op, meta = {}) {
    if (!victim || !victim.alive) return null;
    const base = {
        id: op.id || 'elem-status',
        name: op.name || '元素状态',
        sign: op.sign || (op.op === 'mark' ? 'neg' : 'pos'),
        turns: Math.max(1, Math.round(num(op.turns, 2))),
        lv: meta.tierIndex || 1,levelSum:meta.levelSum||0,
        element: op.element || '',
        sourceId: actor?.id||'', effectId:meta.effectId||'', skill:meta.skill||'',
    };
    if (op.mods) base.mods = { ...op.mods };
    if (op.dotFlat != null) base.dotFlat = op.dotFlat;
    if (op.armorPenPct != null) base.armorPenPct = op.armorPenPct;
    if (op.healReducePct != null) base.healReducePct = op.healReducePct;
    if (op.thornsPct != null) base.thornsPct = op.thornsPct;
    if (op.counterDmg != null) base.counterDmg = op.counterDmg;
    if (op.actions != null) base.stunActions = op.actions;
    if (meta.domainAuraId) {
        base.auraId = meta.domainAuraId;
        base.elementDomain = true;
    }
    let status;
    if (op.chill) {
        const old=victim.status.find(s=>s?.id==='elem-chill');
        if(old){
            const before=num(old.stacks,1);
            old.stacks=Math.min(3,before+1);
            old.lv=Math.max(num(old.lv),base.lv);
            old.turns=Math.max(num(old.turns),base.turns);old.t=old.turns;
            for(const [key,value] of Object.entries(base.mods||{})){
                old.mods??={};old.mods[key]=Math.min(num(old.mods[key]),value);
            }
            old.chillTrigger=op.chillTrigger||old.chillTrigger;
            if(meta.domainAuraId){old.auraId=meta.domainAuraId;old.elementDomain=true;}
            pushLine(st,victim.name+'的【寒意】叠加到 '+old.stacks+' 层');
            pushEvent(st,{kind:'element-status',actorId:actor?.id||'',targetId:victim.id,target:victim.name,
                effectId:meta.effectId||'',skill:meta.skill||'',name:'寒意',stacks:old.stacks,turns:old.turns,
                status:{...old,mods:{...old.mods}},detail:describeElementStatus(old)});
            const trigger=op.chillTrigger;
            if(trigger&&before<trigger.threshold&&old.stacks>=trigger.threshold){
                applyElementOp(st,actor,victim,trigger.effect,{...meta,opId:trigger.effect.id});
            }
            return old;
        }
        base.stacks=1;base.chillTrigger=op.chillTrigger;
    }
    const oldBurn=base.id==='elem-burn'&&victim.status.find(s=>s.id===base.id);
    const layers=oldBurn?.stacks??(oldBurn?1:0);
    status = addStatus(victim, base);
    if(base.id==='elem-burn'&&realms.active(st,victim,'火',true).some(realms.law)){
        status.stacks=Math.min(3,layers+1);
        status.burnUnit=Math.max(status.burnUnit||0,base.dotFlat||0);
        status.dotFlat=status.burnUnit*status.stacks;
    }
    pushLine(st, `${victim.name}${base.sign === 'neg' ? '被施加' : '获得'}【${base.name}】${base.turns}回合`);
    pushEvent(st, {
        kind: 'element-status', actorId: actor ? actor.id : '', actor: actor ? actor.name : '',
        targetId: victim.id, target: victim.name, skill: meta.skill || '', effectId: meta.effectId || '',
        name: base.name, turns: status?.turns??base.turns, stacks: status?.stacks,
        status:status?{...status,mods:status.mods?{...status.mods}:undefined}:undefined,detail:describeElementStatus(status),
    });
    return status;
}

function createElementZone(st, actor, op, meta = {}) {
    if (!Array.isArray(st.zones)) st.zones = [];
    const zone = {
        zoneId: [meta.effectId || 'zone', actor.id, st.round, st.beat, op.id || 'z'].join(':'),
        name: op.name || '元素区域',
        ownerId: actor.id, ownerName: actor.name, side: actor.side,
        turns: Math.max(1, Math.round(num(op.turns, 2))),
        ops: (op.ops || []).map(x => ({ ...x })),
        zoneSide: op.zoneSide === 'ally' ? 'ally' : 'enemy',
        effectId: meta.effectId || '', source: (meta.card && meta.card.name) || '',
        attribute: meta.attribute || '', contestBonus: num(meta.contestBonus, 0),
        auraId: meta.domainAuraId || '',
    };
    st.zones.push(zone);
    pushLine(st, `${actor.name}布置【${zone.name}】（持续 ${zone.turns} 回合）`);
    pushEvent(st, { kind: 'element-zone', actorId: actor.id, actor: actor.name, skill: zone.source, name: zone.name, effectId: zone.effectId, turns: zone.turns, zoneSide: zone.zoneSide });
    return zone;
}

const gear=gearEngine({sideOf,addStatus,applyShield,applyHp,statHeal,dealElementDamage,healReduceOf,pushLine,pushEvent,
    cleanse(st,a,v){
        const before=v.status.length;
        applyElementOp(st,a,v,{op:'cleanse',count:1},{gear:true});
        return before>v.status.length;
    }});

function applyElementOp(st, actor, target, op, meta = {}) {
    if (!op) return;
    if (op.when && op.when !== 'now') return;
    if (!actor) return;
    const to = op.to || 'target';
    const victim = to === 'self' ? actor : target;
    const proc=(event,data={})=>meta.card&&!meta.gear?gear.trigger(st,actor,victim,event,{op,card:meta.card,...data}):0;
    const id=op.id?.replace(/^elem-/,'');
    switch (op.op) {
        case 'dot':
        case 'status':
        case 'debuff':
        case 'mark': {
            if (!victim || !victim.alive) return;
            const old=victim.status.some(s=>s.id===op.id);
            if(id==='armorpen')op={...op,armorPenPct:Math.min(24,op.armorPenPct+proc('armorpen'))};
            applyElementStatusFromOp(st, actor, victim, op, meta);
            if(id!=='armorpen')proc(id,{old});
            return;
        }
        case 'buff': {
            if (!victim || !victim.alive) return;
            const stt = {
                id: op.id || 'elem-buff', name: op.name || '元素增益', sign: 'pos',
                turns: Math.max(1, Math.round(num(op.turns, 2))), lv: meta.tierIndex || 1,
            };
            if (op.mods) stt.mods = { ...op.mods };
            if (op.thornsPct != null) stt.thornsPct = op.thornsPct;
            if (op.counterDmg != null) stt.counterDmg = op.counterDmg;
            if (meta.domainAuraId) { stt.auraId = meta.domainAuraId; stt.elementDomain = true; }
            stt.levelSum=meta.levelSum||0;
            const applied=addStatus(victim,stt);
            pushLine(st,`${victim.name}获得【${applied.name}】${applied.turns}回合`);
            pushEvent(st,{kind:'element-buff',actorId:actor.id,targetId:victim.id,target:victim.name,effectId:meta.effectId||'',name:applied.name,
                turns:applied.turns,status:{...applied,mods:applied.mods?{...applied.mods}:undefined},detail:describeElementStatus(applied)});
            return;
        }
        case 'control': {
            if (!victim || !victim.alive) return;
            const c = elementContest(st, actor, victim, op, { ...meta, opId: op.id, opName: op.name,
                contestBonus:num(meta.contestBonus)+(id==='freeze'?proc('freezeBonus'):0) });
            if (!c.pass) {
                if(id==='freeze')proc('freezeFail');
                pushLine(st, `${victim.name}抵抗了【${op.name || '元素控制'}】`);
                return;
            }
            applyElementStatusFromOp(st, actor, victim, { ...op, sign: 'neg' }, meta);
            proc('control',{id});
            return;
        }
        case 'shield': {
            if (!victim) return;
            const old=victim.shield;
            const amt = applyShield(victim, op.amount*(1+proc('shieldBonus')/100), op.turns || 2, { name: op.name || '元素护盾', auraId: meta.domainAuraId });
            proc('shield',{old,amount:amt});
            pushLine(st, `${victim.name}获得【${op.name || '元素护盾'}】${amt} 点护盾`);
            pushEvent(st, { kind: 'element-shield', actorId: actor.id, targetId: victim.id, target: victim.name, skill: meta.skill || '', effectId: meta.effectId || '', name: op.name || '元素护盾', value: amt, turns: op.turns || 2 });
            return;
        }
        case 'heal': {
            if (!victim) return;
            const raw = num(op.amount)*(1-healReduceOf(st,victim));
            const cap = Math.round(victim.hp.max * clamp(num(op.capPct, 100), 0, 100) / 100);
            const real=activeHeal(st,actor,victim,meta.card,raw,cap);
            statHeal(st, victim, real);
            pushLine(st, `${victim.name}受到【${op.name || '元素治疗'}】回复 ${real} 点生命`);
            pushEvent(st, { kind: 'element-heal', actorId: actor.id, targetId: victim.id, target: victim.name, skill: meta.skill || '', effectId: meta.effectId || '', name: op.name || '元素治疗', value: real });
            return;
        }
        case 'healOverTime': {
            if (!victim) return;
            const s = addStatus(victim, {
                id: op.id || 'elem-regen', name: op.name || '持续治疗', sign: 'pos',
                turns: Math.max(1, Math.round(num(op.turns, 2))), regen: Math.max(1, Math.round(num(op.amount, 1))),
                lv: meta.tierIndex || 1, ...(meta.domainAuraId ? { auraId: meta.domainAuraId, elementDomain: true } : {}),
            });
            pushLine(st, `${victim.name}获得【${s.name}】${s.turns}回合`);
            pushEvent(st, { kind: 'element-regen', actorId: actor.id, targetId: victim.id, target: victim.name, effectId: meta.effectId || '', name: s.name, value: s.regen, turns: s.turns,status:{...s},detail:describeElementStatus(s) });
            return;
        }
        case 'cleanse': {
            if (!victim) return;
            const n = Math.max(1, Math.round(num(op.count, 1)));
            const negs = (victim.status || []).filter(s => s && s.sign === 'neg' && !s.aura && !s.permanent && !s.elementDomain && realms.cleanse(st,victim,s,actor,meta));
            const removed = negs.slice(0, n);
            const ids = new Set(removed);
            victim.status = victim.status.filter(s => !ids.has(s));
            if (removed.length) {
                proc('cleanse');
                pushLine(st, `${victim.name}净化了${removed.map(s => `【${s.name}】`).join('')}`);
                pushEvent(st, { kind: 'element-cleanse', actorId: actor.id, targetId: victim.id, target: victim.name, effectId: meta.effectId || '', value: removed.length,removedStatusIds:removed.map(s=>s.id) });
            }
            return;
        }
        case 'resource': {
            if (!victim) return;
            if(op.drain){
                const enemy=target&&target.side!==actor.side?target:gear.foes(st,actor)[0];
                if(!enemy?.alive)return;
                const pool=enemy.sp.max&&actor.sp.max?'sp':'mp';
                const amount=Math.min(enemy[pool].cur,op.amount,Math.floor(actor[pool].max*.2));
                enemy[pool].cur-=amount;
                actor[pool].cur=Math.min(actor[pool].max,actor[pool].cur+amount);
                pushLine(st,actor.name+'从'+enemy.name+'汲取 '+amount+' '+pool.toUpperCase());
                pushEvent(st,{kind:'element-resource',actorId:actor.id,targetId:enemy.id,effectId:meta.effectId||'',pool,value:-amount,name:op.name});
                if(meta.card)gear.trigger(st,actor,enemy,'drain',{card:meta.card,pool,amount});
                return;
            }
            let pool = op.resource === 'mp' || op.resource === 'sp' ? op.resource : (victim.sp.max > 0 ? 'sp' : 'mp');
            if (!victim[pool] || !(victim[pool].max > 0)) return;
            const cap = Math.floor(victim[pool].max * 0.20);
            const gain = Math.min(Math.max(1, Math.round(num(op.amount, 0))), cap);
            const before = victim[pool].cur;
            victim[pool].cur = clamp(before + gain, 0, victim[pool].max);
            const real = victim[pool].cur - before;
            pushLine(st, `${victim.name}回复 ${real} 点${pool.toUpperCase()}`);
            pushEvent(st, { kind: 'element-resource', actorId: actor.id, targetId: victim.id, target: victim.name, effectId: meta.effectId || '', pool, value: real });
            return;
        }
        case 'charge': {
            if (!victim) return;
            const s = addStatus(victim, {
                id: 'elem-charge', name: op.name || '蓄势', sign: 'pos', turns: Math.max(1, Math.round(num(op.turns, 2))),
                lv: meta.tierIndex || 1, charge: Math.max(1, Math.round(num(op.amount, 0))),
                ...(meta.domainAuraId ? { auraId: meta.domainAuraId, elementDomain: true } : {}),
            });
            pushLine(st, `${victim.name}获得【${s.name}】${s.charge} 点`);
            pushEvent(st, { kind: 'element-charge', actorId: actor.id, targetId: victim.id, target: victim.name, effectId: meta.effectId || '', name: s.name, value: s.charge,status:{...s},detail:describeElementStatus(s) });
            return;
        }
        case 'damage': {
            if (!victim) return;
            const follow=id==='followup'&&meta.card;
            dealElementDamage(st, actor, victim, op.amount*(1+(follow?proc('followBonus'):0)/100), { ...meta,
                gearSegment:follow?'follow':null,name: op.name || meta.name, source: 'op',element:op.element });
            return;
        }
        case 'execute': {
            if (!victim || !victim.alive || !(victim.hp.max > 0)) return;
            if ((victim.hp.cur / victim.hp.max) * 100 >= num(op.thresholdPct, 30)+proc('threshold')) return;
            dealElementDamage(st, actor, victim, op.amount*(1+proc('executeBonus')/100), { ...meta, name: op.name || '斩杀', source: 'execute' });
            proc('execute');
            return;
        }
        case 'bounce': {
            if (!victim) return;
            const order=sideOf(st,victim.side,true).sort((a,b)=>a.pos-b.pos);
            let at=order.indexOf(victim);
            const direction=at+1<order.length?1:-1;
            for(let hop=1;at>=0&&hop<=Math.min(2,op.maxTargets??2);hop++){
                const prev=order[at], next=order[at+=direction];
                if(!next?.alive)break;
                const extra=meta.card?gear.trigger(st,actor,next,'bounceBonus',meta):0;
                dealElementDamage(st,actor,next,Math.max(1,Math.round(op.amount*(op.decay??.8)**(hop-1)*(1+extra/100))),
                    {...meta,gearSegment:meta.card?'bounce':null,name:'弹射',source:'bounce',fromId:prev.id,hop});
            }
            return;
        }
        case 'zone':
            createElementZone(st, actor, op, meta);
            return;
        default:
            return;
    }
}

/** 按 1.2 → 1.2.3 → … 顺序结算一张卡的元素效果链（每个目标调用一次）。 */
function runElementChain(st, actor, target, card, opts = {}) {
    const eff = card && card.resolvedEffect;
    if (!eff || eff.valid === false || !Array.isArray(eff.effectChain) || !eff.effectChain.length) return null;
    if (card.skipElementChain && !opts.force) return null;
    const attribute = eff.attribute || '';
    let direct = 0;
    for (const entry of eff.effectChain) {
        if (!entry) continue;
        pushEvent(st,{kind:'prefix-start',actorId:actor.id,targetId:target?.id,skill:card.name,effectId:entry.effectId,
            tier:entry.tier,name:entry.name,tierIndex:entry.tierIndex,elements:entry.elements,visualId:entry.visualId,
            visualDescription:entry.visualDescription,detail:entry.summary});
        const meta = {
            card, entry, effectId: entry.effectId, name: entry.name, tier: entry.tier,
            tierIndex: entry.tierIndex, style: entry.style, levelSum: entry.levelSum,
            attribute: entry.attribute || attribute, contestBonus: num(entry.numbers && entry.numbers.contestBonus),
            domainAuraId: opts.domainAuraId || '', skill: card.name || '',
        };
        if (opts.canDealDamage !== false && target && target.alive && num(entry.numbers && entry.numbers.directDamage) > 0) {
            direct += dealElementDamage(st, actor, target, entry.numbers.directDamage, { ...meta, name: entry.name, source: 'direct' });
            if (!target.alive) break;
        }
        for (let i = 0; i < (entry.ops || []).length; i++) {
            const op = entry.ops[i];
            if (!op) continue;
            if (op.when && op.when !== 'now') continue;
            if (op.op === 'zone' && opts.once) {
                const zk = 'zone:' + entry.effectId + ':' + (op.id || 'zone');
                if (opts.once.has(zk)) continue;
                opts.once.add(zk);
            } else if (op.to === 'self' && opts.once) {
                const sk = 'self:' + entry.effectId + ':' + (op.id || i);
                if (opts.once.has(sk)) continue;
                opts.once.add(sk);
            }
            if(target&&!target.alive)break;
            applyElementOp(st, actor, target, op, { ...meta, opId: op.id, opIndex: i });
        }
        pushLine(st, `${actor.name}触发元素组合【${entry.tier} ${entry.name}】`);
        pushEvent(st, {
            kind: 'element', actorId: actor.id, actor: actor.name,
            targetId: target ? target.id : '', target: target ? target.name : '',
            skill: card.name || '', effectId: entry.effectId, name: entry.name, tier: entry.tier,
            tierIndex: entry.tierIndex, style: entry.style, levelSum: entry.levelSum,
            directDamage: num(entry.numbers && entry.numbers.directDamage), source: 'chain',
        });
        if (target && !target.alive) break;
    }
    return { direct };
}

/** 常驻/触发型元素效果（武器、防具、饰品、被动）。 */
function runUnitElementTriggers(st, owner, opponent, when, meta = {}) {
    if (!owner || !owner.elementTriggers) return;
    const list = owner.elementTriggers[when];
    if (!Array.isArray(list) || !list.length) return;
    for (const t of list) {
        if (!t || !t.op) continue;
        const m = {
            card: meta.card, effectId: t.effectId || '', name: t.effectName || t.op.name || '',
            tier: t.tier || '', tierIndex: t.tierIndex || 1, style: t.style || '',
            levelSum: t.levelSum || 0, attribute: t.attribute || '',
            contestBonus: num(t.contestBonus), skill: t.sourceName || t.effectName || '元素被动',
            opId: t.op.id, opIndex: t.opIndex || 0,
        };
        applyElementOp(st, owner, opponent, { ...t.op, when: 'now' }, m);
        pushEvent(st, {
            kind: 'element-trigger', actorId: owner.id, actor: owner.name,
            targetId: opponent ? opponent.id : '', target: opponent ? opponent.name : '',
            effectId: t.effectId || '', name: t.effectName || '', when,
            op: t.op.op, sourceName: t.sourceName || '',
        });
    }
}

/** 领域/法则/权柄：三条（或更多）前缀效果全部转为群体对象，并挂持续规则。 */
function applyElementDomain(st, owner, card, spec, opts = {}) {
    const auraId = spec.auraId || elementDomainAuraId(owner, spec);
    if ((st.auras || []).some(a => a.auraId === auraId)) removeAura(st, auraId, true);
    const eff = card.resolvedEffect || {};
    const aura = {
        auraId, kind: 'skill', elementDomain: true,
        ownerId: owner.id, ownerName: owner.name,
        name: spec.name || eff.name || '领域',
        source: card.name, side: owner.side, entries: [],
        rank: spec.rank, element: spec.element,visualDescription:spec.visualDescription,
        ruleMods: Array.isArray(spec.ruleMods) ? spec.ruleMods.map(r => ({ ...r })) : [],
        choice: spec.choice || null, options: spec.options || null,
        duration: spec.duration || '施法者存活期间',
        effectId: eff.effectId || '',
        effectChain: (eff.effectChain || []).map(e => ({
            effectId: e.effectId, name: e.name, tier: e.tier, tierIndex: e.tierIndex,
            levelSum: e.levelSum, style: e.style, group: true, summary: e.summary,
            visualId:e.visualId,visualDescription:e.visualDescription,numbers:e.numbers,
            ops: (e.ops || []).map(o => ({ ...o })),
        })),
        rulePower: spec.ruleMods && spec.ruleMods[0] ? num(spec.ruleMods[0].power) : 0,
    };
    if (!Array.isArray(st.auras)) st.auras = [];
    st.auras.push(aura);
    const friendly = eff.friendlyTarget === true || ['治疗', '增益'].includes(eff.coreFunction);
    const groupSide = friendly ? owner.side : (owner.side === 'ally' ? 'enemy' : 'ally');
    const targets = sideOf(st, groupSide, true);
    const once = new Set();
    targets.forEach(t => {
        if (!t || !t.alive) return;
        runElementChain(st, owner, t, card, { once, canDealDamage: true, domainAuraId: auraId, force: true });
    });
    pushLine(st, `${owner.name}展开【${aura.name}】—— ${targets.length} 名${groupSide === 'enemy' ? '敌方' : '友方'}成为群体对象`);
    pushEvent(st, {
        kind: 'element-domain', auraId, name: aura.name, ownerId: owner.id, owner: owner.name,
        side: owner.side, element: spec.element, rank: spec.rank, groupSide, count: targets.length,
        choice: spec.choice || null, ruleMods: aura.ruleMods,visualDescription:aura.visualDescription,
    });
    return aura;
}

const realms=realmRules({find:findFighter,side:sideOf,near:adjacentAllies,damage:dealElementDamage,
    shield:applyShield,hp:applyHp,status:addStatus,contest:elementContest,line:pushLine,event:pushEvent});
function applyElementDomainRules(st){realms.roundStart(st)}

/** 每回合开始触发仍存活的元素区域（动作技能布置的区域）。 */
function tickElementZones(st) {
    if (!Array.isArray(st.zones) || !st.zones.length) return;
    st.zones.slice().forEach(z => {
        const owner = findFighter(st, z.ownerId);
        if (!owner || !owner.alive) { z.turns = 0; return; }
        const side = z.zoneSide === 'ally' ? z.side : (z.side === 'ally' ? 'enemy' : 'ally');
        const targets = sideOf(st, side, true);
        (z.ops || []).forEach(op => {
            targets.forEach(t => {
                if (!t.alive) return;
                applyElementOp(st, owner, t, { ...op, when: 'now' }, {
                    effectId: z.effectId || '', name: z.name, tier: '', tierIndex: 1, levelSum: 0,
                    style: '', attribute: z.attribute || '', contestBonus: num(z.contestBonus),
                    domainAuraId: z.auraId || '', skill: z.source || z.name,
                });
            });
        });
        z.turns = num(z.turns, 0) - 1;
    });
    st.zones = st.zones.filter(z => {
        const o = findFighter(st, z.ownerId);
        return z.turns > 0 && o && o.alive;
    });
}

/** 回合开始时消耗一次冻结，当前单位本回合两个槽全部视为已用。 */
function consumeFreezeOnActivation(st, f) {
    if (!f || !f.alive) return;
    realms.start(st,f);
    const s = (f.status || []).find(x => x && num(x.stunActions) > 0);
    if (!s) return;
    s.stunActions = num(s.stunActions) - 1;
    f.status = (f.status || []).filter(x => x !== s || num(x.stunActions) > 0);
    f.slots = { attack: true, action: true };
    pushLine(st, `${f.name}因【${s.name || '冻结'}】跳过本回合行动`);
    pushEvent(st, { kind: 'freeze', actorId: f.id, actor: f.name, skill: s.name || '冻结', word: '跳过行动', value: 0 });
}

/** 收战时清掉所有元素领域、区域与临时元素状态（不碰旧词条体系）。 */
export function cleanupElementEffects(st) {
    if (!st) return;
    (st.auras || []).filter(a => a && a.elementDomain).map(a => a.auraId).forEach(id => removeAura(st, id, true));
    st.zones = [];
    allFighters(st).forEach(f => {
        f.status = (f.status || []).filter(s => s && !s.elementDomain && !String(s.id || '').startsWith('elem-'));
        if (f.elementTriggers) f.elementTriggers = { onHit: [], onAttacked: [] };
    });
}

/** 领域技能识别：领域 / 法则 / 权柄（§7.1 §7.7）。 */
function domainSpecOf(card) {
    if (!card) return null;
    const d = card.domain;
    if (!d) return null;
    const kindName = (typeof d === 'object' && d.kind) ? String(d.kind)
        : String(card.domainKind || card.domainName || '').replace(/·.*$/, '');
    const lv = (typeof d === 'object' && d.lv != null) ? clamp(Math.round(num(d.lv, 4)), 1, 6)
        : (DOMAIN_LV[kindName] || 4);
    const entries = (typeof d === 'object' && Array.isArray(d.entries) && d.entries.length)
        ? d.entries
        : (card.lex || []).map(x => ({ id: x.id, lv }));
    const name = (typeof d === 'object' && d.name) ? String(d.name)
        : String(card.name || '领域');
    if (!entries.length) return null;
    return { name, kindName: DOMAIN_LV[kindName] ? kindName : '领域', lv, entries };
}

/* ============================ 轮 / 行动 ============================ */

function initOf(f) {
    return num(f.attrs && f.attrs.agi) + statMods(f).init;
}
function orderRound(st) {
    const list = allFighters(st, true);
    return list.map(f => ({ f, roll: rngFor(st, 'init:' + f.id).d20() + initOf(f) }))
        .sort((a, b) => (b.roll - a.roll) || (initOf(b.f) - initOf(a.f)) || String(a.f.id).localeCompare(String(b.f.id)))
        .map(x => x.f);
}
function resetSlots(st) {
    allFighters(st).forEach(f => { f.clusterUsed=0; f.slots = { attack: false, action: false }; f.guard = 0; });
    const cur = currentFighter(st);
    if (cur) { cur.slots = { attack: false, action: false }; cur.guard = 0; }
}
export function beginRound(st) {
    if (!st || st.over) return st;
    st.round = num(st.round) + 1;
    st.phase = 'round';
    st.turnIndex = 0;
    st.actions = 0;
    // §9 ⓪：回合开始先检查所有光环载体是否有效，失效的当场移除
    checkAuras(st);
    allFighters(st, true).forEach(f => tickStatus(st, f));
    // 持续伤害可能把光环载体打死：当场清理元素领域
    checkAuras(st);
    // 元素领域规则（火焰传播 / 岩甲 / 寒意 / 灵魂回响）与区域效果
    applyElementDomainRules(st);
    tickElementZones(st);
    st.order = orderRound(st);
    // 敌方意图每回合重算；放在 tickStatus 之后，状态变化会影响牌的可用性
    refreshIntents(st);
    st.activeId = st.order[0] ? st.order[0].id : '';
    resetSlots(st);
    consumeFreezeOnActivation(st, currentFighter(st));
    const names = st.order.map(f => f.name).join(' › ');
    pushLine(st, '回合 ' + st.round);
    if (names) pushLine(st, '行动顺序：' + names);
    pushEvent(st, { kind: 'round', round: st.round, order: st.order.map(f => f.id), text: names });
    checkEnd(st);
    return st;
}

export function currentOrderInfo(st) {
    const cur = currentFighter(st);
    return {
        round: st.round,
        order: st.order.map(f => f.id),
        turnIndex: st.turnIndex,
        activeId: st.activeId,
        active: cur ? cur.id : '',
        used: cur ? { ...cur.slots } : { attack: false, action: false },
    };
}

function nextTurn(st) {
    if (!st || st.over) return st;
    // 跳过已死亡/不存在的单位
    do {
        st.turnIndex += 1;
    } while (st.turnIndex < st.order.length && !st.order[st.turnIndex].alive);
    if (st.turnIndex >= st.order.length) {
        beginRound(st);
        return st;
    }
    const f = st.order[st.turnIndex];
    st.activeId = f.id;
    f.slots = { attack: false, action: false };
    f.guard = 0;
    consumeFreezeOnActivation(st, f);
    st.phase = 'turn';
    return st;
}

export function endTurn(st) {
    if (!st || st.over) return st;
    const f = currentFighter(st);
    if (f) { f.slots = { attack: true, action: true }; }
    nextTurn(st);
    return st;
}

export function canUseSlot(st, unit, slot) {
    if (!unit || !unit.alive || st.over) return false;
    if (currentFighter(st) !== unit) return false;
    if (slot === 'attack' && unit.slots.attack) return false;
    if (slot === 'action' && unit.slots.action) return false;
    return true;
}

/** 牌本身能不能用（资源 / 冷却 / 次数），与「是不是当前行动者」无关。算敌方意图时要用。 */
function cardPlayable(st, unit, card) {
    if (!unit || !card) return { ok: false, reason: '无牌' };
    const a=card.basicAffix;
    if(a){
        if(a.error)return {ok:false,reason:a.error};
        if(cardSlot(card)!=='action'||card.item||card.passive)return {ok:false,reason:'仅动作技能可用基础词条'};
        if(a.name==='援护'&&card.targetMode!=='ally')return {ok:false,reason:'援护只能指定相邻友方'};
        if(a.name==='治疗'&&!['self','ally','twoAllies','allAllies'].includes(card.targetMode))return {ok:false,reason:'治疗目标须为自身或友方'};
    }
    // 声明了元素但解析失败的卡不能按普通攻击放行（可解释性硬规则）。
    if (card.hasElementData || card.elements) {
        if (!card.resolvedEffect || card.resolvedEffect.valid === false) {
            const why = card.resolvedEffect && card.resolvedEffect.error ? `：${card.resolvedEffect.error}` : '';
            return { ok: false, reason: '元素组合未识别' + why };
        }
    }
    if (card.uses > 0 && num(unit.uses[card.name]) >= card.uses) return { ok: false, reason: '本场次数已用完' };
    if (card.cd > 0 && num(unit.cd[card.name]) > st.round) return { ok: false, reason: '冷却中' };
    if (unit.mp.cur < card.cost.mp) return { ok: false, reason: 'MP 不足' };
    if (unit.sp.cur < card.cost.sp) return { ok: false, reason: 'SP 不足' };
    return { ok: true };
}

export function cardUsable(st, unit, card) {
    const playable = cardPlayable(st, unit, card);
    if (!playable.ok) return playable;
    if (!canUseSlot(st, unit, cardSlot(card))) return { ok: false, reason: '本回合该槽已用' };
    return { ok: true };
}

// 阵亡后按当前存活站序补位，首尾不相接。与前排射程、镜头可见性无关。
export function adjacentAllies(st, actor) {
    if (!actor?.alive) return [];
    const line = sideOf(st, actor.side, true).sort((a,b) => a.pos - b.pos);
    const i = line.findIndex(f => f.id === actor.id);
    return i < 0 ? [] : [line[i-1], line[i+1]].filter(Boolean);
}
export function needsNeighbor(card) {
    if (normalizeTarget(card) !== 'ally') return false;
    const basic = card.basicAffix ?? card.baseAffix ?? card['基础词条'];
    return card.kind === 'heal' || card.heal > 0 || card.base?.heal > 0 ||
        card.resolvedEffect?.coreFunction === '治疗' || coreFunctionOfSpec(card, card.kind) === '治疗' ||
        /治疗|援护/.test(basic?.name ?? basic ?? '') ||
        (card.lex || []).some(x => x.target !== '自身' &&
            ['heal','cover'].includes((x.entry || LEXICON_BY_ID.get(x.id))?.hook));
}
export function legalTargets(st, actor, card) {
    const mode = card.targetMode;
    if (mode === 'self') return [actor];
    if (mode === 'environment') return [];
    if (needsNeighbor(card)) return adjacentAllies(st, actor);
    const ally = mode === 'ally' || mode === 'allAllies' || mode === 'twoAllies';
    const pool = sideOf(st, ally ? actor.side : (actor.side === 'ally' ? 'enemy' : 'ally'), true)
        .slice().sort((a, b) => a.pos - b.pos);
    if (mode === 'allAllies' || mode === 'allEnemies') return pool;
    if(mode==='enemy')return realms.optionLock(st,actor,pool.slice(0,FRONT_LIMIT));
    const take = (mode === 'twoEnemies' || mode === 'twoAllies') ? 2 : mode === 'threeEnemies' ? 3 : 1;
    // v7：单体/指向技能的可选池是前 3 名存活，不是只准选第 1 名。
    return pool.slice(0, take === 1 ? FRONT_LIMIT : Math.min(take, FRONT_LIMIT));
}

function resolveTargets(st, actor, card, targetIds) {
    const legal = legalTargets(st, actor, card);
    if (!legal.length) return [];
    if (card.targetMode === 'self') return [actor];
    if (card.aoe || card.targetMode === 'allEnemies' || card.targetMode === 'allAllies') return legal;
    if (Array.isArray(targetIds) && targetIds.length) {
        const wanted = targetIds.map(id => findFighter(st, id)).filter(Boolean);
        return wanted.filter(f => legal.includes(f)).slice(0, card.targetCount);
    }
    const ids = Array.isArray(targetIds) ? targetIds : (targetIds ? [targetIds] : []);
    if (ids.length) {
        const wanted = ids.map(id => findFighter(st, id)).filter(Boolean);
        return wanted.filter(f => legal.includes(f)).slice(0, card.targetCount);
    }
    // 没有显式目标：单体按集火、多目标按集火优先补齐前排
    if (st.focusFire) {
        const f = legal.find(x => x.id === st.focusFire);
        if (f) return [f].concat(legal.filter(x => x !== f)).slice(0, card.targetCount);
    }
    return legal.slice(0, card.targetCount);
}

/* ============================ 数值 ============================ */

function gradeOf(total) {
    for (const g of GRADES) if (total >= g.min) return g;
    return { min: 0, rate: 0, word: '失手' };
}
function attrOf(f, card) {
    const key = attrKey(card.attr || (card.dmgType === '能量' ? 'int'
        : card.dmgType === '精神' ? 'spi' : 'str'));
    return num(f.attrs[key]) + attrBonus(f, key) + statusAttrBonus(f, key);
}
/** 最终属性（基础 + 词条检定加成 + 状态加成）。减伤口径里的「最终体质 / 最终精神」用它。 */
function finalAttr(f, key) {
    const k = attrKey(key);
    return num(f && f.attrs && f.attrs[k]) + attrBonus(f, k) + statusAttrBonus(f, k);
}
function hitValue(st, f, target, card) {
    const am = statMods(f);
    const dm = statMods(target);
    const d20 = rngFor(st, 'hit:' + f.id + ':' + target.id + ':' + card.name).d20();
    const total = d20 + f.hit + am.hit - (target.eva + dm.eva);
    return { d20, total, grade: gradeOf(total), atkHit: f.hit + am.hit, defEva: target.eva + dm.eva };
}
function cardLexSum(card, hook) {
    return (card && card.lex || []).reduce((a, x) => {
        if (!x || !x.entry || x.entry.hook !== hook) return a;
        return a + refValue(x);
    }, 0);
}
// Experimental packed foes supplied only by the combat lab.
export function clusterInfo(f){
    const size=f.clusterSize||1, ratio=f.hp.max>0?clamp(f.hp.cur/f.hp.max,0,1):0;
    const alive=ratio>0?Math.min(size,Math.ceil(size*f.hp.cur/f.hp.max)):0;
    return {alive,attacks:Math.min(alive,ratio>=.8?3:ratio>=.5?2:1)};
}
function damageBase(actor, target, card, grade, targetCount) {
    const attr = attrOf(actor, card);
    const coef = tierCoef(actor.level);
    // ③ 技能：属性 × 属性乘数(10) × 层级系数 + 威力 + 武器攻击
    //    消耗品：效果行里写出的绝对值是基础伤害，不再叠属性/威力/武器攻击。
    let base = card.absoluteDamage > 0
        ? card.absoluteDamage
        : attr * 10 * coef + card.power + actor.atk;
    base *= Math.max(0.01, card.pct || 1);
    base *= grade.rate;
    // ④ 攻方/守方的增伤和减伤
    base *= (1 - clamp(statMods(target).dmgIn, 0, 95) / 100);
    base += lexSum(actor, 'flat_dmg') + cardLexSum(card, 'flat_dmg');
    // ⑤ 破甲 → 护甲减免（防御 / (防御 + 2000)，协议没有上限夹）
    const pen = clamp(lexSum(actor, 'armor_pen') + cardLexSum(card, 'armor_pen') + Math.min(24,statusArmorPenPct(target)), 0, 100);
    const def = Math.max(0, target.def * (1 - pen / 100));
    const armorRate = armorReduceRate(def);
    base *= (1 - armorRate);
    // ⑥ 抗性减免（属性减免）：物理 = 最终体质×0.25%，能量 = 最终精神×0.4%，
    //    精神 = 最终精神×0.8%，真实伤害不在这里（它独立追加）。
    const resistRate = resistReduceRate(target, card);
    base *= (1 - resistRate);
    // 范围倍率：最终伤害 ×N（只在多目标集群时；单目标不生效）
    const width=Math.min(RANGE_CAP[card.quality]||2,card.clusterRange||card.range||1);
    const range = target.clusterSize>1 ? 1.5*Math.min(width,clusterInfo(target).alive)
        : card.range > 0 && targetCount > 1 ? card.range : 0;
    if (range) base *= range;
    return { base, range, armorRate, pen, resistRate };
}
/**
 * 属性减免率。读目标的「最终体质 / 最终精神」（含词条与状态加成）。
 * 真实伤害与没写伤害类型的招式返回 0。
 */
function resistReduceRate(target, card) {
    const type = card && card.dmgType;
    if (!type) return 0;
    const probe = { attrs: {} };
    ATTRS.forEach(k => { probe.attrs[k] = finalAttr(target, k); });
    return attrReduceRate(type, probe);
}
function reduceByStatus(target, base) {
    // 格挡 / 偏斜：按次；优先状态，其次被动词条。
    const refs = lexRefs(target).filter(x => x.entry.hook === 'block' || x.entry.hook === 'deflect');
    if (!refs.length) return { base, name: '', pct: 0 };
    refs.sort((a, b) => (valueAt(b.entry, b.lv) - valueAt(a.entry, a.lv)));
    const ref = refs[0];
    const pct = clamp(num(valueAt(ref.entry, ref.lv)), 0, 100);
    const cut = base * pct / 100;
    // 状态按次消耗；被动常驻与光环都不消耗（光环只认载体，§7.10 第 1 条）
    if (ref.item && ref.item.lexId && !ref.item.aura) {
        ref.item.turns = Math.max(0, num(ref.item.turns) - 1);
        target.status = target.status.filter(x => x.aura || x.permanent || x.turns > 0);
    }
    return { base: base - cut, name: ref.entry.name, pct, cut };
}

/* ============================ 效果 ============================ */

function applyHp(st, unit, delta) {
    if (!unit) return 0;
    if(!unit.alive)return 0;
    if(delta<=-unit.hp.cur&&realms.rescue(st,unit))delta=1-unit.hp.cur;
    const before = unit.hp.cur;
    unit.hp.cur = clamp(before + delta, 0, unit.hp.max);
    if (unit.hp.cur <= 0) { kill(unit); realms.onDeath(st,unit); }
    return unit.hp.cur - before;
}
function applyShield(unit, amount, turns = 2, opts = {}) {
    const n = Math.max(0, Math.round(num(amount)));
    if (!n) return 0;
    unit.shield = Math.round(unit.shield + n);
    const t = Math.max(1, Math.round(num(turns, 2)));
    addStatus(unit, {
        id: 'shield', name: (opts && opts.name) || '护盾', turns: t, t,
        ...(opts && opts.auraId ? { auraId: opts.auraId, elementDomain: true } : {}),
    });
    return n;
}
function absorbShield(unit, dmg, ignorePct) {
    if (!unit || unit.shield <= 0 || dmg <= 0) return 0;
    const usable = unit.shield * (1 - clamp(num(ignorePct), 0, 100) / 100);
    const take = Math.min(Math.max(0, usable), dmg);
    unit.shield = Math.round(Math.max(0, unit.shield - take));
    return take;
}
function tryResist(st, target, actor) {
    const resist = num(target.attrs.con) * 0.02 + statMods(target).resist;
    const d20 = rngFor(st, 'resist:' + target.id + ':' + (st.beat + 1)).d20();
    return d20 + resist >= 12 + num(actor.level) * 0.3;
}
function applyStatusFromCard(st, actor, target, ref, turns) {
    const entry = ref.entry;
    if (!entry) return null;
    // 负面状态先过抵抗；自身/友方正面不过抵抗
    const neg = entry.sign === 'neg';
    if (neg && !tryResist(st, target, actor)) {
        pushLine(st, `${target.name}抵抗了【${entry.name}】`);
        return null;
    }
    const s = statusFromEntry(entry, ref.lv, turns || ref.turns || (entry.turns || {})[ref.lv] || 2);
    if (!s) return null;
    addStatus(target, s);
    pushLine(st, `${target.name}${neg ? '被施加' : '获得'}【${entry.name}】${s.turns}回合`);
    // 蚀海：除持续伤害外，附带一条随机的弱化负面，等级跟随蚀海。
    if (entry.hook === 'dot_pct') {
        const pool = LEXICON.filter(e => e.sign === 'neg'
            && ['check_down', 'hit_down', 'eva_down', 'resist_down'].includes(e.hook)
            && ref.lv >= e.lvMin && ref.lv <= e.lvMax);
        if (pool.length) {
            const pick = pool[Math.floor(rngFor(st, 'dot-debuff:' + target.id + ':' + st.beat).next() * pool.length)];
            const extra = statusFromEntry(pick, ref.lv, s.turns);
            if (extra) {
                addStatus(target, extra);
                pushLine(st, `${target.name}因【${entry.name}】附带【${pick.name}】${extra.turns}回合`);
            }
        }
    }
    return s;
}
function activeHeal(st,a,v,card,amount,cap=Infinity){
    const active=card&&!card.item&&amount>0&&v.alive;
    const bonus=active?gear.trigger(st,a,v,'healBonus',{card}):0;
    const limit=active&&Object.keys(a.gear?.traits||{}).length?Math.min(cap,Math.round(v.hp.max*.4)):cap;
    const actual=Math.min(limit,Math.round(amount*(1+bonus/100)));
    const real=Math.max(0,applyHp(st,v,actual));
    if(active)gear.trigger(st,a,v,'heal',{card,overflow:actual-real});
    return real;
}
function activeShield(st,a,v,card,amount){
    const old=v.shield;
    const bonus=gear.trigger(st,a,v,'shieldBonus',{card});
    const amt=applyShield(v,amount*(1+bonus/100));
    gear.trigger(st,a,v,'shield',{card,old,amount:amt});
    return amt;
}
function applyDirectEffect(st, actor, target, card, targets, includeSelf = false) {
    let healed = 0, shielded = 0;
    const healMul = 1 - healReduceOf(st, target);
    if (card.item && card.kind==='heal' && card.mp>0) target.mp.cur = Math.min(target.mp.max, target.mp.cur + Number(card.mp));
    if (card.heal > 0) {
        const real=activeHeal(st,actor,target,card,card.heal*healMul);
        healed += Math.max(0, real);
    }
    if (card.shield > 0) shielded += activeShield(st,actor,target,card,card.shield);
    card.lex.forEach(ref => {        if (!ref.entry) return;
        if (ref.target === '自身' && !includeSelf) return;
        if (ref.entry.hook === 'heal') {
            const v = Math.round(target.hp.max * statusValue(ref.entry, ref.lv) / 100 * healMul);
            healed += activeHeal(st,actor,target,card,v);
        } else if (ref.entry.hook === 'shield') {
            shielded += activeShield(st,actor,target,card,target.hp.max*statusValue(ref.entry,ref.lv)/100);
        } else if (ref.entry.hook === 'cover' && card.targetMode === 'ally' && target !== actor) {
            // 定向援护绑定施法者，不能让受援者反过来替其他人承伤。
            const s = statusFromEntry(ref.entry, ref.lv, ref.turns || 2);
            if (s) {
                addStatus(target, { ...s, id: 'cover-from:' + actor.id, lexId: null, coverFrom: actor.id });
                pushLine(st, actor.name + '援护' + target.name);
            }
        } else if (ref.entry.hook === 'sure_hit') {
            // 作为本次攻击附加，后面命中用
        } else if (['flat_dmg', 'true_dmg', 'armor_pen', 'ignore_shield'].includes(ref.entry.hook)) {
            // 攻击附加，由伤害阶段处理
        } else {
            applyStatusFromCard(st, actor, target, ref);
        }
    });
    statHeal(st, target, healed);
    return { healed, shielded };
}

/* ============================ 攻击 ============================ */

function coverFor(st, target, actor) {
    const allies = adjacentAllies(st, target);
    let best = null, pct = 0;
    allies.forEach(f => {
        const ref = firstLex(f, 'cover');
        const directed = target.status.find(s => s.coverFrom === f.id);
        const v = Math.max(ref ? num(valueAt(ref.entry, ref.lv)) : 0, num(directed?.coverPct));
        if (v > pct) { pct = v; best = f; }
    });
    return best ? { unit: best, pct: clamp(pct, 0, 100) } : null;
}

function attackOne(st, actor, target, card, targetCount, elementOpts = {}) {
    // §7.9 ③：每击开始前检查光环载体，失效的当场移除
    checkAuras(st);
    const sure = hasLex(actor, 'sure_hit') || card.lex.some(x => x.entry && x.entry.hook === 'sure_hit');
    const evaded=realms.prepare(st,actor,target,card,targetCount===1);
    const hv = sure ? { d20: 0, total: 999, grade: { rate: 1, word: '必中' }, atkHit: actor.hit, defEva: 0 } : hitValue(st, actor, target, card);
    if(!sure&&evaded)hv.grade={rate:0,word:'失手'};
    if (!sure && hv.grade.rate <= 0) {
        statSwing(st, actor, false);
        gear.trigger(st,target,actor,'dodge',{card});
        pushLine(st, `${actor.name}对${target.name}使用${card.name}［d20 ${hv.d20} + 命中 ${hv.atkHit} − 闪避 ${hv.defEva} = ${hv.total}，失手］`);
        pushEvent(st, {
            kind: 'miss', actorId: actor.id, actor: actor.name, targetId: target.id, target: target.name,
            skill: card.name, word: '失手', value: 0, d20: hv.d20, total: hv.total, grade: hv.grade,
        });
        return { dealt: 0, hit: false };
    }
    statSwing(st, actor, true);
    let totalDealt = 0;
    let last = null;
    // 蓄势：下一次攻击把蓄势值并进基础伤害，用后即消耗（只并第一段）。
    let chargeBonus = 0;
    const chargeStatus = (actor.status || []).find(s => s && num(s.charge) > 0);
    if (chargeStatus) {
        chargeBonus = num(chargeStatus.charge);
        actor.status = (actor.status || []).filter(s => s !== chargeStatus);
        pushEvent(st, { kind: 'element-charge-use', actorId: actor.id, actor: actor.name, targetId: target.id, target: target.name, value: chargeBonus });
    }
    for (let h = 0; h < card.hits; h++) {
        const d = damageBase(actor, target, card, hv.grade, targetCount);
        let base = d.base;
        if(!card.item && !card.absoluteDamage){
            base *= (1+(actor.gear?.attack[card.dmgType]||0)/100)*Math.max(0,1-(target.gear?.defense[card.dmgType]||0)/100);
            if(card.gearFire&&target.status.some(s=>s.sign==='neg')){
                base*=1+card.gearFire.value/100;
                gear.log(st,actor,card.gearFire,target);
                delete card.gearFire;
            }
        }
        base*=1+num(elementOpts.preAttack)/100;
        const parry=target.status.find(s=>s.parry);
        if(parry){
            base*=1-parry.parry/100;
            removeStatus(target,parry.id);
            pushLine(st,target.name+'招架减伤 '+parry.parry+'%');
        }
        if (h === 0 && chargeBonus > 0) base += chargeBonus;
        // 据守：挡到自己下一次行动前
        if (target.guard > 0) {
            const cut = base * 0.5;
            base -= cut;
            pushEvent(st, {
                kind: 'defend-block', actorId: target.id, actor: target.name,
                targetId: actor.id, target: actor.name, skill: '据守', value: -Math.round(cut),
            });
        }
        // 受击侧：格挡/偏斜
        const red = reduceByStatus(target, base);
        base = Math.max(0, red.base);
        // 真实伤害不参与减免、不参与援护，最后单独加
        const trueDmg = lexSum(actor, 'true_dmg') + cardLexSum(card, 'true_dmg');
        base += trueDmg;
        if((card.dmgType==='灼热'||card.resolvedEffect?.elements?.some(e=>e.key==='火'))&&realms.active(st,actor,'火').some(realms.law))
            base+=Math.round(base*.05*armorReduceRate(target.def));
        base = Math.max(1, Math.round(base));
        // 援护：同侧有「援护」的友方替目标承担一部分
        const cov = coverFor(st, target, actor);
        let covered = 0;
        if (cov) {
            covered = Math.max(0, Math.round(base * cov.pct / 100));
            base -= covered;
            if (covered > 0) {
                applyHp(st, cov.unit, -covered);
                statDamage(st, actor, cov.unit, covered);
                pushLine(st, `${cov.unit.name}［援护］替${target.name}承担 ${covered} 点`);
                pushEvent(st, {
                    kind: 'cover', actorId: cov.unit.id, actor: cov.unit.name,
                    targetId: target.id, target: target.name, skill: '援护', value: -covered,
                });
            }
        }
        const ignore = lexSum(actor, 'ignore_shield') + cardLexSum(card, 'ignore_shield');
        base=realms.mitigate(st,target,base);
        const hadShield=target.shield;
        const absorbed = absorbShield(target, base, ignore);
        if(absorbed&&!target.shield)gear.trigger(st,target,actor,'break',{card});
        if(absorbed)realms.broken(st,target,actor,absorbed);
        let real = applyHp(st, target, -(base - absorbed));
        totalDealt += Math.max(0, -real);
        statDamage(st, actor, target, Math.abs(real));
        last = { base, absorbed, real, d, red, trueDmg, covered };
        const shieldNote = absorbed ? `（护盾吸收 ${absorbed}）` : '';
        pushLine(st, `${actor.name}对${target.name}使用${card.name}［d20 ${hv.d20} + 命中 ${hv.atkHit} − 闪避 ${hv.defEva} = ${hv.total}，${hv.grade.word}］${target.name}受到−${Math.abs(real)}点伤害，剩余生命值${target.hp.cur}${shieldNote}`);
        pushEvent(st, {
            kind: 'hit', actorId: actor.id, actor: actor.name, targetId: target.id, target: target.name,
            skill: card.name, word: hv.grade.word, value: -Math.abs(real), crit: hv.grade.rate >= 1.3,
            d20: hv.d20, hitVal: hv.total, hitBase: hv.atkHit, eva: hv.defEva,
            mitigation: red.cut > 0 ? red.name : '', mitigated: Math.round(red.cut || 0),
            grade: hv.grade, parts: { base: last.base, absorbed, trueDmg, covered, range: d.range }, shieldHit: absorbed,
        });
        if (!target.alive) break;
        // 反震
        const thornsPct = lexSum(target, 'thorns') + statusThornsPct(target);
        if (thornsPct > 0) {
            const bonus=gear.trigger(st,target,actor,'thorns',{shield:hadShield,card});
            const back = Math.max(1, Math.round(base * thornsPct / 100*(1+bonus/100)));
            applyHp(st, actor, -back);
            statDamage(st, target, actor, back);
            pushLine(st, `${target.name}［反震］${actor.name}受到−${back}点`);
            pushEvent(st, { kind: 'thorns', actorId: target.id, actor: target.name, targetId: actor.id, target: actor.name, skill: '反震', value: -back });
        }
    }
    if(target.alive)gear.trigger(st,actor,target,'hit',{card,amount:Math.max(0,last.base-last.trueDmg)});
    // 元素组合效果链：与基础倍率共用这一次命中结果；控制类在链内另做属性对抗。
    if (target.alive) {
        const eff = card.resolvedEffect;
        const hasChain = !card.skipElementChain && eff && eff.valid !== false
            && Array.isArray(eff.effectChain) && eff.effectChain.length > 0;
        if (hasChain) runElementChain(st, actor, target, card, { ...elementOpts, canDealDamage: true });
        if (target.alive) runUnitElementTriggers(st, actor, target, 'onHit', { card });
        if (target.alive) runUnitElementTriggers(st, target, actor, 'onAttacked', { card });
    }
    // 命中后：反击
    const counter = firstLex(target, 'counter');
    const statusCounter = statusCounterDmg(target);
    if ((counter || statusCounter > 0) && target.alive) {
        const dmg = (counter ? num(valueAt(counter.entry, counter.lv)) : 0) + statusCounter;
        if (dmg > 0) {
            applyHp(st, actor, -dmg);
            statDamage(st, target, actor, dmg);
            pushLine(st, `${target.name}［反击］${actor.name}受到−${dmg}点`);
            pushEvent(st, { kind: 'counter', actorId: target.id, actor: target.name, targetId: actor.id, target: actor.name, skill: '反击', value: -dmg });
        }
    }
    // 协同：同侧其他存活单位的 assist
    const helpers = sideOf(st, actor.side, true).filter(f => f !== actor);
    helpers.forEach(f => {
        const a = firstLex(f, 'assist');
        if (!a) return;
        const dmg = num(valueAt(a.entry, a.lv));
        applyHp(st, target, -dmg);
        statDamage(st, f, target, dmg);
        pushLine(st, `${f.name}［协同］追加 ${dmg}`);
        pushEvent(st, { kind: 'assist', actorId: f.id, actor: f.name, targetId: target.id, target: target.name, skill: '协同', value: -dmg });
    });
    return { dealt: totalDealt, hit: true, last };
}

/* ============================ 防守词条 ============================ */

function contest(st, entry, itemLv, self, foe, salt) {
    const extra = itemLv >= 6 ? 5 : 0;
    const key = attrKey(entry.vs || entry.attr);
    const r = rngFor(st, 'contest:' + salt + ':' + self.id + ':' + foe.id);
    const a = r.d20() + num(self.attrs[key]) + extra;
    const b = r.d20() + num(foe.attrs[key]);
    return { pass: a >= b, mine: a, theirs: b, extra };
}
function guardBuffStatus(name, lv) {
    const map = {
        '坚固': 'FORTIFY',
        '闪避+': 'EVA_UP',
        '格挡': 'BLOCK',
        '偏斜': 'DEFLECT',
        '抵抗+': 'RESIST_UP',
    };
    const id = map[name];
    return id ? LEXICON_BY_ID.get(id) : null;
}
function preDefend(st, actor, target, card, isAttack) {
    // 只处理目标身上的防守词条；状态词条也包含。
    const refs = lexRefs(target);
    for (const ref of refs) {
        const e = ref.entry;
        if (!e) continue;
        if (isAttack && (e.hook === 'guard_shield' || e.hook === 'guard_heal')) {
            if (e.maxTrigger && num(ref.item.used) >= e.maxTrigger) continue;
            const c = contest(st, e, ref.lv, target, actor, 'guard');
            if (!c.pass) continue;
            ref.item.used = num(ref.item.used) + 1;
            const pct = num(valueAt(e, ref.lv));
            const amount = Math.round(target.hp.max * pct / 100);
            if (e.hook === 'guard_shield') applyShield(target, amount);
            else applyHp(st, target, amount);
            if (e.onGuardBuff) {
                const be = guardBuffStatus(e.onGuardBuff, ref.lv);
                if (be) addStatus(target, statusFromEntry(be, ref.lv, 2));
            }
            pushLine(st, `${target.name}以【${e.name}】挡下${actor.name}的${card.name}［对抗 ${c.mine}:${c.theirs}］`);
            pushEvent(st, {
                kind: 'guard', actorId: target.id, actor: target.name, targetId: actor.id, target: actor.name,
                skill: e.name, word: '挡下', value: 0, shield: e.hook === 'guard_shield' ? amount : 0,
                heal: e.hook === 'guard_heal' ? amount : 0, roll: c,
            });
            return { blocked: true, name: e.name };
        }
        if (isAttack && (e.hook === 'disrupt_attack' || e.hook === 'suppress_both')) {
            const c = contest(st, e, ref.lv, target, actor, 'interrupt');
            if (!c.pass) continue;
            const dmg = num(valueAt(e, ref.lv));
            applyHp(st, actor, -dmg);
            const miss = rngFor(st, 'miss:' + target.id + ':' + actor.id).next() < 0.5;
            pushLine(st, `${target.name}以【${e.name}】${miss ? '令攻击落空' : '干扰'}${actor.name}［对抗 ${c.mine}:${c.theirs}］，罚伤 ${dmg}`);
            pushEvent(st, {
                kind: 'interrupt', actorId: target.id, actor: target.name, targetId: actor.id,
                target: actor.name, skill: e.name, word: miss ? '攻击落空' : '干扰', value: -dmg, roll: c,
            });
            if (miss) return { blocked: true, name: e.name };
        }
        if (!isAttack && (e.hook === 'interrupt_action' || e.hook === 'suppress_both')) {
            const c = contest(st, e, ref.lv, target, actor, 'interrupt');
            if (!c.pass) continue;
            const dmg = num(valueAt(e, ref.lv));
            applyHp(st, actor, -dmg);
            pushLine(st, `${target.name}以【${e.name}】打断${actor.name}的${card.name}［对抗 ${c.mine}:${c.theirs}］，罚伤 ${dmg}`);
            pushEvent(st, {
                kind: 'interrupt', actorId: target.id, actor: target.name, targetId: actor.id,
                target: actor.name, skill: e.name, word: '动作被打断', value: -dmg, roll: c,
            });
            return { blocked: true, name: e.name };
        }
    }
    return null;
}

/* ============================ 出牌 ============================ */

export function playCard(st, actor, cardInput, targetIds) {
    if (!st || st.over) return { ok: false, reason: 'over' };
    const f = typeof actor === 'string' ? findFighter(st, actor) : actor;
    if (!f) return { ok: false, reason: 'no-actor' };
    if (currentFighter(st) !== f) return { ok: false, reason: 'not-active' };
    const card = normalizeCard(cardInput, f);
    if (!card) return { ok: false, reason: 'no-card' };
    const usable = cardUsable(st, f, card);
    if (!usable.ok) return { ok: false, reason: usable.reason, card: card.name };
    // 领域 / 法则 / 权柄：每角色同时只能存在 1 个（§7.7）。已有**别的**领域时直接拒绝，不提供替换；
    // 同一个领域重复施放按刷新处理（§7.7「升级是原地升阶，不是新增」）。
    const elementDomain = elementDomainSpecOf(card);
    const domain = elementDomain ? null : domainSpecOf(card);
    let domainAuraId = '';
    if (domain || elementDomain) {
        domainAuraId = domain
            ? ['skill', f.id, card.name, domain.entries.map(x => String(x.id)).join('+')].join(':')
            : elementDomainAuraId(f, elementDomain);
        const mine = (st.auras || []).filter(a => a.kind === 'skill' && a.ownerId === f.id);
        const clash = mine.find(a => a.auraId !== domainAuraId);
        if (clash) {
            return { ok: false, reason: '已有领域', card: card.name, aura: clash.name };
        }
    }
    const slot = cardSlot(card);
    if ((slot === 'attack' && f.slots.attack) || (slot === 'action' && f.slots.action)) {
        return { ok: false, reason: 'slot-used' };
    }
    const targets = resolveTargets(st, f, card, targetIds);
    if (!targets.length && card.targetMode !== 'environment') return { ok: false, reason: 'no-target' };

    // 资源与冷却
    f.mp.cur = Math.max(0, f.mp.cur - card.cost.mp);
    f.sp.cur = Math.max(0, f.sp.cur - card.cost.sp);
    if (card.cd > 0) f.cd[card.name] = st.round + card.cd;
    f.uses[card.name] = num(f.uses[card.name]) + 1;
    if (card.item && f === (st.allies.find(a=>a.id==='hero') || st.allies[0])) st.itemUses.push(card.name);
    if(slot==='attack' && f.clusterSize>1){
        const limit=clusterInfo(f).attacks;
        f.clusterUsed=(f.clusterUsed||0)+1;
        f.slots.attack=f.clusterUsed>=limit;
        pushLine(st,f.name+' 集群攻击 '+f.clusterUsed+'/'+limit);
    }else f.slots[slot] = true;
    st.beat += 1;
    st.actions += 1;
    f.turnCount += 1;
    statAct(st, f);
    // 群体领域的效果链由 applyElementDomain 统一结算，普通出牌路径不再重复结算一次。
    if (elementDomain) card.skipElementChain = true;
    const elementOnce = new Set();

    // 领域技能：施放即把词条挂成全体光环（§7.9 ①），不按回合计时
    if (domain) {
        applyAura(st, {
            kind: 'skill',
            ownerId: f.id,
            name: domain.name,
            source: card.name,
            auraId: domainAuraId,
            entries: domain.entries,
        });
    }

    const actionStart=st.events.length;
    gear.start(st,f,card,targets);
    useAffix(st,f,card,targets);
    if (card.kind === 'defend') {
        f.guard = 1;
        pushLine(st, `${f.name}据守［减伤五成］`);
        pushEvent(st, { kind: 'defend', actorId: f.id, actor: f.name, targetId: f.id, target: f.name, skill: card.name, word: '据守', value: 0 });
    } else if (card.kind === 'flee') {
        const ok = rngFor(st, 'flee:' + f.id).d20() + num(f.attrs.agi) > 12 + num(targets[0] && targets[0].attrs.agi);
        pushLine(st, `${f.name}试图脱离战场［敏捷对抗 ${ok ? '成功' : '失败'}］`);
        pushEvent(st, { kind: 'flee', actorId: f.id, actor: f.name, targetId: targets[0] ? targets[0].id : '', target: targets[0] ? targets[0].name : '', skill: card.name, word: ok ? '脱离成功' : '脱离失败', value: 0 });
        if (ok) finish(st, '撤离');
    } else {
        const isAttack = card.kind === 'atk'
            && (card.power > 0 || card.pct > 0 || card.basic || card.absoluteDamage > 0);
        const beforeEvents = st.events.length;
        // 自身效果只结算一次，不跟着每个敌方目标重复；敌方目标上的获得/施加才走 target。
        const selfLex = (card.lex || []).filter(x => x.target === '自身');
        if (selfLex.length) {
            applyDirectEffect(st, f, f, { ...card, lex: selfLex, heal: 0, shield: 0, mp: 0 }, [f], true);
        }
        const prep=isAttack&&f.status.find(s=>s.preAttack);
        if(prep)removeStatus(f,prep.id);
        targets.forEach(target => {
            if (st.over) return;
            // 防守方对抗（攻击/动作）
            const pd = preDefend(st, f, target, card, isAttack);
            if (pd && pd.blocked) return;
            const direct = applyDirectEffect(st, f, target, card, targets);
            if (isAttack) {
                attackOne(st, f, target, card, targets.length, { once: elementOnce, preAttack:prep?.preAttack });
            } else {
                pushLine(st, `${f.name}对${target.name}使用${card.name}［生效］`);
                pushEvent(st, {
                    kind: 'effect', actorId: f.id, actor: f.name, targetId: target.id, target: target.name,
                    skill: card.name, word: '生效', value: direct.healed, heal: direct.healed,
                    shield: direct.shielded, qty: targets.length,
                });
                if (!card.skipElementChain) {
                    runElementChain(st, f, target, card, { once: elementOnce, canDealDamage: false });
                }
            }
        });
        // 环境牌没有目标对象，但动作技能的区域/标记仍然要落地。
        if (!targets.length && card.targetMode === 'environment' && !card.skipElementChain) {
            runElementChain(st, f, null, card, { once: elementOnce, canDealDamage: false });
        }
        if (st.events.length === beforeEvents && !elementDomain) {
            pushLine(st, `${f.name}使用${card.name}［未产生效果］`);
            pushEvent(st, { kind: 'none', actorId: f.id, actor: f.name, skill: card.name, word: '未产生效果', value: 0 });
        }
    }
    let openedDomain = null;
    if (elementDomain && !st.over) {
        openedDomain = applyElementDomain(st, f, card, { ...elementDomain, auraId: domainAuraId });
    }
    realms.after(st,f,card,targets,st.events.slice(actionStart));
    checkEnd(st);
    // §9 ⑫：死者是光环载体时立即移除该光环
    checkAuras(st);
    // 两槽都用完 -> 自动下一位；否则保留给玩家选另一槽
    if (!st.over && f.slots.attack && f.slots.action) nextTurn(st);
    return {
        ok: true, card: card.name, slot, targets: targets.map(t => t.id), state: st,
        aura: elementDomain ? ((openedDomain && openedDomain.name) || elementDomain.name || '') : (domain ? domain.name : ''),
    };
}

/** 测试/UI 用：跳过当前单位剩余槽。 */
export function skipTurn(st) {
    if (!st || st.over) return st;
    const f = currentFighter(st);
    if (f) f.slots = { attack: true, action: true };
    nextTurn(st);
    return st;
}

/* ============================ AI ============================ */

function aiPick(st, f, slot) {
    const list = cardsOf(f).filter(c => cardSlot(c) === slot && cardPlayable(st, f, c).ok
        && (!needsNeighbor(c) || adjacentAllies(st, f).length));
    if (!list.length) return null;
    if (slot === 'attack') {
        // 意图是确定的预告：预告的牌还可用就严格按预告出；
        // 预告失效（被断江/乱星挡掉、资源不够、冷却中）才按威力重新挑。
        if (f.intentCard) {
            const want = list.find(c => c.name === f.intentCard);
            if (want) return want;
        }
        list.sort((a, b) => (b.power + b.pct * 100) - (a.power + a.pct * 100));
        return list[0];
    }
    // 动作槽：满血不浪费治疗；同名状态还长着（>1 回合或光环常驻）就不重复上
    const useful = list.filter(c => {
        if (c.heal > 0 && !legalTargets(st, f, c).some(t => t.hp.cur < t.hp.max * .92)) return false;
        const dup = (c.lex || []).some(x => x.entry && (f.status || []).some(s =>
            s.lexId === x.entry.id && (s.aura || num(s.turns) > 1)));
        return !dup;
    });
    // 一张值得出的都没有：放弃动作槽，不硬出（否则满血单位会白丢一个动作）
    if (!useful.length) return null;
    const pool = useful;
    const hurt = f.hp.max > 0 && f.hp.cur / f.hp.max < 0.5;
    if (hurt) {
        const heal = pool.find(c => c.heal > 0 || (c.lex || []).some(x => x.entry && x.entry.hook === 'heal'));
        if (heal) return heal;
    }
    const buff = pool.find(c => (c.lex || []).some(x => x.entry
        && ['shield', 'fortify', 'block', 'deflect', 'cover'].includes(x.entry.hook)));
    if (buff) return buff;
    // 剩下的随机，避免每回合都出同一张
    const r = rngFor(st, 'ai:' + f.id + ':' + st.round + ':' + slot).next();
    return pool[Math.floor(r * pool.length)] || pool[0] || null;
}

/**
 * 敌方意图：确定的攻击牌预告，玩家据此决策。每回合开始重算。
 * 攻击槽的 AI 严格按预告出牌，所以预告是可信的（见 aiPick）。
 */
export function refreshIntents(st) {
    if (!st) return;
    sideOf(st, 'enemy', true).forEach(f => {
        const c = aiPick(st, f, 'attack');
        f.intent = c ? c.name : '待机';
        f.intentKind = c ? 'atk' : 'idle';
        f.intentCard = c ? c.name : '';
    });
}
/**
 * AI 选目标：只在可达窗口（前 3 名存活）里选，否则箭头会指向没渲染的头像。
 * 我方优先级：队友指定支援目标 > 玩家集火 > 战术（spread 随机 / guard 血量比例最低 / focus 绝对血量最低）。
 * 敌方默认打血量比例最低的我方。
 */
function aiTargetIds(st, f, card) {
    if (!card || card.targetMode === 'self' || card.targetMode === 'environment') return [];
    if (card.targetMode === 'allEnemies' || card.targetMode === 'allAllies') return [];
    if (card.targetMode === 'twoEnemies' || card.targetMode === 'threeEnemies') return [];
    const legal = legalTargets(st, f, card);
    if (!legal.length) return [];
    const ratio = u => (u.hp.max > 0 ? u.hp.cur / u.hp.max : 1);
    if (card.targetMode === 'ally' || card.targetMode === 'twoAllies') {
        // 友方指向（治疗/增益）：给血量比例最低的（2 名友方取最低的两个）
        const list = legal.slice().sort((a, b) => ratio(a) - ratio(b));
        const take = card.targetMode === 'twoAllies' ? 2 : 1;
        return list.slice(0, take).map(t => t.id);
    }
    if (f.side === 'ally') {
        const support = (st.support || {})[f.id];
        if (support) {
            const s = legal.find(x => x.id === support);
            if (s) return [s.id];
        }
        if (st.focusFire) {
            const focused = legal.find(x => x.id === st.focusFire);
            if (focused) return [focused.id];
        }
    }
    const tactic = st.tactic || 'focus';
    if (tactic === 'spread' && f.side === 'ally') {
        const r = rngFor(st, 'aitgt:' + f.id + ':' + st.round + ':' + st.beat).next();
        const pick = legal[Math.floor(r * legal.length)];
        return pick ? [pick.id] : [];
    }
    if (tactic === 'guard' || f.side !== 'ally') {
        const t = legal.slice().sort((a, b) => ratio(a) - ratio(b))[0];
        return t ? [t.id] : [];
    }
    const t = legal.slice().sort((a, b) => a.hp.cur - b.hp.cur)[0];
    return t ? [t.id] : [];
}
export function autoAct(st) {
    const f = currentFighter(st);
    if (!f) return { ok: false, reason: 'no-actor' };
    for (const slot of ['attack', 'action']) {
        if (slot === 'attack' && f.slots.attack) continue;
        if (slot === 'action' && f.slots.action) continue;
        const c = aiPick(st, f, slot);
        if (!c) continue;
        return playCard(st, f, c, aiTargetIds(st, f, c));
    }
    skipTurn(st);
    return { ok: true, skipped: true };
}

export function runAuto(st, maxActions = 100) {
    let n = 0;
    while (!st.over && n++ < maxActions) {
        autoAct(st);
    }
    return st;
}

/* ============================ 结束 ============================ */

export function finish(st, outcome) {
    if (!st || st.over) return st;
    st.over = true;
    st.phase = 'over';
    st.outcome = outcome || '战斗结束';
    /*
     * 注入排版（沿用用户 2026-12-11 定稿的行式；v2.1 清空后由 v7 独家承担）：
     *   战斗结果:
     *   胜 . 敌方全灭 · 用时 9 击 · 友方存活 4 / 4
     *   友方剩余状态
     *   林言HP 1026/1560MP 610/700SP 390/500
     *   敌方存活: 霜狼
     *
     * 行内**不加空格**（纯文本注入，空格会把一段拆成多句），
     * 只有检定式内部保留空格，因为那是给人读的算式。
     *
     * 「友方剩余状态」不能省：插件收战只把主角一个人的 HP/MP/SP 写回 MVU，
     * 队友与临时友方的终值必须由正文 AI 按这几行去更新变量。
     */
    const allies = (st.allies || []).filter(Boolean);
    const alive = allies.filter(f => f.alive).length;
    const total = allies.length || 1;
    const verdict = /撤离|脱离/.test(st.outcome) ? '逃' : (/我方全灭/.test(st.outcome) ? '败' : '胜');
    pushLine(st, '战斗结果:');
    pushLine(st, verdict + ' . ' + st.outcome + ' · 用时 ' + num(st.beat) + ' 击 · 友方存活 ' + alive + ' / ' + total);
    pushLine(st, '友方剩余状态');
    allies.forEach(f => {
        const hp = f.hp || {}, mp = f.mp || {}, sp = f.sp || {};
        let line = f.name + 'HP ' + num(hp.cur) + '/' + num(hp.max);
        if (num(mp.max) > 0) line += 'MP ' + num(mp.cur) + '/' + num(mp.max);
        if (num(sp.max) > 0) line += 'SP ' + num(sp.cur) + '/' + num(sp.max);
        if (!f.alive) line += '（倒）';
        pushLine(st, line);
    });
    const foes = (st.enemies || []).filter(f => f && f.alive).map(f => f.name);
    if (foes.length) pushLine(st, '敌方存活: ' + foes.join('、'));
    pushEvent(st, { kind: 'over', outcome: st.outcome });
    // 收战：清理所有战斗内元素领域、区域与临时元素状态（旧词条体系不动）
    cleanupElementEffects(st);
    return st;
}
export function checkEnd(st) {
    if (!st || st.over) return true;
    const enemies = (st.enemies || []).some(f => f && f.alive);
    const allies = (st.allies || []).some(f => f && f.alive);
    if (!enemies) finish(st, '敌方全灭');
    else if (!allies) finish(st, '我方全灭');
    return st.over;
}

export function report(st) {
    if (!st) return '';
    return (st.lines || []).join('\n');
}

/* ============================ 对外 ============================ */

export default {
    V7_VERSION, GRADES, FRONT_LIMIT, DEF_K, DOMAIN_LV, EQUIP_AURA_LV,
    ACTION_VALUES, actionAffix, chooseRealm, createFighter, createBattle, allFighters, sideOf, findFighter, currentFighter,
    beginRound, endTurn, skipTurn, currentOrderInfo, cardsOf, playCard, legalTargets, cardUsable, needsNeighbor, adjacentAllies,
    autoAct, runAuto, finish, checkEnd, report, refreshIntents,
    lexRefs, attrBonus, statMods,
    applyAura, removeAura, checkAuras,
    resolveCardEffect,
    resolveSpecToEffect, elementDomainSpecOf, compileElementPassives, refreshBattleElements, cleanupElementEffects,
};
