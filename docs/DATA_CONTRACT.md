# 数据契约（提示词 v6.2 / 插件 v1.5.2）

本文件是代码与 7 份提示词资产之间的**唯一契约说明**。实现以 `core/schema_validator.js`、`core/state_machine.js`、`prompts/index.js` 为准。

> 版本口径：`daily_maintenance_fast` / `slot_map_explore_fast` / `closed_map_gen` 为 **v6.1**；`worldbook_bridge` 为 **v6.2**（用户版桥接 4.0）；慢速仍在用的 `daily_maintenance` / `slot_map_explore` 保持 **v6.0**；`filter_init` **v2.0**；状态对象 `schema: 3`（v1.5.2 只加了 `open_state.region_name` / `region_kind` 两个可选字段，旧存档自动补空串，不升 schema）。
> **v6.1 是提示词的权威源**，一切修改在它们之上进行。v6.0 的「只有前置简报」契约已被 v1.5.0 的双模式取代，但慢速分支的行为与 v6.0 完全一致。
> 本文件**取代**旧的 v2.1 / v4.0 / v5.0 / v6.0 契约文档（B13 坐标注入链路已整条撤回）。

---

## 1. 架构与心智模型

| 角色 | 对应资产 | 职责 |
| --- | --- | --- |
| **大脑** | `daily_maintenance`（慢速外壳）· `daily_maintenance_fast`（快速外壳） | 纯容器。不定义任何具体功能 / 输出，只持有身份、通用铁律与插槽挂位。两份外壳只有身份与时序不同 |
| **维护规则** | `slot_map_explore`（慢速）· `slot_map_explore_fast`（快速） | 拼进外壳 `{{ACTIVE_MODULE_SLOTS}}`。开放场景上报位置与附近地点；封闭场景按房间维护；离开存档；断链修复。快速版额外支持 `new_nodes` / `threshold_hint` / `notice` |
| **工具** | `closed_map_gen` | 地图与空间探索任务。工作台尚无该场所地图时被调用一次，产出完整封闭地图（含 `threshold_hint`） |
| **工作台** | 地图页面 | 「区域地图」（开放）与「导航地图」（封闭）两个页签 |
| **桥** | `worldbook_bridge` | **v6.2**。常驻注入正文主 AI：讲空间状态参考怎么用、纯净叙事、入口停笔并末行发 `MAP_SIGNAL` |
| **初始化审计** | `filter_init` | 新聊天开局单次，识别规则条目，不进闭环 |

**插件 AI 是桥梁**：完整地图只有它看得到，负责推演其他房间的动向。正文 AI 在快速模式看**常驻状态块**（代码从地图拼），在慢速模式看 `director_guide` 简报（模型写、代码清洗）。玩家只看打码视图。

**两层激活判据，互不替代：**

- **组装期（代码负责）**：玩家功能开关决定**哪些插槽被拼进主干**，以及**用哪一套外壳**（快速 / 慢速）。开关全关 → 跳过基础任务 API（0 token）。
- **运行期（模型负责）**：`scene_mode` 与 `full_map_structure` 是否为 `null`，决定本轮走开放 / 封闭 / 断链修复分支。

**JSON 是信封，数据是信**：插件 AI 只输出一个 JSON。快速模式下 JSON 就是全部产出（无文本字段）；慢速模式额外带 `director_guide` 字符串。

**双模式分工（v1.5.0）**：

| | 快速（默认） | 慢速（v1.4.3 行为） |
| --- | --- | --- |
| 触发时机 | `GENERATION_ENDED`（正文写完） | `GENERATION_AFTER_COMMANDS`（生成前，`await`） |
| 正文 AI 拿到的空间信息 | 常驻状态块（`WOA_STAGE` 提示位，代码拼） | `director_guide` 清洗后追加到本轮用户消息之后 |
| 是否写聊天记录 | **不写** | 写（并可用正则隐藏） |
| 调用顺序 | 正文 → 插件 | 插件 → 正文 |
| 事实来源 | `<本轮正文>`（唯一） | 模型读 `<前文剧情>` 推演 |
| 用户的等待 | 只等正文 AI | 插件 AI + 正文 AI 两次串行 |

---

## 2. 基础任务的输入

### 2.1 消息结构

**慢速外壳 `daily_maintenance`（生成前跑）**

```
SYSTEM = {{JAILBREAK_HEADER}} + 外壳 SYSTEM 身份与铁律 + {{ACTIVE_MODULE_SLOTS}} + <附加设定>{{ADDITIONAL_SETTINGS}}</附加设定>
USER   = <背景设定>{{ACTIVE_WORLDBOOK}}</背景设定>
       + <前文剧情>{{CHAT_CONTEXT_JSON}}</前文剧情>        ← 只含本轮之前的楼层
       + <本轮用户输入>{{user_input}}</本轮用户输入>        ← 单独给；历史层数为 0 时也在
```

**快速外壳 `daily_maintenance_fast`（正文写完后跑）**

```
SYSTEM = {{JAILBREAK_HEADER}} + 外壳 SYSTEM 身份（事后维护、不写剧情、不写文本）+ {{ACTIVE_MODULE_SLOTS}} + <附加设定>…</附加设定>
USER   = <背景设定>{{ACTIVE_WORLDBOOK}}</背景设定>
       + <前文剧情>{{CHAT_CONTEXT_JSON}}</前文剧情>
       + <本轮用户输入>{{user_input}}</本轮用户输入>
       + <本轮正文>{{assistant_reply}}</本轮正文>          ← v6.1 新增：维护的唯一事实来源
```

- 插槽全文拼进 SYSTEM 段，**拼之前先把它自己的 `{{INPUT_MAP_STATE}}` 填成 JSON**（`fill()` 单次替换，插入的文本不会被二次展开）。
- 占位符名大小写都认（外壳的 `{{user_input}}` 是小写）。建图 SYSTEM 里的 `{{完整地理坐标链-封闭场所名称}}` 是用户原稿里的示例字面量，不是占位符，不替换。
- `<前文剧情>`（`getHistoryContext(limit)`）：最后一条用户消息**之前**的楼层，默认 4 层，由设置页「历史楼层」控制；用户消息里的注入块与 `MAP_SIGNAL` 注释都剥掉。
- `<本轮用户输入>`（`getUserInputFromRequest`）：先取聊天记录最后一条用户消息，取不到再从本次请求的数组取；同样剥掉注入块。
- **`<本轮正文>`（`readAssistantReply`，仅快速模式）**：从聊天记录**倒着**找最后一条既非 `is_user` 也非 `is_system` 且 `mes` 是字符串的消息，剥掉 `<!-- MAP_SIGNAL … -->` 与插件自己注入的块后全文给出去。取不到（比如纯 API 触发、或消息还没落到 chat 数组）就跳过本轮维护，**不猜、不补**。

### 2.2 `{{INPUT_MAP_STATE}}`（插槽的地图数据块，十二键恒在）

慢速插槽里这个块叫 `<地图与地点数据>`，快速插槽里叫 `<封闭地图完整数据>`；**内容完全相同**，只有名字和附带的字段说明不同（快速版多解释了 `threshold_hint` 与 `previous_node_id`）。

```jsonc
{
  "scene_mode": "OPEN | CLOSED",
  "full_coordinate": "阿斯塔利亚北部-灰岩镇西北",
  "region_name": "灰岩镇",                  // v1.5.2：当前区域名（城/镇/村/山/野外…）
  "region_kind": "城镇",                    // v1.5.2：七类之一，见 §15
  "full_map_structure": { /* 完整原始地图，见 §5；工作台未挂载时 null */ },
  "location_key": "阿斯塔利亚北部-灰岩镇西北-灰桦岭-古石冢 | null",
  "facility_name": "古石冢 | null",
  "parent_open_coordinate": "阿斯塔利亚北部-灰岩镇西北-灰桦岭 | null",
  "current_node_id": "node_2 | null",
  "alert_level": "平静 | 局部骚动 | 全面戒备合围 | null",
  "facility_index": [{ "name": "古石冢", "location_key": "…" }],   // 已建档封闭场所
  "known_places": [{ "name": "灰桦岭", "full_coordinate": "…", "summary": "…" }]  // 地点档案去重
}
```

- `full_map_structure` 是**完整原始地图**：`nodes` 全部房间、每房间 `rpg_elements`、`hidden_connections`，含未探索房间与未开启容器的 `contents`。**不脱敏、不删字段**（P3）。其中 `current_node_id` / `alert_level` 以代码状态覆盖。
- 只发当前这一张地图，严禁把其他未渲染的地图塞进来。
- 后五个封闭场景键在 `CLOSED` 时于顶层镜像一份，字段说明里不用写它们藏在哪。
- `region_name` / `region_kind`（v1.5.2 新增）恒在，`OPEN` / `CLOSED` 都有；模型用来告诉插件「我现在在哪一层区域、它是什么类型」，跨区域移动时才需要改，原地不动原样回传。缺失时写空串，**不写 `未知区域`**（坐标清洗规则见 §20）。
- `story_timestamp` 不再发给模型（它是状态里的 `timestamp_sync`，没有提示词字段让模型更新，永远是一个值）。

---

## 3. 基础任务的输出（单一 JSON）

```jsonc
{
  "modules_output": {
    "map_explore": {
      "scene_mode": "OPEN | CLOSED",
      "full_coordinate": "…",
      "notice": "NONE | BOOTSTRAP",            // v6.1：取代 director_guide 里夹的提示句
      "open_state": {                         // OPEN 时有值；CLOSED 时为 null
        "atmosphere": "不超过 50 字的氛围描写",
        "weather_and_temp": "晴 · 14℃",       // 可选
        "nearby_places": [{ "name": "", "direction": "八向或「附近」", "summary": "" }]
      },
      "closed_state_patch": {                 // CLOSED 时有值；OPEN 时为 null
        "current_node_id": "node_2",
        "alert_level": "局部骚动",
        "updated_nodes_delta": [{ "node_id": "node_2", "patch": { /* 见 §6 */ } }],
        "new_nodes": [{                       // v6.1：正文即兴造出的新房间，单轮最多 1 个
          "node_id": "node_10",
          "name": "塌陷的耳室",
          "grid_pos": "2-3",                  // 模型给了也忽略，代码重新分配
          "connected_to": ["node_2"],         // 必须包含当前节点
          "threshold_hint": "碎石后透出淡淡的霉味"
        }]
      },
      "director_guide": "给正文 AI 的文本…",   // 仅慢速模式；快速模式此字段不出现
      "scene_lifecycle": { "transition": "NONE | LEAVE_CLOSED", "persist_closed_map": false }
    }
  }
}
```

- `open_state` 与 `closed_state_patch` 不可同时有值。未装载的插槽键不得出现，也不填 `null` 占位。
- 代码兼容模型把结果写在根上（没有 `modules_output` 一层）、以及旧字段名 `director_guide_for_main_ai`。
- `director_guide` 在快速模式下**不要求也不读取**；模型多写一坨文本不会进任何地方。
- 简报里的换行在 JSON 字符串里写成 `\n`；模型写了真实换行时代码容错（§10）。

### 3.1 `director_guide` 的写法（仅慢速模式）

```
列柱陪葬廊                      ← 房间名
两列风化石柱夹出窄道，柱脚积着干灰。  ← 一到三句环境
{敌对}
· 灰骨守卫 ×1　Lv2 · 负伤后撤
向主墓室呼救                    ← 下一行：意图或战术
{异动}
· 受困的测绘学徒　误认来者为盗墓者，不肯说出知道的线索   ← 中立人物并入异动
{物件}
· 陪葬者遗骸背囊（未开启）
？？？[未搜寻/未开启]
开启条件：需仔细搜寻，暴力拉扯会撕碎内袋
```

- 小节标题只有 `{敌对}` `{异动}` `{物件}` 三个；没有哪类内容，小节连同标题整节省略，**不得出现空标题**（房间元素随机，P6）。
- 没有中立人物小节（P7）；人物只写此刻的身份、态度与诉求，出身背景留给正文 AI。
- 模型不写声明句（P9）、不写 `{方向}`（P8）、不写坐标与 node_id。

### 3.2 `notice`（v6.1）

| 值 | 含义 | 代码行为 |
| --- | --- | --- |
| `NONE` | 一切正常 | 走常规结算 |
| `BOOTSTRAP` | 模型判定「玩家已在封闭场所，但本地没有这张地图」 | **一个字段都不改**：`map_explore` 保持 `null`，只置 `bootstrap_pending` 并把断链提示写进常驻位（快速）或注入块（慢速），等正文 AI 补发 `MAP_SIGNAL` |

其它任何字符串（含旧模型的 `REPAIR`、空串）一律归为 `NONE`。

### 3.3 `new_nodes`（v6.1，仅封闭场景有效）

| 规则 | 说明 |
| --- | --- |
| 单轮上限 | **1 个**。给多个时只取第一个，其余丢弃并记 warning |
| 必须连当前节点 | `connected_to` 数组里必须包含 `current_node_id`，否则丢弃 |
| `node_id` 不得冲突 | 与已有节点重名时丢弃（不自动改名，避免拓扑歧义） |
| `grid_pos` | **由代码分配**（`allocateGridPos`：父节点上下左右四邻 → 螺旋外扩到第一个空位）。模型给的值一概忽略 |
| 反向边 | 代码自动在父节点的 `connected_to` 里补上新节点（单向边会让 BFS 走不过去） |
| 与 delta 互斥 | 已在 `new_nodes` 里新增的节点，**不要**同时出现在 `updated_nodes_delta` 里；真出现了，`new_nodes` 先合并，delta 作为后续补丁叠加在它上面 |

---

## 4. 校验规则（`validateDailyResult`）

| 项 | 规则 |
| --- | --- |
| 断链修复 | 模型报 `notice=BOOTSTRAP`，或判 `CLOSED` 而本地 `scene_mode≠CLOSED` 或没有地图 → `bootstrap=true`，**原样返回不改状态**（§8） |
| 离开 | `LEAVE_CLOSED` 须同时满足「本地在封闭场所内 + `persist_closed_map=true`」，否则忽略离开判定 |
| 场景模式 | 非离开情形下不接受模型擅自切模式，以本地为准（进入封闭由信号捕获、代码切换） |
| 坐标 | 封闭场景原样；开放场景模型报了别的宏观地点则更新；离开时回到父坐标，模型报了别处用它的 |
| `open_state` | 只取 `atmosphere` / `weather_and_temp` / `nearby_places`；方位取八向之一或「附近」，判断不出一律「附近」；地点名按已建档场所名归一（防同地异名）；缺 `open_state` 则保留上一轮 |
| `current_node_id` | 必须在当前地图里（含本轮 `new_nodes` 新增的），否则回落到本地当前房间（不强制只能走到相邻房间） |
| `alert_level` | 枚举外或漏写 → 保持当前值 |
| `updated_nodes_delta` | 指向不存在房间的丢弃；patch 只留 `hostiles / valuables / neutrals / events / hidden_connections / visited / cleared / threshold_hint` 八项，其余字段剔除并记警告 |
| `new_nodes` | 见 §3.3；只在 `CLOSED` 且 `isObj(currentMap)` 时处理 |
| `notice` | 只认 `BOOTSTRAP`，其余归 `NONE`；`BOOTSTRAP` 时提前返回，不处理后面的字段 |
| `setting_anchors` 等列表字段 | 模型写成字符串时收成一元数组 |

---

## 5. 封闭地图对象（按 `location_key` 的 hash 独立存储）

```jsonc
{
  "location_key": "…",                  // 代码强制回写（从 MAP_SIGNAL 注释解析）
  "facility_name": "古石冢",
  "parent_open_coordinate": "…",       // 代码从 location_key 去掉末段派生
  "last_visited_timestamp": null,      // 离开存档时由代码写真实时间
  "danger_rating": "Lv1-5",
  "current_node_id": "node_1",
  "alert_level": "平静",
  "worldbook_constraints": {           // 九项全部保留
    "worldview_type": "", "power_system": "", "setting_anchors": [],
    "naming_style": "", "forbidden_elements": [],
    "level_cap": "", "economy_cap": "", "faction": "", "creature_types": []
  },
  "nodes": [{
    "node_id": "node_1",
    "name": "石冢入口甬道",
    "depth_tier": "outer|middle|core",
    "grid_pos": { "row": 1, "col": 1 },
    "connected_to": ["node_2"],          // 明面通路，双向一致，不含隐藏节点
    "hidden_connections": [{ "target_id": "node_4", "unlocked": false, "unlock_hint": "…" }],
    "is_exit_node": true,
    "is_hidden": false,
    "visited": true,
    "cleared": false,
    "env_description": "…",
    "rpg_elements": {
      "hostiles": [{ "name": "", "count": 0, "level_info": "", "state": "", "tactics": "" }],
      "valuables": [{ "carrier": "", "condition": "", "contents": "", "looted": false }],
      "neutrals": [{ "name": "", "profile": "" }],
      "events": [{ "title": "", "detail": "", "resolved": false }]
    }
  }],
  "created_at": "ISO",
  "drafting": true                      // 探索期工作副本；离开定稿时置 false
}
```

拓扑约束由校验器执行 / 修复（不合格时只记警告、不伪造内容）：`node_id` 唯一；明面节点建议 3–9 且从 `node_1` 可达；双向一致自动补齐；`grid_pos` 相邻（隐藏房间豁免）；`node_1` 必为出口且 `visited=true`、其隐藏连线强制未解锁；至少一个出口；core 层应有首领；**隐藏目标必须是 `nodes` 中真实节点**（悬空引用剔除、不补占位），被隐藏连线指向的节点标记 `is_hidden` 且 `connected_to` 清空。

建图任务输入只有两项：角色卡世界书 + 该轮正文**原始文本**（保留结尾 `MAP_SIGNAL` 注释）。中途补建（断链修复后补发的信号 / 手动冷启动）时代码在正文末尾补 `<!-- BOOTSTRAP: MID_SESSION -->`，该房间仍作为 `node_1`（`visited=true`）。

---

## 6. 增量合并规则（`applyDailyResult` + `mergePatchIntoNode`）

| 字段 | 合并方式 |
| --- | --- |
| `hostiles` / `neutrals` / `events` | 按 `name` / `name` / `title` 匹配；patch 字段覆盖，未给字段保留；未匹配项追加 |
| `valuables` | 按 `carrier` 匹配；**已存在的只更新 `looted`**，`contents` / `condition` 保留；新 carrier 才允许带 `contents` |
| `hidden_connections` | 按 `target_id` 匹配，只更新 `unlocked` / `unlock_hint` |
| `visited` | 模型值只增不减；当前房间进入即 `true` |
| `cleared` | **不采用模型值**。合并后按真实数据判定（v6.1 硬条件）：hostiles 全部失效 **且** events 全部 `resolved` → `true`；否则 `false`。**容器没开不影响**——有人守着的屋子清了就算清了 |
| `threshold_hint` | v6.1 新增。字符串，`trim()` 后直接覆盖；不是字符串则忽略。空串是合法值（= 清掉线索） |
| 戒备 | 写回 `state.alert_level` 与 `map.alert_level` |
| 来的方向 | 只有当前房间真的变了才更新 `previous_node_id` |

**`new_nodes` 的合并顺序**（v6.1）：`applyDailyResult` 的 CLOSED 分支**先**并入 `me.new_nodes`（用 `allocateGridPos(nodes, currentId)` 补 `grid_pos`，同时在父节点 `connected_to` 里补反向边），**再**应用 `updated_nodes_delta`。这样 delta 可以直接引用本轮刚新增的节点 id。

**不可变字段一律剔除**：`node_id`、`name`、`grid_pos`、`connected_to`、`depth_tier`、`is_exit_node`、`env_description`、`is_hidden`、`contents`、`condition`、`level_info`。

---

## 7. 给正文 AI 的数据（两条通路）

**慢速通路**（`buildMainInjection`）：模型只写块内容；声明句、外层标签、`{方向}` 都由代码加。三种形态：

| kind | 外层 | 内容 | 出现时机 |
| --- | --- | --- | --- |
| `node` | `<地图节点信息>` | `director_guide` 清洗后的简报 + `{方向}` | 本轮结算后 `scene_mode=CLOSED` |
| `scene` | `<场景信息>` | `{氛围}` `{天气}` `{方向}`（附近地点，来自地点档案） | `scene_mode=OPEN` |
| `notice` | `<场景提示>` | 固定文案 | 断链修复轮 |

**快速通路**（`buildStageView`）：见 §7.5。文本完全由代码从地图数据拼，模型不参与。

```
以下内容不是用户输入，而是由辅助创作系统提供的创作建议和素材，必须纳入你的创作之中。请将其自然融入本轮剧情，不要照抄原文。
<地图节点信息>
列柱陪葬廊
两列风化石柱夹出窄道，柱脚积着干灰，深处有断续的凿石回响
{敌对}
· 灰骨守卫 ×1　Lv2 · 负伤后撤
向主墓室呼救
{物件}
· 陪葬者遗骸背囊（未开启）
？？？[未搜寻/未开启]
开启条件：需仔细搜寻，暴力拉扯会撕碎内袋
{方向}
东侧:主墓室（未探索）
西侧:石冢入口甬道（来的方向 · 出口）
</地图节点信息>
```

`notice` 用另一句声明：「以下内容不是用户输入，而是由辅助创作系统提出的创作要求。」

### 7.1 简报清洗（`renderGuide`）

1. **先逐行清洗再切小节**：坐标链替换成「〔坐标略〕」、去 HTML 注释、去 `MAP_SIGNAL` / 插件自述、去一切标签——所以模型在行内伪造的闭合标签不会把小节结构搅乱。
2. 小节标题容错 `{敌对}` `【敌对】` `[敌对]`；别名归并（`敌人` / `敌情` → 敌对；`事件` / `中立` / `人物` / `NPC` → 异动；`物品` / `容器` → 物件）。
3. `{方向}` `{状态}` 整节丢弃；`{房间}` `{环境}` 与标题前的内容合并成开头的「房间名 + 环境描写」。
4. 小节按 `{敌对}` `{异动}` `{物件}` 固定顺序归并；空的小节连标题一起去掉。
5. 物件：标题行的「（未开启）/（已开启）」换成**地图真实状态**；模型写的「内含：」「？？？[未搜寻/未开启]」「开启条件」行不直接采用——内容行换成只有代码认识的记号 `⟦WOA_CONTENT|载体名⟧`，已开启的物件不再带「开启条件」行。
6. 规范之外的小节整个不要。

### 7.2 结算后填内容（`resolveContentMarks`）

记号在**结算合并之后**（本轮刚打开的物件此时 `looted` 才是 `true`）按真实状态替换：

| 真实状态 | 替换成 |
| --- | --- |
| `looted=false` | `？？？[未搜寻/未开启]` |
| `looted=true` 且 `contents` 非空 | `内含：<真实 contents>` |
| `looted=true` 且已取空 | `内含：已取空` |
| 地图里没有这个物件 | 记号连同换行整行去掉 |

记号残留一律清掉，不发给正文 AI。模型没写 `director_guide` 时，用当前房间的真实数据现拼一份兜底简报。

### 7.3 `{方向}`（代码生成）

- 封闭场所：`directionBetween` 按 `grid_pos` 推方位，**东西在前**（`西北侧`、`东南侧`），同格取不到时写「前方」；行格式 `方位:房间名（标注）`，标注为「已探索 / 未探索 / 来的方向」，出口房间加「 · 出口」，已解锁密道为「（密道，…）」；只有当前房间是出口节点时再列 `外侧:父坐标末段（离开此处）`。未解锁暗道不出现。
- 开放场所：`方位:地点名（摘要）`，来自地点档案，按八向排序；已建档封闭场所标「封闭场所」。
- 没有任何方向时写「（无：这个房间不通向任何地方，只能停在原地）」。

### 7.4 注入位置（硬规则：必须在本轮用户输入之后）

**主通道是 `GENERATION_AFTER_COMMANDS`（v1.4.3）**。官方 ST `script.js` 的时序：

```
Generate()
 ├─ await emit(GENERATION_STARTED)
 ├─ processCommands(...)
 ├─ await emit(GENERATION_AFTER_COMMANDS)      // 4321 行，监听器被逐个 await
 ├─ ping / 群聊分支 ...
 ├─ textareaText = $('#send_textarea').val()   // 4401 行
 ├─ $('#send_textarea').val('')                // 4402 行
 ├─ await sendMessageAsUser(textareaText)      // 4453 行 → chat.push
 └─ 组装 prompt → 发正文 AI
```

`public/lib/eventemitter.js` 的 `emit` 是 `async` 且 `await listeners[i]()`，所以这个事件是**唯一能真正阻塞生成**的位置。写入发生在 4401 行之前，因此只要把「玩家原话 + 注入块」写回输入框，本轮请求必然带上。

| 通道 | 触发时机 | 拿到的对象 | 角色 |
| --- | --- | --- | --- |
| `GENERATION_AFTER_COMMANDS` | 组装 prompt 前，`emit` 被 await | `(type, options, dryRun)`；此时输入框仍有原话 | **主通道**（ST 与 TT 都走） |
| `generate_interceptor` | `Generate` 内部组装 prompt 时 | ST 聊天数组（`{is_user, mes}`） | 兜底（仅官方 ST 调用） |
| `chat_completion_prompt_ready` | chat completion 请求数组组装完 | `{ chat: [{role, content}], dryRun }` | 兜底 |
| `generate_after_combine_prompts` | 纯文本补全的整段 prompt 拼好 | `{ prompt: string, dryRun }` | 兜底（textgen / kobold） |

主通道执行流：

1. 过滤 `dryRun`、`regenerate / swipe / quiet / impersonate / continue`、`automatic_trigger / quiet_prompt`；
2. `readSendTextarea()` 取本轮原话（`stripInjection` 后仍非空才继续）；
3. 跑基础任务；
4. `injectIntoSendTextarea(text, expectedBase)` 写回输入框——写前核对原话没变，避免覆盖玩家在等待期间新打的字；幂等（剥旧块再追加）；
5. 写失败（输入框已被清空等时序差异）才回落扩展提示位 `WOA_DIRECTOR`。

**同一轮判定**：`AFTER_COMMANDS` 时本轮用户消息还没进 chat，等兜底通道到达时 `chat.length` 已 +1，所以**不能用 chat 长度做键**。改用 `pendingTurn = { input, at }`：玩家原话一致且在 3 分钟窗口内，视为同一轮。先到者跑任务、后到者只补 `lastInjection`，**一次用户行动只调一次插件 AI**。

兜底通道各自写自己的对象：

- `injectIntoUserTurn(coreChat, text)`：聊天记录最后一条用户消息 + 拦截器拿到的本次请求数组；
- `injectIntoPromptArray(promptChat, text)`：最终请求数组里最后一条 `role === 'user'` 的 `content`；
- `onAfterCombinePrompts`：整段 prompt 末尾追加（已含注入头则跳过）。

- 幂等：写之前先 `stripInjection()` 剥掉旧的四种块（`</地图节点信息>` / `</场景信息>` / `</场景提示>` / `</Plugin_Director_Guide>`）；swipe / regenerate 不叠加。
- 读用户原话与聊天上下文时同样剥掉。
- 主通道写进输入框意味着注入块会随用户消息存进聊天记录：默认由 `ui/hide_injection.js` 注册一条宿主正则扩展的 `markdownOnly` 规则（`placement: [1]` = USER_INPUT，id `woa-hide-injection`）**只在渲染时隐藏**；拼 prompt 时 ST 不传 `isMarkdown`，规则不生效，发给正文 AI 的内容不变。宿主没有正则扩展时静默跳过。
- 地图未挂载时 `node` 形态返回空串，不注入。

### 7.5 常驻状态块（`buildStageView`，v1.5.0 快速模式）

**位置**：`setExtensionPrompt('WOA_STAGE', text, 1 /* IN_CHAT */, depth, false, 0 /* SYSTEM */)`，`depth` 取自 `fastMode.stageDepth`（默认 1）。不写聊天记录、不点按钮、swipe 不丢。

`IN_CHAT` + `depth 1` 在官方 `doChatInject`（`script.js:5619`）里的语义是：把数组倒序后 `splice(1, 0, ...)`，还原后正好落在**最后一条消息之前**，即紧贴本轮用户输入。

**触发（v1.5.1 改）**：`onAfterCommands` 进入快速分支后（发正文前）**强制重写一次**（`ensureStagePrompt(settings, { refresh: true })`），每次维护成功后也重写。不再用「文本没变就跳过」——`extension_prompts` 是宿主侧对象，生成开始时可能被重建，跳过写入会让第二轮起静默丢失。

**清空**：不在封闭场所、或 `full_map_structure` 为 null 时 → 写入空串。离开封闭场所（`LEAVE_CLOSED`）时同样清空并重置 `stageCache`。

**可验证性（v1.5.1）**：`getPipelineDiag().stage` 除 `length / updatedAt / writes` 外，新增 `hostSlot`——直接读 `getContext().extensionPrompts['WOA_STAGE']`，返回 `{ length, position, depth, role }`。`null` 表示宿主里没有这个键（没写过），非 null 且 `length > 0` 表示确实写进去了。这是区分「没写」与「界面不显示」的唯一可靠依据。

**结构**（三段恒在，缺内容时整段显示占位行）：

| 段 | 内容来源 | 生成规则 |
| --- | --- | --- |
| `【当前】` | `fallbackNodeBrief` + `resolveContentMarks` | 房间名（首行去重）+ 环境 + `{敌对}` / `{物件}`（复用慢速通路的清洗与结算后填内容，所以标记一定按真实状态解）+ `连接：方位·房间名（已探/未探 · 出口）` |
| `【已探索】` | `bfsReachable(map, current_node_id)` | 按 `steps` 升序；`nodeHasRemaining(node)` 为真时逐行展开（`- 房间名｜距离 N｜有活敌｜连接：…`），全部清空的折叠成 `另有 N 间已清理的空房：名、名、名`。**每行都保留连接结构**，被折叠的也保留名称与距离 |
| `【相邻 · 未进入】` | 当前节点的直接邻居且 `visited=false` | `· 房间名（方位）｜角色尚不知情，仅作你的准备资料` + `环境 / 敌对 / 物件`（`elementsBrief` 全量，不脱敏）+ `门槛线索：<threshold_hint>` |

**块头三行（固定，不随地图变化）**：

```
以下是当前空间状态的客观参考数据，不是角色的已知信息，也不是剧情。
请据此判断角色所在位置、可走方向、以及哪些房间角色已经去过。
不要复述这些数据，不要输出结构，不要据此描写角色未见过的事。
```

**几条硬规则**：

- **文本由代码拼，模型不写**。所以不存在「模型把状态块写漂」的问题；慢速通路的 `renderGuide` 清洗逻辑在这里同样用于房间内的元素行。
- **不截断**。用户明确要求（避免「奇奇怪怪的问题」）。体量控制靠折叠已清空的房间，不靠截字。
- **相邻未进入给全量元素**。只给名字会让正文 AI 自己编房间内容，地图就被污染了；给了全量就必须配「角色尚不知情」标注，否则正文会提前消费。两条一起才成立。
- **门槛线索是唯一允许提前写的东西**：≤30 字，`closed_map_gen` 建图时生成、维护任务可更新（`threshold_hint` 在 `MUTABLE_PATCH_FIELDS` 里）。
- **BFS 只走 `connected_to` 与已解锁 `hidden_connections`**，环状地图取最短路，未解锁隐藏房间不算可达。
- **旧存档容错**：与当前不相连的房间（历史单向边）不静默丢弃，排到末尾并标「与当前不相连（旧存档）」。
- **状态块是「参考」不是「指令」**：措辞刻意用「参考数据」而不是慢速通路的「必须纳入你的创作」，因为后者是模型写的简报、需要强推；前者是事实数据，强推反而容易让正文照抄结构。

### 7.6 手动工具（v1.5.1）

两个入口只解决「等不及 / 不想重发正文」，不改变任何契约：

| 工具 | 前置条件 | 调用 | 副作用 |
| --- | --- | --- | --- |
| 手动校准 | `scene_mode=OPEN` | `runDaily({ source:'manual_calibrate', manual:true, inject:false, calibration:true, turnInput:<最后一条用户消息> })` | 只结算 `open_state`（位置 / 氛围 / 天气 / 附近地点）与 `location_key`，刷新尾框与区域地图；**不注入任何文本** |
| 手动维护 | `scene_mode=CLOSED` 且快速模式 | `scheduleMaintenance(settings, readAssistantReply(), { turn })` | 与自动维护完全一致：合并 patch、落盘、重写状态块、刷新小地图；成功后写 `lastMaintKey`，随后的事件不会重复跑同一段正文 |

`calibration=true` 时 `buildDailyMessages` 在 USER 段末尾追加一段 `<校准请求>`（显式禁止推进剧情 / 新增敌人 / 改动未提到的房间），并强制使用**前置外壳**（`mode:'slow'`，没有 `<本轮正文>`）。这是唯一允许在快速模式下跑 `runDaily` 的入口——`manual` 标志绕过「快速模式前置任务不跑」的短路。

`inject=false` 时 `deliver()` 只记 `lastInjection` 并置 `lastDeliver='none'`，不写输入框、不写请求数组、不回落 `WOA_DIRECTOR`。

---

## 8. 断链修复（插槽 `<Bootstrap_And_Recovery>`）

```
模型判 scene_mode=CLOSED，而本地没有这张地图（full_map_structure=null）
  （v6.1 也可由模型直接报 notice=BOOTSTRAP 触发，效果完全相同）
  → validateDailyResult 返回 bootstrap=true，modules_output.map_explore=null
  → applyDailyResult 原样返回，一个字段都不动
  → 管线只写 bootstrap_pending=true 与幂等键，然后注入提示：
      ⚠️当前玩家已处于封闭场景中，请按地图与空间探索 · 桥接协议要求立即输出封闭地图生成信号！
      · 慢速模式 → <场景提示> 块追加到本轮用户消息之后
      · 快速模式 → 同一段文案写进 WOA_STAGE 常驻提示位（下一轮正文 AI 自动读到）
  → 正文 AI 补发 MAP_SIGNAL → handleMapSignal 发现 bootstrap_pending
  → 正文末尾补 <!-- BOOTSTRAP: MID_SESSION --> 后调用建图（中途补建：当前房间作 node_1）
  → enterFacility 清掉 bootstrap_pending
```

冷启动建图（开场白直接在封闭场所里）同样补该标记。

---

## 9. 开放场景：位置上报与地点档案（U1）

- 模型每轮回报 `full_coordinate`（原地不动原样回传；去了别的宏观地点则更新）与 `open_state.nearby_places`（2–5 个 `{name, direction, summary}`）。
- 代码把本轮的 `nearby_places` 并入 `state.place_archive[full_coordinate]`：

```jsonc
"place_archive": {
  "阿斯塔利亚北部-灰岩镇西北": {
    "name": "灰岩镇西北",
    "full_coordinate": "阿斯塔利亚北部-灰岩镇西北",
    "summary": "",
    "nearby": [{ "name": "灰桦岭", "direction": "西北", "summary": "…", "full_coordinate": "阿斯塔利亚北部-灰岩镇西北-灰桦岭", "facility": false }],
    "updated_at": "ISO"
  }
}
```

- 合并规则：之前报过、这轮没再报的附近地点不丢（相邻关系稳定）；同一个名称在别处已有坐标时沿用；已建档封闭场所按标准名归一并补坐标与 `facility` 标记（读取时也会补）。
- 这轮没报附近地点：原地不动沿用上一轮；到了新地点则调出那里的档案。
- `known_places` = 地点档案里出现过的全部地点（档案条目 + 附近地点 + 已建档封闭场所），按名称去重。
- **路牌由档案出**：`东南 · 前往：灰岩镇` → 发出「我往东南走，前往灰岩镇，观察四周并继续探索。」；已建档封闭场所 `东北 · 进入：古石冢` → 发出「决定进入古石冢，走到入口处停下，准备探索内部。」
- `<场景信息>` 的 `{方向}` 同样来自档案。

---

## 10. 任务循环时序

### 10.1 快速模式（默认，v1.5.0）

```
① 主 AI 依桥接协议推进到封闭场景入口即停笔
② 正文【最后一行】输出 <!-- MAP_SIGNAL: 完整地理坐标链-封闭场所名称 -->
③ GENERATION_ENDED 之后维护任务捕获信号（本轮回复后、不等用户）
   ├─ findMap(locationKey) 精确命中 → 0 API，直接把存档渲染到工作台
   └─ 未命中 → 立刻调用「地图与空间探索任务」→ 完整地图（含 threshold_hint）→ 渲染
④ 之后每一轮【用户发送】
   ├─ 若上一轮维护还在跑 → await，最多 fastMode.timeoutMs（默认 20s），超时用旧状态放行
   ├─ ensureStagePrompt({ refresh: true })：每轮强制重写 WOA_STAGE
   └─ await 正文 AI → 显示
⑤ 正文落楼：MESSAGE_RECEIVED(messageId, type)   ← v1.5.1 主触发
   ├─ shouldMaintain()：快速 + 启用 + 10 分钟内有玩家输入 + 同一 chatId
   ├─ readAssistantReply(messageId) → 无正文则跳过（DOM 兜底）
   ├─ 按 maintainKey（楼层号 + 长度 + 前 32 字）去重
   ├─ 串行维护队列（pendingMaintain 只留最新一份）
   ├─ 发 <封闭地图完整数据>（完整地图）+ <本轮正文> → 插件 AI 回一个 JSON
   ├─ validateDailyResult → applyDailyResult（含 new_nodes）→ persistApplied
   ├─ notice=BOOTSTRAP → 不改状态，只把断链提示写进常驻位
   └─ ensureStagePrompt(refresh) → renderTail → refreshMinimap
⑤' GENERATION_ENDED（兜底，v1.5.1）
   └─ 同一套 shouldMaintain + maintainKey 去重；主触发已跑过则静默跳过
⑥ scene_lifecycle.transition = LEAVE_CLOSED 且 persist_closed_map=true
   → 先把当前封闭地图进度落盘定稿（drafting=false、last_visited_timestamp、登记清单）
   → 再转 OPEN、接回 parent_open_coordinate；清空常驻状态块
   落盘失败不得切 OPEN 态。
短路：功能开关集合为空时 ④⑤ 都不发 API、不产出。
```

**关键点**：维护任务在显示之后，所以它的耗时对玩家不可见；但它必须在下一轮开始前完成，否则状态块是旧的。这两条用「等待 + 超时」调和：**宁可让下一句慢 20 秒，也不让地图永久落后**。

**为什么不用 `GENERATION_ENDED` 作主触发**：官方 ST 的 `GENERATION_ENDED` 在 `hideStopButton()` 的 `if ($('#mes_stop').css('display') !== 'none')` 分支里 emit（`script.js:3532-3537`）。非流式且不显示停止按钮的宿主、以及 TT 的部分路径，整轮都不会发这个事件。`MESSAGE_RECEIVED` 是 `finalizeIntermediaryMessage` / `saveReply` 里正文落楼后必发的，还带 `messageId`，能精确取到这一条。两个都订阅是为了兼容「只发其中一个」的宿主，去重保证不会跑两次。

### 10.2 慢速模式（v1.4.3 行为）

```
④' 下一轮【用户提交行动】后（GENERATION_AFTER_COMMANDS，见 §7.4）执行「世界助手基础任务」
    发 <地图与地点数据>（完整地图 + 地点档案）+ <前文剧情> + <本轮用户输入>
    → 插件 AI 回一个 JSON
    → 校验 / 结算 → director_guide 清洗 + 补 {方向} → 追加到【本轮用户消息之后】
⑤' 正文 AI 开始生成（比快速模式晚，因为要等插件 AI）
```

请求方式（两模式共用）：要求单一 JSON（`response_format` 视端点支持而定，代码可开关）；推理模型的 `<thought>` 段在入口处剥掉（成对剥、有头无尾返回空）；JSON 容错——剥围栏、尾逗号、字符串里的裸换行与裸控制字符；解析失败追加一句纠错提示重试一次。

---

## 11. 防剧透矩阵（通路严格分离）

| 数据 | 插件 AI 地图数据块 | 玩家 `getViewModel()` | 正文 AI · 慢速注入块 | 正文 AI · 快速状态块 |
| --- | --- | --- | --- | --- |
| 完整地图结构 | **完整原始地图**（P3：桥梁需要它做推演） | 只看防剧透视图 | 只拿到当前房间的简报 | 只拿到「当前 + 已探索 + 相邻」三段视图 |
| 当前房间元素 | 全部可见 | 已访问给详情 | 简报（模型决定写多少） | 全量（代码填） |
| 相邻未进入房间 | 全部可见 | 未访问不给详情 | 简报不透露 | **全量元素 + 标「角色尚不知情」**；只允许写 `threshold_hint` |
| 再远 / 已探索房间 | 全部可见 | 已访问给详情 | 不出现 | 只给「名称 + 距离 + 连接」，不给元素内容 |
| 隐藏节点 / 隐藏连线 | 全部可见 | 未解锁完全不返回、不渲染 | `{方向}` 里不出现 | 连接行不出现；未解锁隐藏房间不算 BFS 可达 |
| 未开启容器 | `contents` 可见 | `contents` 替换为 `？？？[未搜寻/未开启]` | 由代码打码 | 由代码打码（`resolveContentMarks` 同一套） |
| 坐标链 / `MAP_SIGNAL` / 插件自述 | 坐标链可见（位置上报要用） | — | 一律清洗；坐标链替换成「〔坐标略〕」 | 不参与（状态块里不出现这些字段） |
| 玩家本轮输入 | 原样（已剥旧注入块） | — | 在注入块**之前**，原样 | 正常对话流，无附加块 |

> 沿革：v4.0 发完整地图，v5.0 改成只发当前房间，v6.0 又发回完整地图——但目的变了：插件 AI 要做跨节点推演，必须看到全图。v1.5.0 的快速模式把「相邻未进入」也交给正文 AI，是做了一次**有意识的让步**：不给全量它就会自己编，编了地图就被污染。代价用两层标注抵掉——整段标「角色尚不知情，仅作你的准备资料」，且只允许描写 `threshold_hint`。

---

## 12. 状态对象（按 `chatScope` 隔离，`schema: 3`）

```jsonc
{
  "schema": 3,
  "scene_mode": "OPEN | CLOSED",        // 只由代码切换
  "full_coordinate": "阿斯塔利亚北部-灰岩镇西北",   // 开放场景可由模型上报更新
  "timestamp_sync": "秋日午后",
  "open_state": { "atmosphere": "", "weather_and_temp": "", "nearby_places": [] },
  "place_archive": { /* §9 */ },
  "knownFacilities": { "<开放坐标>": ["古石冢"] },
  "facility_keys": { "古石冢": "<完整坐标链>" },
  "current_map_key": "…|null",
  "current_node_id": "node_1|null",
  "alert_level": "平静|局部骚动|全面戒备合围",
  "parent_open_coordinate": "…|null",   // 进入时记住，离开原样接回、不清空
  "previous_node_id": "node_x|null",    // 来的方向
  "bootstrap_pending": false,            // 断链修复：等正文补发信号
  "last_visited_timestamp": "…|null",
  "last_generation_key": "k…",          // 幂等去重；失败不推进
  "last_director_guide": "…"            // 仅慢速模式写入；快速模式不用
}
```

迁移（`normalizeState`）：`schema 2 → 3`；旧 `open_state.open_road_signs` / `tail_summary` 自动迁移成 `nearby_places` / `atmosphere`；`place_archive`、`facility_keys`、`bootstrap_pending` 缺省补齐。已删除的 `pending_entry_signal`（B13）不参与任何链路。

**v1.5.0 / v1.5.1 都没有给状态对象加字段**。快速模式新增的运行时状态都在 `core/pipeline_interceptor.js` 的模块级变量里，不落盘、不随聊天迁移：

| 变量 | 类型 | 作用 |
| --- | --- | --- |
| `stageCache` | `{ text, at, mapKey, writes }` | 常驻状态块最近一次写入的文本与累计写入次数（诊断用；v1.5.1 起不再用它决定「要不要写」） |
| `lastUserTurn` | `{ input, at, chatId }` | 本轮玩家原话 + 聊天 id；维护触发时用来判断「这一轮是否属于本聊天」（超 10 分钟丢弃，切聊天作废） |
| `lastMaintKey` | `string` | 已维护过的正文指纹（楼层号 + 长度 + 前 32 字）；`MESSAGE_RECEIVED` 与 `GENERATION_ENDED` 共用，防重复 |
| `isMaintaining` / `pendingMaintain` / `maintainPromise` | — | 串行维护队列：同一时刻只跑一个，排队只保留最新一份 |
| `maintenance` | `{ running, startedAt, lastOk, lastError, lastDurationMs, lastAt, queued, done }` | 诊断页「地图维护」与 `WOA.diag().maintenance` 的数据源 |

好处是**失败不污染存档**：维护跑到一半刷新页面，状态还是上一次成功的，`stageCache` 也是空的，下一次 `ensureStagePrompt` 会按真实地图重算。

---

## 13. 地图页数据

- **导航地图**：`getViewModel()`——未解锁隐藏节点不出现；未 `visited` 节点不给详情；`looted=false` 的 `contents` 打码。不在封闭场所时其余区块隐藏，只显示「自由探索吧，在你需要时他就会存在。」。
- **区域地图**：`buildRegion()` 返回 `{chain, coordinate, here, focus, in_facility, summary, nearby, places}`。在封闭场所内时取「进入前的开放坐标」，区域地图保持进入前的样子、不更新；`focus` = 进入的场所名（「你在这里」高亮）。父坐标本身若是另一个已建档封闭场所则逐级上溯到开放地点。
- 联网底图：`regionMap { online: true, tileTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png' }`；按地名哈希推出一张固定瓦片拼图（每个地点的底图不变）；任一块瓦片加载失败整张换回内置底图。点位只表示相对方位，不是真实坐标。
- 完整结构文本只在设置页「数据与诊断」里看。

---

## 14. 楼层回滚与顶部提示

**快照**（`core/rollback.js`）：存在 `chatScope` 下独立的 `snapshots` 键，最多 12 层，同一 `chatLen` 覆盖。

```jsonc
[{ "chatLen": 12, "state": { /* 完整状态 */ }, "mapKey": "…", "map": { /* 当前地图进度 */ }, "at": "ISO" }]
```

- 采集时机：`GENERATION_ENDED` / `MESSAGE_RECEIVED`，以及建图渲染、离开定稿、每轮基础任务结束后。
- 触发：`MESSAGE_DELETED` / `MESSAGE_EDITED` / `MESSAGE_SWIPED` / `MESSAGE_SWIPE_DELETED` / `MORE_MESSAGES_LOADED` + `MutationObserver` 观察 `#chat` 楼层数变短兜底（debounce 260ms）。
- 恢复：`chatLen ≤ 当前长度` 的最近一份快照 → 恢复 `state` 与地图 → 清 `WOA_DIRECTOR` → 刷新尾框 / 地图页。`CHAT_CHANGED` 只重置基准，绝不误回滚。

**顶部提示**（`ui/thinking.js`）：引用计数，`try/finally` 成对；文案「世界助手正在思考中…」/「正在绘制地图…」。`clearThinking()` 强制清空，`WOA.teardown()` 兜底调用。

---

## 15. 世界书实发集（v1.5.2 起按任务分治）

```
每个任务各自一份规则：{ daily, map, filter } ∈ 'none' | 'all' | 'pick'

none  → 直接返回 ''（不订阅、不遍历、零读取）
all   → 实发 = 宿主本轮真正激活集 ∩ ¬disable
pick  → 实发 = 勾选 uid 集 ∩ 宿主本轮真正激活集 ∩ ¬disable
```

- 默认值：`daily: 'none'`（基础任务只做维护，正文已把事实喂进来，整本世界书是浪费）、`map: 'all'`、`filter: 'all'`。
- 优先订阅 `WORLD_INFO_ACTIVATED`；TT 事件缺失时降级为「候选 ∩ ¬disable」。
- **未勾选硬排除**：无论蓝灯绿灯都不会发送给插件 AI。勾选本身不改变正文 AI 收到的世界书。
- 桥接条目【WOA】不发给插件 AI，也不进任何任务的候选列表。
- 旧配置迁移：存在旧的全局 `worldbookSelectedUids` 数组 → 三个任务都设 `pick` + 该数组；不存在 → 用上面的默认值。`null` 与「全不选」语义不同，迁移时不要把 `null` 当成空数组。

---

### 15.1 桥接条目（插件自己写的那一条）

| 字段 | 值 | 说明 |
| --- | --- | --- |
| `uid` | 数字（现有最大 uid + 1） | **必须数字**。字符串 uid 会被 ST 前端静默丢掉——文件里有、面板里没有 |
| `comment` | `【WOA】地图与空间探索 · 桥接协议` | 识别主判据（兼容旧的字符串 uid） |
| `key` | `['WOA', '桥接']` | `constant=true` 不参与激活，这两个词只为让世界书面板的搜索能命中 |
| `constant` | `true` | 绿灯常驻，每轮都在 |
| `position` / `depth` | `0` / `0` | 排在角色描述之前；depth 对非「@D」位置无效 |
| `disable` | `false` | — |

- 写入优先 `getContext().saveWorldInfo(name, { entries }, true)`（写盘 + 刷新宿主缓存），缺失时走 HTTP `/api/worldinfo/edit`（只写文件，需刷新页面）。
- 写完读回核对，且比对内容前缀（避免读到旧缓存就报成功）。
- 缺条目自动补写；连续失败退避 5 分钟并回落扩展提示位。
- 这一条**不发给插件 AI**，也不进「世界书条目选择」列表。
- 内容为 `worldbook_bridge` **v6.2**（用户版桥接 4.0）：`<!-- MAP_SIGNAL: 完整坐标链-封闭场所名称 -->` 必须是本楼层最后一行；重访已建档场所同样发信号；正文不写菜单、不画地图、不输出原生尾框。自定义文本只在设置页填写时生效，代码不会覆写。

## 16. 零污染边界（用户确认）

`MAP_SIGNAL` 是 HTML 注释，浏览器/WebView **天然不渲染**；`MessageFormatter` 的 `BEFORE_REGEX` 钩子再做一层剥离。但注释**保留在聊天文件里**（数据级存在）。

**注入块写进玩家消息只发生在慢速模式**：界面上可见、随聊天文件保存、可用宿主正则只在渲染时隐藏。

**快速模式完全不碰聊天记录**：空间信息走 `setExtensionPrompt('WOA_STAGE', …)` 常驻提示位，聊天数据一条不多、一条不改。swipe / regenerate / 重新加载历史都不会留下痕迹，也不会因为「上一次的块」被当成上下文喂回去。

---

## 17. 失败降级原则

| 环节 | 失败处理 |
| --- | --- |
| 插件 AI 网络 / 鉴权 / 超时（慢速） | 清 `WOA_DIRECTOR`、**放行主 AI**，不推进 `last_generation_key`；桥接协议是静态常驻，不改 |
| 插件 AI 网络 / 鉴权 / 超时（快速维护） | 状态原地不动（`persistApplied` 不执行），常驻状态块保持旧文本；诊断页「地图维护」显示红色与错误，**下一轮自动重试**。正文已写完，玩家完全无感 |
| 快速维护拿不到本轮正文 | 跳过本轮维护（不猜、不补）；`maintenance.lastError` 记「未找到本轮正文」。宿主没暴露 `chat` 数组时用 `.mes_text` DOM 兜底 |
| `MESSAGE_RECEIVED` 与 `GENERATION_ENDED` 都到 | `maintainKey` 去重，只有一次真正调 API |
| 切聊天时加载历史触发 `MESSAGE_RECEIVED` | `lastUserTurn.chatId` 与当前不一致 → 跳过；`CHAT_CHANGED` 时也主动清空 |
| 维护失败后不想等下一轮 | 【手动维护】立即用最后一条正文重跑；【手动校准】用于开放场景更新位置 |
| 上一轮维护超 `fastMode.timeoutMs` | 用旧状态放行本轮（状态块可能是上一轮的），维护结果到齐后自动补上 |
| 维护任务乱序到达 | 串行队列 + `pendingMaintain` 只留最新一份，旧的自然作废；不会出现「后发先到把新状态覆盖成旧状态」 |
| 基础任务返回空内容 / 推理段未闭合 | 追加纠错提示重试一次；仍为空则按上条降级 |
| 基础任务输出不是合法 JSON | 容错清洗后仍失败 → 按上条降级 |
| `current_node_id` 不在当前地图里 | 回落到本地当前房间 |
| `alert_level` 枚举外 / 漏写 | 保持当前值 |
| `new_nodes` 超限 / 不连当前节点 / `node_id` 冲突 | 丢弃该条并记 warning，其余 patch 照常应用 |
| 断链（模型判 CLOSED 而本地无图 / `notice=BOOTSTRAP`） | 本轮不改状态，把断链提示写进常驻位（快速）或注入 `<场景提示>`（慢速），提示正文补发信号（§8） |
| 地图任务输出不合格 | 保持 `OPEN`，恢复原状态，提示可用【冷启动建图】 |
| 离开落盘失败 | **不切 `OPEN` 态**，状态保持不变 |
| 聊天记录里找不到用户消息 | 回落 `setExtensionPrompt('WOA_DIRECTOR')`（仅慢速兜底）；仍不可用则本轮不注入 |
| `WOA_STAGE` 提示位在多轮后消失 | v1.5.1 起每次发送前都强制重写，不再依赖「文本有没有变」。若「宿主内状态块」仍为未找到，说明宿主整体裁掉了扩展提示位，此时切慢速模式绕过 |
| 联网底图取不到 | 整张换回内置底图 |
| `api.extension.store` 不可用 | 官方 ST 用 localStorage；再不可用时内存 Map |
| 顶部提示异常 / 停用 | `clearThinking()` 强制清空；`WOA.teardown()` 撤销管线、回滚监听、DOM 观察器与全局拦截器，并重置 `stageCache` / `maintenance` 与清空 `WOA_STAGE` |

---

## 18. 设置页数据契约（`core/task_settings.js`）

所有新增字段由 `normalizeUiSettings()` 深合并兜底，旧版本备份缺字段也能正常加载。

| 字段 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `initialized` | boolean | `false` | 首次引导是否完成 |
| `apiPresets` | `Array<{id,name,baseUrl,apiKey,model,timeoutMs,channel,proxyTemplate}>` | `[]` | API 预设池 |
| `taskRoutes` | `{daily,map,filter,storage}` | 全为 `''` | 任务 → 预设 id |
| `bridgeMode` | `'prompt' \| 'worldbook'` | `'prompt'` | 桥接协议注入方式 |
| `bridgeText` | string | `''` | 玩家编辑后的桥接协议正文；空 = 用默认模板 |
| `taskConfig.daily` | `{historyLayers,extractTags,excludeTags}` | `4 / '' / thought,img,image,Plugin_Director_Guide` | 基础任务 |
| `taskConfig.map` | 同上 | `1 / '' / 同上` | 建图任务 |
| `regionMap.online` | boolean | `true` | 区域地图联网底图开关 |
| `regionMap.tileTemplate` | string | `https://tile.openstreetmap.org/{z}/{x}/{y}.png` | 瓦片模板，须含 `{x}` `{y}`；留空 = 内置底图 |
| `narrativeMode` | `'fast' \| 'slow'` | `'fast'` | v1.5.0：叙事节奏。非 `'slow'` 一律归一成 `'fast'`（含缺失、旧存档、脏值） |
| `worldbookByTask` | `{daily,map,filter}` | `{daily:'none', map:'all', filter:'all'}` | v1.5.2：每任务世界书规则，值域 `'none' \| 'all' \| 'pick'`；旧 `worldbookSelectedUids` 数组迁移为三任务 `pick` |
| `fastMode.timeoutMs` | number | `20000` | 上一轮维护未完成时下一轮最多等多久；钳制在 **2000–120000** |
| `fastMode.stageDepth` | number | `1` | 常驻状态块的 `IN_CHAT` 深度；钳制在 **0–20**，取整 |

**任务连接解析顺序**（`resolveSettingsForTask`）：没有预设 → 原样返回；已分配且预设存在 → 用它；未分配且全局 `baseUrl` 为空 → 沿用预设池第一个；其余原样返回。

**正文标签过滤**（`applyTagFilters`）：先抽出全部 `MAP_SIGNAL` 注释 → `extractTags` 命中则只保留标签内容（一个都没命中则回落整段）→ `excludeTags` 逐个剔除成对与自闭合标签 → 把最后一条 `MAP_SIGNAL` 注释拼回结尾。

**收发全文**（`core/transcript.js`）：键 `transcript`，按 `chatScope` 隔离，`tasks.{filter,daily,map}.{send,recv,sendAt,recvAt,ok,meta}`；日志 `logs` 为 `{ts,lv,task,msg}[]`。写入全部 `try/catch`。

**桥接注入状态机**（`core/bridge_entry.js`）：写入走宿主 `getContext().saveWorldInfo(name, {entries}, true)`，立即写盘并刷新宿主 `worldInfoCache`；宿主没提供时回落 HTTP `/api/worldinfo/edit`（只写文件，需刷新页面）。条目为绿灯常驻、系统位置（`position: 0`、`depth: 0`）。

```
prompt ──(重新注入成功)──▶ worldbook
worldbook ──(当前角色世界书已无该条目)──▶ prompt（自动回落，settings 不变）
任意 ──(删除注入条目 / 还原 / 完全重置)──▶ prompt
```

两种模式下正文 AI 都只收到**一份**协议。内置桥接文本是 **v6.2**（用户版桥接 4.0）；设置页编辑过的用编辑稿，点「恢复默认」才换回 v6.2。

## 19. 长度与超时约定

| 项 | 约定 |
| --- | --- |
| 导演指令 / 简报注入块 | 不限长 |
| **常驻状态块（v1.5.0）** | **不限长**（用户明确要求「直接设为不截断，避免奇奇怪怪的问题」）。体量靠折叠已清空房间控制，不靠截字 |
| 破限头部 / 附加设定 / 桥接协议正文 | 不限长（防注入清洗保留） |
| 地图任务输入正文 / 世界书 / 聊天记录每条 / 收发全文 | 全文 |
| `<本轮正文>`（v6.1） | 全文；只剥 `MAP_SIGNAL` 与插件自己注入的块 |
| 可见历史楼层 | 按设置值（0–12），0 = 不带 `<前文剧情>`；`<本轮用户输入>` 仍给 |
| 校验器各字段 | 不截字 |
| `threshold_hint` | 提示词要求 ≤30 字；校验器不硬截，只在超长时记一条 warning |
| API 超时 | `DEFAULT_TIMEOUT_MS = 300000`；旧存档等于 30000 的自动升级 |
| 快速模式等待上限 | `fastMode.timeoutMs` 默认 20000，钳制 2000–120000 |
| 模型输出 `max_tokens` | 8192（测试连接仍只用 128） |

仍保留的两处不是内容截断：分析筛选任务每条世界书只发前 200 字摘要（提示词定义）；运行日志保留最近 200 条。


---

## 20. 区域层与区域类型（v1.5.2）

层级约定：`大陆 → 国家 → 行省 → … → 区域 → 具体地点 → 房间（仅封闭地图）`。坐标链以 `-` 分隔，**区域是倒数第二层**（`区域-地点`）；当最后一段本身就是区域（城镇 / 村落 / 山地 / 野外 / 水域）时，区域就是最后一段。

`buildRegion(state)` 的判定顺序：

1. 插件 AI 上报的 `open_state.region_name`（它知道这一层叫什么）；
2. 名字形态 + 层级：末段是 `城镇 / 村落 / 山地 / 野外 / 水域` 之一 → 取末段；否则取倒数第二段；
3. 带方位词（`…西北` / `…以东` / `…郊外` / `…深处`）且落在末段 → 剥掉方位词取基名（`灰岩镇西北` → `灰岩镇`）；
4. 兜底：末段名。

输出：

```jsonc
"region": {
  "name": "灰岩镇",
  "kind": "城镇",          // REGION_KINDS 之一
  "label": "城镇",         // 中文标签
  "index": 1,              // 在坐标链中的下标（面包屑高亮用）
  "full_coordinate": "阿斯塔利亚北部-灰岩镇"
}
```

`REGION_KINDS`：`城镇 / 村落 / 野外 / 山地 / 水域 / 遗迹 / 据点`。`guessRegionKind()` 的后缀表：

| 类型 | 命中后缀（示例） |
| --- | --- |
| 城镇 | `镇 / 城 / 堡 / 都城 / 王城 / 集市` |
| 村落 | `村 / 庄 / 寨 / 屯 / 营地`（营地归据点优先） |
| 山地 | `山 / 岭 / 峰 / 崖 / 谷 / 山脉` |
| 水域 | `湖 / 河 / 海 / 湾 / 溪 / 沼泽` |
| 野外 | `野 / 林 / 森林 / 荒原 / 平原 / 草原 / 郊` |
| 遗迹 | `遗迹 / 废墟 / 遗址 / 古墓 / 神庙` |
| 据点 | `据点 / 营地 / 要塞 / 哨所 / 塔` |
| 其他 | 都没命中 |

渲染口径：面包屑该层加角标 `区域`；标题右侧出 `.wx-kind` 徽标（七类配色）；附近地点每条出 `.ptag`；底图按类型换地貌（`buildRegionArt`）。

## 21. 敌对实力标注（v1.5.2）

`levelTag(hostile)` 统一渲染，三处共用（`【当前】` / `【已探索】` / `【相邻 · 未进入】`）：

| `level_info` | 输出 |
| --- | --- |
| `"Lv2"` / `"2"` | `〔Lv2〕` |
| `"筑基中期"` | `〔筑基中期〕` |
| `"三阶剑士"` | `〔三阶剑士〕` |
| 缺失 / 空串 / `null` | `〔实力未标注〕` |

规则：**原样透传**，不做世界观词表映射（修真写境界、西幻写等级、科幻写威胁等级都行）；缺失时不给「未知」「?」这类含糊值，而是一个明确的缺省标记，正文 AI 因此不会自行补一个等级。展示格式 `洞穴蝠〔Lv1〕 ×2`。

## 22. 收发全文的结构化渲染（v1.5.2）

入口：设置 → 数据与诊断 → 任一任务卡【查看发送全文】→ `showText(title, raw, { html: buildTranscriptHtml(raw), copyText: raw })`。

`ui/fmt_transcript.js` 的三条分支：

| 输入形态 | 处理 |
| --- | --- |
| 消息数组（含 `role` / `content`） | 每条一张 `.wx-tx-msg`（角色配色 + 楼层号），可折叠 |
| 单个 JSON 对象 | 美化缩进 + 语法着色 |
| 纯文本 | 按标签切段 |

切段标签：`<背景设定>` `<前文剧情>` `<本轮用户输入>` `<本轮正文>` `<校准请求>` `<附加设置>` `<地图与地点数据>` `<封闭地图完整数据>` `<空间状态参考>`；`<WI_ENTRY>` 单独拆成一条（段内若仍含则递归）。每段标字节数与**估算 token**（`字节数 / 3` 取整，仅用于判断体量，不是计费口径）。

**内容不变原则**：渲染只改呈现，不改一个字符；`copyText` 始终是落盘的原文，复制不会拿到 HTML。
