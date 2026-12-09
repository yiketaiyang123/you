# 兼容性说明与核验依据

> 适用版本：插件 **v1.5.2** / 提示词 **v6.2**（桥接）/ **v6.1**（其余快速任务）。核验结论来自官方源码与官方文档原文，不来自经验猜测。

本文件记录插件对两类宿主的适配依据，便于后续升级时复核。**所有结论来自官方源码与官方文档原文核验，不来自经验猜测。**

## 1. 已核验的事实

### 官方 SillyTavern（`release` 分支源码）

| 结论 | 源码位置 |
| --- | --- |
| `manifest.generate_interceptor` 是字符串，值为 `globalThis[key]` 上的函数名；调用签名 `(chat, contextSize, abort, type)` 且被 `await` | `public/scripts/extensions.js:2024-2049` |
| `globalThis.SillyTavern = { libs, getContext }` 是跨版本稳定全局入口 | `public/scripts/script.js:293-296` |
| `setExtensionPrompt(key, value, position, depth, scan, role, filter)` 七参签名 | `public/scripts/script.js:8926` |
| `extension_prompt_types`: NONE=-1 / IN_PROMPT=0 / IN_CHAT=1 / BEFORE_PROMPT=2 | `public/scripts/script.js:484-489` |
| `IN_CHAT` 的 `depth` 语义：`doChatInject` 先 `messages.reverse()`，再 `splice(depth, 0, …)`；`depth=1` 还原后落在最后一条消息**之前** | `public/scripts/script.js:5619-5673` |
| **`GENERATION_ENDED` 不可靠**：只在 `hideStopButton()` 的 `if ($('#mes_stop').css('display') !== 'none')` 分支里 emit | `public/scripts/script.js:3532-3537` |
| **`MESSAGE_RECEIVED(messageId, type)` 在正文落楼后必发**：流式走 `finalizeIntermediaryMessage`，非流式走 `saveReply` 后的 `!fromStreaming && emit` | `public/scripts/script.js:3799, 6691` |
| `getContext()` 直接暴露 `eventSource`、`eventTypes`、`setExtensionPrompt`、`getRequestHeaders`、`chatId`、`extensionPrompts`、`saveSettingsDebounced` | `public/scripts/st-context.js:115-160` |
| `event_types` 事件名（MESSAGE_RECEIVED / CHARACTER_MESSAGE_RENDERED / CHAT_CHANGED / GENERATION_ENDED …） | `public/scripts/events.js:3-113` |
| **删除 / 编辑 / swipe 相关事件**：`MESSAGE_DELETED` / `MESSAGE_EDITED` / `MESSAGE_SWIPED` / `MESSAGE_SWIPE_DELETED` / `MORE_MESSAGES_LOADED` | `public/scripts/events.js`（v1.1.0 楼层回滚依据） |
| 生成类型 `normal/continue/impersonate/swipe/regenerate/quiet` | `public/scripts/constants.js:36-43` |
| `MessageFormatter` 导出的是**单例实例**（`export { instance as MessageFormatter }`），`addHook` 是实例方法，`stage` 挂在实例上 | `public/scripts/message-formatter.js:97-107,149-157,184` |
| 世界书端点：`POST /api/worldinfo/get {name}`、`POST /api/worldinfo/edit {name,data}`、`POST /api/worldinfo/delete {name}` | `public/scripts/world-info.js:2045-2048, 4155-4159, 4351` |
| `WORLD_INFO_ACTIVATED` 广播本轮真正激活的世界书条目（`isDryRun` 时不 emit） | `public/scripts/world-info.js`（v1.1.0 世界书实发集依据） |
| 第三方扩展目录为 `public/scripts/extensions/third-party/<name>/`，资源 URL 同源前缀 `/scripts/extensions/third-party/<folder>/<path>` | 上游扩展加载机制 |

### TauriTavern（v2.5.1，前端同步上游 1.19.1）

| 结论 | 依据 |
| --- | --- |
| 后端由 Node.js **切换为 Rust / Tauri v2**，前端保留 SillyTavern 代码与用户可见行为 | README「这是什么」、`docs/architecture/overview.md` |
| 宿主能力收敛到 `window.__TAURITAVERN__`；拦截器同时代理 `fetch` 与 `jQuery.ajax`，**仅接管 same-origin** 请求 | `docs/architecture/frontend.md`、`docs/FrontendHostContract.md §4.1` |
| `/proxy/<URL>` 是上游 CORS 代理；目标来源首次使用需原生授权；只跟随同源重定向；转发响应头、二进制安全 | `docs/FrontendHostContract.md §4.3`、`docs/CurrentState/UserEndpointAccess.md` |
| `/api/worldinfo/get`、`/edit` 直接读写磁盘，保留未知字段与键顺序；`/api/worldinfo/list` 已提供；`WORLDINFO_UPDATED` 仅在保存成功后发送 | `docs/FrontendHostContract.md §4.3`、Release 2.5.0 |
| 扩展通过**内置 Git 从 URL 安装**，必须是完整仓库；third-party 命名约定 `third-party/<folder>`；`manifest.js/css` 只接受 string 或单元素 `string[]`；JS 以 `<script type="module">` 注入 | `docs/CurrentState/ThirdPartyExtensions.md`、`docs/FrontendGuide.md §7.3` |
| 2.5.0 起：页面不再有文件系统访问（`asset://`/`__TAURI__.fs`/文件选取面板移除）；扩展自有数据用 `api.extension.store`；localStorage 仅 WebKit 5 MiB / Chromium 10 MiB 且不随数据目录迁移 | Release 2.5.0「扩展与主题作者请注意」、`docs/API/Extension.md` |
| `api.extension.store` 为扩展级全局持久化，KV JSON + Blob，多 table；namespace/table/key 仅允许 `[A-Za-z0-9_.-]` | `docs/API/Extension.md` |
| Android 旧 WebView 缺 `Array.prototype.at` 等 ES2022 API，宿主有 polyfill；但 CSS `@layer` 需宿主展平降级 | `docs/FrontendGuide.md §7.7` |
| Windows/Android/鸿蒙上 CodeMirror 移入 Shadow DOM，页面 CSS 无法匹配其内部元素 | Release 2.5.0 |
| 2.5.1 起：从 GitHub/GitLab/Gitee/Codeberg 以外地址安装扩展，每个来源首次需确认 | Release 2.5.1 |
| 数据目录：安装版 `com.tauritavern.client/data`，便携版 `data/`；用户目录固定 `default-user`；以 `tauritavern-runtime.json` 的 `data_root` 为准 | 生态安装指引、TT 应用内「设置 → System → Data Directory」 |

## 2. 差异对照与插件的应对

| 维度 | 官方 ST | TauriTavern | 插件应对 |
| --- | --- | --- | --- |
| 扩展安装 | 手动放目录 | 内置 Git 从 URL 安装完整仓库 | 仓库根目录直接放 `manifest.json`；另提供 `woa-singlefile/` 三文件版规避网页上传漏目录 |
| 后端 | Node + Express | Rust（**不支持 Node-only 后端插件**） | 纯前端扩展，零后端代码 |
| Prompt 注入 | `setExtensionPrompt` | 同源理（前端保留上游） | 优先 `getContext().setExtensionPrompt`，缺失时降级动态 import / `[WOA]` 世界书条目 |
| 事件 | `events.js` 导出 | `getContext().eventSource` | 三级探测 + 内存总线兜底 |
| 持久化 | localStorage | `api.extension.store` | 自动分流；提供文本备份导入导出 |
| 网络 | 直连或 `/api/proxy?url=` | `/proxy/<URL>` + 来源授权 | `auto` 双通道，TT 优先代理，记住成功通道 |
| 文件访问 | 可用 | 页面无文件系统访问 | 备份不用 `<input type="file">`，改文本复制粘贴 |
| CSS | 现代 | Android 旧 WebView 不支持 `@layer` | 全表不使用 `@layer`、`:has()` 大容器、编辑器内部选择器 |
| 聊天渲染 | 常规 DOM | 聊天虚拟化 / 分阶段启动 | MutationObserver 保底补挂尾框；v1.1.0 复用同一机制做楼层回滚兜底 |
| **生成拦截** | 调 `manifest.generate_interceptor` | **不调**（v1.4.2 真机实测；函数挂上了也不执行） | 慢速主通道 `GENERATION_AFTER_COMMANDS`（两端都在 `Generate` 内 `await` emit）+ 三条兜底（拦截器 / `chat_completion_prompt_ready` / `generate_after_combine_prompts`），同一轮只调一次插件 AI |
| **生成结束事件** | `GENERATION_ENDED`（`generation_ended`，小写），正文落盘后 emit；**不 await 监听器** | 同左 | 快速模式的维护触发点。不 await 正好——维护在后台跑，不拖住界面；代价是必须自己串行排队（`scheduleMaintenance`） |
| **常驻提示位** | `setExtensionPrompt` 的 `IN_CHAT`（1）+ `depth` 有效 | 同左 | 快速模式的状态块落点。宿主若整体裁掉扩展提示位，降级为切慢速模式 |
| **发送框读写** | `#send_textarea`（Generate 在 4401 行读取、4402 行清空） | 同左（TT 前端同步上游 1.19.1） | 慢速主通道在事件里把注入写回输入框，宿主随后读走并随本轮请求发出；快速模式**不写**输入框也不写聊天记录 |
| **正则扩展存储** | `extension_settings.regex`（`markdownOnly` / `placement` / `runOnEdit`…） | 同左；扩展被禁用时 `disabledExtensions` 含 `regex` | 注入块显示隐藏「尽力而为」：结构不符就跳过，不影响发送 |
| **世界书条目 `uid`** | 数字，前端按数字建索引 | 同上游（前端保留） | 写入时分配数字 `uid`；字符串 uid 会被前端静默丢掉 |

## 3. 版本兼容策略

**不做版本号分支，只做能力探测**：`core/st_adapter.js` 是唯一接触宿主的文件，启动时按「首选 → 降级 1 → 降级 2」逐项探测，任何单项能力缺失都不会让插件整体不加载。

> 关键：扩展 JS 是 ES module。任一**静态** `import` 指向不存在的文件，会让整个模块图加载失败；TT 会把缺失资源回退成 `index.html`，表现为 `Extension module is not JavaScript`。因此本插件**零静态宿主依赖**，宿主模块一律动态 `import()` + `try/catch`。

新增宿主版本时，只需在 `st_adapter.js` 的 `PATHS` / 探测链里加候选，不动业务代码。

## 4. 常见问题排查

| 现象 | 排查顺序 |
| --- | --- |
| 扩展完全不出现 | ① 是否为完整 Git 仓库且根目录有 `manifest.json` ② 官方 ST 是否放对 `public/scripts/extensions/third-party/` ③ TT 是否从 URL 安装并重启 ④ 控制台 `WOA.diag()` 是否可用 |
| `Extension module is not JavaScript` | 请求 `/scripts/extensions/third-party/<folder>/index.js` 是否返回 JS 而非 `index.html`；检查仓库是否被误改成 `dist/` 子目录 |
| `Failed to fetch dynamically imported module` | 网页上传漏了 `core/` / `ui/` / `prompts/`；改用 `woa-singlefile/` 三文件版，或 `git clone` + `cp -r` 完整推送 |
| 测试连接报 CORS | 切 `proxy` 通道；TT 首次使用目标会弹授权对话框，确认后重试 |
| 测试连接报 401 | 检查 API Key / 模型名；火山方舟模型名可能是接入点 ID `ep-xxxx` |
| 测试连接报「返回非 JSON」 | 端点返回 HTML 错误页或代理未启用；可开启「强制 JSON 输出」/「预填充 JSON 起始符」或换模型 |
| 尾框不出现 | 看 `WOA.diag()` 的 `capabilities.events`；若为 fallback-bus，说明宿主事件模块不可用，尾框依赖 MutationObserver，可能延迟 |
| 副本不触发 | 主 AI 是否在入口停笔并**末行**输出 `MAP_SIGNAL`（坐标链只到场所名、不含房间名）；检查控制台是否出现信号捕获日志、`WOA.diag()` 的 `worldbookFilter`；用【冷启动建图】兜底。**v4.0 已撤回 B13，不再有 `pending_entry_signal`** |
| 状态重复推进 | 确认 `type` 为 `swipe/regenerate/quiet` 时被排除；`WOA.diag()` 看 `last_generation_key` |
| 点了发送没有任何等待，也没有注入块 | 先到 设置 → 数据与诊断 → 运行状态 看「主通道」：`GENERATION_AFTER_COMMANDS 已触发 N 次` 说明钩子接上了；`未触发` 说明宿主没走标准发送流程（把这一屏截图反馈）。再看「最近一次」是否成功、「注入落点」是不是「写回发送框」；写着「功能开关全关」就去把「地图与空间探索」打开 |
| 桥接条目在世界书里搜不到 | 条目名是 `【WOA】地图与空间探索 · 桥接协议`，触发词 `WOA` / `桥接`。先看 数据与诊断 → 运行状态 的「桥接生效」写的是哪本世界书——写到了另一本时，在那本里搜。若是「扩展提示位」，说明写入失败，日志里会有原因 |
| 小地图没出现 | v1.4.0 起地图页是「区域地图 / 导航地图」两个页签：`scene_mode=CLOSED` 时自动切到导航地图，离开时切回区域地图；不在封闭场所时导航地图只显示「自由探索吧，在你需要时他就会存在。」 |
| 区域地图底图不对 | 默认是**内置 SVG 示意底图**（羊皮纸 / 水墨），完全不发网络请求，所以「什么都没有」不可能由网络引起；想换风格到 设置 → 功能与数据输入 → 区域地图底图。只有选了「联网真实地图」才会用 `<img>` 直连瓦片，任一块失败退回羊皮纸 |
| 注入块没出现在玩家消息下 | 先看设置 → 数据与诊断里基础任务的接收全文是否为合法 JSON、`director_guide` 是否为空；再看 `WOA.diag()`。用了隐藏历史用户楼层的正则时界面上看不到属正常，正文 AI 仍能读到 |
| 断链：开场白直接在封闭场所里 | 下一轮基础任务会判 `CLOSED` 而本地无图，本轮不改状态、注入 `<场景提示>` 让正文补发信号；仍不发就用【冷启动建图】 |
| 删楼层后状态没回滚 | 看控制台是否有 `[WOA] 楼层回滚监听已安装`；TT 事件缺失时依赖 `MutationObserver` 观察 `#chat` 楼层数变短（debounce 260ms）；切聊天只重置基准、不回滚 |
| 顶部「思考中」提示不消失 | 正常由 `try/finally` 成对收起；异常残留时执行 `WOA.stopThinking()` 或 `WOA.teardown()` |
| 世界书被改 | 本插件设计上**不改原条目**；若诊断区显示 `worldbook-fallback`，说明宿主缺 `setExtensionPrompt`，会新增 `[WOA]` 标记条目，【一键还原】可清理 |

## 5. v1.1.0 新增能力对宿主的要求

| 能力 | 首选宿主支持 | 缺失时降级 | 影响 |
| --- | --- | --- | --- |
| 删楼层回滚事件 | 官方 `MESSAGE_DELETED` / `MESSAGE_EDITED` / `MESSAGE_SWIPED` / `MESSAGE_SWIPE_DELETED` / `MORE_MESSAGES_LOADED` | `MutationObserver` 观察 `#chat` 子节点数量变短（最多重试 20 次挂载） | 事件全缺时仍能回滚，只是延迟 ≤260ms |
| 楼层数读取 | `getContext().chat.length` | 空数组 → `0`（跳过快照，不误回滚） | 聊天虚拟化若让 `chat` 与 DOM 不一致，以 DOM 观察器兜底 |
| 世界书本轮激活集 | `WORLD_INFO_ACTIVATED` 事件 | 「勾选候选 ∩ ¬disable」静态过滤 | 蓝绿灯细节可能不完全一致；未勾选条目始终硬排除 |
| 顶部思考提示 | 原生 DOM（`document.createElement` / `appendChild`） | 无（自带内联样式与 `@keyframes`，不依赖扩展 CSS / toastr / 主题变量） | 与宿主主题无关，固定深色胶囊 |
| 停用清理 | `WOA.teardown()` → `teardownPipeline()` + `teardownRollback()` + `clearThinking()` | 手动在控制台调用 | 不调用则由浏览器卸载页面时自然销毁；单文件版已确保该链路不被 tree-shake |

> 所有新增能力仍遵守「零静态宿主依赖」：宿主事件名来自 `getContext().eventTypes` 或内置常量表，缺失的键不会注册监听（不抛异常），也不影响核心任务循环。

## 6. v1.2.0 界面与桥接条目对宿主的要求

| 能力 | 首选宿主支持 | 缺失时降级 | 影响 |
| --- | --- | --- | --- |
| 聊天框旁入口 | `#send_textarea` 等常见输入框选择器 | 右下角悬浮按钮（`.wx-entry-fallback`） | 功能不变，只是位置不同 |
| 宿主重绘后补挂入口 | `MutationObserver`（`document.body` childList） | 不补挂 | 极端情况下入口可能消失，重新打开聊天即可 |
| 拉取模型 | OpenAI 兼容 `GET /models`（与 `chat()` 相同的 direct / proxy 通道） | 手动填写模型名 | 不影响任务执行 |
| 世界书条目写入 | `POST /api/worldinfo/get` + `/api/worldinfo/edit` | 写入失败时自动改用扩展提示位，并提示「宿主不支持写入世界书」 | 桥接协议不会丢 |
| 世界书条目读取校验 | 每次生成前查当前角色世界书是否仍含条目（按世界书名缓存） | 读取失败时沿用配置的模式 | 换角色卡后不会出现协议缺失 |
| TT 扩展存储 | `api.extension.store.setJson / tryGetJson / deleteJson / listKeys / listTables`（`tryGetJson` 返回 `{found, value}`） | localStorage | 与 v1.1.0 一致 |

兼容性红线不变：不使用 `Array.prototype.at` / `Object.hasOwn` / `toSorted` / `structuredClone` / `CSS.escape` / `:scope` / `:has` / `@layer` / `inset` 简写；动态文本一律转义。

## 7. v1.4.3 对宿主的要求（提示词 v6.0）

| 能力 | 首选宿主支持 | 缺失时降级 | 影响 |
| --- | --- | --- | --- |
| 插件 AI 看完整地图 | 无宿主依赖（纯前端组消息） | — | 每轮基础任务输入体量变大（地图 JSON 随插槽进 SYSTEM 段），这是有意为之 |
| 注入块写进本轮用户消息 | 聊天记录里最后一条用户消息 + 拦截器收到的 `coreChat` 各写一次 | 扩展提示位 `WOA_DIRECTOR`（在聊天记录之前，仅兜底） | 宿主时序不同导致聊天记录里取不到用户消息时才走兜底 |
| `<本轮用户输入>` | `getContext().chat` 最后一条用户消息 | `coreChat` 数组里的用户消息 | 历史层数设为 0 时输入仍在 |
| 区域地图底图 | 内置 SVG 由字符串拼出，不请求任何资源 | 不适用 | 默认零网络；只有显式选「联网真实地图」时才用 `<img>` 加载瓦片，任一块失败退回羊皮纸 |
| 地点档案持久化 | 同 §2 持久化分流 | 同上 | 旧存档 `schema 2 → 3` 自动迁移 |

仍未实测的点（需真机）：TauriTavern 安卓上注入块在用户消息里的实际落点、隐藏历史楼层用的正则是否把注入块一并屏蔽、内置 SVG 底图在安卓 WebView 里的渲染（渐变与 `<filter>` 一律没用，只用基础图元，风险很低）。

## 8. v1.5.1 双模式对宿主的要求

| 能力 | 首选宿主支持 | 缺失时降级 | 影响 |
| --- | --- | --- | --- |
| 正文落楼事件（主触发） | `getContext().eventTypes.MESSAGE_RECEIVED`（小写 `message_received`），签名 `(messageId, type)` | v1.5.0 只靠 `GENERATION_ENDED` 会漏触发；v1.5.1 两个都订阅，任一到达即可 | 维护的主触发点。事件名与签名必须按宿主常量取 |
| 生成结束事件（兜底） | `eventTypes.GENERATION_ENDED`（小写 `generation_ended`） | 不是所有路径都 emit（`hideStopButton` 的条件分支），所以只作兜底 | 靠 `maintainKey` 去重，不会跑两次 |
| 本轮正文读取 | `getContext().chat[messageId].mes`（优先）→ 扫最后一条非 user / 非 system → `.mes_text` DOM 兜底 | 全取不到 → 跳过本轮维护 | 不猜、不补，避免把上一轮正文当本轮事实 |
| 提示位可读（诊断） | `getContext().extensionPrompts['WOA_STAGE']` | 读不到只影响诊断，「宿主内状态块」显示未找到 | 用来区分「没写」与「界面不显示」 |
| 常驻提示位 | `setExtensionPrompt('WOA_STAGE', text, 1, depth, false, 0)` | 宿主裁掉扩展提示位时，状态块不生效 | 兜底方案是切慢速模式（走写回用户消息，一定能进） |
| 维护任务与正文互不阻塞 | `emit` 不 await 监听器 → 监听器内部自建 Promise 队列 | 若某分支宿主改为 await 监听器，维护仍能跑完，只是该轮结束后会有一次等待 | 两种情况都不会丢状态 |
| 上下文字数 | 无上限（状态块不截断） | — | 长副本靠「已清空房间折叠」控制体量，不靠截字 |

**为什么快速模式不改用「监听生成结束 + 立刻 emit 一次新生成」**：那会造成递归与用户视角的「莫名其妙多了一轮」。维护只改数据、不产生消息，所以它在监听器里默默跑完即可。

**Android 额外注意**：`MESSAGE_RECEIVED` 在 `finalizeIntermediaryMessage` 里 emit，此时 `chat[messageId].mes` 已写入，正常可读。若某些分支在 DOM 渲染后、数组 push 前就发事件，`readAssistantReply` 会退到 `.mes_text` DOM 兜底；两者都拿不到时**跳过本轮**而不是报错，下一轮状态块仍是旧数据，玩家只会看到地图晚一轮更新。


## 9. v1.5.2 新增能力对宿主的要求

| 能力 | 依据 / 用法 | 缺失时降级 |
| --- | --- | --- |
| 世界书条目读取 | `getContext().worldInfoGet()` / `worldInfoSave()`，只在任务规则为 `all` / `pick` 时才调用 | 规则为 `none` 时**完全不调用**，基础任务因此不产生任何世界书 IO |
| 世界书激活集 | `eventTypes.WORLD_INFO_ACTIVATED` 回调参数 `{ entries }`（条目数组） | 事件缺失 → 降级为「候选 ∩ ¬disable」；`none` 规则不受影响 |
| 数字 uid | 宿主 `worldInfoSave` 接受数字 `uid`；字符串 uid 会被前端过滤 | 仍会写文件，但面板里看不到；插件读完会核对条目是否真的存在 |
| 地图数据结构 | 纯本地对象计算（`buildRegion` / `levelTag` / `buildTranscriptHtml`），不依赖宿主 DOM 或新 API | — |
| 全文渲染 | 只往弹窗里塞 HTML 字符串，用宿主已有的 `.mes_text` 同款清洗口径（转义后拼） | 渲染异常时回落 `<pre>` 原文 |

**不引入的新 API**：v1.5.2 没有用到任何 v1.5.1 之外的新宿主接口，因此 TT / 官方 ST 的兼容矩阵与 v1.5.1 相同；差异只在「世界书读取次数」上（基础任务从「每轮全量」降为「0 次」）。
