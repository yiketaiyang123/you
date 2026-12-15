/**
 * test_lexicon_build.mjs — 技能词条组装规则（协议 v1.10）
 *   node tools/test_lexicon_build.mjs
 *
 * 验的是「按规则随意组词条」这件事本身：
 *   1. 条数 / 句数 / 等级区间（品质 → 词条数 = 品质等级，句数 = ⌈条数÷2⌉）
 *   2. 写错就拒：条数不对、一行超 2 条、等级越界、同名、冲突、部位、动词、混行
 *   3. 产出的卡引擎能直接吃（createFighter → cardsOf 拿到 6 条词条）
 *   4. 产出的效果行能被 lexicon_parse 读回去（AI 写法与插件写法同源）
 *   5. 随机组装（randomLex + toLines）在六个品质下都必然合规
 */
import {
    QUALITIES, lexCount, lineCount, levelRange, verbOf, validateBuild, buildSkill,
    randomLex, toLines, effectLinesOf, POWER_RANGE, DOMAIN_KINDS, packable,
} from '../src/lexicon_build.js';
import { LEXICON, LEXICON_BY_ID } from '../src/lexicon_data.js';
import { buildNameIndex, parseLine } from '../src/lexicon_parse.js';
import { createFighter, cardsOf, createBattle, playCard, autoAct } from '../src/combat-v7.js';

let pass = 0, fail = 0;
const bad = [];
function ok(c, m, x) { if (c) pass++; else { fail++; bad.push(m + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); } }
function eq(a, b, m) { ok(a === b, m, { got: a, want: b }); }
function hasErr(v, re, m) { ok(v.errors.some(e => re.test(e)), m, v.errors); }

/* ---------------------------------------------------------------- 1 */
console.log('[1] 条数 / 句数 / 等级区间');
QUALITIES.forEach((q, i) => {
    eq(lexCount(q), i + 1, q + ' 词条数 = 品质等级');
    eq(lineCount(q), Math.ceil((i + 1) / 2), q + ' 句数 = ⌈条数÷2⌉');
});
eq(lexCount('神话'), 6, '神话 6 条');
eq(lineCount('神话'), 3, '神话 3 句效果');

const FLAT = LEXICON_BY_ID.get('FLAT_DMG');
const JUCHAO = LEXICON_BY_ID.get('JUCHAO_INT');
const SURE = LEXICON_BY_ID.get('SURE_HIT');
eq(JSON.stringify(levelRange(FLAT, '神话')), '[3,6]', '额外固定伤害 神话 3–6 级');
eq(JSON.stringify(levelRange(FLAT, '普通')), '[1,1]', '额外固定伤害 普通 只能 1 级');
eq(JSON.stringify(levelRange(FLAT, '稀有')), '[2,3]', '额外固定伤害 稀有 2–3 级');
eq(levelRange(JUCHAO, '稀有'), null, '拒潮 5 级起，稀有用不了');
eq(JSON.stringify(levelRange(JUCHAO, '传说')), '[5,5]', '拒潮 传说只能 5 级');
eq(JSON.stringify(levelRange(JUCHAO, '神话')), '[5,6]', '拒潮 神话 5–6 级');
eq(JSON.stringify(levelRange(SURE, '神话')), '[6,6]', '绝对命中 神话 6 级');
eq(levelRange(SURE, '传说'), null, '绝对命中 传说用不了');

eq(verbOf(FLAT), '附加', '额外固定伤害 = 附加');
eq(verbOf(LEXICON_BY_ID.get('CHECKDOWN_STR')), '施加', '力量检定- = 施加');
eq(verbOf(LEXICON_BY_ID.get('HEAL')), '获得', '回复 = 获得');
eq(verbOf(LEXICON_BY_ID.get('SURE_HIT')), '附加', '绝对命中 = 附加');

/* ---------------------------------------------------------------- 2 */
console.log('[2] 神话攻击技：6 条词条 / 3 句');
const myth = {
    name: '断江一击', kind: 'atk', quality: '神话', target: '单体敌方',
    dmgType: '物理', pct: 1, power: 6000, costMp: 8000, costSp: 0,
    lines: [
        { lex: [{ id: 'FLAT_DMG', lv: 6 }, { id: 'SURE_HIT', lv: 6 }] },          // 附加 ×2
        { lex: [{ id: 'DUANJIANG_STR', lv: 6 }, { id: 'SHIHAI_STR', lv: 6 }] },   // 施加 ×2
        { lex: [{ id: 'CHECKUP_STR', lv: 6 }, { id: 'FORTIFY', lv: 6 }] },         // 获得 ×2
    ],
};
{
    const v = validateBuild(myth);
    ok(v.ok, '神话 6 条 3 行合规', v.errors);
    eq(v.count, 6, '数出 6 条');
    eq(v.need, 6, '需要 6 条');
    const r = buildSkill(myth);
    ok(r.ok, 'buildSkill 通过', r.errors);
    eq(r.card.lex.length, 6, '卡上带 6 条词条');
    eq(r.card.kind, 'atk', '攻击技');
    eq(r.card.quality, '神话', '品质写回');
    eq(r.card.power, 6000, '威力落在神话区间');
    eq(r.card.pct, 1, '倍率 100%');
    eq(r.card.cost.mp, 8000, '消耗落在神话区间');
    eq(r.effectText.split('\n').length, 3, '效果行 3 句');
    ok(/［附加6级额外固定伤害］/.test(r.effectText), '效果行写出「附加6级额外固定伤害」');
    ok(/［施加6级燎原断江］/.test(r.effectText), '效果行写出「施加6级燎原断江」');
    ok(/［持续4回合］/.test(r.effectText), '蚀海 6 级持续 4 回合');
    const selfWords = r.card.lex.filter(x => x.target === '自身').map(x => x.id).sort();
    const enemyWords = r.card.lex.filter(x => x.target === '单体敌方').map(x => x.id).sort();
    ok(selfWords.includes('CHECKUP_STR') && selfWords.includes('FORTIFY'), '自身行的词条带自身目标', selfWords);
    ok(enemyWords.includes('DUANJIANG_STR') && enemyWords.includes('SHIHAI_STR'), '敌方行的词条带敌方目标', enemyWords);
}

console.log('[3] 引擎能直接吃');
{
    const r = buildSkill(myth);
    const f = createFighter({
        name: '测试者', level: 6, attrs: { str: 60, agi: 40, con: 40, int: 30, spi: 30 },
        hp: { max: 5000 }, mp: { max: 20000 }, sp: { max: 20000 },
        skills: [r.card],
    });
    const cards = cardsOf(f);
    const c = cards.find(x => x.name === '断江一击');
    ok(!!c, '卡池里出现这张卡');
    eq(c.lex.length, 6, '引擎读到 6 条词条');
    eq(c.power, 6000, '引擎读到威力');
    eq(c.cost.mp, 8000, '引擎读到消耗');
    ok(c.lex.every(x => x.entry), '每条词条都解析出 entry');
}

console.log('[3b] 自身增益/敌方减益不串目标');
{
    const r = buildSkill(myth);
    const st = createBattle({
        seed: 'self-target',
        allies: [{
            id: 'h', name: '测试者', level: 6, attrs: { str: 60, agi: 40, con: 40, int: 30, spi: 30 },
            hp: { max: 50000 }, mp: { max: 20000 }, sp: { max: 20000 }, skills: [r.card],
        }],
        enemies: [{ id: 'e', name: '木桩', level: 1, attrs: { str: 0, agi: 0, con: 0, int: 0, spi: 0 }, hp: { max: 1000000 } }],
    });
    const hero = st.allies[0], enemy = st.enemies[0];
    let guard = 0;
    while (!st.over && st.activeId !== hero.id && guard++ < 20) autoAct(st);
    ok(!st.over && st.activeId === hero.id, '轮到测试者', { activeId: st.activeId, over: st.over });
    const card = cardsOf(hero).find(c => c.name === '断江一击');
    const played = playCard(st, hero.id, card, [enemy.id]);
    ok(played.ok, '神话攻击技出牌成功', played);
    const hIds = hero.status.map(x => x.lexId);
    const eIds = enemy.status.map(x => x.lexId);
    ok(hIds.includes('CHECKUP_STR') && hIds.includes('FORTIFY'), '自身增益落在测试者身上', hIds);
    ok(eIds.includes('DUANJIANG_STR') && eIds.includes('SHIHAI_STR'), '敌方减益落在木桩身上', eIds);
    ok(!eIds.includes('CHECKUP_STR') && !eIds.includes('FORTIFY'), '自身增益不会落到敌人身上', eIds);
    ok(!hIds.includes('DUANJIANG_STR') && !hIds.includes('SHIHAI_STR'), '敌方减益不会落到自己身上', hIds);
}

console.log('[4] 效果行能被 lexicon_parse 读回去');
{
    const r = buildSkill(myth);
    const index = buildNameIndex(LEXICON);
    const back = r.effectText.split('\n').flatMap(l => parseLine(l, index));
    eq(back.length, 6, '读回 6 条');
    const want = myth.lines.flatMap(l => l.lex).map(x => x.id + ':' + x.lv).sort();
    const got = back.map(x => x.id + ':' + x.lv).sort();
    eq(JSON.stringify(got), JSON.stringify(want), '读回的 id:lv 与组装一致');
    ok(back.some(x => x.verb === '附加') && back.some(x => x.verb === '施加') && back.some(x => x.verb === '获得'),
        '三个动词都读得出来');
}

console.log('[5] 写错就拒');
{
    const five = JSON.parse(JSON.stringify(myth));
    five.lines[2].lex.pop();
    hasErr(validateBuild(five), /正好 6 条/, '少一条被拒');

    const seven = JSON.parse(JSON.stringify(myth));
    seven.lines[2].lex.push({ id: 'HEAL', lv: 6 });
    hasErr(validateBuild(seven), /正好 6 条/, '多一条被拒');

    const three = JSON.parse(JSON.stringify(myth));
    three.lines[0].lex.push({ id: 'IGNORE_SHIELD', lv: 6 });
    hasErr(validateBuild(three), /最多 2 条/, '一行 3 条被拒');

    const lowLv = JSON.parse(JSON.stringify(myth));
    lowLv.lines[0].lex[0].lv = 2;
    hasErr(validateBuild(lowLv), /只能写 3–6 级/, '等级低于区间被拒');

    const dup = JSON.parse(JSON.stringify(myth));
    dup.lines[2].lex[0] = { id: 'FLAT_DMG', lv: 4 };
    hasErr(validateBuild(dup), /同名词条重复/, '同名词条被拒');

    const clash = JSON.parse(JSON.stringify(myth));
    clash.lines[1].lex[0] = { id: 'ZHENTIAN_STR', lv: 6 };   // 镇天
    clash.lines[0].lex[1] = { id: 'DUANJIANG_STR', lv: 6 };  // 断江 → 与镇天并存
    hasErr(validateBuild(clash), /词条冲突/, '镇天与断江并存被拒');

    const jc = JSON.parse(JSON.stringify(myth));
    jc.lines[2].lex = [{ id: 'JUCHAO_STR', lv: 6 }, { id: 'JICHUAN_STR', lv: 6 }];
    hasErr(validateBuild(jc), /词条冲突/, '拒潮与汲川并存被拒');

    const slotBad = { name: 'x', kind: 'atk', quality: '神话', slot: 'weapon', target: '单体敌方', power: 6000,
        lines: [{ lex: [{ id: 'EVA_UP', lv: 6 }, { id: 'FORTIFY', lv: 6 }] },
            { lex: [{ id: 'HEAL', lv: 6 }, { id: 'SHIELD', lv: 6 }] },
            { lex: [{ id: 'COVER', lv: 6 }, { id: 'COUNTER', lv: 6 }] }] };
    hasErr(validateBuild(slotBad), /不能出现在/, '部位不符被拒（回复/护盾/援护/反击上不了武器）');

    const skillOk = JSON.parse(JSON.stringify(slotBad)); skillOk.slot = 'skill';
    ok(validateBuild(skillOk).ok, '同样六条放在技能上合规（技能吃全部 61 条）', validateBuild(skillOk).errors);

    const actAttach = { name: 'x', kind: 'act', quality: '神话', target: '自身', costMp: 8000,
        lines: [{ lex: [{ id: 'FLAT_DMG', lv: 6 }, { id: 'ARMOR_PEN', lv: 6 }] },
            { lex: [{ id: 'HEAL', lv: 6 }, { id: 'SHIELD', lv: 6 }] },
            { lex: [{ id: 'FORTIFY', lv: 6 }, { id: 'BLOCK', lv: 6 }] }] };
    hasErr(validateBuild(actAttach), /附加.*只能写在攻击技/, '动作技带附加被拒');

    const passiveNeg = { name: 'x', kind: 'passive', quality: '神话',
        lines: [{ lex: [{ id: 'CHECKDOWN_STR', lv: 6 }, { id: 'HIT_DOWN', lv: 6 }] },
            { lex: [{ id: 'HEAL', lv: 6 }, { id: 'SHIELD', lv: 6 }] },
            { lex: [{ id: 'FORTIFY', lv: 6 }, { id: 'BLOCK', lv: 6 }] }] };
    hasErr(validateBuild(passiveNeg), /被动技能不能「施加」/, '被动施加负面被拒');

    const mix = JSON.parse(JSON.stringify(myth));
    mix.lines[2].lex[0] = { id: 'HEAL', lv: 6 };      // 获得
    mix.lines[2].lex[1] = { id: 'SURE_HIT', lv: 6 };  // 附加 → 同行混侧
    hasErr(validateBuild(mix), /混了/, '一行混「获得」与「附加」被拒');
    const noName = JSON.parse(JSON.stringify(myth)); noName.name = '';
    hasErr(validateBuild(noName), /技能要有名字/, '没名字被拒');

    const noPower = JSON.parse(JSON.stringify(myth)); noPower.power = 0;
    hasErr(validateBuild(noPower), /攻击技要写威力/, '攻击技没威力被拒');

    ok(buildSkill(five).ok === false && buildSkill(five).card === undefined, '不合规不产出半成品');
}

console.log('[6] 数值越界只夹不拒');
{
    const over = JSON.parse(JSON.stringify(myth));
    over.power = 99999; over.costMp = 1;
    const v = validateBuild(over);
    ok(v.ok, '越界不拒', v.errors);
    ok(v.warnings.some(w => /威力/.test(w)), '威力越界有警告');
    ok(v.warnings.some(w => /消耗/.test(w)), '消耗越界有警告');
    const r = buildSkill(over);
    eq(r.card.power, POWER_RANGE[6][1], '威力夹到上界');
    eq(r.card.cost.mp, POWER_RANGE ? 7200 : 0, '消耗夹到下界');
}

console.log('[7] 被动 / 领域');
{
    const passive = { name: '磐石之躯', kind: 'passive', quality: '传说',
        lines: [{ lex: [{ id: 'FORTIFY', lv: 5 }, { id: 'CHECKUP_CON', lv: 5 }] },
            { lex: [{ id: 'FLAT_DMG', lv: 5 }, { id: 'ARMOR_PEN', lv: 5 }] },
            { lex: [{ id: 'BLOCK', lv: 5 }] }] };
    const r = buildSkill(passive);
    ok(r.ok, '被动合规', r.errors);
    ok(r.passive === true && !r.card, '被动不产出卡');
    eq(r.lex.length, 5, '被动挂 5 条常驻词条');
    ok(/［常驻］/.test(r.effectText), '属性类写常驻');
    ok(!r.effectText.includes('［单体敌方］'), '被动效果行只能作用于自身');
    ok(/［体质检定\+4］/.test(r.effectText) && !/［获得5级体质检定\+］/.test(r.effectText),
        '被动属性写绝对值、不带等级');
    ok(/［附加5级额外固定伤害］/.test(r.effectText) && /［附加5级破甲］/.test(r.effectText),
        '被动附加类仍按附加写');

    const domain = { name: '永夜', kind: 'act', quality: '神话', target: '自身', costMp: 9000,
        domain: '领域',
        lines: [{ lex: [{ id: 'FORTIFY', lv: 6 }, { id: 'RESIST_UP', lv: 6 }] },
            { lex: [{ id: 'BLOCK', lv: 6 }, { id: 'DEFLECT', lv: 6 }] },
            { lex: [{ id: 'THORNS', lv: 6 }, { id: 'COVER', lv: 6 }] }] };
    const d = buildSkill(domain);
    ok(d.ok, '领域技能合规', d.errors);
    eq(d.card.domain.kind, '领域', '领域类型写回');
    eq(d.card.domain.lv, DOMAIN_KINDS['领域'], '领域 4 级');
    eq(d.card.domain.entries.length, 6, '领域带 6 条词条');

    const badDomain = JSON.parse(JSON.stringify(domain)); badDomain.domain = '结界';
    hasErr(validateBuild(badDomain), /领域类型只能是/, '乱写领域类型被拒');
    const passiveDomain = JSON.parse(JSON.stringify(passive)); passiveDomain.domain = '法则';
    hasErr(validateBuild(passiveDomain), /必须释放/, '被动不能是领域');
}

console.log('[8] 随机组装在六个品质下都合规');
{
    let seed = 12345;
    const rng = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    QUALITIES.forEach(q => {
        for (let i = 0; i < 20; i++) {
            const lex = randomLex(q, 'skill', rng);
            eq(lex.length, lexCount(q), q + ' 随机抽满 ' + lexCount(q) + ' 条');
            const lines = toLines(lex);
            const spec = { name: '随机', kind: 'atk', quality: q, target: '单体敌方',
                power: POWER_RANGE[lexCount(q)][0], costMp: 10, lines };
            const v = validateBuild(spec);
            ok(v.ok, q + ' 随机组装合规', { lex, errors: v.errors });
            eq(lines.length, lineCount(q), q + ' 正好 ' + lineCount(q) + ' 句');
        }
    });
    const lex = randomLex('神话', 'skill', rng);
    eq(lex.length, 6, '神话随机抽满 6 条');
    eq(toLines(lex).length, 3, '切成 3 行');
    ok(toLines(lex).every(l => l.lex.length <= 2), '每行不超过 2 条');
}

console.log('[8b] 两侧都奇数 → 明确报错');
{
    const odd = { name: 'x', kind: 'atk', quality: '神话', target: '单体敌方', power: 6000, costMp: 8000,
        lines: [{ lex: [{ id: 'FLAT_DMG', lv: 6 }, { id: 'ARMOR_PEN', lv: 6 }] },   // 敌方 2
            { lex: [{ id: 'SHIHAI_STR', lv: 6 }] },                                    // 敌方 1 → 3
            { lex: [{ id: 'HEAL', lv: 6 }, { id: 'SHIELD', lv: 6 }] },                  // 自身 2
            { lex: [{ id: 'FORTIFY', lv: 6 }] }] };                                     // 自身 1 → 3
    const v = validateBuild(odd);
    ok(!v.ok, '两侧奇偶不齐不合规');
    ok(v.errors.some(e => /凑不出/.test(e)), '报错点明「凑不出 3 句」', v.errors);
    ok(packable(odd.lines.flatMap(l => l.lex)) === false, 'packable 判定一致');
}

console.log('[9] 动作技：只有「获得」');
{
    const act = { name: '铁壁', kind: 'act', quality: '史诗', target: '自身', costMp: 1000,
        lines: [{ lex: [{ id: 'FORTIFY', lv: 4 }, { id: 'BLOCK', lv: 4 }] },
            { lex: [{ id: 'SHIELD', lv: 4 }, { id: 'DEFLECT', lv: 4 }] }] };
    const v = validateBuild(act);
    ok(v.ok, '动作技合规', v.errors);
    eq(v.need, 4, '史诗要 4 条');
    const txt = effectLinesOf(act).join('');
    ok(/［自身］/.test(txt) && /［行动时］/.test(txt), '对象自身 + 行动时');
    ok(/［持续2次受击］/.test(txt), '格挡按次写「持续2次受击」');
    const r = buildSkill(act);
    ok(r.ok && r.card.power === undefined, '动作技不写威力', r.errors);
}

console.log(`\n技能词条组装：${pass} 通过 / ${fail} 失败`);
if (fail) { bad.slice(0, 40).forEach(b => console.log('  ✗', b)); process.exit(1); }
console.log('✅ 组装规则与协议 v1.10 一致，产出可被引擎与 lexicon_parse 双向消化');
