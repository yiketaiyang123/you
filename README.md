# 世界优化助手 · World Optimizer Assistant

一款 SillyTavern / TauriTavern 的**纯前端第三方扩展**。它把 RPG 角色卡里的空间状态维护、封闭场所建图、拓扑地图绘制、尾框路牌等「规则演算」工作，从正文主 AI 剥离到一个**独立的轻量插件 AI**，让主 AI 只负责文学叙事。

> 本项目同时兼容**官方 SillyTavern** 与 **TauriTavern（含 Android）**。所有宿主能力通过运行时探测获取，不硬编码版本、不修改宿主源码、不需要 Node 后端插件。

---

## 1. 它能做什么

| 模块 | 说明 |
| --- | --- |
| 初始化接管 | 扫描角色绑定的世界书，用插件 AI 识别「系统规则/机制演算」条目，用户自由勾选；记录清单并注入桥接协议。**不修改任何原世界书条目** |
| 前置日常维护 | 用户提交行动后、主 AI 生成前挂起，调用插件 AI 更新天气/坐标/敌情/容器状态，并把 `<Plugin_Director_Guide>` 隐式注入本次生成 |
| 封闭场所建图 | 主 AI 在入口停笔并输出隐形 `<!-- MAP_SIGNAL: ... -->`；插件先查本地存档（命中 **0 次 API 调用**），未命中才调用插件 AI 一次性生成 3–9 个房间拓扑 |
| 动态尾框 | 每轮 AI 回复底部挂载开放/封闭两种尾框，路牌按钮点击即自动填入输入框并发送 |
| 网格小地图 | 纯 CSS Grid + SVG 绘制房间、方向连线、⭐ 当前位置；未解锁暗门完全不渲染、未开启容器内容打码 |
| 一键还原 | 移除注入、清空接管清单，**0 Token、0 磁盘写入** |
| 冷启动建图 | 开场白直接位于副本内时，可手动补建图 |

---

## 2. 安装

### 2.1 TauriTavern（推荐，含 Android）

1. 把**整个本仓库**推送到 GitHub / GitLab / Gitee / Codeberg。
   > ⚠️ 必须是完整 Git 仓库，不能只上传打包后的前端文件夹 —— TT 的内置 Git 安装依赖仓库结构，只拷 `dist/` 里的文件会「加载失败且没有界面提示」。
   > ⚠️ TT 2.5.1 起，从上述四个托管平台**以外**的地址安装，每个来源首次使用会要求确认一次。
2. 在 TT 里点扩展入口（「笑脸」左侧的方块图标 / 品字菜单里的「安装插件」）→ 粘贴仓库 URL → 安装。
3. 重启 TT，在扩展列表启用「世界优化助手」。
4. 数据落在 `<数据目录>/default-user/extensions/`，用户目录固定叫 `default-user`；应用内 **设置 → System → Data Directory** 可查看。

### 2.2 官方 SillyTavern

把仓库克隆到：

```
<SillyTavern>/public/scripts/extensions/third-party/world-optimizer-assistant/
```

> ⚠️ **不是** `public/extensions/...`（这是初版需求文档里的路径错误，照写插件不会被加载）。
> 目录里必须直接包含 `manifest.json`。重启后在扩展面板启用。

**上传分享前**：请把 `manifest.json` 里的 `author` / `homePage`（当前是 `YOUR_NAME` 占位）改成你的信息。

---

## 3. 配置独立 API（OpenAI 兼容）

打开插件设置面板，填写与主聊天 AI **完全解耦**的独立配置，然后点【测试连接】。

| 字段 | 示例 | 说明 |
| --- | --- | --- |
| API 地址 | `https://ark.cn-beijing.volces.com/api/v3` | 火山引擎方舟；插件自动补 `/chat/completions` |
| API 地址 | `https://<你的中转>/v1` | 「大肥鱼」等第三方中转，按其文档填 baseUrl |
| API 密钥 | `sk-…` / 方舟 API Key | 直连时以 `Authorization: Bearer` 发送；走宿主代理时原样转发 |
| 模型名称 | `doubao-seed-1-6-250615` 或 `ep-xxxx` | 方舟可用接入点 ID 或模型名 |
| 上下文层数 | 2–6 | 提供给插件 AI 的历史聊天层数 |
| 强制 JSON 输出 | 默认关 | 端点支持 `response_format: json_object` 时开启，可显著降低解析失败率 |

**双通道（默认 `auto`）**

| 通道 | 官方 SillyTavern | TauriTavern |
| --- | --- | --- |
| `direct` | WebView/浏览器直连第三方端点，可能被 CORS 拦 | 透传原生 fetch，Android WebView 上 CORS 行为不可靠 |
| `proxy` | `/api/proxy?url=…`（需启用 CORS 代理，模板可覆盖；测试时会自动探测候选项） | `/proxy/<URL>`，由 Rust 宿主转发，**目标来源首次使用会弹原生授权对话框，请确认** |
| `auto` | 优先直连，失败自动切代理 | **优先代理**，失败回退直连，并记住上次成功通道 |

【测试连接】会明确区分四类失败：**网络不可达 / 401 鉴权 / CORS 被拦 / 返回非 JSON**，另含超时、429 限流、HTTP 错误。

---

## 4. 版本兼容性设计

同一份代码跑在两类宿主上，靠 `core/st_adapter.js` 的**运行时能力探测 + 三级降级**，而不是版本号分支：

| 能力 | 首选 | 降级 1 | 降级 2 |
| --- | --- | --- | --- |
| `getContext()` | `globalThis.SillyTavern.getContext` | 动态 import `/scripts/st-context.js` | 空对象（只读降级） |
| 事件总线 | `getContext().eventSource` / `.eventTypes` | 动态 import `/scripts/events.js` | 内置内存总线 + DOM 驱动 |
| Prompt 注入 | `getContext().setExtensionPrompt` | 动态 import `/script.js` | 新增 `[WOA]` 常驻世界书条目（仍不改原条目） |
| 持久化 | TT `api.extension.store` | 官方 ST `localStorage` | 进程内 Map |
| 请求头 | `getContext().getRequestHeaders()` | `/csrf-token` | 无 CSRF |
| 渲染钩子 | `MessageFormatter`（导出即单例） | 不注册（HTML 注释本身不可见） | — |

**关键约束**：扩展 JS 是 ES module，任一静态 `import` 指向不存在的文件会让整个模块图加载失败（TT 会把缺失资源回退成 `index.html`，报 `Extension module is not JavaScript`）。因此本插件**零静态宿主依赖**，全部动态探测并 `try/catch`。

兼容性矩阵：

| 宿主 | 前端基线 | 后端 | 扩展安装 | 存储 | 代理 |
| --- | --- | --- | --- | --- | --- |
| 官方 SillyTavern 1.18 / 1.19+ | 上游 | Node + Express | 手动放 `public/scripts/extensions/third-party/` | localStorage | `/api/proxy?url=` |
| TauriTavern 2.5.x（Windows/macOS/Linux/Android/iOS） | 上游 **1.19.1** | **Rust / Tauri v2** | 内置 Git 从 URL 安装 | `api.extension.store` | `/proxy/<URL>` |

针对 Android 旧 WebView 的额外约束（均已处理）：

- 不使用 `Array.prototype.at` / `Object.hasOwn` / `toSorted` / `structuredClone` / `CSS.escape` / `:scope`。
- 不使用 CSS `@layer`（TT 有展平降级，官方 ST 没有）。
- 不依赖 CodeMirror 内部元素（TT 在 Windows/Android/鸿蒙把编辑器移入 Shadow DOM）。
- 不用 `<input type="file">`：TT 2.5.0 起页面文件选取面板已移除，备份改为**文本复制/粘贴**。
- 不用 `localStorage` 存 TT 数据（配额 5–10 MiB 且不随数据目录迁移）。

详见 [`docs/COMPATIBILITY.md`](docs/COMPATIBILITY.md)。

---

## 5. 数据与提示词契约

5 份提示词资产的**权威源**在 `prompts/source/*.txt`（v2.1），由 `tools/build_prompts.py` 编译成 `prompts/*.js` 供运行时静态导入（避免 TT 上 `.txt` 的 MIME/缓存差异与 Android fetch 失败）。

v2.1 相对 v2.0 的修订（用户已确认）：

1. **B13 链路闭合**：`daily_maintenance` / `slot_map_explore` 新增 `entry_signal_candidate` 结构化字段。代码据此**同轮**把 `<ENTRY_SIGNAL_COORDINATE>` 注入资产二，主 AI 才会发射 `MAP_SIGNAL` —— 修掉了原设计里「副本功能整体不工作」的断点。
2. `director_guide_for_main_ai` 位置统一到 `modules_output.map_explore` 根层（校验器仍兼容两种位置）。
3. `closed_map_gen` 要求隐藏目标节点以 `is_hidden:true` 落入 `nodes`（但不进 `connected_to`），解决「无孤立节点」与「解锁后无处点亮」的自相矛盾。
4. `filter_init` 的 `content_excerpt` 契约（正文前 200 字）在代码中严格落实。

代码侧硬性契约：

- `scene_mode` 只由代码切换，AI 不得自行改模式；坐标链 / `location_key` / `parent_open_coordinate` 由代码强制回写。
- `updated_nodes_delta` 是**增量 patch**：`valuables` 按 `carrier` 合并，只更新 `looted`，保留 `contents`/`condition`（否则打码失效）；不可变字段白名单外的字段一律剔除。
- 所有对外渲染走 `getViewModel()`：未解锁隐藏通路不渲染、未 `visited` 节点不展开详情、`looted === false` 的 `contents` 替换为 `？？？[未搜寻/未开启]`。
- 隐形信号是 HTML 注释，**视觉天然不可见**，但保留在聊天文件里（这是用户确认的「零污染」边界；若要求数据级不存在，需改架构为主 AI 完全不发信号）。

详见 [`docs/DATA_CONTRACT.md`](docs/DATA_CONTRACT.md)。

---

## 6. 端到端验收（建议用「小型废弃矿洞」副本联调）

1. 配置独立 API → 【测试连接】返回 ✅。
2. 【智能识别规则条目】→ 勾选 → 【应用接管】→ 诊断区显示「世界书原条目未改动」。
3. 野外行动 → 主 AI 纯净写文，楼底出现开放尾框（地点 / 天气 / 30 字白描 / 路牌）。
4. 表达进入矿洞 → 主 AI 在洞口停笔 → 插件建图 → 尾框切封闭模式、小地图点亮入口节点。
5. 点击路牌深入 → 尾框更新当前房间、警报联动生效 → 小地图 ⭐ 跟随。
6. 未开启容器显示 `？？？[未搜寻/未开启]`；未触发的暗门不显示连线。
7. 出口节点点【离开场所】→ 切回开放模式；再次进入同一矿洞 → 提示「已命中本地存档，0 次 API 调用」。
8. 【一键还原】→ 注入内容消失，世界书未被修改。
9. swipe / regenerate 一次 → 状态不重复推进、不重复扣 Token。

---

## 7. 风险与已知边界

| 项 | 说明 / 缓解 |
| --- | --- |
| 主 AI 不发信号 | 资产二靠主 AI 自觉在入口停笔；若模型不遵守，副本不触发 → 用【冷启动建图】兜底 |
| 插件 AI 失败 | 自动清除导演指令、**放行主 AI**，绝不 abort 用户请求；状态不推进 |
| TT 代理授权 | `/proxy/` 目标来源首次使用会弹原生对话框，需用户确认一次；授权不随数据目录迁移 |
| 尾框被重绘冲掉 | swipe / 切聊天 / 加载历史 / TT 聊天虚拟化 → MutationObserver 保底补挂，极端情况可能闪一下 |
| 存储迁移 | 官方 ST 用 localStorage，不随 TT 数据目录同步 → 设置面板提供【导出/导入备份】（文本复制粘贴） |
| 世界书接管 | 按确认方案**不改原条目 `disable`**，避免全局共享世界书副作用；「扫描/勾选」能力保留 |
| 独立 API 成本 | 每轮用户行动额外 1 次轻量请求；副本仅在首次进入时 1 次；重游 0 次 |

---

## 8. 开发

```bash
# 修改提示词后重新编译 ESM 模块（改 prompts/source/*.txt，不要直接改 prompts/*.js）
python3 tools/build_prompts.py

# v2.1 修订脚本（幂等，记录资产变更依据）
python3 tools/patch_v21.py

# 上传前自检：语法 / manifest / 相对导入 / 占位符 / 资产同步 / 兼容性 API / 契约标记
python3 tools/verify.py

# 纯逻辑端到端自测（Node，无需浏览器）
node tools/selftest.mjs
```

目录结构：

```
manifest.json          扩展注册清单（单 ESM 入口 + generate_interceptor）
index.js               生命周期入口与依赖编排
style.css              面板 / 尾框 / 小地图（无 @layer）
core/
  st_adapter.js        宿主能力探测与版本兼容（唯一接触宿主处）
  storage_manager.js   按聊天隔离的持久化（TT store / ST localStorage）
  api_client.js        OpenAI 兼容客户端 + 双通道 + JSON 清洗 + 失败分类
  schema_validator.js  三类 AI 输出的校验 / 规范化 / 降级
  state_machine.js     状态机、增量合并、防剧透视图
  pipeline_interceptor.js  生成拦截、导演注入、信号捕获、模式切换
  worldbook.js         世界书扫描、接管清单、一键还原
ui/
  settings_panel.js    设置抽屉与工具按钮
  tail_and_minimap.js  尾框、网格小地图、路牌交互
prompts/
  source/*.txt         5 份提示词权威源（v2.1）
  *.js                 编译产物（勿手改）
  index.js             占位符替换 / SLOT 拼装 / 桥接协议生成
tools/                 编译、修订、自检、纯逻辑自测脚本
docs/                  兼容性与数据契约说明
```

---

## 9. 许可

**AGPL-3.0**（与 SillyTavern / TauriTavern 同系列）。基于 SillyTavern 与 TauriTavern 生态构建，本项目为独立第三方扩展，非官方客户端。

> 使用前请阅读 [`LICENSE`](LICENSE)。修改并分发（包括以网络服务形式提供）时须遵守 AGPL-3.0 的源码开放义务。
