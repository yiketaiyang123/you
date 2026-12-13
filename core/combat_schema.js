/**
 * core/combat_schema.js — 引擎能力清单（唯一事实来源）
 * ============================================================================
 * 为什么要有这个文件：
 *   生成协议、词表映射、战斗结算必须读**同一份**清单。
 *   以前三处各写一份：协议里写了「护盾」、引擎里没有；词表映射了「命中检定」、
 *   结算时没人读 —— 玩家看到的是「描述和数值对不上」。
 *
 * 数据来源（v2.18 起）：
 *   `src/lexicon_data.js` 的 **61 条词条**（docs/战斗词条表.md v1.10 定稿）。
 *   旧的 EFFECT_IDS(13) / MOD_KEYS(12) 是废案，已随引擎一起删除。
 *   本文件只做「给模型看的说明」，不新增 id、不改数值。
 */

import { LEXICON, HOOKS, valueAt, TIER_COEF, DMG_POINTS, CHECK_POINTS } from '../src/lexicon_data.js';

const CAT_LABEL = {
    counter: '对抗词条',
    check: '检定加值',
    other: '非五维词条',
};

const SLOT_LABEL = {
    weapon: '武器', armor: '防具', accessory: '饰品', skill: '技能',
};

/** 单位说明（模型要能一眼看出「点」还是「%」）。 */
const UNIT_LABEL = {
    dmg: '点伤害', pt: '点', pct: '百分比', pct_hp: '% 最大生命', flag: '开关',
};

/** 一条词条写成一行，模型抄起来不容易变形。 */
function lineOf(e) {
    const vals = [];
    for (let lv = e.lvMin; lv <= e.lvMax; lv++) {
        const v = valueAt(e, lv);
        if (v !== null) vals.push(lv + '级 ' + v);
    }
    const slots = (e.slots || []).map(s => SLOT_LABEL[s] || s).join('·') || '—';
    const sign = e.sign === 'neg' ? '负面' : '正面';
    const kind = e.type === 'attr' ? '属性(常驻)' : e.type === 'stack' ? '攻击附加' : '状态(限时)';
    return '  ' + e.name + ' | ' + CAT_LABEL[e.cat] + ' | ' + sign + ' | ' + kind
        + ' | 部位：' + slots + ' | 可出：' + e.lvMin + '–' + e.lvMax + '级'
        + ' | 数值：' + (vals.length ? vals.join(' / ') : '—')
        + (e.unit ? '（' + (UNIT_LABEL[e.unit] || e.unit) + '）' : '');
}

/** 结构化清单（给代码用）。 */
export function combatSchemaJson() {
    const byCat = { counter: [], check: [], other: [] };
    LEXICON.forEach(e => { (byCat[e.cat] || byCat.other).push(e); });
    return {
        version: 2,
        total: LEXICON.length,
        hooks: HOOKS,
        counts: {
            counter: byCat.counter.length,
            check: byCat.check.length,
            other: byCat.other.length,
        },
        entries: LEXICON.map(e => ({
            id: e.id, name: e.name, cat: e.cat, type: e.type, sign: e.sign,
            slots: e.slots || [], lvMin: e.lvMin, lvMax: e.lvMax, unit: e.unit, hook: e.hook,
            values: e.values,
        })),
        curves: { tierCoef: TIER_COEF, dmgPoints: DMG_POINTS, checkPoints: CHECK_POINTS },
    };
}

/**
 * 渲染给插件 AI 读的能力清单（填进 {{COMBAT_SCHEMA}}）。
 * 只列词条名与数值区间；具体机制（对抗/打断/护盾）在《战斗协议》里讲。
 */
export function renderCombatSchema() {
    const byCat = { counter: [], check: [], other: [] };
    LEXICON.forEach(e => { (byCat[e.cat] || byCat.other).push(e); });

    const lines = [];
    lines.push('<能力清单 v2 · 61 条>');
    lines.push('插件只能结算下列词条。清单之外的写法一律无效（会被当成叙事，不参与计算）。');
    lines.push('写法：【词条名】【等级】+ 部位；同一物品内不得出现同名词条。');
    lines.push('');

    lines.push('【对抗词条 30】敌方出手时触发，须做属性对抗：');
    byCat.counter.forEach(e => lines.push(lineOf(e)));
    lines.push('');
    lines.push('【检定加值 10】d20 加值，属性类写［常驻］，负面写状态：');
    byCat.check.forEach(e => lines.push(lineOf(e)));
    lines.push('');
    lines.push('【非五维词条 21】伤害、战斗检定、生存、触发：');
    byCat.other.forEach(e => lines.push(lineOf(e)));
    lines.push('');

    lines.push('【两套点数曲线】');
    lines.push('  伤害点数 1–6 级：' + DMG_POINTS.join(' / '));
    lines.push('  检定点数 1–6 级：' + CHECK_POINTS.join(' / '));
    lines.push('  层级系数 一–七：' + TIER_COEF.join(' / '));
    lines.push('');
    lines.push('共 ' + LEXICON.length + ' 条（对抗 ' + byCat.counter.length
        + ' · 检定 ' + byCat.check.length + ' · 非五维 ' + byCat.other.length
        + '）。超出的请写成「情境：」，不要自造。');
    lines.push('</能力清单>');
    return lines.join('\n');
}

export default { combatSchemaJson, renderCombatSchema };
