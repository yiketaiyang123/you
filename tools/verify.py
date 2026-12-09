#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
仓库自检脚本（上传 GitHub 前请运行）：
    python3 tools/verify.py

检查项（v1.5.1 / 提示词 v6.0 + v6.1 + v6.2）：
  1. 所有 .js 通过 node --check
  2. manifest.json 合法，js/css 入口存在，generate_interceptor 已挂到 globalThis
  3. 所有 ESM 相对导入的目标文件存在
  4. 提示词占位符 {{KEY}}（大小写都认）与 prompts/index.js 提供的键一致
  5. 5 个资产模块存在、版本正确（外壳 / 插槽 / 建图 / 桥接 v6.0 + 筛选 v2.0）、source 与生成物同步
  6. CSS 不含 @layer（Android 旧 WebView 不支持）
  7. 不使用 Android 旧 WebView 缺失的新 API（.at( / Object.hasOwn / toSorted / CSS.escape）
  8. v6.0 关键契约标记：三份用户提示词的结构、插槽输出示例合法且互斥、断链固定文案
  9. 两个功能模块（顶部思考提示 / 删楼层回滚）存在并被入口引用
  10. UI：主壳 / 引导页 / 设置页 / 地图页（区域地图 / 导航地图两页切换）存在且被入口接上
  11. 代码侧无内容截断；API 超时默认 5 分钟且旧存档自动迁移
  12. v1.5.1 接线：完整地图随插槽数据块给插件 AI、输出单一 JSON、简报注入本轮用户消息之后、
      断链修复不改状态、地点档案、地图页两页签、完整结构只在设置页、
      维护挂 MESSAGE_RECEIVED、状态块每轮强制重写、手动校准 / 手动维护、版本号一致
退出码非 0 表示有必须修复的问题。
"""
from pathlib import Path
import json
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parent.parent
errors = []
warnings = []

META_RE = re.compile(r"<<<META>>>.*?<<<END_META>>>\s*", re.S)


def err(msg):
    errors.append(msg)


def warn(msg):
    warnings.append(msg)
    print("[WARN]", msg)


def ok(msg):
    print("[ OK ]", msg)


# ---------------------------------------------------------------- 1) JS 语法
js_files = sorted(ROOT.rglob("*.js"))
for f in js_files:
    r = subprocess.run(["node", "--check", str(f)], capture_output=True, text=True)
    if r.returncode != 0:
        err(f"JS 语法错误 {f.relative_to(ROOT)}: {r.stderr.strip()[:300]}")
if not errors:
    ok(f"{len(js_files)} 个 JS 文件语法通过")

# ---------------------------------------------------------------- 2) manifest
mf = ROOT / "manifest.json"
try:
    m = json.loads(mf.read_text(encoding="utf-8"))
except Exception as e:
    err(f"manifest.json 解析失败: {e}")
    m = {}
for key in ("display_name", "version", "js", "css", "generate_interceptor"):
    if not m.get(key):
        err(f"manifest.json 缺少 {key}")
for key in ("js", "css"):
    if m.get(key) and not (ROOT / m[key]).exists():
        err(f"manifest.json 的 {key}={m[key]} 文件不存在")
idx = (ROOT / "index.js").read_text(encoding="utf-8")
if m.get("generate_interceptor") not in idx and "woaGenerateInterceptor" not in (ROOT / "core/pipeline_interceptor.js").read_text(encoding="utf-8"):
    err("generate_interceptor 对应的函数没有挂到 globalThis")
if not errors:
    ok("manifest.json 与入口一致")

# ---------------------------------------------------------------- 3) 相对导入
imp_re = re.compile(r"(?:from|import)\s*\(?\s*['\"](\.[^'\"]+)['\"]")
for f in js_files:
    for spec in imp_re.findall(f.read_text(encoding="utf-8")):
        target = (f.parent / spec).resolve()
        if not target.exists():
            err(f"{f.relative_to(ROOT)} 的相对导入不存在: {spec}")
ok("ESM 相对导入路径检查完成")

# ---------------------------------------------------------------- 4) 占位符
ph_re = re.compile(r"\{\{([A-Za-z0-9_]+)\}\}")   # v6.0 外壳的 {{user_input}} 是小写
asset_names = ["filter_init", "daily_maintenance", "daily_maintenance_fast",
               "slot_map_explore", "slot_map_explore_fast", "closed_map_gen", "worldbook_bridge"]
all_ph = set()
for name in asset_names:
    p = ROOT / "prompts" / (name + ".js")
    if not p.exists():
        err(f"缺少生成物 prompts/{name}.js")
        continue
    all_ph |= set(ph_re.findall(p.read_text(encoding="utf-8")))
pindex = (ROOT / "prompts/index.js").read_text(encoding="utf-8")
provided = set(re.findall(r"^\s*([A-Za-z0-9_]+):", pindex, re.M))
# {{INPUT_MAP_STATE}} 由代码在插槽内填好再拼进外壳（prompts/index.js 的 buildDailyMessages）
if "INPUT_MAP_STATE: safeJson(" in pindex:
    provided.add("INPUT_MAP_STATE")
missing = all_ph - provided
if missing:
    err(f"提示词占位符未被 prompts/index.js 提供: {sorted(missing)}")
else:
    ok(f"提示词占位符全部有来源: {sorted(all_ph)}")

# ---------------------------------------------------------------- 5) 资产同步 + 版本
expected_ver = {
    "filter_init": "v2.0",
    "daily_maintenance": "v6.0",
    "slot_map_explore": "v6.0",
    "closed_map_gen": "v6.1",
    "worldbook_bridge": "v6.2",
    "daily_maintenance_fast": "v6.1",
    "slot_map_explore_fast": "v6.1",
}
for name in asset_names:
    src = ROOT / "prompts" / "source" / (name + ".txt")
    gen = ROOT / "prompts" / (name + ".js")
    if not src.exists():
        err(f"缺少权威源 prompts/source/{name}.txt")
        continue
    if not gen.exists():
        err(f"缺少生成物 prompts/{name}.js，请运行 tools/build_prompts.py")
        continue
    body = META_RE.sub("", src.read_text(encoding="utf-8"), count=1).strip("\n")
    m_full = re.search(r"export const FULL = (\".*\");", gen.read_text(encoding="utf-8"), re.S)
    if not m_full:
        err(f"prompts/{name}.js 缺少 FULL 导出")
        continue
    if json.loads(m_full.group(1)) != body:
        err(f"prompts/{name}.js 与 source/*.txt 不同步，请重新运行 tools/build_prompts.py")
    gv = re.search(r'export const VERSION = "([^"]+)";', gen.read_text(encoding="utf-8"))
    if not gv or gv.group(1) != expected_ver[name]:
        err(f"prompts/{name}.js 版本应为 {expected_ver[name]}，实为 {gv.group(1) if gv else '?'}（检查 build_prompts.py 版本判定）")
ok("资产模块与源文件同步、版本正确（v6.2 ×1 + v6.1 ×3 + v6.0 ×2 + v2.0）")

# ---------------------------------------------------------------- 6/7) 兼容性
def strip_comments(text):
    """去掉 /* */ 与 // 注释，避免「不使用 XXX」的说明文字被误判为实际调用。"""
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    text = re.sub(r"//[^\n]*", "", text)
    return text

css = strip_comments((ROOT / "style.css").read_text(encoding="utf-8"))
if "@layer" in css:
    err("style.css 含 @layer，Android 旧 WebView 不支持")
else:
    ok("style.css 未使用 @layer")

banned = [r"\.at\(", r"Object\.hasOwn", r"\.toSorted\(", r"\.toReversed\(", r"CSS\.escape", r"structuredClone"]
for f in js_files:
    text = strip_comments(f.read_text(encoding="utf-8"))
    for pat in banned:
        if re.search(pat, text):
            err(f"{f.relative_to(ROOT)} 使用了兼容性受限 API: {pat}")
ok("兼容性 API 扫描完成")


def body_of(name):
    """取 source 剥离 META 后的正文（避免把 changelog 里的撤回说明当契约）。"""
    return META_RE.sub("", (ROOT / "prompts" / "source" / (name + ".txt")).read_text(encoding="utf-8"), count=1)


# ---------------------------------------------------------------- 8) v6.0 关键契约
def must_have(name, text, tokens, label):
    for token in tokens:
        if token not in text:
            err(f"{name} 缺少{label}契约标记: {token}")


def must_not_have(name, text, tokens, why):
    for token in tokens:
        if token in text:
            err(f"{name} 仍含{why}: {token}")


# 外壳 v6.0（用户重构，只动 3 行）：纯容器 + <前文剧情> / <本轮用户输入> 分开
dm = body_of("daily_maintenance")
must_have("daily_maintenance", dm,
          ("{{ACTIVE_MODULE_SLOTS}}", "{{CHAT_CONTEXT_JSON}}", "{{user_input}}", "{{JAILBREAK_HEADER}}",
           "{{ADDITIONAL_SETTINGS}}", "<已加载任务>", "<附加设定>", "<thought>", "<Global_Output_Shell>",
           "仅输出单一合法纯 JSON 对象", "前文剧情", "本轮用户输入", "不含本轮输入"), " v6.0 ")
must_not_have("daily_maintenance", dm,
              ("<当前地图节点>", "<Plugin_Director_Guide>", "{{SLOT_INPUT_BLOCKS}}", "{{INPUT_MAP_STATE}}"),
              "作废的 v5.0 文本块 / 数据块（地图数据现在内嵌在插槽里）")
# 外壳相对用户原稿只动了 3 行：这 3 行必须在，其余由 source 文件逐字负责
for token in ("截至上一轮已经发生的事，是不可更改的既定事实，不含本轮输入", "玩家本轮的言行，是本轮需要响应的行动"):
    if token not in dm:
        err(f"daily_maintenance 缺少 <前文剧情> / <本轮用户输入> 的权重说明: {token[:12]}")

# 插槽 v6.0（修订稿）：完整地图给插件 AI、单一 JSON、director_guide 承载文本简报
slot = body_of("slot_map_explore")
must_have("slot_map_explore", slot,
          ("{{INPUT_MAP_STATE}}", "<地图与地点数据>", "known_places", "facility_index", "full_map_structure",
           "modules_output.map_explore", "director_guide", "closed_state_patch", "updated_nodes_delta",
           "alert_level", "open_state.nearby_places", "weather_and_temp", "persist_closed_map",
           "<Bootstrap_And_Recovery>", "<简报书写规范>", "{敌对}", "{异动}", "{物件}", "{方向}",
           "LEAVE_CLOSED", "断链"), " v6.0 ")
must_not_have("slot_map_explore", slot,
              ("<当前地图节点>", "{状态}", "{中立", "{环境}", "{尾框}", "{路牌}", "story_timestamp",
               "director_guide_for_main_ai"),
              "作废的 v5.0 文本契约 / 已去掉的小节")
# {方向} 只能由代码生成：书写规范里必须是「由插件生成，你不要书写」
if "由插件生成，你不要书写" not in slot:
    err("slot_map_explore 未写明 {方向} 由插件生成、模型不得书写")
# 输出示例：都是合法 JSON；open_state 与 closed_state_patch 互斥
examples = [ln for ln in slot.splitlines() if ln.startswith('{"scene_mode"')]
if len(examples) != 3:
    err(f"slot_map_explore 应有 3 个输出示例（开放 / 封闭 / 离开），实为 {len(examples)}")
for i, ln in enumerate(examples, 1):
    try:
        ex = json.loads(ln)
    except Exception as e:
        err(f"slot_map_explore 第 {i} 个输出示例不是合法 JSON: {e}")
        continue
    if (ex.get("open_state") is None) == (ex.get("closed_state_patch") is None):
        err(f"slot_map_explore 第 {i} 个输出示例的 open_state 与 closed_state_patch 必须恰有其一")
    if "director_guide" not in ex:
        err(f"slot_map_explore 第 {i} 个输出示例缺 director_guide")
    sl = ex.get("scene_lifecycle") or {}
    if sl.get("transition") == "LEAVE_CLOSED" and not (
            sl.get("persist_closed_map") is True and ex.get("scene_mode") == "OPEN"
            and ex.get("closed_state_patch") is None and ex.get("open_state")):
        err(f"slot_map_explore 第 {i} 个输出示例的离开判定不满足字段规则")
    cp = ex.get("closed_state_patch") or {}
    if cp and "alert_level" not in cp:
        err(f"slot_map_explore 第 {i} 个输出示例的 closed_state_patch 缺 alert_level")
# 断链固定文案必须与代码常量逐字一致
sv = (ROOT / "core" / "schema_validator.js").read_text(encoding="utf-8")
m = re.search(r"BOOTSTRAP_NOTICE = '([^']+)';", sv)
if m and m.group(1) not in slot:
    err("schema_validator.BOOTSTRAP_NOTICE 与插槽 <Bootstrap_And_Recovery> 的固定文案不一致")
if not m:
    err("schema_validator.js 缺少 BOOTSTRAP_NOTICE 常量")

# 建图 v6.0（用户原稿逐字采用）
cm = body_of("closed_map_gen")
must_have("closed_map_gen", cm,
          ("{{ENTRY_CONTEXT}}", "{{JAILBREAK_HEADER}}", "{{ADDITIONAL_SETTINGS}}",
           "worldbook_constraints", "setting_anchors", "creature_types", "level_cap", "economy_cap",
           "location_key", "alert_level", "BOOTSTRAP: MID_SESSION"), " v6.0 ")
if "\u2062" in cm or re.search(r"\\[.\-\[\]]", cm):
    err("closed_map_gen 仍含导出时带入的不可见字符（U+2062）或 Markdown 转义")
for key in ("worldview_type", "power_system", "setting_anchors", "naming_style", "forbidden_elements",
            "level_cap", "economy_cap", "faction", "creature_types"):
    if key not in cm:
        err(f"closed_map_gen 的世界观画像缺一项: {key}")
if "\\u2062" in cm:
    err("closed_map_gen 含未清理的 U+2062")

# 桥接协议：用户提供的 4.0 修改版，v6.2 逐字采用
wb = body_of("worldbook_bridge")
must_have("worldbook_bridge", wb,
          ("MAP_SIGNAL", "<空间状态参考>", "纯净叙事", "重访",
           "MAP_SIGNAL 必须是本楼层【最后一行】"), " v6.2 ")
must_not_have("worldbook_bridge", wb, ("<ENTRY_SIGNAL_COORDINATE>",), "已撤回的坐标注入占位符")
wb_meta = (ROOT / "prompts" / "source" / "worldbook_bridge.txt").read_text(encoding="utf-8").split("<<<END_META>>>")[0]
if "用户" not in wb_meta:
    err("worldbook_bridge 的 META 未注明来源是用户提供的版本")
ok("桥接协议 v6.2 关键标记齐全；插槽输出示例合法；作废的 v5.0 契约与 B13 坐标注入链路已撤回")

# ---------------------------------------------------------------- 9) 两个新功能
thinking = ROOT / "ui" / "thinking.js"
rollback = ROOT / "core" / "rollback.js"
for p, label in ((thinking, "顶部思考提示"), (rollback, "删楼层回滚")):
    if not p.exists():
        err(f"缺少{label}模块 {p.relative_to(ROOT)}")
pipe = (ROOT / "core" / "pipeline_interceptor.js").read_text(encoding="utf-8")
if "showThinking" not in pipe or "hideThinking" not in pipe:
    err("管线未接入顶部思考提示 showThinking/hideThinking")
if "installRollback" not in pipe or "captureSnapshot" not in pipe:
    err("管线未接入删楼层回滚 installRollback/captureSnapshot")
adapter = (ROOT / "core" / "st_adapter.js").read_text(encoding="utf-8")
for ev in ("MESSAGE_DELETED", "MESSAGE_EDITED", "MESSAGE_SWIPED", "WORLD_INFO_ACTIVATED"):
    if ev not in adapter:
        err(f"st_adapter 缺少事件常量 {ev}")
if not errors:
    ok("顶部思考提示 / 删楼层回滚 / 事件常量 均已接入")

# ---------------------------------------------------------------- 10) v1.2.0 UI
ui_files = {
    "ui/shell.js": ["mountShell", "teardownShell", "wx-entry", "wx-panel"],
    "ui/onboarding.js": ["maybeShowGuide", "forceShowGuide", "initialized"],
    "ui/settings_view.js": ["renderSettings", "refreshSettings", "focusGroup", "fetchModels", "getTranscript"],
    "ui/map_page.js": ["renderMap", "refreshMap", 'data-wx-page="region"', 'data-wx-page="nav"', "wx-region-view", "wx-nav-view", "区域地图", "导航地图"],
    "core/transcript.js": ["recordSend", "recordRecv", "recordFail", "世界助手基础任务"],
    "core/task_settings.js": ["normalizeUiSettings", "resolveSettingsForTask", "applyTagFilters", "bridgeMode", "regionMap"],
    "core/bridge_entry.js": ["keepBridge", "setBridgeMode", "injectBridge", "removeBridge", "BRIDGE_NAME"],
}
for rel, tokens in ui_files.items():
    f = ROOT / rel
    if not f.exists():
        err(f"缺少 v1.2.0 模块 {rel}")
        continue
    t = f.read_text(encoding="utf-8")
    for tok in tokens:
        if tok not in t:
            err(f"{rel} 缺少 {tok}")
idx = (ROOT / "index.js").read_text(encoding="utf-8")
for tok in ("mountSettingsPanel", "teardownShell", "normalizeUiSettings", "setBridgeMode",
            "keepBridge", "refreshMap", "refreshWorkbench"):
    if tok not in idx:
        err(f"index.js 未接入 {tok}")
if "showMinimap" in idx or "showMinimap" in (ROOT / "ui" / "settings_view.js").read_text(encoding="utf-8"):
    err("仍在引用已退役的旧小地图弹窗 showMinimap（v1.2.0 小地图 = 地图页封闭态）")
tailm = (ROOT / "ui" / "tail_and_minimap.js").read_text(encoding="utf-8")
if "export async function showMinimap" in tailm:
    err("ui/tail_and_minimap.js 仍导出旧小地图弹窗 showMinimap")
if "refreshWorkbench" not in tailm:
    err("ui/tail_and_minimap.js 未把 refreshMinimap 转发给地图页工作台")
css = (ROOT / "style.css").read_text(encoding="utf-8")
for tok in (".wx-root", ".wx-entry", ".wx-panel", ".wx-starmap", ".wx-overlay", ".wx-ptab", ".wx-rmap", ".wx-marker", ".wx-plist"):
    if tok not in css:
        err(f"style.css 缺少 {tok}")
ds = (ROOT / "core" / "api_client.js").read_text(encoding="utf-8")
if "bridgeMode" not in ds:
    err("DEFAULT_SETTINGS 未纳入 bridgeMode")
if not errors:
    ok("UI 主壳 / 引导页 / 设置页 / 地图页（两页签）/ 数据层 均已接入，旧小地图弹窗已退役")

# ---------------------------------------------------------------- 11) 不截断 / 超时
NO_TRUNC = {
    "prompts/index.js": ["slice(0, maxLen)", "中段从略", "maxLen = 1200", "maxLen = 6000", "maxLen = 16000"],
    "core/schema_validator.js": ["clamp(raw, 150)", "slice(0, n)", "normalizedSigns.slice(0, 8)"],
    "core/st_adapter.js": [".slice(0, 3000)", "Math.min(6,", ".slice(0, maxChars)"],
    "core/state_machine.js": ["open_road_signs).slice(0, 8)"],
    "core/transcript.js": ["MAX_TEXT", "内容过长已截断"],
    "core/task_settings.js": [".slice(0, 24)", "|| 30000"],
    "core/api_client.js": ["timeoutMs: 30000", "maxTokens: 2048", "max_tokens: 2048", "|| 30000"],
    "ui/settings_view.js": ["timeoutMs: 30000", "|| 30000"],
    "ui/map_page.js": [".slice(0, 40)"],
}
for rel, toks in NO_TRUNC.items():
    t = (ROOT / rel).read_text(encoding="utf-8")
    for tok in toks:
        if tok in t:
            err(f"{rel} 仍有截断 / 旧超时残留: {tok}")
ac = (ROOT / "core" / "api_client.js").read_text(encoding="utf-8")
if "export const DEFAULT_TIMEOUT_MS = 300000;" not in ac:
    err("core/api_client.js 未把超时默认值定义为 5 分钟")
ts = (ROOT / "core" / "task_settings.js").read_text(encoding="utf-8")
for tok in ("LEGACY_TIMEOUT_MS", "s.timeoutMs = normTimeout(", "timeoutMs: normTimeout(p.timeoutMs)"):
    if tok not in ts:
        err(f"core/task_settings.js 缺少旧超时迁移: {tok}")
sv = (ROOT / "ui" / "settings_view.js").read_text(encoding="utf-8")
for tok in ("timeoutMs: DEFAULT_TIMEOUT_MS", "|| DEFAULT_TIMEOUT_MS"):
    if tok not in sv:
        err(f"ui/settings_view.js 超时默认值未同步: {tok}")
mf = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
if "超时默认 5 分钟" not in mf.get("description", "") and "chat_completion_prompt_ready" not in mf.get("description", ""):
    err("manifest 描述里丢了版本说明（超时默认 5 分钟 / v1.5.0 快速维护）")
if not errors:
    ok("代码侧无内容截断；超时默认 5 分钟且旧存档自动迁移")

# ---------------------------------------------------------------- 12) v1.4.2 接线
def src(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


def strip_code(text):
    """去掉注释，避免注释里的历史说明被当成现行实现。"""
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    return re.sub(r"//[^\n]*", "", text)


v14 = {
    "prompts/index.js": ["INJECT_HEADER", "NOTICE_HEADER", "stripInjection", "buildMainInjection",
                         "slotMapExplore.FULL", "INPUT_MAP_STATE: safeJson(", "renderGuide", "resolveContentMarks",
                         "buildDirectionLines", "nearbyOf", "<地图节点信息>", "<场景信息>", "<场景提示>",
                         "user_input: String(userInput ?? '')", "CHAT_CONTEXT_JSON: safeJson(chatContext"],
    "core/st_adapter.js": ["export function injectIntoUserTurn", "export function getHistoryContext",
                           "export function getUserInputFromRequest", "export async function worldInfoSave",
                           "typeof ctx.saveWorldInfo === 'function'", "if (isBridgeEntry(e, k)) continue;"],
    "core/pipeline_interceptor.js": ["injectIntoUserTurn(coreChat, text)", "injectIntoPromptArray(promptChat, text)",
                                      "buildMapState(state, currentMap)",
                                      "getHistoryContext(", "getUserInputFromRequest(coreChat)",
                                      "v.value.bootstrap", "bootstrap_pending: true", "BOOTSTRAP_NOTICE",
                                      "BOOTSTRAP_MARK", "requestJson", "requestJson(messages, settings, opts)",
                                      "CHAT_COMPLETION_PROMPT_READY", "onPromptReady", "claimedKey",
                                      "globalThis.woaGenerateInterceptor = woaGenerateInterceptor"],
    "core/state_machine.js": ["mergePlaceArchive", "getKnownPlaces", "buildRegion", "place_archive",
                              "directionBetween", "listDirections", "buildDirectionLines", "previous_node_id",
                              "known_places", "facility_index", "nearby_places", "weather_and_temp"],
    "core/schema_validator.js": ["validateDailyResult", "validateMapResult", "renderGuide", "resolveContentMarks",
                                 "normalizeNearby", "normalizeWorldbookConstraints", "BOOTSTRAP_NOTICE"],
    "core/api_client.js": ["export function cleanModelText", "export function stripThinking",
                           "export function escapeRawNewlines", "export async function requestJson"],
    "core/bridge_entry.js": ["worldInfoSave(name, obj)", "verifyWritten("],
    "core/task_settings.js": ["regionMap", "tileTemplate"],
    "ui/map_page.js": ['id="wx-closed-head"', 'id="wx-art"', "自由探索吧，在你需要时他就会存在。",
                       "getViewModel(state, map)", "tilePlan(", "buildRegionArt(", "in_facility"],
    "ui/settings_view.js": ['data-wx-act="showFullMap"', 'data-wx-act="rmapStyle:parchment"',
                            'data-wx-act="rmapStyle:ink"', 'data-wx-act="rmapStyle:online"',
                            'data-wx-field="regionMap.tileTemplate"'],
    "ui/map_art.js": ["REGION_ART_STYLES", "buildRegionArt", "parchment", "ink"],
    "ui/tail_and_minimap.js": ["weather_and_temp", "atmosphere", "alert_level"],
}
for rel, toks in v14.items():
    if not (ROOT / rel).exists():
        err(f"缺少模块 {rel}")
        continue
    t = src(rel)
    for tok in toks:
        if tok not in t:
            err(f"{rel} 缺少 {tok}")

# 作废的 v5.0 链路不得残留（只看代码，不看注释）
RETIRED = {
    "core/pipeline_interceptor.js": ["buildNodeInput(", "requestText(", "validateDailyText", "wrapDirectorGuide("],
    "core/state_machine.js": ["export function buildNodeInput", "story_timestamp:"],
    "core/api_client.js": ["export async function requestText"],
    "core/schema_validator.js": ["validateDailyText", "parseNodeBlock", "renderNodeBlock"],
    "prompts/index.js": ["<当前地图节点>", "wrapDirectorGuide("],
    "ui/map_page.js": ["'full'", "data-wx-view"],
}
for rel, toks in RETIRED.items():
    code = strip_code(src(rel))
    for tok in toks:
        if tok in code:
            err(f"{rel} 仍含作废的 v5.0 实现: {tok}")

# 完整地图只走插槽数据块：buildDailyMessages 必须接收 mapState 并填进插槽
pidx = strip_code(src("prompts/index.js"))
sig = re.search(r"export function buildDailyMessages\((.*?)\)\s*\{", pidx, re.S)
for arg in ("mapState", "chatContext", "userInput"):
    if not sig or arg not in sig.group(1):
        err(f"prompts/index.js 的 buildDailyMessages 签名缺少 {arg}")
pipe = strip_code(src("core/pipeline_interceptor.js"))
call = re.search(r"buildDailyMessages\((.*?)\n\s*\}\);", pipe, re.S)
for arg in ("mapState", "chatContext", "userInput"):
    if not call or arg not in call.group(1):
        err(f"pipeline_interceptor.js 调用 buildDailyMessages 时缺少 {arg}")
# 给正文 AI 的内容：默认写进本轮用户消息；扩展提示位只作回落
if "if (wrote) await clearPrompt('WOA_DIRECTOR');" not in pipe or "else if (text) await setPrompt('WOA_DIRECTOR', text);" not in pipe:
    err("给正文 AI 的内容应优先写进本轮用户消息，写不进去才回落扩展提示位")
if "injectIntoPromptArray(promptChat, text)" not in pipe:
    err("prompt_ready 通道必须能改最终请求数组，否则 TT 上注入不生效")

# 桥接协议（v6.2 用户版）以 <空间状态参考> 为唯一数据引用；慢速模式的同义标签由代码补说明
if "<空间状态参考>" not in body_of("worldbook_bridge"):
    err("worldbook_bridge 未引用 <空间状态参考>，与常驻状态块对不上")

# 版本号三处一致
VER = "2.1.0"
mf = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
m_ver = re.search(r"const VERSION = '([^']+)';", src("index.js"))
ui_ver = re.search(r"世界优化助手 v(\d+\.\d+\.\d+) · 提示词 v(\d+\.\d+)", src("ui/settings_view.js"))
if mf.get("version") != VER:
    err(f"manifest 版本应为 {VER}，实为 {mf.get('version')}")
if not m_ver or m_ver.group(1) != mf.get("version"):
    err(f"index.js 的 VERSION 与 manifest 不一致: {m_ver.group(1) if m_ver else '?'} vs {mf.get('version')}")
if not ui_ver or ui_ver.group(1) != VER or ui_ver.group(2) != "6.2":
    err("ui/settings_view.js 页脚的插件版本 / 提示词版本未同步到 v%s / v6.2" % VER)
smoke = src("tools/smoke_test.py")
if "WOA.version === '%s'" % VER not in smoke:
    err("tools/smoke_test.py 期望的 WOA.version 与 manifest 不一致")

# v1.5.1：维护触发与状态块写入的真实性
pi = src("core/pipeline_interceptor.js")
for tok in ("onAssistantMessage", "shouldMaintain", "maintainKey",
            "manualCalibrate", "manualMaintain", "getStageText", "rewriteStagePrompt",
            "readPromptSlot('WOA_STAGE')"):
    if tok not in pi:
        err(f"core/pipeline_interceptor.js 缺少 v1.5.1 能力: {tok}")
if "on(ET.MESSAGE_RECEIVED, onAssistantMessage)" not in pi:
    err("快速模式维护未挂到 MESSAGE_RECEIVED（GENERATION_ENDED 在部分宿主不触发）")
if "ensureStagePrompt(settings, { refresh: true })" not in pi:
    err("发送前未强制重写状态块（宿主清空扩展提示位后会静默丢失）")
sa = src("core/st_adapter.js")
for tok in ("export function readAssistantReply(messageId", "getLastUserMessage", "readPromptSlot"):
    if tok not in sa:
        err(f"core/st_adapter.js 缺少 v1.5.1 能力: {tok}")
sview = src("ui/settings_view.js")
for tok in ("data-wx-act=\"calibrate\"", "data-wx-act=\"maintain\"",
            "data-wx-act=\"viewStage\"", "data-wx-act=\"rewriteStage\"",
            "宿主内状态块", "隐藏规则"):
    if tok not in sview:
        err(f"ui/settings_view.js 缺少 v1.5.1 界面: {tok}")
if not errors:
    ok("v%s 接线齐全：快速维护 / 常驻状态块 / 新增节点 / 双模式提示词 / 手动校准与维护 / 版本号一致" % VER)

# ---------------------------------------------------------------- 汇总
print("\n" + "=" * 60)
if warnings:
    print(f"警告 {len(warnings)} 条（非阻塞）")
if errors:
    print(f"失败 {len(errors)} 条：")
    for e in errors:
        print("  -", e)
    sys.exit(1)
print("全部检查通过 ✓")
sys.exit(0)
