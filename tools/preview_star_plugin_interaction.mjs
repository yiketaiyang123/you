/**
 * tools/preview_star_plugin_interaction.mjs
 * 星纹技能牌交互试演（插件对战布局版）。
 *
 * 底稿：从当前插件 ui/battle_v7_page.js 的渲染结果截下来的 Shadow DOM 外壳
 * （tools/plugin_combat_snapshot.html），保留真实对战布局、场景、行动轴、
 * 敌方/我方芯片、状态栏、牌坞与底部控制条。
 * 只在这套布局里换：对战手牌 = 星纹卡面；右侧空区 = 选中牌文字明细；
 * 点击已选牌面 = 星纹展示层；角色页技能栏 = 同款星纹卡面。
 * 不改 ui/*.js，也不动 outputs/元素技能星纹试演.html。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STARCARDS, CARD_TYPE_LABELS } from './star_interaction_data.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const scriptJson = (value) => JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

/* ---------- 星纹展示底稿（沿用上一版：隐藏演示侧栏与导航，只留当前技能） ---------- */
const referenceHtml = read('outputs/元素技能星纹试演.html');

function buildDisplayDoc() {
    let doc = referenceHtml;
    if (!doc.includes('</style>')) throw new Error('参考页缺少 </style>');
    const displayCss = `
aside{display:none!important}
header,footer{display:none!important}
main{display:block!important;width:100vw!important;max-width:none!important;height:100vh!important;min-height:0!important;margin:0!important}
section{display:grid!important;grid-template-rows:1fr!important;place-items:center!important;height:100vh!important;min-height:0!important;padding:0!important;margin:0!important;overflow:hidden!important}
#stage{width:84vw!important;height:88vh!important;min-height:0!important;padding:0!important;margin:0 auto!important;display:grid!important;place-items:center!important}
html,body{width:100%!important;height:100%!important;overflow:hidden!important;background:#080b13!important}
#stars{position:absolute!important;inset:0!important}
`;
    doc = doc.replace('</style>', () => displayCss + '\n</style>');
    const typeAnchor = 'let active=0,expanded=false;';
    if (!doc.includes(typeAnchor)) throw new Error('参考页缺少 active 状态锚点');
    doc = doc.replace(typeAnchor, () => typeAnchor + '\nconst STAR_TYPE_BY_TITLE=' + scriptJson(CARD_TYPE_LABELS) + ';');
    const oldKicker = '◇　A R C A N A　◇';
    if (!doc.includes(oldKicker)) throw new Error('参考页中找不到 ARCANA 顶标');
    doc = doc.replace(oldKicker, () => "◇　'+(STAR_TYPE_BY_TITLE[item.title] || 'A C T I O N')+'　◇");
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
    return doc.slice(0, lastScript) + listener + doc.slice(lastScript);
}

/* ---------- 复用的星纹卡面/文字明细 CSS（只取与旧外框无关的段落） ---------- */
const baseStarCss = read('tools/star_interaction.css');
function sliceCss(startMarker, endMarker) {
    const a = baseStarCss.indexOf(startMarker);
    if (a < 0) throw new Error('CSS 找不到起点：' + startMarker);
    if (!endMarker) return baseStarCss.slice(a);
    const b = baseStarCss.indexOf(endMarker, a + startMarker.length);
    if (b < 0) throw new Error('CSS 找不到终点：' + endMarker);
    return baseStarCss.slice(a, b);
}
const faceCss = sliceCss('/* ------------------------------ 星纹卡面', '/* ------------------------------ 选中文字明细');
const detailCss = sliceCss('/* ------------------------------ 选中文字明细', '/* ------------------------------ 角色卡界面');
const modalCss = sliceCss('/* ------------------------------ 星纹展示层', '/* ------------------------------ 提示与响应式');
const toastCss = sliceCss('/* ------------------------------ 提示与响应式', '@media(max-width:1180px)');

/* ---------- 插件布局里追加的少量样式：尺寸、明细位置、目标高亮 ---------- */
const pluginCss = `
/* --- 插件对战布局内：手牌沿用原 v7c 槽宽，文字明细放进 dock 右侧空区 --- */
.vt-intro{display:none!important}
.dock-pool{gap:7px;align-items:center}
.dock-pool .star-card-btn{width:108px}
.dock .star-card{padding:12px}
.dock .star-card .sc-name{letter-spacing:1px}
.dock .star-card .sc-kicker{letter-spacing:.4px}
.dock-wrap{align-items:center}
.star-detail{
  flex:0 0 322px;min-width:230px;max-width:360px;align-self:stretch;max-height:178px;
  overflow-y:auto;border:1px solid rgba(201,162,39,.24);border-radius:8px;
  background:rgba(0,0,0,.26);padding:7px 10px 8px;box-shadow:inset 0 0 20px rgba(0,0,0,.28);
  scrollbar-width:thin;scrollbar-color:#6c5b48 transparent;
}
.star-detail::-webkit-scrollbar{width:5px}
.star-detail::-webkit-scrollbar-thumb{background:#5d4e3e;border-radius:4px}
.star-detail .sel-name{font-size:16px}
.star-detail .sel-top{margin-bottom:5px;gap:8px}
.star-detail .sel-type{min-width:52px;padding:1px 5px;font-size:9px}
.star-detail .sel-sub{font-size:10px}
.star-detail .sel-elements{margin:4px 0;gap:6px}
.star-detail .sel-k{font-size:9px;padding:0 5px}
.star-detail .el-line{font-size:11px;gap:4px}
.star-detail .sel-facts{font-size:9.5px;margin-bottom:3px}
.star-detail .chain-row{margin:4px 0;padding:3px 0 4px 8px}
.star-detail .chain-head b{font-size:12px}
.star-detail .chain-head em{font-size:9px}
.star-detail .tier{font-size:9px}
.star-detail .chain-sum{font-size:11px;line-height:1.45;margin:2px 0}
.star-detail .op-list{margin:2px 0;gap:1px}
.star-detail .op-list li{font-size:10.5px;line-height:1.4;gap:4px}
.star-detail .op-list b{min-width:54px}
.star-detail .chain-meta,.star-detail .chain-roll{font-size:9.5px;line-height:1.4;margin-top:1px}
.star-detail .detail-empty{font-size:11.5px;line-height:1.6;padding:2px}
.star-detail .detail-empty small{font-size:10px;margin-bottom:4px}
.star-detail .detail-empty .hint2{font-size:10px;margin-top:4px}

/* 交战页右框：只放技能重要信息（战斗面板不铺完整效果链）。 */
.brief-skill{font:11px/1.55 "Microsoft YaHei","PingFang SC",sans-serif;color:#c9beab}
.brief-name{font:700 17px/1.3 SimSun,"Songti SC",serif;letter-spacing:1px;color:#ffe8b6;margin:0 0 4px}
.brief-line{display:flex;align-items:baseline;gap:2px;flex-wrap:wrap;margin:1px 0}
.brief-line .bk{flex:0 0 auto;color:#d0af75;white-space:nowrap}
.brief-line .bv{min-width:0;color:#d8ccb8;overflow-wrap:anywhere}
.brief-effect{margin:0 0 3px;color:#ddd1bb;line-height:1.6;overflow-wrap:anywhere}
.brief-combo .bk{color:#a89982}
.brief-combo .bv{color:#aeb7c2}

/* 状态栏与目标高亮：沿用原 chip，只加轮廓 */
#foeChips .chip.star-targetable,#allyChips .chip.star-targetable{
  border-color:rgba(240,215,153,.88)!important;
  box-shadow:0 0 0 1px rgba(240,215,153,.22),0 0 24px -5px rgba(240,215,153,.62)!important;
}
#foeChips .chip.star-dead{opacity:.38;filter:grayscale(.8)}

/* 角色页技能栏：保持原角色页布局，只把物品栏的技能页签换成星纹卡面 */
.bag-g.cardgrid.star-skill-bag{grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:7px}
.star-skill-bag .star-card-btn{width:100%}
.star-skill-bag .star-card{padding:14px}
.star-skill-bag .star-card .sc-name{letter-spacing:2px}

@media(max-width:760px){
  .star-detail{flex-basis:210px;min-width:170px;max-width:230px}
  .dock-pool .star-card-btn{width:96px}
}
`;

/* ---------- 插件真实对战布局的外壳 ---------- */
const previewHtml = read('outputs/交战预览.html');
const previewStyle = previewHtml.match(/<style>([\s\S]*?)<\/style>/i)?.[1];
if (!previewStyle) throw new Error('读不到交战预览的外壳样式');
let previewHeader = previewHtml.match(/<header>[\s\S]*?<\/header>/i)?.[0];
if (!previewHeader) throw new Error('读不到交战预览的外壳顶栏');
previewHeader = previewHeader.replace('<option value="2">权柄</option>', '<option value="2" selected>权柄</option>');

const pluginShadowHtml = read('tools/plugin_combat_snapshot.html') + '\n<style>\n' + faceCss + '\n' + detailCss + '\n' + pluginCss + '\n</style>\n';
const displayDoc = buildDisplayDoc();
const uiJs = read('tools/star_plugin_ui.js');

const outerCss = previewStyle + '\n' + detailCss + '\n' + modalCss + '\n' + toastCss + '\n' +
    '#starToast{transition:opacity .2s,transform .2s}\n#starToast.show{opacity:1;transform:translate(-50%,0)}\n' +
    '.toast{opacity:0;transform:translate(-50%,16px);transition:opacity .2s,transform .2s}\n' +
    '@media(max-width:1024px){\n' +
    '  .star-modal-inner{grid-template-columns:1fr;grid-template-rows:minmax(0,52dvh) minmax(0,1fr);height:100dvh}\n' +
    '  .star-visual{min-height:0}\n' +
    '  .star-side{min-height:0;border-left:0;border-top:1px solid #514638;background:linear-gradient(180deg,#14161f,#0c0e16)}\n' +
    '  .star-side-body{min-height:0;overflow-y:auto}\n' +
    '}\n';

const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>星纹技能牌 · 交战预览</title><style>${outerCss}</style></head><body>
${previewHeader}
<main id="v7Host"></main>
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
<div id="starToast" class="toast" role="status" aria-live="polite"></div>
<script id="star-card-data" type="application/json">${scriptJson(STARCARDS)}</script>
<script id="star-display-doc-data" type="application/json">${scriptJson(displayDoc)}</script>
<script id="plugin-shadow-data" type="application/json">${scriptJson(pluginShadowHtml)}</script>
<script>${uiJs}</script>
</body></html>`;

const out = path.join(ROOT, 'outputs', '星纹技能牌交互试演.html');
fs.writeFileSync(out, html, 'utf8');
console.log(out);
