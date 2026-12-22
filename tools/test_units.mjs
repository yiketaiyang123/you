/**
 * 战斗单位来源（v2.17）单元测试
 *   node tools/test_units.mjs
 *
 * 用户 2026-12-11 定：
 *   玩家 / 卡内队友  → 数值来自插件角色页（MVU 派生），AI 不许给
 *   敌人 / 临时友方  → 正文 AI 现场生成，数值必须夹紧
 *
 * v2.1 通道已彻底清空（用户 2026-12-13 定），开战 / 收战 / 放弃全部走 v7。
 *
 * 验六件事：
 *   1. BATTLE_SIGNAL 的 friends 解析（含夹紧、上限、坏字段不拖垮敌人）
 *   2. 卡内队伍读取（map / 数组 / 英文键 / 排除主角 / 不误吃物品容器）
 *   3. 组队顺序：主角恒在第 0 位，同名去重（卡内优先于 AI）
 *   4. 收战只写主角一个人（队友/临时友方不落 MVU）
 *   5. 临时友方缺字段时补得合理（不是 0 攻 0 血的废人）
 *   6. 人数上限（我方常驻最多 6 人）
 */
import { parseSignalBody, parseBattleSignal, setPendingEncounter, getPendingEncounter, clearPendingEncounter, MAX_FRIENDS, bandOf } from '../core/battle_signal.js';
import {
    installCombatLink, resetCombatLink,
    startBattleV7, finishBattleV7, abortBattleV7, startTestBattleV7, cardsV7, playCardV7, skipV7,
    heroFighter, suggestAlly, partyFighters, heroV7,
} from '../core/combat_link.js';
import { readPartyUnits } from '../core/party.js';
import { takePending, clearPending } from '../core/injector.js';
import { appearanceOf } from '../src/appearance.js';

let pass = 0, fail = 0;
const ok = (c, m, x) => {
    if (c) { pass++; console.log('  ✓', m); }
    else { fail++; console.log('  ✗', m, x !== undefined ? '  → ' + JSON.stringify(x) : ''); }
};
const eq = (a, b, m) => ok(a === b, m, { got: a, want: b });
const group = (t) => console.log('\n' + t);

const sig = (obj) => '<!-- BATTLE_SIGNAL: ' + JSON.stringify(obj) + ' -->';

/* ---------------------------------------------------------------- 1 */
group('[1] BATTLE_SIGNAL.friends：AI 现场生成的临时友方');
{
    const r0 = parseSignalBody(JSON.stringify({ foes: [{ name: '霜狼', level: 3 }] }));
    ok(r0.ok, '只有敌人也能解析');
    eq(r0.allies.length, 0, '没写 friends → 友方为空');

    const r1 = parseSignalBody(JSON.stringify({
        friends: [{ name: '游侠 凯', level: 4, hp: 900, atk: 40 }],
        foes: [{ name: '灰骨守卫', level: 3 }],
    }));
    ok(r1.ok, '带 friends 的信号解析成功');
    eq(r1.allies.length, 1, '收到 1 个临时友方');
    eq(r1.allies[0].side, 'ally', '临时友方标成 ally（不是 enemy）');
    eq(r1.allies[0].name, '游侠 凯', '名字原样保留');
    eq(r1.enemies[0].side, 'enemy', '敌人仍是 enemy');

    // 夹紧：Lv3 的基准 hp 是 1400，允许上限 ×1.6
    const b3 = bandOf(3);
    const boom = parseSignalBody(JSON.stringify({
        friends: [{ name: '精灵女王', level: 3, hp: 999999, atk: 999999 }],
        foes: [{ name: '狼', level: 3 }],
    }));
    ok(boom.allies[0].hp.max <= Math.round(b3.hp * 1.6), '友方血量被夹进基准区间', boom.allies[0].hp.max);
    ok(boom.allies[0].atk <= Math.round(b3.atk * 1.6), '友方攻击被夹紧（不会再出现秒杀全场的队友）', boom.allies[0].atk);
    ok(boom.warnings.some(w => w.indexOf('精灵女王') >= 0), '夹紧有可读警告');

    // 上限：给 6 个只收 4 个
    const many = { friends: [], foes: [{ name: '狼', level: 3 }] };
    for (let i = 0; i < 6; i++) many.friends.push({ name: '佣兵' + i, level: 3 });
    const rm = parseSignalBody(JSON.stringify(many));
    eq(rm.allies.length, MAX_FRIENDS, '临时友方上限 ' + MAX_FRIENDS);
    ok(rm.warnings.some(w => w.indexOf('临时友方超过') >= 0), '超限有警告');

    // friends 写成非数组：只报错，不能连累敌人
    const bad = parseSignalBody(JSON.stringify({ friends: null, foes: [{ name: '狼', level: 3 }] }));
    ok(bad.ok, 'friends 为 null 时不拖垮整条信号');
    eq(bad.enemies.length, 1, '敌人照样解析出来');
    const bad2 = parseSignalBody(JSON.stringify({ friends: '凯', foes: [{ name: '狼', level: 3 }] }));
    ok(bad2.ok && bad2.errors.some(e => e.indexOf('friends') >= 0), 'friends 不是数组 → 有可读错误但敌人仍可用');

    // 跨整段正文解析
    const full = parseBattleSignal('雪落下来。\n' + sig({ friends: [{ name: '凯', level: 4 }], foes: [{ name: '狼', level: 2 }] }));
    ok(full.ok && full.allies.length === 1, '从整段正文里也能取到 friends');
}

/* ---------------------------------------------------------------- 2 */
group('[2] 卡内队伍：从 MVU 读，键名与形状都不预设');
{
    // 2.1 map 形状（最常见的 MVU 写法）
    const sd1 = {
        主角: {
            姓名: '林言',
            生命值: { 当前: 1200, 上限: { _基础: 1560, 额外: 0 } },
            队伍: {
                塞西: {
                    等级: 7,
                    生命值: { 当前: 700, 上限: { _基础: 980, 额外: 0 } },
                    法力值: { 当前: 810, 上限: { _基础: 900, 额外: 0 } },
                    力量: 8, 敏捷: 9, 体质: 9, 智力: 14, 精神: 12,
                    技能: { 圣光抚慰: { 威力: 120 } },
                },
            },
        },
    };
    const p1 = readPartyUnits(sd1, null, {});
    eq(p1.length, 1, 'map 形状：读到 1 名队友');
    eq(p1[0].name, '塞西', '队友名字取自 key');
    eq(p1[0].hp.max, 980, '队友血量上限原样（不是按等级重算）');
    eq(p1[0].hp.cur, 700, '队友当前血量原样');
    eq(p1[0].level, 7, '等级原样');
    eq(p1[0].side, 'ally', 'side = ally');
    eq(p1[0].fromCard, true, '标记 fromCard（收战不写 MVU）');
    eq(p1[0].attrs.str, 8, '属性按语义槽读到（力量 8）');
    eq(p1[0].skills[0].name, '圣光抚慰', '技能名读到');

    // 2.2 数组形状
    const sd2 = {
        主角: {
            姓名: '林言',
            生命值: { 当前: 100, 上限: 200 },
            同伴: [
                { 名字: '布兰', 等级: 6, 生命值: { 当前: 1800, 上限: 2100 }, 力量: 16, 敏捷: 10 },
                { 名字: '艾拉', 等级: 7, 生命值: { 当前: 1100, 上限: 1200 }, 力量: 10, 敏捷: 16 },
            ],
        },
    };
    const p2 = readPartyUnits(sd2, null, {});
    eq(p2.length, 2, '数组形状：读到 2 名队友');
    eq(p2[0].name, '布兰', '数组里的第一人');

    // 2.3 英文键
    const sd3 = {
        player: {
            name: 'Hero',
            hp: { cur: 100, max: 200 },
            party: {
                Kai: { level: 5, hp: { cur: 800, max: 900 }, str: 12, agi: 14 },
            },
        },
    };
    const p3 = readPartyUnits(sd3, null, {});
    ok(p3.length >= 1, '英文键：能认 player/party/hp', p3);

    // 2.4 主角自己也在队伍列表里 → 剔掉
    const sd4 = {
        主角: {
            姓名: '林言',
            生命值: { 当前: 100, 上限: 200 },
            队伍: {
                林言: { 等级: 7, 生命值: { 当前: 100, 上限: 200 } },
                塞西: { 等级: 7, 生命值: { 当前: 700, 上限: 980 } },
            },
        },
    };
    const p4 = readPartyUnits(sd4, null, {});
    eq(p4.length, 1, '队伍里混进主角 → 只留队友');
    eq(p4[0].name, '塞西', '留下的是塞西');

    // 2.5 没有队伍容器 / 空对象 → 空数组，不编造
    eq(readPartyUnits({ 主角: { 生命值: { 当前: 10, 上限: 20 } } }, null, {}).length, 0, '没有队伍字段 → 空');
    eq(readPartyUnits(null, null, {}).length, 0, '空数据 → 空');
    eq(readPartyUnits({ 主角: { 队伍: {} } }, null, {}).length, 0, '空队伍 → 空');

    // 2.6 队伍容器里混着物品 → 不能当成人
    const sd6 = {
        主角: {
            姓名: '林言',
            生命值: { 当前: 100, 上限: 200 },
            队伍: {
                霜铁锭: { 品质: '优秀', 类型: '材料', 数量: 3 },
                塞西: { 等级: 7, 生命值: { 当前: 700, 上限: 980 } },
            },
        },
    };
    const p6 = readPartyUnits(sd6, null, {});
    eq(p6.length, 1, '混在队伍里的材料不会被当成人');
    eq(p6[0].name, '塞西', '只收真正的人');

    // 2.7 世界规则包的 attrRoles：卡用「根骨/神识」也能映射
    const sd7 = {
        主角: { 姓名: '修士', 生命值: { 当前: 100, 上限: 200 }, 队伍: { 道侣: { 等级: 5, 生命值: { 当前: 500, 上限: 600 }, 根骨: 30, 神识: 20 } } },
    };
    const p7 = readPartyUnits(sd7, { attrRoles: { str: '根骨', spi: '神识' } }, {});
    eq(p7.length, 1, '修仙卡：读到道侣');
    eq(p7[0].attrs.str, 30, '根骨 → str 语义槽');
    eq(p7[0].attrs.spi, 20, '神识 → spi 语义槽');
}

/* ---------------------------------------------------------------- 3 */
group('[3] 组队：主角恒在第 0 位，同名以卡内为准');
let committed = null;
const snapWith = (party) => ({
    hero: {
        name: '林言', level: 7, tier: 2,
        attrs: { 力量: 12, 敏捷: 10, 体质: 10, 智力: 8, 精神: 8 },
        equipAtk: 176, equipDef: 60, equipCheck: 6,
    },
    pools: { hp: { cur: 1200, max: 1560 }, mp: { cur: 610, max: 700 }, sp: { cur: 390, max: 500 } },
    skills: [],
    items: [],
    party: party || [],
});
installCombatLink({
    loadV7: () => null, saveV7: () => {},
    snapshot: () => snapWith([{
        id: 'party:塞西', name: '塞西', side: 'ally', fromCard: true, level: 7,
        hp: { cur: 700, max: 980 }, attrs: { str: 8, agi: 9, con: 9, int: 14, spi: 12 },
        skills: [{ name: '圣光抚慰', heal: 120 }],
    }]),
    commit: (allies) => { committed = allies; },
    getPack: () => null,
});
{
    const hf = heroFighter();
    eq(hf.name, '林言', '主角来自快照');

    const r = startBattleV7({
        name: '试炼',
        seed: 'units#1',
        enemies: [{ name: '霜狼', level: 3 }],
        friends: [{ name: '游侠 凯', level: 4 }],
    });
    ok(r.ok, '开战成功', r);
    const st = r.state;
    eq(st.allies.length, 3, '主角 + 卡内队友 + 临时友方 = 3');
    eq(st.allies[0].id, 'hero', '第 0 位必须是主角');
    eq(st.allies[1].name, '塞西', '卡内队友排在主角之后');
    eq(st.allies[2].name, '游侠 凯', 'AI 临时友方排最后');
    eq(st.allies[1].fromCard, true, '卡内队友带 fromCard 标记');
    ok(st.allies[1].hp.max === 980, '卡内队友血量用卡里的 980', st.allies[1].hp);
    eq(heroV7().id, 'hero', 'heroV7 取到主角');
    abortBattleV7();

    // 同名：AI 也写了一个「塞西」→ 丢掉 AI 的，留卡内的
    const r2 = startBattleV7({
        seed: 'units#2',
        enemies: [{ name: '霜狼', level: 3 }],
        friends: [{ name: '塞西', level: 20 }, { name: '凯', level: 4 }],
    });
    ok(r2.ok, '同名场景开战成功', r2);
    const names = r2.state.allies.map(a => a.name);
    eq(names.filter(n => n === '塞西').length, 1, '同名只留一个塞西');
    ok(r2.state.allies.find(a => a.name === '塞西').fromCard === true, '留下的是卡内那个（不是 AI 编的）');
    eq(r2.state.allies.length, 3, '塞西(卡) + 凯(AI) + 主角');

    // 4. 收战只写主角
    committed = null;
    finishBattleV7({ silent: true });
    ok(Array.isArray(committed), '收战调用了写回');
    eq(committed.length, 1, '只写 1 个单位（队友不落 MVU）');
    eq(committed[0].id, 'hero', '写回的是主角');
}

/* ---------------------------------------------------------------- 5 */
group('[4] 临时友方缺字段时不至于变成废人');
{
    const a = suggestAlly({ name: '凯', level: 4 });
    ok(a.attrs && a.attrs.str > 0, '缺 attrs 时按层级补（不是全 0）', a.attrs);
    ok(a.hp.max > 0, '缺 hp 时按层级补', a.hp);
    ok(a.atk > 0, '缺 atk 时按层级补', a.atk);
    eq(a.side, 'ally', 'side 正确');

    const b = suggestAlly({ name: '凯', level: 4, hp: { cur: 300, max: 400 }, attrs: { str: 30 } });
    eq(b.hp.max, 400, '给了血就用给的');
    eq(b.attrs.str, 30, '给了属性就用给的');
}

/* ---------------------------------------------------------------- 6 */
group('[5] 人数上限：常驻六人，临时友方另计');
{
    const long = [];
    for (let i = 0; i < 9; i++) {
        long.push({ name: '随从' + i, level: 3, hp: { cur: 500, max: 500 } });
    }
    installCombatLink({
        loadV7: () => null, saveV7: () => {},
        snapshot: () => snapWith(long),
        commit: () => {}, getPack: () => null,
    });
    const r = startBattleV7({ seed: 'units#cap', enemies: [{ name: '狼', level: 3 }] });
    ok(r.ok, '九人队伍也能开战', r);
    eq(r.state.allies.length, 6, '我方截断到 6 人（含主角）');
    eq(r.state.allies[0].id, 'hero', '截断后主角仍在第 0 位');
    abortBattleV7();
}

group('天穹测试台 · 真实接线、外观与权限');
{
    let writes=0;
    const names=(n,p)=>Array.from({length:n},(_,i)=>({name:p+i,level:4}));
    const roster=names(8,'常驻');
    installCombatLink({loadV7:()=>null,saveV7:()=>writes++,snapshot:()=>snapWith(roster),getPack:()=>null,commit:()=>writes++});
    const signal=parseSignalBody(JSON.stringify({friends:[{name:'临时',外貌:'银色长发，蓝袍'}].concat(names(5,'临时')),foes:[{name:'守卫',count:9,appearance:{type:'skeleton',hair:'#aabbcc'}}]}));
    const {state:real}=startBattleV7({manual:true,enemies:signal.enemies,friends:signal.allies,seed:'full'});
    eq(real.allies.length,10,'满员额外 4 名临时友方');
    eq(real.allies.filter(x=>x.fromAI).length,4,'临时来源保留');
    eq(real.enemies.length,9,'九名敌人');
    eq(real.enemies[0].appearance.type,'skeleton','读取结构化类型');
    eq(real.allies[6].appearance.hair,'c0d2eb','从外貌描述提取发色');
    eq(real.allies[6].appearance.style,'long','从外貌描述提取发型');
    for(const u of [real.allies[1],real.enemies[0]]){
        real.activeId=u.id;
        eq(playCardV7(cardsV7()[0],[]).reason,'not-player-turn','正式战不能代替 '+u.name+' 打牌');
        eq(skipV7().reason,'not-player-turn','正式战不能跳过 '+u.name+' 的回合');
    }
    abortBattleV7();
    writes=0;
    const enemy={name:'剑客',attrs:{agi:999},level:8,hp:{max:1600,cur:1600},skills:[{name:'独有攻击',kind:'atk',power:45}]};
    const {state:lab}=startTestBattleV7({manual:true,enemies:[enemy],seed:'lab'});
    eq(lab.activeId,lab.enemies[0].id,'敌方先手');
    ok(cardsV7().some(c=>c.name==='独有攻击'),'敌方独立手牌');
    ok(playCardV7(cardsV7().find(c=>c.basic),[lab.allies[0].id]).ok,'可手动控制敌方攻击');
    abortBattleV7();
    eq(writes,0,'测试局未提交或存档');
}

/* ---------------------------------------------------------------- 7 */
group('[6] 待战遭遇把临时友方一起带过去');
{
    clearPendingEncounter();
    const r = parseBattleSignal(sig({ friends: [{ name: '凯', level: 4 }], foes: [{ name: '狼', level: 2 }] }));
    setPendingEncounter(r, '正文');
    const p = getPendingEncounter();
    eq(p.allies.length, 1, '待战里存下了临时友方');
    eq(p.allies[0].name, '凯', '名字对');
    clearPendingEncounter();
    clearPending(); try { takePending(); } catch (_) { /* noop */ }
}

/* ---------------------------------------------------------------- 8 */
group('[7] 角色模型接口：appearanceOf 读取 种族/性别/职业/特征（桥接 v1.4）');
{
    // 顶层中文字段（v1.4 信号形状）
    const human = appearanceOf({ 种族: '人类', 性别: '女', 职业: '剑士', 特征: ['银发', '重甲'] });
    eq(human.type, 'human', '种族 人类 → human');
    eq(human.race, '人类', 'race 保留原词');
    eq(human.gender, '女', 'gender 读入');
    eq(human.job, '剑士', 'job 读入');
    eq(human.traits.join('|'), '银发|重甲', 'traits 数组读入');
    eq(human.hair, 'c0d2eb', '特征数组参与发色启发式');

    // 种族 → type 分类：人类/精灵/矮人/兽人 → human；魔兽/野兽 → wolf；亡灵/骷髅 → skeleton
    eq(appearanceOf({ 种族: '人族' }).type, 'human', '人族 → human');
    eq(appearanceOf({ 种族: '精灵' }).type, 'human', '精灵 → human');
    eq(appearanceOf({ 种族: '矮人' }).type, 'human', '矮人 → human');
    eq(appearanceOf({ 种族: '半精灵' }).type, 'human', '半精灵 → human');
    eq(appearanceOf({ 种族: '人形' }).type, 'human', '人形 → human');
    eq(appearanceOf({ race: 'human' }).type, 'human', '英文 race=human → human');
    eq(appearanceOf({ species: 'human' }).type, 'human', '英文 species=human → human');
    eq(appearanceOf({ 种族: '兽人' }).type, 'human', '兽人 → human（不被「兽」吞成 wolf）');
    eq(appearanceOf({ 种族: '半兽人' }).type, 'human', '半兽人 → human');
    eq(appearanceOf({ 外貌: '披着兽皮甲的兽人战士' }).type, 'human', '外貌文本里的兽人 → human');
    eq(appearanceOf({ 种族: '魔兽' }).type, 'wolf', '魔兽 → wolf');
    eq(appearanceOf({ 种族: '野兽' }).type, 'wolf', '野兽 → wolf');
    eq(appearanceOf({ 种族: '狼' }).type, 'wolf', '狼 → wolf');
    eq(appearanceOf({ 种族: '亡灵' }).type, 'skeleton', '亡灵 → skeleton');
    eq(appearanceOf({ 种族: '骷髅' }).type, 'skeleton', '骷髅 → skeleton');
    eq(appearanceOf({ species: 'skeleton' }).type, 'skeleton', '英文 species=skeleton → skeleton');

    // 特征字符串拆分，且仍参与发色/服色/武器启发式
    const split = appearanceOf({ 特征: '银发、重甲', 职业: '守卫' });
    eq(split.traits.join('|'), '银发|重甲', '特征字符串按顿号拆成数组');
    eq(split.hair, 'c0d2eb', '特征字符串仍参与发色启发式');
    eq(split.job, '守卫', '职业与特征互不干扰');
    const split2 = appearanceOf({ traits: '狼牙, 重甲/持盾 铁拳' });
    eq(split2.traits.join('|'), '狼牙|重甲|持盾|铁拳', '特征字符串按逗号、斜杠、空白拆');
    eq(appearanceOf({ 特征: '甲、乙、丙、丁、戊' }).traits.length, 4, '特征最多保留 4 个短词');
    eq(appearanceOf({ 特征: ['银发', '', '  ', '银发', '重甲'] }).traits.join('|'), '银发|重甲', '特征去空去重');
    const gear = appearanceOf({ 特征: ['银发', '红袍', '骨刀'] });
    eq(gear.hair, 'c0d2eb', '特征数组 → 发色');
    eq(gear.coat, 'd64545', '特征数组 → 服色');
    eq(gear.weapon, 'sword', '特征数组 → 武器');

    // appearance 对象里的同名字段
    const nested = appearanceOf({ appearance: { race: '精灵', gender: '男', occupation: '游侠', traits: ['尖耳', '长弓'], type: 'wolf' } });
    eq(nested.type, 'wolf', '旧 appearance.type 仍优先');
    eq(nested.race, '精灵', 'appearance.race 可读');
    eq(nested.gender, '男', 'appearance.gender 可读');
    eq(nested.job, '游侠', 'appearance.occupation 可读');
    eq(nested.traits.join('|'), '尖耳|长弓', 'appearance.traits 可读');
    const nestedCn = appearanceOf({ appearance: { 种族: '人类', 性别: '女', 职业: '法师', 特征: '银发、蓝袍' } });
    eq(nestedCn.type, 'human', 'appearance.种族 驱动 type');
    eq(nestedCn.race, '人类', 'appearance.种族 可读');
    eq(nestedCn.gender, '女', 'appearance.性别 可读');
    eq(nestedCn.job, '法师', 'appearance.职业 可读');
    eq(nestedCn.traits.join('|'), '银发|蓝袍', 'appearance.特征 可读');
    eq(nestedCn.hair, 'c0d2eb', 'appearance.特征 参与发色启发式');
    eq(nestedCn.coat, '5073bf', 'appearance.特征 参与服色启发式');

    // 缺省空值
    const none = appearanceOf({ name: '无名' });
    eq(none.type, '', '无类型线索 → type 空');
    eq(none.race, '', '缺 种族 → race 空');
    eq(none.gender, '', '缺 性别 → gender 空');
    eq(none.job, '', '缺 职业 → job 空');
    eq(none.traits.length, 0, '缺 特征 → traits 空数组');
    const blank = appearanceOf();
    eq(blank.race, '', '无参 → race 空');
    eq(blank.gender, '', '无参 → gender 空');
    eq(blank.job, '', '无参 → job 空');
    eq(blank.traits.length, 0, '无参 → traits 空数组');

    // 旧结构化 appearance 行为不变（只多出空的新字段）
    const oldStructured = appearanceOf({ appearance: { type: 'skeleton', hair: '#aabbcc', coat: '蓝', style: 'long', weapon: 'sword' } });
    eq(JSON.stringify(oldStructured),
        JSON.stringify({ type: 'skeleton', hair: 'aabbcc', coat: '5073bf', style: 'long', weapon: 'sword', race: '', gender: '', job: '', traits: [] }),
        '旧结构化 appearance 输出不变');
    const oldText = appearanceOf({ 外貌: '红色短发，蓝袍，手持长剑' });
    eq(oldText.type, '', '旧外貌描述类型启发式不变');
    eq(oldText.hair, 'd64545', '旧外貌描述 → 发色');
    eq(oldText.coat, '5073bf', '旧外貌描述 → 服色');
    eq(oldText.style, 'short', '旧外貌描述 → 发型');
    eq(oldText.weapon, 'sword', '旧外貌描述 → 武器');
    eq(oldText.race, '', '旧外貌描述不会捏造 race');
    eq(oldText.traits.length, 0, '旧外貌描述不会捏造 traits');

    // 描述性输入边界：URL / HTML 不进新字段，也不参与启发式
    const dirty = appearanceOf({
        种族: '<img src=x onerror=1>人类', 性别: '女<script>', 职业: 'https://evil.test/job.png',
        特征: ['<b>银发</b>', 'https://evil.test/a.png', '重甲'],
    });
    eq(dirty.race, '人类', '种族剥掉 HTML 标签');
    eq(dirty.gender, '女', '性别剥掉 script 标签');
    eq(dirty.job, '', '职业里的 URL 不保留');
    eq(dirty.traits.join('|'), '银发|重甲', '特征里的 HTML/URL 不保留');
    ok(!/https?:|<|>/i.test(JSON.stringify([dirty.race, dirty.gender, dirty.job, dirty.traits])), '新字段不带 URL 或 HTML');
    eq(appearanceOf({ 外貌: 'https://evil.test/skeleton.png <img src=x>' }).type, '', '外貌里的 URL/HTML 不参与类型启发式');
}

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
if (fail) process.exit(1);
