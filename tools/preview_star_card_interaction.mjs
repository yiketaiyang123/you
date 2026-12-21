/**
 * tools/preview_star_card_interaction.mjs
 * 生成「星纹技能牌交互试演」：交战界面 + 角色卡界面 + 星纹展示层。
 *
 * 只写 outputs/星纹技能牌交互试演.html，不修改插件 ui/*.js，也不覆盖
 * outputs/元素技能星纹试演.html（那份是星纹展示底稿/参考页）。
 *
 * 运行：node tools/preview_star_card_interaction.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STARCARDS, CARD_TYPE_LABELS } from './star_interaction_data.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (s) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[s]));
const scriptJson = (value) => JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

/* ---------- 星纹展示底稿的「展示层」裁剪版 ---------- */
const referenceHtml = read('outputs/元素技能星纹试演.html');

function buildDisplayDoc() {
    let doc = referenceHtml;
    const styleClose = '</style>';
    if (!doc.includes(styleClose)) throw new Error('参考页缺少 </style>');

    const displayCss = `
/* 交互试演：星纹展示层。只展示技能，不显示演示页导航。 */
aside{display:none!important}
header,footer{display:none!important}
main{display:block!important;width:100vw!important;max-width:none!important;height:100vh!important;min-height:0!important;margin:0!important}
section{display:grid!important;grid-template-rows:1fr!important;place-items:center!important;height:100vh!important;min-height:0!important;padding:0!important;margin:0!important;overflow:hidden!important}
#stage{width:100vw!important;height:88vh!important;min-height:0!important;padding:0!important;margin:0!important;display:grid!important;place-items:center!important}
html,body{width:100%!important;height:100%!important;overflow:hidden!important;background:#080b13!important}
#stars{position:absolute!important;inset:0!important}
`;
    doc = doc.replace(styleClose, () => displayCss + '\n</style>');

    const typeAnchor = 'let active=0,expanded=false;';
    if (!doc.includes(typeAnchor)) throw new Error('参考页缺少 active 状态锚点');
    doc = doc.replace(typeAnchor, () => typeAnchor + '\nconst STAR_TYPE_BY_TITLE=' + scriptJson(CARD_TYPE_LABELS) + ';');

    const oldKicker = '◇　A R C A N A　◇';
    if (!doc.includes(oldKicker)) throw new Error('参考页中找不到 ARCANA 顶标');
    // 原有位是单引号字符串的一部分；这里把 ◇ 与月牙留在原字符串，中间拼上卡牌类型。
    const newKicker = "◇　'+(STAR_TYPE_BY_TITLE[item.title] || 'A C T I O N')+'　◇";
    doc = doc.replace(oldKicker, () => newKicker);

    const listener = `
addEventListener('message', function (event) {
    var data = event.data || {};
    if (data.type === 'show-star') {
        var buttons = document.querySelectorAll('nav button');
        var i = Number(data.index);
        if (i >= 0 && i < buttons.length) buttons[i].click();
    }
});
addEventListener('keydown', function (event) {
    if (event.key === 'Escape') parent.postMessage({ type: 'star-close' }, '*');
});
parent.postMessage({ type: 'star-ready' }, '*');
`;
    const lastScript = doc.lastIndexOf('</script>');
    if (lastScript < 0) throw new Error('参考页缺少 script 结束标签');
    doc = doc.slice(0, lastScript) + listener + doc.slice(lastScript);
    return doc;
}

/* ---------- 交战场景背景 ---------- */
function arenaArtSvg() {
    const ring = '<g stroke="currentColor" fill="none"><circle r="96"/><circle r="89" stroke-dasharray="1 3" stroke-width="4"/><circle r="81"/><circle r="54"/>'
        + Array.from({ length: 12 }, (_, i) => `<path transform="rotate(${i * 30})" d="M0-94L5-71 0-54-5-71Z M-18-79L0-64 18-79"/>`).join('')
        + '<path d="M0-80L69 40H-69ZM0 80L69-40H-69Z"/></g>';
    const stars = Array.from({ length: 52 }, (_, i) => {
        const x = (i * 137.5 + 21) % 1200;
        const y = ((i * i * 31 + 17) % 250) + 5;
        const r = 0.45 + (i % 5) * 0.14;
        const o = 0.2 + (i % 7) * 0.08;
        return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(2)}" fill="#ffe8b5" opacity="${o.toFixed(2)}"/>`;
    }).join('');
    const spires = `<g fill="#080b15" opacity=".94">
      <path d="M85 315V198l12-17 10 12 13-52 12 52 10-13 13 17v120z"/>
      <path d="M195 315V224l9-14 8 11 9-36 9 36 10-8 11 16v86z"/>
      <path d="M985 315V234l9-12 7 9 12-45 12 45 9-13 11 17v80z"/>
      <path d="M1080 315V204l11-14 9 11 13-47 12 47 10-13 13 20v107z"/>
    </g>`;
    return `<svg viewBox="0 0 1200 420" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <radialGradient id="arenaSky" cx="50%" cy="62%" r="76%"><stop offset="0" stop-color="#493b5a"/><stop offset=".42" stop-color="#22283f"/><stop offset="1" stop-color="#080c17"/></radialGradient>
        <radialGradient id="floorGlow" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#e2c18c" stop-opacity=".22"/><stop offset=".62" stop-color="#b89a6b" stop-opacity=".06"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
        <linearGradient id="lowHaze" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#5a4e75" stop-opacity="0"/><stop offset="1" stop-color="#0a0c18" stop-opacity=".8"/></linearGradient>
      </defs>
      <rect width="1200" height="420" fill="url(#arenaSky)"/>
      ${stars}
      <path d="M0 250L118 192 204 228 310 158 412 220 518 182 636 216 760 142 852 198 964 164 1080 218 1200 170V420H0Z" fill="#1a2034" opacity=".8"/>
      <path d="M0 292L140 228 240 270 350 232 468 294 582 262 700 310 820 256 933 300 1046 250 1140 286 1200 260V420H0Z" fill="#12172a" opacity=".9"/>
      ${spires}
      <rect y="230" width="1200" height="190" fill="url(#lowHaze)"/>
      <g fill="none" stroke="#d8b77d" opacity=".25">
        <path d="M0 168Q600-70 1200 168" stroke-width="1.2"/>
        <path d="M0 196Q600-30 1200 196" stroke-width=".8"/>
        <path d="M0 224Q600 6 1200 224" stroke-width=".65" opacity=".7"/>
      </g>
      <g transform="translate(600 345) scale(3.75 .82)" color="#c8a66b" opacity=".66">${ring}</g>
      <ellipse cx="600" cy="345" rx="378" ry="94" fill="url(#floorGlow)"/>
    </svg>`;
}

function roleProfileHtml() {
    const attrs = [['力', 12], ['敏', 14], ['体', 11], ['智', 19], ['精', 16]];
    return '<aside class="profile-card">'
        + '<div class="profile-head"><div class="profile-ava" aria-hidden="true">林</div><div class="profile-name"><b>林言</b><span>人类 · Lv7 · 生命层级 未分层</span><em>演示角色</em></div></div>'
        + '<div><div class="prof-lb">资源</div><div class="prof-bars">'
        + '<div class="prof-bar"><b>HP</b><span class="bar hp"><i style="width:87%"></i></span><em>783 / 900</em></div>'
        + '<div class="prof-bar"><b>MP</b><span class="bar mp"><i style="width:59%"></i></span><em>530 / 900</em></div>'
        + '<div class="prof-bar"><b>SP</b><span class="bar sp"><i style="width:67%"></i></span><em>602 / 900</em></div>'
        + '</div></div>'
        + '<div><div class="prof-lb">属性</div><div class="attr-grid">' + attrs.map(([k, v]) => `<div class="attr-tile"><span>${k}</span><b>${v}</b></div>`).join('') + '</div></div>'
        + '<div class="profile-note">角色卡里的技能牌位：六张牌全部使用新的星纹卡面。点一张看文字明细，再点已选牌面进入星纹展示。</div>'
        + '</aside>';
}

const displayDoc = buildDisplayDoc();
const css = read('tools/star_interaction.css');
const uiJs = read('tools/star_interaction_ui.js');

const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>星纹技能牌 · 交互试演</title><style>${css}</style></head><body>
<div class="app">
  <header class="appbar">
    <div class="brand"><span class="brand-mark" aria-hidden="true">✧</span><div><b>星纹典藏</b><small>技能牌交互试演</small></div></div>
    <div class="app-tabs" id="appTabs" role="tablist" aria-label="试演界面">
      <button type="button" role="tab" data-view="battle" aria-selected="true">交战界面</button>
      <button type="button" role="tab" data-view="role" aria-selected="false">角色卡界面</button>
    </div>
    <div class="app-note">原型预览 · 尚未接入插件</div>
  </header>

  <section id="battleView" class="view battle-view" aria-label="交战界面">
    <div class="battle-toolbar">
      <div class="bt-brand"><i aria-hidden="true"></i>交战 · v7</div>
      <div class="bt-hint">点一张技能牌查看文字明细；选中后点目标施放。</div>
      <div class="bt-right"><button type="button" class="ghost-btn" id="battleReset">重新演练</button><span class="round-pill" id="roundPill">第 1 回合</span></div>
    </div>

    <div class="battlefield">
      <div class="arena-art">${arenaArtSvg()}</div>
      <div class="turn-badge"><b>第 1 回合</b><span>林言 · 你的行动</span></div>
      <div class="enemies" id="enemyRow"></div>
      <button type="button" class="hero-card" id="heroCard" aria-label="我方角色 林言，友方技能可点击此处施放">
        <span class="hero-ava" aria-hidden="true">林</span>
        <span class="hero-main">
          <span class="hero-top"><b>林言</b><em>Lv7 · 我方</em></span>
          <span class="hero-bar-row"><i>HP</i><span class="bar hp"><i id="heroHpBar"></i></span><span class="hero-num" id="heroHpNum"></span></span>
          <span class="hero-bar-row"><i>MP</i><span class="bar mp"><i id="heroMpBar"></i></span><span class="hero-num" id="heroMpNum"></span></span>
          <span class="hero-bar-row"><i>SP</i><span class="bar sp"><i id="heroSpBar"></i></span><span class="hero-num" id="heroSpNum"></span></span>
          <span class="hero-shield" id="heroShield"></span>
        </span>
        <span class="hero-no">我方</span>
      </button>
    </div>

    <div class="status-bar"><b>状态 · 林言</b><span id="battleLog">我方身上没有状态</span></div>

    <div class="dock">
      <div class="dock-head">
        <div class="dock-tabs" id="battleTabs" role="tablist" aria-label="技能牌类别">
          <button type="button" role="tab" data-battle-tab="attack" aria-selected="true">攻击技能 <em id="atkCount"></em></button>
          <button type="button" role="tab" data-battle-tab="action" aria-selected="false">动作技能 <em id="actCount"></em></button>
        </div>
        <div class="dock-hint" id="dockHint"></div>
      </div>
      <div class="dock-main">
        <div class="hand" id="battleHand" role="group" aria-label="技能手牌"></div>
        <aside class="detail-panel" id="battleDetail" aria-live="polite"></aside>
      </div>
    </div>

    <div class="battle-footer"><span class="floor-note">数值明细直接读取元素组合解析的 effectChain / ops。</span><span class="floor-note">点击已选牌面 → 星纹展示</span></div>
  </section>

  <section id="roleView" class="view role-view" aria-label="角色卡界面" hidden>
    <div class="role-shell">
      <div class="role-title-row">
        <div><small>角色卡 · 技能牌位</small><h1>林言</h1></div>
        <p>点牌面选中，再点一次进入星纹展示。</p>
      </div>
      <div class="role-layout">
        ${roleProfileHtml()}
        <section class="skills-panel" aria-label="角色技能牌">
          <div class="skills-head">
            <h2>技能牌位</h2><span class="cnt" id="roleCount"></span>
            <div class="role-filters" id="roleFilters" role="group" aria-label="筛选角色技能牌">
              <button type="button" data-role-filter="all" aria-pressed="true">全部</button>
              <button type="button" data-role-filter="attack" aria-pressed="false">攻击</button>
              <button type="button" data-role-filter="action" aria-pressed="false">动作</button>
            </div>
          </div>
          <div class="role-dock">
            <div class="role-hand" id="roleHand"></div>
            <aside class="detail-panel role-detail" id="roleDetail" aria-live="polite"></aside>
          </div>
        </section>
      </div>
    </div>
  </section>
</div>

<div class="star-modal" id="starModal" hidden role="dialog" aria-modal="true" aria-label="星纹展示">
  <div class="star-modal-inner">
    <section class="star-visual"><iframe id="starFrame" title="技能星纹展示"></iframe></section>
    <aside class="star-side">
      <div class="star-side-top"><button type="button" class="star-back" id="starBack">← 返回交战</button><span class="star-kicker">星纹展示<br>仅展示当前技能</span></div>
      <div class="star-side-body" id="starSideBody"></div>
      <div class="star-side-foot">内圈 · 元素章纹　　/　　外圈 · 效果词条功能章纹</div>
    </aside>
  </div>
</div>
<div id="toast" class="toast" role="status" aria-live="polite"></div>

<script id="star-card-data" type="application/json">${scriptJson(STARCARDS)}</script>
<script id="star-display-doc-data" type="application/json">${scriptJson(displayDoc)}</script>
<script>${uiJs}</script>
</body></html>`;

// 这个生成器做的是早先的「自定义整页外框」试演，布局已经不是插件对战布局。
// 现版本由 preview_star_plugin_interaction.mjs 生成；不要让旧生成器误覆盖。
if (!process.argv.includes('--legacy-mock-layout')) {
    throw new Error('这个旧版自定义布局生成器已退役。当前输出由 tools/preview_star_plugin_interaction.mjs 生成；如确需旧版请加 --legacy-mock-layout。');
}
const out = path.join(ROOT, 'outputs', '星纹技能牌交互试演.html');
fs.writeFileSync(out, html, 'utf8');
console.log(out);
