/**
 * test_ui_render.mjs — 插件真实 UI 读协议字段（不是原型）
 * 用 renderToHTML 渲染装备页，断言物品卡里出现「基础条目 / 效果行」与协议文本。
 */
import { renderToHTML, sheetHTML } from '../ui/character_v2.js';
import { formatItem } from '../src/protocol_format.js';

let pass = 0, fail = 0;
const bad = [];
function ok(c, m, x) { if (c) pass++; else { fail++; bad.push(m + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); } }

const esc = (x) => String(x == null ? '' : x).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const weapon = {
    name: '霜铁长剑', slot: 'weapon', quality: '传说', type: '单手剑', count: 1,
    base: { atk: 850 }, bonus: {},
    lex: [{ id: 'FLAT_DMG', lv: 5 }, { id: 'ARMOR_PEN', lv: 4 }, { id: 'IGNORE_SHIELD', lv: 4 }, { id: 'CHECKUP_STR', lv: 4 }],
    desc: '刃口泛着霜色。', tags: ['单手'], parsed: true, fields: {},
};
weapon.proto = formatItem(weapon);

const armor = {
    name: '锁子甲', slot: 'armor', quality: '稀有', type: '胸甲', count: 1,
    base: { def: 150 }, bonus: { hp: 800 }, lex: [{ id: 'RESIST_UP', lv: 3 }],
    desc: '一环扣一环。', tags: ['护甲'], parsed: true, fields: {},
};
armor.proto = formatItem(armor);

const skill = {
    name: '烈焰锤', slot: 'skill', quality: '稀有', type: '主动', count: 1,
    base: { power: 300, cost: 50 },
    lex: [{ id: 'FLAT_DMG', lv: 3 }],
    desc: '一锤落下，火星四溅。', tags: ['攻击', '力量'], parsed: true, fields: {},
};
skill.proto = formatItem(skill);

const snap = {
    hero: { name: '林言', attrs: { 力量: 20 }, level: 12 },
    pools: { hp: { cur: 100, max: 100 }, mp: { cur: 0, max: 0 }, sp: { cur: 0, max: 0 } },
    equip: [weapon, armor], bag: [], skills: [skill], items: [],
};
const ctx = { esc, toast: () => {}, items: { snapshot: () => snap }, craft: { recipes: () => ({}) } };

const html = renderToHTML(ctx, 'character', {});
ok(html.indexOf('月光剑') >= 0 || html.indexOf('霜铁长剑') >= 0, '列表应出现物品名');
ok(html.indexOf('攻击 850') < 0, '有协议基础条目时，行内不再重复「攻击 850」');
ok(html.indexOf('已装备') >= 0, '已装备的要标出来');
ok(html.indexOf('稀有') >= 0 || html.indexOf('传说') >= 0, '行内应显示品质');
const gear = renderToHTML(ctx, 'character', {tab:'gear'});
ok(gear.includes('wv-gearline') && gear.includes(weapon.name) && gear.includes(armor.name) && !gear.includes('wv-doll'), '穿戴清单显示全部装备且没有空槽');
ok(html.indexOf('wv-seg') >= 0 && ['item','skill','gear','party'].every(key=>html.includes('data-wv-tab="'+key+'"')), '角色页提供物品、技能、装备及队友页签');

const skillHtml = renderToHTML(ctx, 'character', { tab: 'skill' });
ok(skillHtml.indexOf('wv-skillgrid') >= 0 && skillHtml.indexOf('wv-skcard') >= 0, '技能页是 v7c 风格牌面网格');
ok(skillHtml.indexOf('烈焰锤') >= 0 && skillHtml.indexOf('>50') >= 0 && skillHtml.indexOf('消耗') >= 0, '技能牌面显示名称与消耗');
ok(skillHtml.indexOf('威力 300') >= 0, '技能牌面显示威力');
ok(skillHtml.indexOf('wv-sk-type atk') >= 0 && skillHtml.indexOf('wv-sk-sig') >= 0, '技能牌面显示攻/动类型和属性印');

const sheet = sheetHTML(weapon, 'equip');
ok(sheet.indexOf('基础条目') >= 0, '详情应出现「基础条目」');
ok(sheet.indexOf('效果行') >= 0, '详情应出现「效果行」');
ok(sheet.indexOf('［攻击：850］') >= 0, '基础条目应为协议原句');
ok(sheet.indexOf('［自身］［常驻］［附加5级额外固定伤害］［附加4级破甲］') >= 0, '效果行内容不对');
const pendant = {name:'星辉吊坠',slot:'trinket',base:{check:2},tags:['智力 检定 +2','[智力检定：＋２]','精灵造物','智力检定 -2','智力检定 +20']};
pendant.proto=formatItem(pendant);
const pendantCtx={...ctx,items:{snapshot:()=>({...snap,equip:[pendant]})}};
for (const [label,view] of [['详情',sheetHTML(pendant,'equip')],['装备',renderToHTML(pendantCtx,'character',{tab:'gear'})],['物品',renderToHTML(pendantCtx,'character',{tab:'item'})]]) {
    const flat=view.normalize('NFKC').replace(/[\s:\[\]]/g,'');
    ok((flat.match(/智力检定\+2(?!\d)/g)||[]).length===1 && flat.includes('精灵造物'), label+'去重并保留独立标签');
}
const detail=sheetHTML(pendant,'equip');
ok(detail.includes('［智力检定：+2］') && detail.includes('智力检定 -2') && detail.includes('智力检定 +20'),'保留基础条目、不同符号和不同数值');
const armorSheet = sheetHTML(armor, 'equip');
ok(armorSheet.indexOf('［防御：150］') >= 0 && armorSheet.indexOf('［HP：+800］') >= 0, '防具两条基础');
ok(armorSheet.indexOf('［自身］［常驻］［抵抗+2］') >= 0, '稀有防具抵抗按品质表写 +2');

console.log(`UI 渲染测试：${pass} 通过 / ${fail} 失败`);
if (fail) { bad.forEach(b => console.log('  [FAIL]', b)); process.exit(1); }
console.log('✅ 插件真实物品卡走 lex/proto，不再读旧 effects/mods');
