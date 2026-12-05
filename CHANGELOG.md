# Changelog

## v1.2.0

**UI 全量落地**：前面几轮敲定的引导页 / 设置页 / 地图页原型，此前一直只是独立 HTML，没有进插件运行时；本版本把它们全部移植进插件并接上真实数据。任务循环、提示词与数据契约仍是 v4.0，未改动。

### 新界面

- **聊天框旁入口**（`ui/shell.js`）：输入框旁常驻地图按钮，打开右侧抽屉，含「地图」「设置」两页；找不到锚点时降级为悬浮按钮，宿主重绘后自动补挂。命名空间 `wx-*` 与旧 `.woa-*` 隔离。
- **首次引导页**（`ui/onboarding.js`）：`settings.initialized` 控制，安装后第一次打开才弹，切换聊天不重复；自动初始化 → 连接与模型，手动初始化 → 功能与数据输入；两种方式都常驻桥接协议。
- **设置页**（`ui/settings_view.js`，v0.4 设计）：连接与模型 / 功能与数据输入 / 提示词与上下文 / 数据与诊断 / 维护。改动即时保存。移除了与地图页重复的「查看小地图」快捷按钮。
- **地图页两态**（`ui/map_page.js`）：开放场景视图与封闭小地图互斥替换；封闭态提供「玩家所见 / 完整结构」双视图。未定位时显示引导态而不是满屏「未知区域」。旧的 `.woa-*` 小地图弹窗退役，`refreshMinimap(force)` 转发给地图页；封闭地图生成或命中存档后面板自动打开并切到地图页。

### 新能力

- **API 预设池与调用分配**（`core/task_settings.js`）：小窗新增 / 编辑 / 删除预设，可【拉取模型】（`GET /models`）或手填；【测试连接】只提示成功 / 失败。每个任务用哪套预设由下拉框决定。
  - **沿用规则**：未分配且没填过全局接口地址时，任务自动沿用预设池第一个（全新安装只建一个 API 即可全部可用）。
  - 未配置任何预设时 `resolveSettingsForTask()` 原样返回原对象，v4.0 管线行为零变化。
- **正文标签排除 / 摘取与可见历史楼层**：作用于发给插件 AI 的正文；`MAP_SIGNAL` 注释始终保留在结尾，摘取标签未命中时回落整段正文。
- **收发全文与运行日志**（`core/transcript.js`）：三个任务每次发送 / 接收的完整内容按聊天落盘，设置页三张任务卡常驻平铺，不需要切换。
- **桥接协议写入角色卡世界书**（`core/bridge_entry.js`）：设置页【重新注入】后写成一条可见可编辑的绿灯条目（`constant=true`、系统位置、深度 3），并清掉扩展提示位，绝不双份注入。换了角色卡而新世界书没有该条目时自动回落扩展提示位。`bridgeMode` 随设置持久化。

### 修复

- 设置页此前没有「默认配置」的编辑入口，全新安装建好 API 后基础任务仍指向空配置（本版本由「沿用第一个预设」解决）。
- `ui/settings_panel.js` 的 `setStatus()` 在未挂载时空引用，现降级到 console。
- `fetchModels()` 的注释错位到 `testConnection()` 上。

### 工程

- `tools/verify.py` 新增 v1.2.0 UI 接线检查；`tools/selftest.mjs` 增至 53 项；新增 `tools/smoke_test.py`（无头浏览器 + 模拟宿主，官方 ST 与 TauriTavern 两种模式）。
- `WOA.teardown()` 增加 `teardownShell()` / `teardownMap()`；`WOA.diag()` 增加 `bridgeMode` / `ui` / `initialized`。
- `manifest.json` 版本升到 `1.2.0`。

---

## v1.1.0

**提示词 v4.0 对齐 + 两个用户指定功能**（较大版本，任务循环与数据契约重写）。

### 提示词资产 v2.1 → v4.0

- 4 份资产替换为 v4.0（`daily_maintenance` / `slot_map_explore` / `closed_map_gen` / `worldbook_bridge`），`filter_init` 保持 v2.0。`tools/build_prompts.py` 改为从 META 读取真实版本号，不再硬编码只认 `v2.1/v2.0`。
- **基础任务 = 纯容器**：删除全部 `map_explore` 专属 schema，功能开关决定是否拼入插槽；集合为空时工程侧短路（0 API / 0 token）；一次 API 合并所有已装载插槽的 `modules_output`。
- **撤回 B13 整条链路**：`entry_signal_candidate` → 代码同轮注入 `<ENTRY_SIGNAL_COORDINATE>` → 主 AI 才发信号 → 防伪造覆盖，全套作废。改为正文主 AI 依桥接协议自己输出坐标，插件只从 `MAP_SIGNAL` 注释读取并与本地对齐。
- 地图任务输入收敛为两项：角色卡世界书 + 该轮正文**原始文本**（保留结尾信号注释）；`location_key` 由模型原样抄出、代码二次校验。
- 新增破限头部 `{{JAILBREAK_HEADER}}` / 附加设定 `<additional_settings>` 锚点（三组任务独立），带防注入清洗。
- `<INPUT_MAP_STATE>` 5 键恒在、完整结构可为 `null`；`scene_lifecycle.LEAVE_CLOSED` 先存档再转开放；Q3 隐藏房间必须是 `nodes` 中真实节点；Q5 `visited`/`cleared` 由代码强制置位定稿；`director_guide_for_main_ai` 双位置兼容。

### 任务循环 / 工作台

- 落实「大脑 / 工具 / 工作台」：`buildMapState()` 给插件 AI **完整原始地图**（含未探索房间与未开启容器），`getViewModel()` 仍只给玩家防剧透视图。
- 地图页**两态轮番**：`refreshMinimap(true)` 在 `CLOSED` 时立即渲染小地图、`OPEN` 时收起；不再当弹窗处理。
- `findMap()` 去掉别名模糊兜底，坐标链精确检索；命中存档 0 API 直接渲染。
- 离开封闭场景：先把当前地图进度定稿落盘（写 `last_visited_timestamp`、登记清单）再应用 `open_state` 转 `OPEN`，并接回 `parent_open_coordinate`；落盘失败不切态。

### 新增功能（用户本轮指定）

- **删除楼层后数据回滚**（`core/rollback.js`）：监听 `MESSAGE_DELETED` / `MESSAGE_EDITED` / `MESSAGE_SWIPED` / `MESSAGE_SWIPE_DELETED` / `MORE_MESSAGES_LOADED`，并用 `MutationObserver` 观察 `#chat` 楼层数变短兜底；按 `chatLen` 保存状态与地图快照（最多 12 层），恢复最近一份 `chatLen ≤ 当前长度` 的快照并清失效导演指令。切换聊天只重置基准、不误回滚。
- **顶部「思考中」提示**（`ui/thinking.js`）：发送插件 AI 前显示「世界助手正在思考中…」/「正在绘制地图…」，引用计数 + `try/finally` 成对收起；内联样式，不依赖扩展 CSS 与 toastr。

### 其他工程改动

- `st_adapter.js` 补齐官方事件常量、`getChatLength()`、`WORLD_INFO_ACTIVATED` 激活集订阅、`setSelectedWorldbookUids()`；世界书实发集 = 勾选候选 ∩ 本轮激活 ∩ ¬disable。
- `api_client.js` 新增 `prefillJson`（assistant 预填充 `{`）与 `customPrompts` 默认值；`settings_panel.js` 加「提示词个性化」三组输入。
- `schema_validator.js` / `state_machine.js` / `pipeline_interceptor.js` 按 v4.0 重写；`schema: 2`。
- `index.js` 暴露 `WOA.teardown()`，撤销管线、回滚监听、DOM 观察器与顶部提示；同时保证单文件打包不被 tree-shake 掉清理链路。
- `tools/verify.py` 重写为 v4.0 契约检查；`tools/selftest.mjs` 重写为 45 项 v4.0 断言（含纯容器短路、工作台完整结构、Q3/Q5、生命周期、防注入、新模块接入）。
- `tools/patch_v21.py` 加**版本护栏**：检测到提示词源 ≥ v3.0 时立即 `sys.exit` 拒绝执行，防止误把 B13 字段插回 v4.0 资产；脚本仅保留作历史审计，README 已不再引用它。
- 单文件版（`woa-singlefile/`）重新打包：esbuild `--target=es2019 --charset=utf8`，约 200 KiB；`manifest.json` 升到 `1.1.0`，`homePage` 指向真实仓库。

### 自检结果

- `python3 tools/verify.py`：9 项全绿（18 个 JS 语法、manifest、相对导入、占位符、资产同步与版本、兼容性 API、v4.0 契约与 B13 撤回、新模块接入）。
- `node tools/selftest.mjs`：45 项全绿。
- 单文件 bundle 无头冒烟：`boot()` 完整走完、`WOA.diag()` / `WOA.teardown()` 可用、拦截器注册与移除正确、无 JS 报错。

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
