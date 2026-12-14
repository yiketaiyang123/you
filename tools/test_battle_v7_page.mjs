/**
 * test_battle_v7_page.mjs — 新战斗页的 DOM 接线冒烟（无浏览器）
 * Shadow DOM 用最小假节点；真实布局仍在酒馆里人工验收。
 */
import C from '../src/combat-v7.js';
import { renderCombat, bindCombat, teardownCombat } from '../ui/battle_v7_page.js';

let pass = 0, fail = 0;
const bad = [];
function ok(c, m, x) { if (c) pass++; else { fail++; bad.push(m + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); } }

const listeners = [];
const shadow = {
    innerHTML: '',
    addEventListener(type, fn) { if (type === 'click') listeners.push(fn); },
    removeEventListener() {},
    querySelector() { return null; },
};
const host = { attachShadow() { return shadow; }, innerHTML: '' };
const state = C.createBattle({
    seed: 'page',
    allies: [{
        id: 'hero', name: '林言', side: 'ally', level: 6,
        attrs: { str: 30, agi: 20, con: 20, int: 15, spi: 15 },
        hp: { max: 1200 }, mp: { max: 500 }, sp: { max: 300 },
        atk: 100, def: 80, hit: 12, eva: 4,
        skills: [{ name: '裂颅重击', kind: 'atk', power: 300, pct: 1, target: '单体敌方', desc: '造成伤害' }],
        lex: [], items: [],
    }],
    enemies: [{
        id: 'e1', name: '霜骨守卫', side: 'enemy', level: 5,
        attrs: { str: 20, agi: 10, con: 15, int: 8, spi: 8 },
        hp: { max: 1500 }, atk: 80, def: 100, hit: 5, eva: 2,
    }],
});
let current = null;
let played = null;
const ctx = {
    esc: (x) => String(x == null ? '' : x),
    toast: () => {},
    closePanel: () => {},
    combatV7: {
        state: () => current,
        hero: () => state.allies[0],
        party: () => [],
        signal: () => ({ enemies: [{ name: '霜骨守卫', level: 5 }] }),
        startFromSignal: () => { current = state; return { ok: true, state }; },
        cards: () => C.cardsOf(state.allies[0]),
        play: (card, targets) => { played = { card, targets }; return { ok: true }; },
        skip: () => ({ ok: true }),
        auto: () => ({ ok: true }),
        stepAI: () => ({ ok: true }),
        focus: () => ({ ok: true }),
        finish: () => ({ ok: true, report: '战报', outcome: '敌方全灭' }),
    },
};
bindCombat(ctx, host);
renderCombat(ctx, host);
ok(shadow.innerHTML.includes('交战 · v7'), '页面挂到 Shadow DOM');
ok(shadow.innerHTML.includes('进入交战'), '初始显示简报与进入交战');
ok(shadow.innerHTML.includes('霜骨守卫'), '简报显示待战敌人');
ok(shadow.innerHTML.includes('林言'), '简报显示角色名');

function click(attrs) {
    const t = {
        hasAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k); },
        getAttribute(k) { return attrs[k]; },
        closest() { return this; },
    };
    listeners.forEach(fn => fn({ target: t }));
}
click({ 'data-v7': 'start' });
ok(shadow.innerHTML.includes('攻击技能'), '进入交战后显示攻击/动作牌区');
ok(shadow.innerHTML.includes('林言'), '交战中显示我方头像');
ok(shadow.innerHTML.includes('霜骨守卫'), '交战中显示敌方头像');
ok(shadow.innerHTML.includes('跳过本回合') && shadow.innerHTML.includes('自动战斗'), '交战中显示控制条');
// 让主角成为当前行动者，点第一张攻击牌，再点敌方目标。
state.activeId = 'hero';
state.order = [state.allies[0], state.enemies[0]];
state.turnIndex = 0;
click({ 'data-v7': 'btl' });
const atkIndex = C.cardsOf(state.allies[0]).findIndex(c => c.kind === 'atk');
click({ 'data-card': '', 'data-i': String(atkIndex) });
const enemyId = state.enemies[0].id;
click({ 'data-chip': '', 'data-id': enemyId });
ok(played && played.card && played.targets.includes(enemyId), '点牌 → 点敌方目标会交给引擎出牌', played);
teardownCombat();

console.log(`战斗页接线：${pass} 通过 / ${fail} 失败`);
if (fail) { bad.forEach(b => console.log('  ✗', b)); process.exit(1); }
console.log('✅ v7 战斗页能挂载、读角色/敌人、进入交战');
