/**
 * test_combat_lab.mjs — 设置页「战斗测试」的接线与规则检查
 *
 * 不依赖浏览器：用假弹窗根节点 + 假事件驱动真实的 openCombatLab()，
 * 验证 ① 界面摆得出来 ② 技能按协议用词条拼（不合规就存不下/开不了战）
 * ③ 「进入对战界面」把测试页的数据原样交给开战接口 ④ 引擎能直接吃这批数据。
 */
import { openCombatLab } from '../ui/combat_lab.js';
import { optionsFor } from '../src/lexicon_build.js';
import { createFighter, cardsOf } from '../src/combat-v7.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

let pass = 0, fail = 0;
const bad = [];
function ok(c, m, x) { if (c) pass++; else { fail++; bad.push(m + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); } }

/* ---------- 假 DOM ---------- */
const handlers = {};
const mount = {
    innerHTML: '',
    addEventListener(type, fn) { handlers[type] = fn; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
};
function click(attrs) {
    const el = { getAttribute: (k) => (k in attrs ? attrs[k] : null) };
    handlers.click({ target: { closest: () => el } });
}
function change(attrs, value) {
    const el = { getAttribute: (k) => (k in attrs ? attrs[k] : null), value };
    handlers.change({ target: el });
}

/* ---------- 假 ctx ---------- */
let started = null;
let stageOpened = null;
const ctx = {
    esc: (x) => String(x == null ? '' : x),
    openModal(o) {
        ok(typeof o.bodyHtml === 'string' && o.bodyHtml.indexOf('cl-mount') >= 0, '弹窗挂载点存在');
        o.onOpen({ querySelector: () => mount }, () => {});
        return { close() {} };
    },
    combatV7: {
        startTest(o) { started = o; return { ok: true, state: {}, test: true }; },
    },
    openBattleStage(o) { stageOpened = o || {}; },
};

openCombatLab(ctx);

/* ---------- 1. 初始界面 ---------- */
let html = mount.innerHTML;
ok(html.includes('我方') && html.includes('敌方'), '渲染我方 / 敌方两栏');
ok(html.includes('进入对战界面'), '底部有「进入对战界面」');
ok(html.includes('＋ 加队友') && html.includes('＋ 加敌人'), '能加队友 / 加敌人');
ok(html.includes('＋ 加技能'), '能给单位加技能');
ok(html.includes('不读角色面板'), '写明不读角色面板');
ok(html.includes('测试者') && html.includes('敌人 1'), '默认给一个主角和一个敌人');

/* ---------- 2. 加人 ---------- */
click({ 'data-cl': 'unit-add', 'data-side': 'ally' });
ok(mount.innerHTML.includes('队友 2'), '加队友后出现队友 2');
click({ 'data-cl': 'unit-add', 'data-side': 'enemy' });
click({ 'data-cl': 'unit-add', 'data-side': 'enemy' });
ok(mount.innerHTML.includes('敌方（3 / 8）'), '敌方数量能加到 3', mount.innerHTML.match(/敌方（[^）]*）/)?.[0]);

/* ---------- 3. 技能组装：不合规存不下 ---------- */
const HERO = 'ally-1';
click({ 'data-cl': 'skill-open', 'data-key': HERO, 'data-i': '-1' });
ok(mount.innerHTML.includes('组装技能'), '打开技能组装器');
change({ 'data-cl': 'skill-field', 'data-f': 'quality' }, '神话');
ok(mount.innerHTML.includes('正好 <b>6</b> 条词条'), '神话要求 6 条词条');
ok(mount.innerHTML.includes('最多 <b>3</b> 句效果'), '神话最多 3 句效果');
click({ 'data-cl': 'line-add' });
click({ 'data-cl': 'skill-save' });
ok(mount.innerHTML.includes('这个技能还不合规'), '只挂 1 条词条时神话技能存不下');
ok(!mount.innerHTML.includes('神话试招'), '不合规的技能不会进列表');

/* ---------- 4. 随机组装 → 合规 ---------- */
click({ 'data-cl': 'skill-random' });
ok(!mount.innerHTML.includes('这个技能还不合规'), '随机组装后合规');
click({ 'data-cl': 'skill-save' });
ok(mount.innerHTML.includes('已保存'), '合规技能保存成功');
ok(mount.innerHTML.includes('6 条词条 / 3 句效果'), '列表显示 6 条词条 / 3 句效果',
    mount.innerHTML.match(/\d+ 条词条 \/ \d+ 句效果/)?.[0]);

/* ---------- 5. 手动拼一条两词条的效果句 ---------- */
click({ 'data-cl': 'skill-open', 'data-key': 'enemy-2', 'data-i': '-1' });
change({ 'data-cl': 'skill-field', 'data-f': 'name' }, '木桩重击');
change({ 'data-cl': 'skill-field', 'data-f': 'quality' }, '优良');
click({ 'data-cl': 'line-add' });
click({ 'data-cl': 'lex-add', 'data-li': '0' });
ok(mount.innerHTML.includes('这一句已满 2 条'), '一条效果行最多 2 条词条');
ok(/同名/.test(mount.innerHTML), '同名词条被拒（协议：同件技能内不得重名）');
// 换掉第二条的词条，直到这一句合规（两条必须同侧、不冲突）
const ids = optionsFor('优良', 'skill').filter(o => o.range).map(o => o.id);
let fixed = false;
for (const id of ids) {
    change({ 'data-cl': 'lex-id', 'data-li': '0', 'data-xi': '1' }, id);
    if (!mount.innerHTML.includes('cl-err')) { fixed = true; break; }
}
ok(fixed, '换一条不冲突的词条后这一句合规');
click({ 'data-cl': 'skill-save' });
ok(mount.innerHTML.includes('已保存'), '优良（2 条词条 / 1 句）手动拼装成功');

/* ---------- 6. 进入对战界面 ---------- */
started = null; stageOpened = null;
click({ 'data-cl': 'start' });
ok(started && started.units, '点「进入对战界面」调用了测试开战接口', started);
ok(stageOpened && /测试战斗/.test(stageOpened.note || ''), '随后打开对战全屏层', stageOpened);
const units = (started && started.units) || {};
ok(units.hero && units.hero.id === 'hero', '主角在第 0 位且 id=hero');
ok(Array.isArray(units.allies) && units.allies.length === 2, '我方 2 人（主角 + 队友）', units.allies && units.allies.length);
ok(Array.isArray(units.enemies) && units.enemies.length === 3, '敌方 3 人', units.enemies && units.enemies.length);
ok(units.hero.skills.length === 1, '主角带 1 个主动技能');
ok(units.hero.skills[0].lex.length === 6, '神话技能带 6 条词条', units.hero.skills[0].lex.length);
ok(units.enemies[0].skills.length === 1 && units.enemies[0].skills[0].lex.length === 2,
    '敌人的优良技能带 2 条词条', units.enemies[0].skills.map(s => s.lex.length));

// 默认角色必须按卡内角色生成 + 同品质中位武器/防具，不再手填超人属性。
ok(units.hero.attrs.str === 5 && units.hero.attrs.agi === 5 && units.hero.attrs.con === 5
    && units.hero.attrs.int === 4 && units.hero.attrs.spi === 4,
    '默认主角五维 = Lv6 正常天赋 5/5/5/4/4', units.hero.attrs);
ok(units.hero.hp.max === 1373 && units.hero.mp.max === 1000 && units.hero.sp.max === 1250,
    '默认主角 HP/MP/SP = 资源公式 + 中位防具 HP', units.hero);
ok(units.hero.atk === 65 && units.hero.def === 65 && units.hero.hit === 0 && units.hero.eva === 0,
    '默认主角攻击/防御 = 中位装备，命中/闪避按优良装备表为 0', units.hero);
ok(units.enemies[0].attrs.str === 5 && units.enemies[0].attrs.agi === 5 && units.enemies[0].attrs.con === 5
    && units.enemies[0].attrs.int === 4 && units.enemies[0].attrs.spi === 3,
    '默认敌人五维 = Lv5 正常天赋 5/5/5/4/3', units.enemies[0].attrs);
ok(units.enemies[0].hp.max === 1372 && units.enemies[0].mp.max === 875 && units.enemies[0].sp.max === 1250,
    '默认敌人资源按 Lv5 公式', units.enemies[0]);

/* ---------- 7. 引擎能直接吃这批测试数据 ---------- */
const f = createFighter({ ...units.hero, side: 'ally', pos: 1 });
const cards = cardsOf(f);
const mine = cards.find(c => c.name === units.hero.skills[0].name);
ok(!!mine, '技能进了卡池', cards.map(c => c.name));
ok(mine && mine.lex.length === 6, '引擎读到 6 条词条', mine && mine.lex.length);

/* ---------- 8. 设置页入口 ---------- */
const here = dirname(fileURLToPath(import.meta.url));
const settingsSource = readFileSync(join(here, '..', 'ui', 'settings_view.js'), 'utf8');
ok(settingsSource.includes('战斗测试'), '设置页有「战斗测试」入口文案');
ok(settingsSource.includes('openCombatLab'), '设置页按钮接到测试页');
ok(!settingsSource.includes('startTestBattle'), '设置页不再直接开测试战斗（改为测试页里点）');

console.log(`战斗测试页：${pass} 通过 / ${fail} 失败`);
if (fail) { bad.forEach(b => console.log('  ✗', b)); process.exit(1); }
console.log('✅ 设置页战斗测试：摆阵 → 按协议拼技能 → 进入对战界面，全链路可走');
