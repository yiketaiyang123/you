/**
 * tools/preview_cast_fx.mjs — 生成「技能释放特效」独立预览
 * ============================================================================
 * 数据来源：真实 src/element_resolver.js（不是手写演示数据）。
 * 产物：outputs/技能释放特效预览.html —— 单文件，双击即可离线运行。
 *
 * 做法：node 端跑 resolveElements 把 ResolvedEffect 序列化成 JSON 内嵌，
 * ui/cast_fx.js 源码原样内嵌后用 Blob URL 动态 import（file:// 下 ES module 会被拦）。
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { resolveElements } from '../src/element_resolver.js';
import { buildCastPlan, CATEGORY_NAME } from '../ui/cast_fx.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const castFxSrc = readFileSync(join(root, 'ui', 'cast_fx.js'), 'utf8');

/* ───────── 舞台：左下友方 3 人、右上敌方 3 人，斜向对峙（640×360 逻辑空间） ───────── */
const ALLY = [{ x: 150, y: 268 }, { x: 96, y: 226 }, { x: 212, y: 312 }];
const FOE = [{ x: 452, y: 132 }, { x: 512, y: 168 }, { x: 398, y: 96 }];

/* ───────── 演示卡矩阵：覆盖 5 元素 × 9 大类 × 4 位格 × 拓扑 ───────── */
const CARDS = [
    // —— 五元素单元素母题（各自的主色与运动学）——
    { g: '五元素', t: '炽刃', e: 'Ⅱ火 Ⅱ火', c: 'attack', f: '伤害', r: '优良', tm: '单体敌方' },
    { g: '五元素', t: '逐影', e: 'Ⅱ风 Ⅱ风', c: 'attack', f: '伤害', r: '优良', tm: '单体敌方' },
    { g: '五元素', t: '厚岳', e: 'Ⅱ土 Ⅱ土', c: 'attack', f: '伤害', r: '优良', tm: '单体敌方' },
    { g: '五元素', t: '霜痕', e: 'Ⅱ水 Ⅱ水', c: 'attack', f: '伤害', r: '优良', tm: '单体敌方' },
    { g: '五元素', t: '魇印', e: 'Ⅱ冥 Ⅱ冥', c: 'attack', f: '伤害', r: '优良', tm: '单体敌方' },

    // —— 双元素母题（九类形态）—— 2 槽位 = 优良品质
    { g: '双元素', t: '烈风', e: 'Ⅱ火 Ⅱ风', c: 'attack', f: '伤害', r: '优良', tm: '单体敌方' },
    { g: '双元素', t: '熔岳', e: 'Ⅱ火 Ⅱ土', c: 'attack', f: '伤害', r: '优良', tm: '单体敌方' },
    { g: '双元素', t: '蒸焰', e: 'Ⅱ火 Ⅱ水', c: 'attack', f: '伤害', r: '优良', tm: '3名敌方' },
    { g: '双元素', t: '灰烬', e: 'Ⅱ火 Ⅱ冥', c: 'attack', f: '伤害', r: '优良', tm: '单体敌方' },
    { g: '双元素', t: '砂行', e: 'Ⅱ风 Ⅱ土', c: 'attack', f: '伤害', r: '优良', tm: '单体敌方' },
    { g: '双元素', t: '霜暴（弹射）', e: 'Ⅱ风 Ⅱ水', c: 'attack', f: '伤害', r: '优良', tm: '3名敌方' },
    { g: '双元素', t: '幽影', e: 'Ⅱ风 Ⅱ冥', c: 'attack', f: '伤害', r: '优良', tm: '单体敌方' },
    { g: '双元素', t: '冰垒', e: 'Ⅱ土 Ⅱ水', c: 'attack', f: '伤害', r: '优良', tm: '单体敌方' },
    { g: '双元素', t: '墓岩', e: 'Ⅱ土 Ⅱ冥', c: 'passive', f: '功能', r: '优良' },
    { g: '双元素', t: '厚岳（反震）', e: 'Ⅱ土 Ⅱ土', c: 'passive', f: '功能', r: '优良' },
    { g: '双元素', t: '深潮', e: 'Ⅱ水 Ⅱ冥', c: 'attack', f: '伤害', r: '优良', tm: '单体敌方' },

    // —— 三 / 四元素（多目标拓扑）——
    { g: '三四元素', t: '雷焰霜行', e: 'Ⅲ火 Ⅲ风 Ⅲ水', c: 'attack', f: '伤害', r: '稀有', tm: '3名敌方' },
    { g: '三四元素', t: '熔冰天堑', e: 'Ⅲ火 Ⅲ土 Ⅲ水', c: 'attack', f: '伤害', r: '稀有', tm: '3名敌方' },
    { g: '三四元素', t: '霜暴回廊', e: 'Ⅲ风 Ⅲ水 Ⅲ水', c: 'attack', f: '伤害', r: '稀有', tm: '3名敌方' },
    { g: '三四元素', t: '冰岩守潮', e: 'Ⅳ土 Ⅳ土 Ⅳ水 Ⅳ水', c: 'action', f: '控制', r: '史诗', tm: '3名敌方', base: 'Ⅳ援护' },
    { g: '三四元素', t: '四象裂界', e: 'Ⅳ火 Ⅳ风 Ⅳ土 Ⅳ水', c: 'attack', f: '伤害', r: '史诗', tm: '全体敌方' },

    // —— 位格：领域 / 法则 / 权柄 ——
    { g: '位格', t: '凝霜领域', e: 'Ⅳ水 Ⅳ水 Ⅳ水 Ⅳ水', c: 'action', f: '控制', r: '史诗', tm: '全体敌方', base: 'Ⅳ预攻' },
    { g: '位格', t: '炽世领域', e: 'Ⅳ火 Ⅳ火 Ⅳ火 Ⅳ火', c: 'action', f: '伤害', r: '史诗', tm: '全体敌方' },
    { g: '位格', t: '万象风域', e: 'Ⅳ风 Ⅳ风 Ⅳ风 Ⅳ风', c: 'action', f: '增益', r: '史诗', tm: '全体敌方', base: 'Ⅳ迅捷' },
    { g: '位格', t: '炼狱法则', e: 'Ⅴ火 Ⅴ火 Ⅴ火 Ⅴ火 Ⅴ火', c: 'action', f: '伤害', r: '传说', tm: '全体敌方', p: '法则' },
    { g: '位格', t: '寒渊法则', e: 'Ⅴ水 Ⅴ水 Ⅴ水 Ⅴ水 Ⅴ水', c: 'action', f: '控制', r: '传说', tm: '全体敌方', p: '法则' },
    { g: '位格', t: '无光权柄', e: 'Ⅵ冥 Ⅵ冥 Ⅵ冥 Ⅵ冥 Ⅵ冥 Ⅵ冥', c: 'action', f: '减益', r: '神话', tm: '全体敌方', p: '权柄' },
    { g: '位格', t: '燎原权柄', e: 'Ⅵ火 Ⅵ火 Ⅵ火 Ⅵ火 Ⅵ火 Ⅵ火', c: 'action', f: '伤害', r: '神话', tm: '全体敌方', p: '权柄' },

    // —— 动作技能基础词条（五选一）——
    { g: '基础词条', t: '预攻', e: 'Ⅲ火 Ⅲ火 Ⅲ风', c: 'action', f: '增益', r: '稀有', tm: '单体友方', base: 'Ⅲ预攻', ally: true },
    { g: '基础词条', t: '援护', e: 'Ⅲ土 Ⅲ土 Ⅲ水', c: 'action', f: '增益', r: '稀有', tm: '单体友方', base: 'Ⅲ援护', ally: true },
    { g: '基础词条', t: '治疗', e: 'Ⅲ水 Ⅲ水 Ⅲ风', c: 'action', f: '治疗', r: '稀有', tm: '单体友方', base: 'Ⅲ治疗', ally: true },
    { g: '基础词条', t: '迅捷', e: 'Ⅲ风 Ⅲ风 Ⅲ土', c: 'action', f: '增益', r: '稀有', tm: '单体友方', base: 'Ⅲ迅捷', ally: true },
    { g: '基础词条', t: '招架', e: 'Ⅲ土 Ⅲ水 Ⅲ土', c: 'action', f: '增益', r: '稀有', tm: '单体友方', base: 'Ⅲ招架', ally: true },

    // —— 同组合不同等级（验证「形态不变、量级变」）——
    { g: '量级对比', t: '霜暴回廊 Ⅰ', e: 'Ⅰ风 Ⅰ水 Ⅰ水', c: 'attack', f: '伤害', r: '稀有', tm: '3名敌方' },
    { g: '量级对比', t: '霜暴回廊 Ⅵ', e: 'Ⅵ风 Ⅵ水 Ⅵ水', c: 'attack', f: '伤害', r: '稀有', tm: '3名敌方' },

    // —— 敌方施法（同源，验证不另起一套）——
    { g: '敌方', t: '敌·炽风连斩', e: 'Ⅲ火 Ⅲ火 Ⅲ风', c: 'attack', f: '伤害', r: '稀有', tm: '单体敌方', foe: true },
    { g: '敌方', t: '敌·山海镇界', e: 'Ⅲ土 Ⅲ土 Ⅲ土', c: 'action', f: '控制', r: '稀有', tm: '3名敌方', foe: true },
];

const ATTR = { 火: '力量', 风: '敏捷', 土: '体质', 水: '智力', 冥: '精神' };

const out = [];
const skipped = [];
for (const c of CARDS) {
    const first = c.e.trim().match(/[火风土水冥]/)[0];
    try {
        const resolved = resolveElements({
            elements: c.e,
            rarity: c.r,
            carrier: c.c,
            coreFunction: c.f,
            attribute: ATTR[first],
            targetMode: c.tm || '自身',
            promotion: c.p || null,
        });
        const from = c.foe ? FOE[0] : ALLY[0];
        const targets = c.ally ? [ALLY[1], ALLY[2]] : (c.foe ? ALLY : FOE);
        const plan = buildCastPlan(resolved, {
            actorId: c.foe ? 'e0' : 'a0', round: 1,
            side: c.foe ? 'foe' : 'ally',
            from, targets, baseEntry: c.base, px: 3, stage: { w: 640, h: 360 },
        });
        out.push({
            id: out.length, group: c.g, title: c.t, elements: c.e, rarity: c.r,
            carrier: c.c, coreFunction: c.f, targetMode: c.tm || '自身', base: c.base || '',
            foe: !!c.foe, ally: !!c.ally, from, targets,
            resolved,
            meta: {
                element: plan.element, category: plan.category, aux: plan.aux,
                rank: plan.rank, tier: plan.tier, levelSum: plan.levelSum,
                particleCount: plan.particleCount, bodySize: +plan.bodySize.toFixed(2),
                trailLen: plan.trailLen, satellites: plan.satellites.length,
                paths: plan.paths.map(p => p.kind), duration: plan.duration,
                bounce: plan.bounce, zone: plan.zone,
            },
        });
    } catch (err) {
        skipped.push(`${c.t}（${c.e}）：${err.message}`);
    }
}

if (skipped.length) {
    console.log('跳过的卡：');
    skipped.forEach(s => console.log('  - ' + s));
}
console.log(`生成 ${out.length} 张演示卡`);
const cats = new Set(out.flatMap(o => [o.meta.category, ...o.meta.aux]));
const els = new Set(out.map(o => o.meta.element));
const ranks = new Set(out.map(o => o.meta.rank).filter(Boolean));
console.log(`大类 ${cats.size}/9：${[...cats].map(c => CATEGORY_NAME[c]).join(' ')}`);
console.log(`元素 ${els.size}/5：${[...els].join(' ')}`);
console.log(`位格 ${ranks.size}/3：${[...ranks].join(' ')}`);

/* ───────── 生成 HTML ───────── */
const dataJson = JSON.stringify({ cards: out, ally: ALLY, foe: FOE })
    .replace(/</g, '\\u003c').replace(/>/g, '\\u003e');

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>技能释放特效预览</title>
<style>
:root{
  --bg:#0d101a; --panel:#1d2130; --panel2:#121620; --gold:#ffebbe; --line:#b99a5e45;
  --text:#d9c8ab; --dim:#8b8272; --accent:#ffdc95;
}
*{box-sizing:border-box}
html,body{margin:0;height:100%;background:var(--bg);color:var(--text);font:13px/1.6 system-ui,"Microsoft YaHei",sans-serif}
#app{display:grid;grid-template-columns:210px minmax(0,1fr) 280px;height:100vh;gap:0}
aside{overflow:auto;padding:10px;background:linear-gradient(180deg,var(--panel),var(--panel2));border-right:1px solid var(--line)}
aside:last-child{border-right:0;border-left:1px solid var(--line)}
h1{font:700 15px Georgia,serif;color:var(--gold);margin:0 0 8px;letter-spacing:.05em}
h2{font:700 12px Georgia,serif;color:var(--accent);margin:14px 0 6px;letter-spacing:.08em;
   border-bottom:1px solid var(--line);padding-bottom:3px}
h2:first-of-type{margin-top:0}
.gname{font:700 11px Georgia,serif;color:var(--dim);margin:10px 0 4px;letter-spacing:.1em}
.card{display:block;width:100%;text-align:left;margin:0 0 3px;padding:5px 7px;border-radius:5px;cursor:pointer;
  background:#161a26;color:var(--text);border:1px solid #2a3042;font:12px/1.35 system-ui}
.card:hover{border-color:#6b5a3a;background:#1b2030}
.card.on{border-color:var(--accent);background:#252a3a;color:var(--gold)}
.card .el{color:var(--dim);font-size:11px;display:block}
.card .tag{float:right;font-size:10px;color:var(--accent)}
main{display:flex;flex-direction:column;min-width:0;padding:10px;gap:8px}
#stageWrap{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;
  background:#080a12;border:1px solid var(--line);border-radius:8px;padding:6px;overflow:hidden}
#stage{image-rendering:pixelated;image-rendering:crisp-edges;
  border:1px solid #2a3042;border-radius:4px;background:#0b0d16;display:block}
#ctrl{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
#ctrl button,#ctrl label{background:#1b2030;color:var(--text);border:1px solid #3a4258;border-radius:5px;
  padding:5px 9px;font:12px system-ui;cursor:pointer}
#ctrl button:hover{border-color:var(--accent)}
#ctrl button.on{border-color:var(--accent);color:var(--gold);background:#252a3a}
#ctrl .sp{flex:1;min-width:120px}
#ctrl input[type=range]{width:100%;accent-color:#d8b56a}
#tl{position:relative;height:22px;background:#121620;border:1px solid var(--line);border-radius:5px;overflow:hidden}
#tl i{position:absolute;top:0;bottom:0;border-right:1px solid #ffffff22}
#tl span{position:absolute;top:2px;font-size:10px;color:#000;padding-left:4px;white-space:nowrap}
#tl b{position:absolute;top:0;bottom:0;width:2px;background:#fff;box-shadow:0 0 4px #fff}
.kv{display:grid;grid-template-columns:76px minmax(0,1fr);gap:2px 8px;font-size:12px}
.kv dt{color:var(--dim)}
.kv dd{margin:0;color:var(--text);overflow-wrap:anywhere}
.chip{display:inline-block;padding:0 6px;margin:0 3px 3px 0;border-radius:9px;border:1px solid #4a4436;
  font-size:11px;line-height:18px;color:var(--accent)}
.note{font-size:11px;color:var(--dim);line-height:1.5;margin:6px 0 0}
@media(max-width:1080px){
  #app{grid-template-columns:180px minmax(0,1fr);height:auto}
  aside:last-child{grid-column:1/-1;border-left:0;border-top:1px solid var(--line)}
  #stageWrap{min-height:300px}
}
@media(max-width:640px){
  #app{grid-template-columns:1fr}
  aside{border-right:0;border-bottom:1px solid var(--line);max-height:210px}
}
</style>
</head>
<body>
<div id="app">
  <aside id="cards"><h1>技能释放特效</h1><div id="cardList"></div></aside>
  <main>
    <div id="stageWrap"><canvas id="stage" width="214" height="120"></canvas></div>
    <div id="tl"></div>
    <div id="ctrl">
      <button id="play">暂停</button>
      <button id="loop" class="on">循环</button>
      <button data-sp="0.5">0.5×</button>
      <button data-sp="1" class="on">1×</button>
      <button data-sp="2">2×</button>
      <button id="light">特效 · 标准</button>
      <button id="tour">自动巡演</button>
      <label class="sp"><input id="seek" type="range" min="0" max="1000" value="0"></label>
      <button id="next">下一张 ›</button>
    </div>
  </main>
  <aside id="plan"></aside>
</div>

<script id="cast-fx-src" type="text/plain">${castFxSrc.replace(/<\/script/g, '<\\/script')}</script>
<script id="data" type="application/json">${dataJson}</script>
<script type="module">
const DATA = JSON.parse(document.getElementById('data').textContent);
const src = document.getElementById('cast-fx-src').textContent;
const fx = await import(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));

const W = 640, H = 360, PX = 3;
const cv = document.getElementById('stage');
cv.width = Math.ceil(W / PX); cv.height = Math.ceil(H / PX);
const g = cv.getContext('2d');

/* 整数倍放大：像素格必须落在整数 CSS 像素上，否则 pixelated 会不均匀。 */
function fit() {
  const wrap = document.getElementById('stageWrap');
  const availW = wrap.clientWidth - 16, availH = wrap.clientHeight - 16;
  const k = Math.max(1, Math.floor(Math.min(availW / cv.width, availH / cv.height)));
  cv.style.width = (cv.width * k) + 'px';
  cv.style.height = (cv.height * k) + 'px';
}
new ResizeObserver(fit).observe(document.getElementById('stageWrap'));
fit();

let card = DATA.cards[0], plan = null;
let t = 0, playing = true, loop = true, light = false, speed = 1, tour = false, last = performance.now();

/* ── 舞台：背景 + 透视地面 + 像素角色 ── */
const perspective = (p) => 0.72 + 0.46 * ((p.y - 90) / 230);
function drawUnit(g, p, friend, name) {
  const s = perspective(p), cx = Math.round(p.x / PX), cy = Math.round(p.y / PX);
  const h = Math.round(15 * s), w = Math.round(6 * s);
  g.fillStyle = 'rgba(3,4,10,.55)';
  g.beginPath(); g.ellipse(cx, cy + 1, w * 1.25, Math.max(1, Math.round(w * 0.36)), 0, 0, 7); g.fill();
  const body = friend ? '#3fbfa8' : '#c8573d';
  const head = friend ? '#bff5ea' : '#ffc9b4';
  g.fillStyle = friend ? '#1d5e54' : '#6e2a1d';
  g.fillRect(cx - w, cy - Math.round(h * 0.62), w * 2, Math.round(h * 0.62));
  g.fillStyle = body;
  g.fillRect(cx - w + 1, cy - Math.round(h * 0.62), w * 2 - 2, Math.round(h * 0.5));
  g.fillStyle = head;
  g.fillRect(cx - Math.round(w * 0.7), cy - h, Math.round(w * 1.4), Math.round(h * 0.38));
  g.fillStyle = friend ? '#0f3b35' : '#3d150e';
  g.fillRect(cx - Math.round(w * 0.7), cy - h, Math.round(w * 1.4), 2);
}
function drawStage(g, c) {
  const w = cv.width, h = cv.height;
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#131a2e'); sky.addColorStop(0.34, '#1a2540');
  sky.addColorStop(0.36, '#1f2b46'); sky.addColorStop(1, '#0f121c');
  g.fillStyle = sky; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#2b3a5c'; g.lineWidth = 1;
  for (let i = 0; i <= 8; i++) {
    const y = Math.round(h * (0.36 + 0.64 * (i / 8) ** 1.6));
    g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke();
  }
  for (let i = -6; i <= 6; i++) {
    g.beginPath(); g.moveTo(Math.round(w / 2 + i * 6), Math.round(h * 0.36)); g.lineTo(Math.round(w / 2 + i * 30), h); g.stroke();
  }
  g.strokeStyle = '#b99a5e55';
  g.beginPath(); g.ellipse(Math.round(w / 2), Math.round(h * 0.63), 74, 26, 0, 0, 7); g.stroke();
  g.beginPath(); g.ellipse(Math.round(w / 2), Math.round(h * 0.63), 52, 18, 0, 0, 7); g.stroke();
  const order = [...DATA.ally.map(p => ({ p, f: true })), ...DATA.foe.map(p => ({ p, f: false }))]
    .sort((a, b) => a.p.y - b.p.y);
  for (const u of order) drawUnit(g, u.p, u.f);
  g.fillStyle = '#8b8272'; g.font = '5px monospace';
  g.fillText('友方', 8, h - 5); g.fillText('敌方', w - 22, 9);
}

/* ── 选中一张卡 ── */
function select(i) {
  card = DATA.cards[i];
  plan = fx.buildCastPlan(card.resolved, {
    actorId: card.foe ? 'e0' : 'a0', round: 1,
    side: card.foe ? 'foe' : 'ally',
    from: card.from, targets: card.targets, baseEntry: card.base, px: PX, stage: { w: W, h: H },
  });
  t = 0; playing = true;
  document.querySelectorAll('.card').forEach((b, k) => b.classList.toggle('on', k === i));
  document.getElementById('play').textContent = '暂停';
  renderPlan();
}

/* ── 右侧：四层分解 ── */
const CAT = fx.CATEGORY_NAME;
function renderPlan() {
  const m = card.meta;
  const el = document.getElementById('plan');
  const chip = (s) => '<span class="chip">' + s + '</span>';
  el.innerHTML =
    '<h1>' + card.title + '</h1>' +
    '<p class="note" style="margin-top:0">' + card.elements + ' · ' + card.rarity + ' · ' + card.carrier + ' / ' + card.coreFunction + '</p>' +
    '<h2>元素层 · 材质与运动学</h2><dl class="kv">' +
    '<dt>主元素</dt><dd>' + chip(m.element) + '</dd>' +
    '<dt>运动学</dt><dd>' + ({ 火: '直线 · 末段加速', 风: '弧线 · 侧漂 · 残影', 土: '高抛物线 · 慢起快落', 水: '正弦蛇行', 冥: '断续瞬移' }[m.element]) + '</dd>' +
    '</dl>' +
    '<h2>大类层 · 形态与落点</h2><dl class="kv">' +
    '<dt>主章纹</dt><dd>' + chip(CAT[m.category]) + '</dd>' +
    '<dt>辅章纹</dt><dd>' + (m.aux.length ? m.aux.map(a => chip(CAT[a])).join('') : '<span class="note">无</span>') + '</dd>' +
    (card.base ? '<dt>基础词条</dt><dd>' + chip(card.base) + '</dd>' : '') +
    '</dl>' +
    '<h2>位格层 · 规模与调度</h2><dl class="kv">' +
    '<dt>位格</dt><dd>' + (m.rank ? chip(m.rank) : '<span class="note">无</span>') + '</dd>' +
    '<dt>外环</dt><dd>' + ({ 领域: '1 圈', 法则: '2 圈 + 规则线', 权柄: '3 圈 + 顿帧 + 震动' }[m.rank] || '无') + '</dd>' +
    '</dl>' +
    '<h2>量级层</h2><dl class="kv">' +
    '<dt>等级总和</dt><dd>' + m.levelSum + ' → L' + m.tier + ' 档</dd>' +
    '<dt>粒子数</dt><dd>' + m.particleCount + '</dd>' +
    '<dt>飞行体</dt><dd>×' + m.bodySize + '</dd>' +
    '<dt>拖尾采样</dt><dd>' + m.trailLen + '</dd>' +
    '<dt>元素卫星</dt><dd>' + m.satellites + ' 颗</dd>' +
    '</dl>' +
    '<h2>拓扑层 · 弹道</h2><dl class="kv">' +
    '<dt>弹道</dt><dd>' + m.paths.map(p => chip({ single: '单体', main: '主目标', split: '分裂', rise: '升空', dome: '穹顶散落', bounce: '折线弹射' }[p] || p)).join('') + '</dd>' +
    '<dt>目标</dt><dd>' + card.targetMode + '</dd>' +
    (m.bounce ? '<dt>弹射</dt><dd>' + m.bounce + ' 次</dd>' : '') +
    (m.zone ? '<dt>区域</dt><dd>落点留区域纹</dd>' : '') +
    '<dt>时长</dt><dd>' + m.duration + ' ms</dd>' +
    '</dl>' +
    '<h2>来源</h2><p class="note">全部字段由 <code>resolveElements()</code> 的 ResolvedEffect 推导，' +
    '本预览不含任何按卡牌下标的分支。特效画在 ' + cv.width + '×' + cv.height + ' 的低分辨率层再放大 ' + PX + ' 倍。</p>';
}

/* ── 时间轴 ── */
function drawTimeline() {
  const tl = document.getElementById('tl');
  const beats = [['起手', 0, 0.12], ['飞行', 0.12, 0.62], ['命中', 0.62, 0.80], ['余韵', 0.80, 1]];
  tl.innerHTML = beats.map(([n, a, b]) =>
    '<i style="left:' + a * 100 + '%;width:' + (b - a) * 100 + '%;background:' +
    ['#6b7fa8', '#b9a06a', '#c9705a', '#6a8f7f'][beats.findIndex(x => x[0] === n)] + '55"></i>' +
    '<span style="left:' + a * 100 + '%">' + n + '</span>').join('') +
    '<b style="left:' + t * 100 + '%"></b>';
}

/* ── 主循环 ── */
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(60, now - last); last = now;
  if (playing && t < 1) {
    t += dt * speed / (plan ? plan.duration : 1400);
    if (t >= 1) {
      if (tour) { select((card.id + 1) % DATA.cards.length); }
      else if (loop) t = 0;
      else { t = 1; playing = false; document.getElementById('play').textContent = '播放'; }
    }
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, cv.width, cv.height);
  drawStage(g, card);
  if (plan) fx.drawCast(g, plan, t, { light });
  g.setTransform(1, 0, 0, 1, 0, 0);
  drawTimeline();
  document.getElementById('seek').value = Math.round(t * 1000);
}

/* ── 卡片列表 ── */
const list = document.getElementById('cardList');
let curGroup = '';
DATA.cards.forEach((c, i) => {
  if (c.group !== curGroup) {
    curGroup = c.group;
    const h = document.createElement('div');
    h.className = 'gname'; h.textContent = curGroup;
    list.append(h);
  }
  const b = document.createElement('button');
  b.className = 'card';
  b.innerHTML = '<span class="tag">' + (c.meta.rank || CAT[c.meta.category]) + '</span>' + c.title +
    '<span class="el">' + c.elements + '</span>';
  b.onclick = () => { tour = false; document.getElementById('tour').classList.remove('on'); select(i); };
  list.append(b);
});

/* ── 控件 ── */
document.getElementById('play').onclick = (e) => {
  if (t >= 1) t = 0;
  playing = !playing;
  e.target.textContent = playing ? '暂停' : '播放';
};
document.getElementById('loop').onclick = (e) => { loop = !loop; e.target.classList.toggle('on', loop); };
document.getElementById('light').onclick = (e) => {
  light = !light; e.target.textContent = '特效 · ' + (light ? '精简' : '标准'); e.target.classList.toggle('on', light);
};
document.getElementById('tour').onclick = (e) => { tour = !tour; e.target.classList.toggle('on', tour); if (tour) { t = 1; } };
document.getElementById('next').onclick = () => select((card.id + 1) % DATA.cards.length);
document.querySelectorAll('[data-sp]').forEach(b => b.onclick = () => {
  speed = +b.dataset.sp;
  document.querySelectorAll('[data-sp]').forEach(x => x.classList.toggle('on', x === b));
});
document.getElementById('seek').oninput = (e) => {
  playing = false; t = +e.target.value / 1000;
  document.getElementById('play').textContent = '播放';
};
addEventListener('keydown', (e) => {
  if (e.code === 'Space') { e.preventDefault(); document.getElementById('play').click(); }
  if (e.key === 'l' || e.key === 'L') document.getElementById('light').click();
  if (e.key === 'n' || e.key === 'N') document.getElementById('next').click();
});

select(0);
requestAnimationFrame(frame);
window.__ready = true;
</script>
</body>
</html>
`;

mkdirSync(join(root, 'outputs'), { recursive: true });
const outPath = join(root, 'outputs', '技能释放特效预览.html');
writeFileSync(outPath, html, 'utf8');
console.log('已生成：' + outPath);
console.log('大小：' + (Buffer.byteLength(html) / 1024).toFixed(1) + ' KB');
