/**
 * ui/settings_view.js — 设置页 v0.4（真实落地版，非演示原型）
 * ============================================================================
 * 五个顶层抽屉（千千结骨架 × 引导页配色）：
 *   1 连接与模型      API 预设池 / 新增·编辑·删除 / 拉取模型 / 测试连接 / 调用分配
 *   2 功能与数据输入  世界书条目选择（C1 蓝绿灯交集）/ 功能选择与注入 / 桥接协议
 *   3 提示词与上下文  两个任务各自的可见历史楼层 / 标签排除摘取 / 破限头部 / 附加设定
 *   4 数据与诊断      本轮收发全文（3 张卡常驻）/ 运行日志 / 运行状态
 *   5 维护            重新初始化 / 还原 / 完全重置 / 备份 / 快捷工具
 *
 * 「改动即时保存」是真实写 settings，不是 toast 假动作；所有按钮都接 core 能力。
 * 任务名全站统一，界面不出现 MAP_EXPLORE / 资产编号等内部术语。
 * 兼容：不用 :scope / CSS.escape / :has / Array.at / structuredClone；文本一律 esc()。
 */
import { DEFAULT_SETTINGS, DEFAULT_TIMEOUT_MS, testConnection, fetchModels } from '../core/api_client.js';
import {
    normalizeUiSettings, newPresetId, routeDisplay, effectivePresetFor, UI_DEFAULTS, TASK_LABEL,
} from '../core/task_settings.js';
import {
    listWorldbookEntries, getWorldbookFilterMode, getHost, clearAllPrompts, getWorldbookRule,
} from '../core/st_adapter.js';
import {
    scanRuleEntries, applyTakeover, restoreWorldbook, loadTakeover, takeoverSummary,
} from '../core/worldbook.js';
import {
    injectBridge, removeBridge, locateBridge, resetBridge, getBridgeText,
    setBridgeMode, getBridgeMode, getBridgePref, getBridgeInfo, BRIDGE_NAME,
} from '../core/bridge_entry.js';
import {
    COMBAT_BRIDGE_NAME, injectCombatBridge, removeCombatBridge, getCombatBridgeInfo,
} from '../core/combat_bridge.js';
import { ASSETS } from '../prompts/index.js';
import { normalizeState } from '../core/state_machine.js';
import {
    getTranscript, getLogs, clearLogs, clearTranscript, estimateTokens, TASKS, TASK_KEYS,
} from '../core/transcript.js';
import { exportAll, importAll, getBackendInfo, loadMap } from '../core/storage_manager.js';
import {
    coldStartGenerate, leaveFacilityNow, getPipelineDiag,
    manualCalibrate, manualMaintain, getStageText, rewriteStagePrompt,
} from '../core/pipeline_interceptor.js';
import { getHideRuleState } from './hide_injection.js';
import { buildTranscriptHtml } from './fmt_transcript.js';

let ctx = null;
let host = null;
let s = null;
let wiRows = [];
let wiTask = 'daily';        // 世界书条目选择当前编辑的任务
let logFilter = 'all';
let rendered = false;

// 区域地图底图风格（与 ui/map_art.js 的 REGION_ART_STYLES 对应，这里只需名字与说明）
const RMAP_NAMES = { parchment: '羊皮纸', ink: '水墨', online: '联网' };
const RMAP_HINTS = {
    parchment: '内置底图由地名现算（同一个地名永远同一张），手绘感的做旧纸面与山峦，只是方位示意图，不是真实地形。适合西幻 / 中世纪。',
    ink: '内置底图由地名现算，宣纸淡墨、远山云雾，只是方位示意图，不是真实地形。适合修仙 / 武侠。',
    online: '从网络取真实地图（默认 OpenStreetMap，© OpenStreetMap contributors）。只有现代 / 都市题材才建议用；断网、被墙或瓦片加载失败会自动退回羊皮纸。可换成自己的瓦片地址。',
};

function esc(x) { return ctx?.esc?.(x) ?? String(x ?? ''); }
function toast(m, t) { ctx?.toast?.(m, t); }
function $(sel, r) { return (r || host)?.querySelector(sel) ?? null; }
function $$(sel, r) { return Array.prototype.slice.call((r || host)?.querySelectorAll(sel) ?? []); }

// ---------------------------------------------------------------------------
// 骨架
// ---------------------------------------------------------------------------

function skeleton() {
    return '' +
      '<div class="wx-statusline"><span class="wx-sdot"></span><b>改动即时保存</b>' +
        '<span>· 独立 API 在后台工作，不影响聊天正文</span>' +
        '<em id="wx-status-em">1 个功能已启用</em></div>' +

      '<div class="wx-master">' +
        '<div><strong>启用世界优化助手</strong><small>停用后插件不再后台工作，聊天照常进行</small></div>' +
        '<span class="wx-updbadge" id="wx-master-badge">运行中</span>' +
        '<button type="button" class="wx-switch on" id="wx-master" aria-label="启用或停用"></button>' +
      '</div>' +

      /* 1 连接与模型 */
      '<details class="wx-group" id="grpConn" open><summary>' +
        '<span class="wx-garrow">›</span><span class="wx-gtitle">连接与模型</span>' +
        '<span class="wx-gbadge" id="wx-preset-badge">0 个预设</span></summary>' +
        '<div class="wx-gbody">' +
          '<details class="wx-sub" open><summary>' +
            '<span class="wx-sarrow">›</span><span class="wx-stitle">API 预设</span>' +
            '<span class="wx-sbadge ok" id="wx-conn-state">未配置</span></summary>' +
            '<div class="wx-subbody">' +
              '<div id="wx-preset-list"></div>' +
              '<div class="wx-actions"><button type="button" class="wx-btn primary sm" data-wx-act="newPreset">＋ 新增 API</button></div>' +
              '<p class="wx-hintline">只建一个预设时，所有任务默认都用它；想让不同任务走不同接口，再到「调用分配」里指定。</p>' +
            '</div></details>' +
          '<details class="wx-sub"><summary>' +
            '<span class="wx-sarrow">›</span><span class="wx-stitle">调用分配</span>' +
            '<span class="wx-sbadge">3 项</span></summary>' +
            '<div class="wx-subbody">' +
              '<div class="wx-route-row"><h4>世界助手基础任务</h4><div class="wx-route-line">' +
                '<select class="wx-select" id="wx-route-daily" data-wx-route="daily"></select>' +
                '<button type="button" class="wx-btn sm" data-wx-act="editRoute:daily">编辑</button>' +
              '</div></div>' +
              '<div class="wx-route-row"><h4>地图与空间探索任务</h4><div class="wx-route-line">' +
                '<select class="wx-select" id="wx-route-map" data-wx-route="map"></select>' +
                '<button type="button" class="wx-btn sm" data-wx-act="editRoute:map">编辑</button>' +
              '</div></div>' +
              '<div class="wx-route-row"><h4>世界规则解析任务</h4><div class="wx-route-line">' +
                '<select class="wx-select" id="wx-route-worldpack" data-wx-route="worldpack"></select>' +
                '<button type="button" class="wx-btn sm" data-wx-act="editRoute:worldpack">编辑</button>' +
              '</div></div>' +
              '<p class="wx-hintline">世界助手分析筛选任务、日常维护与内容归档都跟随「世界助手基础任务」的预设，无需单独设置。世界规则解析是战斗 / 物品 / 生产的前置任务，单独一档。</p>' +
            '</div></details>' +
        '</div></details>' +

      /* 2 功能与数据输入 */
      '<details class="wx-group" id="grpInput"><summary>' +
        '<span class="wx-garrow">›</span><span class="wx-gtitle">功能与数据输入</span>' +
        '<span class="wx-gbadge" id="wx-input-badge">1 个功能</span></summary>' +
        '<div class="wx-gbody">' +
          '<details class="wx-sub" open><summary>' +
            '<span class="wx-sarrow">›</span><span class="wx-stitle">世界书条目选择</span>' +
            '<span class="wx-sbadge ok" id="wx-wi-count">读取中</span></summary>' +
            '<div class="wx-subbody">' +
              '<div class="wx-legend">' +
                '<span><i class="wx-lamp g"></i>绿灯 常驻，每轮都发</span>' +
                '<span><i class="wx-lamp b"></i>蓝灯 命中关键词才发</span>' +
                '<span><i class="wx-lamp x"></i>灰灯 已禁用，不发送</span>' +
              '</div>' +
              '<div class="wx-toolbar" id="wx-wi-tasks">' +
                '<button type="button" class="wx-btn sm" data-wx-act="wiTask:daily">基础任务</button>' +
                '<button type="button" class="wx-btn sm" data-wx-act="wiTask:map">地图任务</button>' +
                '<button type="button" class="wx-btn sm" data-wx-act="wiTask:filter">筛选任务</button>' +
                '<button type="button" class="wx-btn sm" data-wx-act="wiTask:worldpack">规则解析</button>' +
              '</div>' +
              '<div class="wx-toolbar" id="wx-wi-modes">' +
                '<button type="button" class="wx-btn sm" data-wx-act="wiMode:none">不加载</button>' +
                '<button type="button" class="wx-btn sm" data-wx-act="wiMode:all">全部</button>' +
                '<button type="button" class="wx-btn sm" data-wx-act="wiMode:pick">自定义</button>' +
                '<input class="wx-input" id="wx-wi-search" placeholder="搜索条目名称" style="flex:1;min-width:96px;height:28px">' +
              '</div>' +
              '<div class="wx-wi-list" id="wx-wi-list"></div>' +
              '<p class="wx-hintline" id="wx-wi-note">基础任务只做位置与地图维护，默认不加载世界书（0 token）；地图生成与开局筛选默认加载全部。</p>' +
            '</div></details>' +
          // 物品生成协议（v2.9）：词表由插件 AI 编译，注入成常驻条目
          '<details class="wx-sub"><summary>' +
            '<span class="wx-sarrow">›</span><span class="wx-stitle">物品生成协议（词表 + 注入）</span>' +
            '<span class="wx-sbadge" id="wx-lex-badge">未生成</span></summary>' +
            '<div class="wx-subbody">' +
              '<p class="wx-hintline" id="wx-lex-state">还没有为本卡编译物品词表。编译后正文 AI 只能按协议里的字段与用词产出物品，插件才读得准。</p>' +
              '<div class="wx-toolbar">' +
                '<button type="button" class="wx-btn sm" data-wx-act="buildLexicon">编译词表并注入</button>' +
                '<button type="button" class="wx-btn sm" data-wx-act="clearLexicon">清除</button>' +
              '</div>' +
              '<p class="wx-hintline">会花一次插件 AI 调用（走「物品词表编译任务」的 API 预设）。产物同时写进角色卡世界书的常驻条目「【WOA】物品生成 · 协议」；物品模块关闭时会自动移除。</p>' +
            '</div></details>' +
          '<details class="wx-sub" open><summary>' +
            '<span class="wx-sarrow">›</span><span class="wx-stitle">功能选择与注入</span>' +
            '<span class="wx-sbadge ok" id="wx-feat-badge">已激活 1 个</span></summary>' +
            '<div class="wx-subbody">' +
              '<div class="wx-feature"><div class="wx-feature-head">' +
                '<strong>地图与空间探索</strong>' +
                '<span class="wx-fstate" id="wx-feat-state">已激活</span></div>' +
                '<p>点击激活后，插件会注入该功能的桥接协议。为避免与原生世界书条目冲突，请前往角色卡原世界书关闭与地图生成相关的条目；也可以点击下方「一键关闭对应规则条目」，由插件 AI 分析后自动关闭。</p>' +
                '<button type="button" class="wx-activate on" id="wx-activate">' +
                  '<span class="wx-atic" id="wx-activate-ic">✓</span>' +
                  '<span id="wx-activate-txt">已激活 · 点击停用</span></button>' +
                '<div class="wx-actions">' +
                  '<button type="button" class="wx-btn sm" data-wx-act="gotoWI">前往世界书</button>' +
                  '<button type="button" class="wx-btn danger sm" data-wx-act="scanTakeover">一键关闭对应规则条目</button>' +
                '</div></div>' +
              '<div class="wx-divider"></div>' +
              '<h4 class="wx-h4">战斗 / 物品与生产</h4>' +
              '<div class="wx-master" style="margin:0 0 6px">' +
                '<div><strong>战斗系统</strong><small>战斗结算由插件本地算；需要先知道这张卡的属性原名与层级刻度</small></div>' +
                '<button type="button" class="wx-switch" id="wx-mod-combat" aria-label="战斗系统"></button>' +
              '</div>' +
              '<div class="wx-master" style="margin:0">' +
                '<div><strong>物品与生产</strong><small>物品锻造与制作检定按本卡的品质档位与属性走</small></div>' +
                '<button type="button" class="wx-switch" id="wx-mod-item" aria-label="物品与生产"></button>' +
              '</div>' +
              '<p class="wx-hintline">这两项共用同一份「世界规则包」。首次开启时插件会先问你要不要现在解析（调用一次插件 AI，每张卡只做一次）；不解析也能用内置刻度，但换一张非西幻卡会算错。</p>' +
              '<div class="wx-divider"></div>' +
              '<h4 class="wx-h4">桥接协议条目</h4>' +
              '<div class="wx-bridge" data-wx-act="openBridge">' +
                '<strong>' + esc(BRIDGE_NAME) + '</strong>' +
                '<p id="wx-bridge-state">已注入正文 AI · 扩展提示位（主提示词之后）</p>' +
                '<div class="wx-kv"><span class="wx-chip acc">点击可查看与编辑</span>' +
                '<span class="wx-chip ok" id="wx-bridge-mode">扩展提示位</span></div></div>' +
              '<p class="wx-hintline">点击上方可以查看和编辑协议内容。注意：在插件里更改内容后，请点击「重新注入」覆盖已注入的条目，否则不会生效。</p>' +
              '<div class="wx-actions">' +
                '<button type="button" class="wx-btn primary sm" data-wx-act="reinject">重新注入</button>' +
                '<button type="button" class="wx-btn sm" data-wx-act="locateBridge">在世界书中定位</button>' +
                '<button type="button" class="wx-btn sm" data-wx-act="resetBridge">恢复默认</button>' +
                '<button type="button" class="wx-btn sm" id="wx-bridge-legacy" data-wx-act="restoreLegacyBridge" style="display:none">找回迁移前的旧稿</button>' +
                '<button type="button" class="wx-btn danger sm" data-wx-act="delBridge">删除注入桥接条目</button>' +
              '</div>' +
            '</div></details>' +
          '<details class="wx-sub"><summary>' +
            '<span class="wx-sarrow">›</span><span class="wx-stitle">区域地图底图</span>' +
            '<span class="wx-sbadge" id="wx-rmap-badge">羊皮纸</span></summary>' +
            '<div class="wx-subbody">' +
              '<div class="wx-toolbar" id="wx-rmap-styles">' +
                '<button type="button" class="wx-btn sm" data-wx-act="rmapStyle:parchment">羊皮纸 · 西幻</button>' +
                '<button type="button" class="wx-btn sm" data-wx-act="rmapStyle:ink">水墨 · 修仙</button>' +
                '<button type="button" class="wx-btn sm" data-wx-act="rmapStyle:online">联网真实地图</button>' +
              '</div>' +
              '<input class="wx-input" id="wx-rmap-tpl" placeholder="瓦片地址，用 {z} {x} {y} 占位" data-wx-field="regionMap.tileTemplate" style="width:100%;margin-top:7px">' +
              '<p class="wx-hintline" id="wx-rmap-hint">内置底图由地名现算（同一个地名永远同一张），只是方位示意图，不是真实地形：羊皮纸适合西幻 / 中世纪，水墨适合修仙 / 武侠。</p>' +
            '</div></details>' +
        '</div></details>' +

      /* 3 提示词与上下文 */
      '<details class="wx-group" id="grpPrompt"><summary>' +
        '<span class="wx-garrow">›</span><span class="wx-gtitle">提示词与上下文</span>' +
        '<span class="wx-gbadge">2 个任务</span></summary>' +
        '<div class="wx-gbody">' +
          '<p class="wx-hintline" style="margin:4px 2px 0">每个任务单独设置提示词、正文标签与可见历史楼层，改动即时保存。</p>' +
          taskBlock('daily', '世界助手基础任务配置', true) +
          taskBlock('map', '地图与空间探索任务配置', false) +
          '<details class="wx-sub"><summary>' +
            '<span class="wx-sarrow">›</span><span class="wx-stitle">世界规则包（战斗 / 物品 / 生产的前置任务）</span>' +
            '<span class="wx-sbadge" id="wx-wp-badge">读取中</span></summary>' +
            '<div class="wx-subbody">' +
              '<p class="wx-hintline" style="margin-top:0">这张卡怎么算数：属性原名、品质档位、层级系数、槽位词表。只有战斗系统、物品生成与生产制作需要它，地图探索用不到。</p>' +
              '<div class="wx-code" id="wx-wp-body">读取中…</div>' +
              '<div class="wx-actions">' +
                '<button type="button" class="wx-btn primary sm" data-wx-act="parseWorldPack">现在解析本卡规则</button>' +
                '<button type="button" class="wx-btn sm" data-wx-act="clearWorldPack">恢复内置刻度</button>' +
              '</div>' +
              '<p class="wx-hintline">不会自动解析。正常路径是：到「功能与数据输入」开启战斗系统或物品与生产，插件问过你之后才调一次插件 AI（每张卡一次）。它的 API 预设在「连接与模型 → 调用分配」里单独指定，世界书放行在「功能与数据输入 → 世界书条目选择 → 规则解析」里单独设置。</p>' +
            '</div></details>' +
          '<details class="wx-sub"><summary>' +
            '<span class="wx-sarrow">›</span><span class="wx-stitle">战斗系统 · 桥接协议（独立条目）</span>' +
            '<span class="wx-sbadge" id="wx-cb-badge">随模块启停</span></summary>' +
            '<div class="wx-subbody">' +
              '<p class="wx-hintline" style="margin-top:0">战斗规则单独一条常驻条目，不再并在地图协议里。关闭「战斗系统」模块时它会自动移除，所以地图和战斗可以分开启停。</p>' +
              '<div class="wx-code" id="wx-cb-state">读取中…</div>' +
              '<div class="wx-actions">' +
                '<button type="button" class="wx-btn primary sm" data-wx-act="reinjectCombat">重新注入战斗协议</button>' +
                '<button type="button" class="wx-btn danger sm" data-wx-act="delCombatBridge">删除战斗协议条目</button>' +
              '</div>' +
            '</div></details>' +
        '</div></details>' +

      /* 4 数据与诊断 */
      '<details class="wx-group" id="grpData"><summary>' +
        '<span class="wx-garrow">›</span><span class="wx-gtitle">数据与诊断</span>' +
        '<span class="wx-gbadge" id="wx-data-badge">4 个任务 · 持续记录</span></summary>' +
        '<div class="wx-gbody">' +
          '<details class="wx-sub" open><summary>' +
            '<span class="wx-sarrow">›</span><span class="wx-stitle">本轮收发全文</span>' +
            '<span class="wx-sbadge ok">4 个任务 · 持续记录</span></summary>' +
            '<div class="wx-subbody">' +
              '<p class="wx-hintline" style="margin:2px 0 9px">插件持续记录每个任务的发送与接收，本轮全部内容都在这里，无需切换。</p>' +
              '<div id="wx-taskcards"></div>' +
            '</div></details>' +
          '<details class="wx-sub"><summary>' +
            '<span class="wx-sarrow">›</span><span class="wx-stitle">完整地图结构</span>' +
            '<span class="wx-sbadge" id="wx-fullmap-badge">含剧透</span></summary>' +
            '<div class="wx-subbody">' +
              '<p class="wx-hintline" style="margin:2px 0 8px">插件 AI 每轮看到的完整原始地图：全部房间、每个房间的探索要素、未开启容器的真实内容都在里面。只在这里查看，地图页不再显示。</p>' +
              '<div class="wx-actions"><button type="button" class="wx-btn sm" data-wx-act="showFullMap">查看当前封闭地图的完整结构</button></div>' +
            '</div></details>' +
          '<details class="wx-sub"><summary>' +
            '<span class="wx-sarrow">›</span><span class="wx-stitle">运行日志</span>' +
            '<span class="wx-sbadge ok" id="wx-log-count">保留最近 200 条</span></summary>' +
            '<div class="wx-subbody">' +
              '<div class="wx-kv" id="wx-logfilters">' +
                '<span class="wx-chip ok" data-wx-logfilter="all">全部</span>' +
                '<span class="wx-chip" data-wx-logfilter="i">信息</span>' +
                '<span class="wx-chip" data-wx-logfilter="w">警告</span>' +
                '<span class="wx-chip" data-wx-logfilter="e">错误</span>' +
              '</div>' +
              '<div class="wx-meter"><i id="wx-log-meter" style="width:0"></i></div>' +
              '<p class="wx-hintline" id="wx-log-usage" style="margin:2px 0 8px">0 / 200 条</p>' +
              '<div class="wx-logbox" id="wx-logs"></div>' +
              '<div class="wx-actions">' +
                '<button type="button" class="wx-btn sm" data-wx-act="exportLogs">导出日志</button>' +
                '<button type="button" class="wx-btn danger sm" data-wx-act="clearLogs">清空日志</button>' +
              '</div>' +
            '</div></details>' +
          '<details class="wx-sub"><summary>' +
            '<span class="wx-sarrow">›</span><span class="wx-stitle">叙事节奏</span>' +
            '<span class="wx-sbadge ok" id="wx-mode-badge">快速</span></summary>' +
            '<div class="wx-subbody">' +
              '<div class="wx-kv" style="margin:0 0 8px">' +
                '<span class="wx-chip ok" data-wx-act="setMode:fast" id="wx-mode-fast">快速（推荐）</span>' +
                '<span class="wx-chip" data-wx-act="setMode:slow" id="wx-mode-slow">慢速</span>' +
              '</div>' +
              '<p class="wx-hintline" style="margin:0">快速：正文 AI 先写，插件 AI 在写完后维护地图，你只等正文一次；进入新场所的那一轮地图可能慢一拍。慢速：每轮先让插件 AI 出简报再写正文，地图永远最新，但每轮多等 1~3 秒。</p>' +
            '</div></details>' +
          '<details class="wx-sub"><summary>' +
            '<span class="wx-sarrow">›</span><span class="wx-stitle">战报回灌</span>' +
            '<span class="wx-sbadge ok" id="wx-autoreport-badge">自动</span></summary>' +
            '<div class="wx-subbody">' +
              '<div class="wx-master" style="margin:0">' +
                '<div><strong>收战后自动续写</strong><small>打完不用打字：插件替你发一条「（战斗结束）」，战报随它交给正文 AI 接着写</small></div>' +
                '<button type="button" class="wx-switch on" id="wx-auto-report" aria-label="战报自动回灌"></button>' +
              '</div>' +
              '<p class="wx-hintline" style="margin:8px 0 0">三种情况不会替你发：宿主正在生成、输入框里已有你打的字、距上次不足 3 秒。此时战报留在队列里，等你下次发言自动带上，不会丢。</p>' +
            '</div></details>' +
          '<details class="wx-sub"><summary>' +
            '<span class="wx-sarrow">›</span><span class="wx-stitle">聊天界面</span>' +
            '<span class="wx-sbadge ok" id="wx-hide-badge">已隐藏</span></summary>' +
            '<div class="wx-subbody">' +
              '<div class="wx-master" style="margin:0">' +
                '<div><strong>隐藏注入块</strong><small>地图简报会跟着你的发言一起发给正文 AI；开启后聊天界面只显示你的原话</small></div>' +
                '<button type="button" class="wx-switch on" id="wx-hide-inj" aria-label="隐藏注入块"></button>' +
              '</div>' +
              '<p class="wx-hintline" style="margin:8px 0 0">只影响显示，不影响发送内容。它借用宿主「正则」扩展的一条仅显示规则；宿主未启用该扩展时此开关不生效。</p>' +
            '</div></details>' +
          '<details class="wx-sub"><summary>' +
            '<span class="wx-sarrow">›</span><span class="wx-stitle">运行状态</span>' +
            '<span class="wx-sbadge">只读</span></summary>' +
            '<div class="wx-subbody"><div class="wx-code" id="wx-diag">读取中…</div>' +
            '<div class="wx-actions" style="margin-top:8px">' +
              '<button type="button" class="wx-btn sm" data-wx-act="viewStage">预览状态块</button>' +
              '<button type="button" class="wx-btn sm" data-wx-act="rewriteStage">立即重写状态块</button>' +
            '</div>' +
            '<p class="wx-hintline" style="margin:8px 0 0">状态块不写进聊天记录，由宿主在组装提示词时插在本轮输入之前——聊天里看不到是正常的，用上面两个按钮确认。</p>' +
            '</div></details>' +
        '</div></details>' +

      /* 5 维护 */
      '<details class="wx-group" id="grpMaint"><summary>' +
        '<span class="wx-garrow">›</span><span class="wx-gtitle">维护</span>' +
        '<span class="wx-gbadge">6 项</span></summary>' +
        '<div class="wx-gbody">' +
          '<details class="wx-sub"><summary><span class="wx-sarrow">›</span>' +
            '<span class="wx-stitle">手动校准 / 维护</span><span class="wx-sbadge">即时</span></summary>' +
            '<div class="wx-subbody"><p>快速模式下地图是事后维护的。想立刻看到更新，或维护失败后不想重新生成正文，用这两个按钮。</p>' +
            '<div class="wx-actions">' +
              '<button type="button" class="wx-btn sm" data-wx-act="calibrate">手动校准区域位置</button>' +
              '<button type="button" class="wx-btn sm" data-wx-act="maintain">手动维护封闭地图</button>' +
            '</div>' +
            '<p class="wx-hintline" style="margin:8px 0 0">『手动校准』只在开放场景用：调一次插件 AI，按上文重算玩家位置与附近地点，不写任何正文。『手动维护』只在封闭场景用：拿最后一条 AI 正文重跑一次地图维护，成功后地图、状态块、小地图一起刷新。</p>' +
            '<p class="wx-hintline" style="margin:4px 0 0">控制台等价命令：<code>WOA.calibrate()</code> / <code>WOA.maintain()</code>。</p>' +
            '</div></details>' +
          '<details class="wx-sub"><summary><span class="wx-sarrow">›</span>' +
            '<span class="wx-stitle">重新初始化</span><span class="wx-sbadge">保留配置</span></summary>' +
            '<div class="wx-subbody"><p>重新打开引导：重选功能、重写桥接协议。API 配置、自定义提示词、地图记录与日志都会保留。</p>' +
            '<div class="wx-actions"><button type="button" class="wx-btn sm" data-wx-act="reGuide">重新打开引导</button></div>' +
            '</div></details>' +
          '<details class="wx-sub"><summary><span class="wx-sarrow">›</span>' +
            '<span class="wx-stitle">还原世界书改动</span><span class="wx-sbadge ok">按快照还原</span></summary>' +
            '<div class="wx-subbody"><p>把接管时关掉的条目按快照恢复原样（原本关着的仍关着），并移除插件注入的桥接协议。不消耗 Token，配置与地图记录保留。</p>' +
            '<div class="wx-actions"><button type="button" class="wx-btn danger sm" data-wx-act="restore">一键还原</button></div>' +
            '</div></details>' +
          '<details class="wx-sub"><summary><span class="wx-sarrow">›</span>' +
            '<span class="wx-stitle">完全重置</span><span class="wx-sbadge plan">不可撤销</span></summary>' +
            '<div class="wx-subbody"><p>清空全部配置、自定义提示词、地图记录与日志，回到首次安装时的状态。</p>' +
            '<div class="wx-actions"><button type="button" class="wx-btn danger sm" data-wx-act="fullReset">完全重置</button></div>' +
            '</div></details>' +
          '<details class="wx-sub"><summary><span class="wx-sarrow">›</span>' +
            '<span class="wx-stitle">备份导入 / 导出</span><span class="wx-sbadge">复制文本</span></summary>' +
            '<div class="wx-subbody"><p>用复制粘贴代替文件选择，配置会优先写入扩展自带的存储空间。</p>' +
            '<div class="wx-actions">' +
              '<button type="button" class="wx-btn sm" data-wx-act="exportAll">导出配置</button>' +
              '<button type="button" class="wx-btn sm" data-wx-act="importAll">导入配置</button>' +
            '</div></div></details>' +
          '<details class="wx-sub"><summary><span class="wx-sarrow">›</span>' +
            '<span class="wx-stitle">快捷工具</span><span class="wx-sbadge">3 项</span></summary>' +
            '<div class="wx-subbody"><div class="wx-actions">' +
              '<button type="button" class="wx-btn sm" data-wx-act="scan">智能识别规则条目</button>' +
              '<button type="button" class="wx-btn sm" data-wx-act="cold">冷启动建图</button>' +
              '<button type="button" class="wx-btn sm" data-wx-act="leave">离开场所</button>' +
            '</div></div></details>' +
        '</div></details>' +

      '<div class="wx-foot">世界优化助手 v2.18.0 · 提示词 v6.4 · 设置改动即时保存</div>';
}

function taskBlock(key, title, open) {
    const dft = UI_DEFAULTS.taskConfig[key];
    return '<details class="wx-sub"' + (open ? ' open' : '') + '><summary>' +
      '<span class="wx-sarrow">›</span><span class="wx-stitle">' + esc(title) + '</span>' +
      '<span class="wx-sbadge" id="wx-badge-' + key + '">历史 ' + dft.historyLayers + ' 层</span></summary>' +
      '<div class="wx-subbody">' +
        '<h4 class="wx-h4">可见历史楼层</h4>' +
        '<div class="wx-field"><label>楼层数</label>' +
          '<input class="wx-input" type="number" min="0" max="12" step="1" id="wx-' + key + '-layers" data-wx-field="taskConfig.' + key + '.historyLayers"></div>' +
        '<p class="wx-hintline">附带最近几轮对话给插件 AI，填 0 表示不附带历史。</p>' +
        '<h4 class="wx-h4 sub">正文标签排除与摘取</h4>' +
        '<div class="wx-field"><label>摘取标签</label>' +
          '<input class="wx-input" id="wx-' + key + '-extract" placeholder="留空 = 读取整段正文；如 content,gametxt" data-wx-field="taskConfig.' + key + '.extractTags"></div>' +
        '<div class="wx-field"><label>排除标签</label>' +
          '<input class="wx-input" id="wx-' + key + '-exclude" data-wx-field="taskConfig.' + key + '.excludeTags"></div>' +
        '<p class="wx-hintline">先只读取摘取标签内的正文，再剔除排除标签里的内容；摘取标签一个都没命中时会回落整段正文，避免把正文清空。</p>' +
        '<h4 class="wx-h4 sub">提示词查看与自定义</h4>' +
        '<div class="wx-field"><label>破限头部</label>' +
          '<textarea class="wx-input" rows="2" id="wx-' + key + '-head" placeholder="填写开放度与风格偏好，留空即可" data-wx-field="customPrompts.' + key + '.jailbreak"></textarea></div>' +
        '<div class="wx-field"><label>附加设定</label>' +
          '<textarea class="wx-input" rows="2" id="wx-' + key + '-add" placeholder="填写额外规则，发送时自动包裹拼接" data-wx-field="customPrompts.' + key + '.additional"></textarea></div>' +
        '<details class="wx-adv"><summary>查看完整提示词</summary><div class="wx-advbody">' +
          '<div class="wx-code">〔破限头部 · 可编辑〕\n&lt;角色设定&gt; …（只读）\n&lt;Input_Contract&gt; …（只读）\n' +
          '&lt;additional_settings&gt; 附加设定（自动包裹拼接） &lt;/additional_settings&gt;\n&lt;Strict_Output_Schema&gt; …（只读）</div>' +
          '<div class="wx-actions"><button type="button" class="wx-btn sm" data-wx-act="viewPrompt:' + key + '">查看模板全文</button></div>' +
          '<p class="wx-hintline">破限头部放在提示词最前；附加设定会自动用 &lt;additional_settings&gt; 标签包裹并拼接，无需手写标签。只读部分不可修改。</p>' +
        '</div></details>' +
        '<div class="wx-actions"><button type="button" class="wx-btn sm" data-wx-act="resetTask:' + key + '">恢复默认</button></div>' +
      '</div></details>';
}

// ---------------------------------------------------------------------------
// 保存 / 表单
// ---------------------------------------------------------------------------

function setPath(obj, path, value) {
    const parts = String(path).split('.');
    let cur = obj;
    for (let i = 0; i < parts.length - 1; i++) {
        const k = parts[i];
        if (!cur[k] || typeof cur[k] !== 'object') cur[k] = {};
        cur = cur[k];
    }
    cur[parts[parts.length - 1]] = value;
    return obj;
}

function getPath(obj, path) {
    const parts = String(path).split('.');
    let cur = obj;
    for (const k of parts) { if (cur == null) return undefined; cur = cur[k]; }
    return cur;
}

async function save(patch, msg) {
    const next = { ...s, ...(patch ?? {}) };
    s = normalizeUiSettings(next);
    try { await ctx.saveSettings(s); } catch (e) {
        toast('设置保存失败：' + String(e?.message ?? e), 'err');
        return false;
    }
    const em = $('#wx-status-em');
    if (em) em.textContent = '已保存 · ' + new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    if (msg) toast(msg, 'ok');
    return true;
}

function writeForm() {
    const fields = $$('[data-wx-field]');
    for (const el of fields) {
        const path = el.getAttribute('data-wx-field');
        const v = getPath(s, path);
        el.value = (v === undefined || v === null) ? '' : String(v);
    }
    $('#wx-master')?.classList.toggle('on', !!s.enabled);
    // v1.5.0 叙事节奏
    const slowMode = s.narrativeMode === 'slow';
    const modeBadge = $('#wx-mode-badge');
    if (modeBadge) modeBadge.textContent = slowMode ? '慢速' : '快速';
    $('#wx-mode-fast')?.classList.toggle('ok', !slowMode);
    $('#wx-mode-slow')?.classList.toggle('ok', slowMode);
    const hi = $('#wx-hide-inj');
    if (hi) hi.classList.toggle('on', s.hideInjection !== false);
    // 战报自动回灌（默认开）
    const arOn = s.combatAutoReport !== false;
    const ar = $('#wx-auto-report');
    if (ar) ar.classList.toggle('on', arOn);
    const arb = $('#wx-autoreport-badge');
    if (arb) { arb.textContent = arOn ? '自动' : '手动'; arb.classList.toggle('ok', arOn); }
    // 迁移出来的旧协议稿：有才显示「找回」按钮，避免摆一个点了没用的按钮
    const lg = $('#wx-bridge-legacy');
    if (lg) lg.style.display = String(s.bridgeTextLegacy ?? '').trim() ? '' : 'none';
    // 战斗 / 物品模块开关（默认开；关掉后相关功能不参与）
    const mc = $('#wx-mod-combat');
    if (mc) mc.classList.toggle('on', s.modules?.COMBAT_SYSTEM !== false);
    const mi = $('#wx-mod-item');
    if (mi) mi.classList.toggle('on', s.modules?.ITEM_CRAFT !== false);
    const hb = $('#wx-hide-badge');
    if (hb) {
        // 快速模式的注入走常驻提示位、不写聊天记录，这条规则无事可做
        if (!slowMode) { hb.textContent = '快速模式无需'; hb.classList.remove('ok'); }
        else { hb.textContent = s.hideInjection !== false ? '已隐藏' : '显示中'; hb.classList.add('ok'); }
    }
    const mb = $('#wx-master-badge');
    if (mb) { mb.textContent = s.enabled ? '运行中' : '已停用'; mb.style.color = s.enabled ? '' : 'var(--wx-sub)'; }
    const on = !!s.modules?.MAP_EXPLORE;
    $('#wx-activate')?.classList.toggle('on', on);
    const fs = $('#wx-feat-state');
    if (fs) { fs.textContent = on ? '已激活' : '未激活'; fs.classList.toggle('off', !on); }
    const ic = $('#wx-activate-ic'); if (ic) ic.textContent = on ? '✓' : '＋';
    const tx = $('#wx-activate-txt'); if (tx) tx.textContent = on ? '已激活 · 点击停用' : '激活此功能';
    const fb = $('#wx-feat-badge'); if (fb) fb.textContent = on ? '已激活 1 个' : '未激活';
    const em = $('#wx-status-em'); if (em) em.textContent = on ? '1 个功能已启用' : '功能已全部关闭';
    for (const key of ['daily', 'map']) {
        const b = $('#wx-badge-' + key);
        if (b) b.textContent = '历史 ' + (s.taskConfig?.[key]?.historyLayers ?? UI_DEFAULTS.taskConfig[key].historyLayers) + ' 层';
    }
    const bm = $('#wx-bridge-mode');
    if (bm) bm.textContent = getBridgeMode() === 'worldbook' ? '世界书条目' : '扩展提示位';
    const rm = s.regionMap || UI_DEFAULTS.regionMap;
    const styleId = rm.style || 'parchment';
    $$('#wx-rmap-styles [data-wx-act]').forEach(btn => {
        btn.classList.toggle('on', btn.getAttribute('data-wx-act') === 'rmapStyle:' + styleId);
    });
    const rmb = $('#wx-rmap-badge');
    if (rmb) rmb.textContent = RMAP_NAMES[styleId] || '羊皮纸';
    const rmt = $('#wx-rmap-tpl');
    if (rmt) rmt.style.display = styleId === 'online' ? '' : 'none';
    const rmh = $('#wx-rmap-hint');
    if (rmh) rmh.textContent = RMAP_HINTS[styleId] || RMAP_HINTS.parchment;
    const bs = $('#wx-bridge-state');
    if (bs) bs.textContent = getBridgeMode() === 'worldbook'
        ? '已写入角色卡世界书 · 常驻条目（排在角色描述之前）'
        : '已注入正文 AI · 扩展提示位（主提示词之后）';
}

// ---------------------------------------------------------------------------
// 各区块动态渲染
// ---------------------------------------------------------------------------

function renderPresets() {
    const box = $('#wx-preset-list');
    if (!box) return;
    const list = Array.isArray(s.apiPresets) ? s.apiPresets : [];
    if (!list.length) {
        box.innerHTML = '<div class="wx-card"><strong>还没有 API 预设</strong>' +
            '<p>点击下方「新增 API」填写接口地址、密钥与模型。小窗里可以测试连接、拉取模型，模型也能直接手填。</p></div>';
    } else {
        box.innerHTML = list.map((p, i) =>
            '<div class="wx-card' + (i === 0 ? ' on' : '') + '"><strong>' + esc(p.name || '未命名预设') + '</strong>' +
            '<p>' + esc(p.baseUrl || '未填写接口地址') + ' · 模型 ' + esc(p.model || '默认') + '</p>' +
            '<div class="wx-kv"><span class="wx-chip ' + (i === 0 ? 'ok' : '') + '">' + (i === 0 ? '默认使用' : '备用') + '</span></div>' +
            '<div class="wx-actions">' +
              '<button type="button" class="wx-btn sm" data-wx-act="editPreset:' + esc(p.id) + '">编辑</button>' +
              '<button type="button" class="wx-btn danger sm" data-wx-act="delPreset:' + esc(p.id) + '">删除</button>' +
            '</div></div>').join('');
    }
    const badge = $('#wx-preset-badge'); if (badge) badge.textContent = list.length + ' 个预设';
    const st = $('#wx-conn-state');
    if (st) { st.textContent = list.length ? '已配置' : (s.baseUrl ? '默认配置' : '未配置'); st.className = 'wx-sbadge ' + (list.length || s.baseUrl ? 'ok' : ''); }
}

function renderRoutes() {
    for (const key of ['daily', 'map', 'worldpack']) {
        const sel = $('#wx-route-' + key);
        if (!sel) continue;
        const cur = s.taskRoutes?.[key] ?? '';
        // 第一项文案如实反映「未分配时实际会沿用哪个连接」，不让玩家误以为还有别处可填
        const names = [{ id: '', name: routeDisplay(s, key) }].concat(
            (Array.isArray(s.apiPresets) ? s.apiPresets : []).map(p => ({ id: p.id, name: p.name || '未命名预设' })));
        let html = '';
        for (const n of names) {
            html += '<option value="' + esc(n.id) + '"' + (n.id === cur ? ' selected' : '') + '>' + esc(n.name) + '</option>';
        }
        sel.innerHTML = html;
    }
}

const WI_TASKS = ['daily', 'map', 'filter'];
const WI_TASK_NAME = { daily: '基础任务', map: '地图任务', filter: '筛选任务' };

/** 当前编辑任务的世界书规则（缺省按任务默认）。 */
function wiRule(task = wiTask) {
    const r = s?.worldbookByTask?.[task];
    if (!r || typeof r !== 'object') {
        return { mode: task === 'daily' ? 'none' : 'all', uids: [] };
    }
    const mode = ['none', 'all', 'pick'].indexOf(String(r.mode)) !== -1 ? String(r.mode) : 'all';
    return { mode, uids: Array.isArray(r.uids) ? r.uids.map(String) : [] };
}

/** 写入某任务的世界书规则（整对象存，避免合并丢字段）。 */
async function saveWBRule(task, mode, uids, msg) {
    const next = {};
    for (const k of WI_TASKS) next[k] = wiRule(k);
    next[task] = { mode, uids: Array.isArray(uids) ? uids.map(String) : [] };
    await save({ worldbookByTask: next }, msg);
    renderWI();
}

function syncWIToolbar() {
    for (const b of $$('#wx-wi-tasks .wx-btn')) {
        b.classList.toggle('on', b.getAttribute('data-wx-act') === 'wiTask:' + wiTask);
    }
    const mode = wiRule().mode;
    for (const b of $$('#wx-wi-modes .wx-btn')) {
        b.classList.toggle('on', b.getAttribute('data-wx-act') === 'wiMode:' + mode);
    }
    const note = $('#wx-wi-note');
    if (note) {
        note.textContent = mode === 'none'
            ? WI_TASK_NAME[wiTask] + '不加载世界书：不读取、不发送，0 token。点「自定义」可以只挑几条。'
            : (mode === 'all'
                ? WI_TASK_NAME[wiTask] + '加载全部可用条目（仍按酒馆蓝绿灯决定本轮是否触发）。'
                : WI_TASK_NAME[wiTask] + '只发送你勾选的条目；没勾的一条都不发。');
    }
}

async function renderWI() {
    const box = $('#wx-wi-list');
    if (!box) return;
    syncWIToolbar();
    let data;
    try { data = await listWorldbookEntries(); } catch (e) {
        box.innerHTML = '<p class="wx-hintline">世界书读取失败：' + esc(String(e?.message ?? e)) + '</p>';
        return;
    }
    wiRows = Array.isArray(data.entries) ? data.entries : [];
    if (!wiRows.length) {
        box.innerHTML = '<p class="wx-hintline">未找到当前角色卡绑定的世界书，或世界书为空。请先在角色设置里绑定。</p>';
        const c = $('#wx-wi-count'); if (c) c.textContent = '0 条';
        return;
    }
    const rule = wiRule();
    const picked = new Set(rule.uids);
    const isSel = (e) => !e.disable && (rule.mode === 'all' || (rule.mode === 'pick' && picked.has(e.uid)));
    const q = String($('#wx-wi-search')?.value ?? '').trim().toLowerCase();
    // 不加载时列表只作参考：整体压暗，点击任意一条会切到「自定义」并从这一条开始
    const dim = rule.mode === 'none';
    let html = '';
    for (const e of wiRows) {
        const lamp = e.disable ? 'x' : (e.constant ? 'g' : 'b');
        const st = e.disable ? '已禁用' : (e.constant ? '每轮发送' : '命中才发');
        const sel = isSel(e);
        const filtered = q && e.name.toLowerCase().indexOf(q) === -1;
        html += '<div class="wx-wi' + (sel ? ' sel' : '') + '" data-wx-wi="' + esc(e.uid) + '"' +
            (filtered ? ' hidden' : '') + ((e.disable || dim) ? ' style="opacity:.55"' : '') + '>' +
            '<span class="wx-box">' + (sel ? '✓' : '') + '</span>' +
            '<i class="wx-lamp ' + lamp + '"></i>' +
            '<span class="nm">' + esc(e.name) + '</span>' +
            '<span class="st">' + st + '</span>' +
            '<span class="wx-eye" data-wx-wipreview="' + esc(e.uid) + '" title="预览条目">◉</span></div>';
    }
    box.innerHTML = html || '<p class="wx-hintline">没有匹配的条目。</p>';
    refreshWICount();
}

function refreshWICount() {
    const rows = $$('#wx-wi-list .wx-wi');
    const rule = wiRule();
    let sel = 0;
    for (const r of rows) { if (r.classList.contains('sel')) sel++; }
    const total = rows.length;
    const label = rule.mode === 'none' ? '不加载' : (rule.mode === 'all' ? ('全部 · ' + total + ' 条') : ('自定义 · ' + rule.uids.length + ' 条'));
    const c = $('#wx-wi-count'); if (c) c.textContent = label;
    const b = $('#wx-input-badge'); if (b) b.textContent = WI_TASK_NAME[wiTask] + ' · ' + label;
}

/** 当前列表里勾选的 uid（仅「自定义」模式使用）。 */
function wiSelectedUids() {
    return $$('#wx-wi-list .wx-wi')
        .filter(r => r.classList.contains('sel'))
        .map(r => r.getAttribute('data-wx-wi'))
        .filter(Boolean);
}

async function renderTranscript() {
    const box = $('#wx-taskcards');
    if (!box) return;
    let d;
    try { d = await getTranscript(); } catch (_) { d = { tasks: {} }; }
    let html = '';
    // 任务清单以 transcript.TASK_KEYS 为唯一来源：
    // 以前这里手写四个 key，新增任务忘了同步就会漏显示（worldpack 就这样漏过）。
    for (const k of TASK_KEYS) {
        const t = d.tasks?.[k] ?? {};
        const state = t.ok ? '已完成' : (t.send ? '待返回' : '未触发');
        const chip = t.ok ? 'ok' : '';
        const sendInfo = t.send
            ? '系统提示 + 世界书 + 当前输入　约 ' + estimateTokens(t.send) + ' tokens'
            : '本轮尚未发送';
        const recvInfo = t.recv
            ? (t.ok ? '结果已解析，格式校验通过' : '调用失败，详见接收全文')
            : '等待插件 AI 返回';
        html += '<div class="wx-taskcard"><div class="wx-taskcard-h">' +
            '<strong>' + esc(TASKS[k]) + '</strong>' +
            '<span class="wx-chip ' + chip + '">' + state + '</span></div>' +
            '<p class="wx-tr"><em>发送 →</em>' + esc(sendInfo) + '<span>' + (t.sendAt ? new Date(t.sendAt).toLocaleTimeString('zh-CN') : '') + '</span></p>' +
            '<p class="wx-tr"><em>接收 ←</em>' + esc(recvInfo) + '</p>' +
            '<div class="wx-actions">' +
              '<button type="button" class="wx-btn sm" data-wx-act="viewTx:' + k + ':send">查看发送全文</button>' +
              '<button type="button" class="wx-btn sm" data-wx-act="viewTx:' + k + ':recv">查看接收全文</button>' +
            '</div></div>';
    }
    box.innerHTML = html;
}

async function renderLogs() {
    const box = $('#wx-logs');
    if (!box) return;
    let logs;
    try { logs = await getLogs(); } catch (_) { logs = []; }
    const shown = logFilter === 'all' ? logs : logs.filter(l => l.lv === logFilter);
    box.innerHTML = shown.length
        ? shown.map(l => '<div class="wx-logline"><span class="wx-lv ' + esc(l.lv) + '">' +
            (l.lv === 'e' ? '错误' : (l.lv === 'w' ? '警告' : '信息')) + '</span>' +
            '<span><b>' + esc(l.task) + '</b> ' + esc(l.msg) + '</span>' +
            '<span style="font-size:9px;color:var(--wx-muted);white-space:nowrap">' +
            esc(new Date(l.ts).toLocaleTimeString('zh-CN')) + '</span></div>').join('')
        : '<p class="wx-hintline">暂无日志。插件开始工作后会在这里持续记录。</p>';
    const meter = $('#wx-log-meter'); if (meter) meter.style.width = Math.min(100, logs.length / 200 * 100) + '%';
    const usage = $('#wx-log-usage'); if (usage) usage.textContent = logs.length + ' / 200 条';
    const cnt = $('#wx-log-count'); if (cnt) cnt.textContent = logs.length + ' 条记录';
}

async function renderWorldPack() {
    const badge = $('#wx-wp-badge');
    const body = $('#wx-wp-body');
    if (!badge || !body) return;
    let d = null;
    let p = null;
    try { d = ctx?.worldpack?.diag?.(); } catch (_) { d = null; }
    try { p = ctx?.worldpack?.get?.(); } catch (_) { p = null; }
    if (!d) {
        badge.textContent = '未挂载';
        body.textContent = '世界规则包模块没有装起来（core/world_pack.js 未初始化）。';
        return;
    }
    const builtin = !d.loaded;
    badge.textContent = builtin ? '内置刻度' : '已解析';
    badge.classList.toggle('ok', !builtin);
    const lines = [];
    lines.push('来源      : ' + (builtin
        ? '内置（命定之诗 v4.3 · 西幻五维）'
        : (d.source === 'manual' ? '手动导入' : '本卡解析')));
    if (!builtin && d.at) lines.push('解析时间  : ' + new Date(d.at).toLocaleString('zh-CN'));
    if (p) {
        // qualities 是 [{name, mods, effects, grade}]，slots 是 {weapon:[词...]}；
        // 但玩家也可能用 WOA.worldpack.set() 灌字符串数组，这里两种都认。
        const label = (x) => (typeof x === 'string' ? x : ((x && (x.name || x.label || x.key)) || ''));
        lines.push('属性      : ' + ((p.attrs || []).map(label).filter(Boolean).join(' / ') || '—'));
        const roles = p.attrRoles || {};
        const map = Object.keys(roles).filter(k => roles[k]).map(k => k + '=' + roles[k]);
        lines.push('语义映射  : ' + (map.join(' · ') || '无（引擎按层级补基准）'));
        lines.push('品质      : ' + ((p.qualities || []).map(label).filter(Boolean).join(' → ') || '—'));
        lines.push('层级系数  : ' + ((p.tierCoef || []).join(' / ') || '—'));
        const slots = p.slots || {};
        lines.push('槽位词表  : ' + (Object.keys(slots)
            .map(k => k + ':' + (Array.isArray(slots[k]) ? slots[k].map(label).filter(Boolean).join('') : label(slots[k])))
            .join(' · ') || '—'));
    }
    // 内置刻度时把「为什么没自动解析」写出来 —— 否则只能靠猜闸门卡在哪一条
    if (builtin) {
        let why = null;
        try { why = ctx?.worldpack?.lastReason?.(); } catch (_) { why = null; }
        if (why && why.reason) {
            const T = {
                busy: '正在解析中',
                off: '自动解析已关闭',
                'not-initialized': '尚未完成插件引导（初始化标记为假）',
                'has-pack': '本卡已解析过',
                tried: '本次会话已试过 2 次',
                'no-api': '没有可用的 API 预设',
                'no-module': '战斗与物品生产都关着，不抽',
                'no-char': '还没进入角色会话',
                failed: '解析失败',
                exception: '解析异常',
            };
            lines.push('未自动解析: ' + (T[why.reason] || why.reason));
            if (why.errors && why.errors.length) lines.push('原因      : ' + why.errors.join('；'));
        }
    }
    if (d.errors && d.errors.length) lines.push('失败原因  : ' + d.errors.join('；'));
    if (d.warnings && d.warnings.length) lines.push('提醒      : ' + d.warnings.join('；'));
    body.textContent = lines.join('\n');
}

/** 物品生成协议的状态（设置页显示用）：玩家不用去翻世界书。 */
function renderLexicon() {
    const el = $('#wx-lex-state');
    const badge = $('#wx-lex-badge');
    if (!el) return;
    let d = null;
    try { d = ctx.lexicon?.diag?.(); } catch (_) { d = null; }
    const bridge = d && d.bridge ? d.bridge : null;
    const lines = [];
    if (!d || !d.ready) {
        lines.push('状态      : 尚未编译（正文 AI 目前不受约束，物品按卡内字段读）');
        if (badge) { badge.textContent = '未生成'; badge.classList.remove('ok'); }
    } else {
        lines.push('状态      : 已生成（' + d.effects + ' 条特效词 · 协议 ' + d.protocolLen + ' 字）');
        const eff = bridge ? bridge.effective : 'off';
        lines.push('生效方式  : ' + (eff === 'worldbook'
            ? ('世界书条目「' + (bridge.worldbook || '角色卡世界书') + '」')
            : eff === 'prompt' ? '扩展提示位（世界书写不进去时的回落）' : '未注入（模块关闭，或还没编译）'));
        if (bridge && bridge.lastError) lines.push('提醒      : ' + bridge.lastError);
        if (badge) {
            badge.textContent = eff === 'worldbook' ? '已注入' : eff === 'prompt' ? '提示位' : '未注入';
            badge.classList.toggle('ok', eff !== 'off');
        }
    }
    if (s.modules?.ITEM_CRAFT === false) lines.push('物品模块  : 已关闭 —— 协议不会维持，关闭时会自动移除');
    el.textContent = lines.join('\n');
}

/** 战斗协议独立条目的状态（设置页显示用，不需要玩家去翻世界书）。 */
function renderCombatBridge() {
    const el = $('#wx-cb-state');
    const badge = $('#wx-cb-badge');
    if (!el) return;
    const on = s.modules?.COMBAT_SYSTEM !== false;
    const info = getCombatBridgeInfo();
    const where = on
        ? (info.effective === 'worldbook'
            ? ('已写入角色卡世界书' + (info.worldbook ? '「' + info.worldbook + '」' : ''))
            : (info.effective === 'prompt' ? '扩展提示位（世界书写入不可用时的回落）' : '尚未注入'))
        : '未注入（战斗系统模块已关闭）';
    el.textContent = [
        '条目名    : ' + COMBAT_BRIDGE_NAME,
        '生效方式  : ' + where,
        '跟随开关  : ' + (on ? '战斗系统已开启' : '战斗系统已关闭 → 协议已移除'),
    ].join('\n') + (info.lastError ? '\n注意      : ' + info.lastError : '');
    if (badge) {
        badge.textContent = on ? (info.effective === 'worldbook' ? '已写入世界书' : '提示位') : '随模块关闭';
        badge.classList.toggle('ok', on);
    }
}

async function renderDiag() {
    try { renderCombatBridge(); } catch (_) { /* noop */ }
    try { renderLexicon(); } catch (_) { /* noop */ }
    const el = $('#wx-diag');
    if (!el) return;
    try {
        const h = getHost() ?? {};
        const store = getBackendInfo();
        const snap = await loadTakeover(ctx.getCtx());
        const f = getWorldbookFilterMode();
        const pg = getPipelineDiag();
        const bi = getBridgeInfo();
        const run = pg.lastRun;
        const ch = pg.channels || {};
        const SRC = {
            after_commands: 'GENERATION_AFTER_COMMANDS 主通道',
            interceptor: 'generate_interceptor',
            prompt_ready: 'prompt_ready',
        };
        const DELIVER = { textarea: '写回发送框（本轮请求源头）', array: '写请求数组', prompt: '扩展提示位（降级）' };
        const runText = run
            ? (run.ok ? '成功' : '跳过/失败：' + (run.reason || '未知')) +
              '（' + (SRC[run.source] || run.source || '未知通道') + ' · ' +
              new Date(run.at).toLocaleTimeString('zh-CN') + '）'
            : '本轮尚无记录';
        const isFast = (pg.mode || s.narrativeMode || 'fast') !== 'slow';
        const mt = pg.maintenance || {};
        const st = pg.stage || {};
        // 宿主里真的存在这个提示位吗？——「聊天里看不见」时用它分辨「没写」还是「写了不显示」
        const POS = { '-1': 'NONE', 0: 'IN_PROMPT', 1: 'IN_CHAT', 2: 'BEFORE_PROMPT' };
        const slotText = st.hostSlot
            ? '已写入（' + (POS[st.hostSlot.position] ?? st.hostSlot.position) +
              ' · depth ' + st.hostSlot.depth + ' · ' + st.hostSlot.length + ' 字）'
            : (st.length ? '宿主内未找到（本轮尚未发送过）' : '—');
        const hide = getHideRuleState();
        const hideText = isFast
            ? '快速模式无需（注入不写聊天记录）'
            : (!hide.supported
                ? '不可用（宿主未启用正则扩展）'
                : (hide.installed && hide.active ? '已安装（仅影响显示）' : '未安装'));
        const mText = mt.running
            ? '进行中（已 ' + Math.max(0, Math.round((Date.now() - (mt.startedAt || Date.now())) / 1000)) + 's）'
            : (mt.lastOk === null || mt.lastOk === undefined
                ? '本轮尚无记录'
                : (mt.lastOk ? '成功' : '失败：' + (mt.lastError || '未知')) +
                  '（' + (mt.lastDurationMs || 0) + 'ms · ' +
                  (mt.lastAt ? new Date(mt.lastAt).toLocaleTimeString('zh-CN') : '—') + '）');
        el.textContent = [
            '宿主        : ' + (h.isTT ? 'TauriTavern' : '官方 SillyTavern') + (h.isAndroid ? '（Android）' : ''),
            '版本        : ' + String(h.version ?? 'unknown'),
            '叙事节奏    : ' + (isFast ? '快速（正文先写，插件 AI 事后维护）' : '慢速（前置简报再写正文）'),
            '主通道      : ' + (ch.after_commands > 0
                ? 'GENERATION_AFTER_COMMANDS 已收到 ' + ch.after_commands + ' 次发送事件' +
                  (isFast ? '（快速模式只在这里等维护）' : '')
                : '未触发（宿主没走标准发送流程，基础任务不会启动）'),
            '地图维护    : ' + mText + (mt.queued ? ' · 累计 ' + mt.queued + ' 次' : ''),
            '状态块      : ' + (st.length
                ? st.length + ' 字 · ' + (st.updatedAt ? new Date(st.updatedAt).toLocaleTimeString('zh-CN') + ' 更新' : '') +
                  ' · 已写 ' + (st.writes || 0) + ' 次'
                : '未挂载（不在封闭场所）'),
            '宿主内状态块: ' + slotText,
            '隐藏规则    : ' + hideText,
            '拦截器      : ' + (pg.interceptor ? '已注册（仅官方 ST 会调用）' : '未注册'),
            '兜底通道    : ' + '拦截器 ' + (ch.interceptor || 0) + ' 次 · prompt_ready ' +
                (ch.prompt_ready || 0) + ' 次 · after_combine ' + (ch.after_combine || 0) + ' 次',
            '最近一次    : ' + (isFast ? '（前置任务已停用，见上方「地图维护」）' : runText),
            '注入落点    : ' + (isFast ? '常驻提示位（每轮自动带上）'
                : (pg.lastDeliver ? (DELIVER[pg.lastDeliver] || pg.lastDeliver) : '—')),
            '注入长度    : ' + (isFast ? (st.length || 0) + ' 字（状态块）'
                : pg.lastInjectionLength + ' 字（0 表示本轮没有产出）'),
            '世界书放行  : ' + (f.degraded ? '降级（宿主未提供激活集）' : '与宿主激活集一致'),
            '世界书加载  : ' + ['daily', 'map', 'filter'].map(function (k) {
                var r = getWorldbookRule(k);
                var nm = { daily: '基础', map: '地图', filter: '筛选' }[k];
                return nm + '=' + (r.mode === 'none' ? '不加载' : (r.mode === 'all' ? '全部' : ('自定义 ' + r.uids.length + ' 条')));
            }).join(' · '),
            '桥接偏好    : ' + (s.bridgeMode === 'worldbook' ? '角色卡世界书条目' : '扩展提示位'),
            '桥接生效    : ' + (bi.effective === 'worldbook'
                ? '世界书条目' + (bi.worldbook ? '《' + bi.worldbook + '》' : '（尚未定位到世界书）')
                : '扩展提示位（主提示词之后）'),
            '功能插槽    : ' + (s.modules?.MAP_EXPLORE ? '地图与空间探索（已启用）' : '全部关闭（基础任务 0 API）'),
            'API 预设    : ' + (s.apiPresets?.length ?? 0) + ' 个 · 基础任务「' + routeDisplay(s, 'daily') + '」',
            // MVU 接管来源：换酒馆版本后最常出问题的就是这条链路，写清楚省得反复排查
            'MVU 接管    : ' + (function () {
                var d = null;
                try { d = (ctx && typeof ctx.mvuDiag === 'function') ? ctx.mvuDiag() : null; } catch (_) { d = null; }
                if (!d) return '未探测';
                if (!d.hit) {
                    return '未接上（候选 ' + ((d.seen || []).join('/') || '无') +
                        ' · iframe ' + (d.frames || 0) + ' 个含 Mvu ' + (d.frameHits || 0) +
                        ' · 酒馆助手 ' + (d.th || '未探测') + '）';
                }
                return (d.adapted ? '走变量 API 适配' : '原生 Mvu') + '（' + d.hit + '）' +
                    (d.watching ? ' · 仍在等更精确的来源' : '');
            })(),
            '存储后端    : ' + String(store.backend),
            '接管状态    : ' + takeoverSummary(snap),
        ].join('\n');
    } catch (e) {
        el.textContent = '诊断信息获取失败：' + String(e?.message ?? e);
    }
}

/** 打开面板 / 切 tab 时刷新所有动态区块；不覆盖正在编辑的输入框。 */
export async function refreshSettings(c) {
    ctx = c ?? ctx;
    if (!ctx || !host || !rendered) return;
    try { s = normalizeUiSettings(await ctx.getSettings()); } catch (_) { s = normalizeUiSettings(null); }
    renderPresets();
    renderRoutes();
    try { await renderWI(); } catch (_) { /* noop */ }
    try { await renderTranscript(); } catch (_) { /* noop */ }
    try { await renderLogs(); } catch (_) { /* noop */ }
    try { await renderWorldPack(); } catch (_) { /* noop */ }
    try { await renderDiag(); } catch (_) { /* noop */ }
}

export function focusGroup(id) {
    const g = host?.querySelector('#' + id);
    if (!g) return;
    g.open = true;
    try { g.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (_) { /* noop */ }
    // 从引导页跳世界书选择时，把该子抽屉也展开
    const sub = g.querySelector('.wx-sub');
    if (sub) sub.open = true;
}

// ---------------------------------------------------------------------------
// API 预设弹窗
// ---------------------------------------------------------------------------

function presetById(id) {
    const list = Array.isArray(s.apiPresets) ? s.apiPresets : [];
    for (const p of list) { if (p.id === id) return p; }
    return null;
}

function apiModal(preset) {
    const p = preset ?? { id: '', name: '', baseUrl: '', apiKey: '', model: '', timeoutMs: DEFAULT_TIMEOUT_MS, channel: 'auto', proxyTemplate: '' };
    const body =
      '<div class="wx-field"><label>预设名称</label><input class="wx-input" id="wx-api-name" placeholder="给这份配置起个名字" value="' + esc(p.name) + '"></div>' +
      '<div class="wx-field"><label>接口地址</label><input class="wx-input" id="wx-api-url" placeholder="https://example.com/v1" value="' + esc(p.baseUrl) + '"></div>' +
      '<div class="wx-field"><label>API 密钥</label><input class="wx-input" id="wx-api-key" placeholder="输入 API Key" value="' + esc(p.apiKey) + '"></div>' +
      '<div class="wx-field"><label>模型</label><input class="wx-input" id="wx-api-model" placeholder="留空则用默认模型" value="' + esc(p.model) + '">' +
        '<button type="button" class="wx-btn sm" id="wx-api-fetch">拉取模型</button></div>' +
      '<div class="wx-modellist" id="wx-api-models" hidden></div>' +
      '<details class="wx-adv" id="wx-api-adv"><summary>接口高级选项</summary><div class="wx-advbody">' +
        '<div class="wx-field"><label>超时(ms，默认 300000 = 5 分钟)</label><input class="wx-input" id="wx-api-timeout" value="' + esc(p.timeoutMs || DEFAULT_TIMEOUT_MS) + '"></div>' +
        '<div class="wx-field"><label>请求通道</label><select class="wx-select" id="wx-api-channel">' +
          '<option value="auto"' + (p.channel === 'auto' ? ' selected' : '') + '>auto（自动切换）</option>' +
          '<option value="direct"' + (p.channel === 'direct' ? ' selected' : '') + '>浏览器直连</option>' +
          '<option value="proxy"' + (p.channel === 'proxy' ? ' selected' : '') + '>宿主代理</option></select></div>' +
        '<div class="wx-field"><label>代理模板</label><input class="wx-input" id="wx-api-proxy" placeholder="留空自动" value="' + esc(p.proxyTemplate) + '"></div>' +
        '<p class="wx-hintline">请求多久没响应就放弃；通道留 auto 即可，失败会自动切换。</p>' +
      '</div></details>' +
      '<button type="button" class="wx-btn wide" id="wx-api-test" style="margin-top:11px">测试连接</button>';
    const modal = ctx.openModal({
        title: preset ? '编辑 API' : '新增 API',
        bodyHtml: body,
        buttons: [
            { label: '取消', cls: '' },
            { label: '保存', cls: 'primary', keepOpen: true, onClick: async (ov, close) => {
                const d = {
                    id: p.id || newPresetId(),
                    name: String(ov.querySelector('#wx-api-name')?.value ?? '').trim() || '未命名预设',
                    baseUrl: String(ov.querySelector('#wx-api-url')?.value ?? '').trim(),
                    apiKey: String(ov.querySelector('#wx-api-key')?.value ?? '').trim(),
                    model: String(ov.querySelector('#wx-api-model')?.value ?? '').trim(),
                    timeoutMs: Number(ov.querySelector('#wx-api-timeout')?.value) || DEFAULT_TIMEOUT_MS,
                    channel: String(ov.querySelector('#wx-api-channel')?.value ?? 'auto'),
                    proxyTemplate: String(ov.querySelector('#wx-api-proxy')?.value ?? '').trim(),
                };
                const list = Array.isArray(s.apiPresets) ? s.apiPresets.slice() : [];
                let idx = -1;
                for (let i = 0; i < list.length; i++) { if (list[i].id === d.id) { idx = i; break; } }
                if (idx >= 0) list[idx] = d; else list.push(d);
                await save({ apiPresets: list }, '已保存「' + d.name + '」');
                renderPresets(); renderRoutes();
                close();
            } },
        ],
        onOpen: (ov) => {
            ov.querySelector('#wx-api-fetch')?.addEventListener('click', async () => {
                const d = {
                    ...DEFAULT_SETTINGS,
                    baseUrl: ov.querySelector('#wx-api-url')?.value ?? '',
                    apiKey: ov.querySelector('#wx-api-key')?.value ?? '',
                    channel: ov.querySelector('#wx-api-channel')?.value ?? 'auto',
                    proxyTemplate: ov.querySelector('#wx-api-proxy')?.value ?? '',
                    timeoutMs: Number(ov.querySelector('#wx-api-timeout')?.value) || DEFAULT_TIMEOUT_MS,
                };
                toast('正在获取可用模型…');
                try {
                    const r = await fetchModels(d);
                    const box = ov.querySelector('#wx-api-models');
                    if (!box) return;
                    box.hidden = false;
                    box.innerHTML = r.models.length
                        ? r.models.map(m => '<button type="button" class="wx-btn sm" data-wx-model="' + esc(m) + '">' + esc(m) + '</button>').join('')
                        : '<p class="wx-hintline">接口未返回模型列表，请在上方手动填写。</p>';
                    box.addEventListener('click', e2 => {
                        const b = e2.target?.closest?.('[data-wx-model]');
                        if (!b) return;
                        const inp = ov.querySelector('#wx-api-model');
                        if (inp) inp.value = b.getAttribute('data-wx-model');
                        toast('已选用 ' + b.getAttribute('data-wx-model'));
                    });
                    toast('已获取 ' + r.models.length + ' 个模型', 'ok');
                } catch (e) {
                    toast('获取模型失败，请手动填写模型名', 'warn');
                }
            });
            ov.querySelector('#wx-api-test')?.addEventListener('click', async () => {
                const d = {
                    ...DEFAULT_SETTINGS,
                    baseUrl: ov.querySelector('#wx-api-url')?.value ?? '',
                    apiKey: ov.querySelector('#wx-api-key')?.value ?? '',
                    model: ov.querySelector('#wx-api-model')?.value ?? '',
                    channel: ov.querySelector('#wx-api-channel')?.value ?? 'auto',
                    proxyTemplate: ov.querySelector('#wx-api-proxy')?.value ?? '',
                    timeoutMs: Number(ov.querySelector('#wx-api-timeout')?.value) || DEFAULT_TIMEOUT_MS,
                };
                toast('正在测试连接…');
                try {
                    const r = await testConnection(d);
                    // 用户明确要求：只提示成功 / 失败，不做详细诊断
                    toast(r.ok ? '连接成功' : '连接失败', r.ok ? 'ok' : 'err');
                } catch (_) { toast('连接失败', 'err'); }
            });
        },
    });
    return modal;
}

// ---------------------------------------------------------------------------
// 桥接协议编辑 / 世界书接管 / 备份 / 维护
// ---------------------------------------------------------------------------

function bridgeModal() {
    // 只有玩家明确保存过的编辑稿才算「我的版本」；遗留的 bridgeText 已在启动时迁移走
    const mine = (s.bridgeTextCustom === true) ? String(s.bridgeText ?? '').trim() : '';
    const text = mine || getBridgeText(s);
    ctx.openModal({
        title: '桥接协议条目',
        bodyHtml: '<p style="margin-bottom:10px">' + esc(BRIDGE_NAME) + '</p>' +
            '<textarea class="wx-input" id="wx-bridge-text" rows="9" style="width:100%">' + esc(text) + '</textarea>' +
            '<p class="wx-hintline">保存后请点击「重新注入」，改动才会覆盖已注入的条目。内容会原样注入正文主 AI，请谨慎修改。</p>',
        buttons: [
            { label: '取消', cls: '' },
            { label: '保存', cls: 'primary', onClick: async (ov) => {
                const v = String(ov.querySelector('#wx-bridge-text')?.value ?? '');
                // 明确标记为「玩家编辑稿」：只有打了这个标记，正文才会用编辑稿而不是内置稿。
                // 否则插件升级后会被判成「旧的内置稿」而迁移走（手机端卡在旧版就是这么来的）。
                await save({ bridgeText: v, bridgeTextCustom: true }, '内容已保存 · 请点击「重新注入」使其生效');
            } },
        ],
    });
}

const MODULE_LABEL = {
    MAP_EXPLORE: '地图与空间探索',
    COMBAT_SYSTEM: '战斗结算',
    ITEM_CRAFT: '物品与生产',
    TASK_ECONOMY: '任务与经济',
    UI_STATUS: '状态栏格式',
};

async function onScanTakeover() {
    toast('正在扫描世界书并调用世界助手分析筛选任务…');
    let scan;
    try { scan = await scanRuleEntries(s, ctx.getCtx()); } catch (e) {
        toast('扫描失败：' + String(e?.message ?? e), 'err'); return;
    }
    if (scan.error) { toast(scan.error, 'err'); return; }

    const detected = {};
    for (const d of scan.detected ?? []) detected[d.uid] = d;

    // 只列 AI 判定为「规则 / 结算」类的条目 —— 它们才是会跟插件抢活的那批。
    // 普通条目（设定、地理、人物）不列、不动、不勾。
    const rules = (scan.entries ?? []).filter(e => detected[e.uid]);
    const otherCount = (scan.entries ?? []).length - rules.length;

    const byModule = {};
    rules.forEach(e => {
        const m = detected[e.uid].mapped_module || 'OTHER';
        if (!byModule[m]) byModule[m] = [];
        byModule[m].push(e);
    });

    const rowOf = (e) => {
        const d = detected[e.uid];
        const label = MODULE_LABEL[d.mapped_module] || d.mapped_module || '其他';
        return '<label class="wx-wi sel" style="display:flex">'
            + '<span class="wx-box">✓</span>'
            + '<span class="nm"><input type="checkbox" data-wx-uid="' + esc(e.uid) + '" checked style="opacity:0;width:0;height:0">'
            + esc(e.name) + '</span>'
            + '<span class="st">' + esc(label) + (d.reason ? ' · ' + esc(d.reason) : '') + '</span>'
            + '</label>';
    };

    const groupsHtml = Object.keys(byModule).map(m => {
        return '<div style="margin:8px 0 2px;font-weight:600;font-size:12px">'
            + esc(MODULE_LABEL[m] || m) + '（' + byModule[m].length + ' 条）</div>'
            + byModule[m].map(rowOf).join('');
    }).join('');

    const head = '<p class="wx-hintline">下列条目由世界助手判定为「规则 / 结算」类，与已激活的功能冲突。'
        + '<b>应用接管会把这些条目的开关关掉</b>（只改 disable，不改内容），再用桥接协议替换；随时可「一键还原」按快照恢复。</p>';

    ctx.openModal({
        title: '冲突条目 · ' + esc(scan.worldName ?? '') + '（' + rules.length + ' 条规则 / 共 ' + (scan.entries?.length ?? 0) + ' 条）',
        bodyHtml: head
            + '<div class="wx-checkbox-list" style="max-height:260px;overflow-y:auto;border:1px solid var(--wx-line);border-radius:7px;padding:8px">'
            + (groupsHtml || '<p class="wx-hintline">没有识别到规则类条目。可能是这本世界书本来就没有战斗/生产规则，或对应功能模块没开。</p>')
            + '</div>'
            + (otherCount > 0 ? '<p class="wx-hintline">另有 ' + otherCount + ' 条普通条目未列出，也不会被改动。</p>' : ''),
        buttons: [
            { label: '取消', cls: '' },
            { label: '应用接管', cls: 'primary', onClick: async (ov) => {
                const uids = Array.prototype.slice.call(ov.querySelectorAll('input[data-wx-uid]:checked'))
                    .map(i => i.getAttribute('data-wx-uid'));
                if (!uids.length) { toast('没有勾选任何条目，未做改动', 'err'); return; }
                try {
                    const r = await applyTakeover({ ...ctx.getCtx(), state: await ctx.getState() }, scan, uids);
                    // 关掉原规则后，必须立刻把插件桥接协议（含物品生成协议）补上；
                    // 否则会出现「原条目关了、新协议还没写」的空窗。
                    try { await ctx.syncBridge?.(); } catch (e) { console.warn('[WOA] 接管后同步桥接失败', e); }
                    let msg = '已关闭 ' + r.closed + ' 条冲突条目';
                    if (r.alreadyOff > 0) msg += '（' + r.alreadyOff + ' 条原本就是关的）';
                    if (r.skipped && r.skipped.length) msg += '；' + r.skipped.length + ' 条未找到';
                    if (r.verified === false) msg += ' · 读回核对不一致，请刷新世界书面板确认';
                    toast(msg, r.verified === false ? 'err' : 'ok');
                    await renderDiag();
                } catch (e) { toast('接管失败：' + String(e?.message ?? e), 'err'); }
            } },
        ],
    });
}

function coldModal() {
    ctx.openModal({
        title: '封闭场景冷启动建图',
        bodyHtml: '<p class="wx-hintline">开场白直接处于封闭场所内部时使用。场所名请填标准名称，避免同地异名重复建图。</p>' +
            '<div class="wx-field"><label>场所名称</label><input class="wx-input" id="wx-cold-name" value="未知封闭场所"></div>',
        buttons: [
            { label: '取消', cls: '' },
            { label: '开始建图', cls: 'primary', onClick: async (ov) => {
                const name = ov.querySelector('#wx-cold-name')?.value ?? '';
                const r = await coldStartGenerate(name);
                toast(r.ok ? (r.restored ? '已命中本地存档' : '冷启动建图完成') : ('失败：' + r.message), r.ok ? 'ok' : 'err');
            } },
        ],
    });
}

function importModal() {
    ctx.openModal({
        title: '导入备份（粘贴文本）',
        bodyHtml: '<textarea class="wx-input" id="wx-import-text" rows="8" style="width:100%" placeholder="粘贴备份 JSON"></textarea>',
        buttons: [
            { label: '取消', cls: '' },
            { label: '导入', cls: 'primary', onClick: async (ov) => {
                try {
                    const data = JSON.parse(ov.querySelector('#wx-import-text')?.value ?? '');
                    await importAll(data);
                    toast('备份导入成功，请刷新页面使设置生效', 'ok');
                } catch (e) { toast('导入失败：' + String(e?.message ?? e), 'err'); }
            } },
        ],
    });
}

async function exportModal() {
    const data = await exportAll();
    const text = JSON.stringify(data, null, 2);
    ctx.showText('导出配置（复制文本保存）', text, {
        note: 'TT 页面无文件选取面板，请以复制文本方式保存；粘贴回「导入配置」即可恢复。',
    });
}

// ---------------------------------------------------------------------------
// 事件
// ---------------------------------------------------------------------------

function onFieldChange(el) {
    const path = el.getAttribute('data-wx-field');
    if (!path) return;
    let v = el.value;
    if (path.indexOf('historyLayers') !== -1) v = Math.max(0, Math.min(12, Math.round(Number(v) || 0)));
    const patch = {};
    setPath(patch, path, v);
    save(patch);
    const key = path.indexOf('.daily.') !== -1 ? 'daily' : 'map';
    const b = $('#wx-badge-' + key);
    if (b && path.indexOf('historyLayers') !== -1) b.textContent = '历史 ' + v + ' 层';
}

function onRouteChange(el) {
    const key = el.getAttribute('data-wx-route');
    if (!key) return;
    const routes = { ...(s.taskRoutes ?? {}), [key]: el.value };
    save({ taskRoutes: routes }, '已保存「' + TASK_LABEL[key] + '」的调用分配');
}

async function onClick(e) {
    const t = e.target;
    const actEl = t?.closest?.('[data-wx-act]');
    const wiEl = t?.closest?.('[data-wx-wi]');
    const previewEl = t?.closest?.('[data-wx-wipreview]');
    const logEl = t?.closest?.('[data-wx-logfilter]');

    if (previewEl) {
        e.stopPropagation();
        const uid = previewEl.getAttribute('data-wx-wipreview');
        let row = null;
        for (const r of wiRows) { if (r.uid === uid) { row = r; break; } }
        ctx.showText('世界书条目 · ' + (row?.name ?? uid), row?.content ?? '（空条目）', { note: '只读预览，修改请前往酒馆世界书页面。' });
        return;
    }
    if (wiEl) {
        const uid = wiEl.getAttribute('data-wx-wi');
        const row = wiRows.filter(x => String(x.uid) === String(uid))[0] ?? null;
        if (row?.disable) { toast('该条目在酒馆世界书中已禁用，无法勾选', 'warn'); return; }
        const rule = wiRule();
        if (rule.mode !== 'pick') {
            // 从「全部 / 不加载」切到自定义：以当前可见选择为起点，再切换这一条
            const base = rule.mode === 'all' ? wiRows.filter(x => !x.disable).map(x => String(x.uid)) : [];
            const at = base.indexOf(String(uid));
            if (at === -1) base.push(String(uid)); else base.splice(at, 1);
            await saveWBRule(wiTask, 'pick', base, '已改为自定义：' + base.length + ' 条');
            return;
        }
        const on = !wiEl.classList.contains('sel');
        wiEl.classList.toggle('sel', on);
        const box = wiEl.querySelector('.wx-box');
        if (box) box.textContent = on ? '✓' : '';
        await saveWBRule(wiTask, 'pick', wiSelectedUids());
        return;
    }
    if (logEl) {
        logFilter = logEl.getAttribute('data-wx-logfilter');
        for (const c of $$('#wx-logfilters .wx-chip')) c.classList.toggle('ok', c === logEl);
        await renderLogs();
        return;
    }
    if (!actEl) {
        if (t?.closest?.('#wx-master')) {
            const on = !$('#wx-master').classList.contains('on');
            $('#wx-master').classList.toggle('on', on);
            const mb = $('#wx-master-badge');
            if (mb) { mb.textContent = on ? '运行中' : '已停用'; mb.style.color = on ? '' : 'var(--wx-sub)'; }
            await save({ enabled: on }, on ? '已启用 · 改动即时保存' : '已停用 · 改动即时保存');
        } else if (t?.closest?.('#wx-hide-inj')) {
            const on = !$('#wx-hide-inj').classList.contains('on');
            $('#wx-hide-inj').classList.toggle('on', on);
            const hb = $('#wx-hide-badge');
            if (hb) {
                if (s.narrativeMode !== 'slow') { hb.textContent = '快速模式无需'; hb.classList.remove('ok'); }
                else { hb.textContent = on ? '已隐藏' : '显示中'; hb.classList.add('ok'); }
            }
            await save({ hideInjection: on },
                on ? '已开启隐藏（慢速模式下生效；发送内容不变）' : '已关闭隐藏（慢速模式下会显示注入块；发送内容不变）');
        } else if (t?.closest?.('#wx-auto-report')) {
            const on = !$('#wx-auto-report').classList.contains('on');
            $('#wx-auto-report').classList.toggle('on', on);
            const arb = $('#wx-autoreport-badge');
            if (arb) { arb.textContent = on ? '自动' : '手动'; arb.classList.toggle('ok', on); }
            await save({ combatAutoReport: on },
                on ? '已开启：收战后自动发一条消息接续写' : '已关闭：战报等你下次发言时一起带上');
        } else if (t?.closest?.('#wx-mod-combat') || t?.closest?.('#wx-mod-item')) {
            const isCombat = !!t.closest('#wx-mod-combat');
            const key = isCombat ? 'COMBAT_SYSTEM' : 'ITEM_CRAFT';
            const el = $(isCombat ? '#wx-mod-combat' : '#wx-mod-item');
            const on = !el.classList.contains('on');
            el.classList.toggle('on', on);
            await save({ modules: { ...(s.modules ?? {}), [key]: on } },
                on ? ('已开启「' + (isCombat ? '战斗系统' : '物品与生产') + '」') : ('已关闭「' + (isCombat ? '战斗系统' : '物品与生产') + '」'));
            // 立刻维护桥接条目：关掉战斗，世界书里那条协议应当当场消失（可插拔），
            // 而不是等下一轮生成才生效。
            try { await ctx.syncBridge?.(); } catch (_) { /* noop */ }
            try { await renderDiag(); } catch (_) { /* noop */ }
            // 首次开启且这张卡还没解析过世界规则 → 先问，玩家同意才调一次插件 AI
            if (on && ctx?.worldpack?.needsInit?.()) {
                ctx.confirmBox(
                    '「' + (isCombat ? '战斗系统' : '物品与生产') + '」需要先知道这张卡怎么算数：属性原名、品质档位、层级系数。'
                    + '现在调用一次插件 AI 解析世界规则吗？每张卡只解析一次。'
                    + '不解析也能用内置刻度，但换一张非西幻卡（如修仙的根骨 / 神识）会算错。',
                    async () => {
                        const r = await ctx.worldpack.consent();
                        if (r && r.ok) toast('世界规则已解析', 'ok');
                        else toast('解析未完成：' + ((r && r.errors && r.errors[0]) || (r && r.reason) || '未知原因'), 'warn');
                        try { await renderWorldPack(); } catch (_) { /* noop */ }
                    });
            }
        } else if (t?.closest?.('#wx-activate')) {
            const on = !$('#wx-activate').classList.contains('on');
            $('#wx-activate').classList.toggle('on', on);
            const fs = $('#wx-feat-state');
            if (fs) { fs.textContent = on ? '已激活' : '未激活'; fs.classList.toggle('off', !on); }
            const ic = $('#wx-activate-ic'); if (ic) ic.textContent = on ? '✓' : '＋';
            const tx = $('#wx-activate-txt'); if (tx) tx.textContent = on ? '已激活 · 点击停用' : '激活此功能';
            const fb = $('#wx-feat-badge'); if (fb) fb.textContent = on ? '已激活 1 个' : '未激活';
            const em = $('#wx-status-em'); if (em) em.textContent = on ? '1 个功能已启用' : '功能已全部关闭';
            await save({ modules: { ...(s.modules ?? {}), MAP_EXPLORE: on } },
                on ? '已激活「地图与空间探索」' : '已停用「地图与空间探索」');
        }
        return;
    }

    const raw = actEl.getAttribute('data-wx-act');
    const [act, arg, arg2] = raw.split(':');

    switch (act) {
        case 'newPreset': apiModal(null); break;
        case 'editPreset': apiModal(presetById(arg)); break;
        case 'delPreset': {
            const p = presetById(arg);
            if (!p) break;
            ctx.confirmBox('删除预设「' + (p.name || '未命名预设') + '」？引用它的任务会回落到默认配置。', async () => {
                const list = (s.apiPresets ?? []).filter(x => x.id !== arg);
                const routes = { ...(s.taskRoutes ?? {}) };
                for (const k of Object.keys(routes)) { if (routes[k] === arg) routes[k] = ''; }
                await save({ apiPresets: list, taskRoutes: routes }, '已删除「' + (p.name || '未命名预设') + '」');
                renderPresets(); renderRoutes();
            });
            break;
        }
        case 'editRoute': {
            // 已分配 → 编辑该预设；未分配但沿用了预设池第一个 → 编辑它；否则提示先新建
            const p = effectivePresetFor(s, arg);
            if (p) apiModal(p); else toast('还没有 API 预设，请先点「新增 API」');
            break;
        }
        case 'wiTask': {
            if (WI_TASKS.indexOf(arg) === -1) break;
            wiTask = arg;
            await renderWI();
            break;
        }
        case 'wiMode': {
            if (['none', 'all', 'pick'].indexOf(arg) === -1) break;
            const prev = wiRule();
            // 切到自定义时带上当前选择：从「全部」来 = 全选；从「不加载」来 = 空
            let uids = prev.uids;
            if (arg === 'pick') {
                uids = prev.mode === 'all'
                    ? wiRows.filter(x => !x.disable).map(x => String(x.uid))
                    : (prev.mode === 'pick' ? prev.uids : []);
            }
            await saveWBRule(wiTask, arg, uids, WI_TASK_NAME[wiTask] + '：' +
                (arg === 'none' ? '不加载世界书' : (arg === 'all' ? '加载全部条目' : '只发自定义勾选的 ' + uids.length + ' 条')));
            break;
        }
        case 'gotoWI': {
            const ok = locateBridge();
            toast(ok ? '已打开世界书面板' : '请从酒馆菜单打开角色卡世界书', ok ? 'ok' : 'warn');
            break;
        }
        case 'scanTakeover': await onScanTakeover(); break;
        case 'parseWorldPack': {
            ctx.confirmBox('重新解析会用插件 AI 读一次当前角色卡与世界书，覆盖本卡已存的刻度。继续？', async () => {
                toast('正在解析本卡世界规则…');
                let r;
                try { r = await ctx.worldpack.parse(); } catch (e) { r = { ok: false, errors: [String(e?.message ?? e)] }; }
                if (r.ok) {
                    const p = r.pack || {};
                    toast('已解析：' + ((p.attrs || []).join(' / ') || '默认属性'), 'ok');
                } else {
                    toast('解析失败：' + ((r.errors || []).join('；') || '未知原因'), 'err');
                }
                await renderWorldPack();
                await renderDiag();
            });
            break;
        }
        case 'clearWorldPack': {
            ctx.confirmBox('恢复内置刻度：删除本卡已解析的世界规则，回到命定之诗 v4.3 的西幻五维与品质表。', async () => {
                try { await ctx.worldpack.clear(); toast('已恢复内置刻度', 'ok'); }
                catch (e) { toast('恢复失败：' + String(e?.message ?? e), 'err'); }
                await renderWorldPack();
                await renderDiag();
            });
            break;
        }
        case 'setMode': {
            const mode = arg === 'slow' ? 'slow' : 'fast';
            const cur = s.narrativeMode === 'slow' ? 'slow' : 'fast';
            if (mode === cur) break;
            s.narrativeMode = mode;
            const mbadge = $('#wx-mode-badge');
            if (mbadge) mbadge.textContent = mode === 'slow' ? '慢速' : '快速';
            $('#wx-mode-fast')?.classList.toggle('ok', mode === 'fast');
            $('#wx-mode-slow')?.classList.toggle('ok', mode === 'slow');
            await save({ narrativeMode: mode },
                mode === 'slow' ? '已切换到慢速：每轮先出简报再写正文' : '已切换到快速：正文先写，插件 AI 事后维护地图');
            break;
        }
        case 'rmapStyle': {
            const id = (arg === 'ink' || arg === 'online') ? arg : 'parchment';
            await save({
                regionMap: { ...UI_DEFAULTS.regionMap, ...(s.regionMap ?? {}), style: id, online: id === 'online' },
            }, '底图已切换为「' + (RMAP_NAMES[id] || '羊皮纸') + '」');
            writeForm();
            break;
        }
        case 'showFullMap': await showFullMap(); break;
        case 'openBridge': bridgeModal(); break;
        case 'reinjectCombat': {
            if (s.modules?.COMBAT_SYSTEM === false) {
                toast('战斗系统模块已关闭，先开启它再注入协议', 'warn');
                break;
            }
            if (getBridgePref() === 'worldbook') {
                const r = await injectCombatBridge();
                toast(r.ok
                    ? ('战斗协议已写入「' + (r.name || '角色卡世界书') + '」' + (r.verified ? '' : '（读回核对不到，刷新世界书面板确认）'))
                    : ('注入失败：' + (r.reason || '未知原因')), r.ok ? 'ok' : 'err');
            } else {
                // 当前注入方式是扩展提示位：不要往世界书写条目，否则两处都注入
                try { await ctx.syncBridge?.(); } catch (_) { /* noop */ }
                const info = getCombatBridgeInfo();
                toast(info.effective === 'prompt'
                    ? '战斗协议已写入扩展提示位（当前注入方式是提示位）'
                    : ('未能注入：' + (info.lastError || '先进入角色会话再试')), info.effective === 'prompt' ? 'ok' : 'err');
            }
            await renderDiag();
            break;
        }
        case 'delCombatBridge': {
            ctx.confirmBox('删除「战斗系统 · 桥接协议」条目？战斗模块仍开着的话，下一轮会被自动补写回来。', async () => {
                const r = await removeCombatBridge();
                toast(r.removed ? '已删除战斗协议条目' : '已移除战斗协议注入', 'ok');
                await renderDiag();
            });
            break;
        }
        case 'reinject': {
            const r = await injectBridge(s);
            setBridgeMode(r.mode);
            await save({ bridgeMode: r.mode, bridgePrefSet: true }, r.degraded
                ? '宿主不支持写入世界书，已改用扩展提示位注入'
                : (r.note ? ('已写入「' + r.name + '」。' + r.note) : ('已重新注入到角色卡世界书「' + r.name + '」，正文 AI 立即可读')));
            writeForm(); await renderDiag();
            break;
        }
        case 'locateBridge': {
            const ok = locateBridge();
            toast(ok ? '已打开世界书面板，请查找「' + BRIDGE_NAME + '」' : '未找到世界书入口，请从酒馆菜单打开', ok ? 'ok' : 'warn');
            break;
        }
        case 'resetBridge': {
            ctx.confirmBox('恢复桥接协议为默认内容？你在插件或世界书里的修改会被覆盖。', async () => {
                const r = await resetBridge(s);
                setBridgeMode(r.mode);
                await save({ bridgeText: '', bridgeTextCustom: false, bridgeMode: r.mode, bridgePrefSet: true }, '已恢复默认 · 请点击「重新注入」使其生效');
                writeForm(); await renderDiag();
            });
            break;
        }
        case 'restoreLegacyBridge': {
            const legacy = String(s.bridgeTextLegacy ?? '');
            if (!legacy) { toast('没有可找回的旧稿', 'warn'); break; }
            ctx.confirmBox('把迁移前的旧协议正文恢复为「我的编辑稿」？恢复后协议升级不会再自动覆盖它。', async () => {
                await save({ bridgeText: legacy, bridgeTextCustom: true }, '旧稿已恢复 · 请点击「重新注入」使其生效');
                writeForm(); await renderDiag();
            });
            break;
        }
        case 'buildLexicon': {
            const on = s.modules?.ITEM_CRAFT !== false;
            if (!on) { toast('「物品与生产」模块已关闭，先开启再编译协议', 'warn'); break; }
            toast('正在编译物品词表（一次插件 AI 调用）…', 'info');
            let r = null;
            try { r = await ctx.lexicon.build(); } catch (e) { r = { ok: false, errors: [String(e?.message ?? e)] }; }
            if (r && r.ok) {
                const n = Array.isArray(r.lexicon?.effects) ? r.lexicon.effects.length : 0;
                toast('词表已生成（' + n + ' 条特效词）并写入世界书', 'ok');
            } else {
                toast('编译失败：' + String((r && r.errors && r.errors[0]) || '未知原因'), 'err');
            }
            writeForm(); await renderDiag();
            break;
        }
        case 'clearLexicon': {
            ctx.confirmBox('清除已编译的物品词表，并移除世界书里的「【WOA】物品生成 · 协议」条目？', async () => {
                try { await ctx.lexicon.clear(); } catch (_) { /* noop */ }
                toast('已清除物品词表与协议条目', 'ok');
                writeForm(); await renderDiag();
            });
            break;
        }
        case 'delBridge': {
            ctx.confirmBox('删除已注入的桥接协议条目（地图 + 战斗两条常驻协议）？功能停用后可在维护中重新初始化。', async () => {
                const r = await removeBridge();
                setBridgeMode('prompt');
                await save({ bridgeMode: 'prompt', bridgePrefSet: true }, r.removed ? '已删除桥接协议条目' : '已移除桥接协议注入');
                writeForm(); await renderDiag();
            });
            break;
        }
        case 'viewPrompt': {
            const a = ASSETS[arg === 'daily' ? 'daily_maintenance' : 'closed_map_gen'];
            const slot = ASSETS.slot_map_explore?.FULL ?? '';
            const text = (a?.SYSTEM ?? '') + (arg === 'daily' ? '\n\n===== 已装载功能插槽 =====\n' + slot : '') +
                '\n\n===== USER 模板 =====\n' + (a?.USER ?? '');
            ctx.showText(TASK_LABEL[arg] + ' · 提示词模板（只读）', text, {
                note: '只读部分不可修改；可编辑部分在上方「破限头部 / 附加设定」里填写。',
            });
            break;
        }
        case 'resetTask': {
            ctx.confirmBox('恢复「' + TASK_LABEL[arg] + '」的全部自定义内容为默认？', async () => {
                const d = UI_DEFAULTS.taskConfig[arg];
                const patch = { taskConfig: { ...(s.taskConfig ?? {}) } };
                patch.taskConfig[arg] = { ...d };
                patch.customPrompts = { ...(s.customPrompts ?? {}) };
                patch.customPrompts[arg] = { jailbreak: '', additional: '' };
                await save(patch, '已恢复本任务的默认设置');
                writeForm();
            });
            break;
        }
        case 'viewTx': {
            const d = await getTranscript();
            const t = d.tasks?.[arg] ?? {};
            const raw = (arg2 === 'send' ? t.send : t.recv) ?? '';
            ctx.showText(TASKS[arg] + ' · ' + (arg2 === 'send' ? '发送全文' : '接收全文'),
                buildTranscriptHtml(raw),
                { html: true, copyText: raw, note: '可折叠查看；「复制全文」复制的是原始内容，不是这层排版。' });
            break;
        }
        case 'exportLogs': {
            const logs = await getLogs();
            const text = logs.map(l => '[' + new Date(l.ts).toISOString() + '][' + l.lv + '] ' + l.task + ' · ' + l.msg).join('\n');
            ctx.showText('运行日志', text || '（暂无日志）', {});
            break;
        }
        case 'clearLogs': {
            ctx.confirmBox('清空全部运行日志？此操作不可撤销。', async () => {
                await clearLogs(); await renderLogs(); toast('已清空运行日志', 'ok');
            });
            break;
        }
        case 'reGuide': ctx.reopenGuide?.(); break;
        case 'restore': {
            ctx.confirmBox('一键还原：按接管前的快照，把世界书条目的开关恢复成原样（原本关着的仍关着），并移除插件注入的桥接协议。', async () => {
                await removeBridge();
                const r = await restoreWorldbook(ctx.getCtx());
                setBridgeMode('prompt');
                const extra = (r && r.failed && r.failed.length) ? ('，' + r.failed.length + ' 条未找到') : '';
                const msg = (r && r.ok === false)
                    ? ('还原未完成：' + (r.error || '未知原因'))
                    : ('已还原 · 恢复 ' + ((r && r.restored) || 0) + ' 条条目开关' + extra);
                await save({ bridgeMode: 'prompt', bridgePrefSet: true }, msg);
                await renderDiag();
            });
            break;
        }
        case 'fullReset': {
            ctx.confirmBox('完全重置：将删除全部配置、自定义提示词、地图记录、日志与注入的桥接协议，且不可撤销。确定继续？', async () => {
                await removeBridge();
                await clearTranscript();
                try { await clearAllPrompts(); } catch (_) { /* noop */ }
                setBridgeMode('prompt');
                s = normalizeUiSettings({ ...DEFAULT_SETTINGS, initialized: false });
                await ctx.saveSettings(s);
                writeForm(); renderPresets(); renderRoutes();
                await renderTranscript(); await renderLogs(); await renderDiag();
                toast('已完全重置，即将重新打开引导', 'ok');
                setTimeout(() => ctx.reopenGuide?.(), 300);
            });
            break;
        }
        case 'exportAll': await exportModal(); break;
        case 'importAll': importModal(); break;
        case 'scan': await onScanTakeover(); break;
        case 'cold': coldModal(); break;
        case 'leave': await leaveFacilityNow(); break;
        case 'calibrate': {
            toast('正在校准区域位置…');
            let r;
            try { r = await manualCalibrate(); } catch (e) { r = { ok: false, message: String(e?.message ?? e) }; }
            toast(r.ok ? r.message : ('校准失败：' + r.message), r.ok ? 'ok' : 'err');
            try { await renderDiag(); } catch (_) { /* noop */ }
            break;
        }
        case 'maintain': {
            toast('正在按最后一条正文维护地图…');
            let r;
            try { r = await manualMaintain(); } catch (e) { r = { ok: false, message: String(e?.message ?? e) }; }
            toast(r.ok ? r.message : ('维护失败：' + r.message), r.ok ? 'ok' : 'err');
            try { await renderDiag(); } catch (_) { /* noop */ }
            break;
        }
        case 'viewStage': {
            const r = await getStageText();
            const slot = r.hostSlot
                ? '\n\n—— 宿主内提示位 ——\nposition=' + r.hostSlot.position +
                  ' · depth=' + r.hostSlot.depth + ' · ' + r.hostSlot.length + ' 字'
                : '\n\n—— 宿主内提示位 ——\n未找到（本轮还没发送过，或宿主把扩展提示位清空了）';
            ctx.showText('常驻状态块（正文 AI 每轮可见）', (r.text || '（空）') + slot, {
                note: '这一段不写进聊天记录，所以聊天里看不到；宿主组装提示词时把它插在本轮用户输入之前。',
            });
            break;
        }
        case 'rewriteStage': {
            const r = await rewriteStagePrompt();
            toast(r.message, r.ok ? 'ok' : 'warn');
            try { await renderDiag(); } catch (_) { /* noop */ }
            break;
        }
        default: break;
    }
}

/** 数据与诊断：查看当前封闭地图的完整结构（含剧透；地图页不再提供）。 */
async function showFullMap() {
    try {
        const state = normalizeState(await ctx.getState());
        const map = (state.scene_mode === 'CLOSED' && state.current_map_key) ? await loadMap(state.current_map_key) : null;
        if (!map) { toast('当前不在封闭场所内，没有可查看的地图', 'info'); return; }
        const badge = $('#wx-fullmap-badge');
        if (badge) badge.textContent = (map.nodes ?? []).length + ' 处房间';
        ctx.showText('完整地图结构 · ' + (map.facility_name || '封闭场所'), JSON.stringify(map, null, 2), {
            note: '这是插件 AI 每轮看到的原始数据，含未探索房间与未开启容器的真实内容。',
        });
    } catch (e) {
        toast('读取失败：' + String(e?.message ?? e), 'err');
    }
}

function onInput(e) {
    if (e.target?.id === 'wx-wi-search') {
        const q = String(e.target.value ?? '').trim().toLowerCase();
        for (const r of $$('#wx-wi-list .wx-wi')) {
            const nm = r.querySelector('.nm')?.textContent?.toLowerCase() ?? '';
            r.hidden = !!q && nm.indexOf(q) === -1;
        }
    }
}

// ---------------------------------------------------------------------------

export function renderSettings(c, hostEl) {
    ctx = c;
    host = hostEl;
    if (!host) return;
    host.innerHTML = skeleton();
    rendered = true;
    host.addEventListener('click', onClick);
    host.addEventListener('change', e => {
        if (e.target?.hasAttribute?.('data-wx-field')) { onFieldChange(e.target); return; }
        if (e.target?.hasAttribute?.('data-wx-route')) { onRouteChange(e.target); return; }
    });
    host.addEventListener('input', onInput);
    // 首次渲染后立即拉一次数据（异步，不阻塞面板显示）
    refreshSettings(ctx).then(() => writeForm()).catch(() => writeForm());
}

export function teardownSettings() {
    try {
        host?.removeEventListener('click', onClick);
        host?.removeEventListener('input', onInput);
    } catch (_) { /* noop */ }
    host = null; ctx = null; s = null; wiRows = []; rendered = false;
}

export default { renderSettings, refreshSettings, focusGroup, teardownSettings };
