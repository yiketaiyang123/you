# Changelog

## v1.0.1

安装健壮性修复（不改功能逻辑）。

- 新增 `woa-singlefile/` 单文件运行时版：esbuild 内联全部模块与提示词，仓库根目录只需 3 个文件，规避 GitHub 网页端上传漏子目录导致的 `Failed to fetch dynamically imported module`。
- 设置面板表单读写改为逐字段空值保护：任一 DOM 节点缺失不再中断整个 `boot()`。
- 版本号升至 `1.0.1`，便于在 TT 扩展管理中确认新版已生效。

## v1.0.0

首个可安装版本。纯前端第三方扩展，兼容官方 SillyTavern 1.18+/1.19+ 与 TauriTavern 2.5.x（含 Android）。

### 功能

- 独立插件 AI 客户端：OpenAI 兼容 `/chat/completions`，支持火山引擎方舟与「大肥鱼」等中转；直连 / 宿主代理双通道（`auto` 自动切换并记忆成功通道）；测试连接区分网络 / 401 / CORS / 非 JSON 四类失败。
- 世界书规则条目智能识别、勾选接管、一键无损还原（**不修改任何原条目 `disable`**）。
- 生成前拦截（`generate_interceptor` + `await`）：日常状态维护、导演指令隐式注入、`swipe/regenerate/quiet` 防重复推进。
- `MAP_SIGNAL` 捕获、本地存档查重（命中 0 API）、资产四一次性建图、拓扑硬约束校验与自动修复。
- 开放/封闭双模式动态尾框、可点击路牌、CSS Grid + SVG 网格小地图、隐藏通路保密、未开容器打码。
- 冷启动建图、离开场所、按聊天隔离的持久化、文本备份导入导出、运行诊断面板。

### 提示词资产 v2.0 → v2.1

- `daily_maintenance` / `slot_map_explore`：新增 `entry_signal_candidate` 与 `<Entry_Signal_Contract>`，闭合 `ENTRY_SIGNAL_COORDINATE → MAP_SIGNAL` 链路（B13）。
- `daily_maintenance`：`director_guide_for_main_ai` 统一上移 `modules_output.map_explore` 根层。
- `worldbook_bridge`：注明坐标标签由代码逐轮动态注入。
- `closed_map_gen`：隐藏目标节点须以 `is_hidden:true` 落入 `nodes`，可达性只校验明面节点。
- `filter_init`：保持 v2.0，代码严格按 `content_excerpt`（正文前 200 字）传参。

### 工程

- 零静态宿主依赖，全部能力运行时探测 + 三级降级（`core/st_adapter.js`）。
- 不使用 `@layer` / `:scope` / `CSS.escape` / `Array.at` / `Object.hasOwn` / `structuredClone` 等 Android 旧 WebView 受限 API。
- `tools/`：资产修订（`patch_v21.py`）、ESM 编译（`build_prompts.py`）、仓库自检（`verify.py`）、纯逻辑端到端自测（`selftest.mjs`）。

### 许可

AGPL-3.0（与 SillyTavern / TauriTavern 同系列）。
