/**
 * core/world_pack_extract.js 的单元测试
 *   node tools/test_world_pack_extract.mjs
 *
 * 为什么要这份：抽取是唯一「换卡才跑一次」的链路，实机上它一失败就静默回落内置包，
 * 等于世界适配没生效。之前的测试只覆盖了 validatePack，没覆盖「调 AI → 解析 → 校验 → 落盘」
 * 这一段，失败路径全靠手点。
 *
 * 这里用注入的假 requestJson 跑通成功路径，不消耗真 API、不依赖酒馆。
 */
import {
    parsePackJson, collectRuleEntries, buildCardProfile, extractWorldPack,
} from '../core/world_pack_extract.js';
import {
    installWorldPack, ensurePack, getPack, getPackDiag, isBuiltinPack, clearPack,
} from '../core/world_pack.js';

let pass = 0, fail = 0;
function ok(cond, msg) {
    if (cond) { pass++; console.log('  PASS ' + msg); }
    else { fail++; console.log('  FAIL ' + msg); }
}
function group(name) { console.log('\n[' + name + ']'); }

/* ---------------------------------------------------------------- 夹具 */

function xiuXianPack() {
    return {
        world: { genre: '修仙', powerSystem: '境界' },
        qualities: [
            { name: '凡品', mods: 0, effects: 0, grade: 0 },
            { name: '灵品', mods: 1, effects: 0, grade: 0 },
            { name: '宝品', mods: 2, effects: 1, grade: 1 },
        ],
        equipValue: { 凡品: [8, 12], 灵品: [15, 23], 宝品: [29, 43] },
        skillPower: { 凡品: [48, 72], 灵品: [90, 138], 宝品: [174, 258] },
        skillCost: { 凡品: [16, 24], 灵品: [30, 46], 宝品: [58, 86] },
        tierCoef: [2.0, 3.5, 6.13],
        levelsPerTier: 4,
        attrs: ['根骨', '悟性', '神识'],
        attrRoles: { str: '根骨', agi: null, con: null, int: '悟性', spi: '神识' },
        slots: { weapon: ['剑', '符'], armor: ['袍'], trinket: ['戒'], consumable: ['丹'], material: ['草'] },
        damageModel: { kind: 'attr_scale', attrMultiplier: 10, defenseK: 2000, rating: [] },
    };
}

function fakeCtx(name = '林言') {
    return {
        characterId: 0,
        characters: [{ name, description: '一个西幻世界的旅人，兼修剑术与法术。', personality: '冷静', scenario: '边境小镇' }],
    };
}

/** 假存储：内存里存一份，用来断言「落盘了没有」 */
function installFakeStorage() {
    const box = {};
    installWorldPack({
        getScope: () => 'char:test',
        read: async (sc, k) => box[sc + '/' + k],
        write: async (sc, k, v) => { box[sc + '/' + k] = v; },
    });
    return box;
}

const silent = { ui: false, recordSend: async () => {}, recordRecv: async () => {}, recordFail: async () => {} };

/* ================================================================ 1 解析容错 */
group('1 parsePackJson 容错');
{
    const obj = { world: { genre: '修仙' } };
    ok(parsePackJson(obj) === obj, '已经是对象就原样返回');

    ok(parsePackJson('{"a":1}').a === 1, '纯 JSON 字符串');
    ok(parsePackJson('```json\n{"a":2}\n```').a === 2, '去掉 ```json 围栏');
    ok(parsePackJson('```\n{"a":3}\n```').a === 3, '去掉无语言标记的围栏');
    ok(parsePackJson('好的，结果如下：\n{"a":4, "b":{"c":5}}\n以上。').b.c === 5, '前后带解释时按括号配平截取');
    ok(parsePackJson('{"a":"}"}').a === '}', '字符串里的右括号不干扰配平');
    ok(parsePackJson('完全不是 JSON') === null, '纯文本返回 null');
    ok(parsePackJson('') === null, '空串返回 null');
    ok(parsePackJson(null) === null, 'null 返回 null');
}

/* ================================================================ 2 取料 */
group('2 collectRuleEntries 本地筛选');
{
    const empty = await collectRuleEntries({ getWorldbookName: () => '' });
    ok(empty.text === '' && empty.picked.length === 0, '没有激活世界书时返回空');

    const entries = {
        entries: {
            0: { comment: '战斗协议', content: '评级与伤害公式……' },
            1: { comment: '灰岩镇志', content: '百年前因采矿而兴……' },     // 命中「镇」但不在关键词里
            2: { comment: '物品品质与属性', content: '普通→神话六档……' },
            3: { comment: '战斗规则（已关）', content: '不该被选中', disable: true },
            4: { comment: '势力分布', content: '三大公国……' },             // NOISE
            5: { comment: '技能生成', content: 'x'.repeat(2000) },
        },
    };
    const r = await collectRuleEntries({
        getWorldbookName: () => '测试书',
        worldInfoGet: async () => entries,
    });
    const names = r.picked.map(p => p.name);
    ok(names.indexOf('战斗协议') !== -1, '命中「战斗协议」');
    ok(names.indexOf('物品品质与属性') !== -1, '命中「物品品质与属性」');
    ok(names.indexOf('战斗规则（已关）') === -1, 'disable 条目被跳过');
    ok(names.indexOf('势力分布') === -1, 'NOISE（势力）被跳过');
    ok(names.indexOf('灰岩镇志') === -1, '纯设定条目不进规则料');
    ok(r.text.indexOf('【战斗协议】') === 0, '正文带【条目名】前缀');
    const long = r.picked.filter(p => p.name === '技能生成')[0];
    ok(long && long.len === 2000, '记录原始长度用于诊断');
    ok(r.text.length < 2000 * 2, '超长条目已截断（不会把整本世界书塞进去）');
}

/* ================================================================ 3 角色卡摘要 */
group('3 buildCardProfile');
{
    ok(buildCardProfile(fakeCtx()).indexOf('林言') !== -1, '带角色名');
    ok(buildCardProfile(fakeCtx()).indexOf('边境小镇') !== -1, '带场景');
    ok(buildCardProfile({}) === '', '没有角色卡时返回空串');
    ok(buildCardProfile({ characterId: 3, characters: [] }) === '', 'chid 越界也不抛');
}

/* ================================================================ 4 成功路径 */
group('4 成功路径：AI 返回合法包 → 校验 → 落盘');
{
    installFakeStorage();
    await clearPack();
    await ensurePack();
    ok(isBuiltinPack(), '起手是内置刻度');

    const pack = xiuXianPack();
    const calls = [];
    const r = await extractWorldPack({
        ...silent,
        getCtx: fakeCtx,
        settings: { apiPresets: [{ id: 'p1', baseUrl: 'http://x', apiKey: 'k', model: 'm' }] },
        requestJson: async (messages, eff) => {
            calls.push({ messages, eff });
            return { data: pack, latencyMs: 123 };
        },
        getWorldbookName: () => '',
        worldInfoGet: async () => null,
    });

    ok(r.ok === true, '抽取成功' + (r.ok ? '' : '（' + (r.errors || []).join('；') + '）'));
    ok(calls.length === 1, '只发一次请求（不做重试风暴）');
    ok(calls[0].eff && calls[0].eff.model === 'm', '复用 filter 任务的模型配置');
    ok(Array.isArray(calls[0].messages) && calls[0].messages.length >= 2, '提示词含 system + user');
    ok(isBuiltinPack() === false, '落盘后不再是内置刻度');
    ok(getPack().world.genre === '修仙', '读回来的包是修仙（不是内置西幻）');
    ok(getPack().attrs.join('/') === '根骨/悟性/神识', '属性用的是卡内原词');
    ok(getPack().attrRoles.spi === '神识', 'attrRoles 映射保留');
    ok(getPackDiag().loaded === true && getPackDiag().source === 'extract', 'diag 记为 extract');
    ok((r.warnings || []).some(w => w.indexOf('未找到世界书数值条目') !== -1),
        '没有规则条目时给 warning（不静默）');
}

/* ================================================================ 5 失败路径 */
group('5 失败路径：一律回落内置包，且不抛异常');
{
    // 5.1 API 直接抛错
    installFakeStorage();
    await clearPack();
    const r1 = await extractWorldPack({
        ...silent,
        getCtx: fakeCtx,
        requestJson: async () => { throw new Error('401 Unauthorized'); },
        getWorldbookName: () => '', worldInfoGet: async () => null,
    });
    ok(r1.ok === false, 'API 抛错时 ok=false');
    ok((r1.errors || []).join(' ').indexOf('调用插件 AI 失败') !== -1, '错误文案说清是调用失败');
    ok(isBuiltinPack(), '失败不落盘，仍是内置刻度');

    // 5.2 返回的不是 JSON
    const r2 = await extractWorldPack({
        ...silent,
        getCtx: fakeCtx,
        requestJson: async () => ({ data: '抱歉，我无法完成这个请求。' }),
        getWorldbookName: () => '', worldInfoGet: async () => null,
    });
    ok(r2.ok === false, '非 JSON 时 ok=false');
    ok((r2.errors || []).join(' ').indexOf('不是合法 JSON') !== -1, '错误文案指明 JSON 问题');

    // 5.3 JSON 合法但包不合法（品质只有 2 档）
    const bad = xiuXianPack();
    bad.qualities = bad.qualities.slice(0, 2);
    bad.equipValue = { 凡品: [8, 12], 灵品: [15, 23] };
    bad.skillPower = { 凡品: [48, 72], 灵品: [90, 138] };
    bad.skillCost = { 凡品: [16, 24], 灵品: [30, 46] };
    const r3 = await extractWorldPack({
        ...silent,
        getCtx: fakeCtx,
        requestJson: async () => ({ data: bad }),
        getWorldbookName: () => '', worldInfoGet: async () => null,
    });
    ok(r3.ok === false, '坏包被拒');
    ok((r3.errors || []).join(' ').indexOf('3~8') !== -1, '错误里带出档数要求');
    ok(isBuiltinPack(), '坏包不落盘');

    // 5.4 没有角色卡
    const r4 = await extractWorldPack({
        ...silent,
        getCtx: () => ({}),
        requestJson: async () => ({ data: xiuXianPack() }),
        getWorldbookName: () => '', worldInfoGet: async () => null,
    });
    ok(r4.ok === false, '没有角色卡时直接失败');
    ok((r4.errors || []).join(' ').indexOf('读不到角色卡') !== -1, '错误文案说清是没读卡');

    // 5.5 失败也要记 transcript（否则设置页看不到收发原文，没法排错）
    const rec = { send: 0, recv: 0, fail: 0 };
    await extractWorldPack({
        ui: false,
        getCtx: fakeCtx,
        recordSend: async () => { rec.send++; },
        recordRecv: async () => { rec.recv++; },
        recordFail: async () => { rec.fail++; },
        requestJson: async () => { throw new Error('boom'); },
        getWorldbookName: () => '', worldInfoGet: async () => null,
    });
    ok(rec.send === 1 && rec.fail === 1, '请求与失败都写进 transcript');
}

/* ================================================================ 6 换卡不串味 */
group('6 存储按角色卡隔离');
{
    const box = {};
    let scope = 'char:A';
    installWorldPack({
        getScope: () => scope,
        read: async (sc, k) => box[sc + '/' + k],
        write: async (sc, k, v) => { box[sc + '/' + k] = v; },
    });

    await clearPack();
    const r = await extractWorldPack({
        ...silent,
        getCtx: fakeCtx,
        requestJson: async () => ({ data: xiuXianPack() }),
        getWorldbookName: () => '', worldInfoGet: async () => null,
    });
    ok(r.ok, 'A 卡抽取成功');

    scope = 'char:B';
    await ensurePack();
    ok(isBuiltinPack(), '换到 B 卡读不到 A 卡的包（回到内置刻度）');

    scope = 'char:A';
    await ensurePack();
    ok(!isBuiltinPack() && getPack().world.genre === '修仙', '切回 A 卡仍是它自己那份');
}

console.log('\n' + (fail === 0 ? '===== ' : '!!!!! ') + pass + ' passed, ' + fail + ' failed' + (fail === 0 ? ' =====' : ' !!!!!'));
process.exit(fail === 0 ? 0 : 1);
