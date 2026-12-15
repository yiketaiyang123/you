/**
 * core/battle_signal.js 的单元测试
 *   node tools/test_battle_signal.mjs
 *
 * 这段决定「正文 AI 说这里要开战」能不能被插件听懂：
 *   - 信号抠得出来（含多行、空格、多个信号取最后一个）
 *   - 坏 JSON / 缺 name / 数量离谱都给可读原因，不抛异常
 *   - 模型吹过头（攻 9999）要被夹进同层级区间，而不是照单全收
 *   - count 展开、单位上限 8
 */
import {
    extractSignals, lastSignalBody, parseSignalBody, parseBattleSignal,
    bandOf, tierIndex, setPendingEncounter, getPendingEncounter, clearPendingEncounter,
    BANDS, MAX_UNITS,
} from '../core/battle_signal.js';
import { createFighter, cardsOf } from '../src/combat-v7.js';

let pass = 0, fail = 0;
const ok = (c, m, x) => {
    if (c) { pass++; console.log('  ✓ ' + m); }
    else { fail++; console.log('  ✗ ' + m + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); }
};
const eq = (a, b, m) => ok(a === b, m, { got: a, want: b });
const group = (t) => console.log('\n' + t);

const sig = (obj) => '<!-- BATTLE_SIGNAL: ' + JSON.stringify(obj) + ' -->';

/* ---------------------------------------------------------------- 1 抽取 */
group('[1] 从正文里抠信号');
{
    const text = '他举起剑。\n' + sig({ foes: [{ name: '灰骨守卫', level: 3 }] }) + '\n';
    const all = extractSignals(text);
    eq(all.length, 1, '抠出 1 个');
    ok(all[0].body.indexOf('灰骨守卫') !== -1, '拿到 JSON 原文');
    eq(lastSignalBody('没有信号'), null, '没有信号返回 null');
    eq(extractSignals('').length, 0, '空串不炸');

    // 空格 / 换行 / 多行 JSON
    const messy = '<!--BATTLE_SIGNAL:\n  {"foes":[\n   {"name":"霜狼","level":6}\n ]}\n-->';
    const m = extractSignals(messy);
    eq(m.length, 1, '多行信号也能抠出来');
    ok(m[0].body.indexOf('霜狼') !== -1, '多行 JSON 内容完整');

    // 多个信号：只认最后一个
    const two = sig({ foes: [{ name: '甲' }] }) + '\n' + sig({ foes: [{ name: '乙' }] });
    const r = parseBattleSignal(two);
    eq(r.enemies[0].name, '乙', '多个信号只处理最后一个');
    ok(r.warnings.some(w => w.indexOf('2 个 BATTLE_SIGNAL') !== -1), '并给出警告');
}

/* ---------------------------------------------------------------- 2 解析 */
group('[2] 正常解析与字段归一');
{
    const r = parseBattleSignal(sig({
        foes: [
            { name: '灰骨守卫', level: 3, count: 2 },
            { name: '腐化祭司', level: 5 },
        ],
    }));
    ok(r.ok, '解析成功', r.errors);
    eq(r.enemies.length, 3, 'count=2 展开成两个（2+1=3）');
    eq(r.enemies[0].name, '灰骨守卫', '第一个名字');
    eq(r.enemies[1].name, '灰骨守卫·2', '同名第二只带编号（否则选目标会乱）');
    eq(r.enemies[0].level, 3, '等级保留');
    eq(r.enemies[0].tier, 1, 'Lv3 → 第一层');
    eq(r.enemies[2].tier, 2, 'Lv5 → 第二层');
    ok(r.enemies[0].hp.max === bandOf(3).hp, '没给 HP 就用同层基准', r.enemies[0].hp);
    ok(!!r.enemies[0].attrs && r.enemies[0].attrs.str > 0, '没给属性也补一份（否则会被 startBattle 重算）');
}

group('[3] 境界体系：只有 tier 没有 level');
{
    const r = parseBattleSignal(sig({ foes: [{ name: '练气修士', tier: 3 }] }));
    ok(r.ok, '能解析', r.errors);
    eq(r.enemies[0].level, 9, 'tier 3 → Lv.9（一层 4 级：3×4−3）');
    eq(r.enemies[0].tier, 3, '层级保持 3');
}

/* ---------------------------------------------------------------- 3 夹紧 */
group('[4] 数值夹紧：模型吹过头也不能照单全收');
{
    const band = bandOf(3);   // 第一层：hp350 atk15 def100
    const r = parseBattleSignal(sig({
        foes: [{ name: '精英哥布林', level: 3, hp: 99999, atk: 9999, def: 1 }],
    }));
    ok(r.ok, '仍能解析');
    const e = r.enemies[0];
    eq(e.hp.max, Math.round(band.hp * 1.6), 'HP 被夹到基准上限（×1.6）');
    eq(e.atk, Math.round(band.atk * 1.6), '攻击被夹到上限');
    eq(e.def, Math.round(band.def * 0.6), '防御 1 被抬到下限（×0.6）');
    eq(r.warnings.length >= 3, true, '每次夹紧都留 warning', r.warnings);

    // 合理数值不动
    const okr = parseBattleSignal(sig({
        foes: [{ name: '普通狼', level: 3, hp: band.hp, atk: band.atk, def: band.def }],
    }));
    eq(okr.enemies[0].hp.max, band.hp, '基准值原样保留');
    eq(okr.warnings.length, 0, '不越界就不警告');
}

/* ---------------------------------------------------------------- 4 坏输入 */
group('[5] 坏输入：给可读原因，不抛异常');
{
    const bad = parseBattleSignal('<!-- BATTLE_SIGNAL: {foes:[{name:"x"}]} -->');
    eq(bad.ok, false, '非法 JSON → 失败');
    ok(bad.errors[0].indexOf('不是合法 JSON') !== -1, '错误文案指明 JSON 问题', bad.errors);

    const cp = parseBattleSignal('<!-- BATTLE_SIGNAL: {"foes":[{"name":"甲"}],"note":"中文引号“x”"} -->');
    eq(cp.ok, true, '中文引号在字符串里不影响解析');

    const noName = parseBattleSignal(sig({ foes: [{ level: 3 }] }));
    eq(noName.ok, false, '缺 name → 失败');
    ok(noName.errors[0].indexOf('name') !== -1, '错误指明 name');

    const noFoes = parseBattleSignal(sig({}));
    eq(noFoes.ok, false, '没有 foes → 失败');

    const emptyArr = parseBattleSignal(sig({ foes: [] }));
    eq(emptyArr.ok, false, '空 foes → 失败');

    const none = parseBattleSignal('这段正文没有信号');
    eq(none.ok, false, '没有信号 → ok=false');
    eq(none.none, true, '并标记 none（用于区分「本来就没有」与「有但坏了」）');
    eq(none.errors.length, 0, '没有信号不算错误');

    let threw = false;
    try { parseBattleSignal(null); parseSignalBody(null); parseSignalBody('[]'); } catch (_) { threw = true; }
    ok(!threw, 'null / 数组等异常输入不抛');
}

group('[6] 数量与单位上限');
{
    const many = parseBattleSignal(sig({ foes: [{ name: '老鼠', level: 1, count: 99 }] }));
    eq(many.ok, true, 'count 超上限仍能解析');
    eq(many.enemies.length, 6, 'count 被夹到 6（单种怪上限）');

    const foes = [];
    for (let i = 0; i < 12; i++) foes.push({ name: '怪' + i, level: 1 });
    const crowd = parseBattleSignal(sig({ foes }));
    eq(crowd.enemies.length, MAX_UNITS, '总单位数被夹到 ' + MAX_UNITS);
    ok(crowd.warnings.some(w => w.indexOf('超过') !== -1), '并给出「多余的已丢弃」');
}

group('[7] 技能字段');
{
    const r = parseBattleSignal(sig({
        foes: [{
            name: '术士', level: 5,
            skills: [{ name: '火球', power: 120 }, { name: '疾风步', kind: 'act' }, '普通攻击', { power: 9 }],
        }],
    }));
    const sk = r.enemies[0].skills;
    eq(sk.length, 3, '无名技能被丢掉（3 条有效）', sk);
    eq(sk[0].power, 120, '威力保留');
    eq(sk[1].kind, 'act', '动作技标记保留');
    eq(sk[2].name, '普通攻击', '字符串技能转成 {name}');
}

group('[7b] 完整角色面板：属性/资源/技能/装备/道具全部识别');
{
    const r = parseSignalBody(JSON.stringify({
        foes: [{
            name: '灰骨守卫', level: 6, count: 1,
            属性: { 力量: 5, 敏捷: 5, 体质: 5, 智力: 4, 精神: 4 },
            资源: { HP: 1373, MP: 1000, SP: 1250 },
            技能: [
                {
                    名称: '断骨突刺', 品质: '普通', 类型: '主动', 消耗: '攻击: 20 MP',
                    标签: ['力量', '单体敌方', '伤害', '威力: 160'],
                    效果: ['［单体敌方］［命中时］［100%物理伤害］', '［自身］［行动时］［获得2级坚固］［持续2回合］'],
                    描述: '骨刀直刺。',
                },
                {
                    名称: '骨甲护体', 品质: '普通', 类型: '被动',
                    效果: ['［自身］［常驻］［力量检定+5］'],
                    描述: '骨架护体。',
                },
            ],
            装备: [
                {
                    名称: '锈骨刀', 品质: '普通', 类型: '单手剑',
                    标签: ['攻击: 65', '命中: 2'],
                    效果: ['［自身］［常驻］［附加3级额外固定伤害］'],
                    描述: '卷刃的骨刀。', 位置: '右手',
                },
                {
                    名称: '骨甲', 品质: '普通', 类型: '重甲',
                    标签: ['防御: 65', '闪避: 3'],
                    效果: ['［自身］［常驻］［获得2级坚固］'],
                    描述: '粗制骨甲。', 位置: '躯干',
                },
            ],
            道具: [
                {
                    名称: '霜爆瓶', 品质: '稀有', 类型: '消耗品', 数量: 2, 标签: [],
                    效果: ['对［2名敌方］［使用后］造成［900点冰冷伤害］'],
                    描述: '一碰就炸的冰瓶。',
                },
            ],
        }],
    }));
    ok(r.ok, '完整面板信号解析成功', r.errors);
    const e = r.enemies[0];
    eq(e.attrs.str, 5, '属性按角色面板读取');
    eq(e.attrs.spi, 4, '中文字段属性也能读');
    eq(e.hp.max, 1373, 'HP 用信号面板（不再夹到旧基准）');
    eq(e.mp.max, 1000, 'MP 读入');
    eq(e.sp.max, 1250, 'SP 读入');
    eq(e.atk, 65, '攻击从武器标签读入');
    eq(e.def, 65, '防御从防具标签读入');
    eq(e.hit, 2, '命中标签读入');
    eq(e.eva, 3, '闪避标签读入');
    eq(e.equipment.length, 2, '装备保留');
    eq(e.skills.length, 2, '技能保留主动/被动');
    eq(e.skills[0].power, 160, '技能威力读入');
    eq(e.skills[0].cost.mp, 20, '技能消耗读入');
    eq(e.skills[0].target, '单体敌方', '技能主目标保留');
    eq(e.skills[0].dmgType, '物理', '伤害类型识别');
    ok(e.skills[0].lex.some(x => x.id === 'FORTIFY' && x.target === '自身'), '技能自身词条目标保留');
    eq(e.skills[1].passive, true, '被动技能标记');
    eq(e.lex.length, 2, '装备词条进入单位词条');
    ok(e.lex.some(x => x.id === 'FLAT_DMG' && x.target === '自身'), '装备词条目标保留');
    eq(e.items.length, 1, '道具转成战斗物品卡');
    eq(e.items[0].name, '霜爆瓶', '攻击道具名称');
    eq(e.items[0].absoluteDamage, 900, '攻击道具绝对伤害识别');
    eq(e.items[0].uses, 2, '攻击道具数量');
    const f = createFighter({ ...e, side: 'enemy' });
    const cards = cardsOf(f);
    ok(cards.some(c => c.name === '断骨突刺'), '技能进入卡池');
    ok(cards.some(c => c.name === '霜爆瓶' && c.absoluteDamage === 900), '道具进入卡池');
    ok(f.lex.some(x => x.id === 'CHECKUP_STR'), '被动技能词条进入单位');
}

group('[7c] 完整面板自己带能结算的内容，引擎不替敌人造技能装备');
{
    const r = parseSignalBody(JSON.stringify({
        foes: [{
            name: '空手木桩', level: 6,
            属性: { str: 5, agi: 5, con: 5, int: 4, spi: 4 },
            资源: { HP: 1023, MP: 1000, SP: 1250 },
            技能: [], 装备: [], 道具: [],
        }],
    }));
    ok(r.ok, '空数组面板能解析', r.errors);
    const e = r.enemies[0];
    eq(e.skills.length, 0, '没有技能');
    eq(e.equipment.length, 0, '没有装备');
    eq(e.items.length, 0, '没有道具');
    eq(e.atk, 0, '没有装备不凭空给攻击');
    eq(e.def, 0, '没有装备不凭空给防御');
    eq(e.hit, 0, '没有装备不凭空给命中');
    eq(e.eva, 0, '没有装备不凭空给闪避');
}

group('[7d] 角色生成面板的中文键与算式也能识别');
{
    const r = parseSignalBody(JSON.stringify({
        foes: [{
            姓名: '骨甲卫士', 等级: 6,
            属性: {
                力量: '基础3 + 层级1 + 分配1 = 5',
                敏捷: '基础3 + 层级1 + 分配1 = 5',
                体质: '基础3 + 层级1 + 分配1 = 5',
                智力: '基础2 + 层级1 + 分配1 = 4',
                精神: '基础2 + 层级1 + 分配1 = 4',
            },
            资源: { HP: '1373', MP: '1000', SP: '1250' },
            技能: [], 装备: [], 道具: [],
        }],
    }));
    ok(r.ok, '中文键/算式信号能解析', r.errors);
    const e = r.enemies[0];
    eq(e.name, '骨甲卫士', '姓名键当作 name');
    eq(e.level, 6, '等级键');
    eq(e.attrs.str, 5, '属性算式取最后结果');
    eq(e.hp.max, 1373, '资源字符串转数字');
    eq(e.mp.max, 1000, 'MP 字符串');
    eq(e.sp.max, 1250, 'SP 字符串');
}

/* ---------------------------------------------------------------- 5 待战 */
group('[8] 待战暂存');
{
    clearPendingEncounter();
    eq(getPendingEncounter(), null, '起手为空');
    const r = parseBattleSignal(sig({ foes: [{ name: '霜狼', level: 6 }] }), { tierCoef: [2, 3.5] });
    const p = setPendingEncounter(r, '正文……');
    ok(!!p && p.enemies.length === 1, '存下待战遭遇');
    eq(getPendingEncounter().enemies[0].name, '霜狼', '读回来是同一份');
    ok(getPendingEncounter().excerpt.indexOf('正文') !== -1, '带正文摘要（排错用）');
    eq(clearPendingEncounter(), true, '清掉');
    eq(getPendingEncounter(), null, '清完为 null');
    eq(clearPendingEncounter(), false, '再清一次返回 false（不报错）');
}

group('[9] 层级基准表与 tierIndex 一致');
{
    eq(tierIndex(1), 0, 'Lv1 → 第 0 档');
    eq(tierIndex(4), 0, 'Lv4 → 第 0 档');
    eq(tierIndex(5), 1, 'Lv5 → 第 1 档');
    eq(tierIndex(99), BANDS.hp.length - 1, '超高等级夹到最后一档');
    eq(tierIndex(0), 0, 'Lv0 也夹到第 0 档');
    ok(BANDS.hp.every((v, i) => i === 0 || v > BANDS.hp[i - 1]), '血量档位单调递增');
}

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
