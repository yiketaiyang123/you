/**
 * tools/preview_combat.mjs — 生成战斗页离线预览
 *   node tools/preview_combat.mjs
 * 输出 docs/preview_combat.html（四屏：敌情 / 编排 / 对战 / 收战）
 *
 * 与插件内 ui/combat_page.js 是同一份渲染代码，只是把 host 换成一个假元素，
 * 再把渲染结果拼进一张静态页。数值仍由 core/combat-keeper.js 现算。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    renderCombat, teardownCombat, setCombatView, setCombatDeck, getCombatDebug,
} from '../ui/combat_page.js';
import {
    installCombatLink, startBattle, getBattleState, abortBattle, battleReport,
    heroCards, cardsOfUnit, previewDeck, planBattle, stepBattle, runRoundBattle,
    setTactic, autoDeck, finishBattle,
} from '../core/combat_link.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

installCombatLink({
    load: () => null,
    save: () => {},
    snapshot: () => ({
        hero: {
            name: '卡恩', level: 10, tier: '三',
            attrs: { 力量: 20, 敏捷: 20, 体质: 15, 智力: 10, 精神: 8 },
            equipAtk: 176, equipDef: 420, equipCheck: 30,
        },
        pools: {
            hp: { label: 'HP', cur: 1400, max: 1400 },
            mp: { label: 'MP', cur: 300, max: 600 },
            sp: { label: 'SP', cur: 420, max: 520 },
        },
        skills: [
            { name: '劈斩', power: 60, cd: 0, cost: 10, desc: '自上而下劈落，造成稳定物理伤害' },
            { name: '烈火诀', power: 120, cd: 2, cost: 40, desc: '引火上身，威力翻倍但冷却两击' },
            { name: '铁壁', kind: 'act', desc: '横盾护身，稳住阵脚' },
        ],
    }),
    commit: () => {},
});

const ROOM = {
    name: '古石冢 · 列柱陪葬廊',
    hostiles: [
        { name: '灰骨守卫', level_info: 'Lv2', count: 2 },
    ],
};

const ctx = {
    esc: (x) => String(x == null ? '' : x)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
    combat: {
        state: () => getBattleState(),
        start: (o) => startBattle(o),
        finish: (o) => finishBattle(o),
        abort: () => abortBattle(),
        preview: () => battleReport(),
        hero: () => ({
            name: '卡恩', level: 10,
            hp: { cur: 1400, max: 1400 },
            mp: { cur: 300, max: 600 },
            sp: { cur: 420, max: 520 },
            atk: 176, def: 420, hit: 30,
        }),
        room: () => ROOM,
        cards: () => heroCards(),
        cardsOf: (id) => cardsOfUnit(id),
        check: (d) => previewDeck(d),
        plan: (d) => planBattle(d),
        step: () => stepBattle(),
        runRound: () => runRoundBattle(),
        tactic: (t) => setTactic(t),
        auto: () => autoDeck(),
    },
};

const HOST = { innerHTML: '' };
const shots = [];

/* 1) 敌情屏 */
teardownCombat();
HOST.innerHTML = renderCombat(ctx, HOST);
shots.push({
    title: '① 敌情 · 勾选参战单位',
    note: '敌人取自地图当前房间（灰骨守卫 ×2 会拆成甲/乙，避免同名撞 id）。也可手动补一个。',
    html: HOST.innerHTML,
});

/* 2) 编排屏 */
abortBattle();
startBattle({
    // 别把 Lv9 的怪塞进演示：三层主角 1400 血，霜狼一击 -1214，收战屏会变成"我方全灭"。
    // 演示要的是"打得赢、看得出编排有用"，所以用两只 Lv2。
    enemies: [
        { id: '灰骨守卫·甲', name: '灰骨守卫·甲', level: 2 },
        { id: '灰骨守卫·乙', name: '灰骨守卫·乙', level: 2 },
    ],
    name: '列柱陪葬廊 · 遭遇',
    tactic: 'focus',
});
renderCombat(ctx, HOST);                 // 先画一次，把卡池铺进 U.pool
setCombatDeck(autoDeck());
setTactic('focus');
HOST.innerHTML = renderCombat(ctx, HOST);
shots.push({
    title: '② 编排 · 一轮 3 击 ×（1 攻 + 1 动）',
    note: '点卡入槽、点槽选位、右上 ✕ 取出；空槽视为普攻。灰掉的牌是当前资源/冷却放不出来的。战术影响我方挑目标。',
    html: HOST.innerHTML,
});
const planDeck = autoDeck();
planBattle(planDeck);

/* 3) 对战屏：只推一击。推两击这场就结束了，第③屏会变成收战画面的翻版。 */
setCombatView('btl');
stepBattle();
HOST.innerHTML = renderCombat(ctx, HOST);
shots.push({
    title: '③ 对战 · 行动轴 / 战场 / 对战记录',
    note: '出手时卡牌翻面、出牌名浮出、伤害数字与箭头落在目标身上；右下控制条可 1×/2×/4× 变速、单步或推完本轮。',
    html: HOST.innerHTML,
});

/* 4) 收战屏 */
let guard = 0;
while (getBattleState() && !getBattleState().over && guard++ < 40) runRoundBattle();
setCombatView('end');
HOST.innerHTML = renderCombat(ctx, HOST);
shots.push({
    title: '④ 收战 · 战报与写入正文',
    note: '点「写入正文」把战报塞进注入队列，下一条消息发出时贴在你那句话后面。编号用「击」，与 v2.0 对外口径一致。',
    html: HOST.innerHTML,
});

const css = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
const dbg = getCombatDebug();

const body = shots.map((s, i) => `
  <section class="shot">
    <header><span class="idx">${String(i + 1).padStart(2, '0')}</span><h2>${s.title}</h2></header>
    <p class="note">${s.note}</p>
    <div class="wx-root"><div class="frame">${s.html}</div></div>
  </section>`).join('');

const html = `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>世界优化助手 · 战斗页预览（v2.1.0）</title>
<style>
${css}
body{margin:0;padding:26px 18px 60px;background:#EFECE8;font:15px/1.7 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#2B2724}
.wrap{max-width:1000px;margin:0 auto}
h1{font-size:19px;margin:0 0 4px;font-weight:600}
.sub{color:#8A827B;font-size:12.5px;margin:0 0 24px}
.shot{margin-bottom:26px}
.shot header{display:flex;gap:9px;align-items:baseline;margin-bottom:4px}
.idx{font:600 11px/1 ui-monospace,monospace;color:#BDB5AE}
.shot h2{font-size:14px;margin:0;font-weight:600}
.note{color:#8A827B;font-size:12px;margin:0 0 10px;max-width:760px}
.frame{width:430px;max-width:100%;margin:0 auto;overflow:hidden;border-radius:12px;
       border:1px solid #33291f;box-shadow:0 14px 40px rgba(20,14,8,.28)}
footer{color:#8A827B;font-size:12px;border-top:1px solid #E9E3DD;padding-top:12px;margin-top:30px}
</style></head>
<body><div class="wrap">
<h1>战斗页 · v2.1.0（配牌卡池）</h1>
<p class="sub">四屏：敌情 / 编排 / 对战 / 收战。帧宽 430px，与插件面板同宽。数值由 core/combat-keeper.js 实时算出，这里只是把结果摆出来看成什么样。</p>
${body}
<footer>生成自 <code>tools/preview_combat.mjs</code> · 与插件内 <code>ui/combat_page.js</code> 同一份渲染代码 · 当前视图 ${dbg.view}</footer>
</div></body></html>`;

fs.mkdirSync(path.join(ROOT, 'docs'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'docs', 'preview_combat.html'), html, 'utf8');
console.log('已生成 docs/preview_combat.html');
console.log('战报：\n' + (finishBattle({ silent: true }).report || ''));
