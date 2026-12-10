/**
 * 物品词表 / 生成协议（A3）
 *   node tools/test_lexicon.mjs
 *
 * 验六件事：
 *   1. 能力清单只含引擎真有的 id（清单 ↔ switch 不漂移）
 *   2. 能力清单文本能被插件 AI 读懂（含全部 id 与参数语法）
 *   3. 词表校验：缺协议 / 未知 id / 术语重复 / 语义槽缺失
 *   4. 反查表：别名可指向同一 id，指向不同 id 要报冲突
 *   5. 提示词拼装：背景 + 能力清单都进去了，占位符全部替换
 *   6. 每个特效 id 施加后确实产生状态（不是「清单有、引擎没有」）
 */
import Combat from '../src/combat-keeper.js';
import { renderCombatSchema, combatSchemaJson } from '../core/combat_schema.js';
import { validateLexicon, buildReverseMap } from '../core/lexicon_store.js';
import { buildLexiconPrompt } from '../prompts/index.js';

let pass = 0, fail = 0;
const ok = (c, m, x) => {
    if (c) { pass++; console.log('  ✓', m); }
    else { fail++; console.log('  ✗', m, x !== undefined ? '  → ' + JSON.stringify(x) : ''); }
};
const eq = (a, b, m) => ok(a === b, m, { got: a, want: b });
const group = (t) => console.log('\n' + t);

const fakeSt = () => ({ round: 1, beat: 1, lines: [], log: [], events: [] });
const mk = (o) => Combat.createFighter({
    name: '甲', level: 4, attrs: { str: 10, agi: 10, con: 10, int: 10, spi: 10 },
    hp: { cur: 500, max: 1000 }, mp: { cur: 100, max: 500 }, sp: { cur: 100, max: 500 },
    ...o,
});

/* ---------------------------------------------------------------- 1 */
group('[1] 能力清单只含引擎真有的 id');
{
    const schema = combatSchemaJson();
    const ids = schema.effects.map(e => e.id);
    eq(ids.length, Combat.EFFECT_IDS.length, '特效条数 = 引擎清单');
    ok(ids.every(id => Combat.EFFECT_IDS.indexOf(id) >= 0), '每个 id 都在引擎清单里', ids);
    const mods = schema.mods.map(m => m.key);
    ok(mods.every(k => Combat.MOD_KEYS.indexOf(k) >= 0), '每个词条键都在引擎清单里', mods);
    ok(schema.mods.every(m => m.cn && m.syntax), '每个词条都有中文名与写法');
    ok(schema.effects.every(e => e.cn && e.params), '每个特效都有中文名与参数语法');
}

/* ---------------------------------------------------------------- 2 */
group('[2] 能力清单文本');
{
    const text = renderCombatSchema();
    ok(text.indexOf('<能力清单') >= 0, '有首标签');
    ok(text.indexOf('</能力清单>') >= 0, '有尾标签');
    ok(Combat.EFFECT_IDS.every(id => text.indexOf(id) >= 0), '全部特效 id 都在文本里');
    ok(Combat.MOD_KEYS.every(k => text.indexOf(k) >= 0), '全部词条键都在文本里');
    ok(text.indexOf('情境') >= 0, '写明表外内容走「情境」');
}

/* ---------------------------------------------------------------- 3 */
group('[3] 词表校验');
{
    const good = {
        protocol: '## 1. 品质\n凡品 | 8-12\n'.repeat(6),
        effects: [{ id: 'shield', term: '护体灵光', syntax: '吸收 {N} 点伤害，持续 {R} 回合', alias: ['灵光'] }],
        mods: [{ key: 'check.hit', term: '命中检定', syntax: '命中检定 {+/-}{N}' }],
        attrs: [{ slot: 'str', term: '根骨' }, { slot: 'agi', term: null }, { slot: 'con', term: null }, { slot: 'int', term: '悟性' }, { slot: 'spi', term: '神识' }],
    };
    const v1 = validateLexicon(good);
    eq(v1.ok, true, '完整词表通过校验');
    eq(v1.errors.length, 0, '没有错误');

    eq(validateLexicon({ ...good, protocol: '' }).ok, false, '缺 protocol 直接判错');
    ok(validateLexicon({ ...good, protocol: '' }).errors[0].indexOf('protocol') >= 0, '错误信息指明 protocol');

    const unknown = validateLexicon({ ...good, effects: [{ id: 'resurrect', term: '复活' }] });
    ok(unknown.ok === true, '未知 id 只警告不判死（不能因为模型多写一条就整份作废）');
    ok(unknown.warnings.some(w => w.indexOf('不在引擎清单') >= 0), '未知 id 有可读警告', unknown.warnings);

    const dup = validateLexicon({
        ...good,
        effects: [{ id: 'shield', term: '护盾' }, { id: 'stun', term: '护盾' }],
    });
    eq(dup.ok, false, '两个 id 共用同一个术语 → 判错（反查会歧义）');

    const noSlot = validateLexicon({ ...good, attrs: [{ slot: 'str', term: '根骨' }] });
    eq(noSlot.ok, false, '语义槽缺失 → 判错');
}

/* ---------------------------------------------------------------- 4 */
group('[4] 反查表');
{
    const lex = {
        effects: [
            { id: 'shield', term: '命运护盾', alias: ['护盾', '屏障'] },
            { id: 'stun', term: '冰封' },
        ],
    };
    const r1 = buildReverseMap(lex);
    eq(r1.map['命运护盾'], 'shield', '主术语可反查');
    eq(r1.map['屏障'], 'shield', '别名可反查');
    eq(r1.map['冰封'], 'stun', '另一个词的 id 正确');
    eq(r1.dup.length, 0, '没有冲突');

    const r2 = buildReverseMap({ effects: [{ id: 'shield', term: '护盾' }, { id: 'stun', term: '护盾' }] });
    ok(r2.dup.indexOf('护盾') >= 0, '同一词指向两个 id 会被记成冲突', r2.dup);
}

/* ---------------------------------------------------------------- 5 */
group('[5] 提示词拼装');
{
    const msgs = buildLexiconPrompt({
        profile: '名称：命定之诗\n设定：西幻世界',
        ruleEntries: '【核心数值表】普通 5-25 …',
        combatSchema: renderCombatSchema(),
        settings: {},
    });
    eq(msgs.length, 2, 'system + user 两条');
    ok(msgs[0].role === 'system' && msgs[1].role === 'user', '角色正确');
    ok(msgs[0].content.indexOf('Item_Lexicon_Compiler') >= 0, 'SYSTEM 用了词表编译资产');
    ok(msgs[1].content.indexOf('核心数值表') >= 0, 'USER 带了世界书规则');
    ok(msgs[1].content.indexOf('shield') >= 0, 'USER 带了能力清单');
    ok(msgs[0].content.indexOf('{{') < 0 && msgs[1].content.indexOf('{{') < 0, '没有残留 {{占位符}}');
}

/* ---------------------------------------------------------------- 6 */
group('[6] 清单里的每个 id 施加后都有反应');
{
    const st = fakeSt();
    const actor = mk({ name: '施法者' });
    const target = mk({ name: '受害者' });
    Combat.EFFECT_IDS.forEach(id => {
        const before = { status: target.status.length, shield: target.shield, hp: target.hp.cur, actorHp: actor.hp.cur, actorSt: actor.status.length };
        let threw = null;
        try {
            Combat.applyOnHit(st, actor, target, { effects: [{ id, grade: 1 }] }, { dmg: 100, _roll: 10 });
        } catch (e) { threw = String(e && e.message || e); }
        const reacted = (target.status.length > before.status) || (target.shield > before.shield)
            || (target.hp.cur < before.hp) || (actor.hp.cur > before.actorHp) || (actor.status.length > before.actorSt);
        ok(!threw && reacted, id + ' 施加后有反应', { threw, before });
    });
}

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
