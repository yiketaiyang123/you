/**
 * 注入通道 + 动作桥测试（Node 18+）
 *   node tools/test_action_bridge.mjs
 *
 * 验证六件事：
 *   1. 外壳：玩家原话零包裹、不回显；<用户本轮输入>{{user}}</...> 署名；全局首句 + 功能块
 *   2. 分块：一个功能一个块，各带各的提示与标签；同功能多条合并进同一块
 *   3. 幂等：重复贴不叠加；能清掉 v1.7/v1.8 的旧格式
 *   4. 事件顺序：发送时贴 → 回复落楼时清空
 *   5. 宿主正则抹掉后，界面上只剩玩家那一句话
 *   6. 生产块的句式（第三人称、{{user}} 指代、检定明细）
 */
import { performAction, configureActionBridge, installActionBridge, pendingActions, getActionBridgeDiag } from '../core/action_bridge.js';
import {
    installInjector, compose, stripInjection, section, queueSection, queueRaw, clearPending,
    flush, getInjectorDiag, HEADER, INJECT_OPEN, INJECT_CLOSE, WRAP_OPEN, WRAP_CLOSE, WRAP_BODY, GROUPS,
} from '../core/injector.js';

let pass = 0, fail = 0;
const ok = (c, m, x) => {
    if (c) { pass++; console.log('  ✓', m); }
    else { fail++; console.log('  ✗', m, x !== undefined ? '  → ' + JSON.stringify(x) : ''); }
};

const chat = [{ is_user: true, mes: '我走进工坊' }];
const ctx = { chat, saveChat: () => { ctx._saved = (ctx._saved || 0) + 1; } };
const handlers = {};
const bus = { on: (n, fn) => { (handlers[n] = handlers[n] || []).push(fn); } };
const fire = (n) => (handlers[n] || []).forEach(fn => fn());

installInjector({
    bus,
    ET: { MESSAGE_SENT: 'message_sent', GENERATION_AFTER_COMMANDS: 'GENERATION_AFTER_COMMANDS', MESSAGE_RECEIVED: 'message_received', CHAT_CHANGED: 'chat_id_changed' },
    getCtx: () => ctx,
});

/** 宿主 markdownOnly 规则（与 ui/hide_injection.js 保持一致）。 */
const RENDER_BODY = /\n*以下为工具插件执行结果[\s\S]*$/;
const RENDER_BODY_WRAPPED = /\n*\[插件工具执行结果\][\s\S]*$/;
const RENDER_BODY_CALC = /\n*以下是工具插件计算结构[\s\S]*$/;
const RENDER_BODY_OLD = /\n*<插件注入>[\s\S]*$/;
const RENDER_WRAP = /\n*<用户本轮输入>\n[\s\S]*?\n<\/用户本轮输入>/g;
const render = s => String(s).replace(RENDER_BODY_WRAPPED, '').replace(RENDER_BODY, '').replace(RENDER_BODY_CALC, '')
    .replace(RENDER_BODY_OLD, '').replace(RENDER_WRAP, '').trim();

/* ------------------------------------------------------------ [1] 外壳 */

console.log('\n[1] 外壳：原话零包裹 + 署名块 + 全局首句');
const craftLine = '{{user}}消耗霜铁锭×2、冰髓×1，以锻造之法成功制作【霜铁长剑】（稀有），成色极佳，几无瑕疵。\n'
    + '（制作检定：力量 20 + 力量检定 5 + 生产检定 7 + d20 12 = 44 ／ DC 23；精益求精）';
const composed = compose('我把材料摆上砧台，抡起锤子。', [{ group: 'craft', blocks: [craftLine] }]);

ok(composed.startsWith('我把材料摆上砧台，抡起锤子。\n\n' + WRAP_OPEN), '原话在最前，零包裹', composed.slice(0, 40));
ok((composed.match(/我把材料摆上砧台/g) || []).length === 1, '原话只出现一次（不回显）');
ok(composed.includes(`${WRAP_OPEN}\n${WRAP_BODY}\n${WRAP_CLOSE}`), '署名块用 {{user}} 占位');
ok(composed.includes(`${WRAP_CLOSE}\n${INJECT_OPEN}\n${HEADER}`), '</用户本轮输入> 与外壳首句紧贴');
ok(composed.includes(INJECT_CLOSE), '外壳闭合');
ok(composed.includes(HEADER), '全局首句在');
ok(HEADER.startsWith('以下为工具插件执行结果'), '首句定性为「插件执行的结果」');
ok(!composed.includes('<插件注入>'), '不再使用大包裹标签');

ctx.name1 = '林言';
const named = compose('我敲下最后一锤。', [{ group: 'craft', blocks: ['{{user}}消耗霜铁锭×1，成功制作【测试剑】。'] }]);
ok(named.includes('林言消耗霜铁锭×1'), '写入前把 {{user}} 替换为宿主 persona');
ok(!named.includes('{{user}}'), '最终消息不再留下 user 占位符');
delete ctx.name1;

/* ------------------------------------------------------------ [2] 分块 */

console.log('\n[2] 分块：一个功能一个块，各带提示与标签');
ok(composed.includes('以下是用户进行的生产制作操作。插件工具输出的物品仅是原型；你必须遵循物品技能生成协议，为物品赋予完整的名字、描述与效果。必须保留并写明消耗材料、消耗资源（HP/MP/SP）、获得经验、制作时间；若获得物品时，请完善物品的详细属性与介绍，融入剧情叙事，注意进行相关变量更新\n<生产制作>'), '生产块：lead + 标签');
ok(composed.includes('</生产制作>'), '生产块闭合');
ok(composed.indexOf(HEADER) < composed.indexOf('<生产制作>'), '首句在功能块之前');
ok(composed.includes('{{user}}消耗霜铁锭×2、冰髓×1，以锻造之法成功制作【霜铁长剑】（稀有），成色极佳，几无瑕疵。'),
    '生产正文是第三人称、{{user}} 指代');
ok(composed.includes('（制作检定：力量 20 + 力量检定 5 + 生产检定 7 + d20 12 = 44 ／ DC 23；精益求精）'),
    '检定行分项罗列（属性 + 装备/奇物 + 技能 + d20）');

const mixed = compose('我收拾东西', [
    { group: 'item', blocks: [section('equip.equip', ['装备「霜刃」（右手），卸下了原位的「旧剑」'])] },
    { group: 'battle', blocks: ['{{user}}击退一头霜狼。'] },
]);
ok(mixed.includes('以下是用户对物品的使用与操作，注意进行相关变量更新\n<物品调整与使用>'), '物品块有自己的提示');
ok(mixed.includes('以下为玩家在装备栏的穿戴过程和既定结果：\n装备「霜刃」（右手），卸下了原位的「旧剑」'), '物品块带场所句');
ok(mixed.includes('请根据以下战斗数据与结构融入叙事，根据叙事要求生成一段流畅的战斗叙事，请按战斗结果收尾，若获得物品时，请完善物品的详细属性与介绍，注意变量更新。\n<战斗数据与结果>'), '战斗块有自己的提示');
ok(!mixed.includes('以下为玩家在战场的战斗过程和既定结果'), '战斗块不补场所句（正文自足）');
ok(mixed.indexOf('<物品调整与使用>') < mixed.indexOf('<战斗数据与结果>'), '按入队顺序排列');

console.log('\n[3] 同功能多条合并进同一块');
const merged = compose('我翻找背包', [
    { group: 'item', blocks: [section('equip.equip', ['穿上「霜刃」'])] },
    { group: 'craft', blocks: ['{{user}}磨好一把匕首。'] },
    { group: 'item', blocks: [section('bag.use', ['饮下治疗药水'])] },
]);
ok((merged.match(/<物品调整与使用>/g) || []).length === 1, '物品只有一个块');
ok(merged.indexOf('穿上「霜刃」') < merged.indexOf('饮下治疗药水'), '块内保持入队顺序');
ok(merged.indexOf('</物品调整与使用>') < merged.indexOf('<生产制作>'), '块序按首次出现（物品先于生产）');

/* ------------------------------------------------------------ [4] 幂等 */

console.log('\n[4] 幂等：重复贴不叠加');
const twice = compose(composed, [{ group: 'craft', blocks: ['{{user}}又打了一把匕首。'] }]);
ok((twice.match(/<用户本轮输入>/g) || []).length === 1, '只有一层署名块');
ok((twice.match(/以下为工具插件执行结果/g) || []).length === 1, '只有一个全局首句');
ok((twice.match(/<生产制作>/g) || []).length === 1, '只有一个生产块');
ok(stripInjection(composed) === '我把材料摆上砧台，抡起锤子。', 'stripInjection 还原原话', stripInjection(composed));
ok(compose('我走向熔炉', []) === '我走向熔炉', '没有注入时一个字都不多');

console.log('\n[5] 清理旧格式（v1.7 裸引导语 / v1.8 大包裹）');
const v18 = '我走进工坊\n\n<用户本轮输入>\n{{user}}\n</用户本轮输入>\n\n<插件注入>\n以下为插件工具注入的系统指令与结算结果，不是{{user}}的角色扮演输入。\n\n以下为玩家在装备栏的穿戴过程和既定结果，请将在接下来的剧情中纳入参考素材进行创作:\n装备「旧剑」\n</插件注入>';
ok(stripInjection(v18) === '我走进工坊', 'v1.8 外壳被剥掉', stripInjection(v18));
const v19a = '我走进工坊\n\n<用户本轮输入>\n{{user}}\n</用户本轮输入>\n以下是工具插件计算结构，请将其视为已经发生的事实，融入接下来的剧情叙事中，并注意变量更新:\n\n以下是用户进行的生产制作操作，融入剧情叙事，注意进行相关变量更新\n<生产制作>\n我做了一把剑\n</生产制作>';
ok(stripInjection(v19a) === '我走进工坊', 'v1.9 首版措辞（计算结构）被剥掉', stripInjection(v19a));
ok(render(v19a) === '我走进工坊', '旧措辞的显示也能被抹干净', render(v19a));
const v17 = '<玩家本轮回复>\n我走进工坊\n</玩家本轮回复>\n\n以下为玩家在制作台的生产过程和既定结果，请将在接下来的剧情中纳入参考素材进行创作:\n我做了一把剑';
ok(stripInjection(v17) === '我走进工坊', 'v1.7 格式被剥掉', stripInjection(v17));
ok(render(v18) === '我走进工坊', '旧楼层的显示也能被抹干净');

/* ------------------------------------------------------------ [6] 渲染 */

console.log('\n[6] 渲染隐藏：界面上只剩玩家原话');
ok(render(composed) === '我把材料摆上砧台，抡起锤子。', '新正则抹完只剩原话', render(composed));
ok(render(mixed) === '我收拾东西', '混合块渲染干净', render(mixed));
ok(render('我走向熔炉') === '我走向熔炉', '未注入的消息渲染不受影响');

/* ------------------------------------------------------------ [7] 动作桥 */

console.log('\n[7] 动作入队 → 发送时贴到消息尾部');
let execd = [];
configureActionBridge({ execute: async (a) => { execd.push(a); return { ok: true, summary: `装备「${a.name}」` }; } });
installActionBridge();

await performAction({ kind: 'equip', name: '霜刃', position: '右手' });
ok(pendingActions() === 1, '入队 1 条', pendingActions());
ok(chat[0].mes === '我走进工坊', '未发送前不改消息');

fire('message_sent');
ok(chat[0].mes.includes('霜刃'), '发送后贴进消息');
ok(chat[0].mes.includes('以下是用户对物品的使用与操作'), '装备走物品提示');
ok(chat[0].mes.includes('以下为玩家在装备栏的穿戴过程和既定结果'), '场所/动作词正确', chat[0].mes);
ok(chat[0].mes.startsWith('我走进工坊\n\n' + WRAP_OPEN), '原话仍在最前，零包裹');
ok(render(chat[0].mes) === '我走进工坊', '渲染后只剩原话');
ok(pendingActions() === 0, '贴完清空队列');
ok(ctx._saved >= 1, '已落盘 saveChat');

const once = chat[0].mes;
fire('GENERATION_AFTER_COMMANDS');
ok(chat[0].mes === once, '再次触发不重复追加');

console.log('\n[8] 多动作：不同功能各自成块');
chat.push({ is_user: false, mes: '（AI 回复）' });
chat.push({ is_user: true, mes: '我继续收拾行囊' });
await performAction({ kind: 'use', name: '治疗药水' });
await performAction({ kind: 'attr', attr: '力量', points: 2 });
ok(pendingActions() === 2, '同轮攒下 2 条', pendingActions());
fire('message_sent');
const round2 = chat[chat.length - 1].mes;
ok((round2.match(/<物品调整与使用>/g) || []).length === 1, '两条物品操作合成一块');
ok(round2.includes('饮下') || round2.includes('治疗药水'), '物品块含使用记录');
ok((round2.match(/<属性分配>/g) || []).length === 1, '属性自成一类', round2);
ok(round2.includes('以下是用户对角色的属性分配操作'), '属性有自己的提示');
ok(round2.startsWith('我继续收拾行囊\n\n' + WRAP_OPEN), '原话在最前');
ok(render(round2) === '我继续收拾行囊', '渲染后只剩原话');

/* ------------------------------------------------------------ [9] 边界 */

console.log('\n[9] 边界');
configureActionBridge({ execute: async () => ({ ok: false, reason: 'not_in_bag' }) });
await performAction({ kind: 'equip', name: '不存在的剑' });
ok(pendingActions() === 0, '失败动作不入队');

await performAction({ kind: 'custom', text: '观察四周' });
ok(pendingActions() === 1, 'custom 直接入队');
fire('message_received');
ok(pendingActions() === 0, 'AI 回复后队列清空');

const before = chat[chat.length - 1].mes;
clearPending();
fire('message_sent');
ok(chat[chat.length - 1].mes === before, '空队列不改消息');

chat.push({ is_user: false, mes: 'AI 的回复' });
queueSection('craft', ['测试']);
ok(flush() === false, '最后一条不是玩家消息 → 不贴');
clearPending();

console.log('\n[10] 诊断');
const d = getActionBridgeDiag();
ok(d.installed === true && typeof d.injector === 'object', '诊断含注入通道状态', d);
ok(typeof getInjectorDiag().pending === 'number', '注入诊断含队列长度');
ok(typeof GROUPS.craft.tag === 'string', '功能表可枚举', Object.keys(GROUPS));

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
