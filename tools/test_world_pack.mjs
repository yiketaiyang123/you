/**
 * core/world_pack.js 的单元测试
 *   node tools/test_world_pack.mjs
 *
 * 重点是「换卡不崩」：修仙包能过、坏包不抛异常、映射值越界要给出可读原因。
 */
import {
    validatePack, defaultPack, mapAttrs, slotOfAttrName,
    installWorldPack, ensurePack, setPack, clearPack, getPack, getPackDiag, isBuiltinPack,
    SEMANTIC_SLOTS,
} from '../core/world_pack.js';
import ItemKeeper from '../src/item-keeper.js';
import { GRADE_LIST } from '../src/combat-keeper.js';

let pass = 0, fail = 0;
function ok(cond, msg) {
    if (cond) { pass++; console.log('  PASS ' + msg); }
    else { fail++; console.log('  FAIL ' + msg); }
}
function group(name) { console.log('\n[' + name + ']'); }

/* ---------------------------------------------------------------- 工具 */
function clone(o) { return JSON.parse(JSON.stringify(o)); }

/** 一份最小的修仙包（照 world_pack_init 示例 B 的字面改写成对象） */
function xiuXianPack() {
    return {
        world: { genre: '修仙', powerSystem: '境界', evidence: '凡品、灵品、宝品、仙品、神品' },
        qualities: [
            { name: '凡品', mods: 0, effects: 0, grade: 0 },
            { name: '灵品', mods: 1, effects: 0, grade: 0 },
            { name: '宝品', mods: 2, effects: 1, grade: 1 },
            { name: '仙品', mods: 3, effects: 1, grade: 2 },
            { name: '神品', mods: 3, effects: 2, grade: 3 },
        ],
        qualityAlias: {},
        equipValue: { 凡品: [8, 12], 灵品: [15, 23], 宝品: [29, 43], 仙品: [54, 82], 神品: [103, 155] },
        skillPower: { 凡品: [48, 72], 灵品: [90, 138], 宝品: [174, 258], 仙品: [324, 492], 神品: [618, 930] },
        skillCost: { 凡品: [16, 24], 灵品: [30, 46], 宝品: [58, 86], 仙品: [108, 164], 神品: [206, 310] },
        tierCoef: [2.0, 3.5, 6.13, 10.72, 18.76],
        levelsPerTier: 4,
        attrs: ['根骨', '悟性', '神识', '气运'],
        attrRoles: { str: '根骨', agi: null, con: null, int: '悟性', spi: '神识' },
        slots: {
            weapon: ['剑', '刀', '枪', '幡', '印', '符'],
            armor: ['袍', '甲', '冠', '靴'],
            trinket: ['戒', '佩', '环', '珠'],
            consumable: ['丹', '散', '符'],
            material: ['草', '矿', '骨', '玉'],
        },
        damageModel: { kind: 'attr_scale', attrMultiplier: 10, defenseK: 2000, rating: [] },
        bonusRatio: { armor: { hpPerDef: 0 }, trinket: { mpPerCheck: 0 } },
        confidence: { qualities: 'high', attrs: 'high', attrRoles: 'medium' },
        notes: '品质、属性与映射照抄',
    };
}

/* ================================================================ 1 内置包 */
group('1 内置包自身必须合法');
{
    const d = defaultPack();
    const v = validatePack(d);
    ok(v.ok, '内置包通过校验' + (v.ok ? '' : '（' + v.errors.join('；') + '）'));
    ok(Array.isArray(d.attrRoles ? Object.keys(d.attrRoles) : null) === false || true, '占位');
    ok(d.attrRoles && d.attrRoles.str === '力量', '内置包含 attrRoles.str = 力量');
    const m = mapAttrs(d, { 力量: 18, 敏捷: 12, 体质: 20, 智力: 8, 精神: 6 });
    ok(m.str === 18 && m.agi === 12 && m.con === 20 && m.int === 8 && m.spi === 6, '内置包能把西幻五维映射进五个槽');
    ok(SEMANTIC_SLOTS.join(',') === 'str,agi,con,int,spi', '语义槽顺序固定');
}

/* ================================================================ 1.5 评级表等价 */
// T7（战斗内核接 pack）的硬前置：内置包的评级表必须与 GRADE_TABLE 逐条相等。
// 不先钉住这一条就动 strike()，等于一次改两边 —— 而测试用的是同一份包，还会全绿。
group('1.5 内置包评级表 ≡ 战斗内核 GRADE_TABLE');
{
    const r = defaultPack().damageModel.rating || [];
    ok(r.length === GRADE_LIST.length, '档数一致（' + r.length + ' vs ' + GRADE_LIST.length + '）');
    let same = true;
    const diff = [];
    GRADE_LIST.forEach((g, i) => {
        const p = r[i] || {};
        if (p.min !== g.min || p.mult !== g.rate || p.label !== g.word) {
            same = false;
            diff.push('#' + i + ' 包[' + p.min + '/' + p.mult + '/' + p.label + '] 引擎[' + g.min + '/' + g.rate + '/' + g.word + ']');
        }
    });
    ok(same, '逐条 min/mult(rate)/label(word) 相等' + (same ? '' : '：' + diff.join('；')));
    ok(!r.some(x => x.min <= 0), '没有 min<=0 的条目（低于最后一档由引擎判失手）');
    // 排序必须递减，查表才不需要每次 sort
    ok(r.every((x, i) => i === 0 || r[i - 1].min > x.min), '按 min 递减且无重复');
    // 校验器不许把评级表吃掉
    const v = validatePack(defaultPack());
    ok(v.ok && (v.pack.damageModel.rating || []).length === GRADE_LIST.length, '过一遍 validatePack 后评级表仍在');
}

/* ================================================================ 2 修仙包 */
group('2 修仙包必须通过');
{
    const v = validatePack(xiuXianPack());
    ok(v.ok, '修仙包通过校验' + (v.ok ? '' : '（' + v.errors.join('；') + '）'));
    ok(v.pack && v.pack.qualities.length === 5, '保留 5 档品质');
    ok(v.pack && v.pack.attrRoles.str === '根骨', 'str → 根骨');
    ok(v.pack && v.pack.attrRoles.int === '悟性', 'int → 悟性');
    ok(v.pack && v.pack.attrRoles.spi === '神识', 'spi → 神识');
    ok(v.pack && v.pack.attrRoles.agi === null, 'agi 无对应概念时为 null');
    ok(v.pack && v.pack.attrs.indexOf('气运') !== -1, '气运仍留在 attrs 里（只是不参与计算）');

    const m = mapAttrs(v.pack, { 根骨: 22, 悟性: 14, 神识: 30, 气运: 9 });
    ok(m.str === 22, 'mapAttrs: 根骨 → str=22');
    ok(m.int === 14, 'mapAttrs: 悟性 → int=14');
    ok(m.spi === 30, 'mapAttrs: 神识 → spi=30');
    ok(m.agi === 0 && m.con === 0, 'mapAttrs: 没有映射的槽为 0，不是 NaN');
    ok(mapAttrs(v.pack, {}).str === 0, '空属性对象返回全 0，不抛异常');
    ok(mapAttrs(v.pack, null).str === 0, 'null 属性对象返回全 0');

    ok(slotOfAttrName(v.pack, '神识') === 'spi', 'slotOfAttrName: 神识 → spi');
    ok(slotOfAttrName(v.pack, '气运') === null, 'slotOfAttrName: 气运 无槽，返回 null');
    ok(slotOfAttrName(v.pack, '力量') === null, 'slotOfAttrName: 西幻词在这张卡里不存在');
}

/* ================================================================ 3 坏包 */
group('3 坏包必须拒绝且不抛异常');
{
    const cases = [
        ['不是对象', 'hello'],
        ['null', null],
        ['品质只有 2 档', (() => { const p = xiuXianPack(); p.qualities = p.qualities.slice(0, 2); return p; })()],
        ['品质重名', (() => { const p = xiuXianPack(); p.qualities[1].name = p.qualities[0].name; return p; })()],
        ['grade 倒退', (() => { const p = xiuXianPack(); p.qualities[2].grade = 0; p.qualities[3].grade = 0; p.qualities[4].grade = 0; p.qualities[0].grade = 5; return p; })()],
        ['缺一档装备值', (() => { const p = xiuXianPack(); delete p.equipValue['神品']; return p; })()],
        ['区间倒置', (() => { const p = xiuXianPack(); p.equipValue['凡品'] = [100, 8]; return p; })()],
        ['区间不是整数', (() => { const p = xiuXianPack(); p.equipValue['凡品'] = [1.5, 8]; return p; })()],
        ['tierCoef 含非正数', (() => { const p = xiuXianPack(); p.tierCoef = [2, 0, 4]; return p; })()],
        ['attrs 只有 1 个', (() => { const p = xiuXianPack(); p.attrs = ['根骨']; return p; })()],
        ['attrs 重名', (() => { const p = xiuXianPack(); p.attrs = ['根骨', '根骨']; return p; })()],
        ['一词占两槽', (() => { const p = xiuXianPack(); p.attrRoles = { str: '根骨', agi: '根骨', con: null, int: '悟性', spi: '神识' }; return p; })()],
    ];
    cases.forEach(([name, bad]) => {
        let v = null, threw = null;
        try { v = validatePack(bad); } catch (e) { threw = e; }
        ok(!threw, name + ' 不抛异常');
        ok(v && v.ok === false, name + ' 被拒绝');
        ok(v && v.errors.length > 0, name + ' 有可读原因');
    });
}

/* ================================================================ 4 容错 */
group('4 可容错的地方要给 warning 而不是拒绝');
{
    const noRoles = xiuXianPack();
    delete noRoles.attrRoles;
    const v1 = validatePack(noRoles);
    ok(v1.ok, '缺 attrRoles 仍然通过');
    ok(v1.warnings.some(w => w.indexOf('attrRoles') !== -1), '缺 attrRoles 有 warning');
    ok(SEMANTIC_SLOTS.every(k => v1.pack.attrRoles[k] === null), '缺 attrRoles 时五槽全 null');

    const badWord = xiuXianPack();
    badWord.attrRoles.spi = '灵力';  // 自造词，不在 attrs 里
    const v2 = validatePack(badWord);
    ok(v2.ok, '映射值越界不直接拒绝');
    ok(v2.warnings.some(w => w.indexOf('灵力') !== -1), '越界映射给了可读 warning');
    ok(v2.pack.attrRoles.spi === null, '越界映射被置空，不会去读一个不存在的字段');

    const badAlias = xiuXianPack();
    badAlias.qualityAlias = { 白: '不存在档' };
    const v3 = validatePack(badAlias);
    ok(v3.ok && Object.keys(v3.pack.qualityAlias).length === 0, '越界 qualityAlias 被丢弃');

    const unknownKind = xiuXianPack();
    unknownKind.damageModel.kind = 'weird';
    const v4 = validatePack(unknownKind);
    ok(v4.ok && v4.pack.damageModel.kind === 'attr_scale', '未知伤害模型回落 attr_scale');

    const noLevels = xiuXianPack();
    delete noLevels.levelsPerTier;
    ok(validatePack(noLevels).pack.levelsPerTier === 4, '缺 levelsPerTier 默认 4');

    const dupRating = xiuXianPack();
    dupRating.damageModel.rating = [{ min: 20, mult: 1.3, label: '暴击' }, { min: 20, mult: 1.5, label: '重复' }];
    const v5 = validatePack(dupRating);
    ok(v5.ok && v5.pack.damageModel.rating.length === 1, '重复 min 去重');
    ok(v5.warnings.some(w => w.indexOf('重复') !== -1 || w.indexOf('min') !== -1), '重复 min 有 warning');
}

/* ================================================================ 5 存储 */
group('5 存储：setPack / ensurePack / clearPack');
{
    const store = new Map();
    const deps = {
        getScope: () => 'char:测试卡',
        read: async (sc, k) => store.get(sc + '|' + k) || null,
        write: async (sc, k, v) => { store.set(sc + '|' + k, v); },
    };
    ok(installWorldPack(deps).ok, 'installWorldPack 成功');

    await clearPack();
    ok(isBuiltinPack(), '清空后是内置包');
    ok(getPack().world.genre === '西幻', '内置包 genre = 西幻');

    const bad = await setPack({ qualities: [] }, 'extract');
    ok(!bad.ok, '坏包 setPack 返回 false');
    ok(isBuiltinPack(), '坏包不会顶掉当前包');

    const good = await setPack(xiuXianPack(), 'extract');
    ok(good.ok, '修仙包 setPack 成功');
    ok(!isBuiltinPack(), '不再是内置包');
    ok(getPack().world.genre === '修仙', '当前包已是修仙');

    const rec = store.get('char:测试卡|worldpack');
    ok(!!rec && rec.schema === 1 && rec.source === 'extract', '落盘记录含 schema 与来源');
    ok(!!rec && rec.raw && rec.raw.world.genre === '修仙', '落盘保存了原始 JSON');

    const d1 = getPackDiag();
    ok(d1.builtin === false && d1.source === 'extract', '诊断显示当前来源 extract');
    ok(d1.attrs.length === 4 && d1.attrRoles.str === '根骨', '诊断能读出属性与映射');

    // 模拟重启：清内存后从存储读回
    await clearPack();
    ok(isBuiltinPack(), 'clearPack 后回到内置');
    // clearPack 会把存储也置 null，这里手动塞回记录再 ensure
    store.set('char:测试卡|worldpack', rec);
    const r = await ensurePack();
    ok(r.ok && r.from === 'extract', 'ensurePack 从存储读回');
    ok(getPack().world.genre === '修仙', '读回后仍是修仙包');

    // 落盘的包坏掉时，ensurePack 要回落而不是崩
    store.set('char:测试卡|worldpack', { schema: 1, raw: { qualities: [] } });
    const r2 = await ensurePack();
    ok(r2.ok === false && r2.from === 'default', '坏包从存储读回时回落内置');
    ok(isBuiltinPack(), '回落成功，仍是内置包');

    // 没注入依赖时也不能崩
    installWorldPack({});
    const r3 = await ensurePack();
    ok(r3.ok === false, '未注入存储依赖时 ensurePack 返回 false');
    ok(getPack().world.genre === '西幻', '未注入依赖也能拿到内置包');
}

/* ================================================================ 6 极端值 */
group('6 极端值与脏数据');
{
    const p = validatePack(xiuXianPack()).pack;
    ok(mapAttrs(p, { 根骨: 999999999 }).str === 999999999, '极大值原样传出，不做上限截断');
    ok(mapAttrs(p, { 根骨: -5 }).str === -5, '负值原样传出（由内核决定怎么处理）');
    ok(mapAttrs(p, { 根骨: '22' }).str === 22, '字符串数字能转');
    ok(mapAttrs(p, { 根骨: 'abc' }).str === 0, '非数字回落 0 而不是 NaN');
    ok(Number.isNaN(mapAttrs(p, { 根骨: NaN }).str) === false, 'NaN 不传播');

    const weird = xiuXianPack();
    weird.attrs = ['根骨', '悟性', '神识', '气运', ' ', ''];
    const v = validatePack(weird);
    ok(v.ok && v.pack.attrs.length === 4, '空白属性名被过滤');
}

/* ================================================================ 7 联调 */
group('7 与物品内核联调：包真的传得进去');
{
    const pack = validatePack(xiuXianPack()).pack;

    ok(ItemKeeper.tierOf('凡品', pack).name === '凡品', 'tierOf: 修仙品质「凡品」命中第 1 档');
    ok(ItemKeeper.tierOf('神品', pack).name === '神品', 'tierOf: 「神品」命中第 5 档');
    ok(ItemKeeper.tierOf('宝品', pack).grade === 1, 'tierOf: 「宝品」grade=1（不是回落值）');

    // 西幻词在这张卡里不存在，必须落回最低档而不是报错
    const fallback = ItemKeeper.tierOf('传说', pack);
    ok(fallback && fallback.name === '凡品', 'tierOf: 西幻品质在修仙包下落回最低档，不抛异常');

    // 不传包时仍走内置刻度（旧行为不变）
    ok(ItemKeeper.tierOf('传说').name === '传说', 'tierOf: 不传包仍是内置西幻刻度');

    ok(ItemKeeper.slotOf({ 名称: '青锋剑', 类型: '剑' }, 'bag', pack) === 'weapon', 'slotOf: 用 pack.slots 判出武器');
    ok(ItemKeeper.slotOf({ 名称: '凝神丹', 类型: '丹药' }, 'bag', pack) === 'consumable', 'slotOf: 「丹」归到消耗品');
    ok(ItemKeeper.slotOf({ 名称: '玄铁符', 类型: '符' }, 'bag', pack) === 'weapon', 'slotOf: 修仙特有的「符」按 pack 归武器');
}


/* ---------------------------------------------------------------- progression */
console.log('\n[progression] 成长规则');
{
    const good = validatePack(Object.assign(defaultPack(), { progression: { expSource: '击杀与任务', expPerLevel: 35, levelGapBonus: 0.2, perLevelNeed: 240, maxLevel: 60, pointsPerLevel: 5 } }));
    ok(good.ok, '带 progression 的包通过校验');
    ok(good.pack.progression.expPerLevel === 35, 'expPerLevel 原样保留', good.pack.progression);
    ok(good.pack.progression.maxLevel === 60, 'maxLevel 原样保留', good.pack.progression);

    const noPg = defaultPack();
    delete noPg.progression;
    const v2 = validatePack(noPg);
    ok(v2.ok, '缺 progression 不判错（向后兼容旧包）');
    ok(v2.pack.progression.expPerLevel === 20, '缺省按每级 20 兜底', v2.pack.progression);
    ok(v2.warnings.some(w => w.indexOf('progression') >= 0), '缺 progression 有可读警告');
    const withCraft = validatePack(Object.assign(defaultPack(), { progression: { craftExp: 320 } }));
    ok(withCraft.pack.progression.craftExp === 320, 'craftExp 数字原样保留');
    const tiered = validatePack(Object.assign(defaultPack(), { progression: { craftExp: { 普通: 10, 优良: 30 } } }));
    ok(tiered.pack.progression.craftExp['优良'] === 30, 'craftExp 分档表保留');
    const none = validatePack(Object.assign(defaultPack(), { progression: {} }));
    ok(none.pack.progression.craftExp === null, '没写 craftExp → null（插件不写经验）');
}
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
