/**
 * ui/onboarding.js — 首次引导页（真实落地版）
 * ============================================================================
 * 触发时机（用户明确纠正过）：**首次安装扩展后打开插件时弹一次**，
 * 切换聊天不重复弹；只有「维护 → 重新打开引导」或「完全重置」能再次触发。
 *
 * 真实动作（原型里的假数据已全部替换）：
 *  - 勾选「地图与空间探索」→ 写 settings.modules.MAP_EXPLORE；
 *  - 两种初始化都会注入桥接协议（setPrompt('WOA_BRIDGE')，位置由代码保证），
 *    并写 settings.initialized = true；
 *  - 自动初始化 → 打开设置页并展开「连接与模型」；
 *    手动初始化 → 打开设置页并展开「功能与数据输入」的世界书选择；
 *  - 「稍后再说」同样标记已初始化，避免每次打开都弹。
 *
 * 不调用任何插件 AI（此时 API 往往还没配），0 Token。
 */
import { keepBridge } from '../core/bridge_entry.js';

let ctx = null;
let el = null;
let mapChecked = false;

const SVG_MAP = '<svg viewBox="0 0 24 24" fill="none" stroke="#A6483F" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z"/><path d="M9 4v14M15 6v14"/></svg>';
const SVG_BOLT = '<svg viewBox="0 0 24 24" fill="none" stroke="#A6483F" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2L4 14h7l-1 8 9-12h-7z"/></svg>';
const SVG_BOOK = '<svg viewBox="0 0 24 24" fill="none" stroke="#8A827B" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5a2 2 0 012-2h12v18H6a2 2 0 01-2-2z"/><path d="M8 7h7M8 11h7"/></svg>';
const SVG_CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg>';
const PLAN_ICONS = {
    battle: '<svg viewBox="0 0 24 24" fill="none" stroke="#8A827B" stroke-width="1.8" stroke-linecap="round"><path d="M14 4l6 6-9 9H5v-6z"/><path d="M3 21h18"/></svg>',
    craft: '<svg viewBox="0 0 24 24" fill="none" stroke="#8A827B" stroke-width="1.8" stroke-linecap="round"><path d="M3 9l9-6 9 6v11H3z"/><path d="M9 20v-6h6v6"/></svg>',
    quest: '<svg viewBox="0 0 24 24" fill="none" stroke="#8A827B" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/></svg>',
};

function esc(s) { return ctx?.esc?.(s) ?? String(s ?? ''); }
function toast(m, t) { ctx?.toast?.(m, t); }

/** 与 manifest.json 的 version 保持同步；selftest 会断言两边一致，防止页脚漂移。 */
const PLUGIN_VERSION = '2.15.0';

/** 已开放但不需要在这里勾选的模块（跟随插件默认启用）。 */
function openMod(name, desc, icon) {
    return '<div class="wx-mod on">' +
        '<span class="wx-check">' + SVG_CHECK + '</span>' +
        '<span class="wx-mod-ic">' + icon + '</span>' +
        '<span class="wx-mod-body"><strong>' + esc(name) + '</strong><small>' + esc(desc) + '</small></span>' +
        '<span class="wx-badge">已开放</span></div>';
}

function planned(name, desc, icon) {
    return '<div class="wx-mod off">' +
        '<span class="wx-lock">&#x2298;</span>' +
        '<span class="wx-mod-ic">' + icon + '</span>' +
        '<span class="wx-mod-body"><strong>' + esc(name) + '</strong><small>' + esc(desc) + '</small></span>' +
        '<span class="wx-badge plan">规划中</span></div>';
}

function html() {
    return '<div class="wx-guide-inner">' +
      '<div class="wx-hero">' +
        '<div class="wx-logo">' + SVG_MAP + '</div>' +
        '<div><h2>世界优化助手</h2><p>World Optimizer Assistant</p></div>' +
        '<span class="wx-ver">v' + PLUGIN_VERSION + '</span>' +
      '</div>' +

      '<section class="wx-welcome">' +
        '<span class="wx-eyebrow">初次见面 · 约 1 分钟</span>' +
        '<h3>欢迎来到，<br>由你定义的世界</h3>' +
        '<p>主 AI 只管把故事写好；<b>地图、场所与规则</b>交给插件 AI 在后台维护——不打断聊天、不占用你的正文。接下来只需两步：勾选要启用的功能，再选择初始化方式。</p>' +
        '<div class="wx-tips">' +
          '<span class="wx-tip"><i>✓</i>不污染聊天正文</span>' +
          '<span class="wx-tip"><i>✓</i>桥接协议可见可编辑</span>' +
          '<span class="wx-tip"><i>✓</i>功能模块可插拔</span>' +
        '</div>' +
      '</section>' +

      '<div class="wx-guide-hint" id="wx-guide-hint" hidden>先勾选下方至少一个功能模块，我们会为它写入桥接协议，再带你去完成配置。</div>' +

      '<section class="wx-sec" id="wx-guide-init">' +
        '<div class="wx-sec-head"><h4>01 · 选择初始化方式</h4><span>点击后自动跳转</span></div>' +
        '<p class="wx-sec-sub">两种方式都会把已勾选模块的桥接协议写入正文 AI。</p>' +
        '<button type="button" class="wx-init primary" data-wx-init="api">' +
          '<span class="wx-init-ic">' + SVG_BOLT + '</span>' +
          '<span class="wx-init-body"><strong>自动初始化<em>推荐</em></strong>' +
            '<small>引导你配置独立 API，连接成功即可开始使用</small>' +
            '<span class="wx-route-tag">→ 设置 · 连接与模型</span></span>' +
          '<span class="wx-arrow">›</span>' +
        '</button>' +
        '<button type="button" class="wx-init" data-wx-init="wi">' +
          '<span class="wx-init-ic">' + SVG_BOOK + '</span>' +
          '<span class="wx-init-body"><strong>手动初始化</strong>' +
            '<small>从世界书开始，自己挑选要交给插件 AI 的条目</small>' +
            '<span class="wx-route-tag">→ 设置 · 功能与数据输入</span></span>' +
          '<span class="wx-arrow">›</span>' +
        '</button>' +
        '<p class="wx-guide-note">无论选哪种，都会生成一条可编辑条目 <b>【WOA】地图与空间探索 · 桥接协议</b>，默认 <b>系统位置 / 深度 3</b>，你随时能在设置页里找到并修改。</p>' +
      '</section>' +

      '<section class="wx-sec" id="wx-guide-mods">' +
        '<div class="wx-sec-head"><h4>02 · 启用功能模块</h4><span>需手动勾选</span></div>' +
        '<p class="wx-sec-sub">地图需要你在这里确认启用；战斗与物品生产已随插件默认开启，可在设置页单独关闭。</p>' +
        '<label class="wx-mod on" id="wx-guide-modmap">' +
          '<input type="checkbox" id="wx-guide-chkmap">' +
          '<span class="wx-check">' + SVG_CHECK + '</span>' +
          '<span class="wx-mod-ic">' + SVG_MAP + '</span>' +
          '<span class="wx-mod-body"><strong>地图与空间探索</strong><small>封闭地图生成 / 探索 / 日常维护 / 路牌 / 小地图</small></span>' +
          '<span class="wx-badge">首期已开放</span>' +
        '</label>' +
        openMod('战斗结算', '已在 v2.0 / v2.1 开放：配牌卡池 · 本地结算 · 战报回灌', PLAN_ICONS.battle) +
        openMod('物品与生产', '已在 v2.0 开放：物品接管 · 品质锻造 · 制作检定 · 配方', PLAN_ICONS.craft) +
        planned('任务经济', '预留插槽 · 后续版本开放', PLAN_ICONS.quest) +
      '</section>' +

      '<div class="wx-guide-foot">' +
        '<div class="wx-progress"><span>可选模块（其余已默认启用）</span><span><b id="wx-guide-cnt">0</b> / 1</span></div>' +
        '<div class="wx-bar"><i id="wx-guide-bar"></i></div>' +
        '<button type="button" class="wx-skip" data-wx-init="skip">稍后再说，直接进入插件</button>' +
        '<p class="wx-fine">仅在首次安装后打开插件时出现 · 切换聊天不会重复弹出 · 可在维护中重新打开</p>' +
      '</div>' +
    '</div>';
}

function build() {
    el = document.createElement('div');
    el.className = 'wx-root wx-guide';
    el.innerHTML = html();
    document.body.appendChild(el);
    el.addEventListener('click', onClick);
    el.addEventListener('change', onChange);
}

function onChange(e) {
    if (e.target?.id !== 'wx-guide-chkmap') return;
    mapChecked = !!e.target.checked;
    const mod = el.querySelector('#wx-guide-modmap');
    mod?.classList.toggle('checked', mapChecked);
    const cnt = el.querySelector('#wx-guide-cnt');
    const bar = el.querySelector('#wx-guide-bar');
    if (cnt) cnt.textContent = mapChecked ? '1' : '0';
    if (bar) bar.style.width = mapChecked ? '100%' : '0';
    const hint = el.querySelector('#wx-guide-hint');
    if (hint) hint.hidden = true;
    if (mapChecked) toast('已启用「地图与空间探索」');
}

function requireChecked() {
    if (mapChecked) return true;
    const hint = el.querySelector('#wx-guide-hint');
    if (hint) hint.hidden = false;
    const sec = el.querySelector('#wx-guide-mods');
    try { sec?.scrollIntoView?.({ behavior: 'smooth', block: 'center' }); } catch (_) { /* noop */ }
    return false;
}

async function init(kind) {
    if (kind !== 'skip' && !requireChecked()) return;
    let s = {};
    try { s = { ...(await ctx.getSettings()) }; } catch (_) { /* noop */ }
    s.modules = { ...(s.modules ?? {}), MAP_EXPLORE: kind === 'skip' ? !!s.modules?.MAP_EXPLORE : true };
    s.initialized = true;
    if (kind !== 'skip') {
        try {
            await keepBridge(s);
        } catch (e) {
            toast('桥接协议注入失败：' + String(e?.message ?? e), 'err');
        }
    }
    try { await ctx.saveSettings(s); } catch (e) {
        toast('初始化状态保存失败：' + String(e?.message ?? e), 'err');
    }
    hide();
    if (kind === 'api') {
        ctx.gotoSettingsGroup?.('grpConn');
        toast('已写入桥接协议 · 请先配置独立 API', 'ok');
    } else if (kind === 'wi') {
        ctx.gotoSettingsGroup?.('grpInput');
        toast('已写入桥接协议 · 请挑选要交给插件 AI 的世界书条目', 'ok');
    } else {
        toast('已进入插件 · 可随时在设置里完成初始化');
    }
}

function onClick(e) {
    const b = e.target?.closest?.('[data-wx-init]');
    if (!b) return;
    init(b.getAttribute('data-wx-init'));
}

function show() {
    if (!el) build();
    mapChecked = false;
    const chk = el.querySelector('#wx-guide-chkmap');
    if (chk) chk.checked = false;
    const mod = el.querySelector('#wx-guide-modmap');
    mod?.classList.remove('checked');
    const cnt = el.querySelector('#wx-guide-cnt');
    const bar = el.querySelector('#wx-guide-bar');
    const hint = el.querySelector('#wx-guide-hint');
    if (cnt) cnt.textContent = '0';
    if (bar) bar.style.width = '0';
    if (hint) hint.hidden = true;
    el.classList.add('show');
    try { el.scrollTop = 0; } catch (_) { /* noop */ }
}

function hide() { el?.classList.remove('show'); }

export function mountGuide(c) {
    ctx = c;
    return { show, hide, isOpen: () => !!el?.classList.contains('show') };
}

/** 首次安装后打开插件时弹一次；settings.initialized 为真则不再弹。 */
export async function maybeShowGuide(c) {
    ctx = c ?? ctx;
    if (!ctx) return false;
    let s = null;
    try { s = await ctx.getSettings(); } catch (_) { return false; }
    if (s?.initialized) return false;
    show();
    return true;
}

/** 维护 → 重新打开引导（保留配置）；完成后再次写 initialized=true。 */
export function forceShowGuide(c) {
    ctx = c ?? ctx;
    show();
}

export function teardownGuide() {
    try { if (el?.parentNode) el.parentNode.removeChild(el); } catch (_) { /* noop */ }
    el = null;
    ctx = null;
}

export default { mountGuide, maybeShowGuide, forceShowGuide, teardownGuide };
