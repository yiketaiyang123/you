/**
 * tools/preview_combat.mjs — 生成战斗页离线预览
 *   node tools/preview_combat.mjs
 * 输出 docs/preview_combat.html（三屏并排：准备 / 回合 / 结算）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderCombat, teardownCombat } from '../ui/combat_page.js';
import {
    installCombatLink, startBattle, act, getBattleState, finishBattle, abortBattle, battleReport,
} from '../core/combat_link.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

installCombatLink({
    load: () => null,
    save: () => {},
    snapshot: () => ({
        hero: {
            level: 10, tier: '三',
            attrs: { 力量: 20, 敏捷: 20, 体质: 15, 智力: 10, 精神: 8 },
            equipAtk: 176, equipDef: 420, equipCheck: 30,
        },
        pools: {
            hp: { label: 'HP', cur: 1400, max: 1400 },
            mp: { label: 'MP', cur: 300, max: 600 },
            sp: { label: 'SP', cur: 420, max: 520 },
        },
    }),
    commit: () => {},
});

const ROOM = {
    name: '古石冢 · 列柱陪葬廊',
    hostiles: [
        { name: '灰骨守卫', level_info: 'Lv2', count: 2 },
        { name: '霜狼', level_info: 'Lv9', count: 1 },
    ],
};

const ctx = {
    esc: (x) => String(x == null ? '' : x)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
    combat: {
        state: () => getBattleState(),
        start: (o) => startBattle(o),
        act: (o) => act(o),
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
    },
};

const shots = [];

// 1) 准备屏
teardownCombat();
shots.push({ title: '准备 · 敌方阵列与开战', note: '敌人直接取自地图当前房间，也可手动补。右侧读卡里的 HP/MP/SP。', html: renderCombat(ctx, { innerHTML: '' }) });

// 2) 战斗中（一击之后还没结束，展示血条与战报流）
abortBattle();
startBattle({ enemies: [{ name: '霜狼', level: 9 }, { name: '灰骨守卫', level: 2 }], name: '列柱陪葬廊 · 遭遇' });
act([{ actorId: 'hero', targetId: '', kind: 'attack' }]);
if (getBattleState() && !getBattleState().over) {
    shots.push({
        title: '回合 · 双方阵列与战报流',
        note: '血条实时掉，战报逐行累积；目标可切换，也可以「自动打完」。',
        html: renderCombat(ctx, { innerHTML: '' }),
    });
}

// 3) 结算屏
let guard = 0;
while (getBattleState() && !getBattleState().over && guard++ < 40) {
    act([{ actorId: 'hero', targetId: '', kind: 'attack' }]);
}
shots.push({ title: '结算 · 战报与写入正文', note: '点「写入正文」把战报塞进注入队列，下一条消息发出时贴在你那句话后面。', html: renderCombat(ctx, { innerHTML: '' }) });

const css = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');

const body = shots.map((s, i) => `
  <section class="shot">
    <header><span class="idx">${String(i + 1).padStart(2, '0')}</span><h2>${s.title}</h2></header>
    <p class="note">${s.note}</p>
    <div class="wx-root frame">${s.html}</div>
  </section>`).join('');

const html = `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>世界优化助手 · 战斗页预览（v2.0.0）</title>
<style>
${css}
body{margin:0;padding:26px 18px 60px;background:#EFECE8;font:15px/1.7 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#2B2724}
.wrap{max-width:960px;margin:0 auto}
h1{font-size:19px;margin:0 0 4px;font-weight:600}
.sub{color:#8A827B;font-size:12.5px;margin:0 0 24px}
.shot{margin-bottom:26px}
.shot header{display:flex;gap:9px;align-items:baseline;margin-bottom:4px}
.idx{font:600 11px/1 ui-monospace,monospace;color:#BDB5AE}
.shot h2{font-size:14px;margin:0;font-weight:600}
.note{color:#8A827B;font-size:12px;margin:0 0 10px}
.frame{background:var(--wx-bg);border:1px solid #E0D9D2;border-radius:12px;padding:16px;
       box-shadow:0 8px 26px rgba(70,48,36,.08)}
footer{color:#8A827B;font-size:12px;border-top:1px solid #E9E3DD;padding-top:12px;margin-top:30px}
</style></head>
<body><div class="wrap">
<h1>战斗页 · v2.0.0</h1>
<p class="sub">数值全部由 core/combat-keeper.js 实时算出；这里只是把三屏渲染出来看布局。</p>
${body}
<footer>生成自 <code>tools/preview_combat.mjs</code> · 与插件内 <code>ui/combat_page.js</code> 同一份渲染代码</footer>
</div></body></html>`;

fs.writeFileSync(path.join(ROOT, 'docs', 'preview_combat.html'), html, 'utf8');
console.log('已生成 docs/preview_combat.html');
console.log('结算战报：\n' + (finishBattle({ silent: true }).report || ''));
