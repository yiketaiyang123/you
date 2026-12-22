import {previewGear} from '../src/gear_combat.js';
import {describeElementStatus} from '../src/resolved_effect.js';
import {clusterInfo,resolveCardEffect} from '../src/combat-v7.js';
import {editLook} from './battle_looks.js';
import { mountWorld } from './battle_world.js';
import { createCuePlayer } from './battle_cue_player.js';
import { arenaArt, avatarState, effectStep, feedback, flight, light, modeIndex, opening, outcome, recoil, reduced, school, setMode, theatreCSS } from './battle_theatre.js';
import { realmKind, regalia, renderRealms, realmCSS } from './battle_realms.js';
/**
 * ui/battle_v7_page.js — 真实战斗页（v7）
 * ============================================================================
 * 数据来自 ctx.combatV7（core/combat_link.js → src/combat-v7.js）。
 * 视觉 CSS 直接从已定稿的 battle_v7.html 抽出来，在 Shadow DOM 内隔离，避免
 * 污染插件其他页面。此页只负责显示和把点击交给引擎；伤害/命中/状态都由引擎算。
 *
 * 关键口径：
 *  1. 引擎一次性算完，UI 只能「回放」。所以每次行动前先给引擎状态拍快照
 *     （U.view），演出期间页面只读这份快照，按 st.events 逐条推进血量；
 *     演出结束后丢掉快照，回到真实状态。任何漂移都不会留下。
 *  2. 战报不是 st.lines 的纯文本，而是按事件逐条生成（主行 + 检定次行）。
 *  3. 新组件类名一律带 v7 前缀；不要用 v5 的 pc- / sk- / f- 短前缀。
 *  4. 战报必须挂在 .mid 内（.fieldlog 是 absolute，父级 .mid 才是 relative）。
 */

import { BATTLE_V7_CSS } from './battle_v7_style.js';
import {
    STAR_PANEL_CSS,
    battleStarModalHTML,
    buildBattleStarModels,
    findStarEntry,
    starDockButtonHTML,
    starBriefHTML,
    updateStarDockButtons,
    createStarPanel,
} from './battle_star_panel.js';
import { cardBack, backCSS } from './battle_card_back.js';
import { effectChainOf, effectSummaryOf, effectTitleOf, runes, crest, strip, inscription, mandala, burst, runeCSS } from './battle_runes.js';
import { battlePolish, impact } from './battle_polish.js';
import { LEXICON_BY_ID } from '../src/lexicon_data.js';
import { legalTargets, needsNeighbor, chooseRealm, cardsOf, actionAffix } from '../src/combat-v7.js';

const FRONT_LIMIT = 3;
const LOG_MAX = 160;
const INSTANT_EVENTS = { round: 1, aura: 1, 'aura-end': 1, over: 1, none: 1 };

const V7_EXTRA_CSS = `
.sky-more,.speed-cycle{display:none}
  :host{display:flex;flex-direction:column;height:100%;min-height:0;color:#e8dfcc;background:#0f0d0a;
    --bg:#0f0d0a;--panel:#1b1712;--panel2:#241e17;--line:#332a20;--line2:#42382a;
    --ink:#e8dfcc;--sub:#9a8e78;--dim:#6f6555;--gold:#c9a227;--gold2:#e6c65c;--golddim:#8a6a24;
    --hp:#8fbf77;--mp:#7ba7d4;--sp:#c9a227;--bad:#c0503f;
    --f-head:Georgia,"Songti SC","Noto Serif SC","Source Han Serif SC",serif;
    --f-ui:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif}
  #app{flex:1 1 auto;height:100%;min-height:0;display:flex;flex-direction:column;
    background:radial-gradient(1000px 560px at 50% -12%,#2b2419 0%,transparent 68%),#0f0d0a;
    color:var(--ink);font-family:var(--f-ui)}
  #v7-root{display:flex;flex-direction:column;height:100%;min-height:0;flex:1 1 auto}
  .stage{flex:1 1 auto;min-height:0}
  .prep,.btl,.chr{height:100%;min-height:0}
  /* 箭头要压在我方/敌方头像之上，但仍在战报与回合角标之下 */
  #arrowLayer{z-index:7}
  #floatLayer{position:fixed;inset:0;z-index:70;pointer-events:none}
  /* .mini 在样式表里是「小卡牌」的类，不能拿来当战报行修饰类 */
  .flrow.v7mini{font-size:8.5px;opacity:.86}
  .flrow.v7mini .fval{font-size:9px}
  .chip.cur{outline:1px solid rgba(230,198,92,.85);box-shadow:0 0 0 2px rgba(201,162,39,.2)}
  .chip.dead{opacity:.35}
  .chip.ff{outline:1px dashed rgba(192,80,63,.9)}
  .chip.pick{cursor:crosshair;box-shadow:0 0 0 2px rgba(230,198,92,.55),0 0 16px rgba(201,162,39,.25)}
  .chip.sup{outline:1px dashed rgba(120,168,196,.9)}
  .chip .av.on{box-shadow:0 0 0 2px rgba(230,198,92,.75),0 0 16px rgba(201,162,39,.4)}
  .v7c.on{outline:1px solid #f0d98d}
  .v7c.off{opacity:.4;filter:grayscale(.6)}
  .dock-empty,.cl-dim{font-size:10px;color:#8f846f}
  .v7-note{font-size:9px;color:#8f846f;line-height:1.7}
  /* ---------- 元素组合牌面 ---------- */
  .field.spell-open .arena{right:32%;transition:right .28s ease-out}
  .field.spell-open .fieldlog{opacity:0;pointer-events:none}
  .combat-spell{position:absolute;right:10px;top:10px;bottom:10px;width:32%;min-width:210px;max-width:360px;z-index:18;
    display:flex;flex-direction:column;gap:8px;padding:12px 12px 10px;border:1px solid color-mix(in srgb,var(--spell) 52%,transparent);
    border-radius:10px;background:linear-gradient(180deg,rgba(10,13,25,.94),rgba(8,9,17,.82));
    box-shadow:0 0 24px color-mix(in srgb,var(--spell) 20%,transparent),inset 0 0 24px rgba(255,255,255,.025);
    backdrop-filter:blur(8px);overflow:hidden;animation:v7-spell-panel .35s ease-out both}
  .combat-spell[hidden]{display:none}
  .combat-spell-head{display:flex;align-items:baseline;gap:7px;border-bottom:1px solid rgba(255,255,255,.1);padding-bottom:7px}
  .combat-spell-head b{font:600 13px var(--f-head);color:#f7e7bf;letter-spacing:.08em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .combat-spell-head span{margin-left:auto;font-size:8px;color:var(--spell);white-space:nowrap}
  .combat-spell-sub{font-size:8px;line-height:1.6;color:#9eabc1}
  .combat-spell-elements{display:flex;flex-wrap:wrap;gap:5px}
  .combat-spell-elements span{display:inline-flex;align-items:center;gap:4px;padding:3px 7px;border-radius:999px;color:var(--elc);
    border:1px solid color-mix(in srgb,var(--elc) 72%,transparent);background:color-mix(in srgb,var(--elc) 12%,transparent);font-size:9px}
  .combat-spell-elements i{font-style:normal;font-family:var(--f-head);font-size:12px}
  .combat-spell-chain{display:flex;flex-direction:column;gap:6px;overflow:auto;padding-right:2px}
  .combat-spell-chain article{position:relative;padding:7px 8px 7px 11px;border-left:2px solid var(--elc);background:rgba(255,255,255,.035);border-radius:0 6px 6px 0}
  .combat-spell-chain article.active{background:color-mix(in srgb,var(--elc) 16%,rgba(255,255,255,.04));box-shadow:0 0 16px color-mix(in srgb,var(--elc) 24%,transparent);animation:v7-effect-focus .55s ease-out both}
  .combat-spell-chain article:before{content:"";position:absolute;left:-5px;top:10px;width:6px;height:6px;border-radius:50%;background:var(--elc);box-shadow:0 0 8px var(--elc)}
  .combat-spell-chain b{display:block;color:#f1e2bd;font-size:9.5px;font-weight:600}
  .combat-spell-chain small{display:block;color:var(--elc);font-size:7.5px;margin-top:2px}
  .combat-spell-chain p{margin:3px 0 0;color:#aab3c5;font-size:8px;line-height:1.55}
  .spell-preview-modal{position:fixed;inset:0;z-index:95;display:grid;place-items:center;padding:20px;background:rgba(4,6,14,.86);backdrop-filter:blur(10px);animation:v7-spell-fade .24s ease-out both}
  .spell-preview-shell{width:min(980px,96vw);height:min(700px,90vh);display:grid;grid-template-columns:minmax(0,1fr) minmax(280px,360px);overflow:hidden;border:1px solid rgba(228,194,126,.38);border-radius:14px;background:radial-gradient(circle at 28% 48%,rgba(46,91,116,.23),transparent 49%),#0a0e1b;box-shadow:0 28px 90px rgba(0,0,0,.75),0 0 44px color-mix(in srgb,var(--spell) 24%,transparent)}
  .spell-preview-art{position:relative;display:grid;place-items:center;min-width:0;overflow:hidden;background:radial-gradient(circle at 50% 50%,color-mix(in srgb,var(--spell) 18%,transparent),transparent 56%)}
  .spell-preview-art:before{content:"";position:absolute;inset:7%;border:1px solid color-mix(in srgb,var(--spell) 55%,transparent);border-radius:50%;box-shadow:0 0 30px color-mix(in srgb,var(--spell) 24%,transparent),inset 0 0 28px rgba(255,255,255,.03);animation:vr-orbit 28s linear infinite}
  .spell-preview-art .sp-altar{position:absolute;inset:5%;display:grid;place-items:center;color:var(--spell)}
  .spell-preview-art .vr-mandala{width:min(92%,70vh);height:min(92%,70vh);filter:drop-shadow(0 0 10px color-mix(in srgb,var(--spell) 55%,transparent))}
  .spell-preview-card{position:relative;width:180px;height:262px;z-index:2;border:1px solid rgba(245,214,154,.8);border-radius:10px;background:radial-gradient(ellipse at 50% 26%,color-mix(in srgb,var(--spell) 29%,transparent),transparent 56%),linear-gradient(155deg,#242238,#0c101b 64%,#201d2c);box-shadow:0 20px 40px rgba(0,0,0,.72),0 0 24px color-mix(in srgb,var(--spell) 32%,transparent);display:flex;flex-direction:column;align-items:center;padding:20px 10px 11px;animation:v7-spell-card .55s cubic-bezier(.16,.9,.3,1.1) both}
  .spell-preview-card .sp-kicker{font:10px Georgia;letter-spacing:.26em;color:#ecd9a9}
  .spell-preview-card .sp-sig{width:118px;height:118px;margin:8px 0 4px}
  .spell-preview-card .sp-sig .vr-crest{width:100%;height:100%}
  .spell-preview-card .sp-name{font:18px var(--f-head);color:#f2ddb0;letter-spacing:.12em;white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}
  .spell-preview-card .sp-strip{display:flex;justify-content:center;gap:8px;height:25px;margin-top:9px}
  .spell-preview-card .sp-strip span{display:flex;align-items:center;color:var(--elc);font:11px Georgia}
  .spell-preview-card .sp-strip svg{width:17px;height:17px;margin-right:2px}
  .spell-preview-card .sp-foot{margin-top:auto;color:#dec994;font-size:8px;letter-spacing:.12em}
  .spell-preview-info{display:flex;flex-direction:column;min-width:0;padding:28px 24px 22px;background:linear-gradient(180deg,rgba(19,18,31,.96),rgba(8,10,19,.98));border-left:1px solid rgba(225,198,143,.22)}
  .spell-preview-info header{display:flex;align-items:flex-start;gap:9px;margin-bottom:17px}
  .spell-preview-info header b{font:20px var(--f-head);letter-spacing:.12em;color:#f2e1ba;flex:1;min-width:0}
  .spell-preview-info header span{font-size:8px;color:#9ea5b7;letter-spacing:.12em;white-space:nowrap}
  .spell-preview-info .combat-spell{position:static;display:flex;min-width:0;max-width:none;width:auto;flex:1;padding:0;border:0;background:none;box-shadow:none;backdrop-filter:none;animation:none}
  .spell-preview-info .combat-spell-head{display:none}
  .spell-preview-actions{display:flex;gap:8px;margin-top:16px}
  .spell-preview-actions button{height:38px;flex:1;border-radius:7px;font-size:10px;letter-spacing:.12em;border:1px solid rgba(229,194,122,.36);color:#e9d39e;background:rgba(229,194,122,.08)}
  .spell-preview-actions button.primary{color:#17120b;background:linear-gradient(180deg,#f0d690,#c69b48);border-color:#f5dda0;font-weight:600}
  .spell-preview-close{position:absolute;right:13px;top:12px;width:26px;height:26px;border-radius:50%;color:#d8c596;border:1px solid rgba(255,255,255,.18);z-index:3}
  @keyframes v7-spell-panel{from{opacity:0;transform:translateX(20px)}to{opacity:1;transform:none}}
  @keyframes v7-spell-fade{from{opacity:0}to{opacity:1}}
  @keyframes v7-spell-card{from{opacity:0;transform:translateY(18px) scale(.84) rotate(-3deg)}to{opacity:1;transform:none}}
  @keyframes v7-effect-focus{0%{transform:translateX(7px);filter:brightness(1.8)}100%{transform:none;filter:none}}
  @media (max-width:860px){
    .btl{height:100%!important;min-height:0;padding-bottom:8px}
    .chr{min-height:0}
    .spell-preview-modal{padding:7px;overflow:auto;place-items:start center}
    .spell-preview-shell{width:100%;height:auto;min-height:calc(100dvh - 14px);grid-template-columns:1fr;grid-template-rows:minmax(380px,54vh) auto}
    .spell-preview-art{min-height:380px}
    .spell-preview-art .vr-mandala{width:min(90vw,52vh);height:min(90vw,52vh)}
    .spell-preview-info{padding:18px 16px 16px;border-left:0;border-top:1px solid rgba(225,198,143,.22)}
    .spell-preview-info header{margin-bottom:10px}
    .spell-preview-info header b{font-size:17px}
    .combat-spell{right:5px;left:5px;top:auto;bottom:5px;width:auto;max-width:none;min-width:0;max-height:42%;padding:9px}
    .field.spell-open .arena{height:58%;top:0;bottom:auto}
    .field.spell-open .arena{right:0}
    .field.spell-open .cardwrap.in{transform:translate(-50%,-50%) scale(.66)}
    .field.spell-open .combat-spell{animation:v7-spell-panel .3s ease-out both}
  }
`;

let host = null;
let shadow = null;
let ctx = null;
let unbind = null;
let world=null,worldEnabled=false,storyWorld=false,labSession=null;
/** 星纹展示层控制器（懒挂载；随 host/shadow 或拆页一并销毁）。 */
let starPanel=null;
function clearWorld(){world?.dispose();world=null}
function syncWorld(st){
    const field=q('#field');
    if(!worldEnabled || !field || U.screen!=='btl')return false;
    try{
        if(!world){
            world=mountWorld(field,{
                paused:()=>U.paused||U.suspended||U.screen!=='btl',
                reduced:()=>U.detail===2||reduced(),speed:()=>U.speed||1,
                location:()=>stNow()?.lab?.scene||locationArt?.path||locationArt?.name||rawSignal()?.location||'',
            });
            if(!world)return false;
            q('#foeChips')?.replaceChildren();q('#allyChips')?.replaceChildren();
        }
        const picks=U.sel?.card && activeOf(st)?legalTargets(st,activeOf(st),U.sel.card):[];
        world.sync(st,new Set(picks.map(f=>f.id)),picks.map(f=>f.id));
        return true;
    }catch(err){
        console.warn('[WOA] 战场切回经典布局',err);clearWorld();worldEnabled=false;return false;
    }
}
let U = fresh();

function fresh() {
    return {
        screen: 'prep',        // prep | btl | char
        battleSeed: '',
        testAutoOpened: false,
        tab: 'atk',
        sel: null,
        cards: [],
        starModels: [],         // 当前牌坞的星纹映射（只用于当前数组定位；选中身份是 starId）
        // 演出
        busy: false,
        token: 0,
        speed: 1,
        detail: modeIndex(),
        introduced: false,
        paused: false,
        auto: false,
        view: null,            // 演出期间的显示快照；null = 读真实状态
        evCursor: 0,
        seq: 0,
        log: [],
        lastActorId: '',
        lastActorWasAI: false,
        chain: 0,
        // 交互态
        supportPick: '',
        charIdx: 0,
        bagTab: 'item',
        // 收尾
        aiTimer: null,
        finishTimer: null,
        suspended: false,      // 对战全屏层收起时为 true：冻结演出与 AI 计时
        finished: false,
        result: null,
        lastError: '',
        fx: { parts: [], tint: null, flash: null, running: false },
    };
}

/* ============================ 小工具 ============================ */

function esc(x) {
    return String(x == null ? '' : x)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function num(v, d = 0) { const n = Number(v); return Number.isFinite(n) ? n : d; }
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function roman(n) { return ['', 'Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ', 'Ⅶ', 'Ⅷ', 'Ⅸ'][clamp(Math.round(num(n, 1)), 0, 9)] || String(n); }
function stripTags(s) { return String(s || '').replace(/<[^>]+>/g, ''); }
function q(sel) { return shadow ? shadow.querySelector(sel) : null; }
function qa(sel) { return shadow ? Array.from(shadow.querySelectorAll(sel)) : []; }
function setText(sel, txt) { const el = q(sel); if (el) el.textContent = txt == null ? '' : String(txt); }
function setHTML(sel, html) { const el = q(sel); if (el) el.innerHTML = html == null ? '' : String(html); }
function ecOf(id) {
    const palette = ['201,162,39', '150,125,205', '120,168,196', '196,160,100', '140,184,148', '198,124,144'];
    let h = 0;
    for (const ch of String(id || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return palette[h % palette.length];
}
const QUALITY_RGB = {
    '神话': '220,180,90', '传说': '205,150,80', '史诗': '170,120,210',
    '稀有': '110,160,210', '优良': '127,185,138', '普通': '138,133,120',
};
function qcOf(card) {
    const qn = card && card.quality;
    return (qn && QUALITY_RGB[qn]) || '201,162,39';
}
function pct(cur, max) { return max > 0 ? clamp(Math.round(num(cur) / num(max) * 100), 0, 100) : 0; }

/* ============================ 状态读取 ============================ */

function stNow() {
    try { return ctx && ctx.combatV7 ? ctx.combatV7.state() : null; } catch (_) { return null; }
}
/** 页面当前该读哪份状态：演出中读快照，否则读真实状态。 */
function vst() { return U.view || stNow(); }

function findIn(st, id) {
    if (!st || !id) return null;
    return (st.allies || []).concat(st.enemies || []).find(f => f && (f.id === id || f.name === id)) || null;
}
function controllerOf(st) { return st?.test && st.lab?.manual ? activeOf(st) : heroOf(st); }
function heroOf(st) {
    if (!st) return null;
    return (st.allies || []).find(f => f && f.id === 'hero') || (st.allies || [])[0] || null;
}
function activeOf(st) {
    return st ? findIn(st, st.activeId) : null;
}
function orderIds(st) {
    return (st && Array.isArray(st.order) ? st.order : [])
        .map(x => (typeof x === 'string' ? x : (x && x.id) || '')).filter(Boolean);
}
function sideAlive(st, side) {
    const list = side === 'enemy' ? (st.enemies || []) : (st.allies || []);
    return list.filter(f => f && f.alive).slice().sort((a, b) => num(a.pos) - num(b.pos));
}
/** 单体/指向技能够得着谁：前 3 名存活（与引擎 legalTargets 同口径）。 */
function reachOf(st, side) { return sideAlive(st, side).slice(0, FRONT_LIMIT); }

/* ============================ 快照 ============================ */

function snapUnit(f) {
    return Object.assign({}, f, {
        hp: Object.assign({}, f.hp),
        mp: Object.assign({}, f.mp),
        sp: Object.assign({}, f.sp),
        attrs: Object.assign({}, f.attrs),
        status: (f.status || []).map(s => Object.assign({}, s)),
        slots: Object.assign({}, f.slots),
        cd: Object.assign({}, f.cd),
        uses: Object.assign({}, f.uses),
        lex: (f.lex || []).slice(),
        auraLex: (f.auraLex || []).map(x => Object.assign({}, x)),
    });
}
function snapState(st) {
    const allies = (st.allies || []).map(snapUnit);
    const enemies = (st.enemies || []).map(snapUnit);
    const byId = new Map(allies.concat(enemies).map(f => [f.id, f]));
    return Object.assign({}, st, {
        allies,
        enemies,
        order: (st.order || []).map(f => byId.get(f.id) || f),
        auras: (st.auras || []).map(a => Object.assign({}, a)),
        stat: Object.assign({}, st.stat),
        support: Object.assign({}, st.support || {}),
        events: [],
        lines: [],
    });
}
/** 演出收尾：把显示快照对齐到真实状态（只影响显示，不会留下漂移）。 */
function catchUp(v, post) {
    if (!v || !post) return;
    (post.allies || []).concat(post.enemies || []).forEach(p => {
        const f = findIn(v, p.id);
        if (!f) return;
        f.hp = Object.assign({}, p.hp);
        f.mp = Object.assign({}, p.mp);
        f.sp = Object.assign({}, p.sp);
        f.status = p.status;
        f.cd = Object.assign({}, p.cd);
        f.uses = Object.assign({}, p.uses);
        f.slots = Object.assign({}, p.slots);
        f.alive = p.alive;
        f.pos = p.pos;
        f.shield = p.shield;
        f.intent = p.intent;
        f.intentKind = p.intentKind;
        f.intentCard = p.intentCard;
    });
    v.auras = (post.auras || []).map(a => Object.assign({}, a));
    v.round = post.round;
    v.turnIndex = post.turnIndex;
    v.activeId = post.activeId;
    v.order = (post.order || []).map(f => findIn(v, f.id) || f);
    v.focusFire = post.focusFire;
    v.support = Object.assign({}, post.support || {});
    v.tactic = post.tactic;
    v.stat = Object.assign({}, post.stat);
    v.over = post.over;
    v.outcome = post.outcome;
}

/* ============================ 战报 ============================ */

function logPush(entry) {
    U.log.push(entry);
    if (U.log.length > LOG_MAX) U.log.splice(0, U.log.length - LOG_MAX);
}
function logRowsHTML() {
    const rows = U.log.slice(-LOG_MAX);
    let html = '';
    rows.forEach((r, i) => {
        const age = rows.length - 1 - i;
        if (r.raw) { html += r.raw; return; }
        html += `<div class="flrow ${r.cls || ''}${age > 7 ? ' dim' : ''}">${r.html}</div>`
            + (r.sub ? `<div class="flsub">${r.sub}</div>` : '');
    });
    return html;
}
function paintLog() {
    const bd = q('#fieldLog');
    if (!bd) return;
    bd.innerHTML = logRowsHTML();
    void bd.offsetHeight;          // 强制回流，否则 scrollHeight 还是旧值
    bd.scrollTop = bd.scrollHeight;
}
function fw(v, id, fallback) {
    const f = findIn(v, id);
    const name = f ? f.name : (fallback || '—');
    const cls = f ? (f.side === 'ally' ? 'a' : 'f') : '';
    return `<span class="fw ${cls}">${esc(name)}</span>`;
}
function pad2(n) { return String(n).padStart(2, '0'); }

function logRound(ev, v) {
    U.seq = 0;
    const names = (ev.order || []).map(id => { const f = findIn(v, id); return f ? f.name : id; }).join(' › ');
    logPush({ raw: `<div class="flhead"><b>回合 ${esc(ev.round)}</b><span>行动顺序 ${esc(names)}</span></div><div class="flsep"></div>` });
}
function logHit(ev, v) {
    U.seq += 1;
    const tags = [];
    if (ev.crit) tags.push('<span class="ftag crit">暴击</span>');
    else if (ev.word && ev.word !== '命中') tags.push(`<span class="ftag">${esc(ev.word)}</span>`);
    if (ev.parts && num(ev.parts.range) > 1) tags.push(`<span class="ftag">范围×${num(ev.parts.range)}</span>`);
    if (ev.shieldHit > 0) tags.push(`<span class="ftag">盾吸 ${Math.round(ev.shieldHit)}</span>`);
    const t = findIn(v, ev.targetId);
    const left = t ? `${esc(t.name)} <b>${Math.max(0, Math.round(num(t.hp.cur)))}</b>/${Math.round(num(t.hp.max))}` : '';
    const check = `检定 d20 ${ev.d20} + 命中 ${ev.hitBase} − 闪避 ${ev.eva} = ${ev.hitVal}`
        + ` → <b>${esc(ev.word)}</b>（×${ev.grade ? ev.grade.rate : 1}）`;
    logPush({
        cls: '',
        html: `<span class="fno">${pad2(U.seq)}</span><span class="fmain">`
            + fw(v, ev.actorId, ev.actor) + '<span class="fmeta">→</span>' + fw(v, ev.targetId, ev.target)
            + `<span class="fsk">${esc(ev.skill)}</span>` + tags.join('') + '<span class="fdots"></span></span>'
            + `<span class="fval dmg">−${Math.abs(Math.round(num(ev.value)))}</span>`,
        sub: check + (left ? '｜剩余 ' + left : ''),
    });
}
function logMiss(ev, v) {
    U.seq += 1;
    logPush({
        cls: '',
        html: `<span class="fno">${pad2(U.seq)}</span><span class="fmain">`
            + fw(v, ev.actorId, ev.actor) + '<span class="fmeta">→</span>' + fw(v, ev.targetId, ev.target)
            + `<span class="fsk">${esc(ev.skill)}</span><span class="ftag miss">失手</span><span class="fdots"></span></span>`
            + '<span class="fval">—</span>',
        sub: `检定 d20 ${ev.d20} + 命中 ${num(ev.hitBase)} − 闪避 ${num(ev.eva)} = ${num(ev.total)} → <b>失手</b>`,
    });
}
function logEffect(ev, v) {
    U.seq += 1;
    const parts = [];
    if (ev.heal) parts.push('回复 ' + Math.round(ev.heal));
    if (ev.shield) parts.push('护盾 +' + Math.round(ev.shield));
    if (!parts.length) parts.push('生效');
    const val = ev.heal ? `<span class="fval heal">+${Math.round(ev.heal)}</span>` : '<span class="fval">—</span>';
    logPush({
        cls: '',
        html: `<span class="fno">${pad2(U.seq)}</span><span class="fmain">`
            + fw(v, ev.actorId, ev.actor) + '<span class="fmeta">→</span>' + fw(v, ev.targetId, ev.target)
            + `<span class="fsk">${esc(ev.skill)}</span><span class="fdots"></span></span>` + val,
        sub: parts.join('｜'),
    });
}
function logMini(main, sub, val) {
    logPush({
        cls: 'v7mini',
        html: `<span class="fno">▏</span><span class="fmain">${main}<span class="fdots"></span></span>`
            + `<span class="fval">${val == null ? '—' : val}</span>`,
        sub: sub || null,
    });
}

function logEvent(ev, v) {
    switch (ev.kind) {
        case 'round': return logRound(ev, v);
        case 'hit': return logHit(ev, v);
        case 'miss': return logMiss(ev, v);
        case 'effect': return logEffect(ev, v);
        case 'cover':
            return logMini(fw(v, ev.actorId, ev.actor) + '<span class="fsk">［援护］</span>' + fw(v, ev.targetId, ev.target),
                '替目标承担伤害', '−' + Math.abs(Math.round(num(ev.value))));
        case 'thorns':
            return logMini(fw(v, ev.actorId, ev.actor) + '<span class="fsk">［反震］</span>' + fw(v, ev.targetId, ev.target),
                null, '−' + Math.abs(Math.round(num(ev.value))));
        case 'counter':
            return logMini(fw(v, ev.actorId, ev.actor) + '<span class="fsk">［反击］</span>' + fw(v, ev.targetId, ev.target),
                null, '−' + Math.abs(Math.round(num(ev.value))));
        case 'assist':
            return logMini(fw(v, ev.actorId, ev.actor) + '<span class="fsk">［协同］</span>' + fw(v, ev.targetId, ev.target),
                null, '−' + Math.abs(Math.round(num(ev.value))));
        case 'interrupt':
            return logMini(fw(v, ev.actorId, ev.actor) + `<span class="fsk">［${esc(ev.skill)}］${esc(ev.word)}</span>` + fw(v, ev.targetId, ev.target),
                ev.roll ? `对抗 ${ev.roll.mine}:${ev.roll.theirs}` : null,
                ev.value ? '−' + Math.abs(Math.round(num(ev.value))) : '—');
        case 'guard':
            return logMini(fw(v, ev.actorId, ev.actor) + `<span class="fsk">［${esc(ev.skill)}］${esc(ev.word)}</span>` + fw(v, ev.targetId, ev.target),
                ev.roll ? `对抗 ${ev.roll.mine}:${ev.roll.theirs}` : null,
                ev.shield ? '盾 +' + Math.round(ev.shield) : (ev.heal ? '+' + Math.round(ev.heal) : '—'));
        case 'defend-block':
            return logMini(fw(v, ev.actorId, ev.actor) + '<span class="fsk">［据守］</span>',
                '挡到自己下一次行动前', '−' + Math.abs(Math.round(num(ev.value))));
        case 'aura':
            return logMini(`<span class="fsk">◆ ${esc(ev.name)}</span>`,
                ev.auraKind === 'equip' ? '装备光环 · 持有即生效' : '展开 · 载体失效才解除',
                ev.count + ' 人受益');
        case 'aura-end':
            return logMini(`<span class="fsk">◆ ${esc(ev.name)} 消散</span>`, esc(ev.reason || ''), '—');
        case 'prefix-start':
        case 'realm-rule':
        case 'action-affix':
            return logMini(esc(ev.tier || ev.skill || ''),esc(ev.name || ''),ev.value || '');
        case 'none':
            return logMini(fw(v, ev.actorId, ev.actor) + `<span class="fsk">${esc(ev.skill)}</span>`, '未产生效果', '—');
        case 'over':
            return logMini(`<span class="ftag down">战斗结束</span>`, esc(ev.outcome || ''), '—');
        default:
            if(isElementEvent(ev))return logMini(esc(ev.skill||'元素效果'),esc([ev.name||ev.tier||'结算',ev.detail].filter(Boolean).join(' · ')),ev.pass===false?'抵抗':ev.value??'');
            return logMini(`<span class="fsk">${esc(ev.kind)}</span>`, null, '—');
    }
}

/* ============================ 事件回放 ============================ */

function applyEventToView(v, ev) {
    if (!v || !ev) return;
    const k = ev.kind;
    const dmgTo = (id, val) => {
        const f = findIn(v, id);
        if (!f) return;
        f.hp.cur = clamp(num(f.hp.cur) + num(val), 0, num(f.hp.max));
        if (f.hp.cur <= 0) f.alive = false;
    };
    if(['element-status','element-buff','element-regen','element-charge'].includes(k)){
        const target=findIn(v,ev.targetId);
        if(target&&ev.status){target.status??=[];const i=target.status.findIndex(s=>s.id===ev.status.id);if(i<0)target.status.push({...ev.status});else target.status[i]={...ev.status};}
    } else if(k==='element-cleanse'&&Array.isArray(ev.removedStatusIds)){
        const target=findIn(v,ev.targetId);if(target)target.status=(target.status||[]).filter(s=>!ev.removedStatusIds.includes(s.id));
    } else if(['element-damage','element-heal','action-affix','realm-rule','element-shield'].includes(k)){
        const t=findIn(v,ev.targetId);
        if(t){
            if(k==='element-shield')t.shield=num(t.shield)+num(ev.value);
            if(k==='element-damage')t.shield=Math.max(0,num(t.shield)-num(ev.absorbed));
            if(k!=='element-shield' && (k!=='realm-rule'||ev.hpChange))dmgTo(t.id,ev.value);
        }
    } else if (k === 'hit') {
        const t = findIn(v, ev.targetId);
        if (t && ev.shieldHit) t.shield = Math.max(0, num(t.shield) - num(ev.shieldHit));
        dmgTo(ev.targetId, ev.value);
    } else if (k === 'cover') {
        // 援护的伤害落在「援护者」身上，事件里记在 actorId
        dmgTo(ev.actorId, ev.value);
    } else if (k === 'thorns' || k === 'counter' || k === 'assist' || k === 'interrupt') {
        dmgTo(ev.targetId, ev.value);
    } else if (k === 'guard') {
        const a = findIn(v, ev.actorId);
        if (!a) return;
        if (ev.shield) a.shield = num(a.shield) + num(ev.shield);
        if (ev.heal) a.hp.cur = clamp(num(a.hp.cur) + num(ev.heal), 0, num(a.hp.max));
    } else if (k === 'effect') {
        const t = findIn(v, ev.targetId);
        if (!t) return;
        if (ev.heal) t.hp.cur = clamp(num(t.hp.cur) + num(ev.heal), 0, num(t.hp.max));
        if (ev.shield) t.shield = num(t.shield) + num(ev.shield);
    } else if (k === 'aura') {
        v.auras = (v.auras || []).filter(a => a.auraId !== ev.auraId);
        v.auras.push({ auraId: ev.auraId, kind: ev.auraKind, ownerId: ev.ownerId, ownerName: ev.owner, name: ev.name, side: ev.side, entries: [] });
    } else if (k === 'aura-end') {
        v.auras = (v.auras || []).filter(a => a.auraId !== ev.auraId);
    } else if (k === 'round') {
        v.round = ev.round;
        v.order = (ev.order || []).map(id => findIn(v, id)).filter(Boolean);
        v.turnIndex = 0;
        v.activeId = ev.order && ev.order[0] ? ev.order[0] : '';
    } else if (k === 'over') {
        v.over = true;
        v.outcome = ev.outcome || '';
    }
}

/* ============================ 头像 / 站位窗口 ============================ */

function chipHTML(f, st) {
    const isFoe = f.side === 'enemy';
    const active = st && st.activeId === f.id;
    const focus = st && st.focusFire === f.id;
    const mode = U.sel && U.sel.card ? U.sel.card.targetMode : '';
    const reach = mode && legalTargets(st,activeOf(st),U.sel.card).some(x=>x.id===f.id);
    const pick = !!(U.sel && reach);
    const sup = !!(st && st.support && Object.keys(st.support).some(k => st.support[k] === f.id));
    const buffs = (f.status || []).map(s => `<span class="bf" style="--bc:${statusColor(s)}">${esc(s.name || s.id)}${s.lv ? roman(s.lv) : ''}${s.aura ? '' : (s.turns ? '·' + s.turns : '')}</span>`).join('');
    const intent = isFoe && f.intent
        ? `<span class="intent ${f.intentKind === 'idle' ? 'def' : 'atk'}">${esc(f.intent)}</span>` : '';
    const res = isFoe ? '' : `<span class="c-res">MP ${Math.round(num(f.mp && f.mp.cur))} · SP ${Math.round(num(f.sp && f.sp.cur))}</span>`;
    const shield = num(f.shield) > 0 ? `<span class="c-res">盾 ${Math.round(num(f.shield))}</span>` : '';
    const leader = isFoe && (f.boss || (num(f.level) >= 7 && st.enemies.every(x=>x.id===f.id || num(x.level)<num(f.level))));
    const ord = orderIds(st).indexOf(f.id) + 1;
    return `<div class="chip ${isFoe ? 'e' : 'a'}${f.alive ? '' : ' dead'}${active ? ' act cur' : ''}${focus ? ' ff' : ''}${pick ? ' pick' : ''}${sup ? ' sup' : ''}" data-chip data-id="${esc(f.id)}" style="--ec:${ecOf(f.id)}">`
        + `<span class="pos">${num(f.pos, 1)}</span>`
        + `<div class="av" data-av="${esc(f.id)}"><span>${esc((f.name || '?').slice(0, 1))}</span>${avatarState(f,leader)}</div>`
        + '<div class="c-m">'
        + `<div class="c-n"><b>${esc(f.name)}</b><em>Lv${num(f.level, 1)}</em></div>`
        + `<div class="c-hp"><div class="bar hp"><i style="width:${pct(f.hp.cur, f.hp.max)}%"></i></div><span class="num">${Math.max(0, Math.round(num(f.hp.cur)))}</span></div>`
        + `<div class="c-sub">${buffs}${res}${shield}${intent}</div>`
        + '</div>'
        + `<span class="no">${ord > 0 ? ord : ''}</span>`
        + '</div>';
}
function statusColor(s) {
    if (s && s.color) return s.color;
    const e = s && s.lexId ? LEXICON_BY_ID.get(s.lexId) : null;
    if (e && e.color) return e.color;
    return s && s.aura ? '201,162,39' : '150,160,130';
}
function renderChips(st) {
    if(syncWorld(st))return;
    const wf = sideAlive(st, 'enemy');
    const wa = sideAlive(st, 'ally');
    const fb = q('#foeChips'), ab = q('#allyChips');
    if (fb) fb.innerHTML = wf.length ? wf.map(f => chipHTML(f, st)).join('') : '<span class="chips-empty">敌方已全灭</span>';
    if (ab) ab.innerHTML = wa.length ? wa.map(f => chipHTML(f, st)).join('') : '<span class="chips-empty">我方已全灭</span>';
}
function centerChip(vp, chip, instant) {
    if(world)return 0;
    if (!vp || !chip) return 0;
    const target = chip.offsetLeft - (vp.clientWidth - chip.offsetWidth) / 2;
    const left = clamp(target, 0, Math.max(0, vp.scrollWidth - vp.clientWidth));
    if (instant) vp.scrollTo({left, behavior:'instant'});
    else vp.scrollTo({ left, behavior: 'smooth' });
    return Math.abs((vp.scrollLeft || 0) - left) > 2 || !instant ? 1 : 0;
}
function resetChipsScroll(vp, instant) {
    if (!vp) return;
    if (instant) vp.scrollLeft = 0;
    else vp.scrollTo({ left: 0, behavior: 'smooth' });
}
function chipOf(id) { return q(`.chip[data-id="${CSS.escape ? CSS.escape(String(id)) : String(id)}"]`); }

/* ============================ 行动轴 / 状态栏 / 领域 ============================ */

function renderAxis(st) {
    const box = q('#axisList');
    if (!box) return;
    const ids = orderIds(st);
    box.innerHTML = ids.map((id, i) => {
        const f = findIn(st, id);
        if (!f) return '';
        const cls = i === num(st.turnIndex, -1) ? ' cur' : (i < num(st.turnIndex, -1) ? ' past' : '');
        return `<div class="axv ${f.side === 'ally' ? 'axa' : 'axf'}${cls}${f.alive ? '' : ' dead'}" data-axid="${esc(f.id)}" style="--ec:${ecOf(f.id)}">`
            + `<span class="side">${f.side === 'ally' ? '友' : '敌'}</span>`
            + `<div class="f">${esc(f.name.slice(0, 1))}<em>${i + 1}</em></div>`
            + `<span class="nm">${esc(f.name)}</span></div>`;
    }).join('');
    const vp = q('#axisVp');
    const cur = box.querySelector('.axv.cur');
    if (vp && cur) {
        const er = cur.getBoundingClientRect(), vr = vp.getBoundingClientRect();
        if (world && vp.clientWidth > vp.clientHeight) {
            const delta = (er.left + er.width / 2) - (vr.left + vr.width / 2);
            if (er.left < vr.left || er.right > vr.right) vp.scrollLeft += delta;
        } else {
            const delta = (er.top + er.height / 2) - (vr.top + vr.height / 2);
            if (Math.abs(delta) > vr.height / 2 - er.height / 2) vp.scrollTop += delta;
        }
    }
}
function renderStatusBar(st) {
    const bar = q('#statusBar');
    if (!bar) return;
    const who = activeOf(st);
    let html = '<span class="sb-lb">状态</span>';
    if (who) html += `<span class="sb-who">${esc(who.name)}</span>`;
    let n = 0;
    (who?.side==='enemy'&&st.test&&st.lab?.manual?st.enemies:st.allies || []).filter(f => f && f.alive).forEach(f => {
        (f.status || []).forEach(s => {
            n += 1;
            html += `<span class="stchip${s.sign==='neg' ? ' neg' : ''}" data-st="${esc(f.id)}" data-sid="${esc(s.id)}" style="--bc:${statusColor(s)}">`
                + `<i>${esc(f.name.slice(0, 1))}</i>${esc(s.name || s.id)}${s.lv ? roman(s.lv) : ''}`
                + `<em>${s.aura||s.permanent ? '·常驻' : '·' + num(s.turns)+(s.stacks?' · '+s.stacks+'层':'')}</em></span>`;
        });
    });
    if (!n) html += '<span class="sb-empty">当前阵营没有状态</span>';
    bar.innerHTML = html;
}
function renderDomain(st) {
    renderRealms(st, q('#domainLayer'), q('#domainCard'));
    q('#foeChips')?.classList.toggle('in-domain', !!st?.auras?.some(a=>a.kind==='skill' && a.side==='ally'));
}
function renderTurnFlag(st) {
    const cur = activeOf(st);
    const hero = controllerOf(st);
    const isHero = !!(cur && hero && cur.id === hero.id);
    setText('#tfRound', `第 ${num(st.round, 1)} 回合`);
    setText('#tfBeat', cur ? `${cur.name}${isHero ? ' · 你的行动' : ' · AI'}` : '结算中');
    const ids = orderIds(st);
    const pips = q('#pips');
    if (pips) {
        const done = num(st.turnIndex, 0);
        let html = '';
        for (let k = 0; k < ids.length; k++) html += `<i class="${k < done ? 'done' : (k === done ? 'on' : '')}"></i>`;
        pips.innerHTML = html;
    }
    setText('#progTxt', st.over ? '已结束' : (isHero ? '轮到你' : 'AI 行动中…'));
    const pm = q('#placeMark'); if (pm) pm.textContent = st.name || '战场';
    const pt = q('#placeTag'); if (pt) pt.textContent = (st.name || '战 场').split('').join(' ');
}

/* ============================ 牌区 ============================ */

function cardSlotOf(card) { return (card && (card.kind === 'atk' || card.basic)) ? 'attack' : 'action'; }
function cardBlocked(st, unit, card) {
    if (!unit || !card) return '无牌';
    if(card.resolvedEffect?.valid===false)return card.resolvedEffect.error||'元素组合不合法';
    if(card.basicAffix?.error)return card.basicAffix.error;
    if (card.uses > 0 && num(unit.uses && unit.uses[card.name]) >= card.uses) return '次数用完';
    if (card.cd > 0 && num(unit.cd && unit.cd[card.name]) > num(st.round)) return '冷却中';
    if (num(unit.mp && unit.mp.cur) < num(card.cost && card.cost.mp)) return 'MP 不足';
    if (num(unit.sp && unit.sp.cur) < num(card.cost && card.cost.sp)) return 'SP 不足';
    const slot = cardSlotOf(card);
    if (slot === 'attack' && unit.slots && unit.slots.attack) return '攻击槽已用';
    if (slot === 'action' && unit.slots && unit.slots.action) return '动作槽已用';
    return '';
}
function cardDesc(card) {
    if (!card) return '';
    const elementSummary = effectSummaryOf(card);
    if (elementSummary) return stripTags(elementSummary);
    if (card.effectText) return stripTags(card.effectText);
    if (card.desc) return stripTags(card.desc);
    const bits = [];
    if (card.pct > 0) bits.push(`${Math.round(card.pct * 100)}% 伤害`);
    if (card.hits > 1) bits.push(`×${card.hits} 段`);
    if (card.power > 0) bits.push(`威力 ${card.power}`);
    const affix=actionAffix(card);
    if(affix?.name)bits.push(affix.name+' '+affix.value+(affix.name==='迅捷'?'':'%'));
    if (card.heal > 0) bits.push(`回复 ${card.heal}`);
    if (card.shield > 0) bits.push(`护盾 ${card.shield}`);
    if (card.range > 1) bits.push(`范围 ×${card.range}`);
    return bits.join(' · ') || '生效';
}

function effectPanelHTML(card, rs) {
    const effect = card?.resolvedEffect || card?.resolved || card?.effectResolved;
    const chain = effectChainOf(card);
    if (!effect || effect.valid === false || !chain.length) {
        if (!rs.length) return '';
        const text = stripTags(card?.effectText || card?.desc || inscription(rs) || '词条效果');
        const tags = rs.map(r => `<span style="--elc:${r.color}"><i>${esc(r.name)}</i>${roman(r.lv)} ${esc(r.name)}</span>`).join('');
        return `<div class="combat-spell-head"><b>${esc(card?.name || '词条技能')}</b><span>词条效果</span></div>`
            + `<div class="combat-spell-sub">${esc(text)}</div><div class="combat-spell-elements">${tags}</div>`;
    }
    const elementsList = Array.isArray(effect.elements) ? effect.elements : rs.filter(r => r.element).map(r => ({ key: r.element, level: r.lv }));
    const primaryColor = rs[0]?.color || '#e6c65c';
    const elementHTML = elementsList.map((e, i) => {
        const r = rs[i] || rs[0];
        const c = r?.color || primaryColor;
        return `<span style="--elc:${c}"><i>${esc(e.key || e.element || '')}</i>${roman(e.level ?? e.lv ?? 1)} ${esc(e.key || e.element || '')}元素</span>`;
    }).join('');
    const chainHTML = chain.map((e, i) => {
        const r = rs[i] || rs[0];
        const c = r?.color || primaryColor;
        const meta = [e.tier, e.trigger, e.duration ? `持续 ${e.duration} 回合` : ''].filter(Boolean).join(' · ');
        return `<article data-effect-id="${esc(e.effectId || '')}" style="--elc:${c}"><b>${i + 1}. ${esc(e.name || '元素效果')}</b><small>${esc(meta || e.visualId || '追加效果')}</small><p>${esc(e.summary || '')}</p>${e.visualDescription?`<details><summary>特效演出</summary><p>${esc(e.visualDescription)}</p></details>`:''}</article>`;
    }).join('');
    const title = effectTitleOf(card);
    return `<div class="combat-spell-head"><b>${esc(title)}</b><span>${esc(effect.style || '')}</span></div>`
        + `<div class="combat-spell-sub">${esc(effect.summary || '元素组合效果链')}</div>`
        + `<div class="combat-spell-elements">${elementHTML}</div>`
        + `<div class="combat-spell-chain">${chainHTML}</div>`;
}

function spellPreviewHTML(card) {
    const rs = runes(card);
    const title = effectTitleOf(card);
    const summary = effectSummaryOf(card) || cardDesc(card);
    const panel = effectPanelHTML(card, rs) || `<div class="combat-spell-sub">${esc(summary)}</div>`;
    const color = rs[0]?.color || '#e6c65c';
    const elementsText = inscription(rs);
    const isAtk = cardSlotOf(card) === 'attack';
    const canCastDirect = ['self', 'allEnemies', 'allAllies', 'environment', 'twoEnemies', 'threeEnemies', 'twoAllies'].includes(card.targetMode);
    return `<div class="spell-preview-shell" style="--spell:${color}">`
        + `<button class="spell-preview-close" data-spell-close aria-label="关闭">×</button>`
        + `<div class="spell-preview-art"><div class="sp-altar">${mandala(rs)}</div>`
        + `<div class="spell-preview-card"><span class="sp-kicker">◇ A R C A N A ◇</span><div class="sp-sig">${crest(rs)}</div>`
        + `<b class="sp-name">${esc(title || card.name || '未命名技能')}</b><div class="sp-strip">${strip(rs)}</div><span class="sp-foot">${esc(elementsText || (isAtk ? '攻击技能' : '动作技能'))}</span></div></div>`
        + `<div class="spell-preview-info"><header><b>${esc(card.name || title || '技能')}</b><span>${esc(card.quality || '元素组合')}</span></header>`
        + `<div class="combat-spell">${panel}</div><div class="spell-preview-actions">`
        + `<button data-spell-target>${canCastDirect ? '查看后选择施放' : '关闭并选择目标'}</button>`
        + (canCastDirect ? '<button class="primary" data-spell-cast>立即施放</button>' : '')
        + `</div></div></div>`;
}

function openSpellPreview(card) {
    if (!card) return;
    closeModal();
    const app = q('#app');
    if (!app) return;
    const box = document.createElement('div');
    box.className = 'spell-preview-modal';
    box.innerHTML = spellPreviewHTML(card);
    app.appendChild(box);
    box.addEventListener('click', event => {
        event.stopPropagation();
        const target = event.target.closest?.('[data-spell-close],[data-spell-target],[data-spell-cast]');
        if (target?.hasAttribute('data-spell-cast')) {
            box.remove();
            playSelected('');
            return;
        }
        if (target?.hasAttribute('data-spell-target') || target?.hasAttribute('data-spell-close') || event.target === box) box.remove();
    });
}
function cardHTML(card, i, blocked, kind, starId, owner) {
    const isAtk = cardSlotOf(card) === 'attack';
    const on = kind ? false : (starId ? !!(U.sel && U.sel.starId === starId) : !!(U.sel && U.sel.index === i));
    const attr = kind
        ? `data-bagcard data-i="${i}"`
        : `data-card data-i="${i}"${starId ? ` data-star-id="${esc(starId)}"` : ''}`;
    const mp = num(card.cost && card.cost.mp), sp = num(card.cost && card.cost.sp);
    const cost = card.item ? `<b>×1</b>次` : mp ? `<b>${mp}</b>MP` : (sp ? `<b>${sp}</b>SP` : '<b>—</b>');
    const cd = card.item && card.uses>0 ? `限 ${Math.max(0,card.uses-num(owner?.uses?.[card.name]))}/${card.uses}` : card.cd > 0 ? `CD ${card.cd}` : (card.uses > 0 ? `限 ${card.uses}` : '');
    const rs = runes(card);
    const sig = card.attr ? String(card.attr).slice(0, 1) : (isAtk ? '攻' : '动');
    const ft = card.power > 0 ? '威力 ' + card.power : (card.heal > 0 ? '回复 ' + card.heal : (card.targetMode === 'self' ? '自身' : '即时'));
    return `<button type="button" class="v7c${on ? ' on' : ''}${blocked ? ' off' : ''}" ${attr} style="--qc:${qcOf(card)};--rune:${rs[0]?.color || "gold"}" title="${esc([blocked, inscription(rs)].filter(Boolean).join(" · "))}">`
        + `<span class="v7c-cost">${cost}</span>`
        + `<span class="v7c-type ${isAtk ? 'atk' : 'act'}">${card.item?'道具':isAtk ? '攻击' : '动作'}</span>`
        + (cd ? `<span class="v7c-cd">${esc(cd)}</span>` : '')
        + `<span class="v7c-sig${rs.length ? " vr-small" : ""}">${crest(rs) || esc(sig)}</span>`
        + `<b class="v7c-nm">${esc(card.name)}</b>`
        + `<span class="v7c-desc">${esc(cardDesc(card)).slice(0, 88)}</span>`
        + `<span class="v7c-ft"><em>${esc(card.quality || '')}</em><i>${esc(ft)}</i></span>`
        + '</button>';
}
/** 牌坞按钮：真实主动元素卡走星纹牌面；旧卡/无效卡保留旧牌面并带稳定 ID（不伪装星纹链）。 */
function dockButtonHTML(entry, blocked, selected, owner) {
    if (entry.isStarCard) {
        return starDockButtonHTML(entry, {
            selected: !!selected,
            disabled: !!blocked,
            reason: blocked || '',
            surface: 'battle',
        });
    }
    return cardHTML(entry.raw, entry.rawIndex, blocked, '', entry.starId, owner);
}
function renderDock(st) {
    const dock = q('#dock');
    if (!dock) return;
    const hero = controllerOf(st);
    const cur = activeOf(st);
    const mine = !!(hero && cur && cur.id === hero.id) && !st.over && !U.busy;
    if(mine && U.handActor!==hero.id){U.handActor=hero.id;U.tab='atk';U.sel=null}
    if(mine && !U.sel && U.tab!=='item' && hero.slots?.action!==hero.slots?.attack)U.tab=hero.slots.action?'atk':'act';
    dock.classList.toggle('on', !!hero);
    const cards = U.cards || [];
    const items=cards.filter(c=>c.item);
    const tabs = qa('#dockTabs button');
    tabs.forEach(b => {
        const slot = b.getAttribute('data-slot');
        if(slot==='item'){
            const left=items.filter(c=>!c.uses||num(hero?.uses?.[c.name])<c.uses).length;
            b.classList.toggle('on',U.tab==='item');
            b.textContent='道具 · '+left;
            b.disabled=false;
            return;
        }
        const used = !!(hero && hero.slots && (slot === 'atk' ? hero.slots.attack : hero.slots.action));
        b.classList.toggle('on', U.tab === slot);
        b.disabled = used;
        b.textContent = (slot === 'atk' ? '攻击技能' : '动作技能') + (used ? ' · 已用' : slot==='atk'&&hero?.clusterSize>1?' · 余'+Math.max(0,clusterInfo(hero).attacks-(hero.clusterUsed||0)):'');
    });
    const list=U.tab==='item'?items:cards.filter(c=>!c.item&&(U.tab==='atk'?cardSlotOf(c)==='attack':cardSlotOf(c)!=='attack'));
    // 真实卡对象 → 星纹模型；选中只认稳定 starId，rawIndex 仅用于当前数组定位
    const models = buildBattleStarModels(list, hero || { id: 'owner' });
    U.starModels = models;
    // 选中态按 ID 延续：当前数组里刷新同一 ID 的卡对象；消失则取消选中
    if (U.sel && U.sel.starId) {
        const match = findStarEntry(models, U.sel.starId);
        if (match) {
            U.sel.star = match.star;
            U.sel.card = match.raw;
            U.sel.index = match.rawIndex;
        } else {
            U.sel = null;
        }
    }
    const selectedId = U.sel && U.sel.starId ? U.sel.starId : '';
    const pool = q('#dockPool');
    if (!pool) { renderStarBrief(st); return; }
    if (!models.length) {
        pool.innerHTML = '<span class="dock-empty">'+(U.tab==='item'?'该角色没有战斗道具':'这一槽没有可用的牌')+'</span>';
    } else {
        const busyWhy = U.busy ? '结算中' : (mine ? '' : '未轮到你');
        const avail = [];
        const html = models.map(m => {
            const blocked = cardBlocked(st, hero, m.raw) || busyWhy;
            avail.push({ id: m.starId, disabled: !!blocked, reason: blocked || '' });
            return dockButtonHTML(m, blocked, !!selectedId && m.starId === selectedId, hero);
        }).join('');
        pool.innerHTML = html;
        // 用 B 的状态接口按稳定 ID 收敛选中/可用态（仅作用于牌坞容器）
        updateStarDockButtons(pool, { selectedId, availability: avail });
    }
    const tip = q('#dockTip');
    if (tip) {
        tip.textContent = st.over ? '战斗已结束'
            : U.busy ? '结算中…'
            : !mine ? 'AI 行动中…'
            : (U.sel ? `点目标释放「${U.sel.card.name}」 · 再点牌面看星纹` : '点牌 → 点目标；再点已选牌面看星纹');
    }
    if(tip&&mine&&hero.gearNext){
        const next=previewGear(hero,U.sel?.card);
        if(next)tip.textContent='接续「'+next.name+'」'+next.text;
        else if(!U.sel)tip.textContent='可接续 · '+hero.gearNext.options.map(o=>o.name).join(' / ');
        else if(!U.sel.card?.item)tip.textContent+=' · 不匹配接续';
    }
    if(tip&&U.sel?.card?.clusterRange)tip.textContent='对集群范围 '+U.sel.card.clusterRange+' · 选择目标';
    renderStarBrief(st);
    updateDockNav();
}
/** 右框空态文案（沿用已定原型的简洁空态）：未选牌时占位，不铺数值链。 */
function starBriefEmptyHTML() {
    return '<div class="detail-empty"><small>技能详情</small><p>选择牌面查看效果，再点目标施放。再次点牌面查看完整详情。</p></div>';
}
/**
 * 底部操作面板右框（.dock-wrap 内、手牌右侧 #starBattleDetail）：
 * 显示当前选中牌的 B 简明 briefHtml（非完整数值链）。旧卡也走这里并如实降级。
 * 不写战场 #combatSpell、不改 field.spell-open —— 那两块只留给引擎演出效果面板。
 */
function renderStarBrief(st) {
    const panel = q('#starBattleDetail');
    if (!panel) return;
    const star = U.sel && U.sel.star ? U.sel.star : null;
    const html = star ? starBriefHTML(star) : starBriefEmptyHTML();
    if (panel.innerHTML !== html) panel.innerHTML = html;
    if (panel.setAttribute) panel.setAttribute('data-brief', star ? 'star' : 'empty');
    if (panel.removeAttribute && !star) panel.removeAttribute('data-star-id');
    if (star && panel.setAttribute) panel.setAttribute('data-star-id', String(star.id || ''));
}
function updateDockNav() {
    const pool = q('#dockPool');
    if (!pool) return;
    const more = pool.scrollWidth > pool.clientWidth + 4;
    const l = q('#dockL'), r = q('#dockR');
    if (l) l.style.display = more ? '' : 'none';
    if (r) r.style.display = more ? '' : 'none';
}
function renderCtrl() {
    setMode(q('#v7-root'), U.detail, U.speed);
    qa('#spdGrp button').forEach(b => b.classList.toggle('on', Number(b.getAttribute('data-sp')) === U.speed));
    const speed=q('.speed-cycle');if(speed){speed.textContent=U.speed+'×';speed.setAttribute('aria-label','当前 '+U.speed+' 倍速，点击切换');}
    const pz = q('#btnPause'); if (pz) pz.textContent = U.paused ? '继续' : '暂停';
    const ba = q('#btnAuto'); if (ba) ba.textContent = U.auto ? '手动操作' : '自动战斗';
}

/* ============================ 简报页 ============================ */

function rawHero() { try { return ctx.combatV7.hero ? ctx.combatV7.hero() : null; } catch (_) { return null; } }
function rawParty() { try { const p = ctx.combatV7.party ? ctx.combatV7.party() : []; return Array.isArray(p) ? p : []; } catch (_) { return []; } }
function rawSignal() { try { return ctx.combatV7.signal ? ctx.combatV7.signal() : null; } catch (_) { return null; } }

function prepUnits(st, sig) {
    if (st) return { allies: st.allies || [], foes: st.enemies || [] };
    const h = rawHero();
    const p = rawParty();
    const foesByName=new Set((sig?.enemies||[]).map(x=>x.name));
    const allies = (h ? [h] : []).concat(p.filter(x=>x && x.name!==h?.name && !foesByName.has(x.name))).slice(0,6);
    for(const x of (sig?.allies||[]).slice(0,4)){
        if(!foesByName.has(x.name)&&!allies.some(u=>u.name===x.name))allies.push(x);
    }
    const foes = (sig && Array.isArray(sig.enemies)) ? sig.enemies : [];
    return { allies, foes };
}
function threatOf(level) { return level >= 8 ? '极高' : (level >= 6 ? '高' : '中'); }
const cuePlayer = createCuePlayer();
function prepHTML(st, sig) {
    const { allies, foes } = prepUnits(st, sig);
    const foeHtml = foes.map((f, i) => `<div class="foe" style="--ec:${ecOf(f.id || f.name)}">`
        + `<span class="foe-ord">${i + 1}</span>`
        + `<div class="foe-av">${esc((f.name || '?').slice(0, 1))}</div>`
        + '<div class="foe-m">'
        + `<div class="foe-n"><b>${esc(f.name)}</b><span>Lv${num(f.level, 1)}</span></div>`
        + `<div class="foe-hp"><div class="bar hp"><i style="width:100%"></i></div><em>${Math.round(num(f.hp && f.hp.max, f.hp))}</em></div>`
        + '</div>'
        + `<span class="foe-tg${threatOf(num(f.level, 1)) === '中' ? ' mid' : ''}">${threatOf(num(f.level, 1))}</span>`
        + '</div>').join('');
    const teamHtml = allies.map((f, i) => {
        const hp = f.hp || { cur: 0, max: 0 };
        const mp = f.mp || { cur: 0, max: 0 };
        return `<div class="tm" style="--ec:${ecOf(f.id || f.name)}" data-u="${esc(f.id || f.name)}">`
            + `<span class="tm-ord" title="站位编号">${i + 1}</span>`
            + `<div class="tm-av">${esc((f.name || '?').slice(0, 1))}</div>`
            + `<div class="tm-m"><div class="tm-n"><b>${esc(f.name)}</b><span>Lv${num(f.level, 1)}</span></div>`
            + `<div class="tm-bars"><div class="bar hp"><i style="width:${pct(hp.cur, hp.max)}%"></i></div>`
            + `<div class="bar mp"><i style="width:${pct(mp.cur, mp.max)}%"></i></div></div></div>`
            + `<div class="tm-num">${Math.round(num(hp.cur))}</div>`
            + `<div class="tm-mv"><button data-mv="-1" data-u="${esc(f.id || f.name)}"${i === 0 ? ' disabled' : ''} title="前移">▲</button>`
            + `<button data-mv="1" data-u="${esc(f.id || f.name)}"${i === allies.length - 1 ? ' disabled' : ''} title="后移">▼</button></div>`
            + '</div>';
    }).join('');
    const sum = (arr, pick) => arr.reduce((a, b) => a + num(pick(b)), 0);
    const avg = (arr, pick) => (arr.length ? Math.round(sum(arr, pick) / arr.length) : 0);
    const power = `<div class="pwr"><span>我方</span><b>${allies.length} 人</b><em>均 Lv${allies.length ? (sum(allies, f => num(f.level, 1)) / allies.length).toFixed(1) : '—'}</em></div>`
        + `<div class="pwr"><span>敌方</span><b>${foes.length} 人</b><em>均 Lv${foes.length ? (sum(foes, f => num(f.level, 1)) / foes.length).toFixed(1) : '—'}</em></div>`
        + `<div class="pwr"><span>总生命</span><b>${Math.round(sum(allies, f => num(f.hp && f.hp.max)))}</b><em>对方 ${Math.round(sum(foes, f => num(f.hp && f.hp.max, f.hp)))}</em></div>`
        + `<div class="pwr"><span>均攻 / 防</span><b>${avg(allies, f => num(f.atk))} / ${avg(allies, f => num(f.def))}</b><em>对方 ${avg(foes, f => num(f.atk))} / ${avg(foes, f => num(f.def))}</em></div>`;
    const skills = allies.map(f => `<div class="dpsrow"><i style="--ec:${ecOf(f.id || f.name)}">${esc((f.name || '?').slice(0, 1))}</i>`
        + `<b>${esc(f.name)}</b><span>${esc((f.skills || []).map(s => s && (s.name || s.n)).filter(Boolean).join(' · ') || '无技能')}</span></div>`).join('');
    const topLv = foes.reduce((a, b) => Math.max(a, num(b.level, 1)), 0);
    return `<section class="scr${U.screen === 'prep' ? ' on' : ''}" data-s="prep"><div class="prep">`
        + `<div class="prep-hd"><div class="rd"><b>${st ? num(st.round, 1) : 1}</b><span>轮</span></div>`
        + `<div class="loc"><b>${esc((st && st.name) || (sig && sig.name) || '遭遇战')}</b><span>${foes.length} 名敌方单位 · 全技能入场</span></div>`
        + '<div class="rule">每回合 <b>1 攻 + 1 动</b> · 无轮数上限 · 一方全灭为止</div></div>'
        + `<div style="display:flex;gap:6px;justify-content:center"><button class="vt-mode" data-v7="world" aria-pressed="${worldEnabled}">战场 · ${worldEnabled?'天穹':'经典'}</button><button class="vt-mode" data-v7="cue" aria-pressed="${cuePlayer.enabled}">五相演出 · ${cuePlayer.enabled?'开':'关'}</button>`
        + (cuePlayer.enabled ? `<button class="vt-mode" data-v7="cue-sound" aria-pressed="${cuePlayer.audible}">音效 · ${cuePlayer.audible?'开':'关'}</button>` : '') + '</div>'
        + '<div class="prep-body">'
        + `<aside class="col col-foes"><div class="ph"><b>敌方</b><span>${foes.length} 单位 · 威胁 ${threatOf(topLv)}</span></div>`
        + `<div class="foes" id="foeList">${foeHtml || '<p class="cl-dim">没有敌人</p>'}</div>`
        + `<div class="env"><div class="env-row"><span>总威胁</span><b class="hi">${threatOf(topLv)}</b></div>`
        + `<div class="env-row"><span>先攻</span><b>1d20 + 敏捷 · 每回合重掷</b></div>`
        + `<div class="env-row"><span>可达</span><b>单体技能只打前 ${FRONT_LIMIT} 名存活</b></div></div></aside>`
        + '<main class="col col-plan"><div class="ph"><b>交战简报</b><span>先攻每回合重检 · 全灭为止</span><em>局内点敌方头像可设集火</em></div>'
        + '<div class="deploy"><div class="dp-sec"><div class="dp-lb">本场守则</div><ul class="dp-note">'
        + '<li>每单位每回合 <b>1 攻击槽 + 1 动作槽</b>，可只用一个，也可放弃。</li>'
        + '<li>没有轮数上限，<b>一方全灭</b>才结束；跳过结算按当前状态直接推算。</li>'
        + '<li>先攻 = <b>1d20 + 敏捷</b>，每回合重检；同值比较敏捷。</li>'
        + '<li>点牌 → 点目标释放；两槽用完自动轮下一位，<b>不用点结束</b>。</li>'
        + '<li><b>点敌方头像</b>设集火，<b>点我方头像</b>可指定支援目标或看详情。</li>'
        + `<li>我方列表 <b>▲▼</b> 调站位：编号 1 最前，只有前 ${FRONT_LIMIT} 名吃得到单体技能。</li>`
        + '</ul></div>'
        + `<div class="dp-sec"><div class="dp-lb">双方战力</div><div class="pw2" id="dpPower">${power}</div></div>`
        + `<div class="dp-sec"><div class="dp-lb">我方技能一览</div><div class="dp-skills" id="dpSkills">${skills || '<div class="cl-dim">技能读取中</div>'}</div></div>`
        + '</div></main>'
        + `<aside class="col col-team"><div class="ph"><b>我方</b><span>${allies.length} 人</span></div>`
        + `<div class="team" id="team">${teamHtml || '<p class="cl-dim">角色快照未就绪</p>'}</div>`
        + '<div class="resbox">'
        + `<div class="rrow"><span class="lb">HP</span><div class="bar hp"><i style="width:${pct(sum(allies, f => num(f.hp && f.hp.cur)), sum(allies, f => num(f.hp && f.hp.max)))}%"></i></div><span class="num">${Math.round(sum(allies, f => num(f.hp && f.hp.cur)))} / ${Math.round(sum(allies, f => num(f.hp && f.hp.max)))}</span></div>`
        + `<div class="rrow"><span class="lb">MP</span><div class="bar mp"><i style="width:${pct(sum(allies, f => num(f.mp && f.mp.cur)), sum(allies, f => num(f.mp && f.mp.max)))}%"></i></div><span class="num">${Math.round(sum(allies, f => num(f.mp && f.mp.cur)))} / ${Math.round(sum(allies, f => num(f.mp && f.mp.max)))}</span></div>`
        + `<div class="rrow"><span class="lb">SP</span><div class="bar sp"><i style="width:${pct(sum(allies, f => num(f.sp && f.sp.cur)), sum(allies, f => num(f.sp && f.sp.max)))}%"></i></div><span class="num">${Math.round(sum(allies, f => num(f.sp && f.sp.cur)))} / ${Math.round(sum(allies, f => num(f.sp && f.sp.max)))}</span></div>`
        + '</div></aside>'
        + '</div>'
        + `<div class="prep-ft"><div class="hint">${st ? '战斗已建档，点击进入交战' : (foes.length ? '全技能入场，无需配牌 · 点击「进入交战」开始' : '这里只会在有战斗时出现；真实战斗从正文末尾的交战牌进入，测试战斗在设置页「战斗测试」里配好后进入')}</div>`
        + '<button class="btn-ghost" data-v7="back">返回</button>'
        + '<button class="btn-main" data-v7="start">进入交战</button></div>'
        + '</div></section>';
}

/* ============================ 交战页骨架 ============================ */

function btlHTML(st) {
    const v = st || null;
    const chips = (side) => {
        const list = v ? sideAlive(v, side) : [];
        return list.length ? list.map(f => chipHTML(f, v)).join('') : `<span class="chips-empty">${side === 'enemy' ? '敌方已全灭' : '我方已全灭'}</span>`;
    };
    return `<section class="scr${U.screen === 'btl' ? ' on' : ''}" data-s="btl"><div class="btl">`
        + `<div class="line line-foe"><div class="line-hd"><b>敌方</b></div><div class="chips" id="foeChips">${chips('enemy')}</div></div>`
        + '<div class="mid"><aside class="axis"><div class="axis-hd">行 动</div>'
        + '<div class="axis-vp" id="axisVp"><div class="axl" id="axisList"></div></div></aside>'
        + '<div class="field" id="field"><div class="scene snow" id="scene"></div><div class="place-mark" id="placeMark">战场</div>'
        + '<div class="beam"></div><div class="glowfloor"></div><div class="horizon"></div><div class="grd"></div>'
        + arenaArt(locationArt)
        + '<div class="domain" id="domainLayer"></div>'
        + '<canvas id="fx"></canvas>'
        + '<div class="arena"><div class="lane" id="lane"><div class="halo"></div><div class="vr-altar"></div>'
        + '<div class="cardwrap" id="cardwrap"><div class="flipcard" id="flipcard"><div class="inner">'
        + '<div class="face back"></div>'
        + '<div class="face front" id="frontFace"><span class="f-sig"></span><div class="vr-strip"></div><span class="f-glyph" id="fGlyph">技</span>'
        + '<span class="f-cost" id="fCost">攻 1</span><span class="f-cd" id="fCd"></span>'
        + '<span class="f-nm" id="fName"></span><span class="f-desc" id="fDesc"></span></div>'
        + '</div></div></div>'
        + '<div class="cast" id="cast"><b id="castName"></b><span id="castBy"></span></div>'
        + '</div></div>'
        + '<aside class="combat-spell" id="combatSpell" hidden></aside>'
        + '<div id="domainBar" hidden></div>'
        + '<div class="turn-flag"><b id="tfRound">第 1 回合</b><span id="tfBeat">先攻判定中</span></div>'
        + '<div class="place-tag" id="placeTag">战 场</div><div class="vig"></div>'
        + '<div class="domaincard" id="domainCard"></div>'
        + '</div>'
        + '<div class="fieldlog" id="fieldLog">' + logRowsHTML() + '</div>'
        + '</div>'
        + `<div class="line line-ally"><div class="line-hd"><b>我方</b></div><div class="chips" id="allyChips">${chips('ally')}</div></div>`
        + '<div class="statusbar" id="statusBar"></div>'
        + '<div class="dock on" id="dock"><div class="dock-hd"><div class="dock-tabs" id="dockTabs">'
        + '<button class="on" data-tab="atk" data-slot="atk">攻击技能</button><button data-tab="act" data-slot="act">动作技能</button><button data-tab="item" data-slot="item">道具</button>'
        + '</div><span class="dock-tip" id="dockTip">点牌 → 点目标</span></div>'
        + '<div class="dock-wrap"><div class="dock-pool" id="dockPool"></div>'
        + `<aside class="dock-brief star-detail" id="starBattleDetail" aria-live="polite" aria-label="技能重要信息">${starBriefEmptyHTML()}</aside>`
        + '<button class="dock-nav l" id="dockL" data-nav="-1">‹</button><button class="dock-nav r" id="dockR" data-nav="1">›</button></div></div>'
        + '<div class="ctrl"><div class="ctrl-grp" id="spdGrp">'
        + '<button data-sp="1" class="on">1×</button><button data-sp="2">2×</button><button data-sp="4">4×</button><button class="speed-cycle" data-v7="speed-cycle" title="切换 1×、2×、4×">1×</button></div>'
        + '<button class="ctrl-btn" data-v7="step" style="display:none">AI 一步</button>'
        + '<button class="ctrl-btn" data-v7="skip">跳过本回合</button>'
        + '<button class="ctrl-btn" data-v7="auto" id="btnAuto">自动战斗</button>'
        + '<div class="ctrl-prog"><div class="pips" id="pips"></div><span id="progTxt">待演算</span></div>'
        + '<button class="ctrl-btn" data-v7="pause" id="btnPause">暂停</button>'
        + '<button class="ctrl-btn" data-v7="fast">跳过结算</button>'
        + '<button class="ctrl-btn" data-v7="finish" style="color:#e0a396;border-color:rgba(192,80,63,.4)">结束/收战</button></div>'
        + '</div></section>';
}

/* ============================ 角色页 ============================ */

const ATTR_ROWS = [['str', '力'], ['agi', '敏'], ['con', '体'], ['int', '智'], ['spi', '精']];

function lexRowHTML(item) {
    const e = LEXICON_BY_ID.get(item && item.id);
    if (!e) return '';
    return `<span>${esc(e.name)}${roman(item.lv)}<b>${item.lv}级</b></span>`;
}
function attrPanelHTML(f) {
    const at = f.attrs || {};
    const attrHtml = ATTR_ROWS.map(([k, lb]) => `<div class="a"><span>${lb}</span><b>${num(at[k], 10)}</b></div>`).join('');
    const checkHtml = ATTR_ROWS.map(([k, lb]) => {
        const v = num(at[k], 10);
        return `<span class="${v ? '' : 'zero'}">${lb}<b>${v}</b></span>`;
    }).join('');
    const fix = [
        ['命中', '+' + num(f.hit)], ['闪避', '+' + num(f.eva)],
        ['先攻', '+' + num(at.agi, 10)], ['护盾', Math.round(num(f.shield))],
    ].map(([k, v]) => `<div class="kv"><span>${k}</span><b>${v}</b></div>`).join('');
    const atkdef = `<div class="kv hi"><span>攻击</span><b>${num(f.atk)}</b></div><div class="kv"><span>防御</span><b>${num(f.def)}</b></div>`;
    const lex = (f.lex || []).map(lexRowHTML).join('') + (f.auraLex || []).map(x => {
        const e = LEXICON_BY_ID.get(x && x.id);
        if (!e) return '';
        return `<span>${esc(e.name)}${roman(x.lv)}<b>${x.lv}级 · 光环${x.src ? '·' + esc(x.src) : ''}</b></span>`;
    }).join('');
    return '<div class="ap-box"><div class="ap-lb">属性</div><div class="ap-attrs">' + attrHtml + '</div></div>'
        + '<div class="ap-box"><div class="ap-lb">五维 · 检定基数</div><div class="ap-chips">' + checkHtml + '</div></div>'
        + '<div class="ap-box"><div class="ap-lb">战斗修正</div><div class="ap-2">' + fix + '</div></div>'
        + '<div class="ap-box"><div class="ap-lb">攻防</div><div class="ap-2">' + atkdef + '</div></div>'
        + '<div class="ap-box"><div class="ap-lb">词条</div><div class="ap-chips">' + (lex || '<span class="zero">无常驻词条</span>') + '</div></div>';
}
function gearOf(f) {
    const raws = [rawHero()].concat(rawParty());
    const raw = raws.find(x => x && (x.id === f.id || x.name === f.name));
    const list = raw && (raw.gear || raw.equipment || raw.equip);
    if (Array.isArray(list) && list.length) {
        return list.map(g => ({
            slot: String(g.slot || g.type || ''),
            name: String(g.name || g.n || '未装备'),
            q: String(g.quality || g.q || ''),
            d: String(g.desc || g.d || ''),
        }));
    }
    return null;
}
function gearHTML(f) {
    const gear = gearOf(f);
    if (!gear) return '<div class="gearbox"><div class="gearitem empty"><i>—</i><div class="gi"><b>装备快照未提供</b><span>词条见属性面板「词条」栏</span></div></div></div>';
    return '<div class="gearbox">' + gear.map(g => {
        const empty = !g.name || /未装备/.test(g.name);
        return `<div class="gearitem${empty ? ' empty' : ''}" style="--qc:${QUALITY_RGB[g.q] || '138,133,120'}">`
            + `<i>${esc((g.slot || '装').slice(0, 1))}</i>`
            + `<div class="gi"><b>${esc(g.name)}</b><span>${esc(g.d || g.slot || '—')}</span></div></div>`;
    }).join('') + '</div>';
}
function buffListHTML(f) {
    const list = f.status || [];
    if (!list.length) return '<div class="dim">身上没有状态</div>';
    return list.map(s => {
        const e = s.lexId ? LEXICON_BY_ID.get(s.lexId) : null;
        return `<div class="buffrow" data-st="${esc(f.id)}" data-sid="${esc(s.id)}" style="--bc:${statusColor(s)}">`
            + `<i>${esc((s.name || s.id || '?').slice(0, 1))}</i>`
            + `<div class="bi2"><b>${esc(s.name || s.id)}${s.lv ? ' ' + roman(s.lv) : ''}</b><span>${esc(e && e.desc ? e.desc : (describeElementStatus(s)|| (s.aura ? '光环 · 载体失效才解除' : '')))}</span></div>`
            + `<em>${s.aura ? '常驻' : num(s.turns) + ' 回合'}</em></div>`;
    }).join('');
}
function statHTML(st) {
    const s = (st && st.stat) || {};
    const rate = num(s.all) ? Math.round(num(s.hit) / num(s.all) * 100) : 0;
    return [['造成伤害', num(s.dealt)], ['承受伤害', num(s.taken)], ['治疗量', num(s.heal)],
        ['命中率', rate + '%'], ['出手次数', num(s.acts)], ['最重一击', num(s.best)]]
        .map(([k, v]) => `<div class="sv"><span>${k}</span><b>${v}</b></div>`).join('');
}
function bagHTML(f) {
    if (U.bagTab === 'skill') {
        const sks = (f.skills || []).map(s => normalizeCardLite(s, f)).filter(Boolean);
        return { cls: 'bag-g cardgrid', cnt: sks.length + ' 张', html: sks.map((c, i) => cardHTML(c, i, '', 'bag')).join('') || '<div class="dim">没有技能</div>' };
    }
    const items = f.items || [];
    return {
        cls: 'bag-g',
        cnt: items.length + ' 件',
        html: items.length ? items.map((it, i) => `<div class="gearitem" style="--qc:${QUALITY_RGB[it.quality] || '138,133,120'}" data-bagitem="${i}">`
            + `<i>物</i><div class="gi"><b>${esc(it.name || '道具')}</b><span>${esc(cardDesc(normalizeCardLite(it, f)) || '一次性')}</span></div></div>`).join('')
            : '<div class="dim">没有携带物品</div>',
    };
}
/** 角色页的卡牌只需要展示字段，不必走引擎的 normalizeCard。 */
function normalizeCardLite(s, owner) {
    if (!s) return null;
    const c = Object.assign({}, s);
    c.kind = c.kind || (num(c.power) > 0 ? 'atk' : 'act');
    c.cost = { mp: num(c.mp != null ? c.mp : (c.cost && c.cost.mp)), sp: num(c.sp != null ? c.sp : (c.cost && c.cost.sp)) };
    c.ownerId = owner ? owner.id : '';
    const effect=resolveCardEffect(c,owner);if(effect)c.resolvedEffect=effect;
    return c;
}
function charHTML(st) {
    const allies = st ? (st.allies || []) : prepUnits(null, rawSignal()).allies;
    const idx = clamp(U.charIdx, 0, Math.max(0, allies.length - 1));
    const f = allies[idx] || null;
    const sel = allies.map((u, i) => `<button class="c6-sel${i === idx ? ' on' : ''}" data-char="${i}" style="--ec:${ecOf(u.id || u.name)}">`
        + `<i>${esc((u.name || '?').slice(0, 1))}</i><b>${esc(u.name)}</b><span>Lv${num(u.level, 1)}</span></button>`).join('');
    const bag = f ? bagHTML(f) : { cls: 'bag-g', cnt: '—', html: '<div class="dim">没有可显示的角色</div>' };
    const hp = f ? f.hp || { cur: 0, max: 0 } : { cur: 0, max: 0 };
    const mp = f ? f.mp || { cur: 0, max: 0 } : { cur: 0, max: 0 };
    const sp = f ? f.sp || { cur: 0, max: 0 } : { cur: 0, max: 0 };
    return `<section class="scr${U.screen === 'char' ? ' on' : ''}" data-s="char"><div class="chr">`
        + `<div class="chr-hd"><div class="csel" id="charSel">${sel || '<span class="cl-dim">没有角色快照</span>'}</div>`
        + `<div class="chr-src${st ? '' : ' mock'}"><i></i><span>${st ? '引擎状态 · 战斗中' : '角色快照 · 未开战'}</span></div></div>`
        + '<div class="chr-body">'
        + '<aside class="chr-left">'
        + `<div class="portrait" id="chrPortrait"><div class="pav" id="chrAv">${esc(f ? (f.name || '?').slice(0, 1) : '—')}</div>`
        + `<div class="pnm"><b>${esc(f ? f.name : '—')}</b><span>Lv${num(f && f.level, 1)} · ${num(f && f.tier, 1)} 阶</span></div></div>`
        + `<div class="gear" id="gearBox">${f ? gearHTML(f) : ''}</div>`
        + '<div class="res" id="resBox">'
        + `<div class="rrow"><span class="lb">HP</span><div class="bar hp"><i style="width:${pct(hp.cur, hp.max)}%"></i></div><span class="num">${Math.round(num(hp.cur))} / ${Math.round(num(hp.max))}</span></div>`
        + `<div class="rrow"><span class="lb">MP</span><div class="bar mp"><i style="width:${pct(mp.cur, mp.max)}%"></i></div><span class="num">${Math.round(num(mp.cur))} / ${Math.round(num(mp.max))}</span></div>`
        + `<div class="rrow"><span class="lb">SP</span><div class="bar sp"><i style="width:${pct(sp.cur, sp.max)}%"></i></div><span class="num">${Math.round(num(sp.cur))} / ${Math.round(num(sp.max))}</span></div>`
        + '</div></aside>'
        + `<main class="chr-mid attrpanel" id="attrPanel">${f ? attrPanelHTML(f) : '<div class="dim">没有角色</div>'}</main>`
        + '<aside class="chr-right">'
        + `<div class="side-hd"><b>状态效果</b><span>${f && (f.status || []).length ? (f.status || []).length + ' 项' : '—'}</span></div>`
        + `<div class="bufflist" id="buffBox">${f ? buffListHTML(f) : '<div class="dim">—</div>'}</div>`
        + `<div class="side-hd"><b>本次遭遇</b><span>${st ? '第 ' + num(st.round, 1) + ' 回合' : '未开战'}</span></div>`
        + `<div class="stat" id="statBox">${statHTML(st)}</div>`
        + '</aside></div>'
        + '<div class="bag"><div class="bag-hd"><b>物品栏</b><div class="bag-f" id="bagF">'
        + `<button class="${U.bagTab === 'item' ? 'on' : ''}" data-bag="item">物品</button><button class="${U.bagTab === 'skill' ? 'on' : ''}" data-bag="skill">技能</button>`
        + `</div><span class="bag-cnt">${esc(bag.cnt)}</span></div>`
        + `<div class="${bag.cls}" id="bagGrid">${bag.html}</div></div>`
        + '</div></section>';
}

/* ============================ 结算面板 ============================ */

function rboxHTML() {
    const r = U.result;
    if (!r) return '';
    const s = r.stat || {};
    const rate = num(s.all) ? Math.round(num(s.hit) / num(s.all) * 100) : 0;
    const sub = `用了 <b>${num(r.round, 1)}</b> 回合结束战斗<br>`
        + `造成伤害 <b>${num(s.dealt)}</b> · 承受 <b>${num(s.taken)}</b> · 治疗 <b>${num(s.heal)}</b><br>`
        + `出手 <b>${num(s.acts)}</b> 次 · 命中率 <b>${rate}%</b> · 最重一击 <b>${num(s.best)}</b>`;
    const inj = `<div class="inj"><div class="inj-hd">注入正文${r.queued ? '（已入队）' : (r.test ? '（测试战不回灌）' : '（未入队）')}</div>`
        + `<pre>${esc(r.report || '没有战报')}</pre></div>`;
    const digest = r.digest ? `<div class="digest"><div class="dg-hd">战报回顾 · 最近 28 条</div><pre>${esc(r.digest)}</pre></div>` : '';
    return outcome(r.title) + `<div class="rt">${esc(r.title)}</div><div class="rs">${sub}</div>`
        + inj + digest
        + '<div class="rbtns"><button class="rbtn primary" data-v7="again">再打一场</button>'
        + '<button class="rbtn" data-v7="prep">回到简报</button>'
        + '<button class="rbtn" data-v7="close">关闭</button></div>';
}
function resultHTML() {
    return `<div class="result${U.result ? ' on' : ''}" id="result"><div class="rbox" id="rbox">${rboxHTML()}</div></div>`;
}

/* ============================ 外壳 ============================ */

function toolsHTML(st) {
    return '<header class="tools"><div class="brand"><i></i>交战 · v7</div>'
        + '<div class="seg" id="pageSeg">'
        + `<button class="${U.screen === 'prep' ? 'on' : ''}" data-v7="prep">简报</button>`
        + `<button class="${U.screen === 'btl' ? 'on' : ''}" data-v7="btl">交战</button>`
        + `<button class="${U.screen === 'char' ? 'on' : ''}" data-v7="char">角色</button>`
        + '</div><div class="spacer"></div>'
        + '<button type="button" data-v7="visuals" class="vt-mode" title="切换特效档位：标准、极致、精简">特效</button>'
        + '<details class="sky-more"><summary>更多</summary><div><button data-v7="step" style="display:none">AI 一步</button><button data-v7="fast">跳过结算</button><button data-v7="finish">结束/收战</button></div></details>'
        + `<span class="tool-btn">${st ? '第 ' + num(st.round, 1) + ' 回合' : '待战'}</span></header>`;
}
function fullHTML(st, sig) {
    return `<style>${BATTLE_V7_CSS}${V7_EXTRA_CSS}${battlePolish}${runeCSS}${backCSS}${realmCSS}${theatreCSS}${STAR_PANEL_CSS}</style><div id="v7-root"><div id="app">`
        + toolsHTML(st)
        + `<div class="stage">${prepHTML(st, sig)}${btlHTML(st)}${charHTML(st)}</div>`
        + resultHTML()
        + '<svg id="arrowLayer" xmlns="http://www.w3.org/2000/svg"></svg>'
        + '<div id="floatLayer"></div><div class="toast" id="toast"></div>'
        + battleStarModalHTML()
        + '</div></div>';
}

/* ============================ 绘制 ============================ */

function paint() {
    if (!shadow) return;
    const st = stNow();
    const sig = rawSignal();

    // 换了一场：清掉演出与战报
    if (st && U.battleSeed && (st.seed !== U.battleSeed || (st.lab||null)!==labSession)) resetForNewBattle();
    if (!st && labSession) worldEnabled=storyWorld;
    if (st && !U.battleSeed) {
        U.battleSeed = st.seed;
        labSession=st.lab||null;
        worldEnabled=st.test ? st.lab?.world!==false : storyWorld;
        U.auto=false;
    }
    if (st && st.test && !U.testAutoOpened) { U.testAutoOpened = true; U.screen = 'btl'; }
    if (!st && U.screen === 'btl') U.screen = 'prep';

    if (st && !st.over) {
        try { U.cards = ctx.combatV7.cards() || []; } catch (_) { U.cards = []; }
    } else {
        U.cards = [];
    }
    // 补齐还没消费的事件：首次挂载、刷新恢复、换了一场
    if (st && !U.busy && !U.view) drainEvents(st, true);

    // 首次（或测试用的假 Shadow）直接整份写进去
    if (!q('#v7-root')) {
        shadow.innerHTML = fullHTML(st, sig);
        if (!q('#v7-root')) return;
    }

    // 增量：切屏只切 class，动态内容逐块刷新
    qa('.scr').forEach(s => s.classList.toggle('on', s.getAttribute('data-s') === U.screen));
    qa('#pageSeg button').forEach(b => b.classList.toggle('on', b.getAttribute('data-v7') === U.screen));
    qa('[data-v7="step"]').forEach(step=>{if(step.style)step.style.display=st?.test?'':'none'});
    const tb = q('.tools .tool-btn');
    if (tb) tb.textContent = st ? '第 ' + num(st.round, 1) + ' 回合' : '待战';

    // 箭头层与飘字层挂在 #app 上（不在 .stage 内），离开交战页必须收掉，
    // 否则上一段演出留下的箭头会压在角色页 / 简报页上
    if (U.screen !== 'btl') {
        clearWorld();cuePlayer.clear();clearArrow();
        closeStarDisplay();
        const fl = q('#floatLayer');
        if (fl) fl.innerHTML = '';
        qa('.chip').forEach(c => c.classList.remove('act', 'tgt'));
    }

    const v = vst();
    if (U.screen === 'prep') {
        const holder = q('.scr[data-s="prep"]');
        if (holder) holder.outerHTML = prepHTML(st, sig);
    } else if (U.screen === 'char') {
        const holder = q('.scr[data-s="char"]');
        if (holder) holder.outerHTML = charHTML(st);
    } else if (v) {
        if (!U.introduced && !v.over && !U.busy) {
            U.introduced = true;
            if (!worldEnabled && v.round === 1 && !v.actions && U.detail !== 2) opening(q('#field'),v);
        }
        renderChips(v);
        renderAxis(v);
        renderStatusBar(v);
        renderDomain(v);
        renderTurnFlag(v);
        renderDock(v);
        paintLog();
    }
    renderCtrl();
    const res = q('#result');
    if (res) {
        res.classList.toggle('on', !!U.result);
        setHTML('#rbox', rboxHTML());
    }
    if (U.screen === 'btl') resizeFX();

    if (U.aiTimer) { clearTimeout(U.aiTimer); U.aiTimer = null; }
    if (U.suspended) return;                 // 对战层收起来时：不排 AI、不自动收战
    if (st && st.over) scheduleFinish();
    else if (U.screen === 'btl' && st && !U.busy) scheduleAI();
}

function resetForNewBattle() {
    clearWorld();
    cuePlayer.clear();
    closeStarDisplay();
    U.starModels = [];
    U.introduced = false;
    setHTML('#floatLayer','');
    hideCard();
    stopTimers();
    U.paused = false;
    U.handActor='';
    U.battleSeed = '';
    U.sel = null;
    U.result = null;
    U.finished = false;
    U.testAutoOpened = false;
    U.view = null;
    U.busy = false;
    U.token += 1;
    U.evCursor = 0;
    U.seq = 0;
    U.log = [];
    U.lastActorId = '';
    U.lastActorWasAI = false;
    U.chain = 0;
    U.supportPick = '';
    U.screen = 'prep';
    const bd = q('#fieldLog');
    if (bd) bd.innerHTML = '';
}

/** 把已有事件一次性补进战报（刷新恢复 / 跳过结算用），不播动画。 */
function drainEvents(st, instant) {
    const evs = (st && st.events) || [];
    if (U.evCursor >= evs.length) return 0;
    const v = U.view || snapState(st);
    for (let i = U.evCursor; i < evs.length; i++) {
        const ev = evs[i];
        applyEventToView(v, ev);
        logEvent(ev, v);
    }
    U.evCursor = evs.length;
    return evs.length;
}

/* ============================ 提示 ============================ */

let toastTimer = null;
function toast(msg, type) {
    const t = q('#toast');
    if (t) {
        t.textContent = msg;
        t.classList.add('on');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => t.classList.remove('on'), 1800);
        return;
    }
    try { ctx && ctx.toast ? ctx.toast(msg, type || 'info') : console.info(msg); } catch (_) { /* noop */ }
}

/* ============================ 星纹面板（共享组件适配） ============================ */

/** 懒挂载展示层控制器：modal/iframe 在 Shadow DOM 内，window 消息与 Esc 由 B 的接口接收。 */
function ensureStarPanel() {
    if (starPanel) return starPanel;
    if (typeof window === 'undefined') return null;
    const modal = q('#starModal');
    const frame = q('#starFrame');
    if (!modal || !frame) return null;
    try {
        starPanel = createStarPanel({
            modal,
            frame,
            side: q('#starSideBody'),
            back: q('#starBack'),
            messageTarget: window,
            keyTarget: window,
            source: 'battle',
        });
    } catch (err) {
        console.warn('[WOA] 星纹展示层不可用', err);
        starPanel = null;
    }
    return starPanel;
}
function disposeStarPanel() {
    if (!starPanel) return;
    try { starPanel.destroy(); } catch (_) { /* noop */ }
    starPanel = null;
}
function closeStarDisplay() {
    if (starPanel && starPanel.isOpen()) {
        try { starPanel.close(); } catch (_) { /* noop */ }
    }
}
function starDisplayOpen() {
    return !!(starPanel && starPanel.isOpen());
}
/** 二次点已选牌：只读展示当前真实卡模型，不提交、不改目标。 */
function openStarDisplay(star, opener) {
    if (!star || !star.id || U.busy || U.suspended) return false;
    if (starDisplayOpen()) return false;
    const ctl = ensureStarPanel();
    if (!ctl) { toast('星纹展示层不可用', 'warn'); return false; }
    try {
        return ctl.open(star, { source: 'battle', opener: opener || null });
    } catch (err) {
        console.warn('[WOA] 星纹展示失败', err);
        return false;
    }
}
function starColorOf(star) {
    try {
        const rs = runes(star);
        return (rs[0] && rs[0].color) || '#e6c65c';
    } catch (_) { return '#e6c65c'; }
}
/** Esc：优先让展示层自己收（保持返回交战与焦点恢复）；否则收掉选中/旧预览。 */
function onKeydown(ev) {
    if (!ev || ev.key !== 'Escape') return;
    if (starDisplayOpen()) return;
    const legacy = q('.spell-preview-modal');
    if (legacy && legacy.remove) { legacy.remove(); return; }
    if (U.sel && !U.busy) { U.sel = null; paint(); }
}

/* ============================ 演出层 ============================ */

function wait(ms, tk) {
    return new Promise(res => {
        let left = Math.max(16, Math.round(ms / (U.speed || 1)));
        const t = setInterval(() => {
            if (tk !== undefined && U.token !== tk) { clearInterval(t); res(false); return; }
            if (U.paused || U.suspended) return;
            left -= 30;
            if (left <= 0) { clearInterval(t); res(true); }
        }, 30);
    });
}
function layerOrigin() {
    const el = q('#floatLayer') || q('#arrowLayer');
    if (!el || !el.getBoundingClientRect) return { left: 0, top: 0 };
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top };
}
function avatarEl(id) {
    const chip = chipOf(id);
    return chip ? chip.querySelector('.av') : null;
}
function drawArrow(fromEl, toEl, color) {
    const svg = q('#arrowLayer');
    // 箭头层挂在 #app 上，切到角色页/简报页时不能画，否则会压在别的页面上
    if (!svg || !fromEl || !toEl || U.screen !== 'btl') return;
    const o = layerOrigin();
    const a = fromEl.getBoundingClientRect(), b = toEl.getBoundingClientRect();
    const x1 = a.left + a.width / 2 - o.left, y1 = a.top + a.height / 2 - o.top;
    const x2 = b.left + b.width / 2 - o.left, y2 = b.top + b.height / 2 - o.top;
    const dx = x2 - x1, dy = y2 - y1;
    const dist = Math.max(40, Math.hypot(dx, dy));
    const ux = dx / dist, uy = dy / dist;
    const vertical = Math.abs(dy) > Math.abs(dx);
    const bow = vertical ? Math.min(120, dist * 0.18) : Math.min(80, dist * 0.12);
    const cx = (x1 + x2) / 2 + (vertical ? bow : 0);
    const cy = (y1 + y2) / 2 + (vertical ? 0 : bow);
    const pad = 26;
    const sx = x1 + (vertical ? 0 : ux * pad), sy = y1 + (vertical ? uy * pad : 0);
    const ex = x2 - (vertical ? 0 : ux * pad), ey = y2 - (vertical ? uy * pad : 0);
    const d = `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`;
    const ang = Math.atan2(ey - cy, ex - cx);
    const ah = 10, spread = 0.44;
    const p1 = `M ${ex} ${ey} L ${ex - ah * Math.cos(ang - spread)} ${ey - ah * Math.sin(ang - spread)}`;
    const p2 = `M ${ex} ${ey} L ${ex - ah * Math.cos(ang + spread)} ${ey - ah * Math.sin(ang + spread)}`;
    svg.innerHTML = `<path class="arr-glow" d="${d}" stroke="rgb(${color})"/>`
        + `<path class="arr-line" d="${d}" stroke="rgb(${color})"/>`
        + `<path class="arr-head" d="${p1}" stroke="rgb(${color})"/>`
        + `<path class="arr-head" d="${p2}" stroke="rgb(${color})"/>`
        + `<circle class="arr-tip" cx="${ex}" cy="${ey}" r="13" stroke="rgb(${color})"/>`;
    svg.classList.add('on');
}
function clearArrow() {
    const svg = q('#arrowLayer');
    if (!svg) return;
    svg.classList.remove('on', 'dim');
    svg.innerHTML = '';
}
function showCard(info, full) {
    const wrap = q('#cardwrap'), flip = q('#flipcard'), front = q('#frontFace');
    if (!wrap || !flip || !front) return;
    q('.mid')?.classList.add('v7-casting');
    const start = info.source?.getBoundingClientRect(), stage = q('#field')?.getBoundingClientRect();
    if (start && stage) {
        wrap.style.setProperty('--launch-x', (start.left+start.width/2-stage.left-stage.width/2)+'px');
        wrap.style.setProperty('--launch-y', (start.top+start.height/2-stage.top-stage.height/2)+'px');
    }
    q('#lane')?.classList.remove('vt-release');
    wrap.style.setProperty('--fromY', info.fromAlly ? '96px' : '-96px');
    wrap.classList.remove('in', 'out');
    wrap.classList.add('cast-inline');
    wrap.classList.add('pre');
    flip.classList.remove('flip');
    flip.classList.toggle('slim', !full);
    flip.style.setProperty('--ec', info.ec);
    setHTML('#flipcard .back', cardBack(info.rs, info.quality, info.attack));
    front.style.setProperty('--ec', info.ec);
    front.style.setProperty('--rune', info.rs[0]?.color || 'gold');
    setHTML('#frontFace .f-sig', crest(info.rs));
    setHTML('#frontFace .vr-strip', strip(info.rs));
    const altar=q('.vr-altar');
    if (altar) {
        altar.style.setProperty('--vr-rate', String((U.speed || 1)*(full ? 1 : 1.6)));
        altar.innerHTML = regalia(info.realm) + mandala(info.rs);
    }
    const field = q('#field');
    const spellPanel = q('#combatSpell');
    if (field && spellPanel) {
        const panel = effectPanelHTML(info.raw, info.rs);
        field.classList.toggle('spell-open', !!panel);
        spellPanel.hidden = !panel;
        spellPanel.innerHTML = panel;
        if (panel) {
            if (spellPanel.setAttribute) spellPanel.setAttribute('data-panel', 'effect');
        } else if (spellPanel.removeAttribute) spellPanel.removeAttribute('data-panel');
        field.style.setProperty('--spell', info.rs[0]?.color || '#e6c65c');
    }
    setText('#fGlyph', info.glyph);
    setText('#fCost', info.cost);
    const cd = q('#fCd');
    if (cd) { cd.textContent = info.cd || ''; cd.style.display = info.cd ? '' : 'none'; }
    setText('#fName', info.name);
    setText('#fDesc', info.desc || '');
    const cast = q('#cast');
    if (cast) cast.style.setProperty('--ec', info.ec);
    setText('#castName', info.name);
    setText('#castBy', info.by);
    const lane = q('#lane'); if (lane) lane.classList.add('lit');
    const svg = q('#arrowLayer'); if (svg) svg.classList.add('dim');
    void wrap.offsetWidth;
    wrap.classList.remove('pre');
    wrap.classList.add('in');
}
function flipCard() { const f = q('#flipcard'); if (f) f.classList.add('flip'); }
function hideCard() {
    q('#lane')?.classList.remove('vt-release');
    light(q('#field'));
    q('.mid')?.classList.remove('v7-casting');
    const wrap = q('#cardwrap');
    if (wrap) { wrap.classList.remove('in', 'cast-inline'); wrap.classList.add('out'); }
    const cast = q('#cast'); if (cast) { cast.classList.remove('on', 'cast-origin'); cast.style.removeProperty('--cast-x'); cast.style.removeProperty('--cast-y'); }
    const lane = q('#lane'); if (lane) lane.classList.remove('lit');
    const svg = q('#arrowLayer'); if (svg) svg.classList.remove('dim');
    const field = q('#field');
    const spellPanel = q('#combatSpell');
    if (field) field.classList.remove('spell-open');
    if (spellPanel) {
        spellPanel.hidden = true;
        spellPanel.innerHTML = '';
        if (spellPanel.removeAttribute) spellPanel.removeAttribute('data-panel');
    }
}

/* ---------- 粒子 ---------- */
function resizeFX() {
    const cvs = q('#fx');
    if (!cvs || !cvs.getBoundingClientRect) return;
    const r = cvs.getBoundingClientRect();
    const dpr = (typeof devicePixelRatio === 'number' && devicePixelRatio) || 1;
    cvs.width = Math.max(1, Math.round(r.width * dpr));
    cvs.height = Math.max(1, Math.round(r.height * dpr));
}
function playFX(ec, small, palette, level) {
    if (U.detail === 2 || reduced()) return;
    const cvs = q('#fx');
    if (!cvs || !cvs.getContext) return;
    resizeFX();
    const W = cvs.width, H = cvs.height;
    const rgb = String(ec || '201,162,39').split(',').map(Number);
    const dpr = (typeof devicePixelRatio === 'number' && devicePixelRatio) || 1;
    const n = Math.round(((small ? 20 : 36) + level * (small ? 3 : 9)) * (U.detail===1 ? 1 : .58));
    if (U.fx.parts.length > 150-n) U.fx.parts.splice(0,U.fx.parts.length+n-150);
    for (let i = 0; i < n; i++) {
        const a = Math.random() * 6.2832, sp = (40 + Math.random() * 240) * dpr;
        U.fx.parts.push({
            color: palette[i % palette.length] || rgb,
            x: W / 2 + Math.cos(a) * 20, y: H * 0.5 + Math.sin(a) * 20,
            vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 30,
            life: 0, max: 0.5 + Math.random() * 0.6,
            r: (1 + Math.random() * 2.4) * dpr,
        });
    }
    U.fx.tint = { life: 0, max: 0.7, ec: rgb };
    U.fx.flash = { life: 0, max: 0.28 };
    if (!U.fx.running) { U.fx.running = true; U.fx.frame = requestAnimationFrame(loopFX); }
}
function loopFX(now) {
    if (U.paused || U.suspended) { U.fx.running = false; return; }
    const cvs = q('#fx');
    if (!cvs || !cvs.getContext) { U.fx.running = false; return; }
    const g = cvs.getContext('2d');
    const W = cvs.width, H = cvs.height;
    const dt = Math.min(.08, (now - (U.fx.last || now)) * U.speed / 1000);
    U.fx.last = now;
    g.clearRect(0, 0, W, H);
    const fx = U.fx;
    if (fx.tint) {
        fx.tint.life += dt;
        const k = 1 - fx.tint.life / fx.tint.max;
        if (k <= 0) fx.tint = null;
        else {
            const gr = g.createRadialGradient(W / 2, H * 0.5, 0, W / 2, H * 0.5, Math.min(W, H) * 0.55);
            gr.addColorStop(0, `rgba(${fx.tint.ec.join(',')},${0.18 * k})`);
            gr.addColorStop(1, `rgba(${fx.tint.ec.join(',')},0)`);
            g.fillStyle = gr; g.fillRect(0, 0, W, H);
        }
    }
    if (fx.flash) {
        fx.flash.life += dt;
        const k = 1 - fx.flash.life / fx.flash.max;
        if (k <= 0) fx.flash = null;
        else { g.fillStyle = `rgba(255,255,255,${0.1 * k})`; g.fillRect(0, 0, W, H); }
    }
    for (let i = fx.parts.length - 1; i >= 0; i--) {
        const p = fx.parts[i];
        p.life += dt;
        if (p.life >= p.max) { fx.parts.splice(i, 1); continue; }
        p.x += p.vx * dt; p.y += p.vy * dt;
        const drag = 0.985 ** (dt * 60);
        p.vy += 40 * dt; p.vx *= drag; p.vy *= drag;
        const k = 1 - p.life / p.max;
        g.beginPath();
        g.arc(p.x, p.y, p.r * (0.4 + k), 0, 6.2832);
        g.fillStyle = `rgba(${p.color.join(',')},${0.75 * k})`;
        g.fill();
    }
    if (fx.parts.length || fx.tint || fx.flash) fx.frame = requestAnimationFrame(loopFX);
    else { fx.running = false; g.clearRect(0, 0, W, H); }
}

/* ---------- 飘字 / 震屏 ---------- */
function floatAt(id, val, cls) {
    const layer = q('#floatLayer');
    const el = avatarEl(id);
    if (!layer || !el || !layer.appendChild || U.screen !== 'btl') return;
    const o = layerOrigin();
    const r = el.getBoundingClientRect();
    const d = document.createElement('div');
    d.className = 'dmg ' + (cls || '');
    d.textContent = typeof val === 'number' ? (val > 0 ? '+' + val : String(val)) : String(val);
    d.style.left = (r.left + r.width / 2 - o.left) + 'px';
    d.style.top = (r.top + r.height / 2 - o.top) + 'px';
    layer.appendChild(d);
    setTimeout(() => { if (d.parentNode) d.parentNode.removeChild(d); }, 1200);
}
function shakeField() {
    const f = q('#field');
    if (!f) return;
    f.classList.remove('shake');
    void f.offsetWidth;
    f.classList.add('shake');
}
function markTarget(id) { const c = chipOf(id); if (c) c.classList.add('tgt'); }
function clearTargetsAll() { qa('.chip').forEach(c => c.classList.remove('tgt', 'pick')); }

function isFullActor(st, f) {
    if (!f) return false;
    if (f.side === 'ally') { const h = heroOf(st); return !!(h && h.id === f.id); }
    if (f.boss) return true;
    const foes = (st.enemies || []).filter(x => x && x.alive);
    const maxLv = foes.reduce((a, b) => Math.max(a, num(b.level, 1)), 0);
    return num(f.level, 1) >= 7 && num(f.level, 1) >= maxLv;
}
function rawCardOf(f, name) {
    if (!f || !name) return null;
    const all = (f.skills || []).concat(f.items || []);
    return all.find(s => s && (s.name || s.n) === name) || null;
}

function isElementEvent(ev) {
    return /^element(?:-|$)/.test(String(ev?.kind || ''));
}

function effectEntryFor(card, ev) {
    const chain = effectChainOf(card);
    if (!chain.length) return ev || {};
    const found = chain.find(e => e.effectId && e.effectId === ev?.effectId)
        || (!ev?.effectId?chain.find(e=>e.name===ev?.name):null);
    if(!found)return ev||{};
    // 新版元素组合协议把视觉元数据放在 ResolvedEffect 链上，保留事件字段作为覆盖层。
    return { ...found, ...ev, elements: found.elements || card?.resolvedEffect?.elements || [] };
}

/**
 * 一次引擎行动 = 一段演出。
 * 六段式：箭头 → 卡背 → 翻面 → 特效 → 结算 → 收场。
 * 主角与 Boss 走完整档，杂兵与 AI 连续行动走精简档。
 */
async function perform(evs, pre, post, tk, opts) {
    opts = opts || {};
    const actor = findIn(pre, pre.activeId);
    const first = evs.find(e => e.skill && e.actorId === actor?.id && !['assist','counter','thorns'].includes(e.kind)) || evs.find(e => e.skill);
    const opened = evs.find(e=>(e.kind==='element-domain'||(e.kind==='aura'&&e.auraKind==='skill'))&&e.ownerId===actor?.id);
    const source = opened && post?.auras?.find(a=>a.auraId===opened.auraId)?.source;
    const name = opts.card?.name || source || first?.skill || opened?.name || '';
    const tgtIds = [];
    evs.forEach(e => {
        if ((e.kind === 'hit' || e.kind === 'miss' || e.kind === 'effect' || isElementEvent(e)) && e.targetId && !tgtIds.includes(e.targetId)) tgtIds.push(e.targetId);
    });
    const isAtk = evs.some(e => e.kind === 'hit' || e.kind === 'miss');
    const full = U.detail !== 2 && !opts.slim && isFullActor(pre, actor);

    if (!name || opts.fast) {
        // 没有牌面可演（跳过回合 / 快进）：直接落战报
        for (const ev of evs) { applyEventToView(pre, ev); logEvent(ev, pre); }
        catchUp(pre, post);
        renderChips(pre); renderAxis(pre); renderStatusBar(pre); renderDomain(pre); renderTurnFlag(pre); paintLog();
        return true;
    }

    if(world && actor){
        const help=tgtIds.filter(id=>id!==actor.id&&findIn(pre,id)?.side===actor.side);
        world.aim(actor.id,help);
        for(let i=0;i<65&&world?.moving();i++)if(!await wait(30,tk))return false;
    }
    // ① 出手者滚到正中，对面归位；滚到位再开演
    const ownVp = actor && actor.side === 'ally' ? q('#allyChips') : q('#foeChips');
    const oppVp = actor && actor.side === 'ally' ? q('#foeChips') : q('#allyChips');
    resetChipsScroll(oppVp);
    const chip = actor ? chipOf(actor.id) : null;
    const moved = centerChip(ownVp, chip);
    qa('.chip').forEach(c => c.classList.remove('act'));
    if (chip) { chip.classList.add('act'); const av = chip.querySelector('.av'); if (av) av.classList.add('on'); }
    renderTurnFlag(pre);
    if (!await wait(moved ? 340 : 120, tk)) return false;

    // ② 箭头
    const from = actor ? avatarEl(actor.id) : null;
    const to = tgtIds.length ? avatarEl(tgtIds[0]) : from;
    const arrowCl = actor && actor.side === 'ally' ? '201,162,39' : '212,88,72';
    if (!world && from && to && from !== to) drawArrow(from, to, arrowCl);
    tgtIds.forEach(markTarget);
    if (!tgtIds.length && actor) markTarget(actor.id);
    if (!await wait(world?45:full ? 460 : 300, tk)) return false;

    // ③ 卡背
    const raw = opts.card || rawCardOf(actor, name);
    const useCue = (world || cuePlayer.enabled) && U.screen === 'btl' && U.detail !== 2 && !reduced();
    const launchCue = (src, dst, data, event, duration) => useCue &&
        cuePlayer.launch(q('#floatLayer'),src,dst,data,event,duration,{
            valid:()=>tk===U.token && U.screen==='btl' && U.detail!==2,
            world:!!world, stamp:world?.stamp, paused:()=>U.paused || U.suspended,
            speed:()=>U.speed || 1,
        });
    const rs = runes(raw);
    const palette = rs.map(r=>r.color.slice(1).match(/../g).map(h=>parseInt(h,16)));
    light(q('#field'),school(raw,rs));
    if (!useCue && U.detail === 1 && U.screen === 'btl') flight(q('#floatLayer'),from,q('#field'),school(raw,rs),rs[0]?.lv || 1,360/U.speed,U.detail,false);
    clearArrow();
    if (!useCue && !world) showCard({
        source: from, raw, rs, realm: realmKind(raw), quality: raw?.quality || raw?.q, attack: isAtk,
        fromAlly: !!(actor && actor.side === 'ally'),
        ec: raw ? qcOf(raw) : ecOf(actor ? actor.id : ''),
        glyph: (name || '技').slice(0, 1),
        cost: realmKind(raw) || (isAtk ? '攻 1' : '动 1'),
        cd: raw && raw.cd > 0 ? 'CD ' + raw.cd : '',
        name,
        desc: effectSummaryOf(raw) || inscription(rs) || (raw ? cardDesc(raw) : ''),
        by: actor ? actor.name + ' · Lv' + num(actor.level, 1) : '',
    }, full);
    const cast = q('#cast');
    if (cast && from) {
        const fr = from.getBoundingClientRect(), field = q('#field')?.getBoundingClientRect();
        if (field) {
            cast.classList.add('cast-origin');
            cast.style.setProperty('--cast-x', `${fr.left + fr.width / 2 - field.left}px`);
            cast.style.setProperty('--cast-y', `${fr.top + fr.height / 2 - field.top - 34}px`);
        }
        cast.classList.add('on');
    }
    if (!await wait(full ? 180 : 110, tk)) return false;
    q('#lane')?.classList.add('vt-release');
    let strikes = 0;
    const prefixes=new Set(evs.filter(e=>e.kind==='prefix-start').map(e=>e.effectId));
    const playedEffects = new Set();
    const pendingZones = [];
    const playElementVisual = async (effectEvent, isDomain = false) => {
        const key = `${effectEvent.effectId || effectEvent.name || 'element'}:${effectEvent.kind}:${opened?'':effectEvent.targetId || ''}`;
        if(world && !isDomain && !effectEvent.hop && effectEvent.kind!=='prefix-start' && effectEvent.kind!=='element-zone' && (prefixes.size || opened))return true;
        if(prefixes.has(effectEvent.effectId)&&effectEvent.kind!=='prefix-start'&&!effectEvent.hop&&effectEvent.kind!=='element-zone')return true;
        if (!effectEvent.hop && playedEffects.has(key)) return true;
        if(isDomain && world){
            const nextAura=post.auras?.find(a=>a.auraId===effectEvent.auraId);
            const ms=opts.slim?880:1900;
            if(nextAura && !reduced() && U.detail!==2 && world.open(nextAura,ms)){
                const done=await wait(ms,tk);
                if(done)world?.resetCast();
                return done;
            }
            return true;
        }
        const sourceCard=rawCardOf(findIn(pre,effectEvent.actorId),effectEvent.skill)||raw;
        const entry = { ...effectEntryFor(sourceCard, effectEvent), op: isDomain ? 'domain' : (effectEvent.kind === 'element-zone' ? 'zone' : '') };
        const zoneTargetId = effectEvent.targetId || (effectEvent.zoneSide === 'enemy' ? tgtIds[0] : actor?.id);
        const dest = isDomain ? q('#field') : (zoneTargetId ? avatarEl(zoneTargetId) : from);
        const cueDuration = world ? opts.slim ? 135 : 245 : entry.op === 'zone' || entry.op === 'domain' ? 700 : 420;
        const launched = launchCue(avatarEl(effectEvent.fromId || effectEvent.actorId || actor?.id),dest,{...raw,resolvedEffect:entry},{...effectEvent,op:entry.op},cueDuration);
        if (launched || effectStep(q('#floatLayer'), from || q('#field'), dest || q('#field'), entry, U.detail, U.speed)) {
            const article = effectEvent.effectId
                ? Array.from(q('#combatSpell')?.querySelectorAll('[data-effect-id]') || []).find(node => node.getAttribute('data-effect-id') === String(effectEvent.effectId))
                : null;
            if (article) article.classList.add('active');
            if (!await wait(launched ? cueDuration : cueDuration / U.speed, tk)) return false;
            if (article) article.classList.remove('active');
        }
        playedEffects.add(key);
        return true;
    };

    // ⑥ 结算：逐事件推进血量、落战报、飘字
    for (const ev of evs) {
        if (U.token !== tk) return false;
        const victimId = ['cover','guard'].includes(ev.kind) ? ev.actorId : ev.targetId;
        const victim = victimId && findIn(pre,victimId);
        const before = victim ? pct(victim.hp.cur,victim.hp.max) : 0;
        const visible = U.screen === 'btl' && victim && victim.alive;
        const reaction = ['counter','assist','interrupt','thorns'].includes(ev.kind);
        const elementEvent = isElementEvent(ev) || ev.kind==='prefix-start';
        const domainEvent = ev.kind==='element-domain'||(ev.kind === 'aura' && ev.auraKind === 'skill');
        const type = school(reaction ? null : raw,rs,ev);
        if ((elementEvent || domainEvent) && U.screen === 'btl') {
            if (elementEvent && ev.kind === 'element-zone') {
                pendingZones.push(ev);
            } else {
                if (!await playElementVisual(ev, domainEvent)) return false;
                if (elementEvent && ev.effectId) {
                    const zones = pendingZones.filter(z => z.effectId === ev.effectId);
                    for (const zone of zones) {
                        if (!await playElementVisual(zone)) return false;
                    }
                    for (const zone of zones) pendingZones.splice(pendingZones.indexOf(zone), 1);
                }
            }
        } else if (visible && (reaction || ['hit','miss','effect','guard','cover','defend'].includes(ev.kind))) {
            const dest = avatarEl(victimId);
            const origin = reaction ? avatarEl(ev.actorId) : q('#field');
            const duration = strikes++ ? 150 : full ? 350 : 210;
            const vp = dest?.closest('.chips');
            if (vp && (dest.getBoundingClientRect().left < vp.getBoundingClientRect().left ||
                dest.getBoundingClientRect().right > vp.getBoundingClientRect().right)) {
                centerChip(vp,chipOf(victimId),true);
            }
            if (launchCue(avatarEl(ev.actorId || actor?.id),dest,reaction ? rawCardOf(findIn(pre,ev.actorId),ev.skill) : raw,ev,duration)
                || flight(q('#floatLayer'),origin,dest,type,rs[0]?.lv || 1,duration/U.speed,U.detail,ev.kind==='miss')) {
                if (!await wait(duration,tk)) return false;
            }
        }
        applyEventToView(pre, ev);
        if(domainEvent){
            const aura=post.auras?.find(a=>a.auraId===ev.auraId),slot=pre.auras.find(a=>a.auraId===ev.auraId);
            if(aura){if(slot)Object.assign(slot,aura);else pre.auras.push({...aura});renderChips(pre);renderDomain(pre);}
        }
        logEvent(ev, pre);
        if (ev.kind === 'hit') {
            floatAt(ev.targetId, Math.round(num(ev.value)), ev.crit ? 'crit' : '');
            if (U.detail !== 2 && !reduced() && (U.detail===1 || ev.crit)) shakeField();
            if (U.detail === 1 && ev.crit && !reduced()) {
                const field = q('#field');
                field?.classList.remove('vt-critical');
                if (field) void field.offsetWidth;
                field?.classList.add('vt-critical');
            }
        } else if (ev.kind === 'miss') {
            floatAt(ev.targetId, '失手', 'miss');
        } else if (['element-damage','element-heal','action-affix'].includes(ev.kind)&&ev.value) {
            floatAt(ev.targetId, Math.round(ev.value), ev.value>0?'heal':'small');
        } else if (ev.kind === 'effect' && ev.heal) {
            floatAt(ev.targetId, Math.round(num(ev.heal)), 'heal');
        } else if (ev.kind === 'cover') {
            floatAt(ev.actorId, Math.round(num(ev.value)), 'small');
        } else if (ev.kind === 'thorns' || ev.kind === 'counter' || ev.kind === 'assist' || ev.kind === 'interrupt') {
            if (ev.value) floatAt(ev.targetId, Math.round(num(ev.value)), 'small');
        }
        const id = ev.kind === 'cover' || ev.kind === 'guard' ? ev.actorId : ev.targetId;
        const fallen = visible && !victim.alive;
        if (id && visible && U.screen === 'btl') {
            const av = avatarEl(id);
            feedback(q('#floatLayer'),av,ev,type,fallen,U.detail,U.speed);
            if (U.detail !== 2) impact(av, ev);
            if (U.detail !== 2 && (ev.kind === 'hit' || ev.kind === 'effect')) {
                burst(q('#floatLayer'), av, rs, U.speed);
            } else if (U.detail !== 2 && ['guard','interrupt','counter','assist','thorns','cover'].includes(ev.kind)) {
                const owner = findIn(pre, ev.actorId);
                const refs = [...(owner?.lex || []), ...(owner?.status || []).map(s=>({id:s.lexId,lv:s.lv}))];
                const actual = runes({lex:refs}).filter(r=>r.name===ev.skill || r.hook===ev.kind);
                burst(q('#floatLayer'), av, actual, U.speed);
            }
        }
        if (fallen && U.detail !== 2 && !reduced()) {
            const dying = chipOf(id);
            if (dying) dying.style.opacity = '0';
            if (!await wait(post?.over ? 400 : 220, tk)) return false;
        }
        if(world && (elementEvent || ['realm-rule','action-affix'].includes(ev.kind))){
            if(fallen||['element-heal','element-damage','element-shield','action-affix'].includes(ev.kind)||ev.hpChange||ev.status){renderChips(pre);renderStatusBar(pre);}
            else if(ev.kind==='element-cleanse')renderStatusBar(pre);
            paintLog();
            continue;
        }
        if (!INSTANT_EVENTS[ev.kind]) {
            renderChips(pre);
            if (!world && visible && !fallen && U.screen === 'btl') recoil(chipOf(id),before,ev,U.speed,U.detail);
        }
        paintLog();
        const hitStop = ev.crit && U.detail !== 2 && !reduced() ? (ev.grade?.rate >= 2 ? 155 : 70) : 0;
        if (!INSTANT_EVENTS[ev.kind] && !await wait((full ? 260 : 155)+hitStop,tk)) return false;
    }
    for (const zone of pendingZones) {
        if (!await playElementVisual(zone)) return false;
    }
    catchUp(pre, post);
    renderChips(pre); renderAxis(pre); renderStatusBar(pre); renderDomain(pre); renderTurnFlag(pre); paintLog();
    if (!await wait(full ? 440 : 280, tk)) return false;

    // ⑦ 收场
    hideCard();
    clearArrow();
    clearTargetsAll();
    if (!await wait(full ? 150 : 90, tk)) return false;
    return true;
}

/** 包住一次引擎调用：先拍快照，再回放新增事件。 */
async function runAction(fn, opts) {
    if (U.busy || U.paused || U.suspended) return;
    const st = stNow();
    if (!st || st.over) return;
    const pre = snapState(st);
    const cursor = (st.events || []).length;
    let r;
    try { r = fn(); } catch (e) { toast('操作失败：' + String(e && e.message || e), 'err'); return; }
    if (!r || r.ok === false) {
        if (r && r.reason) toast('无法执行：' + r.reason, 'err');
        paint();
        return;
    }
    const post = stNow();
    const evs = ((post && post.events) || []).slice(cursor);
    U.busy = true;
    U.sel = null;
    closeStarDisplay();
    const tk = ++U.token;
    U.view = pre;
    closeMenu();
    // 牌区要立刻反映「已出牌」：清掉选中高亮与「点目标释放…」提示，
    // 否则整段演出期间 dock 都停在出牌前的状态
    renderDock(pre);
    const actorId = pre.activeId;
    const heroId = (heroOf(pre) || {}).id;
    const aiNow = !!actorId && actorId !== heroId;
    const opts2 = Object.assign({}, opts || {});
    // AI 连续行动时自动走精简档，不拖沓
    if (U.auto || (aiNow && U.lastActorWasAI)) opts2.slim = true;
    let done = false;
    try { done = await perform(evs, pre, post, tk, opts2); } catch (_) { hideCard(); clearArrow(); clearTargetsAll(); done = false; }
    if (U.token !== tk) return;
    world?.release();
    U.view = null;
    U.busy = false;
    U.evCursor = ((post && post.events) || []).length;
    U.lastActorId = actorId;
    U.lastActorWasAI = aiNow;
    paint();
    if (done && post && post.over) scheduleFinish();
}

/* ============================ 详情弹窗 / 悬浮菜单 ============================ */

function closeModal() {
    qa('.skdet').forEach(el => el.remove());
    qa('.spell-preview-modal').forEach(el => el.remove());
    closeMenu();
}
function modal(html, qc) {
    closeModal();
    const app = q('#app');
    if (!app || !app.appendChild) return null;
    const box = document.createElement('div');
    box.className = 'skdet';
    box.style.setProperty('--qc', qc || '201,162,39');
    box.innerHTML = `<div class="sd-box">${html}</div>`;
    app.appendChild(box);
    box.addEventListener('click', e => {
        if (e.target === box || (e.target.closest && e.target.closest('.sd-x'))) box.remove();
    });
    return box;
}
function openCardDetail(card) {
    if (!card) return;
    const isAtk = cardSlotOf(card) === 'attack';
    const lex = (card.lex || []).map(x => {
        const e = x.entry || LEXICON_BY_ID.get(x.id);
        if (!e) return '';
        return `<div class="e"><b>${esc(e.name)}${roman(x.lv)}</b><span>${esc(e.desc || '')}</span></div>`;
    }).join('');
    const mp = num(card.cost && card.cost.mp), sp = num(card.cost && card.cost.sp);
    const body = `<div class="sd-hd"><b>${esc(card.name)}</b><button class="sd-x">✕</button></div>`
        + '<div class="sd-body">'
        + `<div class="sd-kv"><span>品质</span><b class="q">${esc(card.quality || '—')}</b></div>`
        + `<div class="sd-kv"><span>类型</span><b>${isAtk ? '攻击（占攻击槽）' : '动作（占动作槽）'}</b></div>`
        + `<div class="sd-kv"><span>目标</span><b>${esc(targetLabel(card.targetMode))}</b></div>`
        + (card.range > 1 ? `<div class="sd-kv"><span>范围</span><b>最终伤害 ×${card.range}</b></div>` : '')
        + `<div class="sd-kv"><span>消耗</span><b>${mp ? 'MP ' + mp : (sp ? 'SP ' + sp : (card.item ? '一次性' : '—'))}</b></div>`
        + `<div class="sd-kv"><span>冷却</span><b>${card.cd > 0 ? 'CD ' + card.cd + ' 回合' : (card.uses > 0 ? '本场 ' + card.uses + ' 次' : '无')}</b></div>`
        + (card.power > 0 ? `<div class="sd-kv"><span>威力</span><b>${card.power}</b></div>` : '')
        + (card.pct > 0 ? `<div class="sd-kv"><span>倍率</span><b>${Math.round(card.pct * 100)}%${card.hits > 1 ? ' × ' + card.hits + ' 段' : ''}</b></div>` : '')
        + `<div class="sd-sec"><i>描述</i><p>${esc(cardDesc(card))}</p></div>`
        + (effectChainOf(card).length?`<div class="sd-sec"><i>元素词条</i>${effectChainOf(card).map(e=>`<p><b>${esc(e.tier+' '+e.name)}</b> ${esc(e.summary)}${e.visualDescription?`<details><summary>特效演出</summary><p>${esc(e.visualDescription)}</p></details>`:''}</p>`).join('')}</div>`:'')
        + (lex ? `<div class="sd-sec"><i>词条</i><div class="sd-eff">${lex}</div></div>` : '')
        + '</div>';
    modal(body, qcOf(card));
}
function targetLabel(mode) {
    return ({
        self: '自身', ally: '单体友方', allAllies: '全体友方', enemy: '单体敌方',
        allEnemies: '全体敌方', twoEnemies: '两名敌方', threeEnemies: '三名敌方', environment: '环境',
    })[mode] || mode || '—';
}
function openStatusDetail(unitId, statusId) {
    const st = vst();
    const f = findIn(st, unitId);
    const s = f && (f.status || []).find(x => x.id === statusId);
    if (!f || !s) { toast('这个状态已经消失了'); return; }
    const e = s.lexId ? LEXICON_BY_ID.get(s.lexId) : null;
    const body = `<div class="sd-hd"><b>${esc(s.name || s.id)}${s.lv ? ' ' + roman(s.lv) : ''}</b><button class="sd-x">✕</button></div>`
        + '<div class="sd-body">'
        + `<div class="sd-kv"><span>归属</span><b>${esc(f.name)}</b></div>`
        + `<div class="sd-kv"><span>等级</span><b>${s.lv ? roman(s.lv) + '（' + s.lv + ' 级）' : '—'}</b></div>`
        + `<div class="sd-kv"><span>剩余</span><b>${s.aura ? '光环 · 不按回合计时，载体失效才解除' : num(s.turns) + ' 回合'}</b></div>`
        + `<div class="sd-sec"><i>效果</i><p>${esc(e && e.desc ? e.desc : (describeElementStatus(s)||'—'))}</p></div>`
        + `<div class="sd-sec"><i>说明</i><p>${s.chillTrigger?'寒意层数按触发规则累积。':'同名普通状态取更高等级，持续时间取较长者。'}</p></div>`
        + '</div>';
    modal(body, statusColor(s));
}
function openUnitDetail(unitId) {
    const st = vst();
    const f = findIn(st, unitId);
    if (!f) return;
    const cards = (f.skills || []).concat(f.items || []).map(s => normalizeCardLite(s, f)).filter(Boolean);
    const body = `<div class="sd-hd"><b>${esc(f.name)}</b><span style="font-size:9px;color:#8f846f">Lv${num(f.level, 1)} · ${num(f.tier, 1)} 阶</span><button class="sd-x">✕</button></div>`
        + '<div class="sd-body">'
        + '<div class="res">'
        + [['HP', f.hp, 'hp'], ['MP', f.mp, 'mp'], ['SP', f.sp, 'sp']].map(([lb, v, cls]) =>
            `<div class="rrow"><span class="lb">${lb}</span><div class="bar ${cls}"><i style="width:${pct(v && v.cur, v && v.max)}%"></i></div><span class="num">${Math.round(num(v && v.cur))} / ${Math.round(num(v && v.max))}</span></div>`).join('')
        + '</div>'
        + (f.clusterSize>1?`<div class="sd-sec"><i>集群试验 · 存活 ${clusterInfo(f).alive}/${f.clusterSize}</i>共用生命，当前每轮最多攻击 ${clusterInfo(f).attacks} 次。生命低于 80% / 50% 时降为 2 / 1 次，最多为存活数。基础伤害 × 1.5 × 范围，范围不超过存活数。</div>`:'')
        + `<div class="sd-sec"><i>属性面板</i><button type="button" class="vt-mode" data-look>战斗外观</button>${attrPanelHTML(f)}</div>`
        + `<div class="sd-sec"><i>装备</i>${gearHTML(f)}</div>`
        + (f.intent ? `<div class="sd-kv"><span>意图</span><b>${esc(f.intent)}</b></div>` : '')
        + ((f.status || []).length ? `<div class="sd-sec"><i>状态</i><div class="bufflist">${buffListHTML(f)}</div></div>` : '')
        + `<div class="sd-sec"><i>技能 · ${cards.length} 张</i><div class="cardgrid">${cards.map((c, i) => cardHTML(c, i, '', 'bag')).join('')}</div></div>`
        + '</div>';
    const box = modal(body, ecOf(f.id));
    if (box) {
        box.querySelector('[data-look]')?.addEventListener('click',()=>editLook(f));
        Array.from(box.querySelectorAll('.v7c')).forEach(el => el.addEventListener('click', () => {
            const i = Number(el.getAttribute('data-i'));
            if (cards[i]) openCardDetail(cards[i]);
        }));
        Array.from(box.querySelectorAll('.buffrow')).forEach(el => el.addEventListener('click', () => {
            openStatusDetail(el.getAttribute('data-st'), el.getAttribute('data-sid'));
        }));
    }
}
function closeMenu() { const el = q('#popmenu'); if (el) el.remove(); }
function popMenu(anchor, items) {
    closeMenu();
    const app = q('#app');
    if (!app || !app.appendChild || !anchor || !anchor.getBoundingClientRect) return;
    const r = anchor.getBoundingClientRect();
    const el = document.createElement('div');
    el.className = 'popmenu';
    el.id = 'popmenu';
    el.innerHTML = items.map((it, i) => `<button data-i="${i}"><i>${it.icon || '·'}</i>${esc(it.label)}${it.hint ? `<em>${esc(it.hint)}</em>` : ''}</button>`).join('');
    app.appendChild(el);
    const o = layerOrigin();
    const w = el.offsetWidth, h = el.offsetHeight;
    const vw = (typeof innerWidth === 'number' && innerWidth) || 1024;
    const vh = (typeof innerHeight === 'number' && innerHeight) || 768;
    el.style.left = Math.max(8, Math.min(r.left - o.left, vw - w - 8)) + 'px';
    el.style.top = Math.min(vh - h - 8, r.bottom - o.top + 4) + 'px';
    el.querySelectorAll('button').forEach((b, i) => b.addEventListener('click', ev => {
        ev.stopPropagation();
        closeMenu();
        items[i].act();
    }));
}
function enemyMenu(f, anchor) {
    const st = vst();
    const isFF = st && st.focusFire === f.id;
    popMenu(anchor, [
        {
            icon: '◎', label: isFF ? '取消集火' : '设为集火', hint: '队友优先攻击此人',
            act: () => {
                try { ctx.combatV7.focus(isFF ? '' : f.id); } catch (_) { /* noop */ }
                toast(isFF ? '已取消集火' : '集火：' + f.name);
                paint();
            },
        },
        { icon: '☰', label: '查看详情', act: () => openUnitDetail(f.id) },
    ]);
}
function allyMenu(f, anchor) {
    popMenu(anchor, [
        {
            icon: '⇢', label: '指定支援目标', hint: '下回合优先打这个目标',
            act: () => { U.supportPick = f.id; toast('点一个敌人，作为 ' + f.name + ' 的支援目标'); },
        },
        { icon: '☰', label: '查看详情', act: () => openUnitDetail(f.id) },
    ]);
}

/* ============================ 行动调度 ============================ */

function scheduleAI() {
    if (U.paused || U.suspended) return;
    const st = stNow();
    if (!st || st.over || U.screen !== 'btl' || U.busy) return;
    const hero = controllerOf(st);
    const active = activeOf(st);
    if (!active) return;
    if (hero && hero.id === active.id && !U.auto) return;
    if (U.aiTimer) clearTimeout(U.aiTimer);
    U.aiTimer = setTimeout(() => {
        U.aiTimer = null;
        const s = stNow();
        if (!s || s.over) { if (s && s.over) scheduleFinish(); return; }
        const h = controllerOf(s);
        const a = activeOf(s);
        if (!a || (h && h.id === a.id && !U.auto)) { paint(); return; }
        runAction(() => ctx.combatV7.stepAI());
    }, 300);
}
function scheduleFinish() {
    if (U.finished || U.finishTimer || U.busy || U.paused || U.suspended) return;
    U.finishTimer = setTimeout(() => { U.finishTimer = null; doFinish(); }, 650);
}
function doFinish() {
    if (U.finished) return;
    const st = stNow();
    const stat = st && st.stat ? Object.assign({}, st.stat) : {};
    const round = st ? num(st.round, 1) : 0;
    const digest = st && st.lines ? st.lines.slice(-28).join('\n') : '';
    const name = st ? st.name : '';
    U.finished = true;
    let r;
    try { r = ctx.combatV7.finish(); } catch (e) {
        U.finished = false;
        toast('收战失败：' + String(e && e.message || e), 'err');
        return;
    }
    if (!r || !r.ok) { toast('收战失败：' + (r && r.reason || '未知'), 'err'); U.finished = false; return; }
    const outcome = String(r.outcome || '');
    const win = /敌方全灭|胜利/.test(outcome) && !/我方全灭|失败|败/.test(outcome);
    U.result = {
        title: win ? '胜利' : (/我方全灭|失败|败/.test(outcome) ? '战败' : /撤离/.test(outcome) ? '撤离' : '战斗结束'),
        outcome, report: r.report || '', queued: !!r.queued, test: !!r.test,
        stat, round, digest, name,
    };
    U.sel = null;
    closeStarDisplay();
    paint();
}
function start() {
    const st = stNow();
    if (st) { U.screen = 'btl'; paint(); return; }
    let r;
    try { r = ctx.combatV7.startFromSignal(); } catch (e) { toast('无法进入交战：' + String(e && e.message || e), 'err'); return; }
    if (!r || !r.ok) { toast('无法进入交战：' + ((r && r.reason) || '未知'), 'err'); paint(); return; }
    U.screen = 'btl';
    paint();
}
// Large lab rosters may take hundreds of engine steps. Yield to touch and paint
// between batches, and stop if the stage is hidden or the battle changes.
async function simulateLab(st){
    const token=++U.token;
    stopTimers();
    U.busy=true; U.auto=false; U.sel=null; U.view=null;
    closeModal(); closeStarDisplay(); closeMenu();
    let steps=0;
    try{
        while(!st.over && steps<2000){
            const until=performance.now()+12;
            do{
                const r=ctx.combatV7.stepAI();
                if(!r?.ok)throw new Error(r?.reason||'AI 无法继续行动');
                steps++;
            }while(!st.over && steps<2000 && performance.now()<until);
            drainEvents(st,true);
            setText('#dockTip','推算至第 '+st.round+' 回合 · 可暂停');
            if(st.over)break;
            await new Promise(resolve=>requestAnimationFrame(resolve));
            if(token!==U.token||stNow()!==st||U.paused||U.suspended||U.screen!=='btl')return;
        }
        if(!st.over)toast('已推算 2000 步，尚未分出胜负，可继续或收战');
    }catch(e){toast('推算中断：'+e.message,'err')}
    finally{
        if(token===U.token){U.busy=false;if(stNow()===st)paint()}
    }
}
function fastForward() {
    const st = stNow();
    if (!st || st.over || U.busy) return;
    if(st.test && ctx.combatV7.stepAI){
        if(U.paused){toast('请先继续战斗');return}
        return simulateLab(st);
    }
    toast('按当前状态直接推算');
    U.token += 1;
    U.busy = false;
    U.view = null;
    const cursor = (st.events || []).length;
    let r;
    U.sel=null;closeModal();closeStarDisplay();
    const v=snapState(st);
    try { r = ctx.combatV7.auto(); } catch (e) { toast('推算失败：' + String(e && e.message || e), 'err'); return; }
    if (!r || r.ok === false) { toast('无法推算：' + ((r && r.reason) || '未知'), 'err'); return; }
    const post = stNow();
    for (let i = cursor; i < ((post && post.events) || []).length; i++) {
        const ev = post.events[i];
        applyEventToView(v, ev);
        logEvent(ev, v);
    }
    U.evCursor = ((post && post.events) || []).length;
    paint();
    if (post && post.over) scheduleFinish();
}
function openRealmChoices(st, hero, card, targetId) {
    const spec = card.resolvedEffect.domain;
    const modal = document.createElement('dialog');
    modal.style.cssText='background:#161722;color:#ffe8bd;border:1px solid #927446;border-radius:12px;width:min(440px,85vw);max-height:76vh;overflow:auto';
    const heading=document.createElement('strong');
    heading.textContent=hero.name+' · '+spec.name+'　每阶选一项';
    modal.append(heading);
    const choices={};
    for(const [key,options] of Object.entries(spec.options)){
        const box=document.createElement('fieldset');
        box.style.cssText='border:1px solid #685536;margin:10px 0;border-radius:7px';
        const legend=document.createElement('legend');
        legend.textContent=({domain:'领域',law:'法则',authority:'权柄'})[key];
        box.append(legend);
        for(const o of options){
            const label=document.createElement('label'),r=document.createElement('input');
            label.style.cssText='display:block;cursor:pointer;padding:6px;line-height:1.6';
            r.type='radio';r.name='v7-'+key;
            r.checked=spec.choice[key]?.name===o.name;
            if(r.checked)choices[key]=o.name;
            r.onchange=()=>choices[key]=o.name;
            label.append(r,' '+o.name+'　'+o.effect);box.append(label);
        }
        modal.append(box);
    }
    const ok=document.createElement('button'),back=document.createElement('button');
    ok.textContent='确认并施放';back.textContent='取消';
    back.onclick=()=>modal.close();
    ok.onclick=()=>{
        modal.close();
        if(stNow()!==st || U.busy || U.sel?.card!==card || activeOf(st)?.id!==hero.id)return;
        if(!chooseRealm(st,hero,card.name,choices))return toast('位格分支无法确认');
        U.sel.card=cardsOf(hero).find(c=>c.name===card.name);
        playSelected(targetId);
    };
    modal.onclose=()=>modal.remove();
    modal.append(ok,back);shadow.append(modal);modal.showModal();
}
function playSelected(targetId) {
    const st = stNow();
    if (!st || !U.sel) return;
    const card = U.sel.card;
    const mode = card.targetMode;
    const need = mode === 'enemy' || mode === 'ally';
    if (need && !targetId) { toast('请选择目标'); return; }
    const hero = controllerOf(st);
    if(hero && card.resolvedEffect?.domain?.eligible && !card.realmChosen && !hero.uses?.[card.name])
        return openRealmChoices(st,hero,card,targetId);
    runAction(() => ctx.combatV7.play(card, need ? [targetId] : []), {card});
}
function reorder(u, dir) {
    if (!ctx.combatV7 || !ctx.combatV7.reorder) { toast('当前接线不支持调整站位', 'warn'); return; }
    let r;
    try { r = ctx.combatV7.reorder(u, dir); } catch (_) { r = null; }
    if (r && r.ok === false) { toast('无法调整站位：' + (r.reason || ''), 'warn'); return; }
    paint();
}

/* ============================ 点击 ============================ */

function onClick(ev) {
    const more=ev.target?.closest?.('.sky-more summary');
    if(more?.parentElement?.style && more.getBoundingClientRect){
        more.parentElement.style.setProperty('--sky-menu-top',Math.round(more.getBoundingClientRect().bottom+4)+'px');
        return;
    }
    // 展示层打开时只由展示层自己处理返回/关闭：不选牌、不选目标、不重复提交
    if (starDisplayOpen()) return;
    const t = ev && ev.target && ev.target.closest
        ? ev.target.closest('[data-v7],[data-star-id],[data-card],[data-bagcard],[data-chip],[data-tab],[data-nav],[data-st],[data-char],[data-bag],[data-mv],[data-bagitem],[data-aura],[data-sp],[data-spell-close],[data-spell-target],[data-spell-cast]')
        : null;
    if (!t) {
        closeMenu();
        if(world && U.sel && !U.busy && ev.target.closest?.('#field')){U.sel=null;paint()}
        return;
    }
    const st = stNow();

    if (t.hasAttribute('data-spell-cast')) {
        t.closest('.spell-preview-modal')?.remove();
        playSelected('');
        return;
    }
    if (t.hasAttribute('data-spell-target')) {
        t.closest('.spell-preview-modal')?.remove();
        toast('请选择目标');
        return;
    }
    if (t.hasAttribute('data-spell-close')) {
        t.closest('.spell-preview-modal')?.remove();
        return;
    }

    if (t.hasAttribute('data-sp')) {
        U.speed = clamp(Number(t.getAttribute('data-sp')) || 1, 1, 8);
        renderCtrl();
        return;
    }
    if (t.hasAttribute('data-st')) {
        openStatusDetail(t.getAttribute('data-st'), t.getAttribute('data-sid'));
        return;
    }
    if (t.hasAttribute('data-char')) { U.charIdx = Number(t.getAttribute('data-char')) || 0; paint(); return; }
    if (t.hasAttribute('data-bag')) { U.bagTab = t.getAttribute('data-bag') === 'skill' ? 'skill' : 'item'; paint(); return; }
    if (t.hasAttribute('data-mv')) { reorder(t.getAttribute('data-u'), Number(t.getAttribute('data-mv'))); return; }
    if (t.hasAttribute('data-bagcard')) {
        // 详情弹窗里的卡牌由弹窗自己的监听器处理，避免开两层
        if (t.closest && t.closest('.skdet')) return;
        const i = Number(t.getAttribute('data-i'));
        const allies = st ? (st.allies || []) : prepUnits(null, rawSignal()).allies;
        const f = allies[clamp(U.charIdx, 0, Math.max(0, allies.length - 1))];
        const list = U.bagTab === 'skill'
            ? (f ? (f.skills || []).map(s => normalizeCardLite(s, f)).filter(Boolean) : [])
            : (f ? (f.items || []).map(s => normalizeCardLite(s, f)).filter(Boolean) : []);
        if (list[i]) openCardDetail(list[i]);
        return;
    }
    if (t.hasAttribute('data-bagitem')) {
        const i = Number(t.getAttribute('data-bagitem'));
        const allies = st ? (st.allies || []) : prepUnits(null, rawSignal()).allies;
        const f = allies[clamp(U.charIdx, 0, Math.max(0, allies.length - 1))];
        const it = f && (f.items || [])[i];
        if (it) openCardDetail(normalizeCardLite(it, f));
        return;
    }
    if (t.hasAttribute('data-aura')) {
        const v = vst();
        const a = ((v && v.auras) || []).find(x => x.auraId === t.getAttribute('data-aura'));
        if (a) {
            modal(`<div class="sd-hd"><b>${esc(a.name)}</b><button class="sd-x">✕</button></div><div class="sd-body">`
                + `<div class="sd-kv"><span>载体</span><b>${esc(a.ownerName || '')}</b></div>`
                + `<div class="sd-kv"><span>类型</span><b>${a.kind === 'equip' ? '装备光环（持有即生效）' : realmKind(rawCardOf(findIn(v, a.ownerId), a.source), a.entries)}</b></div>`
                + `<div class="sd-kv"><span>计时</span><b>不按回合，载体失效才解除</b></div>`
                + '<div class="sd-sec"><i>词条</i><div class="sd-eff">'
                + (a.entries || []).map(x => {
                    const e = LEXICON_BY_ID.get(x.id);
                    return `<div class="e"><b>${esc(e ? e.name : x.id)}${roman(x.lv)}</b><span>${esc(e?.note || e?.desc || '')}</span></div>`;
                }).join('') + '</div></div></div>', a.side === 'enemy' ? '212,88,72' : '201,162,39');
        }
        return;
    }
    if (t.hasAttribute('data-tab')) { U.tab = ['act','item'].includes(t.getAttribute('data-tab')) ? t.getAttribute('data-tab') : 'atk'; U.sel = null; paint(); return; }
    if (t.hasAttribute('data-nav')) {
        const pool = q('#dockPool');
        if (pool && pool.scrollBy) pool.scrollBy({ left: Number(t.getAttribute('data-nav')) * 180, behavior: 'smooth' });
        return;
    }

    if (t.hasAttribute('data-v7')) {
        const k = t.getAttribute('data-v7');
        const menu=t.closest('.sky-more');if(menu)menu.open=false;
        if(k==='world'&&!U.busy){clearWorld();worldEnabled=!worldEnabled;if(!st?.test)storyWorld=worldEnabled;paint();return}
        if (k === 'cue' || k === 'cue-sound') {
            if (!U.busy) {
                if (k === 'cue') cuePlayer.toggle();
                else cuePlayer.toggleSound();
                paint();
            }
            return;
        }
        if(k==='speed-cycle'){U.speed=U.speed===1?2:U.speed===2?4:1;renderCtrl();return;}
        if (k === 'visuals') {
            U.detail = modeIndex((U.detail+1)%3);
            renderCtrl();
            return;
        }
        if (k === 'start') return start();
        if (k === 'prep') { U.screen = 'prep'; U.sel = null; paint(); return; }
        if (k === 'btl') { if (st) { U.screen = 'btl'; paint(); } else start(); return; }
        if (k === 'char') { U.screen = 'char'; U.sel = null; paint(); return; }
        if (k === 'back') { U.screen = 'prep'; paint(); return; }
        if(k==='step' && st?.test && !st.over && !U.busy && !U.paused){
            clearTimeout(U.aiTimer); U.aiTimer=null; U.auto=false;
            runAction(()=>ctx.combatV7.stepAI()); return;
        }
        if (k === 'skip') { if (st && !st.over && activeOf(st)?.id===controllerOf(st)?.id) runAction(() => ctx.combatV7.skip()); return; }
        if (k === 'auto') {
            U.auto = !U.auto;
            toast(U.auto ? '全自动：主角也交给 AI' : '手动操作：轮到你时停手');
            paint();
            return;
        }
        if (k === 'pause') {
            U.paused = !U.paused;
            syncPause();
            toast(U.paused ? '已暂停' : '继续');
            renderCtrl();
            if (!U.paused && !U.busy) paint();
            return;
        }
        if (k === 'fast') return fastForward();
        if (k === 'finish') return doFinish();
        if (k === 'again') { U.result = null; U.finished = false; U.screen = 'prep'; paint(); return; }
        if (k === 'close') {
            // 对战界面现在是独立全屏层：关层，不关插件面板
            try {
                if (ctx.closeBattleStage) ctx.closeBattleStage();
                else if (ctx.closePanel) ctx.closePanel();
            } catch (_) { /* noop */ }
            return;
        }
        return;
    }

    // 星纹牌坞（真实主动元素卡走星纹；旧卡兼容仍保留旧牌路径）
    if (t.hasAttribute('data-star-id') && t.closest('#dockPool')) {
        const id = t.getAttribute('data-star-id');
        const entry = findStarEntry(U.starModels, id);
        if (!entry || !st || st.over || U.busy) return;
        if (starDisplayOpen()) return;              // 展示层打开时不接收选牌/提交
        const hero = controllerOf(st), cur = activeOf(st);
        if (!hero || !cur || cur.id !== hero.id) { toast('现在是 AI 行动，轮到你时再出牌', 'warn'); return; }
        if (U.sel && U.sel.starId === id) {
            // 已选状态下再点同一张牌：星纹卡打开完整星纹展示（只读，不提交）
            if (entry.isStarCard) { openStarDisplay(entry.star, t); return; }
            // 旧卡兼容：保持旧行为（开启实验战场时二次点看旧预览，否则取消选中）
            if (world) { openSpellPreview(entry.raw); return; }
            U.sel = null; paint(); return;
        }
        const blocked = cardBlocked(st, hero, entry.raw);
        if (blocked) { toast('这张牌现在不能用：' + blocked, 'warn'); return; }
        if (needsNeighbor(entry.raw) && !legalTargets(st, hero, entry.raw).length) { toast('没有可选的相邻队友', 'warn'); return; }
        U.sel = { card: entry.raw, index: entry.rawIndex, starId: id, star: entry.star };
        paint();
        // 旧 openSpellPreview 仅用于非星纹兼容卡（星纹卡只用右框 brief 与星纹展示层）
        if (!entry.isStarCard && !(world && ['ally', 'enemy'].includes(entry.raw.targetMode))) openSpellPreview(entry.raw);
        return;
    }

    if (t.hasAttribute('data-card')) {
        const i = Number(t.getAttribute('data-i'));
        const card = U.cards[i];
        if (!card || !st || st.over || U.busy) return;
        const hero = controllerOf(st), cur = activeOf(st);
        if (!hero || !cur || cur.id !== hero.id) { toast('现在是 AI 行动，轮到你时再出牌', 'warn'); return; }
        if (U.sel && U.sel.index === i) {
            if (U.sel.star && U.sel.starId) {
                const entry = findStarEntry(U.starModels, U.sel.starId);
                if (entry && entry.isStarCard) { openStarDisplay(entry.star, t); return; }
            }
            if(world){openSpellPreview(card);return}
            U.sel = null; paint(); return;
        }
        const blocked = cardBlocked(st, hero, card);
        if (blocked) { toast('这张牌现在不能用：' + blocked, 'warn'); return; }
        if (needsNeighbor(card) && !legalTargets(st, hero, card).length) { toast('没有可选的相邻队友', 'warn'); return; }
        const mapped = (U.starModels || []).find(m => m && m.rawIndex === i) || null;
        U.sel = { card, index: i, starId: mapped ? mapped.starId : '', star: mapped ? mapped.star : null };
        paint();
        if(world && ['ally','enemy'].includes(card.targetMode))return;
        if (!(mapped && mapped.isStarCard)) openSpellPreview(card);
        return;
    }

    if (t.hasAttribute('data-chip')) {
        const id = t.getAttribute('data-id');
        const v = vst();
        const f = findIn(v, id);
        if (!f) return;
        if(U.busy)return;
        // 支援选目标
        if (U.supportPick && f.side === 'enemy') {
            if (!reachOf(v, 'enemy').some(x => x.id === id)) { toast('前排还没倒，够不到后排'); return; }
            const who = findIn(v, U.supportPick);
            if (ctx.combatV7 && ctx.combatV7.support) {
                try { ctx.combatV7.support(U.supportPick, id); } catch (_) { /* noop */ }
            }
            toast((who ? who.name : '队友') + ' 会优先攻击 ' + f.name);
            U.supportPick = '';
            paint();
            return;
        }
        // 已选牌 → 释放
        if (U.sel && !U.busy) {
            const mode = U.sel.card.targetMode;
            if(world && !['enemy','ally'].includes(mode) && legalTargets(v,activeOf(v),U.sel.card).some(unit=>unit.id===id)){playSelected('');return}
            if (mode === 'enemy' || mode === 'ally') {
                if (!legalTargets(v, activeOf(v), U.sel.card).some(x => x.id === id)) {
                    toast(needsNeighbor(U.sel.card) ? '单体治疗和援护只能选择相邻队友' : '前排还没倒，够不到 ' + f.name); return;
                }
                playSelected(id);
                return;
            }
        }
        if(world){openUnitDetail(id);return}
        // 无选牌：弹菜单
        const chip = chipOf(id) || t;
        if (f.side === 'enemy') enemyMenu(f, chip);
        else allyMenu(f, chip);
    }
}

/* ============================ 生命周期 ============================ */

function ensureShadow(el) {
    if (!el) return null;
    if (shadow && host === el) return shadow;
    clearWorld();
    disposeStarPanel();
    host = el;
    host.innerHTML = '';
    shadow = host.shadowRoot || host.attachShadow({ mode: 'open' });
    if (unbind) { try { unbind(); } catch (_) { /* noop */ } unbind = null; }
    const sh = shadow;
    const keyWin = typeof window !== 'undefined' ? window : null;
    sh.addEventListener('click', onClick);
    if (keyWin) keyWin.addEventListener('keydown', onKeydown);
    unbind = () => {
        try { sh.removeEventListener('click', onClick); } catch (_) { /* noop */ }
        try { if (keyWin) keyWin.removeEventListener('keydown', onKeydown); } catch (_) { /* noop */ }
    };
    return shadow;
}
function stopTimers() {
    if (U.aiTimer) clearTimeout(U.aiTimer);
    if (U.finishTimer) clearTimeout(U.finishTimer);
    U.aiTimer = null; U.finishTimer = null;
}

let locationArt=null, artRequest=0;
export function renderCombat(c, hostEl) {
    const request=++artRequest;
    locationArt=null;
    if(c?.getState) Promise.resolve().then(()=>c.getState()).then(s=>{
        if(request!==artRequest || !s?.full_coordinate)return;
        const o=s.open_state||{};
        locationArt={path:s.full_coordinate,name:s.full_coordinate.split('-').pop(),kind:s.scene_mode==='CLOSED'?'地牢':o.region_kind,weather:[o.weather_and_temp,o.atmosphere].join(' ')};
        const hall=q('.vt-hall');
        if(hall && !hall.querySelector('.at-scene')){
            const holder=document.createElement('div');
            holder.innerHTML=arenaArt(locationArt);
            const art=holder.querySelector('.at-scene');
            if(art)hall.prepend(art);
        }
    }).catch(()=>{});

    ctx = c;
    if (!ensureShadow(hostEl)) return '';
    if (!U.screen) U.screen = 'prep';
    paint();
    return shadow ? shadow.innerHTML : '';
}
export function bindCombat(c, hostEl) {
    ctx = c;
    ensureShadow(hostEl);
    return () => { clearWorld();cuePlayer.clear(); stopTimers(); disposeStarPanel(); if (unbind) { try { unbind(); } catch (_) { /* noop */ } unbind = null; } };
}
export function refreshCombat(c, hostEl) {
    ctx = c;
    if (hostEl && host !== hostEl) ensureShadow(hostEl);
    paint();
    return shadow ? shadow.innerHTML : '';
}
export function teardownCombat() {
    clearWorld();
    cuePlayer.dispose();
    disposeStarPanel();
    artRequest++; locationArt=null;labSession=null;storyWorld=worldEnabled=false;
    stopTimers();
    if (U.fx.frame) cancelAnimationFrame(U.fx.frame);
    U.token += 1;
    if (unbind) { try { unbind(); } catch (_) { /* noop */ } unbind = null; }
    shadow = null; host = null; ctx = null; U = { ...fresh(), token: U.token };
}

/**
 * 对战全屏层用：收起层时冻结演出与 AI 计时，回来时继续。
 * 只冻结 UI 的推进，不动引擎里的战斗状态 —— 交战牌点回来还能接着打。
 */
export function setCombatSuspended(v) {
    U.suspended = !!v;
    if (U.suspended) closeStarDisplay();   // 收起全屏层时别把展示层遗留打开
    syncPause();
}
function syncPause() {
    const paused = U.paused || U.suspended;
    if (paused) cuePlayer.silence();
    q('#v7-root')?.classList.toggle('v7-frozen', paused);
    if (paused) stopTimers();
    else if (!U.fx.running && (U.fx.parts.length || U.fx.tint || U.fx.flash)) {
        U.fx.last = 0;
        U.fx.running = true;
        U.fx.frame = requestAnimationFrame(loopFX);
    }
}
export function isCombatSuspended() { return !!U.suspended; }

export default {
    renderCombat, bindCombat, refreshCombat, teardownCombat,
    setCombatSuspended, isCombatSuspended,
};
