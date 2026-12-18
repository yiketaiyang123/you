/**
 * test_battle_card.mjs — 正文交战入口（交战牌）纯逻辑测试
 *
 * 覆盖：
 *   - 待战 / 战斗中 / 待结算 / 胜利 / 失败 / 撤离 / 逃跑（禁用）七种牌面
 *   - 原生 button、场景层、SVG 战徽、动作与文案
 *   - 敌名/等级/结果文本全部转义（AI 输出是不可信内容）
 *   - 没有角色消息时不误挂到用户/系统消息上
 *   - 待战钉在触发楼层：回复后逃跑、删回复后恢复进入战斗、战报不固定
 */
import { buildBattleCardHtml, resolveBattleCardView, resolveBattleTriggerFloor } from '../ui/tail_and_minimap.js';
import { getLastCharacterMessageElement, getMessageElementById } from '../core/st_adapter.js';
import { setPendingEncounter, clearPendingEncounter, findLatestBattleSignalInChat, findLegacyFleeTriggerInChat } from '../core/battle_signal.js';
import { isLegacyAutoFleeBoard } from '../core/combat_link.js';

let pass = 0, fail = 0;
const bad = [];
function ok(c, m, x) { if (c) pass++; else { fail++; bad.push(m + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); } }

const foes = [
    { name: '霜骨守卫', level: 7, boss: true },
    { name: '雾林狼', level: 6 },
    { name: '雾林狼·2', level: 6 },
    { name: '第四只', level: 2 },
];

/* ---------- 1. 待战 ---------- */
const pending = buildBattleCardHtml({ enemies: foes }, null);
ok(pending.startsWith('<button type="button" class="woa-root woa-battlecard pending"'), '待战牌是原生 button 且带 pending', pending.slice(0, 90));
ok(pending.includes('data-woa-action="battle-prep"'), '待战牌动作是 battle-prep');
ok(pending.includes('woa-bc-scene') && pending.includes('<svg') && pending.includes('woa-bc-crest'), '待战牌有星尘场景层与 SVG 战徽');
ok(pending.includes('首领遭遇') && pending.includes('敌方 4 名'), '首领遭遇与敌方人数显示正确');
ok(pending.includes('战斗一触即发') && pending.includes('进入战斗'), '待战牌标题与按钮文案正确');
ok(pending.includes('霜骨守卫') && pending.includes('Lv.7'), '敌名与等级显示在牌上');
ok(pending.includes('另 1 名') && !pending.includes('第四只'), '最多列 3 名敌人，其余折叠');

/* ---------- 2. 战斗中 / 待结算 ---------- */
const fighting = buildBattleCardHtml(null, { kind: 'fighting', enemies: foes });
ok(fighting.includes('woa-battlecard fighting'), '战斗中牌面带 fighting 类');
ok(fighting.includes('战斗进行中') && fighting.includes('继续战斗'), '战斗中显示继续战斗');
const over = buildBattleCardHtml(null, { kind: 'fighting', over: true, enemies: foes });
ok(over.includes('战斗待结算') && over.includes('返回结算'), '已分胜负但未收战时显示待结算');

/* ---------- 3. 战果 ---------- */
const win = buildBattleCardHtml(null, { kind: 'result', win: true, outcome: '战斗胜利', enemies: foes });
ok(win.includes('woa-battlecard win'), '胜利牌面带 win 类');
ok(win.includes('data-woa-action="battle-report"') && win.includes('查看战报'), '战果牌动作是查看战报');
ok(win.includes('战果') && win.includes('战斗胜利'), '战果牌显示结果标题');
const lose = buildBattleCardHtml(null, { kind: 'result', win: false, outcome: '战斗失败', enemies: foes });
ok(lose.includes('woa-battlecard lose') && lose.includes('战斗失败'), '失败牌面带 lose 类');
const escaped = buildBattleCardHtml(null, { kind: 'result', win: false, escaped: true, outcome: '已脱离战斗', report: '逃跑成功' });
ok(escaped.includes('woa-battlecard escape') && escaped.includes('已脱离战斗'), '撤离牌面带 escape 类');
ok(escaped.includes('查看战报'), '没有敌人列表的撤离战果牌仍能渲染');
const fled = buildBattleCardHtml({ enemies: foes }, null, { fled: true });
ok(fled.includes('woa-battlecard fled') && fled.includes('已逃跑') && fled.includes('无法进入'), '回复后牌面切成已逃跑');
ok(fled.includes(' disabled') && fled.includes('aria-disabled="true"'), '逃跑牌是原生禁用按钮');
ok(!fled.includes('data-woa-action="battle-prep"') && !fled.includes('进入战斗'), '逃跑牌不再提供进入战斗动作');
const flagIgnored = buildBattleCardHtml(null, { kind: 'fighting', enemies: foes }, { fled: true });
ok(flagIgnored.includes('woa-battlecard fighting') && !flagIgnored.includes('woa-battlecard fled'), '已开战时不会被误切成逃跑');

/* ---------- 4. 空态与转义 ---------- */
ok(buildBattleCardHtml(null, null) === '', '没有信号也没有战果时不渲染');
const evil = buildBattleCardHtml({ enemies: [{ name: '<img src=x onerror=alert(1)>', level: '<b>9</b>' }] }, null);
ok(!evil.includes('<img') && evil.includes('&lt;img'), '敌名按不可信文本转义');
ok(!evil.includes('<b>9</b>') && evil.includes('&lt;b&gt;9&lt;/b&gt;'), '等级按不可信文本转义');
const evilTitle = buildBattleCardHtml(null, { kind: 'result', win: true, outcome: '<script>x</script>', enemies: [] });
ok(!evilTitle.includes('<script>') && evilTitle.includes('&lt;script&gt;'), '战果标题按不可信文本转义');

/* ---------- 5. 触发楼层固定 / 回复=逃跑 / 删回复恢复 ---------- */
const RAW = '{"foes":[{"name":"霜狼","level":3}]}';
const signalMes = '风雪里传来低吼。<!-- BATTLE_SIGNAL: ' + RAW + ' -->';
const signalMsg = { is_user: false, mes: signalMes, send_date: 'D1' };
const anchor = { enemies: foes, raw: RAW, floor: 1, sendDate: 'D1' };
const atTrigger = [{ is_user: true, mes: '开局', send_date: 'D0' }, signalMsg];
let view = resolveBattleCardView(null, anchor, atTrigger);
ok(view.hostIndex === 1 && view.html.includes('进入战斗') && !view.fled, '待战牌固定在触发楼层');
const replied = atTrigger.concat([{ is_user: true, mes: '我直接回复', send_date: 'D2' }]);
view = resolveBattleCardView(null, anchor, replied);
ok(view.hostIndex === 1 && view.fled && view.html.includes('已逃跑') && view.html.includes(' disabled'), '触发楼层后有回复：原地切成不可点的逃跑');
const aiAfter = replied.concat([{ is_user: false, mes: 'AI 回复', send_date: 'D3' }]);
view = resolveBattleCardView(null, anchor, aiAfter);
ok(view.hostIndex === 1 && view.fled, 'AI 回复后牌仍留在触发楼层');
view = resolveBattleCardView(null, anchor, atTrigger);
ok(view.hostIndex === 1 && !view.fled && view.html.includes('进入战斗'), '删掉回复回到触发楼层：恢复进入战斗');
const shifted = [{ is_user: false, mes: '更早的 AI 楼', send_date: 'D00' }, signalMsg, { is_user: true, mes: '回复' }];
ok(resolveBattleTriggerFloor({ ...anchor, floor: 2 }, shifted) === 1, '更早楼层被删导致下标位移：按信号原文重新定位');
view = resolveBattleCardView(null, { enemies: foes, raw: RAW }, aiAfter);
ok(view.hostIndex === 1 && view.fled, '没有楼层锚点的旧待战也按信号原文固定在触发楼层');
const fightBoard = { kind: 'fighting', enemies: foes, raw: RAW, floor: 1, sendDate: 'D1' };
view = resolveBattleCardView(fightBoard, null, aiAfter);
ok(view.hostIndex === 1 && view.html.includes('woa-battlecard fighting') && !view.fled, '战斗中牌也固定在触发楼层');
view = resolveBattleCardView({ kind: 'result', win: true, outcome: '战斗胜利', enemies: foes }, null, aiAfter);
ok(view.useLastHost === true && view.html.includes('查看战报'), '战报不固定在触发楼层，仍跟最后一条 AI 消息');
const anchoredResult = { kind: 'result', win: true, outcome: '战斗胜利', enemies: foes, floor: 3, sendDate: 'D3' };
view = resolveBattleCardView(anchoredResult, null, aiAfter);
ok(view.hostIndex === 3 && view.useLastHost === false && !view.staleResult && view.html.includes('战斗胜利'), '有锚点的战报挂在锚定的 AI 楼层');
view = resolveBattleCardView({ ...anchoredResult, floor: 2, sendDate: 'D2' }, null, atTrigger);
ok(view.staleResult === true && view.html === '', '战果锚定的楼层被删后判定为失效');
view = resolveBattleCardView({ ...anchoredResult, floor: 3, sendDate: 'OLD-DATE' }, null, aiAfter);
ok(view.staleResult === true && view.html === '', '同一楼层被重新生成（发送时间变化）后旧战果失效');
const enc = setPendingEncounter({ enemies: foes, raw: RAW }, 'src', { floor: 6, sendDate: 'D6' });
ok(enc.floor === 6 && enc.sendDate === 'D6', '待战保存触发楼层与发送时间');
const re = setPendingEncounter(enc, 'src');
ok(re.floor === 6 && re.sendDate === 'D6', '恢复待战时保留楼层锚点');
clearPendingEncounter();
ok(isLegacyAutoFleeBoard({ kind: 'result', escaped: true, report: '逃跑检定：敏捷 1 + d20 2 = 3 ／ DC 9 → 成功' }), '识别旧版自动逃跑战果牌');
ok(!isLegacyAutoFleeBoard({ kind: 'result', escaped: true, v7: true, enemies: [{ name: '霜狼' }], report: '逃跑检定：x' }), '真实战报不会被当成旧自动逃跑牌');
const chatForFind = [{ is_user: true, mes: 'u' }, { is_user: false, mes: signalMes, send_date: 'D1' }, { is_user: false, mes: '普通楼' }];
const hit = findLatestBattleSignalInChat(chatForFind, null);
ok(hit && hit.index === 1 && hit.sig.ok, '能在聊天里找到最后一条战斗信号');
const legacyChat = [
    { is_user: true, mes: '开局' },
    signalMsg,
    { is_user: true, mes: '我回复。<!-- 玩家未进入战斗，尝试脱离：逃跑检定：敏捷 1 + d20 2 = 3 ／ DC 9 → 成功 -->' },
    { is_user: false, mes: 'AI 接写' },
    { is_user: false, mes: '更晚的楼<!-- BATTLE_SIGNAL: {"foes":[{"name":"别的","level":1}]} -->' },
];
const legacyHit = findLegacyFleeTriggerInChat(legacyChat, null);
ok(legacyHit && legacyHit.index === 1, '旧自动逃跑牌按玩家回复里的检定行找触发楼层', legacyHit && legacyHit.index);

/* ---------- 6. 挂载目标：不误挂用户/系统消息 ---------- */
const mkEl = (cls = [], attrs = {}) => ({
    classList: { contains: (c) => cls.includes(c) },
    getAttribute: (n) => attrs[n] ?? null,
});
const oldDocument = globalThis.document;
globalThis.document = {
    querySelectorAll: () => [
        mkEl([], { is_user: 'false' }),
        mkEl(['mesSystem'], { is_user: 'false', is_system: 'true' }),
        mkEl(['mesUser'], { is_user: 'true' }),
    ],
};
ok(getLastCharacterMessageElement()?.getAttribute('is_user') === 'false', '能找到最后一条 AI 消息');
globalThis.document = {
    querySelectorAll: () => [
        mkEl(['mesSystem'], { is_user: 'false', is_system: 'true' }),
        mkEl(['mesUser'], { is_user: 'true' }),
    ],
};
ok(getLastCharacterMessageElement() === null, '没有 AI 消息时返回 null（不再退回到最后一个元素）');
globalThis.document = {
    querySelectorAll: () => [mkEl([], { mesid: '2' }), mkEl([], { mesid: '5' })],
};
ok(getMessageElementById(5)?.getAttribute('mesid') === '5', '按楼层下标能找到对应 DOM');
ok(getMessageElementById(9) === null, '不存在的楼层返回 null');
globalThis.document = oldDocument;

console.log(`交战牌：${pass} 通过 / ${fail} 失败`);
if (fail) { bad.forEach(b => console.log('  ✗', b)); process.exit(1); }
console.log('✅ 交战牌状态、触发楼层、转义与挂载目标均正常');
