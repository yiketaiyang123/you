/**
 * test_battle_card.mjs — 正文交战入口（交战牌）纯逻辑测试
 *
 * 覆盖：
 *   - 待战 / 战斗中 / 待结算 / 胜利 / 失败 / 撤离 六种牌面
 *   - 原生 button、场景层、SVG 战徽、动作与文案
 *   - 敌名/等级/结果文本全部转义（AI 输出是不可信内容）
 *   - 没有角色消息时不误挂到用户/系统消息上
 */
import { buildBattleCardHtml } from '../ui/tail_and_minimap.js';
import { getLastCharacterMessageElement } from '../core/st_adapter.js';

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

/* ---------- 4. 空态与转义 ---------- */
ok(buildBattleCardHtml(null, null) === '', '没有信号也没有战果时不渲染');
const evil = buildBattleCardHtml({ enemies: [{ name: '<img src=x onerror=alert(1)>', level: '<b>9</b>' }] }, null);
ok(!evil.includes('<img') && evil.includes('&lt;img'), '敌名按不可信文本转义');
ok(!evil.includes('<b>9</b>') && evil.includes('&lt;b&gt;9&lt;/b&gt;'), '等级按不可信文本转义');
const evilTitle = buildBattleCardHtml(null, { kind: 'result', win: true, outcome: '<script>x</script>', enemies: [] });
ok(!evilTitle.includes('<script>') && evilTitle.includes('&lt;script&gt;'), '战果标题按不可信文本转义');

/* ---------- 5. 挂载目标：不误挂用户/系统消息 ---------- */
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
globalThis.document = oldDocument;

console.log(`交战牌：${pass} 通过 / ${fail} 失败`);
if (fail) { bad.forEach(b => console.log('  ✗', b)); process.exit(1); }
console.log('✅ 交战牌六种状态、转义与挂载目标均正常');
