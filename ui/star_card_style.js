/**
 * ui/star_card_style.js
 * 正式共享星纹样式字符串。
 *
 * STAR_CARD_CSS：从已定原型 tools/star_interaction.css 与
 * tools/preview_star_plugin_interaction.mjs 中抽出卡面 / 简明右框 / 完整数值链 /
 * 星纹展示层的已定视觉语言；不包含原型整页外框（appbar、battle/role 页面布局等），
 * 供 C（交战页 Shadow DOM）与 D（角色档案）注入。
 *
 * STAR_DISPLAY_CSS：展示 iframe 文档自身的基础与响应式样式（>1024 左右并排，
 * ≤1024 星纹在上、说明在下并在内部滚动）。
 *
 * 本文件只有字符串，不碰 DOM，不执行任何脚本。
 */

export const STAR_CARD_CSS = `
/* ------------------------------ 星纹卡面（沿用已定原型） ------------------------------ */
.star-card-btn,.star-card-btn *,.star-card,.star-card *,.brief-skill,.brief-skill *,
.star-detail-doc,.star-detail-doc *,.star-modal,.star-modal *{box-sizing:border-box}
.vr-crest{display:block;overflow:visible;pointer-events:none;width:100%;height:100%}
.star-card-btn{appearance:none;border:0;background:none;padding:0;margin:0;color:inherit;font:inherit;text-align:initial;cursor:pointer;flex:0 0 auto;width:146px;position:relative;display:block;border-radius:13px;transition:transform .18s ease}
.star-card-btn:hover{transform:translateY(-3px)}
.star-card-btn:focus-visible{outline:2px solid #ffe4a1;outline-offset:4px}
.star-card-btn.off,.star-card-btn[aria-disabled="true"]{opacity:.55;filter:grayscale(.35);cursor:not-allowed}
.star-card-btn.off:hover,.star-card-btn[aria-disabled="true"]:hover{transform:none}
.star-card-btn[aria-pressed="true"] .star-card{box-shadow:0 0 0 2px #ffe2a1,0 0 34px color-mix(in srgb,var(--rune) 62%,transparent),0 20px 50px #000c}
.star-card{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:space-evenly;overflow:hidden;width:100%;container-type:inline-size;aspect-ratio:.65;padding:16px;border-radius:13px;border:1px solid #f7daa2;outline:1px solid #d0b27d99;outline-offset:-7px;box-shadow:0 20px 50px #000c,0 0 40px color-mix(in srgb,var(--rune) 26%,transparent);background:radial-gradient(ellipse at 50% 34%,color-mix(in srgb,var(--rune) 24%,#101320),transparent 60%),linear-gradient(150deg,#2e2631,#101321 54%,#211c26)}
.star-card:after{content:"";position:absolute;inset:0;pointer-events:none;background:linear-gradient(115deg,transparent 38%,#fff9d726,transparent 58%);transform:translateX(-120%);animation:star-glint .9s .25s both}
.star-card .sc-crest{display:block;width:78%;height:auto;aspect-ratio:1;flex:0 0 auto}
.star-card .sc-crest .vr-crest{display:block;width:100%;height:100%}
.star-card .vr-spin{transform-origin:0 0;animation:vr-orbit 24s linear infinite}
.star-card .sc-crest--empty{display:grid;place-items:center;width:78%;aspect-ratio:1;flex:0 0 auto;border:1px dashed #5c4d3d;border-radius:50%;color:#8a7a5f}
.star-card .sc-empty-mark{font:28px SimSun,serif;line-height:1}
.star-card .sc-kicker{font:12px Georgia,"Microsoft YaHei",serif;letter-spacing:2px;color:#ebd5ac;white-space:nowrap;max-width:100%;line-height:1}
.star-card .sc-name{display:block;font:700 24px/1.2 SimSun,serif;letter-spacing:3px;color:#ffe8b6;white-space:nowrap;max-width:100%;text-align:center;overflow:hidden;text-overflow:ellipsis}
.star-card .sc-name.long{font-size:clamp(11px,6.8cqw,19px);letter-spacing:clamp(0px,.36cqw,1px)}
.star-card .sc-name.xlong{font-size:clamp(9px,5.2cqw,15px);letter-spacing:clamp(0px,.2cqw,.6px)}
.star-card .sc-insc{display:block;color:#ebd5ac;font:11px Georgia,"Microsoft YaHei";letter-spacing:2px;white-space:nowrap;max-width:100%;line-height:1.2;overflow:hidden;text-overflow:ellipsis}
.star-card .sc-warn{display:block;color:#f0b27a;font:10px Georgia,"Microsoft YaHei";letter-spacing:1px;white-space:nowrap;max-width:100%;line-height:1.2}
.star-card--passive,.star-card--production,.star-card--item{border-color:#c7b188;background:radial-gradient(ellipse at 50% 34%,color-mix(in srgb,var(--rune) 14%,#101320),transparent 60%),linear-gradient(150deg,#2a2832,#101321 54%,#1e1c25)}
.star-card--degraded{outline-style:dashed}
.star-card .vr-strip{position:static;top:auto;left:auto;display:flex;justify-content:center;align-items:center;width:100%;min-height:22px;flex-wrap:nowrap;white-space:nowrap;gap:clamp(0px,.7cqw,2px);line-height:1;height:auto}
.star-card .vr-strip span{display:flex;align-items:center;flex:0 0 auto;font:clamp(10px,4.65cqw,13px) Georgia;line-height:1;gap:1px;white-space:nowrap;min-width:0}
.star-card .vr-strip svg{display:block;width:clamp(14px,6.8cqw,19px);height:clamp(14px,6.8cqw,19px);max-width:none}
.star-card .vr-strip[data-n="5"]{gap:1px}
.star-card .vr-strip[data-n="5"] span{font-size:clamp(9px,4.1cqw,11px)}
.star-card .vr-strip[data-n="5"] svg{width:clamp(12.5px,5.6cqw,15px);height:clamp(12.5px,5.6cqw,15px)}
.star-card .vr-strip[data-n="6"]{gap:0}
.star-card .vr-strip[data-n="6"] span{font-size:clamp(8px,3.65cqw,10px)}
.star-card .vr-strip[data-n="6"] svg{width:clamp(10.5px,4.85cqw,13.5px);height:clamp(10.5px,4.85cqw,13.5px)}
@container (max-width:154px){
  .star-card .sc-insc{display:none}
}
@container (max-width:150px){
  .star-card{padding:12px}
  .star-card .sc-kicker{font-size:8px;letter-spacing:.6px}
  .star-card .sc-name{font-size:18px;letter-spacing:2px}
  .star-card .vr-strip span{gap:0}
  .star-card .vr-strip[data-n="5"] svg,.star-card .vr-strip[data-n="6"] svg{width:9.5px;height:9.5px}
  .star-card .vr-strip[data-n="5"] span,.star-card .vr-strip[data-n="6"] span{font-size:7.5px}
}
@container (max-width:112px){
  .star-card .vr-strip[data-n="4"] svg,.star-card .vr-strip[data-n="5"] svg,.star-card .vr-strip[data-n="6"] svg{width:7px;height:7px}
  .star-card .vr-strip[data-n="4"] span,.star-card .vr-strip[data-n="5"] span,.star-card .vr-strip[data-n="6"] span{font-size:6.5px}
}
@keyframes vr-orbit{to{transform:rotate(360deg)}}
@keyframes star-glint{to{transform:translateX(120%)}}

/* ------------------------------ 简明右框（交战右框 / 角色梗概） ------------------------------ */
.brief-skill{font:11px/1.55 "Microsoft YaHei","PingFang SC",sans-serif;color:#c9beab;min-width:0}
.brief-name{font:700 17px/1.3 SimSun,"Songti SC",serif;letter-spacing:1px;color:#ffe8b6;margin:0 0 4px;overflow-wrap:anywhere}
.brief-line{display:flex;align-items:baseline;gap:2px;flex-wrap:wrap;margin:1px 0}
.brief-line .bk{flex:0 0 auto;color:#d0af75;white-space:nowrap}
.brief-line .bv{min-width:0;color:#d8ccb8;overflow-wrap:anywhere}
.brief-effect{margin:0 0 3px;color:#ddd1bb;line-height:1.6;overflow-wrap:anywhere}
.brief-combo .bk{color:#a89982}
.brief-combo .bv{color:#aeb7c2}
.brief-rank .bk{color:#d0af75}
.brief-rank .bv{color:#e7d1a4}
.brief-degraded{margin:6px 0 0;padding-top:5px;border-top:1px dashed #4a3f4a;color:#e2ad79;font-size:10px;line-height:1.55;overflow-wrap:anywhere}
.brief-empty{padding:6px 3px;color:#b3a892}

/* ------------------------------ 完整星纹数值链（展示层右侧/下方） ------------------------------ */
.detail-empty{padding:6px 3px;color:#b3a892;font-size:13px;line-height:1.7}
.detail-empty small{display:block;margin-bottom:6px;color:#d9bd8a;letter-spacing:2px;font:11px Georgia,"Microsoft YaHei"}
.detail-empty p{margin:0}
.detail-empty .hint2{color:#7e7888;font-size:11px;margin-top:8px}
.detail-empty b{color:#f2d8a7;font-weight:600}
.sel-top{display:flex;gap:10px;align-items:flex-start;margin-bottom:8px}
.sel-type{flex:0 0 auto;min-width:60px;text-align:center;border:1px solid;border-radius:4px;padding:2px 6px;font:10px Georgia,"Microsoft YaHei";letter-spacing:1px;line-height:1.6}
.sel-type.atk{color:#ffb086;border-color:#b66041;background:#2a1b18}
.sel-type.act{color:#ffe0a1;border-color:#8a6d42;background:#211d17}
.sel-type.pas{color:#9fd7ff;border-color:#4f7391;background:#16202a}
.sel-title-wrap{min-width:0}
.sel-name{font:700 19px/1.3 SimSun,serif;color:#ffe8b6;letter-spacing:1px;overflow-wrap:anywhere}
.sel-sub{font-size:11px;color:#b3a28b;margin-top:2px;overflow-wrap:anywhere}
.sel-elements{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:7px 0}
.sel-k{font-size:10px;color:#9b8c75;border:1px solid #3b3541;border-radius:4px;padding:1px 7px;white-space:nowrap}
.el-line{display:flex;flex-wrap:wrap;gap:5px;align-items:center;font-size:12px;min-width:0}
.el-token{font-weight:600;white-space:nowrap}
.el-line .dot{font-style:normal;color:#665b4c}
.sel-facts{display:flex;flex-wrap:wrap;gap:2px 12px;font-size:10px;color:#8c8378;margin-bottom:6px}
.sel-facts span{overflow-wrap:anywhere}
.sel-chain{display:flex;flex-direction:column;gap:0}
.chain-row{border-left:2px solid #76614888;padding:5px 0 7px 10px;margin:7px 0}
.chain-head{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:baseline}
.tier{font:10px Georgia;color:#d9c69f;border:1px solid #6d5b45;border-radius:4px;padding:0 5px;line-height:1.55}
.chain-head b{font-size:13px;color:#ffe6b2;font-weight:600;letter-spacing:.5px;overflow-wrap:anywhere}
.chain-head em{font-style:normal;margin-left:auto;font-size:10px;color:#a39786;white-space:nowrap}
.chain-visual{margin-top:5px;font-size:11px;color:#a7b2bf;line-height:1.5;overflow-wrap:anywhere}
.chain-visual summary{color:#d8bf89;cursor:pointer}
.chain-visual p{margin:5px 0}
.chain-sum{margin:4px 0;color:#c4b7a2;font-size:12px;line-height:1.55;overflow-wrap:anywhere}
.op-list{list-style:none;margin:4px 0 3px;padding:0;display:flex;flex-direction:column;gap:2px}
.op-list li{display:flex;gap:7px;flex-wrap:wrap;font-size:11px;line-height:1.5}
.op-list b{color:#e7d1a4;font-weight:600;min-width:62px;overflow-wrap:anywhere}
.op-list span{color:#a7b2bf;overflow-wrap:anywhere}
.chain-meta{display:flex;flex-wrap:wrap;gap:2px 12px;font-size:10px;color:#8b8275;margin-top:2px}
.chain-roll{font-size:10px;color:#7f8796;margin-top:2px;line-height:1.45;overflow-wrap:anywhere}
.dim{color:#7e7888;font-size:12px;overflow-wrap:anywhere}
.detail-note{margin:6px 0;color:#a99f8f;font-size:11.5px;line-height:1.55;overflow-wrap:anywhere}
.detail-note.warn{color:#f0b27a}
.detail-section{margin-top:8px;border-top:1px solid #2a2633;padding-top:6px}
.detail-k{font-size:10px;color:#9b8c75;letter-spacing:1px;margin-bottom:3px}
.detail-lines{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:2px;font-size:11px;color:#c4b7a2;line-height:1.55}
.detail-lines li{overflow-wrap:anywhere}
.detail-desc{margin:0;color:#c4b7a2;font-size:12px;line-height:1.6;overflow-wrap:anywhere}
.detail-tags{display:flex;flex-wrap:wrap;gap:4px}
.detail-tag{border:1px solid #3b3541;border-radius:4px;padding:0 5px;font-size:10px;color:#b3a892;overflow-wrap:anywhere}
.detail-degraded .detail-lines{color:#e2ad79}
.star-detail-doc{min-width:0}

/* ------------------------------ 星纹展示层（宿主弹层） ------------------------------ */
.star-modal{position:fixed;inset:0;z-index:80;background:#080a12}
.star-modal[hidden]{display:none}
.star-modal-inner{display:grid;grid-template-columns:minmax(0,1fr) 390px;width:100vw;height:100vh;height:100dvh}
.star-visual{min-width:0;min-height:0;overflow:hidden;background:#080a12;position:relative}
.star-visual iframe{display:block;width:100%;height:100%;border:0;background:#080a12;pointer-events:none}
.star-side{min-width:0;min-height:0;display:flex;flex-direction:column;border-left:1px solid #514638;background:linear-gradient(150deg,#1b1924 0,#0e1018 68%,#090b12)}
.star-side-top{flex:0 0 auto;display:flex;align-items:center;gap:12px;padding:16px 18px 10px;border-bottom:1px solid #2f2a35}
.star-back{appearance:none;border:1px solid #6c573c;border-radius:5px;background:#14141b;color:#e0c694;padding:5px 10px;font-size:12px;cursor:pointer;white-space:nowrap}
.star-back:hover{border-color:#c09b60;color:#fff0ca}
.star-kicker{margin-left:auto;text-align:right;font:10px Georgia,"Microsoft YaHei";letter-spacing:2px;color:#918676;line-height:1.45}
.star-side-body{flex:1 1 auto;min-height:0;overflow-y:auto;padding:14px 20px 14px;scrollbar-width:thin;scrollbar-color:#6c5b48 transparent}
.star-side-body::-webkit-scrollbar{width:6px}
.star-side-body::-webkit-scrollbar-thumb{background:#5d4e3e;border-radius:4px}
.star-side-foot{flex:0 0 auto;border-top:1px solid #2d2832;padding:10px 20px;color:#7d756a;font-size:10px;letter-spacing:1px;line-height:1.55}
.star-side-body .sel-name{font-size:24px}
.star-side-body .sel-top{margin-bottom:10px}
.star-side-body .chain-row{padding-bottom:9px;margin:9px 0}
.star-side-body .chain-sum{font-size:12.5px}
.star-side-body .op-list li{font-size:11.5px}
@media(max-width:1024px){
  .star-modal-inner{grid-template-columns:1fr;grid-template-rows:minmax(0,52dvh) minmax(0,1fr);height:100dvh}
  .star-visual{min-height:0}
  .star-side{min-height:0;border-left:0;border-top:1px solid #514638;background:linear-gradient(180deg,#14161f,#0c0e16)}
  .star-side-body{min-height:0;overflow-y:auto}
}
@media(prefers-reduced-motion:reduce){
  .star-card:after{animation:none!important}
  .star-card .vr-spin{animation:none!important}
  .star-card-btn{transition:none!important}
}
`;

export const STAR_DISPLAY_CSS = `
*{box-sizing:border-box}
html,body{width:100%;height:100%;margin:0;overflow:hidden;color-scheme:dark;background:#080a12;color:#e9dfcc;font:14px/1.55 "Microsoft YaHei","PingFang SC",sans-serif}
.star-display-root{position:relative;width:100%;height:100%;min-height:0;overflow:hidden;background:radial-gradient(ellipse at 55% 0%,#141829 0,#090c14 48%,#07090f 100%)}
.star-display-main{display:grid;grid-template-columns:minmax(0,1fr) minmax(300px,390px);width:100%;height:100%;min-height:0}
.star-display-stage{position:relative;min-width:0;min-height:0;overflow:hidden;display:grid;place-items:center;padding:12px;background:radial-gradient(ellipse at 50% 42%,#171626 0,#0c0e17 58%,#080a10 100%)}
.star-stage-backdrop{position:absolute;inset:0;pointer-events:none;opacity:.6;background:
  radial-gradient(circle at 18% 22%,#ffe8b526 0 1px,transparent 2px),
  radial-gradient(circle at 72% 16%,#ffe8b51f 0 1px,transparent 2px),
  radial-gradient(circle at 38% 68%,#ffe8b51c 0 1px,transparent 2px),
  radial-gradient(circle at 84% 62%,#ffe8b524 0 1px,transparent 2px),
  radial-gradient(circle at 52% 34%,#ffe8b514 0 1.5px,transparent 2.5px)}
.star-display-stage-inner{position:relative;width:100%;height:100%;display:grid;place-items:center;min-width:0;min-height:0}
.star-art{position:relative;width:100%;height:100%;display:grid;place-items:center;min-width:0;min-height:0}
.star-mandala{position:absolute;inset:0;margin:auto;width:min(88%,68vh);height:min(88%,68vh);pointer-events:none}
.star-mandala .vr-mandala{width:100%;height:100%;display:block;overflow:visible;filter:drop-shadow(0 0 4px #e9bd8270);animation:vr-arrive .6s ease-out both}
.star-stage-card{position:relative;z-index:1;min-width:0}
.star-stage-card .star-card{width:min(260px,34vh);min-width:120px}
.star-stage-card .star-card .sc-name{font-size:clamp(16px,5.4cqw,24px)}
.star-display-detail{min-width:0;min-height:0;overflow-y:auto;padding:18px 20px 20px;border-left:1px solid #514638;background:linear-gradient(150deg,#1b1924 0,#0e1018 68%,#090b12);scrollbar-width:thin;scrollbar-color:#6c5b48 transparent}
.star-display-detail::-webkit-scrollbar{width:6px}
.star-display-detail::-webkit-scrollbar-thumb{background:#5d4e3e;border-radius:4px}
.star-display-detail .sel-name{font-size:24px}
.star-display-detail .sel-top{margin-bottom:10px}
.star-display-detail .chain-row{padding-bottom:9px;margin:9px 0}
.star-display-detail .chain-sum{font-size:12.5px}
.star-display-detail .op-list li{font-size:11.5px}
.star-display-empty{padding:18px;color:#b3a892;font-size:13px;line-height:1.7}
.vr-mandala{display:block;overflow:visible;pointer-events:none;width:100%;height:100%}
.vr-spin,.vr-reverse,.vr-node,.vr-petal{transform-origin:0 0}
.vr-mandala .vr-spin{animation:vr-orbit 16s linear infinite}
.vr-reverse{animation:vr-orbit 19s linear infinite reverse}
.vr-node{animation:vr-open .5s cubic-bezier(.17,.82,.25,1.4) both}
.vr-petal{animation:vr-open .55s var(--delay) cubic-bezier(.17,.82,.25,1.25) both}
.vr-pair,.vr-resonance{transform-origin:0 0}
@keyframes vr-orbit{to{transform:rotate(360deg)}}
@keyframes vr-arrive{from{opacity:0;transform:scale(.48) rotate(-24deg)}to{opacity:1;transform:scale(1)}}
@keyframes vr-open{from{opacity:0;transform:scale(.1)}to{opacity:1;transform:scale(1)}}
@keyframes star-glint{to{transform:translateX(120%)}}
@media(max-width:1024px){
  .star-display-main{grid-template-columns:1fr;grid-template-rows:minmax(0,52dvh) minmax(0,1fr)}
  .star-display-stage{padding:8px}
  .star-display-detail{border-left:0;border-top:1px solid #514638;background:linear-gradient(180deg,#14161f,#0c0e16)}
  .star-stage-card .star-card{width:min(176px,26vh);min-width:96px}
  .star-mandala{width:min(86%,42dvh);height:min(86%,42dvh)}
  .star-display-detail .sel-name{font-size:20px}
}
@media(prefers-reduced-motion:reduce){
  .star-mandala .vr-mandala,.vr-mandala .vr-spin,.vr-reverse,.vr-node,.vr-petal,.star-card:after,.star-card .vr-spin{animation:none!important}
}
`;

export default { STAR_CARD_CSS, STAR_DISPLAY_CSS };
