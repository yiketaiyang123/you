# Changelog

## v1.5.1

**修快速模式在真机上的三个「看起来没生效」：维护不触发、状态块第二轮起丢失、诊断说不清到底写没写。**

### 为什么改

v1.5.0 的时序设计是对的，但真机上（TauriTavern / Android）用户看到的是：诊断里「状态块 653 字」，可「地图维护：本轮尚无记录」，聊天里也找不到任何注入。三个独立原因叠在一起：

1. **`GENERATION_ENDED` 不是可靠事件**。官方 ST 的 `GENERATION_ENDED` 是在 `hideStopButton()` 的 `if` 分支里 emit 的（`script.js:3532-3537`）——只有「停止按钮当时可见」才发。TT 的非流式分支 / 部分宿主一条都不发，维护自然永远不跑。`MESSAGE_RECEIVED` 才是正文落楼后必发的（`script.js:3799`），且带 `messageId`。
2. **状态块被「优化」掉了**。v1.5.0 为了不抖动 prompt，写成「文本没变就跳过 `setResidentPrompt`」。但 `extension_prompts` 是宿主侧对象，生成开始时可能被重建，第二轮起「文本没变 → 不写 → 本轮读不到」。
3. **诊断只说自己算出的长度**，没验证宿主里是否真有这个提示位，也没说隐藏规则装没装上——用户无法区分「没写」和「写了但界面不显示」。

### 修复

| 问题 | 做法 |
| --- | --- |
| 维护不触发 | 主触发改挂 `MESSAGE_RECEIVED(messageId, type)`，`GENERATION_ENDED` 降为兜底；两者按「楼层号 + 正文长度 + 前 32 字」去重，swipe 换文本才重跑 |
| 状态块丢失 | 每次发送（`GENERATION_AFTER_COMMANDS` 快速分支）都 `ensureStagePrompt(…, { refresh: true })` 强制重写；诊断新增「已写 N 次」 |
| 正文读不到 | `readAssistantReply(messageId)` 支持按楼层精确取；宿主没暴露 `chat` 数组时从 `.mes_text` DOM 兜底 |
| 切聊天误触发 | `lastUserTurn` 记 `chatId`，`CHAT_CHANGED` 时作废；加载历史不会跑维护 |
| 诊断说不清 | 新增「宿主内状态块」（读 `getContext().extensionPrompts['WOA_STAGE']`，给出 position / depth / 字数）与「隐藏规则」（已安装 / 宿主不支持 / 快速模式无需） |

### 新增：手动校准 / 手动维护

快速模式的地图是事后维护的，测试和排错都需要「立刻来一次」：

- **手动校准**（开放场景）：调一次插件 AI，按上文重算玩家位置、氛围、附近地点；**不写任何正文**，只结算数据并刷新区域地图与尾框。
- **手动维护**（封闭场景）：拿最后一条 AI 正文重跑一次维护，成功后地图、状态块、小地图一起刷新。维护失败不必再重新生成正文。
- **预览状态块** / **立即重写状态块**：把当前三段文本原样弹出，并附宿主内快照，用于确认「正文 AI 到底看得到什么」。

入口：设置 → 维护 → 手动校准 / 维护；运行状态底部两个按钮；控制台 `WOA.calibrate()` / `WOA.maintain()` / `WOA.stage()`。

### 关于「聊天里看不到注入」

这是快速模式的设计，不是 bug：状态块走常驻提示位（`IN_CHAT` + `depth 1` + `SYSTEM`），宿主在组装提示词时把它插在本轮用户输入**之前**，不写进 `chat[i].mes`。所以聊天界面里不会出现任何注入段落，也不会有「隐藏注入块」需要处理——设置页在快速模式下把该开关标为「快速模式无需」，切到慢速才恢复原本的隐藏行为。

### 验证

- `selftest.mjs` **73/73**（新增：手动校准走前置外壳 + `<校准请求>`，不含 `<本轮正文>`）。
- `verify.py` 全过（新增 v1.5.1 接线检查：`MESSAGE_RECEIVED` 订阅、发送前强制重写、手动工具、`readPromptSlot`）。
- 烟测新增 `[13c]`；`[13b]` 改为 `message_received` 触发，并验证 `generation_ended` 兜底不重复维护。

---

## v1.5.0

**新增「快速模式」并设为默认：正文 AI 先写，地图在后台追，玩家只等一次。**

### 为什么改

v1.4.3 的链路是对的，但每轮都要串行等两次 AI：插件 AI 出简报（1~3s）→ 正文 AI 叙事（5~15s）。玩家体感是「点了发送要愣一下才动」。慢的不是模型，是**把两次调用放在了同一条关键路径上**。

### 新的时序

```
用户发送
 ├─ 若上一轮维护未完成 → 等（上限 20s，超时用旧状态放行）
 ├─ 常驻状态块自动插入 prompt（不现拼、不写输入框、不点按钮）
 └─ await 正文 AI → 显示
      └─ 异步：插件 AI 读「本轮正文 + 前文剧情」→ 输出结构化 patch → 合并 → 更新状态块
总等待 = 正文 AI 一次
```

慢速模式（v1.4.3 的发送前简报）完整保留，设置页「叙事节奏」一键切换。

### 三个机制

1. **常驻状态块**：`setExtensionPrompt('WOA_STAGE', …, IN_CHAT, depth 1)`。三段结构——
   - `【当前】` 当前房间完整元素 + 全部出口；
   - `【已探索】` 按 BFS 步数排序，保留 `连接：方向·邻居（未探）`，仍有剩余内容的展开、清空的折叠成一行；
   - `【相邻 · 未进入】` 与当前房间直接相连且未探索的房间，**给全部元素**并标注「角色尚不知情」，附 `threshold_hint` 门槛线索。

   只在文本真的变化时重写，不抖动 prompt；**内容不截断**。

2. **维护任务**：`GENERATION_ENDED` 触发，串行队列（排队期间只保留最新一份）。输入 = 完整地图 + 前文剧情 + 本轮输入 + **本轮正文**（维护的唯一事实来源）。输出 = 结构化 patch + `notice` 枚举，**不写任何自然语言段落**——给正文 AI 的视图由代码从数据拼。

3. **新增节点**：正文写出地图上没有的空间时，`new_nodes` 补建。单轮最多 1 个、必须与当前节点相连、`grid_pos` 由代码按父节点方位分配（模型给容易重叠）。

### 防剧透

不靠「少给信息」，靠**分层标注**：相邻未进入的房间给全部元素（否则正文 AI 会凭空编房间和敌人，维护再改就自相矛盾），但明确标「角色尚不知情，仅作准备资料」，并只允许在推门前描写 `threshold_hint` 里的声/光/气味。

### 提示词

- 新增 `daily_maintenance_fast` + `slot_map_explore_fast`（v6.1），与 v6.0 并存；
- `closed_map_gen` 同步升 **v6.1**：节点上限 3–12，每个房间要有 `threshold_hint`（node_1 留空）；
- 慢速用的 `daily_maintenance` / `slot_map_explore` / `worldbook_bridge` **保持 v6.0 一字未改**——慢速分支的行为必须与 v1.4.3 完全一致，才敢让人随时切回去；
- 插件 AI 的输出从「JSON + director_guide」变为「纯 JSON + notice 枚举」。

### 兼容与迁移

- 老配置没有 `narrativeMode`，直接落 `fast`（默认即新行为）；想回旧链路就切「慢速」。
- `threshold_hint` 加入 patch 白名单（第 8 个可变字段）。
- 慢速模式的提示词、注入格式、桥接条目全部不动。

### 验证

- `selftest.mjs` **72/72**（新增快速模式外壳、状态块三段、新增节点校验与合并、BOOTSTRAP 不改状态）。
- `verify.py` 全过（含新增的 7 份资产同步与版本校验、「v1.5.0 接线齐全」一节）。
- 无头浏览器烟测双模式全绿：**官方 SillyTavern 169/169 · TauriTavern 170/170**。
- 烟测新增 `[13b]`：快速模式点发送不调前置、`GENERATION_ENDED` 触发维护、`<本轮正文>` 进入维护输入、插槽是 `<封闭地图完整数据>`、诊断记录模式与耗时。

---

## v1.4.3

**修「点发送不等待、没有注入」——这次换到宿主真正会 await 的钩子上。**

### 根因：前两条通道都不在发送主链上

对着官方 ST `release` 的 `script.js` 逐行核过时序：

```
Generate()
 ├─ await emit(GENERATION_STARTED)
 ├─ processCommands(...)                       // 斜杠命令
 ├─ await emit(GENERATION_AFTER_COMMANDS)      // 4321 行 ★ 监听器被逐个 await
 ├─ ping / 群聊分支 ...
 ├─ textareaText = $('#send_textarea').val()   // 4401 行 ★ 此时才读输入框
 ├─ $('#send_textarea').val('')                // 4402 行 ★ 读完立刻清空
 ├─ await sendMessageAsUser(textareaText)      // 4453 行 → chat.push
 └─ 组装 prompt → 发正文 AI
```

- `EventEmitter.prototype.emit` 在 ST 里是 **async 且逐个 `await listeners[i]()`**（`public/lib/eventemitter.js`）。所以 `GENERATION_AFTER_COMMANDS` 是**唯一能真正卡住生成**的位置——监听器不 resolve，Generate 就走不到发请求那一步。
- 我们之前用的 `generate_interceptor` 只有官方 ST 会调，TT 不执行；`chat_completion_prompt_ready` 也不是所有宿主都实现。两者都不在「点发送」这条链的必经之路上，所以表现为「秒发、无注入、基础任务根本没启动」。
- 另一个关键细节：`textareaText` 是 **4401 行才读**的局部变量。所以在这个事件里把注入写回输入框，ST 随后读到、清空、`chat.push`、组装 prompt——**本轮请求必然带上**，不需要改聊天记录，也不需要依赖任何拦截器。

### 改法

- **主通道 `GENERATION_AFTER_COMMANDS`**（对齐 ananke / 千千结的做法）：
  - 过滤 `dryRun`、`regenerate / swipe / quiet / impersonate / continue`、`automatic_trigger / quiet_prompt`——这些没有「本轮玩家输入」，不介入；
  - 从 `#send_textarea` 读玩家原话（此时还留着），跑基础任务；
  - 跑完把「玩家原话 + 注入块」写回输入框（写前核对原话没变，避免覆盖玩家在等待期间新打的字）；
  - 写失败（输入框已被清空等时序差异）才回落 `setPrompt('WOA_DIRECTOR')`。
- **三条兜底**：`generate_interceptor`（官方 ST）、`chat_completion_prompt_ready`（chat completion 请求数组）、`GENERATE_AFTER_COMBINE_PROMPTS`（纯文本补全的整段 prompt）。主通道成功后，兜底只做「把同一份注入补进自己的数组」，绝不重复调 API。
- **同一轮判定改为「玩家原话 + 3 分钟时间窗」**：`AFTER_COMMANDS` 时本轮用户消息还没进 chat，等拦截器 / prompt_ready 到达时 `chat.length` 已经 +1，**不能再用长度做键**（v1.4.2 的 `claimedKey` 在跨通道时对不上）。改用 `pendingTurn`，顺带解决连点 / 宿主重试导致的重复调用。
- `getGenerationKey(inputOverride)` 支持外部传入本轮原话（避免在 `AFTER_COMMANDS` 阶段取到上一轮输入）。

### 注入块不再碍眼

写回输入框意味着注入块会跟着用户消息存进聊天记录并显示。新增 `ui/hide_injection.js`：借用宿主**正则扩展**注册一条 `markdownOnly` 规则（`placement: [1]` = USER_INPUT，id 固定 `woa-hide-injection`）。

- 渲染消息时 ST 传 `isMarkdown: true`（script.js:1862），规则生效 → 界面上只剩玩家原话；
- 拼 prompt 时（script.js:4503 不传 `isMarkdown`）规则**不生效** → 发给正文 AI 的内容一字不少。
- 宿主没装 / 禁用了正则扩展时静默跳过，不影响拦截与注入。
- 设置页「数据与诊断 → 聊天界面」新增开关（默认开），关闭后恢复显示。

### 诊断更直白

「运行状态」新增：

- **主通道**：`GENERATION_AFTER_COMMANDS` 触发了几次（`0 次` = 宿主没走标准发送流程，一眼定位）；
- **兜底通道**：拦截器 / prompt_ready / after_combine 各自的触发次数；
- **注入落点**：写回发送框 / 写请求数组 / 扩展提示位（降级）；
- 最近一次结果标明是哪条通道。

### 验证

`selftest.mjs` **67/67**；`verify.py` 全过；无头浏览器烟测官方 ST **161/161**、TauriTavern **162/162**。新增 `[4c]`：宿主触发 `GENERATION_AFTER_COMMANDS` 后基础任务只跑一次、注入写回发送框且排在原话之后、同一轮重复触发不重复调 API、`dryRun` / `regenerate` 不介入。

## v1.4.2

**修真机上的两处硬故障：基础任务没启动、桥接条目搜不到。**

### 1. TauriTavern 上基础任务根本没跑

现象：点发送后没有任何等待，也没有注入块，直接发给正文 AI。

原因：`manifest.generate_interceptor` 只有官方 SillyTavern 会调；TT 虽然把函数挂到了 `window`，但 `Generate` 流程里不执行它。函数存在 ≠ 会被调用，所以日志里「管线已安装」一切正常，实际一次都没跑。

- 新增 **`chat_completion_prompt_ready` 通道**：请求数组已组装、尚未发出时触发，payload `{ chat, dryRun }`。基础任务在这里跑，注入直接写进 `chat` 里最后一条 user 的 `content`——这是 TT 上唯一能改到「本次真正发出去的内容」的位置。
- 两条通道用 **generation key 互斥**（`claimedKey`）：官方 ST 上拦截器先认领，prompt_ready 只把已产出的文本补进数组，不会二次调 API；TT 上拦截器不被调用，prompt_ready 接管。
- `dryRun`（宿主算 token）时**不介入**，不会白烧 token。
- 拦截器改成**模块加载即挂载**（不再等 `boot()` 走完），`installPipeline` 里先挂拦截器再订阅事件，单个事件订阅失败不影响其它。
- 诊断页「运行状态」新增：拦截器是否注册、本轮走了哪条通道、最近一次结果、注入长度。

### 2. 桥接条目写进去了但搜不到

现象：设置页提示注入成功，世界书面板搜「桥接」没有任何结果。

原因有两个：
1. **`uid` 写成了字符串** `'woa_bridge_map_explore'`。SillyTavern 的世界书条目 `uid` 必须是数字，前端按数字建索引，字符串条目会被静默丢掉——所以「读回校验」看在文件里，面板里却没有。
2. **`key` 是空数组**。世界书面板的搜索框按触发词匹配，空 key 的条目搜不出来。

- `uid` 改为取现有最大 `uid + 1`（已有条目复用原数字 uid）；识别改用 `comment`，兼容旧字符串 uid。
- `key` 补 `['WOA', '桥接']`（`constant=true` 的常驻条目不参与激活，这两个词只为让玩家搜得到）。
- 默认注入方式改为**世界书条目**（`bridgeMode = 'worldbook'`）。老配置里存的上一版默认 `prompt` 做一次性迁移；玩家显式选过（`bridgePrefSet`）就尊重选择。
- **缺条目自动补写**：每轮 `keepBridge` 检查世界书，没有就写一次；连续失败退避 5 分钟并回落扩展提示位，诊断页显示实际生效方式与所在世界书。
- 桥接条目从「世界书条目选择」列表里排除（它只给正文 AI 看，不是玩家的世界观数据）。
- 读回校验加上内容前缀比对，避免读到旧缓存里的同名条目就报成功。
- 世界书名解析补一个 DOM 兜底：角色卡没绑定世界书时，读世界书面板下拉里当前选中的那本。

### 验证

`node --check` 全过；`selftest.mjs` 66/66；`verify.py` 全部通过；无头浏览器烟测官方 ST **161/161**、TauriTavern **162/162**（新增 [4b]：宿主不调拦截器时由 prompt_ready 注入、dryRun 不介入、uid 是数字、触发词能搜到）。

## v1.4.1

**地图页换掉真实地图；空态说清「为什么还没定位」。** 只动界面与底图，提示词、数据链路、校验与注入格式一律没变。

### 底图：不再默认拉真实地图

- 新增 `ui/map_art.js`：两套**内置 SVG 示意底图**，按地名确定性生成（同一地点永远同一张），不联网、不发任何请求。
  - **羊皮纸**（西幻 / 中世纪）：做旧纸面、主峰与雪顶、手绘林、海岸与波纹、罗盘玫瑰、双线边框、暗角。
  - **水墨**（修仙 / 武侠）：宣纸底、两层淡墨远山、云气、苔点、远鸟、远树、朱印、水面。
  - 版式统一**中间留白**：装饰压四角与边缘，避免和点位标签打架。
- 默认风格改为**羊皮纸**（`regionMap.style = 'parchment'`）。真实地图（OpenStreetMap，省道编号与真实村名）只作为「现代 / 都市题材」的可选项保留。
- 老配置迁移：只有 `online: true` 且**自己填过瓦片模板**的才算真要联网；只吃默认值的自动归羊皮纸。
- 设置页「区域地图底图」从开关改成三选一：羊皮纸 · 西幻 / 水墨 · 修仙 / 联网真实地图；瓦片地址输入框只在联网时出现，文案标明「只有现代 / 都市题材才建议用」。
- 联网时仍先铺内置羊皮纸，瓦片失败不留白；署名从 `© OpenStreetMap contributors` 按风格显示。

### 空态：把诊断写在脸上

- 「尚未定位」不再只说「聊上几句就有了」，直接列出三种成因（没配可用 API / 没勾「地图与空间探索」/ 基础任务调用失败），并指向 设置 → 数据与诊断 → 本轮收发全文。

### 验证

`node --check` 全过；`selftest.mjs` 66/66（新增底图风格与迁移断言）；`verify.py` 全部通过；无头浏览器烟测官方 ST **139/139**、TauriTavern **140/140**（新增 [5b] 底图风格切换：默认羊皮纸 → 水墨 → 联网取瓦片 → 切回）。

## v1.4.0

**采用用户重构的提示词 v6.0，插件按它重新适配。** v1.3.0（提示词 v5.0）是照错误的提示词做的，已作废，不再作为依据；仍沿用的只有三点——给正文 AI 的数据写进本轮用户输入之后、桥接协议经宿主缓存写入、桥接条目不发给插件 AI。

### 提示词（权威源：`prompts/source/*.txt`）

- 三份 v6.0 **逐字采用**：`世界助手基础任务`（外壳，纯容器）、`地图与空间维护插槽`（在用户修订稿上适配 9 处：开放场景位置上报、地点档案、简报书写规范、补回戒备等级、本轮输入与前文剧情的分工）、`地图与空间探索任务`（建图，v6.0「地图关卡构造员」版）。外壳另有一份只动 3 行的修订稿，用来区分 `<前文剧情>` 与 `<本轮用户输入>`。
- `worldbook_bridge` 标为 **v6.0 临时默认稿**：桥接协议由用户重写，内置文本只保证与当前注入块格式对得上。

### 数据与链路

- **插件 AI 看得到完整地图**：`{{INPUT_MAP_STATE}}` 十键（`scene_mode` / `full_coordinate` / `full_map_structure` / `location_key` / `facility_name` / `parent_open_coordinate` / `current_node_id` / `alert_level` / `facility_index` / `known_places`）填进插槽的 `<地图与地点数据>`，随插槽拼进外壳 SYSTEM 段。未探索房间与未开启容器的 `contents` 都在——插件 AI 是桥梁，负责推演其他房间的动向；正文 AI 只通过简报了解当前房间；玩家只看打码视图。
- **输出回到单一 JSON**：撤销 v1.3.0 的纯文本通道。`modules_output.map_explore` 下 `open_state` 与 `closed_state_patch` 互斥；给正文 AI 的简报在 `director_guide` 字符串里（JSON 是信封，文本是信）。
- **前文剧情与本轮输入分开**：`<前文剧情>` 只含本轮之前的楼层；`<本轮用户输入>` 单独给，历史层数设为 0 时也在。两处都剥掉插件自己写进用户消息的注入块。
- **简报清洗**：声明句由代码加；`{方向}` 由代码按真实地图生成（`西北侧` 这种东西在前的写法）；`{中立}` / `{人物}` 小节并入 `{异动}`；空的小节连标题一起去掉；物件开启状态以真实数据改写，已开启的不再带开启条件；内容行由代码结算后填。
- **戒备等级补回**：`closed_state_patch.alert_level`；模型漏写或枚举外时保持当前值。
- **开放场景位置上报与地点档案**：`open_state.nearby_places [{name, direction, summary}]` 并入 `state.place_archive`（保留旧附近地点与已知坐标、按已建档场所名归一）；路牌由档案出（`东南 · 前往：灰岩镇` / `东北 · 进入：灰岩矿洞`）；注入块用 `<场景信息>`：`{氛围}` `{天气}` `{方向}`。
- **离开存档**：`LEAVE_CLOSED` 须同时满足本地在封闭场所内 + `persist_closed_map=true`，先把当前地图定稿落盘（`drafting=false`、写真实到访时间、登记清单），再转开放；落盘失败不切态。
- **断链修复**：叙事事实说玩家已在封闭场所内而本地没有这张地图 → 本轮**不改任何状态**，只置 `bootstrap_pending` 并注入 `<场景提示>` 固定文案；其后的建图在正文末尾补 `<!-- BOOTSTRAP: MID_SESSION -->`，按中途补建处理（冷启动同样补）。
- **建图世界观画像九项**：`worldbook_constraints` 从四项扩到九项（新增 `worldview_type` / `power_system` / `setting_anchors` / `naming_style` / `forbidden_elements`）。
- 状态对象 `schema: 3`：新增 `place_archive`、`facility_keys`、`bootstrap_pending`；旧存档的 `open_road_signs` 自动迁移成 `nearby_places`。

### 地图页

- **两个页签、始终只有一个页面**：`区域地图`（开放场景，界面参考千千结：面包屑坐标链 + 联网底图 + 相对方位点位 + 附近地点列表）与 `导航地图`（封闭场所，玩家所见）。去掉地图页的「完整结构」视图。
- 进入封闭场所后区域地图**保持进入前的样子、不更新**，进入的场所高亮为「你在这里」。
- 不在封闭场所时导航地图只显示「自由探索吧，在你需要时他就会存在。」。
- 区域地图**底图可联网**（默认 OpenStreetMap 瓦片，设置页可关、可换模板）；任一块瓦片加载失败整张换回内置底图。
- 完整结构文本只在设置页「数据与诊断」里看。

### 工程

- `tools/selftest.mjs` 重写为 9 组 66 项（用三份提示词里的输出示例跑通校验 → 结算 → 注入）；`tools/verify.py` 改到 v6.0 契约；`tools/smoke_test.py` 重写为 14 节流程。自测暴露并修掉的真实问题见交付说明。
- `manifest.json` 版本 `1.4.0`；设置页页脚「世界优化助手 v1.4.0 · 提示词 v6.0」。

### 验证

`node --check` 全过；`selftest.mjs` 66/66；`verify.py` 全部通过；无头浏览器烟测官方 ST 133/133、TauriTavern 134/134。烟测是模拟宿主，不是真机。

### 待实机确认

TauriTavern 安卓上注入块在用户消息里的落点；联网底图在真机网络下是否取到；隐藏历史楼层用的正则是否把注入块一并屏蔽。

---

## v1.3.0（已作废）

> **2026-12-06 作废**：这一版是照错误的提示词做的（用户没有认可 v5.0 文本简报方案）。下文保留作记录；v1.4.0 起以用户重构的 v6.0 为准。

**提示词文本化，地图信息改注入到本轮玩家输入之后。** 起因是用插件真实代码对照 SillyTavern 1.19.1 源码做了「正文 AI 实际所见」模拟，查出两个结构性问题：

1. v4.0 把**完整地图 JSON**（含未探索房间、未开启容器的内容）整包发给插件 AI，token 大，防剧透全靠模型自觉；
2. 导演指令走扩展提示位，而该位置实际在**聊天记录之前**——也就是出现在玩家输入**前面**，违反了「给正文 AI 的数据必须在用户输入之后」的硬规则。此前「深度 0 = 用户输入之后」的结论是错的，已在备忘录 §22 更正。

### 改动

- **插件 AI 只看当前房间**：发给它的地图数据改为 `<当前地图节点>` 文本块——当前房间的敌对 / 物件 / 异动现状 + 可去方向清单；相邻房间只给名称与探索状态。完整地图留在本地供校验对照，不再进消息体。
- **输出改纯文本**：`<地图节点信息>` + `{房间}{敌对}{异动}{物件}` 小节，或开放场景的 `<场景信息>` + `{环境}{尾框}{路牌}{导演}`，末尾接 `{状态}`。小节按实际情况可整节缺失。
- **`{方向}` 由代码生成**：方位按网格推出，标注「已探索 / 未探索 / 来的方向 / 出口 / 密道」；模型不写方向，杜绝虚空造房间。`previous_node_id` 只在真正移动时更新。
- **注入位置**：简报追加到聊天记录里最后一条用户消息与本次请求数组各一次；写前先剥旧块，swipe / 重新生成不叠加；读用户原话与聊天上下文时同样剥掉。
- **注入块采用旧版格式**：固定声明句「以下内容不是用户输入，而是由辅助创作系统提供的创作建议和素材……」+ `<地图节点信息>` + 花括号小节标题。
- **未开启物件内容由代码决定**：模型写的「内含：」「？？？[未搜寻/未开启]」行一律丢弃；结算后按真实状态打码或填真实内容。
- **纯文本通道**：不要求 JSON 输出、不预填充；推理模型的思考段在入口处剥掉；返回空内容时重试一次。
- **桥接协议 v5.0**：改为讲 `<地图节点信息>` 的用法与 `{方向}` 约束。写入角色卡世界书时改走宿主自带的保存接口，**写盘的同时刷新宿主缓存**（此前只写文件，正文 AI 当轮读不到）。条目位置改为系统位置、深度 0。桥接条目不发给插件 AI。
- 尾框路牌带方位，与 `{方向}` 小节对得上。
- 清掉 `buildDailyMessages` 的死参数 `mapState`。

### 兼容

- 状态对象仍是 `schema: 2`，新增 `previous_node_id`，旧存档自动补齐。
- 模型若仍返回 v4.0 的 JSON 结构，照常读取与结算，只是没有文本简报、由导演指令兜底注入。
- **桥接协议**：没编辑过的玩家升级后自动换成 v5.0 协议；编辑过的仍用编辑稿，需在设置页点「恢复默认」才会换成 v5.0 协议。
- 建图任务 `closed_map_gen` 未改动（仍是 v4.0）。

### 验证

`verify.py` 12 组全绿（契约标记更新到 v5.0，新增 v1.3.0 接线检查）；`selftest.mjs` 71 项；无头浏览器烟测双模式全绿（官方 ST 96 项 / TauriTavern 97 项），新增覆盖：插件 AI 输入不含地图 JSON、简报注入位置、幂等、内容打码、桥接经宿主缓存写入与无接口时回落。

---

## v1.2.1

**去掉全部内容截断、API 超时默认 5 分钟。** 起因是实机反馈：大角色卡一次输入七八万字符，被插件自己截掉；30 秒超时太短，插件 AI 还没返回就被判超时。

### 改动

- **不截断**（全文发送给插件 AI）：世界书、最近 N 层聊天、该轮正文、破限头部 / 附加设定、桥接协议正文、导演指令、收发全文；校验器各字段不再截字；开放路牌不再限 8 条；标签数不再限 24 个。
- **可见历史楼层按设置值生效**：此前设置页能填 0–12，实际被钳制在 2–6 层；现在填多少发多少，0 = 不带历史。
- **API 超时默认 5 分钟**（`DEFAULT_TIMEOUT_MS = 300000`）。旧存档里等于旧默认值 30000 的自动升级，玩家自己填过的值不改；设置页小窗默认值同步。
- **模型输出上限** `max_tokens` 2048 → 8192：9 个房间的地图 JSON 此前容易被截成非法 JSON。
- 提示词 `slot_map_explore` 中「导演指令 150 字内」的要求同步去掉。

### 未改动

- 导演指令的注入方式与位置（见备忘录 §21）。
- 桥接协议写入世界书的实现（实机反馈未生效，排查结论记在备忘录 §21，待确认后修）。

### 保留的两处

- 分析筛选任务里每条世界书仍只发前 200 字摘要（提示词定义的审计用途）。
- 运行日志仍只保留最近 200 条。

### 验证

`verify.py` 11 项、`selftest.mjs` 57 项、无头浏览器烟测双模式全绿。

---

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
