/**
 * ui/battle_stage.js — 对战界面全屏层
 * ============================================================================
 * 对战界面只有两个合法入口，都走这里：
 *   1. 正文 AI 发 BATTLE_SIGNAL 后出现在正文末尾的「交战牌」（真实战斗）
 *   2. 设置页「战斗测试」配置完点「进入对战界面」（测试战斗，数据来自测试页）
 *
 * 插件面板的 tab 里**没有**对战入口 —— 面板的「战报」页只记录战报。
 *
 * 关闭层不等于放弃战斗：只是把层收起来，演出与 AI 计时冻结；
 * 交战牌会一直挂着「战斗进行中」，点一下回到这里继续。
 */

import { renderCombat, bindCombat, setCombatSuspended, teardownCombat } from './battle_v7_page.js';

let overlay = null;
let hostEl = null;
let ctxRef = null;
let bound = false;

const CSS_ID = 'woa-stage-css';
const CSS = `
.woa-stage{position:fixed;inset:0;z-index:2147483000;display:none;flex-direction:column;
  background:#0f0d0a;color:#e8dfcc;font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif}
.woa-stage.open{display:flex}
.woa-stage-bar{flex:0 0 auto;display:flex;align-items:center;gap:10px;
  padding:calc(6px + env(safe-area-inset-top,0px)) 12px 6px;background:#16130f;
  border-bottom:1px solid #332a20}
.woa-stage-title{font-size:12px;letter-spacing:.14em;color:#c9a227}
.woa-stage-note{flex:1 1 auto;font-size:11px;color:#8f846f;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.woa-stage-x{flex:0 0 auto;border:1px solid #42382a;background:#241e17;color:#e8dfcc;
  border-radius:999px;padding:5px 12px;font-size:12px;line-height:1;cursor:pointer}
.woa-stage-x:hover{border-color:#c9a227;color:#e6c65c}
.woa-stage-host{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;overflow:hidden}
@media (max-width:600px) and (orientation:portrait){
 .woa-stage{box-sizing:border-box;height:100dvh;padding-bottom:max(22px,env(safe-area-inset-bottom,0px))}
 .woa-stage-bar{padding:calc(4px + max(28px,env(safe-area-inset-top,0px))) 9px 4px}
 .woa-stage-title,.woa-stage-x{white-space:nowrap;flex-shrink:0}
}
html.woa-stage-lock,html.woa-stage-lock body{overflow:hidden}
`;

function ensureCss() {
    if (typeof document === 'undefined' || document.getElementById(CSS_ID)) return;
    const st = document.createElement('style');
    st.id = CSS_ID;
    st.textContent = CSS;
    document.head.appendChild(st);
}

function build() {
    ensureCss();
    overlay = document.createElement('div');
    overlay.className = 'woa-stage';
    overlay.id = 'woa-battle-stage';
    overlay.innerHTML =
        '<div class="woa-stage-bar">' +
          '<span class="woa-stage-title">交 战</span>' +
          '<span class="woa-stage-note" id="woa-stage-note"></span>' +
          '<button type="button" class="woa-stage-x" data-stage="close">返回聊天</button>' +
        '</div>' +
        '<div class="woa-stage-host" id="woa-stage-host"></div>';
    document.body.appendChild(overlay);
    hostEl = overlay.querySelector('#woa-stage-host');
    overlay.addEventListener('click', (e) => {
        const t = e.target && e.target.closest ? e.target.closest('[data-stage="close"]') : null;
        if (t) { e.preventDefault(); closeBattleStage(); }
    });
}

function setNote(text) {
    const el = overlay && overlay.querySelector('#woa-stage-note');
    if (el) el.textContent = String(text || '');
}

/**
 * 打开对战层。战斗必须已经由调用方开好（startPendingBattleV7 / startBattleV7）。
 * @param {object} ctx 插件 ctx（带 combatV7）
 * @param {object} [opts] { note }
 */
export function openBattleStage(ctx, opts = {}) {
    if (typeof document === 'undefined') return { ok: false, reason: 'no-dom' };
    ctxRef = ctx;
    if (!overlay) build();
    overlay.classList.add('open');
    try { document.documentElement.classList.add('woa-stage-lock'); } catch (_) { /* noop */ }
    setNote(opts.note || '关掉只是收起界面，战斗不会丢');
    if (!bound) { bindCombat(ctx, hostEl); bound = true; }
    setCombatSuspended(false);
    renderCombat(ctx, hostEl);
    return { ok: true };
}

/** 收起对战层（冻结演出与 AI 计时，不动战斗状态）。 */
export function closeBattleStage() {
    if (!overlay) return { ok: true };
    overlay.classList.remove('open');
    try { document.documentElement.classList.remove('woa-stage-lock'); } catch (_) { /* noop */ }
    setCombatSuspended(true);
    return { ok: true };
}

export function isBattleStageOpen() {
    return !!(overlay && overlay.classList.contains('open'));
}

/** 战斗状态变了（外部触发）时刷新层内画面。 */
export function refreshBattleStage() {
    if (!isBattleStageOpen() || !ctxRef) return;
    renderCombat(ctxRef, hostEl);
}

/** 停用插件时彻底拆掉。 */
export function teardownBattleStage() {
    try { closeBattleStage(); } catch (_) { /* noop */ }
    try { teardownCombat(); } catch (_) { /* noop */ }
    if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
    overlay = null; hostEl = null; ctxRef = null; bound = false;
    const css = typeof document !== 'undefined' ? document.getElementById(CSS_ID) : null;
    if (css && css.parentNode) css.parentNode.removeChild(css);
}

export default { openBattleStage, closeBattleStage, isBattleStageOpen, refreshBattleStage, teardownBattleStage };
