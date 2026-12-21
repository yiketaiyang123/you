/**
 * tools/preview_role_archive_star.mjs
 * 角色档案页 · 星纹技能牌交互版。
 *
 * 底稿：tools/role_archive_base.html（原 outputs/角色档案.html 的完整保存）。
 * 不改角色档案的页面结构，只在技能页签上叠加：
 *   - 与交战页同一套六张星纹卡，一排三张；
 *   - 选中后显示“技能梗概”浮层；左/中卡在右侧展开，最右列在左侧展开；
 *   - 再点已选牌面打开星纹展示。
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

const baseHtml = read('tools/role_archive_base.html');
if (!baseHtml.includes('wv-skillgrid') || !baseHtml.includes('角色档案')) throw new Error('角色档案底稿不是预期的角色档案页');
if (baseHtml.includes('star-role-grid')) throw new Error('角色档案底稿已包含星纹注入，不能重复叠加');

const referenceHtml = read('outputs/元素技能星纹试演.html');
function buildDisplayDoc() {
    let doc = referenceHtml;
    if (!doc.includes('</style>')) throw new Error('星纹底稿缺少 </style>');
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
    if (!doc.includes(typeAnchor)) throw new Error('星纹底稿缺少 active 状态锚点');
    doc = doc.replace(typeAnchor, () => typeAnchor + '\nconst STAR_TYPE_BY_TITLE=' + scriptJson(CARD_TYPE_LABELS) + ';');
    const oldKicker = '◇　A R C A N A　◇';
    if (!doc.includes(oldKicker)) throw new Error('星纹底稿找不到 ARCANA 顶标');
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
    if (lastScript < 0) throw new Error('星纹底稿缺少 script 结束标签');
    return doc.slice(0, lastScript) + listener + doc.slice(lastScript);
}

const baseStarCss = read('tools/star_interaction.css');
function sliceCss(startMarker, endMarker) {
    const a = baseStarCss.indexOf(startMarker);
    if (a < 0) throw new Error('CSS 找不到起点：' + startMarker);
    const b = baseStarCss.indexOf(endMarker, a + startMarker.length);
    if (b < 0) throw new Error('CSS 找不到终点：' + endMarker);
    return baseStarCss.slice(a, b);
}
const faceCss = sliceCss('/* ------------------------------ 星纹卡面', '/* ------------------------------ 选中文字明细');
const detailCss = sliceCss('/* ------------------------------ 选中文字明细', '/* ------------------------------ 角色卡界面');
const modalCss = sliceCss('/* ------------------------------ 星纹展示层', '/* ------------------------------ 提示与响应式');

/* 战斗页同款简短技能信息格式（技能梗概浮层里用）。 */
const briefCss = `
.brief-skill{font:11px/1.55 "Microsoft YaHei","PingFang SC",sans-serif;color:#c9beab}
.brief-name{font:700 17px/1.3 SimSun,"Songti SC",serif;letter-spacing:1px;color:#ffe8b6;margin:0 0 4px}
.brief-line{display:flex;align-items:baseline;gap:2px;flex-wrap:wrap;margin:1px 0}
.brief-line .bk{flex:0 0 auto;color:#d0af75;white-space:nowrap}
.brief-line .bv{min-width:0;color:#d8ccb8;overflow-wrap:anywhere}
.brief-effect{margin:0 0 3px;color:#ddd1bb;line-height:1.6;overflow-wrap:anywhere}
.brief-combo .bk{color:#a89982}
.brief-combo .bv{color:#aeb7c2}
`;

const roleCss = faceCss + '\n' + detailCss + '\n' + modalCss + '\n' + briefCss + `
/* ---------- 角色档案：技能牌位 / 一排三张 / 星纹展示层 ---------- */
.star-modal{z-index:1000}
.wv-root .wv-skillgrid.star-role-grid{
  display:grid!important;
  grid-template-columns:repeat(3,minmax(0,1fr))!important;
  gap:10px!important;
  padding-top:2px!important;
  align-content:start!important;
}
.wv-root .star-role-grid .star-card-btn{width:100%!important;min-width:0!important;max-width:none!important}
.wv-root .star-role-grid .star-card-btn[aria-pressed="true"] .star-card{box-shadow:0 0 0 2px #ffe2a1,0 0 34px color-mix(in srgb,var(--rune) 62%,transparent),0 20px 50px #000c}
.wv-root .star-role-grid .star-card-btn:focus-visible{outline:2px solid #ffe4a1;outline-offset:4px}
.star-role-empty{grid-column:1/-1;margin:0;padding:20px 8px;text-align:center;color:#857c70;font-size:12px}

/* 技能梗概浮层：放在被选卡牌右侧；最右列则改放左侧。 */
.star-role-pop{position:fixed;z-index:160;box-sizing:border-box;max-height:min(68vh,520px);overflow-y:auto;padding:11px 14px 10px;border:1px solid #6d583e;border-radius:10px;background:linear-gradient(160deg,#1d1b24,#0d0f17 78%);box-shadow:0 24px 60px #000d,0 0 32px #b88c4724;color:#d8ccb8;scrollbar-width:thin;scrollbar-color:#6b5a48 transparent}
.star-role-pop[hidden]{display:none}
.star-role-pop::before{content:"";position:absolute;top:22px;width:10px;height:10px;background:#191821;border-left:1px solid #6d583e;border-top:1px solid #6d583e;transform:rotate(-45deg)}
.star-role-pop.open-right::before{left:-6px}
.star-role-pop.open-left::before{right:-6px;transform:rotate(135deg)}
.role-pop-kicker{font:10px Georgia,"Microsoft YaHei";letter-spacing:2px;color:#b69b6b;padding-bottom:5px;margin-bottom:7px;border-bottom:1px solid #322a22}
.role-pop-body .brief-name{font-size:18px}
.role-pop-hint{margin-top:8px;padding-top:7px;border-top:1px solid #2d2832;font-size:10px;line-height:1.5;color:#8d806d}

@media(max-width:1024px){
  .star-modal-inner{grid-template-columns:1fr;grid-template-rows:minmax(0,52dvh) minmax(0,1fr);height:100dvh}
  .star-visual{min-height:0}
  .star-side{min-height:0;border-left:0;border-top:1px solid #514638;background:linear-gradient(180deg,#14161f,#0c0e16)}
  .star-side-body{min-height:0;overflow-y:auto}
}
@media(max-width:520px){
  .wv-root .wv-skillgrid.star-role-grid{gap:6px!important}
}
`;

const modalHtml = `
<div class="star-modal" id="starModal" hidden role="dialog" aria-modal="true" aria-label="星纹展示">
  <div class="star-modal-inner">
    <section class="star-visual"><iframe id="starFrame" title="技能星纹展示"></iframe></section>
    <aside class="star-side">
      <div class="star-side-top"><button type="button" class="star-back" id="starBack">← 返回角色档案</button><span class="star-kicker">星纹展示<br>仅展示当前技能</span></div>
      <div class="star-side-body" id="starSideBody"></div>
      <div class="star-side-foot">内圈 · 元素章纹　　/　　外圈 · 效果词条功能章纹</div>
    </aside>
  </div>
</div>
<div class="star-role-pop" id="starRolePopover" hidden role="region" aria-label="技能梗概"></div>`;

const displayDoc = buildDisplayDoc();
const uiJs = read('tools/star_role_archive_ui.js');
const html = baseHtml + '\n'
    + '<style id="star-role-style">\n' + roleCss + '\n</style>\n'
    + modalHtml + '\n'
    + '<script id="star-role-data" type="application/json">' + scriptJson(STARCARDS) + '</script>\n'
    + '<script id="star-role-display-doc" type="application/json">' + scriptJson(displayDoc) + '</script>\n'
    + '<script>\n' + uiJs + '\n</script>\n';
fs.writeFileSync(path.join(ROOT, 'outputs', '角色档案.html'), html, 'utf8');
console.log('wrote outputs/角色档案.html', Buffer.byteLength(html), 'bytes');
