import {appearanceOf} from '../src/appearance.js';
/**
 * core/party.js — 队伍成员读取（v2.17）
 * ============================================================================
 * 单位来源的分工（用户 2026-12-11 定）：
 *
 *   玩家（主角）  插件角色页的快照 —— core/combat_link.heroFighter()
 *   队友（卡内有）从 MVU 的队伍容器读 —— 本文件
 *   临时友方      正文 AI 在 BATTLE_SIGNAL.friends 里现场生成 —— battle_signal
 *   敌人          正文 AI 在 BATTLE_SIGNAL.foes 里现场生成 —— battle_signal
 *
 * 为什么队友必须从卡里读、不能交给 AI：
 *   队友是「卡里已经存在的人」，血量、等级、装备都在 MVU 里。让 AI 现编会出两套数值，
 *   玩家打完一场发现「塞西的血和我状态栏里看到的不一样」，就再也不敢信插件了。
 *
 * 为什么临时友方必须由 AI 生成：
 *   路过的佣兵、剧情里帮手的村民，卡里没有他们的数据。插件无从读取，只能听 AI 的。
 *   但 AI 给多少就多少会失衡，所以数值一律经 battle_signal 的夹紧。
 *
 * 读不到队伍容器时返回空数组 —— 不猜、不造假队友。
 */

import ItemKeeper from '../src/item-keeper.js';
import { parseItemProtocol } from '../src/lexicon_parse.js';
import { extractElementsFromText } from '../src/element_resolver.js';
import { adaptElementSkill, parseSkillText } from '../src/element_protocol_parse.js';

/** 队伍容器的字段名。按顺序取第一个「像队伍」的。 */
var PARTY_KEYS = [
    '队伍', '队伍成员', '队员', '同伴', '队友', '伙伴', '随从', '同行者', '旅伴', '同行',
    'party', 'companions', 'allies', 'team', 'members', 'roster', 'followers',
];

/** 成员名字的字段别名（多数卡直接用 key 当名字，这里是兜底）。 */
var NAME_KEYS = ['名称', '名字', '姓名', 'name', 'title'];

/** 等级别名。 */
var LEVEL_KEYS = ['等级', '级别', '等级上限', 'level', 'lv', 'lvl'];

/** 资源池：中文键在前，英文键在后。 */
var HP_KEYS = ['生命值', '生命', '血量', 'HP', 'hp', 'Health'];
var MP_KEYS = ['法力值', '法力', '魔力', '灵力', 'MP', 'mp', 'Mana'];
var SP_KEYS = ['体力值', '体力', '精力', '耐力', 'SP', 'sp', 'Stamina'];

/** 五维：语义槽 → 卡内可能用的名字（中文五维 + 英文）。 */
var ATTR_KEYS = {
    str: ['力量', 'str', 'strength', 'STR'],
    agi: ['敏捷', 'agi', 'dexterity', 'dex', 'AGI'],
    con: ['体质', '体魄', 'con', 'constitution', 'CON'],
    int: ['智力', '悟性', 'int', 'intelligence', 'INT'],
    spi: ['精神', '意志', 'spi', 'spirit', 'SPI'],
};

/** 「像一个人」而不是「像一个物品」：有资源池，或有两条以上属性。 */
function looksLikePerson(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
    var i;
    for (i = 0; i < HP_KEYS.length; i++) if (v[HP_KEYS[i]] !== undefined) return true;
    for (i = 0; i < MP_KEYS.length; i++) if (v[MP_KEYS[i]] !== undefined) return true;
    var hit = 0;
    Object.keys(ATTR_KEYS).forEach(function (k) {
        ATTR_KEYS[k].forEach(function (alias) { if (v[alias] !== undefined) hit++; });
    });
    return hit >= 2;
}

function pick(obj, keys) {
    if (!obj) return undefined;
    for (var i = 0; i < keys.length; i++) {
        if (Object.prototype.hasOwnProperty.call(obj, keys[i]) && obj[keys[i]] !== undefined) return obj[keys[i]];
    }
    return undefined;
}

/**
 * 读一个资源池：支持 {当前,上限} / {cur,max} / {当前值,_基础} / 纯数字 / "120/200"。
 * @returns {{cur:number, max:number}|null}
 */
function readPool(raw) {
    if (raw === undefined || raw === null) return null;
    if (typeof raw === 'number') {
        var n0 = Number(raw);
        return Number.isFinite(n0) ? { cur: n0, max: n0 } : null;
    }
    if (typeof raw === 'string') {
        var m = raw.match(/(\d+)\s*[\/／]\s*(\d+)/);
        if (m) return { cur: Number(m[1]), max: Number(m[2]) };
        var only = Number(raw);
        return Number.isFinite(only) ? { cur: only, max: only } : null;
    }
    if (typeof raw !== 'object' || Array.isArray(raw)) return null;

    var up = raw['上限'] !== undefined ? raw['上限'] : (raw['最大值'] !== undefined ? raw['最大值'] : raw.max);
    var max = 0;
    if (up !== undefined && up !== null) {
        if (typeof up === 'object') {
            // MVU 的上限常见 {_基础, 额外}
            max = Number(up['_基础'] || 0) + Number(up['额外'] || 0) + Number(up['基础'] || 0);
            if (!max) max = Number(up['当前'] || up.cur || 0);
        } else {
            max = Number(up) || 0;
        }
    }
    var curRaw = raw['当前'] !== undefined ? raw['当前']
        : (raw['当前值'] !== undefined ? raw['当前值'] : raw.cur);
    var cur = curRaw === undefined || curRaw === null ? max : Number(curRaw);
    if (!Number.isFinite(cur)) cur = max;
    if (!Number.isFinite(max)) max = cur;
    if (max <= 0 && cur <= 0) return null;
    if (max <= 0) max = cur;
    return { cur: Math.max(0, Math.min(cur, max)), max: max };
}

/** 读属性：先按语义槽取卡内原词，再退回中文五维。 */
function readAttrs(member, pack) {
    var out = {};
    var roles = (pack && pack.attrRoles) || null;
    // roles: { str: '根骨', agi: '身法', ... } —— 卡片自己的词
    Object.keys(ATTR_KEYS).forEach(function (slot) {
        var aliases = ATTR_KEYS[slot].slice();
        if (roles && roles[slot]) aliases.unshift(roles[slot]);
        var v = pick(member.属性 || {}, aliases) ?? pick(member, aliases);
        if (v !== undefined && v !== null && Number.isFinite(Number(v))) out[slot] = Number(v);
    });
    // 五维一个都没读到 = 这个成员没有可用的属性，交给引擎按等级兜底
    return Object.keys(out).length ? out : null;
}

/**
 * 队友的装备/效果文本 → 战斗词条。
 * 队友不一定走 ItemKeeper（它不是主角），所以这里只做只读协议反查；
 * 读不出词条就返回空，不让一场战斗因为队友少了一件装备整页失败。
 */
function readEquipLex(member) {
    if (!member || typeof member !== 'object') return [];
    var out = [], seen = {};
    (Array.isArray(member.equipLex) ? member.equipLex : []).forEach(function (x) {
        if (x && x.id) { var k0 = x.id + ':' + (x.lv || 1); if (!seen[k0]) { seen[k0] = 1; out.push({ id: x.id, lv: x.lv || 1 }); } }
    });
    var keys = ['装备', '装备栏', '穿戴', '武器', '防具', '护甲', '饰品', '首饰', 'equipment', 'equips', 'gear'];
    var list = [];
    keys.forEach(function (k) {
        var v = member[k];
        if (!v) return;
        if (Array.isArray(v)) v.forEach(function (x) { if (x && typeof x === 'object') list.push(x); });
        else if (typeof v === 'object') {
            Object.keys(v).forEach(function (n) { if (v[n] && typeof v[n] === 'object') list.push(v[n]); });
        }
    });
    list.forEach(function (it) {
        var pp = null;
        try { pp = parseItemProtocol(it, null); } catch (_) { pp = null; }
        (pp && pp.lex || []).forEach(function (x) {
            var key = x.id + ':' + x.lv;
            if (seen[key]) return;
            seen[key] = 1;
            out.push({ id: x.id, lv: x.lv });
        });
    });
    return out;
}

/** 队友装备的基础攻/防/检定（卡里写多少读多少；新协议写在效果行，也要读出来）。 */
function readEquipBase(member) {
    if (!member || typeof member !== 'object') return { atk: 0, def: 0, check: 0 };
    var keys = ['装备', '装备栏', '穿戴', '武器', '防具', '护甲', '饰品', '首饰', 'equipment', 'equips', 'gear'];
    var atk = 0, def = 0, check = 0;
    function add(it) {
        if (!it || typeof it !== 'object') return;
        var b = it.base || {};
        var a = it['攻击'] != null ? it['攻击'] : (it.atk != null ? it.atk : b.atk);
        var d = it['防御'] != null ? it['防御'] : (it.def != null ? it.def : b.def);
        var c = it['检定'] != null ? it['检定'] : (it.check != null ? it.check : (b.check != null ? b.check : undefined));
        if (a == null || d == null || c == null) {
            // 新协议装备把 ［攻击：N］/［防御：N］/［X检定：+N］写在效果行，不在直接字段里。
            var cb = null;
            try { cb = ItemKeeper.cardBaseOf(it, ItemKeeper.slotOf(it, 'equip', null)) || {}; } catch (_) { cb = {}; }
            if (a == null) a = cb.atk;
            if (d == null) d = cb.def;
            if (c == null) c = cb.check;
        }
        atk += Number(a) || 0;
        def += Number(d) || 0;
        check += Number(c) || 0;
    }
    keys.forEach(function (k) {
        var v = member[k];
        if (!v) return;
        if (Array.isArray(v)) v.forEach(add);
        else if (typeof v === 'object') Object.keys(v).forEach(function (n) { add(v[n]); });
    });
    return { atk: atk, def: def, check: check };
}

/**
 * 队友身上的装备对象（只读）：给战斗引擎做元素组合编译用。
 * 保留原始字段，解析仍由 src/element_resolver.js 负责。
 */
function readPartyEquip(member) {
    if (!member || typeof member !== 'object') return [];
    var keys = ['装备', '装备栏', '穿戴', '武器', '防具', '护甲', '饰品', '首饰', 'equipment', 'equips', 'gear'];
    var out = [], seen = {};
    function add(name, it) {
        if (!it || typeof it !== 'object') return;
        var nm = String(it['名称'] || it.name || name || '').trim();
        if (!nm || seen[nm]) return;
        seen[nm] = 1;
        var type = it['类型'] || it.type || it['装备类型'] || '';
        var slot = it.slot || it['部位'] || it['装备部位'] || '';
        var tags = it.tags != null ? it.tags : (it['标签'] != null ? it['标签'] : []);
        var related = it.attribute || it.associatedAttribute || it['关联属性'] || '';
        // 新协议的效果行是基础数值（［攻击：N］等）；旧卡是字符串/对象/数组，都归一成文本。
        var fxRaw = it['效果'] !== undefined ? it['效果']
            : (it['效果行'] !== undefined ? it['效果行']
                : (it.effect !== undefined ? it.effect : it.effects));
        var effectText = it.effectText || '';
        if (!effectText && fxRaw != null) {
            if (typeof fxRaw === 'string') effectText = fxRaw;
            else if (Array.isArray(fxRaw)) effectText = fxRaw.map(function (x) { return x == null ? '' : (typeof x === 'string' ? x : JSON.stringify(x)); }).filter(Boolean).join('\n');
            else if (typeof fxRaw === 'object') effectText = Object.keys(fxRaw).map(function (k) { return k + '：' + fxRaw[k]; }).join('；');
        }
        var card = {
            name: nm, quality: it['品质'] || it.quality || '',
            type: type, slot: slot || type,
            elements: it.elements != null ? it.elements : it['元素'],
            effectText: effectText,
            desc: it['描述'] || it.desc || '',
            // 标签/关联属性必须带上：引擎要拿它们做「首元素必须对应关联属性」校验，
            // 丢了标签就只能按首元素反推属性，会让非法装备静默通过。
            tags: tags,
            fields: it,
        };
        if (related) card.attribute = related;
        // 卡面基础值（含新协议效果行）随装备卡带给引擎，口径与主角快照/信号单位一致。
        var cb = null;
        try { cb = ItemKeeper.cardBaseOf(it, ItemKeeper.slotOf(it, 'equip', null)) || {}; } catch (_) { cb = {}; }
        if (Object.keys(cb).length) {
            card.base = cb;
            var bo = {};
            if (cb.hp != null) bo.hp = cb.hp;
            if (cb.mp != null) bo.mp = cb.mp;
            if (cb.sp != null) bo.sp = cb.sp;
            if (Object.keys(bo).length) card.bonus = bo;
        }
        out.push(card);
    }
    keys.forEach(function (k) {
        var v = member[k];
        if (!v) return;
        if (Array.isArray(v)) v.forEach(function (x) { if (x && typeof x === 'object') add(x['名称'] || x.name || '', x); });
        else if (typeof v === 'object') {
            Object.keys(v).forEach(function (n) {
                var it = v[n];
                if (it && typeof it === 'object') add(n, it);
                else if (typeof it === 'string') add(n, { '名称': n, '效果': it });
            });
        } else if (typeof v === 'string') add(k, { '名称': k, '效果': v });
    });
    return out;
}

/** 队友背包里能从效果文本读出的消耗品 → 战斗动作牌。 */
function readPartyItems(member) {
    if (!member || typeof member !== 'object') return [];
    var keys = ['背包', '行囊', '物品', '道具', 'bag', 'inventory', 'items'];
    var list = [];
    keys.forEach(function (k) {
        var v = member[k];
        if (!v) return;
        if (Array.isArray(v)) v.forEach(function (x) { if (x && typeof x === 'object') list.push(x); });
        else if (typeof v === 'object') {
            Object.keys(v).forEach(function (n) {
                if (v[n] && typeof v[n] === 'object') {
                    var it = Object.assign({}, v[n]);
                    if (!it['名称'] && !it.name) it['名称'] = n;
                    list.push(it);
                }
            });
        }
    });
    var out = [];
    list.forEach(function (it) {
        var typeText = String(it['类型'] || it.type || '');
        // 材料/半成品不进入战斗；武器、防具、饰品走装备槽，不当消耗品出牌。
        if (/材料|半成品/.test(typeText)) return;
        if (/武器|防具|护甲|饰品|装备/.test(typeText) && !/消耗品|道具|药品/.test(typeText)) return;
        var effectText = it.effectText || (typeof it['效果'] === 'string' ? it['效果'] : JSON.stringify(it['效果'] || ''));
        var blob = [it['名称'], it['类型'], effectText, it['描述'], it.desc, JSON.stringify(it.effects || '')].join(' ');
        var hm = ItemKeeper.healthMatch(blob);
        var mm = ItemKeeper.manaMatch(blob);
        var heal = Number(hm && hm[1]) || 0;
        var mp = Number((mm && (mm[1] || mm[2])) || 0);
        var elements = it.elements != null ? it.elements : (it['元素'] != null ? it['元素'] : undefined);
        if (elements == null) {
            var parsed = extractElementsFromText(effectText);
            if (parsed) elements = parsed;
        }
        if (!heal && !mp && !elements) return;
        var name = String(it['名称'] || it.name || '').trim();
        if (!name) return;
        out.push({
            name: name, kind: heal || mp ? 'heal' : 'act', item: true, heal: heal, mp: mp, sp: 0,
            uses: Number(it['数量'] || it.count || 1) || 1,
            desc: String(it['描述'] || it.desc || ''), effectText: effectText,
            elements: elements, fields: it,
        });
    });
    return out;
}

/** 新协议技能卡 → skillFields 形状（name 由外层容器负责，不能被 undefined 覆盖）。 */
function protocolSkillFields(card) {
    const out = Object.assign({}, card);
    delete out.name;
    return out;
}

/** 读技能：数组 / map / 单字符串都收。 */
export function skillFields(s) {
    if (s && typeof s === 'object') {
        const adapted = adaptElementSkill(s);
        if (adapted.recognized) {
            if (adapted.status === 'ok') return protocolSkillFields(adapted.card);
            // 新协议非法/生产技能：标 craftOnly，createFighter 不会把它放进战斗牌池。
            return {
                craftOnly: true,
                protocol: adapted.protocol,
                protocolStatus: adapted.status,
                protocolError: { code: adapted.code, message: adapted.message },
                fields: s,
            };
        }
    }
    const tags = [s.标签 ?? s.tags ?? []].flat().map(String);
    const type = String(s.类型 || s.type || '');
    const text = [type,...tags].join(' ');
    const raw = s.消耗 ?? s.cost ?? tags.find(t=>/消耗/.test(t));
    const result = { tags, type };
    const tagText = tags.join(' ');
    const attr = tagText.match(/力量|敏捷|体质|智力|精神/)?.[0];
    if (attr) result.attr = {力量:'str',敏捷:'agi',体质:'con',智力:'int',精神:'spi'}[attr];
    const target = tagText.match(/单体敌方|[23]名敌方|全体敌方|单体友方|全体友方|自身|环境/)?.[0];
    if (target) result.target=target;
    if (/生产/.test(tagText) && /锻造|炼金|烹饪|裁缝/.test(tagText)) result.craftOnly=true;
    const power = s.威力 ?? s.power ?? text.match(/威力\s*[:：+]?\s*(\d+)/)?.[1];
    if (power != null && Number.isFinite(+power)) result.power = +power;
    if (/被动/.test(text)) result.passive = true;
    else if (/动作s*[:：]/.test(raw)) result.kind='act';
    else if (/攻击s*[:：]/.test(raw)) result.kind='atk';
    else if (/动作|领域|法则|权柄|辅助/.test(text)) result.kind = 'act';
    else if (/攻击|伤害/.test(text) || result.power) result.kind = 'atk';
    const cost = {};
    const unit = u=>/体力|sp/i.test(u)?'sp':'mp';
    if (raw && typeof raw === 'object') {
        for (const [k,v] of Object.entries(raw)) if (/^(mp|sp|法力值?|魔力值?|体力值?)$/i.test(k) && +v>=0) cost[unit(k)]=+v;
    } else if (raw != null && !/%|％/.test(raw)) {
        const re=/(法力值?|魔力值?|体力值?|MP|SP)\s*[:：×x]?\s*(\d+)|(\d+)\s*点?\s*(法力值?|魔力值?|体力值?|MP|SP)/gi;
        for (const m of String(raw).matchAll(re)) cost[unit(m[1]||m[4])] = +(m[2]||m[3]);
        if (/^(无|免费|无需消耗)$/.test(raw)) cost.mp=0;
    }
    if (Object.keys(cost).length) result.cost=cost;
    if (s.目标 || s.target) result.target=s.目标 || s.target;
    return result;
}

export function relationRoster(sd, choices={}) {
    const rel=sd?.关系列表;
    if (!rel || typeof rel!=='object' || Array.isArray(rel)) return [];
    return Object.entries(rel).filter(([k,m])=>k && !k.startsWith('_') && m && typeof m==='object').map(([name,m])=>{
        const hp=readPool(m.生命值);
        const bonded=m.命定契约===true;
        const selected=Object.prototype.hasOwnProperty.call(choices,name)?choices[name]===true:bonded;
        const present=m.在场===true;
        const valid=hp && hp.max>0 && Number.isFinite(m.生命值?.当前) && hp.cur>0;
        return {name,appearance:appearanceOf(m),bonded,selected,present,hp,level:m.等级,attrs:readAttrs(m),skills:Object.keys(m.技能||{}),
            ready:!!(selected && present && valid),
            status:!present?(m.在场===false?'离场':'在场未知'):!valid?(m.生命值?.当前===0?'倒下':'生命未知'):'在场'};
    });
}

/**
 * 技能读取明细版：新协议记录走 src/element_protocol_parse.js 纯适配；
 * 旧卡（没有新协议字段/元素标记）继续走原 lex 路径；非法/生产技能不静默放行，
 * 而是从战斗牌池剔除并通过 excluded 返回机器可读原因。
 * @returns {{skills:Array, excluded:Array, warnings:Array}}
 */
export function readSkillsReport(member) {
    var raw = pick(member, ['技能', '技能栏', '功法', '法术', 'skills', 'abilities']);
    if (!raw) return { skills: [], excluded: [], warnings: [] };
    const out = [];
    const excluded = [];
    const warnings = [];
    const entries = Array.isArray(raw)
        ? raw.map((s) => [null, s])
        : Object.entries(raw);
    for (const [key, s] of entries) {
        const named = Array.isArray(raw);
        // 新协议纯文本块（map 值或数组项）
        if (typeof s === 'string' && /(?:品质|类型|消耗|标签|效果|元素|描述)\s*[:：]/.test(s)) {
            const adapted = adaptElementSkill(s, { name: named ? undefined : key });
            if (adapted.recognized) {
                if (adapted.status === 'ok') {
                    const card = adapted.card;
                    if (!card.name && key) card.name = String(key);
                    out.push(card);
                    if (adapted.warnings?.length) warnings.push(...adapted.warnings);
                } else {
                    const parsedName = parseSkillText(s).name || key || '';
                    excluded.push({
                        name: String(parsedName || key || ''),
                        code: adapted.code, message: adapted.message, status: adapted.status,
                    });
                }
                continue;
            }
            const name = named ? s : key;
            if (name) out.push({ name });
            continue;
        }
        if (!s || typeof s !== 'object') {
            const name = named ? (typeof s === 'string' ? s : '') : key;
            if (name) out.push({ name });
            continue;
        }
        const name = String(named ? pick(s, NAME_KEYS) || '' : key).trim();
        if (!name) continue;
        const adapted = adaptElementSkill(s, { name });
        if (adapted.recognized) {
            if (adapted.status === 'ok') {
                const card = adapted.card;
                card.name = name;
                out.push(card);
                if (adapted.warnings?.length) warnings.push(...adapted.warnings);
            } else {
                excluded.push({ name, code: adapted.code, message: adapted.message, status: adapted.status });
            }
            continue;
        }
        // 旧卡：保持原来的读取路径与旧词缀反查，不混入新协议分支。
        const skill = { name, quality: pick(s, ['品质', 'quality']) || '' };
        const power = pick(s, ['威力', '伤害', 'power', 'atk']);
        if (Number.isFinite(Number(power))) skill.power = Math.max(0, Math.round(Number(power)));
        const cost = pick(s, ['消耗', '消耗值', 'cost']);
        if (cost && typeof cost === 'object') skill.cost = cost;
        const kind = pick(s, ['类型', 'kind']);
        if (kind === 'act' || kind === '动作') skill.kind = 'act';
        skill.lex = s.lex?.length ? s.lex : parseItemProtocol(s, null).lex;
        skill.tags = s.tags || s['标签'] || [];
        skill.target = s.target || s['目标'];
        skill.domain = s.domain;
        skill.effectText = s.effectText || (typeof s['效果'] === 'string' ? s['效果'] : '');
        skill.desc = s.描述 || s.desc || '';
        // 元素组合：原对象字段 / 元素行文本，战斗引擎统一解析为 ResolvedEffect。
        if (s.elements != null) skill.elements = s.elements;
        else if (s['元素'] != null) skill.elements = s['元素'];
        skill.fields = s;
        if (Array.isArray(s.效果)) skill.effectText = s.效果.map(String).join('\n');
        else if (s.效果 && typeof s.效果==='object') skill.effectText = Object.entries(s.效果).map(([k,v])=>k+'：'+v).join('；');
        out.push(Object.assign(skill,skillFields(s)));
    }
    return { skills: out.slice(0, 8), excluded, warnings };
}

export function readSkills(member) {
    const report = readSkillsReport(member);
    const arr = report.skills;
    if (arr && typeof arr === 'object') {
        try {
            Object.defineProperty(arr, 'excluded', { value: report.excluded, enumerable: false, configurable: true });
            Object.defineProperty(arr, 'warnings', { value: report.warnings, enumerable: false, configurable: true });
        } catch (_) { /* noop */ }
    }
    return arr;
}

/**
 * 从整棵 stat_data 里找出队伍容器。
 * 三级：明确别名 → 形状启发（角色层下「装着一群人」的对象）→ 放弃。
 */
function findPartyContainer(statData, heroKey) {
    var hero = heroKey ? statData[heroKey] : null;

    // 一级：角色层里的明确别名（队伍一般挂在角色/主角下）
    if (hero && typeof hero === 'object') {
        for (var i = 0; i < PARTY_KEYS.length; i++) {
            var v = hero[PARTY_KEYS[i]];
            if (v && typeof v === 'object') return { node: v, key: PARTY_KEYS[i] };
        }
    }
    // 也允许挂在根上（有些卡把队伍做成顶层字段）
    for (var j = 0; j < PARTY_KEYS.length; j++) {
        var v2 = statData[PARTY_KEYS[j]];
        if (v2 && typeof v2 === 'object') return { node: v2, key: PARTY_KEYS[j] };
    }
    return null;
}

/**
 * @param {object} statData  MVU 的 stat_data
 * @param {object} [pack]    世界规则包（取 attrRoles 做属性名映射）
 * @param {object} [opt]     { exclude:['主角名'] }
 * @returns {Array} 战斗单位 spec（side:'ally'，fromCard:true）
 */
export function readPartyUnits(statData, pack, opt) {
    var o = opt || {};
    var out = [];
    if (!statData || typeof statData !== 'object') return out;

    var disc = null;
    try { disc = ItemKeeper.discover(statData); } catch (_) { disc = null; }
    var heroKey = (disc && disc.heroKey) || null;
    if (!heroKey) {
        // 没有角色层就没有「队伍」可言
        return out;
    }

    var found = findPartyContainer(statData, heroKey);
    var roster = relationRoster(statData,o.choices);
    var node = found?.node || {};
    var excluded = {};
    (o.exclude || []).forEach(function (n) { if (n) excluded[String(n)] = 1; });
    // 主角自己不算队友（有的卡会把主角也放进队伍列表）
    var heroNode = statData[heroKey];
    var heroName = (heroNode && typeof heroNode === 'object')
        ? String(pick(heroNode, NAME_KEYS) || '').trim() : '';
    if (heroName) excluded[heroName] = 1;
    if (heroKey) excluded[heroKey] = 1;

    var entries = [];
    if (Array.isArray(node)) {
        node.forEach(function (m) { entries.push([null, m]); });
    } else {
        Object.keys(node).forEach(function (k) {
            if (k.charAt(0) === '_') return;
            entries.push([k, node[k]]);
        });
    }

    const known = new Set(roster.map(r=>r.name));
    entries = entries.filter(([key,m])=>!known.has(key) && !known.has(m && pick(m,NAME_KEYS)) && m?.在场!==false);
    for (const r of roster) if (r.ready) entries.push([r.name,statData.关系列表[r.name]]);
    entries.forEach(function (pair) {
        var key = pair[0], m = pair[1];
        if (!m || typeof m !== 'object') return;
        if (!looksLikePerson(m)) return;

        var name = String(known.has(key) ? key : pick(m, NAME_KEYS) || key || '').trim();
        if (!name || excluded[name]) return;
        // 同名只收一次（数组里可能重复）
        if (out.some(function (u) { return u.name === name; })) return;

        var hp = readPool(pick(m, HP_KEYS));
        // 没有血量的成员无法参战 —— 与其造一个「一击就倒」的假人，不如不要
        if (!hp || hp.max <= 0 || hp.cur <= 0) return;

        var levelRaw = pick(m, LEVEL_KEYS);
        var level = Number(levelRaw);
        if (!Number.isFinite(level) || level <= 0) level = 1;

        var eq = readEquipBase(m);
        var hitRaw = pick(m, ['命中', 'hit']);
        var hasHit = Number.isFinite(Number(hitRaw));
        // 饰品基础检定（eq.check）与主角路径的 equipCheck→hit 同口径；成员写了命中就叠加。
        var hitTotal = (hasHit ? Number(hitRaw) : 0) + (eq.check || 0);
        out.push({
            appearance: appearanceOf(m),
            id: 'party:' + name,
            name: name,
            side: 'ally',
            fromCard: true,           // 来自角色卡（写回时不许动，收战不写 MVU）
            level: Math.min(99, Math.round(level)),
            attrs: readAttrs(m, pack) || undefined,
            hp: { cur: hp.cur, max: hp.max },
            mp: readPool(pick(m, MP_KEYS)) || undefined,
            sp: readPool(pick(m, SP_KEYS)) || undefined,
            skills: readSkills(m),
            lex: readEquipLex(m),
            equip: readPartyEquip(m),
            items: readPartyItems(m),
            // 攻击/防御/命中/闪避：卡里没写就让引擎按等级与属性算，
            // 硬编一个数反而会让「1 级随从」打出 3 级伤害。
            atk: Number.isFinite(Number(pick(m, ['攻击', '攻击力', 'atk']))) ? Number(pick(m, ['攻击', '攻击力', 'atk'])) : (eq.atk || undefined),
            def: Number.isFinite(Number(pick(m, ['防御', '防御力', 'def']))) ? Number(pick(m, ['防御', '防御力', 'def'])) : (eq.def || undefined),
            hit: (hasHit || eq.check) ? hitTotal : undefined,
            eva: Number.isFinite(Number(pick(m, ['闪避', 'eva']))) ? Number(pick(m, ['闪避', 'eva'])) : undefined,
        });
    });

    return out;
}

export default { readPartyUnits };
