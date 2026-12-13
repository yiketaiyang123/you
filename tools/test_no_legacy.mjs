/**
 * test_no_legacy.mjs — 旧词条确实不存在了（v2.18 收尾）
 * ============================================================================
 * 用户要求：「以前引擎里面有的词条不要了，那些都是废案」。
 * 这组断言就是守着这条：旧 id 一律不结算、旧常量不许回流。
 */
import fs from 'fs';
import path from 'path';
import keeper from '../src/combat-keeper.js';

let pass = 0, fail = 0;
const bad = [];
function ok(c, m, x) { if (c) pass++; else { fail++; bad.push(m + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); } }

const LEGACY_IDS = ['shield', 'regen', 'bleed', 'burn', 'poison', 'frostbite', 'stun',
    'imprison', 'slow', 'hit_down', 'blind', 'crit_amp', 'lifesteal',
    'firststrike', 'pierce', 'combo', 'frost', 'dodge', 'execute', 'silence',
    'dispel', 'chain', 'echo', 'timefold', 'counter', 'thorns'];

/* 1) 旧的 effects 写法不再产生任何状态（不崩、不生效） */
{
    const st = { allies: [], enemies: [], lines: [], events: [], log: [], beat: 1, round: 1 };
    const actor = keeper.createFighter({ name: 'A', side: 'ally', level: 5, attrs: { str: 10 }, hp: { cur: 500, max: 500 } });
    const target = keeper.createFighter({ name: 'B', side: 'enemy', level: 5, attrs: { str: 10 }, hp: { cur: 500, max: 500 } });
    LEGACY_IDS.forEach(id => {
        keeper.applyOnHit(st, actor, target, { effects: [{ id, grade: 2 }] }, { dmg: 0, _roll: 10 });
    });
    ok(target.status.length === 0, '旧 effects 不应产生任何状态', target.status.map(s => s.id));
    ok(target.shield === 0, '旧 shield 不应加护盾', target.shield);
}

/* 2) combat-keeper 里没有旧常量与旧导出 */
{
    ok(keeper.EFFECT_IDS === undefined, 'EFFECT_IDS 应已删除');
    ok(keeper.MOD_KEYS === undefined, 'MOD_KEYS 应已删除');
    const src = fs.readFileSync(path.join(process.cwd(), 'src', 'combat-keeper.js'), 'utf8');
    const defs = (src.match(/const (EFFECT_IDS|MOD_KEYS)\s*=/g) || []).length;
    ok(defs === 0, 'combat-keeper.js 里仍有旧常量定义：' + defs);
    ok(!/export const EFFECT_IDS_LIST/.test(src), 'EFFECT_IDS_LIST 导出未删');
}

/* 3) item-keeper 里没有旧池子 */
{
    const src = fs.readFileSync(path.join(process.cwd(), 'src', 'item-keeper.js'), 'utf8');
    ['EFFECT_POOL', 'FLAT_RANGES', 'CHECK_RANGES', 'buildModPool'].forEach(k => {
        ok(src.indexOf('var ' + k) < 0 && src.indexOf('function ' + k) < 0, 'item-keeper 仍有旧定义：' + k);
    });
}

/* 4) 词条库是唯一来源：61 条，且 hook 全在引擎的 29 个结算点里 */
{
    const { LEXICON, HOOKS } = await import('../src/lexicon_data.js');
    ok(LEXICON.length === 61, '词条库应为 61 条', LEXICON.length);
    ok(HOOKS.length === 29, '结算点应为 29 个', HOOKS.length);
    const src = fs.readFileSync(path.join(process.cwd(), 'src', 'combat-keeper.js'), 'utf8')
        + fs.readFileSync(path.join(process.cwd(), 'src', 'lexicon_engine.js'), 'utf8');
    const missing = HOOKS.filter(h => src.indexOf("'" + h + "'") < 0);
    ok(missing.length === 0, '这些结算点在代码里找不到分支：' + missing.join(','));
}

console.log(`旧词条清除检查：${pass} 通过 / ${fail} 失败`);
if (fail) { bad.forEach(b => console.log('  ✗', b)); process.exit(1); }
console.log('✅ 旧词条（13 id + 18 特效池）彻底不存在；词条只剩 61 条这一条路');
