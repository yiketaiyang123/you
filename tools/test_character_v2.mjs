/**
 * 角色页 v2 的字段抓取回归：
 *   - 装备栏用当前快照，而不是旧的影子空壳
 *   - 药品误进「装备」时不能被标成已装备/不能给装备按钮
 *   - 戒指的 position 必须进戒指槽
 *   - 头部显示玩家 name1，而不是卡里的角色键「主角」
 *   - 列表行对消耗品显示描述
 */
import { renderToHTML, sheetHTML } from '../ui/character_v2.js';
import ItemKeeper from '../src/item-keeper.js';
import { buildArchiveSkillView, archiveOwnerId } from '../ui/character_star_archive.js';

let pass = 0, fail = 0;
const ok = (c, m, x) => {
    if (c) { pass++; console.log('  ✓ ' + m); }
    else { fail++; console.log('  ✗ ' + m + (x === undefined ? '' : ' → ' + JSON.stringify(x))); }
};

const item = (name, slot, extra = {}) => Object.assign({
    name, slot, quality: '普通', type: slot === 'consumable' ? '消耗品' : slot === 'weapon' ? '武器' : slot === 'trinket' ? '饰品' : '物品',
    tags: [], mods: [], effects: [], lex: [], base: null, bonus: null, count: 1, desc: '', effectText: '', proto: { core: [], lines: [] },
}, extra);

const snap = {
    hero: {
        name: '',
        level: 1, tier: '第一层级/普通', attrPoints: 0,
        attrs: { 力量: 5, 敏捷: 6, 体质: 6, 智力: 6, 精神: 5 },
        attrSlots: { str: 5, agi: 6, con: 6, int: 6, spi: 5 },
        checks: { 力量: 0, 敏捷: 1, 体质: 0, 智力: 0, 精神: 0 },
        combat: { hit: 0, eva: 0, init: 0, resist: 0 },
        equipAtk: 12, equipDef: 0, equipCheck: 1, craftChecks: 0,
    },
    pools: {
        hp: { cur: 628, max: 628, extra: 0 },
        mp: { cur: 500, max: 500, extra: 0 },
        sp: { cur: 600, max: 600, extra: 0 },
    },
    equip: [
        item('灰铁短剑', 'weapon', { position: '左腰系挂', base: { atk: 12 }, tags: ['短剑', '攻击: 12'] }),
        item('粗铜素环', 'trinket', { position: '戒指', base: { check: 1 }, tags: ['戒指', '敏捷检定: +1'] }),
        item('粗制止血膏', 'consumable', { type: '消耗品', desc: '装在厚壁灰陶罐里的暗绿色草药膏体，气味苦涩刺鼻。', effectText: '[自身][使用后][获得1级回复][持续2回合]' }),
    ],
    bag: [],
    skills: [],
    effects: [],
    temporary: [],
};

const staleSheet = {
    identity: { name: '主角' }, attrs: {}, pools: {}, equipment: { list: [], slots: {}, loose: [] },
    bag: [], skills: [], effects: [], temporary: [], craft: {},
};

const ctx = {
    scope: 'chat-test',
    esc: (x) => String(x ?? ''),
    items: { snapshot: () => snap },
    characterSheet: { get: () => staleSheet },
    getCtx: () => ({ name1: '林言' }),
};

const html = renderToHTML(ctx, 'item');
ok(html.includes('林言'), '头部显示玩家名字');
ok(html.includes('2 件'), '装备栏只计可穿戴物，不含药品');
ok(html.includes('粗铜素环'), '饰品出现在物品栏');
ok(html.includes('灰铁短剑'), '武器出现在物品栏');
ok(!/粗制止血膏[\s\S]{0,120}已装备/.test(html), '药品不标已装备');
ok(!html.includes('粗制止血膏') || !/data-wv-act="equip" data-name="粗制止血膏"/.test(html), '药品不给装备按钮');
ok(html.includes('敏捷检定 1'), '五维检定从标签识别');
ok(html.includes('草药膏体') || html.includes('暗绿色'), '消耗品行内显示描述');

const medicineSheet = sheetHTML(snap.equip[2], 'bag');
ok(!medicineSheet.includes('data-wv-act="equip"'), '详情不给药品装备按钮');
ok(medicineSheet.includes('data-wv-act="use"'), '详情保留药品使用按钮');

const statData = {
    主角: {
        属性: { 力量: 5, 敏捷: 6, 体质: 6, 智力: 6, 精神: 5 },
        装备: {
            粗铜素环: { 品质: '普通', 类型: '饰品', 位置: '戒指', 标签: ['敏捷检定: +1'] },
        },
    },
};
const derived = ItemKeeper.derive(statData, {
    'equip:粗铜素环': { slot: 'trinket', quality: '普通', tags: ['敏捷检定: +1'], mods: [], effects: [], lex: [] },
}, { attrs: ['力量', '敏捷', '体质', '智力', '精神'], attrRoles: { str: '力量', agi: '敏捷', con: '体质', int: '智力', spi: '精神' } });
ok(derived.attrs['敏捷'] === 6, '五维从卡内属性读取');
ok(derived.checks['敏捷'] === 1, '五维检定从装备标签读取');

const medicineInEquip = {
    主角: { 装备: { 粗制止血膏: { 类型: '消耗品', 数量: 2, 描述: '止血。' } } },
};
const used = ItemKeeper.useItem(medicineInEquip, {
    'equip:粗制止血膏': { slot: 'consumable', quality: '普通', count: 2 },
}, '粗制止血膏', 1);
ok(used.ok === true && used.left === 1, '药品误进装备栏也能正常使用/扣数量');

/* ---------------- 角色档案技能区：真实星纹牌 + 旧技能牌混合、动态计数 ---------------- */

function snapshotSkill(spec = {}) {
    const {
        name, quality = '稀有', type = '主动', kind, power, cost, target,
        tags = [], desc = '', effect = '', elements, craftOnly = false, passive = false,
    } = spec;
    const raw = {
        品质: quality,
        类型: type,
        标签: tags,
        效果: effect,
        描述: desc,
        ...(elements !== undefined ? { 元素: elements } : {}),
    };
    return {
        name, slot: 'skill', quality, type, tags, desc, effectText: effect,
        ...(kind !== undefined ? { kind } : {}),
        ...(power !== undefined ? { power } : {}),
        ...(cost !== undefined ? { cost } : {}),
        ...(target !== undefined ? { target } : {}),
        ...(craftOnly ? { craftOnly: true } : {}),
        ...(passive ? { passive: true } : {}),
        base: power != null ? { power, ...(cost ? { cost } : {}) } : null,
        bonus: null, mods: [], effects: [], lex: [],
        proto: { core: [], lines: [] }, parsed: true, raw: '',
        fields: raw,
    };
}

const starSkills = [
    snapshotSkill({
        name: '霜刃回旋', quality: '稀有', type: '主动', kind: 'atk',
        power: 140, cost: { mp: 0, sp: 22 }, target: '3名敌方',
        tags: ['敏捷', '3名敌方', '核心功能：伤害', '威力：140'],
        desc: '借霜风回旋斩向三名敌人。',
        effect: '对［3名敌方］造成［100%冰冷伤害］', elements: 'Ⅲ风 Ⅲ水 Ⅲ水',
    }),
    snapshotSkill({
        name: '回风护幕', quality: '稀有', type: '主动', kind: 'act',
        cost: { mp: 16, sp: 0 }, target: '全体友方',
        tags: ['敏捷', '全体友方', '核心功能：增益'],
        desc: '扬起回风护住队友。',
        effect: '基础词条：［Ⅱ招架］\n元素：Ⅲ风 Ⅲ风 Ⅱ水', elements: 'Ⅲ风 Ⅲ风 Ⅱ水',
    }),
    snapshotSkill({
        name: '旧式直刺', quality: '普通', type: '主动', kind: 'atk',
        power: 55, cost: { mp: 8, sp: 0 }, target: '单体敌方',
        tags: ['力量', '单体敌方', '攻击'], desc: '旧卡的直刺。', effect: '对单体敌方造成伤害。',
    }),
    snapshotSkill({
        name: '霜息', quality: '稀有', type: '被动', passive: true,
        tags: ['被动', '智力'], desc: '呼吸间凝霜。', effect: '［常驻］受到攻击时获得护盾。',
        elements: 'Ⅲ水 Ⅲ水 Ⅲ水',
    }),
    snapshotSkill({
        name: '炼金术', quality: '普通', type: '生产', craftOnly: true,
        tags: ['生产', '炼金', '部位：消耗品'], desc: '把材料炼成药膏。', effect: '',
    }),
    snapshotSkill({
        name: '残缺技能', quality: '稀有', type: '主动',
        tags: [], desc: '字段残缺的旧技能。', effect: '',
    }),
];
const starSnap = { heroName: '主角', hero: { name: '林言' }, skills: starSkills };
const starCtx = { ...ctx, items: { snapshot: () => starSnap } };
const starView = buildArchiveSkillView(starSkills, { id: archiveOwnerId(starSnap, '') });
const starAttack = starView.items.find((x) => x.kind === 'star' && x.card.slot === 'attack').card;
const starAction = starView.items.find((x) => x.kind === 'star' && x.card.slot === 'action').card;

const starHtml = renderToHTML(starCtx, 'character', { tab: 'skill' });
ok(starHtml.includes('star-archive-grid') && starHtml.includes('wv-skillgrid'), '技能区保留原网格并标记三列星纹网格');
ok((starHtml.match(/class="star-card-btn/g) || []).length === 2, '真实主动攻击/动作技能渲染为星纹牌按钮',
    (starHtml.match(/class="star-card-btn/g) || []).length);
ok((starHtml.match(/class="wv-skcard"/g) || []).length === 4, '旧技能/被动/生产保留原技能牌且不丢技能',
    (starHtml.match(/class="wv-skcard"/g) || []).length);
for (const name of ['霜刃回旋', '回风护幕', '旧式直刺', '霜息', '炼金术', '残缺技能']) {
    ok(starHtml.includes(name), '技能列表包含 ' + name);
}
ok(starHtml.includes('data-star-id="' + starAttack.id + '"') && starAttack.id.startsWith('hero:主角:'),
    '星纹按钮以稳定角色 ID + 技能键标记', starAttack.id);
ok(starHtml.includes('data-wv-open="旧式直刺" data-wv-src="skill"'), '旧技能仍可打开原来的旧详情');
ok(starHtml.includes('全部 6') && starHtml.includes('攻击 2') && starHtml.includes('动作 2')
    && starHtml.includes('被动 1') && starHtml.includes('生产 1'), '筛选计数从真实技能数组动态统计');
ok(!starHtml.includes('STARCARDS') && !starHtml.includes('data-star-role-card'), '技能页不含演示 STARCARDS/下标身份');
ok(!/全部 6[\s\S]{0,400}攻击 2[\s\S]{0,80}动作 4/.test(starHtml), '不使用写死的 6/2/4/0/0 演示计数');

const actionFilterHtml = renderToHTML(starCtx, 'character', { tab: 'skill', skillFilter: '动作' });
ok((actionFilterHtml.match(/class="star-card-btn/g) || []).length === 1
    && (actionFilterHtml.match(/class="wv-skcard"/g) || []).length === 1,
    '筛选动作显示动作星纹牌与同属动作的旧技能牌，数量与计数一致',
    { star: (actionFilterHtml.match(/class="star-card-btn/g) || []).length, legacy: (actionFilterHtml.match(/class="wv-skcard"/g) || []).length });
ok(actionFilterHtml.includes('data-star-id="' + starAction.id + '"') && actionFilterHtml.includes('残缺技能'), '筛选后显示正确动作技能与旧技能');
ok(actionFilterHtml.includes('data-wv-skillfilter="动作" aria-pressed="true"'), '筛选 chips 标记当前项');

const selectedHtml = renderToHTML(starCtx, 'character', { tab: 'skill', selectedId: starAttack.id });
const selectedTag = (selectedHtml.match(new RegExp('<button[^>]*data-star-id="' + starAttack.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"[^>]*>')) || [''])[0];
ok(selectedTag.includes('aria-pressed="true"'), '已选星纹牌输出 aria-pressed=true', selectedTag.slice(0, 120));

const renamedCtx = { ...starCtx, getCtx: () => ({ name1: '换了个玩家名' }) };
const renamedHtml = renderToHTML(renamedCtx, 'character', { tab: 'skill' });
ok(renamedHtml.includes('data-star-id="' + starAttack.id + '"'), '玩家显示名变化不改变星纹稳定 id');
const otherHeroSnap = { ...starSnap, heroName: '另一角色' };
const otherHeroHtml = renderToHTML({ ...starCtx, items: { snapshot: () => otherHeroSnap } }, 'character', { tab: 'skill' });
ok(!otherHeroHtml.includes('data-star-id="' + starAttack.id + '"') && otherHeroHtml.includes('data-star-id="hero:另一角色:'),
    '不同角色层键生成不同稳定 id');

const emptySkillsHtml = renderToHTML({ ...starCtx, items: { snapshot: () => ({ ...starSnap, skills: [] }) } }, 'character', { tab: 'skill' });
ok(emptySkillsHtml.includes('全部 0') && emptySkillsHtml.includes('没有符合条件的技能'), '无技能时空状态与计数正确');

console.log(`\n角色页字段抓取：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
