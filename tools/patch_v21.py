#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
v2.1 资产修订脚本（可复现、可审计）。

⚠ 【v1.1.0 起已废弃，仅保留作历史审计】v4.0 提示词已整条撤回 B13 坐标注入链路，
本脚本若对 v3.0+ 资产运行会把 entry_signal_candidate / <ENTRY_SIGNAL_COORDINATE>
重新插回，直接破坏 v4.0 契约。下方版本护栏会在检测到源版本 >= 3 时拒绝执行。

对 5 份 v2.0 提示词资产做最小必要修订，修复工程评估报告中确认的契约断点：
  B13  : 新增 entry_signal_candidate，闭合 ENTRY_SIGNAL_COORDINATE -> MAP_SIGNAL 链路
  G-pos: director_guide_for_main_ai 位置统一到 modules_output.map_explore 根层
  G-hid: 隐藏节点必须作为 is_hidden:true 写入 nodes，解决解锁后无处点亮
输入 : prompts/source/*.txt（v2.0 原文，来自资料库）
输出 : 原地覆写 prompts/source/*.txt（v2.1）
本脚本幂等：检测到 v2.1 标记即跳过对应修订。
"""
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parent.parent / "prompts" / "source"

# ---------------------------------------------------------------- 版本护栏（v1.1.0）
_dm_meta = (ROOT / "daily_maintenance.txt").read_text(encoding="utf-8")
_ver = re.search(r"^\s*version\s*:\s*v(\d+)", _dm_meta, re.M)
if _ver and int(_ver.group(1)) >= 3:
    sys.exit(
        "[ABORT] 检测到提示词源版本 >= v3（当前 v4.0 已整条撤回 B13）。\n"
        "        tools/patch_v21.py 仅适用于 v2.0 -> v2.1 的一次性修订，拒绝执行以免破坏资产。\n"
        "        修改提示词请直接编辑 prompts/source/*.txt，再运行 tools/build_prompts.py。"
    )


def patch(path: Path, replacements: list[tuple[str, str]], marker: str) -> None:
    text = path.read_text(encoding="utf-8")
    if marker in text:
        print(f"[skip] {path.name}: already v2.1")
        return
    for i, (old, new) in enumerate(replacements, 1):
        if old not in text:
            raise SystemExit(f"[FATAL] {path.name} replacement #{i} not found:\n{old[:160]}")
        text = text.replace(old, new, 1)
    path.write_text(text, encoding="utf-8")
    print(f"[ ok ] {path.name}: applied {len(replacements)} replacements")


# ---------------------------------------------------------------- daily_maintenance
dm = ROOT / "daily_maintenance.txt"
patch(dm, [
    # 1) changelog
    (
        "changelog  : v2.0 修复 G2/G4/G6/G7/G8/G10/G13：补输入契约与插槽锚点、\n"
        "             updated_nodes_delta 改结构化 patch、删除由 AI 复述的连通路牌、\n"
        "             补齐 hidden_connections 解锁、补不可变字段白名单与注入隔离、统一命名",
        "changelog  : v2.0 修复 G2/G4/G6/G7/G8/G10/G13：补输入契约与插槽锚点、\n"
        "             updated_nodes_delta 改结构化 patch、删除由 AI 复述的连通路牌、\n"
        "             补齐 hidden_connections 解锁、补不可变字段白名单与注入隔离、统一命名\n"
        "             v2.1 (B13 链路闭合)：新增 entry_signal_candidate 结构化字段，由代码\n"
        "             据此注入 <ENTRY_SIGNAL_COORDINATE>；director_guide_for_main_ai 统一\n"
        "             上移至 modules_output.map_explore 根层，与 Minimal_Valid_Example 一致",
    ),
    # 2) Strict_Global_Output：director_guide 移出 closed_state_patch，新增 entry_signal_candidate
    (
        '        ],\n'
        '        "director_guide_for_main_ai": "string，150 字内，指令口吻，直接注入 <Plugin_Director_Guide>"\n'
        '      }\n'
        '    }\n'
        '  }\n'
        '}',
        '        ]\n'
        '      },\n'
        '      "director_guide_for_main_ai": "string，150 字内，指令口吻，直接注入 <Plugin_Director_Guide>",\n'
        '      "entry_signal_candidate": null\n'
        '    }\n'
        '  }\n'
        '}',
    ),
    # 3) 输出说明补充
    (
        "非当前场景模式的子字段填 null（如 OPEN 模式下 closed_state_patch 为 null）。\n"
        "last_visited_timestamp 由代码在玩家离开场所时写入，不由你输出。",
        "非当前场景模式的子字段填 null（如 OPEN 模式下 closed_state_patch 为 null）。\n"
        "entry_signal_candidate 的结构与填写条件见 <Entry_Signal_Contract>；\n"
        "scene_mode = CLOSED、未激活地图模块或条件不满足时，一律填 null。\n"
        "last_visited_timestamp 由代码在玩家离开场所时写入，不由你输出。",
    ),
    # 4) 新增链路契约段（插在 </Plugin_Daily_Maintenance_Framework> 之前）
    (
        "</Plugin_Daily_Maintenance_Framework>",
        "<Entry_Signal_Contract>\n"
        "entry_signal_candidate 是【代码与资产二之间的唯一链路】，用于闭合资产二入口截断\n"
        "触发条件 (c)「本轮存在 <ENTRY_SIGNAL_COORDINATE>」。仅当以下三条【同时】满足时\n"
        "才填对象，否则一律填 null：\n"
        "  1) scene_mode = OPEN 且地图模块已激活；\n"
        "  2) 玩家本轮明确表达「进入某封闭探索场所」的意图，或剧情已推进到该场所入口\n"
        "     （纯社交性进入、路过、远望、提及、返回外部均不算）；\n"
        "  3) 该场所短名称【不在】<INPUT_LOCAL_STATE> 的已建档封闭场所标准名称清单内。\n"
        "对象结构（两个字段都必须给出，坐标只能取自本地状态）：\n"
        '  "entry_signal_candidate": {\n'
        '    "facility_name": "string，场所短名称",\n'
        '    "parent_open_coordinate": "string，与 <INPUT_LOCAL_STATE>.full_coordinate 逐字一致"\n'
        "  }\n"
        "代码据此构造 location_key = parent_open_coordinate + \"-\" + facility_name，并在\n"
        "本轮主 AI 生成前写入 <ENTRY_SIGNAL_COORDINATE> 注入资产二（同轮生效）；\n"
        "主 AI 才会发射 MAP_SIGNAL。\n"
        "你【不得】自行输出坐标链、MAP_SIGNAL 或任何信号文本，也不得把本判断写进\n"
        "director_guide_for_main_ai 或向玩家解释插件行为。\n"
        "</Entry_Signal_Contract>\n"
        "</Plugin_Daily_Maintenance_Framework>",
    ),
    # 5) 示例补字段，保持示例与 schema 一致
    (
        '"open_road_signs":["灰岩镇郊","灰岩矿洞"]},"closed_state_patch":null,'
        '"director_guide_for_main_ai"',
        '"open_road_signs":["灰岩镇郊","灰岩矿洞"]},"closed_state_patch":null,'
        '"entry_signal_candidate":null,"director_guide_for_main_ai"',
    ),
], marker="v2.1 (B13 链路闭合)")


# ---------------------------------------------------------------- slot_map_explore
sm = ROOT / "slot_map_explore.txt"
patch(sm, [
    (
        "changelog  : v2.0 修复 G6/G7/G8：结构化 patch、移除由 AI 输出的连通路牌、\n"
        "             明确不可变拓扑、补暗门解锁与跨节点警报联动",
        "changelog  : v2.0 修复 G6/G7/G8：结构化 patch、移除由 AI 输出的连通路牌、\n"
        "             明确不可变拓扑、补暗门解锁与跨节点警报联动\n"
        "             v2.1 (B13 链路闭合)：入口意图改为填写 entry_signal_candidate，\n"
        "             坐标与信号一律由代码生成；明确 director_guide 位于根层",
    ),
    (
        "- 若玩家本轮意图是「直接进入某个尚未生成结构的封闭场所」，\n"
        "  在 director_guide_for_main_ai 中提醒正文 AI：推进至入口处即停笔，\n"
        "  由插件代码注入坐标后发射 MAP_SIGNAL。你【不得】自行编写坐标链或信号内容。",
        "- 若玩家本轮意图是「直接进入某个尚未生成结构的封闭场所」，\n"
        "  在 director_guide_for_main_ai 中提醒正文 AI：推进至入口处即停笔；\n"
        "  同时按 <Entry_Signal_Contract>（见主干）填写 entry_signal_candidate。\n"
        "  坐标链、location_key 与 MAP_SIGNAL 一律由插件代码生成并注入资产二，\n"
        "  你【不得】自行编写坐标链、信号内容或任何标签文本。",
    ),
    (
        "在根 JSON 的 modules_output.map_explore 下输出（结构见主干 <Strict_Global_Output>）：\n"
        "scene_mode / full_coordinate / open_state / closed_state_patch / director_guide_for_main_ai。\n"
        "其中 closed_state_patch.updated_nodes_delta[].patch 只允许包含\n"
        "hostiles / valuables / neutrals / events / hidden_connections / visited。",
        "在根 JSON 的 modules_output.map_explore 下输出（结构见主干 <Strict_Global_Output>）：\n"
        "scene_mode / full_coordinate / open_state / closed_state_patch /\n"
        "director_guide_for_main_ai / entry_signal_candidate。\n"
        "其中 closed_state_patch.updated_nodes_delta[].patch 只允许包含\n"
        "hostiles / valuables / neutrals / events / hidden_connections / visited。\n"
        "director_guide_for_main_ai 位于 map_explore 根层，【不在】closed_state_patch 内。",
    ),
], marker="v2.1 (B13 链路闭合)")


# ---------------------------------------------------------------- worldbook_bridge
wb = ROOT / "worldbook_bridge.txt"
patch(wb, [
    (
        "changelog  : v2.0 修复 G5/G9/G10：坐标改由代码注入、截断改可判定条件 + 排除项 +\n"
        "             去重与位置约束、补导演指令缺失时的降级分支、补输入隔离与防剧透声明",
        "changelog  : v2.0 修复 G5/G9/G10：坐标改由代码注入、截断改可判定条件 + 排除项 +\n"
        "             去重与位置约束、补导演指令缺失时的降级分支、补输入隔离与防剧透声明\n"
        "             v2.1 (B13 链路闭合)：条件 (c) 的 <ENTRY_SIGNAL_COORDINATE> 现由\n"
        "             代码依据资产三的 entry_signal_candidate 逐轮动态注入，链路不再悬空",
    ),
], marker="v2.1 (B13 链路闭合)")


# ---------------------------------------------------------------- closed_map_gen
cm = ROOT / "closed_map_gen.txt"
patch(cm, [
    (
        "  f) depth_tier 为 core 的节点至少部署 1 个首领级 hostile。",
        "  f) depth_tier 为 core 的节点至少部署 1 个首领级 hostile。\n"
        "  g) hidden_connections 中出现的每个 target_id，都【必须】作为完整节点写入\n"
        "     nodes 数组，并额外带 \"is_hidden\": true；该隐藏节点同样包含 Strict_Output_Schema\n"
        "     要求的全部字段。隐藏节点不得出现在任何节点的 connected_to 中，约束 (b) 的\n"
        "     可达性只校验 is_hidden 不为 true 的明面节点。初始 visited 一律 false，\n"
        "     解锁前由前端完全不渲染（防止解锁后无处点亮，同时不破坏明面拓扑）。",
    ),
    (
        "             last_visited_timestamp、location_key 由代码注入、结构化约束抽取、\n"
        "             拓扑硬约束、3 节点最小完整 few-shot",
        "             last_visited_timestamp、location_key 由代码注入、结构化约束抽取、\n"
        "             拓扑硬约束、3 节点最小完整 few-shot\n"
        "             v2.1：隐藏目标节点须以 is_hidden:true 落入 nodes，可达性校验仅\n"
        "             针对明面节点，解决「无孤立节点」与「隐藏节点不写入 connected_to」冲突",
    ),
], marker="v2.1：隐藏目标节点")

print("\nAll v2.1 patches applied.")
