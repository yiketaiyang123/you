/**
 * tools/gen_skill_element_tables.mjs
 * 技能设计用《技能元素组合表》生成器（文档产物在 docs/技能元素组合表/）。
 *
 * 数据来源（不重复造口径）：
 *   - 组合名称 / 流派 / 文案：src/element_combinations.js（= 元素组合命名与效果库_*.md 编译产物）
 *   - 领域 / 法则 / 权柄：DOMAINS / PROMOTIONS
 *   - 数值：直接调用 src/element_effects.js 的 numbersFor() / mechanicsFor()
 *   - 视觉语言：docs/技能释放特效方案_v1.md（元素材质、九大类落点、位格层、量级层、拓扑层）
 *
 * 用法：node tools/gen_skill_element_tables.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    COMBINATIONS, DOMAINS, PROMOTIONS, POINTS, ELEMENT_ORDER, ELEMENT_STYLE,
    DIRECT_DAMAGE_COEFFICIENT, TARGET_COEFFICIENT, PAIR_VARIANTS,
} from '../src/element_data.js';
import {
    numbersFor, mechanicsFor, styleForElements, styleContestModifier,
} from '../src/element_effects.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'docs', '技能元素组合表');
fs.mkdirSync(OUT, { recursive: true });

/* ============================================================
 * 1. 基础元数据
 * ============================================================ */
const ELEMENTS = {
    火: { dmg: '灼热', color: '#ff8951', attr: '力量', style: '近战爆发' },
    风: { dmg: '锐风', color: '#69ffd8', attr: '敏捷', style: '机动连击' },
    土: { dmg: '磐岩', color: '#ffcb77', attr: '体质', style: '重装反制' },
    水: { dmg: '冰冷', color: '#88e4ff', attr: '智力', style: '远程控制' },
    冥: { dmg: '幽冥', color: '#ca91ff', attr: '精神', style: '诅咒续航' },
};
const TIER_META = {
    2: { quality: '优良', slots: 2, maxLv: 'Ⅱ', L: 4, prefixes: '1.2', doc: '01_二元素组合词条表.md' },
    3: { quality: '稀有', slots: 3, maxLv: 'Ⅲ', L: 9, prefixes: '1.2、1.2.3', doc: '02_三元素组合词条表.md' },
    4: { quality: '史诗', slots: 4, maxLv: 'Ⅳ', L: 16, prefixes: '1.2、1.2.3、1.2.3.4', doc: '03_四元素组合词条表.md' },
    5: { quality: '传说', slots: 5, maxLv: 'Ⅴ', L: 25, prefixes: '1.2 ~ 1.2.3.4.5', doc: '05_五元素组合词条表.md' },
    6: { quality: '神话', slots: 6, maxLv: 'Ⅵ', L: 36, prefixes: '1.2 ~ 1.2.3.4.5.6', doc: '06_六元素组合词条表.md' },
};
const CIRC = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧'];

const MECH_CN = {
    burn: '灼烧', execute: '斩杀', followup: '追击', evasion: '残影', hitBuff: '蓄锐',
    suppress: '压制', slow: '迟缓', freeze: '冻结', stagger: '失衡', confuse: '幻惑',
    chill: '寒意', curse: '灵魂印记', armorPen: '破甲', healReduce: '治疗衰减',
    resistDown: '抵抗削弱', hitDown: '命中下降', shield: '元素护盾', heal: '元素治疗',
    cleanse: '净化', resource: '元素回能', charge: '蓄势', mark: '元素标记', drain: '元素汲取',
    bounce: '弹射', zone: '区域', thorns: '反震', counter: '反击',
    onHitBurn: '命中灼烧', onHitFollowup: '命中追击', onHitChill: '命中寒意', onHitCurse: '命中魂印',
    onHitArmorPen: '命中破甲', onHitHealReduce: '命中治疗衰减', onHitSlow: '命中迟缓',
    onAttackedShield: '受击护盾', onAttackedBurn: '受击灼烧', onAttackedChill: '受击寒意',
    onAttackedCurse: '受击魂印', onAttackedStagger: '受击失衡',
    staticHit: '常驻命中', staticEva: '常驻闪避', staticInit: '常驻先攻', staticResist: '常驻抵抗',
    staticThorns: '常驻反震',
};
const mechCn = (m) => MECH_CN[m] || m;

/* ============================================================
 * 2. 视觉素材（与 docs/技能释放特效方案_v1.md 同一套语言）
 * ============================================================ */
const PAIR_VIS = {
    火火: {
        cast: '两枚火球一前一后贴合成赤金刀轨，白芯并成一线',
        hit: '双重爆燃——先炸开一圈熔红刀痕，再叠一层外扩尖刺与上飘余烬',
        residue: '交叉刀痕由赤转暗，余烬缓缓熄灭',
    },
    风风: {
        cast: '两枚月牙弧刃错半拍出手，青白残影一前一后',
        hit: '两道横向斜切先后划过，第二刀低半寸，切口扬起细碎光屑',
        residue: '错位残影原地多留一拍才散',
    },
    土土: {
        cast: '两块岩块并排震起，慢起快落',
        hit: '第一块裂地，第二块砸进裂心，碎石贴地弹跳并带起轻震',
        residue: '裂纹透出琥珀色地脉光，石屑滚停',
    },
    水水: {
        cast: '两枚冰棱首尾相衔，蛇行游出',
        hit: '第一枚钉出霜环，第二枚穿环而过，在脚下长出并排冰锥',
        residue: '冰蓝霜纹沿地面爬开，寒雾低伏不散',
    },
    冥冥: {
        cast: '两枚蚀月一明一暗，断续闪烁',
        hit: '先印下一只紫黑眼瞳，再绕其合拢成暗星印记',
        residue: '回响环向内收拢，残留三圈暗纹',
    },
    火风: {
        cast: '火球与月牙弧刃缠成赤青螺旋脱手',
        hit: '先灼后切——爆燃尖刺里穿过一道错位斜线，余烬被风压贴地扫开',
        residue: '火星沿风轨排成斜线渐隐',
    },
    火土: {
        cast: '火球贴地滚出，前方岩块被点燃成熔岩块',
        hit: '岩块重砸裂地，熔岩自裂缝喷出，碎石裹火飞溅并轻震',
        residue: '裂口边缘发红，熔渣滴落冒白烟',
    },
    火水: {
        cast: '火球与冰棱相向擦过，起手处炸开一团白雾',
        hit: '爆燃尖刺外扩的瞬间被冰锥钉住，白雾炸成环状推开',
        residue: '红蓝蒸流沿地缝游走，凝成水珠落下',
    },
    火冥: {
        cast: '火球外裹一层蚀月暗环，像烧到发黑的炭',
        hit: '爆燃后火焰骤暗，灰烬粒子向上倒卷，露出幽绿魂纹',
        residue: '黑焰贴着轮廓烧一拍，化为灰屑散开',
    },
    风土: {
        cast: '弧刃贴地掠出，卷起一串碎石随行',
        hit: '弧刃横切后岩块落地炸出碎石环，地面只裂一道浅缝',
        residue: '砂尘被风带成弧线慢慢沉下',
    },
    风水: {
        cast: '弧刃裹上薄冰，化作冰蓝月牙',
        hit: '冰刃命中后折线弹向相邻目标，霜环从一个目标蔓延到另一个',
        residue: '弹射路径上留下两枚渐暗的霜印',
    },
    风冥: {
        cast: '月牙弧刃半途隐入蚀月暗影，只余青紫描边',
        hit: '穿透后暗影从背后合拢，错位斜切与回响环叠在一点',
        residue: '幻影比本体晚半拍消散',
    },
    土水: {
        cast: '岩块与冰棱上下交叠，像一块冻着冰芯的石头',
        hit: '岩块先落地镇住目标，冰棱随后钉入裂缝，冰锥自下而上包住碎石',
        residue: '蓝褐结晶在地面结成一截矮坎',
    },
    土冥: {
        cast: '岩块拖着蚀月暗环沉甸甸飞出',
        hit: '落地瞬间暗环从地裂里翻出，碎石被内收的紫光缠住',
        residue: '缺口圆环在裂口上方缓缓转动，像墓碑的轮廓',
    },
    水冥: {
        cast: '冰棱与蚀月首尾相衔，游成一道深蓝带紫的潮线',
        hit: '冰棱钉入后蚀月绕体回旋，霜环与回响环一外一内同时收紧',
        residue: '深色潮纹在脚下打转，幽紫光点缓缓上浮',
    },
};
const EXTRA_VIS = {
    火: '额外一颗火星卫星绕行，落点再添一圈上浮的余烬',
    风: '额外一枚弧刃卫星拖出细长弧线，落点多一道错位斜切',
    土: '额外一颗岩屑卫星沉甸甸绕行，落点添几块贴地碎石',
    水: '额外一枚冰棱卫星蛇行环绕，落点多一圈霜环',
    冥: '额外一颗蚀月卫星缓缓自转，落点浮现内收的回响环',
};
const TIER_VIS = {
    3: '【三阶·触发】命中后元素粒子二次点亮，落点悬停一枚小型组合纹，一拍后碎散。',
    4: '【四阶·外扩】落点阵纹沿地面推到相邻目标，主弹体在目标间折射一次。',
    5: '【五阶·场景】画面边缘短时压暗，沿途留下元素残迹，余韵延长半拍。',
    6: '【六阶·终结】全场静帧一瞬，元素卫星依次归位，冲击环扫过全场后画面回稳。',
};
const RANK_VIS = {
    火: {
        领域: '地面浮起暗红曜纹，火星粒粒向上倒卷；全场罩上一层熔金薄雾，敌方伤口里的余烬被风牵向邻近目标；领域退场时曜纹逐块熄灭。',
        法则: '曜纹外再套两圈逆向旋转的火环，一条贯穿细光从施法者直刺目标；命中顿帧，所有燃烧目标身上的余烬同时向上升腾。',
        权柄: '三层火环叠成日冕，全屏压暗后炽白一闪；爆燃沿战场横扫，顿帧加长并带轻震，最后只剩满地上浮的余烬。',
    },
    风: {
        领域: '地面铺开青白风纹，风丝贴地绕圈游走；友方脚下多出半透明风环，每次闪避或命中便有一缕风丝被牵走。',
        法则: '风纹之外两圈逆旋气环，一条细长风轨连接施法者与目标；命中顿帧，风丝在目标身后拉出长尾。',
        权柄: '三圈风环化作雷纹，全屏压暗一瞬后青白电光横贯；全场残影同时被拽向施法者所指的敌人，轻震后风尘落定。',
    },
    土: {
        领域: '地面浮起赭黄地脉纹，四周碎石缓缓离地；友方周身附着一层琥珀岩甲，受击时碎屑沿裂纹剥落。',
        法则: '地脉纹外两圈厚重岩环相向转动，一条地裂细线连向目标；命中顿帧，悬空碎石停滞一瞬后重新落定。',
        权柄: '三圈岩环合成一口压在地面的巨印，全屏压暗后金褐震波横扫；顿帧加长，屏幕震动，悬空碎石随震波齐齐落地。',
    },
    水: {
        领域: '地面凝出冰蓝霜纹并向四周蔓延，空气里浮起细碎冰晶；敌方每次行动，脚边就多一圈霜环。',
        法则: '霜纹外两圈逆向冰环缓缓咬合，一道贯穿细光自上而下降在目标身上；命中顿帧，寒意层以冰棱节数浮现。',
        权柄: '三圈冰环冻成一只巨大霜瞳，全屏压暗后冰裂声四起；冻结沿相邻目标一路蔓延，顿帧加长并带轻震，冰屑簌簌落下。',
    },
    冥: {
        领域: '地面渗出紫黑魂纹，几缕幽绿魂火缓缓上浮；敌方身上的负面状态被一圈圈回响环描边。',
        法则: '魂纹外两圈回响环反向对转，一条幽紫规则线从施法者连到目标；命中顿帧，幽紫魂屑向上飘散。',
        权柄: '三圈回响环叠成一只半闭的日蚀之眼，全屏压暗后紫白反闪；顿帧加长并轻震，魂火在全员脚下同时亮起又熄灭。',
    },
};

/* ============================================================
 * 3. 数值 / 效果渲染
 * ============================================================ */
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

function renderMechanic(m, n, L) {
    const direct = n.directDamage;
    const ex = Math.max(1, Math.round(direct * 0.6));
    const fu = Math.max(1, Math.round(direct * 0.35));
    const bn = Math.max(1, Math.round(direct * 0.5));
    const cd = Math.max(1, Math.round(n.dotPerTurn * 0.8));
    const cp = Math.max(1, Math.floor(n.slowValue / 2));
    const hr = clamp(10 + L, 10, 50);
    const rd = Math.max(1, Math.floor(L / 4));
    switch (m) {
        case 'burn': return `灼烧：每回合 ${n.dotPerTurn} 点灼热伤害，持续 ${n.dotTurns} 回合`;
        case 'execute': return `斩杀：目标生命低于 30% 时追加 ${ex} 点伤害`;
        case 'followup': return `追击：追加 ${fu} 点锐风伤害`;
        case 'evasion': return `残影：闪避 +${n.evaBonus}，持续 ${n.dotTurns} 回合`;
        case 'hitBuff': return `蓄锐：命中 +${n.hitBonus}，持续 ${n.dotTurns} 回合`;
        case 'suppress': return `压制（精神对抗）：目标命中、抵抗 -${n.slowValue}，持续 ${n.controlTurns} 回合`;
        case 'slow': return `迟缓（敏捷对抗）：目标先攻、闪避 -${n.slowValue}，持续 ${n.controlTurns} 回合`;
        case 'freeze': return `冻结（体质对抗）：跳过 1 次行动，持续 ${n.controlTurns} 回合`;
        case 'stagger': return `失衡（体质对抗）：目标命中、闪避 -${n.slowValue}，持续 ${n.controlTurns} 回合`;
        case 'confuse': return `幻惑（精神对抗）：目标命中 -${n.slowValue}，持续 ${n.controlTurns} 回合`;
        case 'chill': return `寒意：先攻、闪避 -${cp}，持续 ${n.dotTurns} 回合；叠至 2 层触发迟缓`;
        case 'curse': return `灵魂印记：每回合 ${cd} 点幽冥伤害，持续 ${n.dotTurns} 回合`;
        case 'armorPen': return `破甲：目标防御 -${n.armorPenPct}%，持续 2 回合`;
        case 'healReduce': return `治疗衰减：目标受疗 -${hr}%，持续 2 回合`;
        case 'resistDown': return `抵抗削弱：目标抵抗 -${rd}，持续 2 回合`;
        case 'hitDown': return `命中下降：目标命中 -${n.hitBonus}，持续 2 回合`;
        case 'shield': return `元素护盾：吸收 ${n.shield} 点伤害，持续 ${n.shieldTurns} 回合`;
        case 'heal': return `元素治疗：回复 ${n.heal} 点生命（单次不超过最大生命 40%），另每回合回复 ${n.healOverTime} 点、持续 2 回合`;
        case 'cleanse': return `净化：移除 2 个负面状态`;
        case 'resource': return `元素回能：回复 ${n.resource} 点 MP/SP`;
        case 'drain': return `元素汲取：回复 ${n.resource} 点 MP/SP`;
        case 'charge': return `蓄势：下一次攻击追加 ${n.charge} 点伤害预算`;
        case 'mark': return `元素标记：标记目标 ${n.markTurns} 回合`;
        case 'bounce': return `弹射：向相邻目标弹射至多 2 次，每次 ${bn} 点并逐次递减`;
        case 'zone': return `区域：落点留下 ${n.markTurns} 回合区域，区域内按核心功能持续生效`;
        case 'thorns': return `反震：受击时反弹 ${n.thornsPct}% 伤害，持续 ${n.dotTurns} 回合`;
        case 'counter': return `反击：受击后反击 ${n.triggerDamage} 点伤害，持续 ${n.dotTurns} 回合`;
        default: return `${mechCn(m)}（见核心功能变体矩阵）`;
    }
}

function comboNumbers(key) {
    const c = COMBINATIONS[key];
    const tier = c.tier;
    const L = tiermetaL(tier);
    return numbersFor({
        tier, levelSum: L, style: c.style, targetCount: 1,
        coreFunction: '伤害', carrier: 'attack',
    });
}
function tiermetaL(tier) { return tier * tier; }

function comboElements(key, lv) {
    return [...key].map(k => ({ key: k, level: lv }));
}
function pairKeyOfElements(els) {
    const count = {};
    els.forEach(e => { count[e.key] = (count[e.key] || 0) + 1; });
    const distinct = Object.keys(count).sort((a, b) => (count[b] - count[a]) || (ELEMENT_ORDER.indexOf(a) - ELEMENT_ORDER.indexOf(b)));
    const top = distinct.slice(0, 2);
    if (top.length === 1) top.push(top[0]);
    return top.sort((a, b) => ELEMENT_ORDER.indexOf(a) - ELEMENT_ORDER.indexOf(b)).join('');
}
function extraElementsOf(els) {
    const pair = new Set(pairKeyOfElements(els));
    const out = [];
    els.forEach(e => { if (!pair.has(e.key) && !out.includes(e.key)) out.push(e.key); });
    return out;
}

function comboEffect(key) {
    const c = COMBINATIONS[key];
    const tier = c.tier;
    const L = tiermetaL(tier);
    const els = comboElements(key, tier);
    const n = numbersFor({ tier, levelSum: L, style: c.style, targetCount: 1, coreFunction: '伤害', carrier: 'attack' });
    const mechs = mechanicsFor({ elements: els, coreFunction: '伤害', carrier: 'attack' });
    const body = mechs.map((m, i) => `${CIRC[i]} ${renderMechanic(m, n, L)}`).join('；');
    return { n, mechs, text: `追加 ${n.directDamage} 点（单体基准）；${body}` };
}

function comboVisual(key) {
    const c = COMBINATIONS[key];
    const tier = c.tier;
    const els = comboElements(key, tier);
    const pair = pairKeyOfElements(els);
    const extras = extraElementsOf(els);
    const pv = PAIR_VIS[pair];
    if (!pv) throw new Error(`缺少母题视觉：${pair}`);
    let s = `施放：${pv.cast}；命中：${pv.hit}`;
    if (extras.length) s += `；附：${extras.map(e => EXTRA_VIS[e]).join('；')}`;
    s += `；余韵：${pv.residue}。`;
    if (TIER_VIS[tier]) s += TIER_VIS[tier];
    return s;
}

function esc(s) { return String(s).replace(/\|/g, '｜').replace(/\r?\n/g, ' '); }
function row(cells) { return `| ${cells.map(esc).join(' | ')} |`; }

/* ============================================================
 * 4. 数值速查表构件
 * ============================================================ */
const STYLE_CLASSES = [
    { label: '近战爆发 ×1.10', style: '近战爆发' },
    { label: '机动 / 远程 / 法术 ×0.95', style: '机动连击' },
    { label: '重装 / 防守 / 反制 ×0.90', style: '重装反制' },
    { label: '诅咒 ×0.75', style: '诅咒续航' },
];

function pointsTableMd() {
    const lines = ['| 等级总和 | 点数 | 等级总和 | 点数 | 等级总和 | 点数 |', '|---:|---:|---:|---:|---:|---:|'];
    for (let i = 0; i < 12; i++) {
        const a = i + 1, b = i + 13, c = i + 25;
        lines.push(`| ${a} | ${POINTS[a]} | ${b} | ${POINTS[b]} | ${c} | ${POINTS[c]} |`);
    }
    return lines.join('\n');
}

function fullNumbersTableMd() {
    const rowsA = ['| L | 点数 | 灼烧/回合 | 印记/回合 | 触发伤害 | 持续回合 | 控制回合 | 标记回合 | 破甲% | 治疗衰减% | 反震% |', '|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|'];
    const rowsB = ['| L | 点数 | 护盾(单体) | 护盾回合 | 治疗(单体) | 持续治疗/回合 | 资源回复 | 蓄势 |', '|---:|---:|---:|---:|---:|---:|---:|---:|'];
    const rowsC = ['| L | 点数 | 命中+ | 闪避+ | 先攻+ | 抵抗+ | 减速值 | 对抗修正 爆发/机动/重装 | 规则预算 ×1.10 | 专属预算 ×1.10 |', '|---:|---:|---:|---:|---:|---:|---:|---|---:|---:|'];
    for (let L = 2; L <= 36; L++) {
        const n = numbersFor({ tier: 2, levelSum: L, style: '近战爆发', targetCount: 1, coreFunction: '伤害', carrier: 'attack' });
        const n2 = numbersFor({ tier: 2, levelSum: L, style: '机动连击', targetCount: 1, coreFunction: '伤害', carrier: 'attack' });
        const n3 = numbersFor({ tier: 2, levelSum: L, style: '重装反制', targetCount: 1, coreFunction: '伤害', carrier: 'attack' });
        const cd = Math.max(1, Math.round(n.dotPerTurn * 0.8));
        const hr = clamp(10 + L, 10, 50);
        rowsA.push(`| ${L} | ${n.budget} | ${n.dotPerTurn} | ${cd} | ${n.triggerDamage} | ${n.dotTurns} | ${n.controlTurns} | ${n.markTurns} | ${n.armorPenPct} | ${hr} | ${n.thornsPct} |`);
        rowsB.push(`| ${L} | ${n.budget} | ${n.shield} | ${n.shieldTurns} | ${n.heal} | ${n.healOverTime} | ${n.resource} | ${n.charge} |`);
        rowsC.push(`| ${L} | ${n.budget} | ${n.hitBonus} | ${n.evaBonus} | ${n.initBonus} | ${n.resistBonus} | ${n.slowValue} | +${styleContestModifier('近战爆发')} / +${styleContestModifier('机动连击')} / +${styleContestModifier('重装反制')} | ${n.rulePower} | ${n.optionPower} |`);
    }
    return { A: rowsA.join('\n'), B: rowsB.join('\n'), C: rowsC.join('\n') };
}

function directMatrixMd(tier) {
    const P = POINTS[tiermetaL(tier)];
    const coef = DIRECT_DAMAGE_COEFFICIENT[tier];
    const lines = ['| 流派系数 | 单体 ×1.00 | 2 名 ×0.72 | 3 名 ×0.58 | 全体 ×0.45 |', '|---|---:|---:|---:|---:|'];
    for (const sc of STYLE_CLASSES) {
        const coefS = Number(sc.style && styleCoefficientOf(sc.style));
        const v = (t) => Math.round(P * coef * t * coefS);
        lines.push(`| ${sc.label} | ${v(TARGET_COEFFICIENT[1])} | ${v(TARGET_COEFFICIENT[2])} | ${v(TARGET_COEFFICIENT[3])} | ${v(TARGET_COEFFICIENT[4])} |`);
    }
    return lines.join('\n');
}
function styleCoefficientOf(style) {
    const s = String(style);
    if (/诅咒/.test(s)) return 0.75;
    if (/重装|防守|反制/.test(s)) return 0.90;
    if (/近战/.test(s)) return /爆发|重击|破防/.test(s) ? 1.10 : 0.95;
    return 0.95;
}

function tierStateMd(tier) {
    const L = tiermetaL(tier);
    const lines = ['| 流派 | 追加伤害(单体) | 灼烧/回合 | 印记/回合 | 护盾(自身) | 治疗(自身) | 减速值 | 对抗修正 |', '|---|---:|---:|---:|---:|---:|---:|---:|'];
    for (const sc of STYLE_CLASSES) {
        const n = numbersFor({ tier, levelSum: L, style: sc.style, targetCount: 1, coreFunction: '伤害', carrier: 'attack' });
        const cd = Math.max(1, Math.round(n.dotPerTurn * 0.8));
        lines.push(`| ${sc.label} | ${n.directDamage} | ${n.dotPerTurn} | ${cd} | ${n.shield} | ${n.heal} | ${n.slowValue} | +${styleContestModifier(sc.style)} |`);
    }
    return lines.join('\n');
}

/* ============================================================
 * 5. 分组
 * ============================================================ */
function countsOf(key) {
    const m = {};
    for (const ch of key) m[ch] = (m[ch] || 0) + 1;
    return m;
}
function groupName(key) {
    const tier = key.length;
    const cnt = Object.values(countsOf(key)).sort((a, b) => b - a);
    const distinct = cnt.length;
    if (tier === 2) return distinct === 1 ? '同元素双连' : '混合双连';
    if (tier === 3) return distinct === 1 ? '同元素三连' : distinct === 2 ? '两种元素' : '三种不同';
    if (tier === 4) {
        if (distinct === 1) return '纯系领域';
        if (distinct === 2) return cnt[0] === 3 ? '三同一异' : '两对相同';
        if (distinct === 3) return '两同一异';
        return '四种不同';
    }
    return '';
}
function dominantOf(key) {
    const m = countsOf(key);
    const ks = Object.keys(m).sort((a, b) => (m[b] - m[a]) || (ELEMENT_ORDER.indexOf(a) - ELEMENT_ORDER.indexOf(b)));
    return ks[0];
}

/* ============================================================
 * 6. 各档文档生成
 * ============================================================ */
function tierDocHeader(tier) {
    const meta = TIER_META[tier];
    return [
        '# ' + meta.doc.replace(/^\d+_/, '').replace(/\.md$/, ''),
        '',
        `> 品质 **${meta.quality}** ｜ ${meta.slots} 个元素槽位 ｜ 单元素等级上限 ${meta.maxLv} ｜ 满级基准等级总和 **L = ${meta.L}** ｜ 对应前缀：${meta.prefixes}`,
        '> 口径：**攻击技能 · 核心功能=伤害 · 单体目标** 的满级基准。数值由 `src/element_effects.js` 的 `numbersFor()` 直接算出；别的等级 / 目标数 / 核心功能按 `00_总览与设计指南.md` 的公式换算。',
        '> 视觉描述沿用 `docs/技能释放特效方案_v1.md` 的元素材质（火球 / 月牙弧刃 / 岩块 / 冰棱 / 蚀月）。',
        '',
        `## 本档满级速查（L = ${meta.L}）`,
        '',
        '**追加伤害矩阵（追加 = round(点数 × 档位系数 × 目标系数 × 流派系数)）**',
        '',
        directMatrixMd(tier),
        '',
        '**状态与资源基准**',
        '',
        tierStateMd(tier),
        '',
        '其它随 L 变化的量：持续回合 ' + (() => { const n = numbersFor({ tier, levelSum: meta.L, style: '近战爆发', targetCount: 1, coreFunction: '伤害', carrier: 'attack' }); return `灼烧/印记 ${n.dotTurns} 回合、控制 ${n.controlTurns} 回合、护盾 ${n.shieldTurns} 回合、标记 ${n.markTurns} 回合、破甲 ${n.armorPenPct}%、治疗衰减 ${clamp(10 + meta.L, 10, 50)}%、反震 ${n.thornsPct}%`; })() + '。',
        '',
        '---',
        '',
    ].join('\n');
}

function writeTierDoc(tier) {
    const meta = TIER_META[tier];
    const keys = Object.keys(COMBINATIONS).filter(k => COMBINATIONS[k].tier === tier);
    const parts = [tierDocHeader(tier)];

    if (tier <= 4) {
        const groups = new Map();
        for (const k of keys) {
            const g = groupName(k);
            if (!groups.has(g)) groups.set(g, []);
            groups.get(g).push(k);
        }
        let idx = 0;
        for (const [gname, list] of groups) {
            parts.push(`## ${gname}（${list.length} 条）`, '');
            if (gname === '纯系领域') {
                parts.push('> 这 5 条是纯元素四连的领域位格，规则改写与三选一候选见 `04_领域法则权柄表.md`，此处只列入索引。', '');
                parts.push('| 组合 | 位格名 | 流派 | 说明 |', '|---|---|---|---|');
                for (const k of list) {
                    const el = k[0];
                    parts.push(row([[...k].join(' '), DOMAINS[el].name, COMBINATIONS[k].style, `四枚Ⅳ${el} → 自动判为领域；基础规则改写「${DOMAINS[el].rule}」；详见 04 文档。`]));
                }
                parts.push('');
                continue;
            }
            parts.push('| # | 元素组合 | 词条名 | 流派 | 词条效果（满级基准） | 视觉特效（施放 → 命中 → 余韵 / 档位演出） |', '|---:|---|---|---|---|---|');
            for (const k of list) {
                idx++;
                const c = COMBINATIONS[k];
                const ef = comboEffect(k);
                parts.push(row([String(idx), [...k].join(' '), c.name, c.style, ef.text, comboVisual(k)]));
            }
            parts.push('');
        }
    } else {
        // 5 / 6 元素：按主导元素分组，纯系晋升条目放在各组最前
        const byDom = new Map(ELEMENT_ORDER.map(e => [e, []]));
        for (const k of keys) {
            const pure = new Set(k).size === 1;
            const dom = pure ? k[0] : dominantOf(k);
            byDom.get(dom).push(k);
        }
        let idx = 0;
        for (const el of ELEMENT_ORDER) {
            const list = byDom.get(el);
            const pureKey = el.repeat(tier);
            const pure = list.includes(pureKey);
            const rest = list.filter(k => k !== pureKey);
            parts.push(`## ${el}为主（${list.length} 条）`, '');
            parts.push(`主导元素 = 组成里数量最多的元素（并列时按 火→风→土→水→冥 取前）。`, '');
            parts.push('| # | 元素组合 | 词条名 | 流派 | 词条效果（满级基准） | 视觉特效（施放 → 命中 → 余韵 / 档位演出） |', '|---:|---|---|---|---|---|');
            if (pure) {
                idx++;
                parts.push(pureRow(el, tier, idx));
            }
            for (const k of rest) {
                idx++;
                const c = COMBINATIONS[k];
                const ef = comboEffect(k);
                parts.push(row([String(idx), [...k].join(' '), c.name, c.style, ef.text, comboVisual(k)]));
            }
            parts.push('');
        }
    }
    fs.writeFileSync(path.join(OUT, meta.doc), parts.join('\n'), 'utf8');
    return keys.length;
}

function pureRow(el, tier, idx) {
    const key = el.repeat(tier);
    const c = COMBINATIONS[key];
    const n = numbersFor({ tier, levelSum: tier * tier, style: ELEMENT_STYLE[el], targetCount: 1, coreFunction: '伤害', carrier: 'attack', rank: tier === 4 ? '领域' : tier === 5 ? '法则' : '权柄' });
    const rank = tier === 4 ? '领域' : tier === 5 ? '法则' : '权柄';
    const p = PROMOTIONS[el];
    const head = tier === 4 ? DOMAINS[el].name : tier === 5 ? p.law.name : p.authority.name;
    const trimDot = (t) => String(t || '').replace(/[。；;]\s*$/, '');
    const effect = tier === 4
        ? `领域三条群体效果（1.2 全体基础状态 / 1.2.3 全场战斗倾向 / 1.2.3.4 规则改写）：${trimDot(DOMAINS[el].rule)}；专属三选一：${DOMAINS[el].options.map(o => o.name).join(' / ')}`
        : tier === 5
            ? `领域三条保持不变；新增 1.2.3.4.5 全体效果：${trimDot(p.law.effect)}；法则三选一：${p.law.options.map(o => o.name).join(' / ')}`
            : `法则四条保持不变；新增 1.2.3.4.5.6 全体效果：${trimDot(p.authority.effect)}；权柄三选一：${p.authority.options.map(o => o.name).join(' / ')}`;
    const num = `群体系数 ×0.35 预算 ${Math.round(n.budget * 0.35)}；规则改写预算 ${n.rulePower}；专属三选一预算 ${n.optionPower}；直接伤害上限 ${n.directDamage}（单体）；对抗修正上限 +${rank === '权柄' ? 4 : 2}`;
    const vis = RANK_VIS[el][rank];
    return row([String(idx), [...key].join(' '), `${head}（${rank}·晋升专属）`, c.style, `${effect}。${num}。详见 04 文档。`, vis]);
}

/* ============================================================
 * 7. 00 总览
 * ============================================================ */
function variantMatrixMd() {
    const fns = ['伤害', '控制', '治疗', '增益', '减益', '功能'];
    const lines = ['| 母题 | ' + fns.join(' | ') + ' |', '|---|' + fns.map(() => '---').join('|') + '|'];
    for (const pair of Object.keys(PAIR_VIS)) {
        lines.push(`| ${pair} | ` + fns.map(f => (PAIR_VARIANTS[pair][f] || []).map(mechCn).join('、')).join(' | ') + ' |');
    }
    return lines.join('\n');
}
function passiveMatrixMd() {
    const lines = ['| 母题 | 被动技能 | 武器 | 防具 | 饰品 |', '|---|---|---|---|---|'];
    for (const pair of Object.keys(PAIR_VIS)) {
        const v = PAIR_VARIANTS[pair];
        lines.push(`| ${pair} | ` + ['passive', 'weapon', 'armor', 'accessory'].map(k => (v[k] || []).map(mechCn).join('、')).join(' | ') + ' |');
    }
    return lines.join('\n');
}

const ROMAN = ['', 'Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ'];
const workedExampleMd = () => {
    // 5 元素传说主动攻击技能：Ⅴ风 Ⅴ水 Ⅳ土 Ⅳ水 Ⅴ风（首元素 风 = 敏捷）
    const line = [['风', 5], ['水', 5], ['土', 4], ['水', 4], ['风', 5]];
    const rows = [];
    for (let k = 2; k <= line.length; k++) {
        const prefix = line.slice(0, k);
        const key = prefix.map(([e]) => e).sort((a, b) => ELEMENT_ORDER.indexOf(a) - ELEMENT_ORDER.indexOf(b)).join('');
        const levelSum = prefix.reduce((s, [, lv]) => s + lv, 0);
        const els = prefix.map(([e, lv]) => ({ key: e, level: lv }));
        const style = styleForElements(els);
        const c = COMBINATIONS[key];
        const n = numbersFor({ tier: k, levelSum, style, targetCount: 1, coreFunction: '伤害', carrier: 'attack' });
        const mechs = mechanicsFor({ elements: els, coreFunction: '伤害', carrier: 'attack' });
        const body = mechs.map((m, i) => `${CIRC[i]} ${renderMechanic(m, n, levelSum)}`).join('；');
        rows.push({
            prefix: `1.${Array.from({ length: k - 1 }, (_, i) => i + 2).join('.')}`,
            write: prefix.map(([e, lv]) => ROMAN[lv] + e).join(' '),
            key: [...key].join(' '), name: c.name, style, levelSum, n, body,
        });
    }
    const table = ['| 前缀 | 本次参与的元素 | 归一化组合 | 查到的词条 | 结算流派 | L | 追加伤害(单体) | 词条效果 |', '|---|---|---|---|---|---:|---:|---|'];
    for (const r of rows) {
        table.push(row([r.prefix, r.write, r.key, r.name, r.style, String(r.levelSum), String(r.n.directDamage), `追加 ${r.n.directDamage}；${r.body}`]));
    }
    return table.join('\n');
};

const workedActionExampleMd = () => {
    // 4 元素史诗动作技能（核心功能=控制，3 名敌方）：Ⅳ水 Ⅳ水 Ⅳ土 Ⅳ风（首元素 水 = 智力）
    const line = [['水', 4], ['水', 4], ['土', 4], ['风', 4]];
    const rows = [];
    for (let k = 2; k <= line.length; k++) {
        const prefix = line.slice(0, k);
        const key = prefix.map(([e]) => e).sort((a, b) => ELEMENT_ORDER.indexOf(a) - ELEMENT_ORDER.indexOf(b)).join('');
        const levelSum = prefix.reduce((s, [, lv]) => s + lv, 0);
        const els = prefix.map(([e, lv]) => ({ key: e, level: lv }));
        const style = styleForElements(els);
        const c = COMBINATIONS[key];
        const n = numbersFor({ tier: k, levelSum, style, targetCount: 3, coreFunction: '控制', carrier: 'action' });
        const mechs = mechanicsFor({ elements: els, coreFunction: '控制', carrier: 'action' });
        const body = mechs.map((m, i) => `${CIRC[i]} ${renderMechanic(m, n, levelSum)}`).join('；');
        rows.push({
            prefix: `1.${Array.from({ length: k - 1 }, (_, i) => i + 2).join('.')}`,
            write: prefix.map(([e, lv]) => ROMAN[lv] + e).join(' '),
            key: [...key].join(' '), name: c.name, style, levelSum, n, body,
        });
    }
    const table = ['| 前缀 | 本次参与的元素 | 归一化组合 | 查到的词条 | 结算流派 | L | 追加伤害 | 控制回合 | 减速值 | 对抗修正 | 护盾(单体) | 词条效果（核心功能=控制，3 名敌方） |', '|---|---|---|---|---|---:|---:|---:|---:|---:|---:|---|'];
    for (const r of rows) {
        table.push(row([r.prefix, r.write, r.key, r.name, r.style, String(r.levelSum), String(r.n.directDamage), String(r.n.controlTurns), String(r.n.slowValue), `+${r.n.contestBonus}`, String(r.n.shield), r.body]));
    }
    return table.join('\n');
};

function buildOverview() {
    const full = fullNumbersTableMd();
    const md = `# 技能元素组合表 · 总览与设计指南

> 版本：2026-12-20 ｜ 整理自 \`物品技能生成协议_元素组合完整版.md\`、\`元素组合命名与效果库_*.md\`（2–3 / 4 与领域 / 5–6 法则权柄 / 5–6 全部组合）、\`元素组合效果库_v1.md\`、\`元素组合效果数值表_v1.md\`、\`技能释放特效方案_v1.md\`。
> 数值**不是另抄一份**：直接调用引擎 \`src/element_effects.js\` 的 \`numbersFor()\` / \`mechanicsFor()\` 计算，改引擎数值后重跑 \`node tools/gen_skill_element_tables.mjs\` 即可同步。
> 本文是设计手册；逐条组合查 \`01\`–\`06\`，视觉特效手册看 \`07\`。

## 1. 文件导航

| 文件 | 内容 | 条目数 |
|---|---|---:|
| \`00_总览与设计指南.md\` | 术语、公式、全等级数值表、变体矩阵、设计流程与示例 | — |
| \`01_二元素组合词条表.md\` | 优良 2 槽位：15 条 | 15 |
| \`02_三元素组合词条表.md\` | 稀有 3 槽位：35 条 | 35 |
| \`03_四元素组合词条表.md\` | 史诗 4 槽位：65 条复合 + 5 条领域索引 | 70 |
| \`04_领域法则权柄表.md\` | 五系 领域 → 法则 → 权柄：规则、三选一、预算、演出 | 15 |
| \`05_五元素组合词条表.md\` | 传说 5 槽位：121 条复合 + 5 条法则 | 126 |
| \`06_六元素组合词条表.md\` | 神话 6 槽位：205 条复合 + 5 条权柄 | 210 |
| \`07_技能视觉特效设计库.md\` | 元素材质、九大类落点、位格 / 量级 / 拓扑层、15 母题分拍脚本、拼装法与自检 | — |

## 2. 先弄清六个词

| 词 | 含义 |
|---|---|
| **元素** | 只有 火 / 风 / 土 / 水 / 冥 五种；对应伤害类型 灼热 / 锐风 / 磐岩 / 冰冷 / 幽冥。 |
| **关联属性 → 首元素** | 力量→火、敏捷→风、体质→土、智力→水、精神→冥。载体标签写 ［关联属性］，元素行**第一个元素**必须是它（后续顺序自由）。 |
| **槽位** | 品质决定元素个数：普通 1 / 优良 2 / 稀有 3 / 史诗 4 / 传说 5 / 神话 6；单元素等级 ≤ 品质档（Ⅰ–Ⅵ）。 |
| **前缀链** | 组合效果从左到右按前缀生成：1.2、1.2.3、1.2.3.4、1.2.3.4.5、1.2.3.4.5.6。N 个元素的载体有 **N−1 条**词条。 |
| **等级总和 L** | 该前缀参与元素的等级相加（例 Ⅲ风+Ⅲ水+Ⅲ水=9）。**同组成代表同一条词条**（水水火 = 火水水 = 水火水），组内顺序不影响结果。 |
| **词条** | 一条组合效果 = 查表得到的名称（如「霜暴回廊」）+ 下列具体效果 + 数值 + 视觉。**等级只放大数值，不改变词条结构。** |

**查表三步**：① 把本前缀的元素按多重集合归一（表内一律按 火→风→土→水→冥 书写）；② 按前缀长度进对应档位文档查名称与词条效果；③ 把 L 代进 §4 公式（或 \`00\` 的速查表）换成实际数值。

> 表内每行「词条效果」按 **攻击技能 · 核心功能=伤害 · 单体基准** 计算。动作技能、被动、装备、消耗品走 §5 的变体矩阵取机制，数值按同一套公式（护盾 / 治疗 / 控制等分表）计算。

## 3. 品质 · 槽位 · 满级基准

| 品质 | 槽位 | 单元素上限 | 满级元素行示例 | 满级 L | 该档词条数 | 文档 |
|---|---:|---|---|---:|---:|---|
| 优良 | 2 | Ⅱ | Ⅱ火 Ⅱ风 | 4 | 1（1.2） | 01 |
| 稀有 | 3 | Ⅲ | Ⅲ风 Ⅲ水 Ⅲ水 | 9 | 2（1.2 / 1.2.3） | 02 |
| 史诗 | 4 | Ⅳ | Ⅳ火 Ⅳ土 Ⅳ土 Ⅳ水 | 16 | 3（1.2 / 1.2.3 / 1.2.3.4） | 03 |
| 传说 | 5 | Ⅴ | Ⅴ风 Ⅴ水 Ⅳ土 Ⅳ水 Ⅴ风 | 25 | 4（至 1.2.3.4.5） | 05 |
| 神话 | 6 | Ⅵ | Ⅵ火 Ⅵ火 Ⅴ风 Ⅵ土 Ⅵ水 Ⅵ冥 | 36 | 5（至 1.2.3.4.5.6） | 06 |

- **普通品质**只有 1 个元素，不产生组合词条，只保留载体基础数值 / 倍率。
- **纯元素五连 / 六连**不是普通词条：五连同元素只能是领域晋升的**法则**，六连只能是**权柄**（见 04）。传说 / 神话的普通物品至少含两种元素。
- **领域**：仅主动技能（攻击 / 动作）且写成 4 个同元素Ⅳ时自动判定；装备、被动、消耗品不形成领域。

## 4. 数值核心

### 4.1 组合预算点数（等级总和 L → 点数）

${pointsTableMd()}

> 1–6 级沿用核心表；7–36 级为延伸曲线。**点数只是预算**，直接伤害要再乘档位系数、目标系数、流派系数；控制 / 护盾 / 治疗各用各的分表。

### 4.2 系数

**档位直接伤害系数**（按词条所在档位）

| 档位（前缀） | 元素数 | 直接伤害系数 | 定位 |
|---|---:|---:|---|
| 1.2 | 2 | 0.20 | 建立主题，可有少量追加伤害 |
| 1.2.3 | 3 | 0.14 | 第一次状态或触发链 |
| 1.2.3.4 | 4 | 0.09 | 范围、传播或反制 |
| 1.2.3.4.5 | 5 | 0.055 | 战术循环或终结准备 |
| 1.2.3.4.5.6 | 6 | 0.035 | 终结效果、领域或大范围表现 |

**目标系数**：单体 1.00 ｜ 2 名 0.72 ｜ 3 名 0.58 ｜ 全体 0.45

**流派系数**（复合流派按关键词归并）：诅咒 0.75 ｜ 重装 / 防守 / 反制 0.90 ｜ 近战爆发 / 重击 / 破防 1.10 ｜ 其它（机动 / 远程 / 法术 / 控制 / 非爆发近战）0.95

**属性对抗修正**：\`floor(L / 12) + 流派修正\`；流派修正 爆发 +2、机动 / 远程 / 控制 +1、重装 / 防守 / 反制 / 诅咒 +0；范围 −1 ~ +8（领域 / 法则上限 +2，权柄上限 +4）。

### 4.3 各效果的算式（全部以 \`numbersFor\` 为准）

| 效果 | 算式 | 备注 |
|---|---|---|
| 追加伤害 | round(点数 × 档位系数 × 目标系数 × 流派系数) | 攻击 / 技能 + 核心功能=伤害才产生；位格 ×0.6 |
| 灼烧（每回合） | round(点数 × 0.035 × 流派系数) | 灼热 DoT |
| 灵魂印记（每回合） | round(灼烧每回合 × 0.8) | 幽冥 DoT |
| 持续回合（灼烧 / 寒意 / 印记 / 残影 / 蓄锐 / 反震 / 反击） | clamp(2, 5, 1 + floor(L / 12)) | 2–5 回合 |
| 控制回合（冻结 / 失衡 / 压制 / 迟缓 / 幻惑） | L ≤ 5 → 1；L ≤ 17 → 2；否则 3 | 同目标重复硬控递减 25% |
| 破甲 | clamp(4, 24, 4 + floor(L / 8)) % | 持续 2 回合 |
| 治疗衰减 | clamp(10, 50, 10 + L) % | 持续 2 回合 |
| 抵抗削弱 | −max(1, floor(L / 4)) | 持续 2 回合；命中下降 = −命中加值 |
| 护盾 | round(点数 × 0.65 × 目标系数) | 回合 clamp(2, 5, 2 + floor(L / 14)) |
| 直接治疗 | round(点数 × 0.45 × 目标系数) | 单次 ≤ 目标最大生命 40% |
| 持续治疗（每回合） | round(点数 × 0.10) | 固定 2 回合（数值表 2–4） |
| 资源回复 / 汲取 | round(点数 × 0.20) | MP 或 SP |
| 蓄势 | round(点数 × 0.18) | 下一次攻击 |
| 触发伤害（追击 / 反击 / 被动触发） | round(点数 × 0.10 × 流派系数) | — |
| 斩杀附加 | round(追加伤害 × 0.6) | 目标生命 < 30% |
| 追击（攻击内） | round(追加伤害 × 0.35) | — |
| 弹射 | round(追加伤害 × 0.50) | 至多 2 次，逐次递减 |
| 标记回合 | 2 + floor(L / 12) | — |
| 命中 + | max(1, floor(L / 4)) | 闪避 / 命中下降同源 |
| 闪避 + | max(1, floor((L + 1) / 5)) | — |
| 先攻 + | max(1, floor(L / 5)) | — |
| 抵抗 + | max(1, floor(L / 6)) | — |
| 减速值 | max(1, floor(L / 4)) | 寒意 = 其一半（至少 1） |
| 反震 | clamp(8, 40, 8 + L) % | — |
| 规则改写预算（领域 / 法则 / 权柄） | round(点数 × 0.20 × 流派系数) | 群体规则 |
| 专属三选一预算 | round(点数 × 0.15 × 流派系数) | — |

**命中与对抗**：基础倍率与伤害型词条共用**一次**命中 D20；冻结、失衡、幻惑、压制、反制等另做属性对抗 \`d20 + 施法者关联属性 + 对抗修正 vs d20 + 目标属性 + 抵抗修正\`。

### 4.4 全等级数值速查（L = 2–36）

**A 伤害与持续（按流派 ×1.10 列示；其它流派按 §4.3 同式用对应流派系数重算：灼烧 / 印记 / 触发伤害 × 流派系数取整）**

${full.A}

**B 防护与恢复（与流派无关，只乘目标系数）**

${full.B}

**C 辅助、对抗与位格预算（加成类与流派无关；预算按 ×1.10）**

${full.C}

### 4.5 各档满级追加伤害矩阵

**二元素 · 优良 L=4**

${directMatrixMd(2)}

**三元素 · 稀有 L=9**

${directMatrixMd(3)}

**四元素 · 史诗 L=16**

${directMatrixMd(4)}

**五元素 · 传说 L=25**

${directMatrixMd(5)}

**六元素 · 神话 L=36**

${directMatrixMd(6)}

> 同一张攻击卡拉满 5–6 条词条时，组合追加伤害总量经验上不超过 \`点数 × 0.35\`；高档效果靠状态与触发链而不是堆直伤。基础倍率伤害（技能威力）另算，永远是大头。

## 5. 核心功能与载体变体

### 5.1 母题 × 核心功能（主动技能 / 消耗品取用）

同一组合换核心功能 **不换主题，只换机制清单**（引擎 \`mechanicsFor\`）。表内是机制标签，数值按 §4.3 对应算式。

${variantMatrixMd()}

### 5.2 母题 × 被动 / 装备（常驻与触发）

被动技能、武器、防具、饰品不从核心功能列取机制，只从下表取；额外元素再叠加它的被动签名（火→命中灼烧、风→常驻闪避、土→常驻反震、水→命中寒意、冥→命中魂印）。

${passiveMatrixMd()}

### 5.3 载体规则速查

| 载体 | 元素效果可落到哪 | 不产生 |
|---|---|---|
| 主动攻击技能 | 基础倍率段 + 全部机制（伤害 / 状态 / 触发 / 护盾 / 资源） | — |
| 主动动作技能 | 基础词条（预攻 / 援护 / 治疗 / 迅捷 / 招架）+ 元素机制（控制 / 治疗 / 增益 / 减益 / 功能），**不转即时伤害** | 威力、基础倍率段 |
| 被动技能 | 常驻或事件触发（命中 / 受击） | 消耗、目标、威力、核心功能 |
| 武器 | 命中触发 / 常驻 / 攻击追加 | 领域、法则、权柄、额外技能卡 |
| 防具 | 护盾、减伤、格挡、偏斜、援护、反震、受击反制 | 主动攻击、领域 |
| 饰品 | 命中、闪避、先攻、抵抗、资源、控制持续 | 大额攻击伤害、领域 |
| 消耗品 | 一次性状态、护盾 / 恢复、控制、增益、减益、资源；**不追加直接攻击伤害** | 消耗、威力、常驻、永久属性 |
| 领域 / 法则 / 权柄 | 仅主动技能纯元素：Ⅳ×4 自动领域 → Ⅴ×5 法则 → Ⅵ×6 权柄 | 装备 / 被动 / 消耗品不触发 |

## 6. 设计流程（七步）

1. **定载体与品质** → 得到槽位数、单元素上限、基础数值区间（协议 §5）。
2. **定关联属性** → 首元素（力量→火、敏捷→风、体质→土、智力→水、精神→冥）。
3. **排元素行** → 写满槽位数，元素之间用空格；顺序留给「希望首条词条先给什么」。
4. **拆前缀链** → 1.2 / 1.2.3 / … 逐段去 01–06 查词条名。
5. **算数值** → L 代 §4 公式；确认目标数（目标系数）、流派（流派系数）、核心功能（是否出直伤）。
6. **写视觉** → 按 07 的拼装规则：母题分拍 + 追加元素卫星 + 档位演出。
7. **回填载体卡** → 协议格式写名称 / 品质 / 类型 / 标签 / 效果 / 元素 / 描述；**效果行只写基础数值与基础词条，组合词条不写进卡面**（由插件生成）。

### 6.1 示例 A：五元素传说攻击技能（自动算好）

\`\`\`text
风卷寒潮
品质：传说
类型：主动
消耗：［攻击：4200 SP］
标签：［敏捷］［单体敌方］［核心功能：伤害］［威力：3200］
效果：
对［单体敌方］造成［100%冰冷伤害］
元素：Ⅴ风 Ⅴ水 Ⅳ土 Ⅳ水 Ⅴ风
描述：风贴着地面卷起一层湿冷的水幕，土屑被裹在里头，像一条拧紧的鞭子抽出去。
\`\`\`

首元素 风 ✓（敏捷），5 槽位满 ✓，等级 5/5/4/4/5 ≤ Ⅴ ✓。拆前缀链（**注意：前缀按你写的顺序取前 k 个元素，归一化只是查表用**）：

${workedExampleMd()}

> 读法：同一个技能实际结算 4 条词条（2 / 3 / 4 / 5 元素档各一条）；L 逐段变大，追加伤害随之变高。表中「结算流派」由前缀内元素数量推导（并列时按元素序），与组合登记流派可能不同 —— 实机以 \`styleForElements()\` 为准，本表 01–06 的满级行用的是**登记流派**。

### 6.2 示例 B：四元素史诗动作技能（核心功能=控制，3 名敌方）

\`\`\`text
寒砂定阵
品质：史诗
类型：主动
消耗：［动作：1800 MP］
标签：［智力］［3名敌方］［核心功能：控制］
效果：
基础词条：［Ⅳ迅捷］
元素：Ⅳ水 Ⅳ水 Ⅳ土 Ⅳ风
描述：冰砂贴着地面铺开，风把砂线吹成一圈，圈里的脚步开始发沉。
\`\`\`

动作技能不转即时伤害（追加伤害全部为 0），元素机制取 §5.1 的「控制」列：

${workedActionExampleMd()}

> 读法：动作技能没有基础倍率段，组合预算只换控制 / 护盾 / 标记 / 蓄势 / 资源（§4.3 对应分表）；「控制回合」是基础值，进入属性对抗后的实际持续仍按 §4.2 的对抗修正与同目标递减规则结算。动作技能的基础词条 ［Ⅳ迅捷］ 独立于元素，不占组合档位。

### 6.3 示例 C：领域 / 法则 / 权柄

见 \`04_领域法则权柄表.md\`：Ⅳ×4 同元素主动技能自动成领域；Ⅴ×5 只能由领域晋升为法则，Ⅵ×6 只能由法则晋升为权柄。三条 / 四条 / 五条群体效果与三选一全部整表列出。

## 7. 口径提醒

- 元素只能 火 / 风 / 土 / 水 / 冥；不自造元素、反应、组合名。
- 五维不直接加成；饰品检定写具体属性名（力量检定 / 敏捷检定…）。
- 伤害类型只用 物理 / 灼热 / 冰冷 / 锐风 / 磐岩 / 幽冥；「关联属性的元素名」就是该元素伤害类型。
- 效果行只写基础数值、基础倍率、基础词条；**组合词条与数值不进卡面**，由插件查表。描述只写叙事，不写机制。
- 同目标连续硬控递减 25%；控制效果另做 D20 属性对抗，元素等级不能把它推成自动成功。
- 领域 / 法则 / 权柄持续到施法者死亡或战斗结束，不可被普通驱散。
`;
    fs.writeFileSync(path.join(OUT, '00_总览与设计指南.md'), md, 'utf8');
}

/* ============================================================
 * 8. 04 领域法则权柄
 * ============================================================ */
function buildRanksDoc() {
    const parts = [];
    parts.push(`# 领域 · 法则 · 权柄表（五系晋升链）

> 纯元素四连 = 领域（主动技能 Ⅳ×4 自动判定）；五连同元素 = 法则（只能由同元素领域晋升）；六连同元素 = 权柄（只能由同元素法则晋升）。
> 位格效果全部为**群体**，持续到施法者死亡或战斗结束，不可被普通驱散覆盖；施法者死亡立即消散。
> 数值来自 \`numbersFor({ rank })\`：位格追加伤害 ×0.6，规则预算 = round(点数×0.20×流派系数)，专属三选一预算 = round(点数×0.15×流派系数)。

## 1. 位格结构总表

| 位格 | 元素前缀 | 等级总和 L | 点数 | 群体效果 | 专属选择 | 规则影响 | 对抗修正上限 |
|---|---|---:|---:|---:|---:|---|---:|
| 领域 | Ⅳ×4 | 16 | ${POINTS[16]} | 3 条（1.2 / 1.2.3 / 1.2.3.4） | 领域三选一 | 改写一条基础战斗规则 | +2 |
| 法则 | Ⅴ×5 | 25 | ${POINTS[25]} | 4 条（领域 3 + 1.2.3.4.5） | 再选法则三选一 | 改写一条资源 / 行动规则 | +2 |
| 权柄 | Ⅵ×6 | 36 | ${POINTS[36]} | 5 条（法则 4 + 1.2.3.4.5.6） | 再选权柄三选一 | 改写一条胜负 / 终结规则 | +4 |

**领域三条基础效果的分工**：1.2 全体友方或全体敌方获得该元素的基础状态；1.2.3 全场触发该元素的战斗倾向；1.2.3.4 改写一条战斗规则。

**预算口径（设计取值时用）**

| 位格 | L | 群体状态预算 round(P×0.35) | 规则改写预算 round(P×0.20×系数) | 专属三选一预算 round(P×0.15×系数) | 直接伤害上限（单体，×0.6） |
|---|---:|---:|---:|---:|---:|
${ELEMENT_ORDER.map(el => {
        const tier = 4;
        const n = numbersFor({ tier: 4, levelSum: 16, style: ELEMENT_STYLE[el], targetCount: 1, coreFunction: '伤害', carrier: 'attack', rank: '领域' });
        const n5 = numbersFor({ tier: 5, levelSum: 25, style: ELEMENT_STYLE[el], targetCount: 1, coreFunction: '伤害', carrier: 'attack', rank: '法则' });
        const n6 = numbersFor({ tier: 6, levelSum: 36, style: ELEMENT_STYLE[el], targetCount: 1, coreFunction: '伤害', carrier: 'attack', rank: '权柄' });
        return `| ${el}系 | 16 / 25 / 36 | ${Math.round(n.budget * 0.35)} / ${Math.round(n5.budget * 0.35)} / ${Math.round(n6.budget * 0.35)} | ${n.rulePower} / ${n5.rulePower} / ${n6.rulePower} | ${n.optionPower} / ${n5.optionPower} / ${n6.optionPower} | ${n.directDamage} / ${n5.directDamage} / ${n6.directDamage} |`;
    }).join('\n')}

> 说明：上表「群体状态预算 / 规则预算 / 专属预算 / 直接伤害上限」按该系纯元素流派系数计算（火 1.10、风 0.95、土 0.90、水 0.95、冥 0.75）。三选一效果的实际数值从对应预算里取，例如领域三选一的触发伤害 / 护盾 / 治疗量 = 专属预算（单体）或按目标系数摊分。

## 2. 五系晋升链

| 元素 | 领域 | 法则 | 权柄 | 流派系数 | 对抗修正 |
|---|---|---|---|---:|---:|
${ELEMENT_ORDER.map(el => `| ${el} | ${DOMAINS[el].name} | ${PROMOTIONS[el].law.name} | ${PROMOTIONS[el].authority.name} | ${styleCoefficientOf(ELEMENT_STYLE[el]).toFixed(2)} | +${styleContestModifier(ELEMENT_STYLE[el])} |`).join('\n')}
`);
    for (const el of ELEMENT_ORDER) {
        const d = DOMAINS[el];
        const p = PROMOTIONS[el];
        const n4 = numbersFor({ tier: 4, levelSum: 16, style: ELEMENT_STYLE[el], targetCount: 1, coreFunction: '伤害', carrier: 'attack', rank: '领域' });
        const n5 = numbersFor({ tier: 5, levelSum: 25, style: ELEMENT_STYLE[el], targetCount: 1, coreFunction: '伤害', carrier: 'attack', rank: '法则' });
        const n6 = numbersFor({ tier: 6, levelSum: 36, style: ELEMENT_STYLE[el], targetCount: 1, coreFunction: '伤害', carrier: 'attack', rank: '权柄' });
        parts.push(`## ${el}系：${d.name} → ${p.law.name} → ${p.authority.name}

| 位格 | 元素行 | L | 流派 | 群体效果数 | 直接伤害上限(单体) | 规则预算 | 专属预算 |
|---|---|---:|---|---:|---:|---:|---:|
| 领域 | ${el.repeat(4).split('').map(c => 'Ⅳ' + c).join(' ')} | 16 | ${ELEMENT_STYLE[el]} | 3 | ${n4.directDamage} | ${n4.rulePower} | ${n4.optionPower} |
| 法则 | ${el.repeat(5).split('').map(c => 'Ⅴ' + c).join(' ')} | 25 | ${ELEMENT_STYLE[el]} | 4 | ${n5.directDamage} | ${n5.rulePower} | ${n5.optionPower} |
| 权柄 | ${el.repeat(6).split('').map(c => 'Ⅵ' + c).join(' ')} | 36 | ${ELEMENT_STYLE[el]} | 5 | ${n6.directDamage} | ${n6.rulePower} | ${n6.optionPower} |

### ${d.name}（领域）

- **资格**：主动技能（攻击 / 动作）写 4 个 ${el} 且全部为Ⅳ；装备 / 被动 / 消耗品不触发。
- **基础规则改写**：${String(d.rule).replace(/。?$/, '。')}
- **三条群体效果**：1.2 全体获得${el}系基础状态 → 1.2.3 全场触发${el}系战斗倾向 → 1.2.3.4 规则改写上线；当前技能的三条前缀效果对象全部改为群体。
- **领域专属三选一**（形成时选定，晋升后保留）：

| 选项 | 效果 |
|---|---|
${d.options.map(o => `| ${o.name} | ${o.effect} |`).join('\n')}

- **演出**：${RANK_VIS[el].领域}

### ${p.law.name}（法则）

- **来源**：只能由同元素领域晋升（追加一个 Ⅴ${el}）；领域三条效果、三选一保持不变。
- **新增第 4 条群体效果（1.2.3.4.5）**：${p.law.effect}
- **法则专属三选一**：

| 选项 | 效果 |
|---|---|
${p.law.options.map(o => `| ${o.name} | ${o.effect} |`).join('\n')}

- **对抗修正上限 +2**（法则新增效果）；直接命中仍共用基础倍率 D20。
- **演出**：${RANK_VIS[el].法则}

### ${p.authority.name}（权柄）

- **来源**：只能由同元素法则晋升（追加一个 Ⅵ${el}）；领域 / 法则四条效果与已选三选一全部保留。
- **新增第 5 条群体效果（1.2.3.4.5.6）**：${p.authority.effect}
- **权柄专属三选一**：

| 选项 | 效果 |
|---|---|
${p.authority.options.map(o => `| ${o.name} | ${o.effect} |`).join('\n')}

- **对抗修正上限 +4**；不能把控制改成自动成功，除非三选一明确写一次性自动触发；同目标重复硬控继续递减 25%。
- **演出**：${RANK_VIS[el].权柄}

`);
    }
    parts.push(`## 3. 位格通用规则

- 领域 / 法则 / 权柄的直接伤害只在核心功能允许时出现，且不超过同等级单体组合效果的 60%（\`numbersFor\` 内已 ×0.6）。
- 位格按钮 / 晋升入口、融合材料与技能销毁保存逻辑属于战斗引擎实现范围；本表只定效果、数值口径与演出。
- 外观规格（外环圈数、顿帧、时长加成）见 \`07_技能视觉特效设计库.md\` §4。
`);
    fs.writeFileSync(path.join(OUT, '04_领域法则权柄表.md'), parts.join('\n'), 'utf8');
}

/* ============================================================
 * 9. 07 视觉特效设计库
 * ============================================================ */
function buildVfxDoc() {
    const pairTable = ['| 组合 | 词条名 | 施放（起手 → 飞行） | 命中（落点） | 余韵 |', '|---|---|---|---|---|'];
    for (const [pair, v] of Object.entries(PAIR_VIS)) {
        pairTable.push(row([pair, COMBINATIONS[pair].name, v.cast, v.hit, v.residue]));
    }
    const rankTable = ['| 元素 | 位格 | 分拍演出脚本 |', '|---|---|---|'];
    for (const el of ELEMENT_ORDER) {
        for (const rk of ['领域', '法则', '权柄']) rankTable.push(row([el, rk, RANK_VIS[el][rk]]));
    }
    const md = `# 技能视觉特效设计库

> 配套：\`00\`–\`06\` 的词条表。本手册给出写「技能视觉特效描述」的**统一语言、分拍结构、拼装规则与自检**。
> 口径来源：元素材质与五色沿用 \`docs/技能释放特效方案_v1.md\` §2 与 \`ui/cast_fx.js\` 的 \`ELEMENT_COLOR\`（火 \`#ff8951\` / 风 \`#69ffd8\` / 土 \`#ffcb77\` / 水 \`#88e4ff\` / 冥 \`#ca91ff\`）；九大类落点、位格 / 量级 / 拓扑分层沿用同文档 §3–§6。
> 本手册只定**语义层**（什么材质、怎么飞、落在哪、多大规模、什么排场），不锁渲染技法：正式实现按高清质感方向做（星纹 / 法阵素材 + 加色发光 + 矢量光带），像素版预览仅作历史实现。
> 硬前提：**特效层不显示数值、状态名、组合名**；只承诺引擎做得到的事（不写代码没有的机制）。

## 1. 五条设计原则

1. **材质认元素，形态认大类，规模认等级，排场认位格** —— 四件事分开想，不混在一起造 456 套。
2. **同一组合不同等级，只变规模不变形态**：等级高 = 粒子更多、飞弹更大、拖尾更长、元素卫星更大。
3. **质感统一**：全技能共用同一套发光与描边规则（外扩暗色 + 内核亮色两级色阶），不逐条另造画风；星纹 / 法阵可作底衬或落点章纹，但颜色必须落在元素主色系。
4. **确定性**：粒子用种子随机；跳过 / 重放 / 截图画面一致。
5. **精简模式可删减但不可失形**：可去震屏、压暗、外环、粒子减量，但形态与元素卫星必须保留 —— 精简后仍要认得出是什么技能。

## 2. 元素层：五种材质（色值为唯一标准色）

| 元素 | 主色 | 飞行体 | 运动学 | 拖尾 | 落点质感 |
|---|---|---|---|---|---|
| 火 | \`#ff8951\` | 火球：白内核 + 外焰 3 片抖动三角 | 直线，末段加速 | 上飘火星 | 爆燃：8–12 根尖刺外扩 + 余烬上浮 |
| 风 | \`#69ffd8\` | 月牙弧刃，自转 | 贝塞尔弧线带侧向漂移；3 个错位残影 | 细长弧线 | 横向切割：2–3 道错位斜线划过目标 |
| 土 | \`#ffcb77\` | 岩块：不规则多边形，缓慢自转 | 高抛物线，慢起快落 | 贴地碎石屑 | 地面裂纹 + 贴地碎石 + 屏幕震动 |
| 水 | \`#88e4ff\` | 冰棱：梭形 | 正弦蛇行 | 渐隐水带 | 冰锥自下而上生长 + 霜环 |
| 冥 | \`#ca91ff\` | 蚀月：缺口圆环 + 暗核 | 断续瞬移（每 0.08t 淡出再淡入跳一段） | 暗蚀描边残像 | 向内收缩的环 + 回响环残留 |

> 元素只换材质与运动学，**不换落点语义**；落点形态由效果大类决定。

## 3. 效果大类层：九类落点形态

| 大类 | 飞行体 | 落点 |
|---|---|---|
| 伤害 | 主体外缘带尖刺 | 爆裂核心 + 放射尖刺，命中瞬时白闪 1 帧 |
| 治疗 | 柔光球；路径向心 | 向上光羽 + 向心脉冲环 |
| 护盾 | 环（不是弹） | 正六边形 / 圆盾罩罩住目标，持续到余韵结束 |
| 追击 | 前进箭头 | 命中后不消失，按目标顺序折线弹射，每次折转 ×0.8 |
| 控制 | 主体带锁环 | 锁环由 2.2r 收到 1.0r + 4 根刻度卡住 |
| 机动 | 断环 + 残像 | 施法者本体位移 + 残影轨迹线，落点断环 |
| 削弱 | 主体带向下裂纹 | 自上而下裂纹 + 剥落碎片 |
| 诅咒 | 蚀月 | 蚀月 + 3 段锁链折线（朝施法者方向）+ 回响环留到余韵 |
| 反制 | 对向双刃 | 命中后沿原路弹回 30% 路程再消失，落点双刃交叉 |

**主 / 辅**：主大类取末段 ops 中第一个命中的大类；辅大类其后最多 2 个不同类。领域 / 法则 / 权柄沿用主大类，不造第 10 类。

## 4. 位格层：外环与舞台调度

| 位格 | 外环 | 舞台调度 | 时长 |
|---|---|---|---|
| 无 | 无 | 无 | 基准 1400ms |
| 领域 | 1 圈领域级外环 | 起手到飞行段全场 vignette 收窄；落点在地面留阵纹，余韵不消失 | +250ms |
| 法则 | 2 圈逆向旋转外环 | 加规则线：施法者 → 目标贯穿细光；命中顿帧 40ms | +350ms |
| 权柄 | 3 圈外环 | 全屏压暗 + 顿帧 80ms + 屏幕震动 + 命中白闪 | +450ms |

外环画在飞行体外圈，**不是**把星阵整枚铺上去。目标每多 1 个 +60ms（上限 +240ms）；每次弹射 +150ms；总时长上限 2400ms。

## 5. 量级层：等级总和 → 档位

| levelSum | 档 | 粒子数 | 飞行体尺寸 | 拖尾长度 |
|---|---|---:|---|---|
| ≤5 | L1 | 8 | ×0.80 | 短 |
| 6–11 | L2 | 14 | ×0.90 | 中 |
| 12–17 | L3 | 20 | ×1.00 | 中 |
| 18–23 | L4 | 28 | ×1.15 | 长 |
| ≥24 | L5 | 36 | ×1.30 | 长 |

**元素卫星**：每个元素一颗卫星绕主弹体做圆周运动，卫星色 = 该元素主色，卫星大小按元素等级分三档（Ⅰ–Ⅱ / Ⅲ–Ⅳ / Ⅴ–Ⅵ）；命中时卫星各自飞向落点（「元素归位」）。玩家一眼看出「几元素、什么元素、什么等级」。

## 6. 拓扑层：弹道

| 目标 | 弹道 |
|---|---|
| 单体 | 一条弹道，命中 t = 0.62 |
| 2 / 3 名敌方（非位格） | 主目标直飞；其余为主弹道 0.5 处分裂的子弹，错开 0.04t 依次命中（子弹不带卫星、不画外环） |
| 全体 / 位格 | 穹顶式：主弹体升至高点后向所有目标散落，命中 t = 0.62 + i×0.03 |
| 弹射类 | 命中第一个后真实折线到下一个，至多 2 次，视觉逐次递减 |
| 区域类 | 落点后地面留区域纹，进余韵 |

## 7. 时间线（四拍）

| 拍 | t | 内容 |
|---|---|---|
| 起手 | 0.00–0.12 | 施法者前倾 + 枪口闪光（1 帧白 + 元素色环） |
| 飞行 | 0.12–0.62 | 主弹体 + 元素卫星 + 拖尾 |
| 命中 | 0.62–0.80 | 落点特效 + 受击位移（伤害数字由结算层出，特效层不画） |
| 余韵 | 0.80–1.00 | 残留（余烬 / 霜 / 回响环 / 阵纹）淡出 |

## 8. 十五种双元素母题 · 分拍视觉脚本

> 每条都能直接拆成「起手 / 飞行 / 命中 / 余韵」四拍写进技能描述；词条表中的「视觉特效」列就是「施放 + 命中 + 余韵（+ 档位演出）」的压缩写法。

${pairTable.join('\n')}

## 9. 五系位格 · 舞台演出（15 条）

${rankTable.join('\n')}

## 10. 组合视觉的拼装规则

一条组合的视觉 = **母题分拍** + **追加元素卫星** + **档位演出**：

1. **找母题**：取组成里数量最多的两个不同元素（并列按 火→风→土→水→冥 取前），查 §8 得到施放 / 命中 / 余韵。
2. **加卫星**：剩下每多一种元素，加一颗对应材质的卫星，并在命中处补一条该元素的质感：
   - 火：${EXTRA_VIS.火}
   - 风：${EXTRA_VIS.风}
   - 土：${EXTRA_VIS.土}
   - 水：${EXTRA_VIS.水}
   - 冥：${EXTRA_VIS.冥}
3. **套档位演出**（按前缀档位，不看等级）：
   - 三阶（1.2.3）：${TIER_VIS[3]}
   - 四阶（1.2.3.4）：${TIER_VIS[4]}
   - 五阶（1.2.3.4.5）：${TIER_VIS[5]}
   - 六阶（1.2.3.4.5.6）：${TIER_VIS[6]}
4. **量级微调**：等级总和决定粒子数、尺寸、拖尾（§5），不要把量级写进形态。
5. **组合名意象**（可选）：在分拍脚本后补一句「名场面」——用组合名的画面感收束，例如「熔冰天堑」补一句「裂口里翻起的白汽被一堵冰墙压回去」。

### 拼装示例

**例 1 · 四元素「风水土水 → 归一 风土水水 · 霜砂回廊」（四阶）**
施放：弧刃裹冰化作冰蓝月牙贴地掠出，卷起碎石随行；命中：冰刃折线弹向相邻目标，霜环蔓延，落点再添几块贴地碎石；余韵：弹射路径上留下两枚渐暗霜印；四阶演出：落点阵纹沿地面推到相邻目标，主弹体在目标间折射一次。

**例 2 · 五元素「Ⅴ火 Ⅴ火 Ⅴ风 Ⅴ土 Ⅴ水 → 归一 火火风土水 · 燎原·裂空天律」（五阶）**
施放：火球与月牙弧刃缠成赤青螺旋脱手；命中：先灼后切——爆燃尖刺里穿过一道错位斜线，余烬被风压贴地扫开；附：额外一颗岩屑卫星沉甸甸绕行，落点添几块贴地碎石；额外一枚冰棱卫星蛇行环绕，落点多一圈霜环；余韵：火星沿风轨排成斜线渐隐；五阶演出：画面边缘短时压暗，沿途留下元素残迹，余韵延长半拍。

**例 3 · 六元素「Ⅵ风 Ⅵ风 Ⅵ土 Ⅵ水 Ⅵ水 Ⅵ冥 → 归一 风风土水水冥 · 裂空·凝霜终权」（六阶，非纯系）**
施放：弧刃裹上薄冰，化作冰蓝月牙；命中：冰刃折线弹向相邻目标，霜环从一个目标蔓延到另一个；附：额外一颗岩屑卫星与一颗蚀月卫星一沉一浮地绕行，落点添碎石与内收回响环；余韵：弹射路径上留下两枚渐暗霜印；六阶演出：全场静帧一瞬，元素卫星依次归位，冲击环扫过全场后画面回稳。名场面：最后一道折线像把天空划开，霜色沿着裂口一路冻到尽头。
（纯元素六连不在此列，走 §9 权柄演出。）

## 11. 写新技能视觉描述的模板

\`\`\`text
【施放】谁、做了什么动作、元素材质以什么姿态出现（起手 1 句 + 飞行 1 句）
【命中】主落点形态（大类）+ 追加元素质感（卫星/附效）+ 目标反应
【余韵】残留物、颜色变化、散去方式
【档位】三阶触发纹 / 四阶外扩 / 五阶场景 / 六阶定格（按前缀档位选一句）
\`\`\`

**词表（优先用）**：材质：火球、白芯、外焰三角、熔红刀痕、余烬；月牙弧刃、错位残影、风轨、光屑；岩块、碎石、地脉光、裂纹；冰棱、霜环、冰锥、寒雾、水带；蚀月、暗核、回响环、魂火、魂屑。运动：直线加速、贝塞尔弧线、高抛物线慢起快落、正弦蛇行、断续瞬移、折线弹射、向心收束。光感：白闪 1 帧、两级色阶（暗色外扩 + 亮色内核）、压暗、顿帧。

**避免**：① 数值、倍率、回合数、冷却；② 状态名堆砌（「施加灼烧与破甲」属于结算，不属于视觉）；③ 具体渲染参数（模糊半径、像素格、着色器名）——渲染技法由实现层定；④ 组合名 / 反应名 / 自造元素；⑤ 引擎没有的机制与演出（如全屏 3D 运镜、角色特写）。

## 12. 自检清单

□ 材质是五元素之一，颜色没跑出标准色。
□ 落点形态能对上九大类之一（主大类 + 最多 2 辅）。
□ 档位演出只与**前缀档位**有关，等级只改量级。
□ 没写数值 / 状态名 / 组合名（除非是给设计者看的备注）。
□ 位格技能的演出符合外环圈数、顿帧、压暗、震屏规则。
□ 精简模式下仍保留形态与元素卫星。
□ 没有承诺引擎做不到的机制。
`;
    fs.writeFileSync(path.join(OUT, '07_技能视觉特效设计库.md'), md, 'utf8');
}

/* ============================================================
 * 10. 执行
 * ============================================================ */
const counts = {};
for (const tier of [2, 3, 4, 5, 6]) counts[tier] = writeTierDoc(tier);
buildRanksDoc();
buildOverview();
buildVfxDoc();
console.log('生成完成 →', OUT);
console.log('各档条数：', JSON.stringify(counts));
