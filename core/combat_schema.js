/**
 * core/combat_schema.js — 引擎能力清单（唯一事实来源）
 * ============================================================================
 * 为什么要有这个文件：
 *   生成协议、词表映射、战斗结算必须读**同一份**清单。
 *   以前三处各写一份：协议里写了「护盾」、引擎里没有；词表映射了「命中检定」、
 *   结算时没人读 —— 玩家看到的是「描述和数值对不上」。
 *
 * 数据来源：
 *   Combat.EFFECT_IDS / Combat.MOD_KEYS 由 src/combat-keeper.js 导出，
 *   与 applyOnHit 的 switch、aggMods 的分支一一对应（selftest 有断言守着）。
 *   本文件只补「给模型看的说明」，不新增 id。
 */

import Combat from '../src/combat-keeper.js';

/** 每个特效 id 的展示文案与参数语法。只描述已有 id，不许在这里加新 id。 */
const EFFECT_META = {
    shield: { cn: '护盾', params: '吸收 {N} 点伤害，{R} 回合', target: '自身 / 友方', note: '先于生命值扣除' },
    regen: { cn: '持续回复', params: '每回合回复 {N} 点，{R} 回合', target: '自身 / 友方', note: '回合开始结算' },
    bleed: { cn: '流血', params: '每回合 {N} 点伤害，{R} 回合', target: '敌方', note: '回合开始扣血' },
    burn: { cn: '灼烧', params: '每回合 {N} 点伤害，{R} 回合', target: '敌方', note: '回合开始扣血' },
    poison: { cn: '中毒', params: '每回合 {N} 点伤害，{R} 回合', target: '敌方', note: '回合开始扣血' },
    frostbite: { cn: '霜蚀', params: '每回合 {N} 点伤害，{R} 回合', target: '敌方', note: '回合开始扣血' },
    stun: { cn: '眩晕', params: '{R} 击（1~2）', target: '敌方', note: '目标本击失去行动' },
    imprison: { cn: '禁锢', params: '{R} 击（1~2）', target: '敌方', note: '目标本击失去行动' },
    slow: { cn: '迟滞', params: '先攻 -{N}，{R} 回合', target: '敌方', note: '影响行动顺序' },
    hit_down: { cn: '减命中', params: '命中 -{N}，{R} 回合', target: '敌方', note: '降低对方攻击检定' },
    blind: { cn: '致盲', params: '命中 -{N}，{R} 回合', target: '敌方', note: '同减命中' },
    crit_amp: { cn: '暴击加成', params: '暴击系数 +{N}（0.05 起）', target: '自身', note: '提高评级倍率' },
    lifesteal: { cn: '吸血', params: '按伤害的 {N}（0~1 小数）回复', target: '自身', note: '造成伤害后回血' },
};

/** 词条键的展示文案与叠加规则。 */
const MOD_META = {
    'check.hit': { cn: '命中检定', syntax: '命中检定 {+/-}{N}', stack: '多来源取最高' },
    'check.eva': { cn: '闪避检定', syntax: '闪避检定 {+/-}{N}', stack: '多来源取最高' },
    'check.init': { cn: '先攻', syntax: '先攻 {+/-}{N}', stack: '多来源取最高' },
    'check.save': { cn: '豁免', syntax: '豁免 {+/-}{N}', stack: '多来源取最高' },
    'check.resist': { cn: '状态抵抗', syntax: '状态抵抗 {+/-}{N}', stack: '相加' },
    'check.flee': { cn: '逃跑检定', syntax: '逃跑检定 {+/-}{N}', stack: '相加' },
    'check.crit': { cn: '暴击系数', syntax: '暴击系数 {+N}', stack: '相加' },
    'flat.add': { cn: '额外固定伤害', syntax: '额外伤害 +{N}', stack: '相加' },
    'flat.reduce': { cn: '固定减伤', syntax: '减伤 +{N}', stack: '相加' },
    'pct.dmgOut': { cn: '伤害增幅', syntax: '伤害 +{N}%', stack: '相加' },
    'pct.dmgIn': { cn: '受伤减免', syntax: '受伤 -{N}%', stack: '相加' },
    'pct.cost': { cn: '消耗减免', syntax: '消耗 -{N}%', stack: '相加' },
};

/** 只保留引擎真有的 id（防止有人顺手在 META 里加一个引擎没有的）。 */
export function combatSchemaJson() {
    const ids = Array.isArray(Combat.EFFECT_IDS) ? Combat.EFFECT_IDS : [];
    const keys = Array.isArray(Combat.MOD_KEYS) ? Combat.MOD_KEYS : [];
    return {
        version: 1,
        mods: keys.map(k => Object.assign({ key: k }, MOD_META[k] || { cn: k, syntax: k + ' {N}', stack: '相加' })),
        effects: ids.map(id => Object.assign({ id }, EFFECT_META[id] || { cn: id, params: '{N}', target: '敌方', note: '' })),
    };
}

/**
 * 渲染给插件 AI 读的能力清单（填进 {{COMBAT_SCHEMA}}）。
 * 格式刻意做得像「表格」：模型抄起来不容易变形。
 */
export function renderCombatSchema() {
    const s = combatSchemaJson();
    const lines = [];
    lines.push('<能力清单 v' + s.version + '>');
    lines.push('插件只能结算下列内容。清单之外的写法一律无效（会被当成叙事，不参与计算）。');
    lines.push('');
    lines.push('【词条】写进「标签」或物品词条，按叠加规则生效：');
    s.mods.forEach(m => lines.push('  ' + m.key + ' | ' + m.cn + ' | 写法：' + m.syntax + ' | 叠加：' + m.stack));
    lines.push('');
    lines.push('【特效】只能从下表选 id，参数必须写成占位符：');
    s.effects.forEach(e => lines.push('  ' + e.id + ' | ' + e.cn + ' | 参数：' + e.params + ' | 作用：' + e.target + (e.note ? ' | ' + e.note : '')));
    lines.push('');
    lines.push('共 ' + s.mods.length + ' 个词条键、' + s.effects.length + ' 个特效 id。超出的请写成「情境：」，不要自造。');
    lines.push('</能力清单>');
    return lines.join('\n');
}

export default { combatSchemaJson, renderCombatSchema, EFFECT_META, MOD_META };
