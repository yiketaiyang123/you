/**
 * ui/tail_and_minimap.js — 楼层动态尾框、路牌交互、地图页工作台刷新入口
 * ============================================================================
 * 全部数据来自 state_machine.getViewModel()（防剧透视图），本文件不直接读原始地图。
 *  - 开放场景（v6.0）：地名 + 天气气温 + 氛围描写；路牌来自地点档案（附近地点，带方向）。
 *  - 未解锁隐藏通路 / 隐藏节点：完全不渲染。
 *  - 小地图自 v1.2.0 起并入「地图页工作台」（ui/map_page.js），本文件只负责把
 *    管线的 refreshMinimap() 转发给工作台，不再弹独立窗口。
 *
 * 兼容性：
 *  - 不依赖 CodeMirror / 编辑器内部元素（TT 把编辑器移入 Shadow DOM）。
 *  - 尾框用 MutationObserver 保底重挂（swipe / 切聊天 / TT 聊天虚拟化）。
 *  - 事件用 document 级委托，避免重复绑定。
 *  - 动态文本一律 esc() 转义，防止 AI 输出里的 HTML 注入。
 */

import { getLastCharacterMessageElement, sendUserMessage } from '../core/st_adapter.js';
import { loadMap } from '../core/storage_manager.js';
import { normalizeState, getViewModel, placeNameOf } from '../core/state_machine.js';
import { getPendingEncounter } from '../core/battle_signal.js';

let deps = null;

function esc(s) {
    return String(s ?? '')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function toast(msg, type = 'info') { deps?.toast?.(msg, type); }

export function initTailAndMinimap(d) {
    deps = d;
    document.addEventListener('click', onGlobalClick);
}

// ---------------------------------------------------------------------------
// 尾框
// ---------------------------------------------------------------------------

import {waypost} from './atlas.js';
let lastLocation='',lastChat='',lastTail;

/**
 * 交战牌：挂在正文末尾、路牌之上（v2.3 / P1-5）。
 *
 * 只在「正文 AI 给了 BATTLE_SIGNAL」时出现，点一下进战斗准备阶段。
 * 设计取向：不要做成提示条 —— 它是一张战书。暗红底 + 赤金描边 + 流光，
 * 与路牌（信息条）在视觉上必须一眼可分。
 */
export function buildBattleCardHtml(p, board) {
    const report = board?.kind === 'result', fighting = board?.kind === 'fighting';
    const units = (report || fighting ? board : p)?.enemies;
    const foes = Array.isArray(units) ? units.filter(Boolean) : [];
    if (!report && !fighting && !foes.length) return '';
    const mode = report ? (board.escaped ? 'escape' : board.win ? 'win' : 'lose') : fighting ? 'fighting' : 'pending';
    const title = report ? board.outcome || (board.escaped ? '已脱离战斗' : board.win ? '战斗胜利' : '战斗失败')
        : fighting ? (board.over ? '战斗待结算' : '战斗进行中') : '战斗一触即发';
    const action = report ? '查看战报' : fighting ? (board.over ? '返回结算' : '继续战斗') : '进入战斗';
    const label = report ? '战果' : fighting ? '交战' : foes.some(e => e.boss) ? '首领遭遇' : '敌袭';
    const names = foes.slice(0,3).map(e => '<span>' + esc(e.name) + ' <small>Lv.' + esc(e.level ?? 1) + '</small></span>').join('');
    return '<button type="button" class="woa-root woa-battlecard ' + mode + '" ' +
        (report ? 'data-woa-action="battle-report"' : 'data-woa-action="battle-prep"') + '>' +
        '<span class="woa-bc-scene" aria-hidden="true"></span>' +
        '<svg aria-hidden="true" class="woa-bc-crest" viewBox="0 0 100 100" fill="none" stroke="currentColor">' +
        '<circle cx="50" cy="50" r="40" stroke-dasharray="1 3.189" stroke-width="4"/>' +
        '<path d="M50 3 62 31 94 25 73 50 94 75 62 69 50 97 38 69 6 75 27 50 6 25 38 31Z" fill="#120e16" stroke-width="1.5"/>' +
        '<circle cx="50" cy="50" r="32" fill="#180f16"/><circle cx="50" cy="50" r="28" opacity=".5"/>' +
        (report ? '<path fill="currentColor" d="M50 21 56 43 71 50 56 57 50 79 44 57 29 50 44 43Z"/><path fill="#411c1c" d="m50 38 4 12-4 12-4-12Z"/>'
        : [-45,45].map(a=>'<g transform="rotate('+a+' 50 50)" stroke="#231019" stroke-width="1.3"><path fill="currentColor" d="M50 12 55 26 53 62 66 59 62 67 53 67 53 79 55 83 50 88 45 83 47 79 47 67 38 67 34 59 47 62 45 26Z"/><path d="M50 24V61M47 73H53"/></g>').join('')) +
        '<path fill="#ff7542" d="M50 42 57 50 50 58 43 50Z"/></svg>' +
        '<span class="woa-bc-main"><span class="woa-bc-kicker">' + label + (foes.length ? '　·　敌方 ' + foes.length + ' 名' : '') +
        '</span><span class="woa-bc-title">' + esc(title) + '</span></span>' +
        '<span class="woa-bc-go">' + action + '<span aria-hidden="true"> ›</span></span>' +
        (names ? '<span class="woa-bc-foes">' + names + (foes.length > 3 ? '<span>另 ' + (foes.length-3) + ' 名</span>' : '') + '</span>' : '') +
        '</button>';
}

let activeCard, cardMarkup, cardChat, revision = 0;
function mountCard(host, chat) {
    const html = host ? buildBattleCardHtml(getPendingEncounter(), deps.battleBoard?.()) : '';
    if (activeCard && (activeCard.parentNode !== host || html !== cardMarkup || chat !== cardChat)) {
        activeCard.remove();
        activeCard = null;
    }
    if (!html || activeCard) return;
    const wrap = document.createElement('div');
    wrap.innerHTML = html;
    activeCard = wrap.firstElementChild;
    cardMarkup = html;
    cardChat = chat;
    host.insertBefore(activeCard, Array.from(host.children).find(el => el.classList.contains('woa-tail')) || null);
}

/** 入口不依赖地图加载，旧的异步刷新不能覆盖新楼层。 */
export async function renderTail() {
    if (!deps) return;
    const ticket = ++revision;
    const host = getLastCharacterMessageElement();
    const scope = deps.getCtx?.()?.chatId;
    try { mountCard(host, scope); } catch (e) { console.warn('[WOA] 战牌渲染失败', e); }
    if (!host) return;
    try {
        const state = normalizeState(await deps.getState());
        const map = state.scene_mode === 'CLOSED' && state.current_map_key
            ? await loadMap(state.current_map_key)
            : null;
        if (ticket !== revision || scope !== deps.getCtx?.()?.chatId || host !== getLastCharacterMessageElement()) return;
        const vm = getViewModel(state, map);
        for (const child of Array.from(host.children)) {
            if (child.classList.contains('woa-tail')) child.remove();
        }

        const chat=deps.getCtx?.()?.chatId;
        const arrived=!!(lastLocation && lastChat===chat && state.full_coordinate && lastLocation!==state.full_coordinate);
        lastLocation=state.full_coordinate;
        lastChat=chat;
        lastTail?.classList.add('at-still');
        const el=document.createElement('div');
        el.className='woa-root woa-tail at-tail';
        el.innerHTML=waypost(vm,arrived);
        host.appendChild(el);
        lastTail=el;
    } catch (e) {
        console.warn('[WOA][ui] 尾框渲染失败', e);
    }
}

// ---------------------------------------------------------------------------
// 小地图 → 地图页工作台（v1.2.0）
// ---------------------------------------------------------------------------

/**
 * 地图数据变化后刷新「地图页工作台」。
 * v1.2.0 起小地图不再是独立弹窗，而是右侧面板「地图」页的封闭态视图，与开放态轮番替换。
 * @param {boolean} force 进入 / 命中存档时为 true：立即在地图页呈现封闭地图
 *   （v4.0「封闭地图输出后 / 命中 0 API 后立即渲染到小地图界面」）；
 *   面板未打开时自动打开并切到地图页，代替旧弹窗的「立即呈现」。
 * 面板未打开且 force=false 时只静默刷新缓存，不打扰玩家。
 */
export async function refreshMinimap(force = false) {
    if (!deps?.refreshWorkbench) return;
    try { await deps.refreshWorkbench(!!force); } catch (e) {
        console.warn('[WOA][ui] 地图页刷新失败', e);
    }
}

// ---------------------------------------------------------------------------
// 交互
// ---------------------------------------------------------------------------

function onGlobalClick(e) {
    const card = e.target?.closest?.('.woa-battlecard');
    if (card) {
        if (card !== activeCard || cardChat !== deps.getCtx?.()?.chatId ||
            card.parentNode !== getLastCharacterMessageElement() || card.disabled) return;
        if (cardMarkup !== buildBattleCardHtml(getPendingEncounter(), deps.battleBoard?.())) {
            renderTail();
            return;
        }
        card.disabled = true;
        try {
            if (card.dataset.woaAction === 'battle-report') deps.showBattleReport?.();
            else deps.openBattle?.();
        } catch (error) {
            console.warn('[WOA] 战牌操作失败', error);
            toast('战牌打开失败，请重试', 'err');
        } finally { setTimeout(() => { card.disabled = false; }, 350); }
        return;
    }
    const sign = e.target?.closest?.('.woa-sign');
    if (sign) {
        const kind = sign.getAttribute('data-woa-kind');
        if (kind === 'exit') {
            deps?.leave?.();
            return;
        }
        const text = sign.getAttribute('data-woa-text') || '';
        if (text) {
            const ok = sendUserMessage(text);
            if (!ok) toast('未找到输入框，请手动发送：' + text, 'warn');
        }
        return;
    }
    if (e.target?.closest?.('[data-woa-action="minimap"]')) {
        deps?.openWorkbench?.();
    }
}

export default {
    initTailAndMinimap,
    renderTail,
    refreshMinimap,
};
