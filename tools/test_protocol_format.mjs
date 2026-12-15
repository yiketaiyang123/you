/**
 * test_protocol_format.mjs — 引擎产出协议效果行
 */
import { formatItem, coreLines, effectLines, lexSegment } from '../src/protocol_format.js';

let pass = 0, fail = 0;
const bad = [];
function ok(c, m, x) { if (c) pass++; else { fail++; bad.push(m + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); } }

/* 1. 武器：1 基础 + 词缀，全部常驻 */
{
    const it = {
        slot: 'weapon',
        base: { atk: 850 },
        lex: [{ id: 'FLAT_DMG', lv: 5 }, { id: 'ARMOR_PEN', lv: 4 }, { id: 'IGNORE_SHIELD', lv: 4 }, { id: 'CHECKUP_STR', lv: 4 }],
    };
    const f = formatItem(it);
    ok(f.core.length === 1 && f.core[0] === '［攻击：850］', '武器基础条目', f.core);
    ok(f.lines.length === 2, '4 条词缀 → 2 行', f.lines);
    ok(f.lines[0] === '［自身］［常驻］［附加5级额外固定伤害］［附加4级破甲］', '第 1 行', f.lines[0]);
    ok(f.lines[1] === '［自身］［常驻］［附加4级忽盾］［力量检定+7］', '属性写数值不带等级', f.lines[1]);
}

/* 2. 防具：防御 + HP */
{
    const it = { slot: 'armor', base: { def: 150 }, bonus: { hp: 800 }, lex: [{ id: 'RESIST_UP', lv: 3 }] };
    const f = formatItem(it);
    ok(f.core[0] === '［防御：150］' && f.core[1] === '［HP：+800］', '防具两条基础', f.core);
    ok(f.lines[0] === '［自身］［常驻］［抵抗+5］', '抵抗写数值', f.lines[0]);
}

/* 3. 饰品：检定基础条目 + 词缀 */
{
    const it = { slot: 'trinket', base: { check: 6 }, attr: '力量', lex: [{ id: 'HIT_UP', lv: 5 }] };
    const f = formatItem(it);
    ok(formatItem({...it,attr:null,tags:['敏捷检定 +6']}).core[0] === '［敏捷检定：+6］', '按饰品标签显示检定属性');
    ok(formatItem({...it,attr:null}).core[0] === '［检定：+6］', '未标属性时不猜力量');
    ok(f.core[0] === '［力量检定：+6］', '饰品基础检定', f.core);
    ok(f.lines[0] === '［自身］［常驻］［命中+10］', '命中写数值（5 级 = 10）', f.lines[0]);
}

/* 4. 道具：没有基础条目，全是限时词条 */
{
    const it = { slot: 'consumable', lex: [{ id: 'HEAL', lv: 2 }, { id: 'SHIELD', lv: 2 }] };
    const f = formatItem(it);
    ok(f.core.length === 0, '道具无基础条目', f.core);
    ok(/［自身］［使用后］.*［持续\d回合］/.test(f.lines[0]), '道具必须使用后 + 持续', f.lines[0]);
    ok(f.lines[0].indexOf('常驻') < 0, '道具不得常驻');
}

/* 5. 技能：状态类走行动时 + 持续 */
{
    const it = { slot: 'skill', base: { power: 6000 }, lex: [{ id: 'SHIHAI_STR', lv: 6 }, { id: 'HEAL', lv: 3 }] };
    const f = formatItem(it);
    ok(f.core[0] === '［威力：6000］', '技能威力');
    const negLine = f.lines.find(l => l.indexOf('［施加') > 0);
    const posLine = f.lines.find(l => l.indexOf('［获得') > 0);
    ok(!!negLine && negLine.indexOf('［单体敌方］［命中时］') === 0, '负面打敌方、命中时', negLine);
    ok(!!posLine && posLine.indexOf('［自身］［行动时］') === 0, '正面给自己、行动时', posLine);
    ok(f.lines.every(l => l.indexOf('常驻') < 0), '主动技不得常驻');
    ok(f.lines.every(l => /［持续\d回合］/.test(l)), '状态类都要持续');
}

/* 6. 被动：属性写数值、常驻 */
{
    const it = { slot: 'skill', passive: true, lex: [{ id: 'INIT_UP', lv: 6 }, { id: 'CHECKUP_SPI', lv: 6 }] };
    const f = formatItem(it);
    ok(f.lines[0].indexOf('［自身］［常驻］') === 0 && f.lines[0].indexOf('先攻+14') > 0, '被动属性常驻写数值', f.lines[0]);
}

/* 7. 未知名词条不崩、不产出 */
{
    ok(lexSegment({ slot: 'weapon' }, { id: 'NOPE', lv: 3 }) === null, '未知 id 返回 null');
    ok(effectLines({ slot: 'weapon', lex: [{ id: 'NOPE', lv: 1 }] }).length === 0, '未知 id 不产出行');
}

/* 7.1 必中归附加，坚固归限时状态，绝对属性值优先 */
{
    const sure = formatItem({ slot: 'weapon', lex: [{ id: 'SURE_HIT', lv: 6 }] });
    ok(sure.lines[0] === '［自身］［常驻］［附加6级绝对命中］', '绝对命中写附加 + 常驻', sure.lines);
    const fort = formatItem({ slot: 'skill', lex: [{ id: 'FORTIFY', lv: 4 }] });
    ok(/［自身］［行动时］［获得4级坚固］［持续\d回合］/.test(fort.lines[0]), '坚固写限时状态', fort.lines);
    const exact = formatItem({ slot: 'weapon', lex: [{ id: 'CHECKUP_STR', lv: 3, value: 6 }] });
    ok(exact.lines[0] === '［自身］［常驻］［力量检定+6］', '绝对属性值优先于等级查表', exact.lines);
    const rareArmor = formatItem({ slot: 'armor', quality: '稀有', lex: [{ id: 'RESIST_UP', lv: 3 }] });
    ok(rareArmor.lines[0] === '［自身］［常驻］［抵抗+2］', '稀有防具属性按品质表取值', rareArmor.lines);
    const legendWeapon = formatItem({ slot: 'weapon', quality: '传说', lex: [{ id: 'CHECKUP_STR', lv: 4 }] });
    ok(legendWeapon.lines[0] === '［自身］［常驻］［力量检定+4］', '传说武器属性按品质表取值', legendWeapon.lines);
    const exactOverQuality = formatItem({ slot: 'weapon', quality: '稀有', lex: [{ id: 'CHECKUP_STR', lv: 3, value: 6 }] });
    ok(exactOverQuality.lines[0] === '［自身］［常驻］［力量检定+6］', '显式绝对值优先于品质表', exactOverQuality.lines);
}

/* 8. 每行最多 2 条词条 */
{
    const it = { slot: 'skill', lex: [{ id: 'HEAL', lv: 3 }, { id: 'SHIELD', lv: 3 }, { id: 'BLOCK', lv: 2 }, { id: 'REFLECT', lv: 3 }] };
    const f = formatItem(it);
    f.lines.forEach(l => {
        const n = (l.match(/［(获得|施加|附加)\d+级/g) || []).length;
        ok(n <= 2, '一行词条超过 2 条：' + l);
    });
}

console.log(`协议渲染测试：${pass} 通过 / ${fail} 失败`);
if (fail) { bad.forEach(b => console.log('  ✗', b)); process.exit(1); }
console.log('✅ 基础条目/属性数值/附加常驻/状态限时 全部按协议');
