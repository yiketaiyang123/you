/**
 * WOA · 物品接管器（Item Keeper）
 * ------------------------------------------------------------
 * 只做一件事：当 MVU 把这一轮的变量更新执行完之后，检查
 * `stat_data.主角.{背包, 装备, 技能}` 发生了什么变化，
 * 为「新出现的物品」绑定一份战斗数据，存到插件自己的一侧。
 *
 * 它不改数据结构，不碰数值，不碰经验/金钱/好感度。
 *
 * 依赖（酒馆助手脚本环境）：
 *   window.parent.Mvu.getCurrentMvuData()     读当前楼完整 GameData
 *   window.parent.Mvu.replaceCurrentMvuData()  写回当前楼
 *   eventOn('mag_variable_update_ended', cb)    MVU 更新完成钩子
 *   getVariables({type:'script'}) / replaceVariables()  插件私有存储
 *
 * Node 下可直接 require 做单元测试（不依赖酒馆）。
 */
import { pickLexicon, attrHint, QUALITY_LEVEL } from './lexicon_pick.js';
import { parseItemProtocol } from './lexicon_parse.js';
import { extractElementsFromText } from './element_resolver.js';

const ItemKeeper = (function () {
    'use strict';

    var root = typeof globalThis !== 'undefined' ? globalThis : {};

    /* ============================ 一、品质与预算 ============================ */

    // 与《战斗数据清单 v2》对齐；未知品质按「普通」处理
    var QUALITY_TIERS = [
        { name: '普通', mods: 0, effects: 0, grade: 0, scale: 1.00 },
        { name: '优良', mods: 1, effects: 0, grade: 0, scale: 1.18 },
        { name: '稀有', mods: 2, effects: 1, grade: 1, scale: 1.40 },
        { name: '史诗', mods: 2, effects: 1, grade: 2, scale: 1.70 },
        { name: '传说', mods: 3, effects: 1, grade: 3, scale: 2.05 },
        { name: '神话', mods: 3, effects: 2, grade: 4, scale: 2.50 }
    ];

    /**
     * @param {string} quality 卡里写的品质词
     * @param {object} [pack]  世界规则包；缺省用内置（命定之诗 v4.3）
     */
    function tierOf(quality, pack) {
        var q = String(quality || '').trim();
        pack = pack || defaultPack();
        var alias = pack.qualityAlias || {};
        if (alias[q]) q = alias[q];
        var tiers = pack.qualities || QUALITY_TIERS;
        for (var i = 0; i < tiers.length; i++) {
            if (tiers[i].name === q) return tiers[i];
        }
        // 「绝世·稀有」「稀有(上)」这类带修饰的写法：前缀命中
        for (var j = 0; j < tiers.length; j++) {
            if (tiers[j].name && q.indexOf(tiers[j].name) === 0) return tiers[j];
        }
        // 「唯一」「专属」不参与随机：调用方应走 raw 分支
        if (/唯一|专属|独立/.test(q)) return null;
        return tiers[0];
    }

    /* ============================ 二、槽位判定 ============================ */

    // 卡里的「类型」字段是作者/正文 AI 填的，优先信它；认不出再看标签细类，最后用名字兜底
    var SLOT_RULES = [
        { slot: 'weapon', re: /剑|刀|斧|锤|枪|矛|戟|弓|弩|杖|棍|鞭|爪|匕|刃|镰|拳套|骨朵|棒|锏|镗|叉|铲|镐|钺|戈|法器|水晶球|魔导书|符|扇|轮|链|钩|刺|针|武器|兵刃|兵器|sword|blade|axe|hammer|spear|lance|bow|staff|wand|dagger|scythe|mace|claw|whip|gun|rifle|pistol|weapon/i },
        { slot: 'armor', re: /甲|衣|袍|服|靴|鞋|盔|帽|盾|护腕|护手|臂|披风|斗篷|面罩|腰带|护腿|防具|护具|armor|armour|robe|cloak|boots|shoe|helmet|helm|shield|glove|gauntlet|belt|mail|greave/i },
        { slot: 'trinket', re: /戒|项链|吊坠|护符|坠|镯|环|饰|徽章|印记|耳|冠|面具|眼|饰品|首饰|ring|amulet|necklace|pendant|bracelet|talisman|charm|brooch|crown|mask|trinket|accessory/i },
        { slot: 'consumable', re: /药|丹|剂|卷轴|炸弹|雷|食|饮|酒|肉|果|香|粉|油|消耗品|消耗|道具|potion|elixir|scroll|bomb|food|drink|wine|meat|herb mix|consumable/i },
        { slot: 'material', re: /矿|草|皮|骨|木|石|晶|尘|丝|锭|核|材料|素材|源质|羽毛|鳞|牙|血|精华|ore|ingot|leather|bone|wood|stone|crystal|dust|silk|essence|feather|scale|hide|material/i }
    ];

    // 技能条目按「类型」区分，不参与槽位判定
    var SKILL_KINDS = /战技|武技|剑技|刀法|拳法|身法|魔法|法术|咒|术|秘法|神术|权能|法则|要素|被动|天赋|功法|心法/;

    var SLOT_KEYS = ['weapon', 'armor', 'trinket', 'consumable', 'material'];

    /*
     * 类型原词直映。
     * 为什么必须有这一层：
     *   卡里写了「书籍」就是书籍。旧逻辑认不出「书籍」，就退到**标签和名字**去套正则，
     *   于是《…食谱》《…果实图鉴》这类书名里的「食 / 果」命中消耗品正则 —— 书籍被识别成食物。
     *   规则：类型非空时**只用类型**判定；认不出就归「其它」，绝不退到标签 / 名字。
     */
    var TYPE_DIRECT = [
        { re: /^(武器|兵刃|兵器|weapon)s?$/i, slot: 'weapon' },
        { re: /^(防具|护具|护甲|甲胄|armou?r)$/i, slot: 'armor' },
        { re: /^(饰品|首饰|配件|trinket|accessory|jewelry)$/i, slot: 'trinket' },
        { re: /^(消耗品|消耗|道具|药品|食物|食品|补给|consumable)$/i, slot: 'consumable' },
        { re: /^(材料|素材|原料|material)$/i, slot: 'material' },
        // 不参与战斗的类别：原样保留，归到 other（不进卡池、不生成战斗数值）
        { re: /^(书籍|书|文献|卷宗|典籍|手札|信件|文书|笔记|地图|其它|其他|杂物|杂项|奇物|剧情|关键物品|任务物品|信物|货币|资产|book|literature|misc|other|key ?item|quest ?item)$/i, slot: 'other' },
    ];

    function slotOf(item, bucket, pack) {
        if (bucket === 'skill') return 'skill';
        var type = String(fld(item, TYPE_KEYS, '') || '').trim();

        if (type) {
            if (SKILL_KINDS.test(type)) return 'skill';
            // 1) 卡自己的类型词表 —— 只看类型，不再用名字去套（名字会把书判成食物）
            var words = pack && pack.slots;
            if (words) {
                for (var a = 0; a < SLOT_KEYS.length; a++) {
                    var list = words[SLOT_KEYS[a]] || [];
                    for (var b = 0; b < list.length; b++) {
                        if (list[b] && type.indexOf(list[b]) >= 0) return SLOT_KEYS[a];
                    }
                }
            }
            // 2) 通用直映：书籍 / 其它 / 杂物 / 材料 …
            for (var d = 0; d < TYPE_DIRECT.length; d++) {
                if (TYPE_DIRECT[d].re.test(type)) return TYPE_DIRECT[d].slot;
            }
            // 3) 细类正则（单手剑 / 重甲 / 戒指）
            for (var i = 0; i < SLOT_RULES.length; i++) {
                if (SLOT_RULES[i].re.test(type)) return SLOT_RULES[i].slot;
            }
            // 4) 认不出的类型原词：保留为「其它」，绝不退到标签 / 名字
            return 'other';
        }

        // 只有类型为空时，才允许用标签 / 名字兜底
        var tg = fld(item, TAG_KEYS, null);
        var tagText = '';
        if (Array.isArray(tg)) tagText = tg.join(' ');
        else if (tg && typeof tg === 'object') tagText = Object.keys(tg).join(' ');
        else if (tg != null) tagText = String(tg);
        if (tagText) {
            for (var t = 0; t < SLOT_RULES.length; t++) {
                if (SLOT_RULES[t].re.test(tagText)) return SLOT_RULES[t].slot;
            }
        }

        var name = String(fld(item, NAME_KEYS, '') || '');
        for (var j = 0; j < SLOT_RULES.length; j++) {
            if (SLOT_RULES[j].re.test(name)) return SLOT_RULES[j].slot;
        }
        return bucket === 'equip' ? 'trinket' : 'other';
    }

    /* ============================ 三、确定性随机 ============================ */

    // FNV-1a：字符串 → 32 位种子
    function hash32(str) {
        var h = 0x811c9dc5;
        for (var i = 0; i < str.length; i++) {
            h ^= str.charCodeAt(i);
            h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
        }
        return h >>> 0;
    }

    // mulberry32：种子 → [0,1)
    function rngFrom(seed) {
        var a = seed >>> 0;
        return function () {
            a = (a + 0x6D2B79F5) >>> 0;
            var t = a;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    function pick(rng, arr) { return arr[Math.floor(rng() * arr.length)]; }
    function intIn(rng, lo, hi) { return lo + Math.floor(rng() * (hi - lo + 1)); }

    /* ============================ 四、词条池 ============================ */

    /*
     * 词缀数值一律来自 `docs/战斗词条表.md` v1.10 的 61 条（经 lexicon_pick 抽取）。
     * 旧 CHECK_RANGES / FLAT_RANGES / EFFECT_POOL 已按用户要求删除 —— 那是废案，
     * 数值与词条口径都和 v1.10 对不上。
     */

    var DEFAULT_ATTRS = ['力量', '敏捷', '体质', '智力', '精神'];

    /**
     * 品质 → 1–6 等级（抽取器用）。
     * 标准六档直接查；自定义品质（宝品/仙品/紫…）按 tiers 里的 grade 推算：
     *   grade 是「特效档 0-4」，对应 稀有=1 … 神话=4，所以 level = grade + 2；
     *   普通/优良单列，避免被算成 2 级以上。
     */
    function qualityLevelOf(q, pack) {
        var names = ['普通', '优良', '稀有', '史诗', '传说', '神话'];
        var s = String(q == null ? '' : q).trim();
        // 先过卡的别名表（「蓝」→「宝品」、「紫」→「仙品」）
        var alias = (pack && pack.qualityAlias) || {};
        if (alias[s]) s = String(alias[s]);
        var i = names.indexOf(s);
        if (i >= 0) return i + 1;
        if (s === '唯一') return 6;
        if (s === '精良') return 2;
        if (s === '传奇') return 5;
        var n = Number(q);
        if (isFinite(n) && n >= 1 && n <= 6) return Math.floor(n);
        var tiers = (pack && pack.qualities && pack.qualities.length) ? pack.qualities : QUALITY_TIERS;
        for (var k = 0; k < tiers.length; k++) {
            var t = tiers[k] || {};
            var nm = String(t.name || t.名称 || '');
            if (!nm) continue;
            if (nm !== s && nm.indexOf(s) < 0 && s.indexOf(nm) < 0) continue;
            if (nm === '普通') return 1;
            if (nm === '优良') return 2;
            var g = Number(t.grade);
            return isFinite(g) ? Math.min(6, Math.max(1, g + 2)) : Math.min(6, k + 1);
        }
        return 1;
    }

    /** 抽词缀（新口径：61 条词条库）。material 不写战斗词条。 */
    function pickMods(rng, quality, slot, count, pack, traits) {
        return pickLexicon({
            quality: qualityLevelOf(quality, pack), slot: slot, count: count,
            rng: rng, mode: 'mod', hint: attrHint(traits),
        });
    }

    // 战斗特效：同样来自 61 条词条库，稀有起才有（由 tier.effects 控制条数）。


    /* ============================ 五、基础值 ============================ */

    // ===== 以下是《核心数值总表》的原文区间，不是估算 =====
    // 装备值(单件攻/防)：普 5-25 | 优 45-85 | 稀 120-180 | 史 220-450 | 传 600-1100 | 神 1400-2500
    var EQUIP_VALUE = {
        '普通': [5, 25], '优良': [45, 85], '稀有': [120, 180],
        '史诗': [220, 450], '传说': [600, 1100], '神话': [1400, 2500]
    };
    // 攻击技威力：普 50-100 | 优 120-200 | 稀 250-600 | 史 800-1500 | 传 2000-4000 | 神 5000-8000
    var SKILL_POWER = {
        '普通': [50, 100], '优良': [120, 200], '稀有': [250, 600],
        '史诗': [800, 1500], '传说': [2000, 4000], '神话': [5000, 8000]
    };
    // 技能消耗(MP/SP)：普 10-100 | 优 50-500 | 稀 200-1000 | 史 800-4000 | 传 2400-10000 | 神 7200-25000
    var SKILL_COST = {
        '普通': [10, 100], '优良': [50, 500], '稀有': [200, 1000],
        '史诗': [800, 4000], '传说': [2400, 10000], '神话': [7200, 25000]
    };
    // 装备是否附带资源上限。
    // 命定体系：护甲给的是「防御」，走百分比减伤（伤害 × 防御/(防御+2000)）；
    //           检定是掷骰加值，与 HP/MP/SP 无关。所以默认全 0。
    // 若某张卡确实有「装备 +生命上限」的设定，在 pack.bonusRatio 里配。
    var BONUS_RATIO = {
        armor: { hpPerDef: 0 },
        trinket: { mpPerCheck: 0 }
    };
    // 战斗层级系数：一 2.0 | 二 2.8 | 三 4.0 | 四 8.0 | 五 15 | 六 35 | 七 80
    var TIER_COEF = [2.0, 2.8, 4.0, 8.0, 15.0, 35.0, 80.0];

    // 层级/等级对照：一层=1-4，二层=5-8，三层=9-12，四层=13-16，五层=17-20，六层=21-24，七层=25
    function tierIndexByLevel(level) {
        var lv = Math.max(1, Math.min(25, Number(level) || 1));
        return Math.min(6, Math.floor((lv - 1) / 4));
    }
    function tierCoefByLevel(level, pack) {
        var table = (pack && pack.tierCoef) || TIER_COEF;
        return table[tierIndexByLevel(level)] || table[table.length - 1];
    }
    function tierCoefByName(name, pack) {
        var table = (pack && pack.tierCoef) || TIER_COEF;
        var m = String(name || '').match(/^\s*第?([一二三四五六七])层/);
        var map = { 一: 0, 二: 1, 三: 2, 四: 3, 五: 4, 六: 5, 七: 6 };
        return m && map[m[1]] !== undefined ? table[map[m[1]]] : null;
    }

    /**
     * 在品质区间内按比例取值。
     * ratio 为空 = 原来的全区间随机（AI 凭空给物品时用）；
     * ratio 有值 = 生产制作按「成功 40-60% / 精益求精 90%+」定位。
     * 加 ±4% 抖动，免得同一档的所有产物数值一模一样。
     */
    function pickByRatio(rng, lo, hi, ratio) {
        if (ratio === null || ratio === undefined || !isFinite(ratio)) return intIn(rng, lo, hi);
        var r = Math.max(0, Math.min(1, ratio + (rng() - 0.5) * 0.08));
        if (hi <= lo) return Math.round(lo);
        return Math.round(lo + (hi - lo) * r);
    }

    /**
     * 把全角数字/加号/减号/逗号归一成半角，供基础数值解析使用。
     * 例：［ＨＰ：＋３，８００］ → ［HP：+3,800］（字母/方括号/冒号不用转换，正则两种都认）。
     */
    function normalizeBaseText(s) {
        return String(s == null ? '' : s).replace(/[０-９]/g, function (ch) {
            return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0);
        }).replace(/＋/g, '+').replace(/[－−﹣]/g, '-').replace(/[，]/g, ',');
    }

    /**
     * 收集「效果」类字段里的文本行。
     * 新协议装备把基础值写在 效果 行（如 ［攻击：320］［防御：300］［HP：+1750］），
     * 兼容 效果 / 效果行 / effect / effects / effectText（字符串、数组、对象）。
     */
    function effectBaseLinesOf(item) {
        if (!item || typeof item !== 'object') return [];
        var texts = [];
        function add(v, depth) {
            if (v === undefined || v === null || depth > 4) return;
            if (typeof v === 'string') { texts.push(v); return; }
            if (Array.isArray(v)) {
                for (var i = 0; i < v.length; i++) add(v[i], depth + 1);
                return;
            }
            if (typeof v === 'object') {
                var ks = Object.keys(v);
                for (var j = 0; j < ks.length; j++) {
                    var x = v[ks[j]];
                    if (typeof x === 'string' || typeof x === 'number') texts.push(ks[j] + '：' + x);
                    else add(x, depth + 1);
                }
            }
        }
        var keys = ['效果', '效果行', 'effect', 'effects', 'effectText'];
        for (var k = 0; k < keys.length; k++) {
            if (Object.prototype.hasOwnProperty.call(item, keys[k])) add(item[keys[k]], 0);
        }
        var lines = [];
        for (var a = 0; a < texts.length; a++) {
            var parts = String(texts[a]).replace(/\\n/g, '\n').split(/\r?\n|；|;/);
            for (var b = 0; b < parts.length; b++) {
                var s = parts[b].trim();
                if (s) lines.push(s);
            }
        }
        return lines;
    }

    /**
     * 卡面已经写死的数值。
     *
     * 老卡（以及还没注入新协议的卡）把数值写在「标签」里，例如
     *   { 类型: '武器', 标签: ['单手剑', '攻击: 160'] }
     * 以前 forge() 完全忽略它，按品质区间随机出 157，于是状态栏和战斗
     * 都用错数。新协议把基础值写在「效果」行（不再留旧词缀），例如
     *   { 品质: '稀有', 类型: '单手剑', 标签: ['［力量］'], 效果: ['［攻击：160］'], 元素: 'Ⅲ火 …' }
     * 这里只认**明确的数值字段/标签/效果行**，不去描述里猜——
     * 「夜间附带 180 点伤害」是效果，不是基础攻击。
     *
     * @returns {{atk?:number, def?:number, power?:number, cost?:number, hp?:number, mp?:number, sp?:number, check?:number}|null}
     */
    function cardBaseOf(item, slot) {
        if (!item || typeof item !== 'object') return null;
        var rawTags = fld(item, ['标签', 'tags', 'label', 'labels'], null);
        var tags = [];
        (Array.isArray(rawTags) ? rawTags : (rawTags == null ? [] : [rawTags])).forEach(function (t) {
            if (t == null) return;
            if (typeof t === 'object') Object.keys(t).forEach(function (k) { if (t[k]) tags.push(k); });
            else tags.push(normalizeBaseText(t));
        });
        var effectLines = effectBaseLinesOf(item).map(normalizeBaseText);

        function num(v) {
            if (v === undefined || v === null) return null;
            var s = normalizeBaseText(v).replace(/[,\s]/g, '');
            if (s === '') return null;
            var n = Number(s);
            return isFinite(n) ? n : null;
        }
        function direct(keys) {
            for (var i = 0; i < keys.length; i++) {
                var n = num(item[keys[i]]);
                if (n !== null) return n;
            }
            return null;
        }
        function fromTags(re) {
            for (var i = 0; i < tags.length; i++) {
                var m = tags[i].match(re);
                if (m) {
                    var n = num(m[1]);
                    if (n !== null) return n;
                }
            }
            return null;
        }
        // 效果行只认「［键：数值］」这种带冒号/括号边界的基础条目，
        // 不把叙事句里的“攻击”“造成 180 点伤害”误当基础值。
        var NUM = '([+-]?\\s*[0-9]+(?:\\.[0-9]+)?)';
        var START = '(?:^|[［\\[【；;，,、\\s])';
        var END = '(?=\\s*(?:[］\\]】]|$|[；;，,、]))';
        function fxRe(body, flags) {
            return new RegExp(START + body + '\\s*[:：]\\s*' + NUM + END, flags || '');
        }
        function fromEffects(re) {
            for (var i = 0; i < effectLines.length; i++) {
                var m = effectLines[i].match(re);
                if (m) {
                    var n = num(m[1]);
                    if (n !== null) return n;
                }
            }
            return null;
        }
        var TAG_NUM = '([+-]?\\s*[0-9]+(?:\\.[0-9]+)?)';
        var RE_ATK_TAG = new RegExp('攻击(?:力)?\\s*[:：]?\\s*' + TAG_NUM);
        var RE_DEF_TAG = new RegExp('防御(?:力)?\\s*[:：]?\\s*' + TAG_NUM);
        var RE_HP_TAG = new RegExp('(?:HP|生命(?:值)?)\\s*[:：+]?\\s*' + TAG_NUM, 'i');
        var RE_MP_TAG = new RegExp('(?:MP|法力(?:值)?)\\s*[:：+]?\\s*' + TAG_NUM, 'i');
        var RE_SP_TAG = new RegExp('(?:SP|体力(?:值)?)\\s*[:：+]?\\s*' + TAG_NUM, 'i');
        var RE_CHECK_TAG = new RegExp('(?:检定加值|检定|check)\\s*[:：+]?\\s*' + TAG_NUM, 'i');
        var RE_ATK_FX = fxRe('攻击(?:力)?');
        var RE_DEF_FX = fxRe('防御(?:力)?');
        var RE_HP_FX = fxRe('(?:HP|生命(?:值)?)', 'i');
        var RE_MP_FX = fxRe('(?:MP|法力(?:值)?)', 'i');
        var RE_SP_FX = fxRe('(?:SP|体力(?:值)?)', 'i');
        // 「X检定：+N」的 X 在「检定」前面，不要求边界（精神检定：+3 也认）。
        var RE_CHECK_FX = new RegExp('(?:检定加值|检定|check)\\s*[:：]?\\s*' + NUM + END, 'i');
        var RE_POWER_TAG = new RegExp('威力\\s*[:：]?\\s*' + TAG_NUM);
        var RE_COST_TAG = new RegExp('消耗\\s*[:：]?\\s*' + TAG_NUM);
        var RE_POWER_FX = fxRe('威力');
        var RE_COST_FX = fxRe('消耗');

        if (slot === 'weapon') {
            var atk = direct(['攻击', '攻击力', '基础攻击', '基础攻击力', 'atk', 'ATK']);
            if (atk === null) atk = fromTags(RE_ATK_TAG);
            if (atk === null) atk = fromEffects(RE_ATK_FX);
            return atk === null ? null : { atk: atk };
        }
        if (slot === 'armor') {
            var def = direct(['防御', '防御力', '护甲', 'def', 'DEF']);
            if (def === null) def = fromTags(RE_DEF_TAG);
            if (def === null) def = fromEffects(RE_DEF_FX);
            var hp = direct(['HP', '生命', '生命值', 'hp']);
            if (hp === null) hp = fromTags(RE_HP_TAG);
            if (hp === null) hp = fromEffects(RE_HP_FX);
            var mp = direct(['MP', '法力', '法力值', 'mp']);
            if (mp === null) mp = fromTags(RE_MP_TAG);
            if (mp === null) mp = fromEffects(RE_MP_FX);
            var sp = direct(['SP', '体力', '体力值', 'sp']);
            if (sp === null) sp = fromTags(RE_SP_TAG);
            if (sp === null) sp = fromEffects(RE_SP_FX);
            if (def === null && hp === null && mp === null && sp === null) return null;
            var out = {};
            if (def !== null) out.def = def;
            if (hp !== null) out.hp = hp;
            if (mp !== null) out.mp = mp;
            if (sp !== null) out.sp = sp;
            return out;
        }
        if (slot === 'skill') {
            var power = direct(['威力', '技能威力', 'power', 'POWER']);
            if (power === null) power = fromTags(RE_POWER_TAG);
            if (power === null) power = fromEffects(RE_POWER_FX);
            var cost = direct(['消耗', '消耗值', 'cost', 'COST']);
            if (cost === null) cost = fromTags(RE_COST_TAG);
            if (cost === null) cost = fromEffects(RE_COST_FX);
            if (power === null && cost === null) return null;
            var out2 = {};
            if (power !== null) out2.power = power;
            if (cost !== null) out2.cost = cost;
            return out2;
        }
        if (slot === 'trinket') {
            var check = direct(['检定', '检定加值', 'check', 'CHECK']);
            if (check === null) check = fromTags(RE_CHECK_TAG);
            if (check === null) check = fromEffects(RE_CHECK_FX);
            return check === null ? null : { check: check };
        }
        return null;
    }

    /**
     * 卡面写死的基础资源（防具 HP/MP/SP 三选一）→ 记录上的 bonus。
     * 快照（item_link view）与 derive / recalcExtra 都只认这份 bonus。
     */
    function bonusFromBase(base) {
        if (!base) return null;
        var out = null;
        if (base.hp != null) { out = out || {}; out.hp = base.hp; }
        if (base.mp != null) { out = out || {}; out.mp = base.mp; }
        if (base.sp != null) { out = out || {}; out.sp = base.sp; }
        return out;
    }

    function baseFor(rng, slot, tierName, pack, ratio) {
        pack = pack || defaultPack();
        var EV = pack.equipValue || EQUIP_VALUE;
        var SP = pack.skillPower || SKILL_POWER;
        var SC = pack.skillCost || SKILL_COST;
        var first = (pack.qualities && pack.qualities[0] && pack.qualities[0].name) || '普通';
        var v = EV[tierName] || EV[first] || [5, 25];

        if (slot === 'weapon') return { atk: pickByRatio(rng, v[0], v[1], ratio) };
        if (slot === 'armor') return { def: pickByRatio(rng, v[0], v[1], ratio) };
        if (slot === 'trinket') {
            // 饰品不给攻防：转成检定加值（约装备值的 1/60，与 +1~+2 的检定尺度对齐）
            return { check: Math.max(1, Math.round(v[0] / 60)) };
        }
        if (slot === 'skill') {
            var p = SP[tierName] || SP[first] || [50, 100];
            var c = SC[tierName] || SC[first] || [10, 100];
            return { power: pickByRatio(rng, p[0], p[1], ratio), cost: intIn(rng, c[0], c[1]) };
        }
        return null; // 消耗品 / 材料：效果在 itemSheet 里，不预设数值
    }

    /**
     * 世界规则包：插件 AI 初始化时产出的那一份，决定「这张卡怎么算」。
     * 缺省值就是命定之诗 v4.3 的《核心数值总表》——换卡时整套替换即可。
     */
    function defaultPack() {
        return {
            id: 'poem-of-destiny/4.3',
            qualities: QUALITY_TIERS,
            qualityAlias: {},
            equipValue: EQUIP_VALUE,
            skillPower: SKILL_POWER,
            skillCost: SKILL_COST,
            tierCoef: TIER_COEF,
            bonusRatio: BONUS_RATIO,
            levelsPerTier: 4,
            // 成长规则（v1.2）：经验只能从这里来。内置值对应「击杀给经验」的通用刻度，
            // 换卡后由世界规则解析任务覆盖。
            progression: {
                expSource: '击败敌人',
                expPerLevel: 20,
                levelGapBonus: 0.1,
                perLevelNeed: 100,
                maxLevel: 99,
                pointsPerLevel: 3,
            },
            attrs: DEFAULT_ATTRS,
            // 语义槽 → 五维固定词。命定西幻模板写死这一层；以后模板替换时由模板提供。
            attrRoles: { str: '力量', agi: '敏捷', con: '体质', int: '智力', spi: '精神' },
            slots: {
                weapon: ['剑', '刀', '斧', '锤', '枪', '矛', '戟', '弓', '弩', '杖', '棍', '鞭', '匕', '刃', '拳套', '法器', '符'],
                armor: ['甲', '衣', '袍', '服', '靴', '鞋', '盔', '帽', '盾', '护腕', '披风', '斗篷'],
                trinket: ['戒', '项链', '吊坠', '护符', '镯', '环', '徽章', '印记', '冠'],
                consumable: ['药', '丹', '剂', '卷轴', '炸弹'],
                material: ['矿', '草', '皮', '骨', '木', '石', '晶', '尘', '丝', '锭', '核']
            },
            world: { genre: '西幻', powerSystem: '生命层级', evidence: '' },
            // 评级表：与 src/combat-keeper.js 的 GRADE_TABLE 逐条一致（{min, rate, word} → {min, mult, label}）。
            // 这张表是固定规则，不再由角色卡解析覆盖。
            // 低于最后一档（min=4）一律失手，等于 rate 0、word「失手」。
            damageModel: {
                kind: 'attr_scale', attrMultiplier: 10, defenseK: 2000,
                rating: [
                    { min: 30, mult: 2.0, label: '暴击' },
                    { min: 25, mult: 1.6, label: '重击' },
                    { min: 20, mult: 1.3, label: '命中' },
                    { min: 11, mult: 1.0, label: '命中' },
                    { min: 8, mult: 0.8, label: '擦伤' },
                    { min: 4, mult: 0.3, label: '擦伤' },
                ],
            }
        };
    }

    /* ============================ 六、锻造 ============================ */

    /**
     * @param {object} item   卡里的物品条目
     * @param {string} bucket 'bag' | 'equip' | 'skill'
     * @param {string} salt   世界/存档盐，换卡不串味
     * @param {object} [pack] 世界规则包
     * @param {object} [opts] { ratio:0-1, slot:'weapon'|... }
     *        ratio 由生产内核给（成功 40-60% / 精益求精 90%+）；
     *        slot 用于「锻造出来的东西名字不像剑」时强制归位。
     */
    /**
     * 按品质上限抽状态类词条（新口径：61 条库）。
     * 旧版按 grade 权重抽 EFFECT_POOL，那套 id（burn/stun/silence…）引擎根本不结算，已删。
     */
    function pickEffects(rng, quality, count, slot, pack, traits) {
        return pickLexicon({
            quality: qualityLevelOf(quality, pack),
            slot: slot || 'skill',
            count: count,
            rng: rng,
            mode: 'effect',
            hint: attrHint(traits),
        });
    }

    /*
     * 制作产物的定型表。
     * 生产系统按「本次掷骰的成色（ratio）」定值，而 reconcile 是按名字哈希重算的，
     * 两者会打架：做成攻 176，装上去变 150。所以制作成功时把成品快照登记在这里，
     * forge 优先命中它 —— 换槽位（背包→装备）、重开存档都还是那一件。
     * 键 = 名称|品质|槽位（与 forge 的确定性种子同口径）。
     */
    var CRAFTED = {};

    function craftedKey(name, quality, slot) {
        return [String(name || ''), String(quality || ''), String(slot || '')].join('|');
    }

    /** 登记一件制作产物（幂等：同名同品质同槽位以后写覆盖前写）。 */
    function registerCrafted(rec) {
        if (!rec || !rec.name || rec.base === undefined) return null;
        var key = craftedKey(rec.name, rec.quality, rec.slot);
        CRAFTED[key] = {
            name: rec.name, slot: rec.slot, quality: rec.quality,
            base: rec.base ? JSON.parse(JSON.stringify(rec.base)) : null,
            bonus: rec.bonus ? JSON.parse(JSON.stringify(rec.bonus)) : null,
            mods: JSON.parse(JSON.stringify(rec.mods || [])),
            effects: JSON.parse(JSON.stringify(rec.effects || [])),
            parsed: rec.parsed !== false
        };
        return CRAFTED[key];
    }

    function forgetCrafted() { CRAFTED = {}; }

    /** 效果 → 可读文本（对象 {名:文本} / 数组 / 字符串 都认）。 */
    function effectTextOf(item) {
        var eff = fld(item, EFFECT_KEYS, null);
        if (!eff) return '';
        if (typeof eff === 'string') return eff;
        if (Array.isArray(eff)) {
            return eff.map(function (x) {
                if (typeof x === 'string') return x;
                return (x && (x.text || x.name || x.desc)) || '';
            }).filter(Boolean).join('；');
        }
        if (typeof eff === 'object') {
            return Object.keys(eff).map(function (k) { return k + '：' + eff[k]; }).join('；');
        }
        return String(eff);
    }

    /**
     * 原样快照：卡里写了什么就存什么。
     * 为什么要留全量：字段别名总会有漏的（今天漏「制作域」，明天可能漏「耐久」），
     * 只要原文在，后面补解析就不用重新读卡；反过来说，丢了就永远补不回来。
     */
    function snapshotFields(item) {
        var out = {};
        Object.keys(item || {}).forEach(function (k) {
            if (k.charAt(0) === '_') return;
            var v = item[k];
            if (v === null || typeof v !== 'object') { out[k] = v; return; }
            try { out[k] = JSON.parse(JSON.stringify(v)); } catch (_) { out[k] = String(v); }
        });
        return out;
    }

    /** 品质原词（别名卡也认：品质/稀有度/品阶/rarity…）。 */
    function qualityOf(item) {
        var q = fld(item, QUALITY_KEYS, '');
        return String(q == null ? '' : q) || '普通';
    }

    /**
     * 从背包扣掉 n 件（兼容数组容器与「数目/count/qty」等数量别名）。
     * 生产系统专用：以前 craft_link 自己写 `item['数量'] -= n` + `delete bag[名]`，
     * 数组背包下 delete 删的是归一化 map 的键、原数组没动 → 材料扣不掉。
     */
    function consumeFromBag(buckets, name, n) {
        var bag = buckets && buckets.bag;
        if (!bag) return { ok: false, reason: 'no-bag' };
        var key = null;
        if (Object.prototype.hasOwnProperty.call(bag, name)) key = name;
        else {
            var keys = Object.keys(bag);
            for (var i = 0; i < keys.length; i++) {
                if (String(fld(bag[keys[i]], NAME_KEYS, '') || '') === name) { key = keys[i]; break; }
            }
        }
        if (key == null) return { ok: false, reason: 'not-in-bag', name: name };
        var take = Math.max(1, Number(n) || 1);
        var have = countOf(bag[key]);
        var left = have - take;
        if (left <= 0) removeFromBucket(bag, key);
        else setFld(bag[key], COUNT_KEYS, left);
        return { ok: true, left: Math.max(0, left), key: key, had: have };
    }

    /** 往背包加 n 件（数组 push / map 赋值，同名则累加数量）。 */
    function addToBag(buckets, name, fields, count) {
        var bag = buckets && buckets.bag;
        if (!bag || !name) return { ok: false, reason: 'no-bag' };
        var n = Math.max(1, Number(count) || 1);
        if (Object.prototype.hasOwnProperty.call(bag, name)) {
            setFld(bag[name], COUNT_KEYS, countOf(bag[name]) + n);
            return { ok: true, merged: true };
        }
        var item = Object.assign({}, fields || {});
        item['名称'] = name;
        setFld(item, COUNT_KEYS, n);
        addToBucket(bag, name, item);
        return { ok: true, added: true };
    }

    function forge(item, bucket, salt, pack, opts) {
        opts = opts || {};
        var name = String(fld(item, NAME_KEYS, '') || '').trim();
        var quality = String(fld(item, QUALITY_KEYS, '') || '').trim();
        var slot = opts.slot || slotOf(item, bucket, pack);
        // 生产 / 战利品只出「品质原型」：不掷基础值、不抽词条、不抽特效，
        // 具体数值与描述交给正文 AI 补全，再由 parse 反查。
        // 直接调用 forge 的老测试仍可显式 random:true 保留随机行为。
        var allowRandom = opts.random !== false;
        var prototypeOnly = opts.prototypeOnly === true || !allowRandom;

        // 制作过的：直接还原那件成品（跨槽位一致，重开存档一致）
        var made = CRAFTED[craftedKey(name, quality, slot)];
        if (made) {
            return Object.assign({}, JSON.parse(JSON.stringify(made)), {
                unique: false,
                raw: String(fld(item, EFFECT_KEYS, null) ? JSON.stringify(fld(item, EFFECT_KEYS, null)) : ''),
                effectText: effectTextOf(item),
                fields: snapshotFields(item),
                fromCraft: true
            });
        }

        var tier = tierOf(quality, pack);
        // 协议反查：正文 AI 按协议写的效果行，优先于随机抽词条。
        var parsedProtocol = parseItemProtocol(item, opts.lexicon);
        var hasProtocol = parsedProtocol.lex.length > 0;

        // 「其它」类（书籍 / 杂物 / 奇物 / 剧情物品）不参与战斗：
        // 原样保留卡内信息，不生成战斗数值、不抽词条。
        // 否则一本书会凭空长出「固定伤害 +62」——正是玩家看到的「和描述对不上」。
        if (slot === 'other') {
            return {
                name: name, slot: slot, quality: quality, unique: !tier,
                type: String(fld(item, TYPE_KEYS, '') || ''),
                tags: Array.isArray(fld(item, TAG_KEYS, null)) ? fld(item, TAG_KEYS, []).slice() : [],
                desc: String(fld(item, DESC_KEYS, '') || ''),
                effectText: effectTextOf(item),
                fields: snapshotFields(item),
                base: null, bonus: null, mods: [], effects: [], lex: [],
                parsed: false,
                prototype: true,
            };
        }

        // 「唯一」不走随机表：原样保留，战斗时按同 grade 中位数兜底。
        // 但卡面已经写死的数值仍然优先——唯一装备也常有「攻击: 999」。
        if (!tier) {
            var uniqueBase = cardBaseOf(item, slot);
            var uniqueBonus = bonusFromBase(uniqueBase);
            if (hasProtocol) {
                return {
                    name: name, slot: slot, quality: quality, unique: true,
                    type: String(fld(item, TYPE_KEYS, '') || ''),
                    tags: Array.isArray(fld(item, TAG_KEYS, null)) ? fld(item, TAG_KEYS, []).slice() : [],
                    desc: String(fld(item, DESC_KEYS, '') || ''),
                    effectText: effectTextOf(item),
                    fields: snapshotFields(item),
                    base: uniqueBase || null,
                    bonus: uniqueBonus,
                    mods: parsedProtocol.mods,
                    effects: parsedProtocol.effects,
                    lex: parsedProtocol.lex,
                    issues: parsedProtocol.issues,
                    validation: parsedProtocol.validation,
                    businessIssues: parsedProtocol.businessIssues,
                    businessOk: parsedProtocol.businessOk,
                    raw: String(fld(item, EFFECT_KEYS, null) ? JSON.stringify(fld(item, EFFECT_KEYS, null)) : ''),
                    parsed: true,
                    prototype: !uniqueBase,
                };
            }
            if (!uniqueBase && prototypeOnly) {
                return {
                    name: name, slot: slot, quality: quality, unique: true,
                    type: String(fld(item, TYPE_KEYS, '') || ''),
                    tags: Array.isArray(fld(item, TAG_KEYS, null)) ? fld(item, TAG_KEYS, []).slice() : [],
                    desc: String(fld(item, DESC_KEYS, '') || ''),
                    effectText: effectTextOf(item),
                    fields: snapshotFields(item),
                    base: null, bonus: null, mods: [], effects: [], lex: [],
                    raw: String(fld(item, EFFECT_KEYS, null) ? JSON.stringify(fld(item, EFFECT_KEYS, null)) : ''),
                    parsed: false,
                    prototype: true,
                };
            }
            return {
                name: name, slot: slot, quality: quality, unique: true,
                type: String(fld(item, TYPE_KEYS, '') || ''),
                tags: Array.isArray(fld(item, TAG_KEYS, null)) ? fld(item, TAG_KEYS, []).slice() : [],
                desc: String(fld(item, DESC_KEYS, '') || ''),
                effectText: effectTextOf(item),
                fields: snapshotFields(item),
                base: uniqueBase || null, bonus: uniqueBonus, mods: [], effects: [], lex: [], raw: String(fld(item, EFFECT_KEYS, null) ? JSON.stringify(fld(item, EFFECT_KEYS, null)) : ''),
                parsed: !!uniqueBase,
                prototype: !uniqueBase,
            };
        }

        // 卡面数值优先；卡里没写才按品质区间随机。
        var cardBase = cardBaseOf(item, slot);
        if (!cardBase && !hasProtocol && prototypeOnly) {
            return {
                name: name, slot: slot, quality: quality, unique: false,
                type: String(fld(item, TYPE_KEYS, '') || ''),
                tags: Array.isArray(fld(item, TAG_KEYS, null)) ? fld(item, TAG_KEYS, []).slice() : [],
                desc: String(fld(item, DESC_KEYS, '') || ''),
                effectText: effectTextOf(item),
                fields: snapshotFields(item),
                base: null, bonus: null, mods: [], effects: [], lex: [],
                parsed: false,
                prototype: true,
            };
        }

        var rng = rngFrom(hash32([salt || '', name, quality, slot].join('|')));
        var base = cardBase || (prototypeOnly ? null : baseFor(rng, slot, tier.name, pack, opts.ratio));
        var bonus = bonusFromBase(cardBase);
        if (!bonus) {
            var BR = (pack && pack.bonusRatio) || BONUS_RATIO;
            if (base && slot === 'armor' && base.def && BR.armor.hpPerDef > 0) {
                bonus = { hp: Math.round(base.def * BR.armor.hpPerDef) };
            } else if (base && slot === 'trinket' && base.check && BR.trinket.mpPerCheck > 0) {
                bonus = { mp: Math.round(base.check * BR.trinket.mpPerCheck) };
            }
        }
        var out = {
            name: name, slot: slot, quality: quality, unique: false,
            // 卡里写的东西要留着：类型/标签/描述以前全丢，
            // 结果 UI 上只剩品质与随机词条，玩家看不到「这是什么、有什么用」。
            type: String(fld(item, TYPE_KEYS, '') || ''),
            tags: Array.isArray(fld(item, TAG_KEYS, null)) ? fld(item, TAG_KEYS, []).slice() : [],
            desc: String(fld(item, DESC_KEYS, '') || ''),
            effectText: effectTextOf(item),
            fields: snapshotFields(item),
            base: base,
            bonus: bonus,
            mods: [],
            effects: [],
            lex: [],
            parsed: true,
            prototype: false
        };

        // 正文 AI 按协议写好了：直接用反查结果，不再随机抽词条。
        if (hasProtocol) {
            out.mods = parsedProtocol.mods;
            out.effects = parsedProtocol.effects;
            out.lex = parsedProtocol.lex;
            out.issues = parsedProtocol.issues;
            out.validation = parsedProtocol.validation;
            out.businessIssues = parsedProtocol.businessIssues;
            out.businessOk = parsedProtocol.businessOk;
            out.parsed = true;
            out.prototype = !base;
            return out;
        }
        // 原型模式：卡面有基础值就保留，但没有协议词条时不再随机补词条/特效。
        if (prototypeOnly) {
            out.prototype = !base;
            out.parsed = !!base;
            return out;
        }

        // 词条：一律从 61 条库抽（普通/优良池小是设定，不是 bug）。
        // 材料/半成品不写战斗词条（卡：只写 DC 修正与材料特性）。
        var isMaterial = slot === 'material';
        var lexSlot = slot === 'trinket' ? 'accessory' : slot;
        // 词缀总预算 = 协议第 2 节（基础条目也占名额）
        //   武器 L−1 ｜ 防具 L−2 ｜ 饰品 L−1 ｜ 技能 L ｜ 道具 L
        var qLv = qualityLevelOf(quality, pack);
        var budget = lexSlot === 'armor' ? Math.max(0, qLv - 2)
            : (lexSlot === 'trinket' || lexSlot === 'accessory') ? Math.max(0, qLv - 1)
            : (lexSlot === 'skill' || lexSlot === 'item' || lexSlot === 'consumable') ? qLv
            : Math.max(0, qLv - 1);
        var effWant = isMaterial ? 0 : Math.min(tier.effects || 0, budget);
        var modWant = isMaterial ? 0 : Math.max(0, budget - effWant);

        var modsPicked = pickMods(rng, quality, lexSlot, modWant, pack, opts && opts.traits);
        var effPicked = effWant > 0 ? pickEffects(rng, quality, effWant, lexSlot, pack, opts && opts.traits) : [];

        out.mods = modsPicked.map(function (m) {
            return { id: 'lex.' + m.id, lexId: m.id, lv: m.lv, text: m.text, value: m.value, scope: 'lex' };
        });
        out.effects = effPicked.map(function (e) {
            return { id: e.id, lexId: e.id, lv: e.lv, name: e.name, text: e.text, grade: tier.grade };
        });
        // 战斗唯一入口：引擎只读这一份
        // 装备属性词条的 value 可能是品质表绝对值（不是等级查表值），必须带进战斗。
        out.lex = modsPicked.concat(effPicked).map(function (p) {
            var x = { id: p.id, lv: p.lv };
            if (p.value != null && isFinite(Number(p.value))) x.value = Number(p.value);
            return x;
        });

        return out;
    }

    /* ============================ 七、快照差异 ============================ */

    // 字段别名：不为某一张卡写死；按顺序取第一个存在的
    var BUCKETS = [
        { key: 'bag', labels: ['背包', '行囊', '物品', '物品栏', '储物袋', '次元袋', 'inventory', 'items', 'bag'] },
        { key: 'equip', labels: ['装备', '装备栏', '穿戴', 'equipment', 'equips', 'gear'] },
        { key: 'skill', labels: ['技能', '技能栏', '功法', '法术', '术法', 'abilities', 'skills', 'skill'] }
    ];
    var HERO_KEYS = ['主角', '角色', '玩家', '我', 'player', 'character', 'protagonist'];

    /*
     * 字段别名表。
     * 卡的作者不同，同一个概念可能写成「名称/名字/物品名」「品质/稀有度/品阶」
     * 「数量/数目/count」。以前只认第一种，换一张英文卡或另一种写法就整条读空，
     * 而且**不报错**——最坏的一种失效方式。
     */
    var NAME_KEYS = ['名称', '名字', '物品名', '装备名', '技能名', 'name', 'title'];
    var QUALITY_KEYS = ['品质', '品质等级', '稀有度', '品阶', '品级', 'quality', 'rarity', 'tier', 'grade'];
    var TYPE_KEYS = ['类型', '类别', '分类', '部位', 'type', 'category', 'kind'];
    var COUNT_KEYS = ['数量', '数目', '个数', 'count', 'qty', 'quantity'];
    var DESC_KEYS = ['描述', '介绍', '简介', '说明', 'desc', 'description', 'flavor'];
    var EFFECT_KEYS = ['效果', '效果行', 'effect', 'effects', 'effectText'];
    var TAG_KEYS = ['标签', 'tags', 'label', 'labels'];

    function pick(obj, labels) {
        for (var i = 0; i < labels.length; i++) {
            if (obj && Object.prototype.hasOwnProperty.call(obj, labels[i])) return obj[labels[i]];
        }
        return undefined;
    }

    /** 按别名表取字段（含 0 / '' 这类合法值，不能用 || 兜）。 */
    function fld(obj, keys, dflt) {
        var v = pick(obj, keys);
        return v === undefined ? dflt : v;
    }

    /** 按别名表写字段：已有哪个键就写哪个，没有就补第一个键。 */
    function setFld(obj, keys, v) {
        if (!obj || typeof obj !== 'object') return;
        for (var i = 0; i < keys.length; i++) {
            if (Object.prototype.hasOwnProperty.call(obj, keys[i])) { obj[keys[i]] = v; return; }
        }
        obj[keys[0]] = v;
    }

    /** 数量：缺失按 1（卡里不写数量就是单件）。 */
    function countOf(item) {
        var v = fld(item, COUNT_KEYS, undefined);
        var n = Number(v);
        return isFinite(n) && n > 0 ? n : 1;
    }

    /**
     * 把容器归一成 { 名字: 条目 }。
     * 数组形态（[{名称:'干粮',数量:5}]）在 MVU 卡里很常见，它没有「键即名字」这个前提，
     * 直接按对象读会得到 0 件——这就是「换了张卡背包全空」最常见的原因。
     * 注意：返回的条目仍是**原对象**（活引用），写数量才能写回 MVU。
     */
    function toItemMap(v) {
        if (!v || typeof v !== 'object') return {};
        if (!Array.isArray(v)) return v;
        var out = {};
        for (var i = 0; i < v.length; i++) {
            var it = v[i];
            if (!it || typeof it !== 'object') continue;
            var nm = String(fld(it, NAME_KEYS, '') || '').trim() || ('#' + (i + 1));
            var k = nm, n = 2;
            while (Object.prototype.hasOwnProperty.call(out, k)) { k = nm + '#' + n; n++; }
            out[k] = it;
        }
        // 记住源数组：删条目时要 splice 原数组，光 delete 键不会同步回 MVU
        try { Object.defineProperty(out, '__src', { value: v, enumerable: false, configurable: true }); } catch (_) { /* noop */ }
        return out;
    }

    /** 从桶里删一件（数组桶要 splice，否则 MVU 里还在）。 */
    function removeFromBucket(bucket, name) {
        if (!bucket) return;
        var src = bucket.__src;
        if (Array.isArray(src)) {
            for (var i = src.length - 1; i >= 0; i--) {
                var it = src[i];
                if (it && typeof it === 'object' && (String(fld(it, NAME_KEYS, '')) === name || String(it.name || '') === name)) {
                    src.splice(i, 1);
                }
            }
        }
        delete bucket[name];
    }

    /** 往桶里加一件（数组桶直接 push）。 */
    function addToBucket(bucket, name, item) {
        if (!bucket) return;
        var src = bucket.__src;
        if (Array.isArray(src)) src.push(item);
        bucket[name] = item;
    }

    /** 逐层取路径（支持把背包放在「物品.背包」这种嵌套里）。 */
    function getPath(obj, path) {
        var cur = obj;
        for (var i = 0; i < path.length; i++) {
            if (!cur || typeof cur !== 'object') return undefined;
            cur = cur[path[i]];
        }
        return cur;
    }

    // 发现的字段名缓存：同一棵 stat_data 反复取（derive/recalc/tick）时不必重扫
    var _discHero = null, _discMap = null;
    function discovered(statData) {
        var hk = null;
        for (var i = 0; i < HERO_KEYS.length; i++) {
            if (statData && statData[HERO_KEYS[i]] && typeof statData[HERO_KEYS[i]] === 'object') { hk = HERO_KEYS[i]; break; }
        }
        var hero = hk ? statData[hk] : null;
        if (hero && hero === _discHero && _discMap) return _discMap;
        var d = discover(statData);
        _discHero = hero; _discMap = d;
        return d;
    }

    function readBuckets(statData) {
        var d = discovered(statData);
        var hero = (d.heroKey && statData[d.heroKey]) || {};
        var out = {};
        BUCKETS.forEach(function (b) {
            var found = d.buckets[b.key];
            var v;
            if (found && found.path && found.path.length) v = getPath(hero, found.path);
            else if (found) v = hero[found.label];
            else v = pick(hero, b.labels);
            out[b.key] = toItemMap(v);
        });
        return out;
    }

    /** 返回 { added:[{bucket,name,item}], removed:[], changed:[] } */
    function diff(prev, curr) {
        var out = { added: [], removed: [], changed: [] };
        BUCKETS.forEach(function (b) {
            var a = prev[b.key] || {}, c = curr[b.key] || {};
            Object.keys(c).forEach(function (name) {
                if (!Object.prototype.hasOwnProperty.call(a, name)) {
                    out.added.push({ bucket: b.key, name: name, item: c[name] });
                } else if (JSON.stringify(a[name]) !== JSON.stringify(c[name])) {
                    out.changed.push({ bucket: b.key, name: name, item: c[name], before: a[name] });
                }
            });
            Object.keys(a).forEach(function (name) {
                if (!Object.prototype.hasOwnProperty.call(c, name)) {
                    out.removed.push({ bucket: b.key, name: name, item: a[name] });
                }
            });
        });
        return out;
    }

    /* ============================ 七点五、派生与穿戴 ============================ */

    /**
     * 取「角色」那一层。
     * 不能只用 HERO_KEYS 猜：有的卡叫「角色数据 / 玩家信息 / 档案」，
     * 别名表列不全就会把整棵数据读成 {}，然后所有数值安静地变成 0。
     * discover() 已经能靠结构找出它，这里直接复用。
     */
    function heroOf(statData) {
        var d = discovered(statData || {});
        if (d && d.heroKey && statData && statData[d.heroKey]) return statData[d.heroKey];
        return pick(statData, HERO_KEYS) || {};
    }

    function slotDefaultPos(slot) {
        return slot === 'weapon' ? '右手' : slot === 'armor' ? '躯干' : slot === 'trinket' ? '饰品' : '随身';
    }

    /**
     * 装备替换按“可占用槽”而不是精确位置字符串比较。
     * 卡里常见「左腰系挂」「右手」「主手」混用；只比字符串会让两把剑
     * 永久同时挂在身上。武器分主/副手，防具按躯干细分，饰品按戒指/项圈。
     */
    function equipSlotKey(slot, position) {
        var s = String(slot || '');
        var p = String(position || '');
        if (s === 'weapon') return /左手|副手|盾|双持|off/i.test(p) ? 'off' : 'main';
        if (s === 'armor') {
            if (/头|盔|帽/.test(p)) return 'head';
            if (/手|腕|臂|护腕/.test(p)) return 'hands';
            if (/腿|裤|裙/.test(p)) return 'legs';
            if (/鞋|靴|足/.test(p)) return 'feet';
            if (/腰|带|束/.test(p)) return 'waist';
            return 'body';
        }
        if (s === 'trinket' || s === 'accessory') {
            if (/戒/.test(p)) return 'ring';
            if (/项链|吊坠|护符|颈/.test(p)) return 'neck';
            return 'other';
        }
        return 'other';
    }

    /**
     * 读角色的当前刻度。不做任何重算——等级/层级/上限._基础 由角色卡自己的
     * automation 脚本在 update_ended 里算好，插件后注册，读到的就是最终值。
     */
    function derive(statData, items, pack) {
        var hero = heroOf(statData);
        var lv = Number(hero['等级'] || 1);
        var tierName = String(hero['生命层级'] || '');
        var buckets = readBuckets(statData);

        var atk = 0, def = 0, check = 0, hpAdd = 0, mpAdd = 0, spAdd = 0;
        // 已装备物品的战斗属性（check.*/flat.*/pct.*）要带进战斗，
        // 否则「命中检定 +2」只出现在面板上，掷骰时根本没有。
        var equipMods = [];
        // 已装备物品的词条（v1.10）：战斗唯一入口是 lex，不汇到 mods 里
        var equipLex = [];
        Object.keys(buckets.equip).forEach(function (n) {
            // 穿戴后记录可能还挂在 bag: 下（换桶不重掷），按名字回退即可
            var rec = items && (items['equip:' + n] || items['bag:' + n]);
            if (!rec) return;
            var b = rec.base || {};
            atk += b.atk || 0;
            def += b.def || 0;
            check += b.check || 0;
            if (Array.isArray(rec.mods)) equipMods.push.apply(equipMods, rec.mods);
            if (Array.isArray(rec.lex)) equipLex.push.apply(equipLex, rec.lex);
            // 状态栏的「检定 +N」不只看饰品基础值：装备词条里的
            // CHECKUP_*（力量检定+5 之类）也要算进来，否则面板永远少这一行。
            if (Array.isArray(rec.mods)) {
                rec.mods.forEach(function (m) {
                    if (!m) return;
                    var id = String(m.lexId || m.id || '');
                    if (!/CHECKUP/i.test(id)) return;
                    var v = Number(m.value);
                    if (!isFinite(v)) {
                        var mm = String(m.text || '').match(/([+-]?[0-9]+(?:\.[0-9]+)?)/);
                        v = mm ? Number(mm[1]) : 0;
                    }
                    if (isFinite(v)) check += v;
                });
            }
            var x = rec.bonus || {};
            hpAdd += x.hp || 0; mpAdd += x.mp || 0; spAdd += x.sp || 0;
        });

        var hp = hero['生命值'] || {}, mp = hero['法力值'] || {}, sp = hero['体力值'] || {};
        var up = function (o) { return Number((o && o['上限'] && o['上限']['_基础']) || 0) + Number((o && o['上限'] && o['上限']['额外']) || 0); };

        /**
         * 属性名必须用卡里的原词。
         *
         * 曾经这里写死 {力量,敏捷,体质,智力,精神} 逐字段直读 hero['属性']，
         * 换一张修仙卡（根骨/悟性/神识）就全部读成 0 —— 而且不报错，只是安静地
         * 把伤害削到只剩「威力 + 武器攻击」。现在按 pack.attrs 取，包没给才退回五维。
         */
        var attrNames = (pack && pack.attrs && pack.attrs.length) ? pack.attrs.slice() : DEFAULT_ATTRS.slice();
        // 卡作者对五维的容器叫法不统一：属性 / 基础属性 / 五维 / 属性值。
        // 只认「属性」时，换一张卡就会全 0，而且不报错。这里做别名，不猜内容。
        var src = hero['属性'] || hero['基础属性'] || hero['核心属性'] || hero['五维'] || hero['属性值'] || hero['属性面板'] || hero['attrs'] || {};
        // 有些卡会先放一个空的「属性」，真正的数值在「基础属性」里；不能把空对象当成有效来源。
        if (!src || (typeof src === 'object' && !Array.isArray(src) && !Object.keys(src).length)) {
            src = hero['基础属性'] || hero['核心属性'] || hero['五维'] || hero['属性值'] || hero['属性面板'] || hero['attrs'] || {};
        }
        if (Array.isArray(src)) {
            var srcMap = {};
            src.forEach(function (row) {
                if (!row || typeof row !== 'object') return;
                var key = row['名称'] || row['名字'] || row['属性'] || row.name || row.key;
                var val = row['数值'] !== undefined ? row['数值'] : (row.value !== undefined ? row.value : row['值']);
                if (key) srcMap[key] = val;
            });
            src = srcMap;
        }
        var attrNumber = function (v) {
            if (v !== null && typeof v === 'object') {
                var keys = ['基础', '当前', '值', '数值', 'base', 'current', 'value', 'val'];
                for (var i = 0; i < keys.length; i++) {
                    if (v[keys[i]] !== undefined) return Number(v[keys[i]]) || 0;
                }
                return 0;
            }
            var n = Number(v);
            return isFinite(n) ? n : 0;
        };
        var attrs = {};
        attrNames.forEach(function (n) { attrs[n] = attrNumber(src[n]); });
        // 卡里还有别的纯数值属性（不在包里）也带上：只用于展示，不参与语义映射
        Object.keys(src).forEach(function (n) {
            if (attrs[n] !== undefined) return;
            var v = src[n];
            if (v === null || typeof v === 'object') return;
            var num = attrNumber(v);
            if (isFinite(num)) attrs[n] = num;
        });
        // 语义槽：引擎只认这五个键，卡里没有对应概念就留 0（战斗内核用它，不认中文词）
        // 没有包时退回内置五维映射；有包但 attrRoles 全 null 时如实留 0，不猜。
        var roles = (pack && pack.attrRoles && Object.keys(pack.attrRoles).length)
            ? pack.attrRoles
            : { str: '力量', agi: '敏捷', con: '体质', int: '智力', spi: '精神' };
        var attrSlots = {};
        ['str', 'agi', 'con', 'int', 'spi'].forEach(function (k) {
            var w = roles[k];
            attrSlots[k] = (w && attrs[w] !== undefined) ? attrs[w] : 0;
        });

        // 原型属性面板：五维检定 / 战斗修正 / 生产检定，全部从装备词条聚合。
        // 战斗仍走 equipMods/equipLex；这里只是给 UI 一份可显示的结构。
        var checks = {};
        attrNames.forEach(function (n) { checks[n] = 0; });
        var combat = { hit: 0, eva: 0, init: 0, resist: 0 };
        var craftChecks = 0;
        var CHECK_ROLE = { CHECKUP_STR: 'str', CHECKUP_AGI: 'agi', CHECKUP_CON: 'con', CHECKUP_INT: 'int', CHECKUP_SPI: 'spi' };
        var seenCheckRoles = {};
        var seenCraft = false;
        equipMods.forEach(function (m) {
            if (!m) return;
            var id = String(m.lexId || m.id || '');
            var v = Number(m.value);
            if (!isFinite(v)) {
                var mm = String(m.text || '').match(/([+-]?[0-9]+(?:\.[0-9]+)?)/);
                v = mm ? Number(mm[1]) : 0;
            }
            var role = CHECK_ROLE[id];
            if (role) {
                var label = roles[role];
                if (label) { checks[label] = (checks[label] || 0) + v; seenCheckRoles[role] = true; }
            }
            if (id === 'HIT_UP') combat.hit += v;
            else if (id === 'EVA_UP') combat.eva += v;
            else if (id === 'INIT_UP') combat.init += v;
            else if (id === 'RESIST_UP') combat.resist += v;
            if (/生产检定/.test(String(m.text || ''))) { craftChecks += v; seenCraft = true; }
        });

        // 有些卡把「敏捷检定 +1」写在标签/效果行里，没有生成 CHECKUP 词条。
        // 只吃 CHECKUP 会让五维检定永远显示 0；这里补读展示文本，已有词条的角色不重复加。
        var labelToRole = {};
        Object.keys(roles).forEach(function (r) { if (roles[r]) labelToRole[roles[r]] = r; });
        Object.keys(buckets.equip).forEach(function (n) {
            var rec = items && (items['equip:' + n] || items['bag:' + n]);
            if (!rec) return;
            var blob = [
                Array.isArray(rec.tags) ? rec.tags.join(' ') : '',
                rec.effectText || '',
                rec.desc || '',
                rec.raw || '',
            ].join(' ');
            var re = /(力量|敏捷|体质|智力|精神)\s*检定\s*[:：]?\s*([+-]?\d+)/g;
            var m;
            while ((m = re.exec(blob)) !== null) {
                var role = labelToRole[m[1]];
                if (!role || seenCheckRoles[role]) continue;
                var val = Number(m[2]);
                if (!isFinite(val)) continue;
                checks[m[1]] = (checks[m[1]] || 0) + val;
                seenCheckRoles[role] = true;
            }
            var cm = blob.match(/(命中|闪避|先攻|抵抗)\s*[:：]?\s*([+-]?\d+)/);
            if (cm) {
                var ck = { 命中: 'hit', 闪避: 'eva', 先攻: 'init', 抵抗: 'resist' }[cm[1]];
                var cv = Number(cm[2]);
                if (ck && isFinite(cv) && !combat['_seen_' + ck]) {
                    combat[ck] += cv;
                    combat['_seen_' + ck] = true;
                }
            }
            if (!seenCraft && /生产检定\s*[:：]?\s*([+-]?\d+)/.test(blob)) {
                var pm = blob.match(/生产检定\s*[:：]?\s*([+-]?\d+)/);
                if (pm) { craftChecks += Number(pm[1]) || 0; seenCraft = true; }
            }
        });
        // 清理内部去重标记，避免它们出现在 UI 的战斗修正对象里
        ['hit', 'eva', 'init', 'resist'].forEach(function (k) { delete combat['_seen_' + k]; });

        var identityRaw = hero['身份'] || hero['职业'] || hero['身份职业'] || hero['profession'] || '';
        var identityText = Array.isArray(identityRaw)
            ? identityRaw.filter(Boolean).join(' · ')
            : String(identityRaw || '');
        return {
            name: String(hero['姓名'] || hero['名字'] || hero['角色名'] || hero['玩家名'] || hero['name'] || ''),
            identity: identityText,
            profession: identityText,
            level: lv,
            tier: tierName,
            tierIndex: tierIndexByLevel(lv),
            tierCoef: tierCoefByName(tierName, pack) !== null ? tierCoefByName(tierName, pack) : tierCoefByLevel(lv, pack),
            attrPoints: Number(hero['属性点'] || 0),
            attrs: attrs,
            attrSlots: attrSlots,
            checks: checks,
            combat: combat,
            craftChecks: craftChecks,
            equipAtk: atk, equipDef: def, equipCheck: check, equipMods: equipMods, equipLex: equipLex,
            hpMax: up(hp), mpMax: up(mp), spMax: up(sp),
            hpExtra: Number((hp['上限'] && hp['上限']['额外']) || 0),
            mpExtra: Number((mp['上限'] && mp['上限']['额外']) || 0),
            spExtra: Number((sp['上限'] && sp['上限']['额外']) || 0)
        };
    }

    /**
     * 装备加成全量重算，写进 上限.额外。
     * 必须全量：增量写法会在反复穿脱后累积出错。
     * _基础 由卡的脚本独占，这里绝不碰。
     */
    /**
     * 只统计「装备提供的资源上限」，**不回写** stat_data。
     *
     * 原因（v1.6.1 修正）：命定体系的护甲给的是「防御」，走百分比减伤
     *   伤害 × 防御/(防御+2000)
     * 检定是掷骰加值（d20+检定值），与 HP/MP/SP 无关。
     * 所以装备默认不产生 上限.额外；而 额外 这个字段可能被卡自身或其他系统写入，
     * 插件若按「全量重算」写 0，就会误伤别人写进去的 buff。
     *
     * 结论：读、算、返回，不写。
     */
    function recalcExtra(statData, items) {
        var buckets = readBuckets(statData);
        var sum = { hp: 0, mp: 0, sp: 0 };
        Object.keys(buckets.equip).forEach(function (n) {
            var rec = items && (items['equip:' + n] || items['bag:' + n]);
            var x = (rec && rec.bonus) || {};
            sum.hp += x.hp || 0; sum.mp += x.mp || 0; sum.sp += x.sp || 0;
        });
        return sum;
    }

    /** 穿装备：背包 → 装备；同位置旧件自动回背包 */
    function equipItem(statData, items, name, position) {
        var hero = heroOf(statData);
        var buckets = readBuckets(statData);
        var bag = buckets.bag, equip = buckets.equip;

        if (!Object.prototype.hasOwnProperty.call(bag, name)) {
            return { ok: false, reason: 'not_in_bag', name: name };
        }
        var rec = items && (items['bag:' + name] || items['equip:' + name]);
        // 消耗品/材料/技能永远不是可穿戴物；UI 已隐藏按钮，这里再做一次硬闸。
        if (rec && (rec.slot === 'consumable' || rec.slot === 'material' || rec.slot === 'skill')) {
            return { ok: false, reason: 'not_equippable', name: name, slot: rec.slot };
        }
        var item = bag[name];
        var pos = position || fld(item, POS_KEYS, '') || slotDefaultPos(rec && rec.slot);
        var targetKey = equipSlotKey(rec && rec.slot, pos);

        var displaced = null;
        Object.keys(equip).forEach(function (k) {
            var oldPos = fld(equip[k], POS_KEYS, '') || '随身';
            var oldRec = items && (items['equip:' + k] || items['bag:' + k]);
            var oldSlot = (oldRec && oldRec.slot) || slotOf(equip[k], 'equip', packNow());
            if (equipSlotKey(oldSlot, oldPos) === targetKey) {
                addToBucket(bag, k, equip[k]);
                removeFromBucket(equip, k);
                displaced = k;
            }
        });

        addToBucket(equip, name, Object.assign({}, item, { 位置: pos }));
        removeFromBucket(bag, name);
        return { ok: true, name: name, position: pos, displaced: displaced };
    }

    /** 卸装备：装备 → 背包 */
    function unequipItem(statData, items, name) {
        var buckets = readBuckets(statData);
        var bag = buckets.bag, equip = buckets.equip;
        if (!Object.prototype.hasOwnProperty.call(equip, name)) {
            return { ok: false, reason: 'not_equipped', name: name };
        }
        addToBucket(bag, name, equip[name]);
        removeFromBucket(equip, name);
        return { ok: true, name: name };
    }

    /* 使用消耗品：扣数量；能从「效果」文本里读出的数值顺手结算，读不出就只扣数量 */
    function healthMatch(blob) {
        var hit = blob.match(HEAL_RE);
        if (!hit || /法力|灵力|魔力|MP/i.test(hit[0]) || /^s*点?s*(法力|灵力|魔力|MP)/i.test(blob.slice(hit.index+hit[0].length))) return null;
        return hit;
    }
    var HEAL_RE = /(?:恢复|回复|治疗|愈合)[^0-9]{0,6}(\d+)/;
    // 语序两种都要认：「法力 80」和「80 点法力」。
    // 只认第一种的话，卡里写「恢复 80 点法力」会被当成没有数值。
    var MANA_RE = /(?:法力|魔力|灵力|MP|mp)[^0-9]{0,8}(\d+)|(\d+)\s*点?\s*(?:法力|魔力|灵力|MP)/i;
    var ITEM_DMG_RE = /(\d+(?:\.\d+)?)\s*点\s*(物理|灼热|冰冷|锐风|磐岩|幽冥|精神)\s*伤害/g;
    var ITEM_TARGET_RE = /[［\[]\s*(单体敌方|2名敌方|3名敌方|全体敌方)\s*[］\]]/;
    var ITEM_RANGE_RE = /[［\[]\s*范围\s*[:：]\s*(\d+)\s*[］\]]/;

    function useItem(statData, items, name, times, opts) {
        opts = opts || {};
        var buckets = readBuckets(statData);
        var bag = buckets.bag, equip = buckets.equip;
        var fromEquip = false;
        var entry = null;
        if (Object.prototype.hasOwnProperty.call(bag, name)) {
            entry = bag[name];
        } else if (Object.prototype.hasOwnProperty.call(equip, name)) {
            // 旧数据/AI 把药品塞进装备栏：仍然允许使用，用完从原桶扣。
            var er = items && items['equip:' + name];
            if (er && er.slot && er.slot !== 'consumable') {
                return { ok: false, reason: 'not_in_bag', name: name };
            }
            entry = equip[name];
            fromEquip = true;
        } else {
            return { ok: false, reason: 'not_in_bag', name: name };
        }
        var n = Math.max(1, Number(times) || 1);
        var have = countOf(entry);
        if (have < n) return { ok: false, reason: 'not_enough', name: name, have: have, need: n };

        var rec = items && (items['bag:' + name] || items['equip:' + name]);
        var hero = heroOf(statData);
        var applied = {};

        // 效果文本 → 数值（卡的效果是纯文本 map，能解析就解析，不能就算了）
        var texts = [];
        var eff = fld(entry, EFFECT_KEYS, null);
        if (eff && typeof eff === 'object') Object.keys(eff).forEach(function (k) { texts.push(k + '：' + eff[k]); });
        var descTxt = fld(entry, DESC_KEYS, '');
        if (descTxt) texts.push(String(descTxt));
        var blob = texts.join('；');

        var heal = healthMatch(blob);
        // silent：只扣数量，不结算效果。战斗收尾用它 —— 数值已经在战斗里算过，
        // 这里再治一次就是双份。
        if (!opts.silent && heal && hero['生命值'] && hero['生命值']['上限']) {
            var cap = Number(hero['生命值']['上限']['_基础'] || 0) + Number(hero['生命值']['上限']['额外'] || 0);
            var before = Number(hero['生命值']['当前'] || 0);
            hero['生命值']['当前'] = Math.min(cap, before + Number(heal[1]));
            applied.hp = hero['生命值']['当前'] - before;
        }
        var mana = blob.match(MANA_RE);
        if (!opts.silent && mana && hero['法力值'] && hero['法力值']['上限']) {
            var mcap = Number(hero['法力值']['上限']['_基础'] || 0) + Number(hero['法力值']['上限']['额外'] || 0);
            var mb = Number(hero['法力值']['当前'] || 0);
            hero['法力值']['当前'] = Math.min(mcap, mb + Number(mana[1] || mana[2]));
            applied.mp = hero['法力值']['当前'] - mb;
        }

        var left = have - n;
        if (left <= 0) {
            if (fromEquip) removeFromBucket(equip, name);
            else removeFromBucket(bag, name);
        } else {
            setFld(entry, COUNT_KEYS, left);
        }

        return {
            ok: true, name: name, used: n, left: Math.max(0, left),
            slot: rec ? rec.slot : 'consumable',
            applied: applied,
            effectText: blob.slice(0, 120),
            parsed: Object.keys(applied).length > 0
        };
    }

    /**
     * 背包里的消耗品 → 战斗卡（卡池用）。
     * 每场可用次数 = 当前数量；真正的数量扣减在收战时统一结算（避免战斗中途写 MVU）。
     * 治疗/回蓝/攻击道具都从「效果」与「描述」里抠；攻击道具的绝对伤害按数值段累加。
     * 抠不到数值的纯叙事道具不进卡池——
     * 放进去也只能占一个动作槽空放，反而更差。
     */
    function consumableCardOf(name, it, rec) {
        if (!it || typeof it !== 'object') return null;
        var slot = rec ? rec.slot : slotOf(it, 'bag', null);
        if (slot !== 'consumable') return null;
        var effTxt = (rec && rec.effectText) ? rec.effectText : effectTextOf(it);
        var descTxt = String(fld(it, DESC_KEYS, '') || '');
        var blob = effTxt + ' ' + descTxt;
        var heal = Number((healthMatch(blob) || [])[1]) || 0;
        var mm = blob.match(MANA_RE) || [];
        var mp = Number(mm[1] || mm[2]) || 0;
        var lex = Array.isArray(rec && rec.lex) ? rec.lex.slice() : [];
        // 元素组合：优先取物品自身的「元素」字段，其次从效果行里读「元素：…」
        var elements = null;
        if (it['元素'] != null) elements = it['元素'];
        else if (it.elements != null) elements = it.elements;
        else if (rec && rec.elements != null) elements = rec.elements;
        if (elements == null) {
            var parsedElements = extractElementsFromText(effTxt);
            if (parsedElements) elements = parsedElements;
        }
        var quality = (rec && rec.quality) || it['品质'] || it.quality || '';
        var tags = it['标签'] != null ? it['标签'] : it.tags;
        var dmg = 0, dmgType = '';
        var dm;
        ITEM_DMG_RE.lastIndex = 0;
        while ((dm = ITEM_DMG_RE.exec(blob))) {
            dmg += Number(dm[1]) || 0;
            if (!dmgType) dmgType = dm[2];
        }
        if (dmg > 0) {
            var tm = blob.match(ITEM_TARGET_RE);
            var rm = blob.match(ITEM_RANGE_RE);
            return {
                name: name, kind: 'atk', item: true,
                absoluteDamage: dmg, dmgType: dmgType || '物理',
                target: tm ? tm[1] : '单体敌方',
                range: rm ? Number(rm[1]) || 0 : 0,
                lex: lex,
                uses: countOf(it),
                desc: descTxt,
                effectText: effTxt,
                ...(elements != null ? { elements: elements } : {}),
                ...(quality ? { quality: quality } : {}),
                ...(tags != null ? { tags: tags } : {}),
            };
        }
        if (!heal && !mp && elements == null) return null;
        if (!heal && !mp) {
            return {
                name: name, kind: 'act', item: true,
                elements: elements,
                ...(quality ? { quality: quality } : {}),
                ...(tags != null ? { tags: tags } : {}),
                lex: lex,
                uses: countOf(it),
                desc: descTxt,
                effectText: effTxt,
            };
        }
        return {
            name: name, kind: 'heal', item: true,
            heal: heal, mp: mp, sp: 0,
            lex: lex,
            uses: countOf(it),
            desc: descTxt,
            effectText: effTxt,
            ...(elements != null ? { elements: elements } : {}),
            ...(quality ? { quality: quality } : {}),
            ...(tags != null ? { tags: tags } : {}),
        };
    }

    function consumableCards(statData, items) {
        var buckets = readBuckets(statData);
        var out = [];
        Object.keys(buckets.bag).forEach(function (n) {
            var it = buckets.bag[n];
            var rec = items && items['bag:' + n];
            var card = consumableCardOf(n, it, rec);
            if (card) out.push(card);
        });
        return out;
    }

    /**
     * 正文 AI 现场生成的道具列表 → 战斗卡。
     * 与背包消耗品共用同一套数值识别；只把能结算的物品放进卡池。
     * 不补技能、不补装备：道具里没有能算出的效果就不生成卡。
     */
    function consumableCardsFromItems(list) {
        if (!Array.isArray(list)) return [];
        var out = [];
        list.forEach(function (it) {
            if (!it || typeof it !== 'object') return;
            var name = String(fld(it, NAME_KEYS, '') || it.name || '').trim();
            if (!name) return;
            var slot = slotOf(it, 'bag', null);
            if (slot !== 'consumable') return;
            var rec = {
                slot: 'consumable',
                effectText: effectTextOf(it),
                lex: parseItemProtocol(it, null).lex,
            };
            var card = consumableCardOf(name, it, rec);
            if (card) out.push(card);
        });
        return out;
    }

    var ATTR_ALIAS = {
        力量: ['力量', 'str', 'strength'],
        敏捷: ['敏捷', 'dex', 'agility'],
        体质: ['体质', 'con', 'constitution'],
        智力: ['智力', 'int', 'intelligence'],
        精神: ['精神', 'wis', 'spirit', 'per']
    };

    /** 插件代行分配属性点。返回值里带 before/after，供意图文本写清楚。 */
    function addAttrPoint(statData, attrName, n) {
        var hero = heroOf(statData);
        var pointKey = pick(hero, ['属性点', '自由属性点', 'ap', 'attrPoints']) !== undefined ? '属性点' : null;
        if (!pointKey) {
            if (hero['属性点'] === undefined && hero['自由属性点'] === undefined) pointKey = '属性点';
            else pointKey = hero['自由属性点'] !== undefined ? '自由属性点' : '属性点';
        }
        var pool = Number(hero[pointKey] || 0);
        var add = Math.max(1, Number(n) || 1);
        if (pool < add) return { ok: false, reason: 'not_enough_points', have: pool, need: add };

        var attrs = hero['属性'] || (hero['属性'] = {});
        var keys = ATTR_ALIAS[attrName] || [attrName];
        var real = keys.filter(function (k) { return attrs[k] !== undefined; })[0];
        if (!real) return { ok: false, reason: 'unknown_attr', attr: attrName };

        var before = Number(attrs[real] || 0);
        attrs[real] = before + add;
        hero[pointKey] = pool - add;
        return { ok: true, attr: real, add: add, before: before, after: attrs[real], pointsLeft: hero[pointKey] };
    }

    /**
     * 把一次 UI 动作翻译成给正文 AI 的一句话。
     * 规则：只描述「发生了什么」，绝不写数值；数值归插件，AI 只负责叙事。
     */
    function describeAction(act) {
        act = act || {};
        switch (act.kind) {
            case 'equip':
                return '装备「' + act.name + '」' + (act.position ? '（' + act.position + '）' : '') +
                    (act.displaced ? '，卸下了原位的「' + act.displaced + '」' : '');
            case 'unequip':
                return '卸下「' + act.name + '」，收回行囊';
            case 'use':
                return '使用「' + act.name + '」×' + (act.used || 1) + (act.left ? '（剩余 ' + act.left + '）' : '（已用尽）');
            case 'attr':
                return '将 ' + (act.add || 1) + ' 点属性点分配到' + act.attr +
                    (act.pointsLeft !== undefined ? '（剩余 ' + act.pointsLeft + ' 点）' : '');
            default:
                return act.text || '';
        }
    }

    /* ============================ 八、维护器 ============================ */

    /**
     * @param {object} opts
     *   opts.store    {get(), set(obj)} 插件私有存储（不进 prompt）
     *   opts.salt     世界盐
     *   opts.log      日志函数
     */
    function createKeeper(opts) {
        opts = opts || {};
        var store = opts.store || { get: function () { return {}; }, set: function () {} };
        var log = opts.log || function () {};
        // 运行时由 install() 明确传 random:false（只出品质原型）；
        // 直接 createKeeper 的老测试默认保留随机，避免测试全部重写。
        var random = opts.random !== false;

        /**
         * 世界规则包（可选）。允许两种形态：
         *   opts.pack     直接给一份包对象
         *   opts.pack     给一个函数，每次现算 —— 玩家重新解析规则后立刻生效，
         *                 不用重装 keeper（install 是幂等的，装了就改不了）
         * 都不给就退回内置的命定之诗刻度（defaultPack）。
         */
        function packNow() {
            var p = opts.pack;
            if (typeof p === 'function') {
                try { return p(); } catch (e) { return undefined; }
            }
            return p;
        }

        /** 当前世界词表：协议反查用；拿不到就只用内置 61 条名称。 */
        function lexiconNow() {
            var l = opts.lexicon;
            if (typeof l === 'function') {
                try { return l(); } catch (e) { return null; }
            }
            return l || null;
        }

        function state() {
            var s = store.get() || {};
            if (!s.items) s.items = {};
            if (!s.seen) s.seen = {};   // 上一次快照（只存 bucket→name→数量，省空间）
            return s;
        }

        function slim(buckets) {
            var out = {};
            BUCKETS.forEach(function (b) {
                out[b.key] = {};
                Object.keys(buckets[b.key] || {}).forEach(function (n) {
                    var it = buckets[b.key][n] || {};
                    out[b.key][n] = { q: fld(it, QUALITY_KEYS, '') || '', t: fld(it, TYPE_KEYS, '') || '', n: countOf(it) };
                });
            });
            return out;
        }

        /**
         * 把卡里的当前字段同步到已有记录。
         *
         * 以前这里只“补缺失字段”，于是同一件物品被正文 AI 写成新格式
         * （类型：单手剑、攻击：62、效果：{...}）后，插件仍显示旧记录：
         * 类型还是“武器”、效果行还是空、词条还是旧解析。
         * 卡面是物品字段的真相；已有记录只保留 uid / archived / 历史数值，
         * 展示字段、基础值和战斗词条必须按当前卡面重新读取。
         */
        function syncCardRecord(rec, item, bucket) {
            if (!rec || !item || typeof item !== 'object') return rec;

            var type = String(fld(item, TYPE_KEYS, '') || '').trim();
            if (type) rec.type = type;
            var tags = fld(item, TAG_KEYS, null);
            if (Array.isArray(tags)) rec.tags = tags.slice();
            else if (typeof tags === 'string' && tags) rec.tags = [tags];
            var desc = fld(item, DESC_KEYS, '');
            if (desc != null && String(desc).trim()) rec.desc = String(desc);
            var effRaw = pick(item, EFFECT_KEYS);
            var hasEffect = effRaw !== undefined && !(effRaw && typeof effRaw === 'object' && !Array.isArray(effRaw)
                && Object.keys(effRaw).length === 0);
            if (hasEffect) rec.effectText = effectTextOf(item);
            var q = String(fld(item, QUALITY_KEYS, '') || '').trim();
            if (q) rec.quality = q;
            rec.count = countOf(item);

            // 卡面字段优先；只有正文 AI 真正写出了类型/词条时才改变分类。
            var slot = rec.slot;
            if (!rec.fromCraft) {
                var ns = slotOf(item, bucket, packNow());
                if (ns) slot = ns;
            }
            rec.slot = slot;
            if (!rec.fromCraft && slot === 'other') {
                // 书籍 / 杂物 / 奇物等不参与战斗：卡面已经判成 other 时，
                // 不能再保留旧版本随机生成的攻击数值与词条。
                rec.base = null;
                rec.bonus = null;
                rec.mods = [];
                rec.effects = [];
                rec.lex = [];
                rec.parsed = false;
                rec.prototype = true;
            }

            var cardBase = cardBaseOf(item, slot);
            if (cardBase) {
                rec.base = Object.assign({}, rec.base || {}, cardBase);
                if (cardBase.hp != null || cardBase.mp != null || cardBase.sp != null) {
                    var bonus = Object.assign({}, rec.bonus || {});
                    if (cardBase.hp != null) bonus.hp = cardBase.hp;
                    if (cardBase.mp != null) bonus.mp = cardBase.mp;
                    if (cardBase.sp != null) bonus.sp = cardBase.sp;
                    rec.bonus = bonus;
                }
                rec.parsed = true;
            }
            // 卡面没写基础值时保留旧记录的基础值：老存档可能只有插件生成的
            // 数值，不能因为卡面没有「攻击」字段就把它抹掉。卡面写了才覆盖。

            // 效果对象 {寒髓锋刃: "［附加2级 extra］［常驻］"} 也要当协议行读；
            // 这样 61 条战斗词表里出现的词都会进入 lex，而不是只留旧缓存。
            var pp = parseItemProtocol(item, lexiconNow());
            // 只有反查到战斗词条时才覆盖旧缓存；纯叙事的“效果”字段不当作
            // 协议词条，避免把没有战斗词的技能误清空。
            if (pp && pp.lex.length) {
                rec.mods = pp.mods || [];
                rec.effects = pp.effects || [];
                rec.lex = pp.lex || [];
                rec.issues = pp.issues || [];
                rec.validation = pp.validation || null;
                rec.businessIssues = pp.businessIssues || [];
                rec.businessOk = !!pp.businessOk;
                rec.parsed = !!(cardBase || rec.base || rec.lex.length);
                rec.prototype = !rec.base && !rec.lex.length;
            }
            // 卡面没有效果字段时，不要抹掉插件在 `random:true` 测试/旧存档里
            // 生成的词条；运行时 `random:false` 本来就不会生成这些数据。

            rec.fields = snapshotFields(item);
            if (rec.qualityDrift && rec.qualityDrift === rec.quality) delete rec.qualityDrift;
            return rec;
        }

        /**
         * 主入口：MVU 更新完成后调用。
         * @param {object} statData 当前楼 stat_data（已包含本轮 AI 的修改）
         * @returns {object} 本次的处理结果，便于测试与调试
         */
        function reconcile(statData) {
            var s = state();
            var curr = readBuckets(statData);
            var prevSlim = s.seen || {};
            var prev = { bag: {}, equip: {}, skill: {} };

            // 用上次的瘦快照重建「上一轮」，只用于判断新增/移除
            BUCKETS.forEach(function (b) {
                Object.keys(prevSlim[b.key] || {}).forEach(function (n) {
                    prev[b.key][n] = prevSlim[b.key][n];
                });
            });

            var d = diff(prev, curr);
            var bound = 0, updated = 0, archived = 0;

            // 新增：锻造 + 绑定
            d.added.forEach(function (x) {
                var uid = [x.bucket, x.name].join(':');
                // 「新增」只代表这次快照里没有它，不代表以前没有记录。
                // seen 丢失、存档迁移、archived 记录重新出现都会走到这里；
                // 无条件重铸会让同一件装备的数值漂移（玩家会当成「装备被暗改」）。
                var old = s.items[uid];
                if (old) {
                    old.archived = false;
                    syncCardRecord(old, x.item, x.bucket);
                    bound++;
                    return;
                }
                // 卡里的物品名是 map 的 key，条目本身没有「名称」字段；
                // 补进去，否则 rec.name 为空，UI 与日志全是一串空白。
                var src = Object.assign({}, x.item, { 名称: x.name });
                var rec = forge(src, x.bucket, opts.salt, packNow(), { random: random, lexicon: lexiconNow() });
                rec.uid = uid;
                rec.firstSeen = Date.now();
                rec.count = countOf(x.item);
                s.items[rec.uid] = rec;
                bound++;
                log('绑定 ' + x.name + ' → ' + rec.slot + (rec.effects.length ? ' · ' + rec.effects.map(function (e) { return e.name; }).join('/') : ''));
            });

            // 已存在：只同步数量与品质漂移，绝不重掷
            d.changed.forEach(function (x) {
                var uid = [x.bucket, x.name].join(':');
                var rec = s.items[uid];
                if (!rec) return;
                rec.count = countOf(x.item);
                var q2 = fld(x.item, QUALITY_KEYS, '');
                if (q2 && q2 !== rec.quality) rec.qualityDrift = q2;
                updated++;
            });

            // 全量同步卡面字段：老记录可能还是「武器 / 无效果 / 旧词条」，
            // 而卡面已经写成「单手剑 / 攻击 62 / ［附加2级额外固定伤害］」。
            // 只重读展示与协议词条，不重掷随机数值；uid / archived 保留。
            BUCKETS.forEach(function (b) {
                Object.keys(curr[b.key] || {}).forEach(function (n) {
                    var rec = s.items[b.key + ':' + n];
                    if (!rec) return;
                    syncCardRecord(rec, curr[b.key][n], b.key);
                });
            });

            // 移除：不删除记录，只标记，防止同名重获时数值漂移
            d.removed.forEach(function (x) {
                var uid = [x.bucket, x.name].join(':');
                if (s.items[uid]) { s.items[uid].archived = true; archived++; }
            });

            s.seen = slim(curr);
            s.updatedAt = Date.now();
            store.set(s);

            return { bound: bound, updated: updated, archived: archived, diff: d, items: s.items };
        }

        /** 校验：卡里每个物品都应有一条战斗数据 */
        function audit(statData) {
            var s = state();
            var curr = readBuckets(statData);
            var missing = [];
            BUCKETS.forEach(function (b) {
                Object.keys(curr[b.key] || {}).forEach(function (n) {
                    if (!s.items[[b.key, n].join(':')]) missing.push(b.key + ':' + n);
                });
            });
            return missing;
        }

        return { reconcile: reconcile, audit: audit, forge: forge, _state: state };
    }

    /* ============================ 八点五、字段自动发现 ============================ */

    /**
     * 不预设字段名，运行时发现「这一张卡」把背包/装备/技能放在哪。
     * 四级：别名命中 → 嵌套一层 → 形状启发 → 放弃（调用方走默认路径）。
     *
     * v2.6 起不再要求「条目必须带品质」：
     *   很多卡的道具只有 数量 + 描述（干粮、绷带、火绒盒），按旧规则会被判成
     *   「不是物品容器」，整包读出 0 件且不报错。现在认得信号更宽：
     *   品质 / 类型 / 数量 / 描述 / 效果 / 标签，任一即可。
     */
    var POS_KEYS = ['位置', '部位', 'slot', 'position', 'equipped'];

    /** 明显不是物品容器的字段：状态、任务、关系、资产、登神长阶… */
    var CONTAINER_DENY = /状态|buff|debuff|任务|quest|关系|好感|资产|地产|登神|要素|权能|法则|神位|神国|日志|记录|log|设置|setting|标记|flag|统计|成就|已完成/i;
    /** 名字命中这些词的容器，即使空着、即使条目不像物品，也认。 */
    var BUCKET_NAME_RE = /背包|行囊|物品|储物|次元袋|装备|穿戴|技能|功法|法术|术法|inventory|bag|items|equip|skill|spell/i;

    /** 单条像不像物品：任一信号即可（不再强制品质）。 */
    function looksLikeItem(it) {
        if (!it || typeof it !== 'object' || Array.isArray(it)) return false;
        if (pick(it, QUALITY_KEYS) !== undefined) return true;
        if (pick(it, TYPE_KEYS) !== undefined) return true;
        if (pick(it, COUNT_KEYS) !== undefined) return true;
        if (pick(it, DESC_KEYS) !== undefined) return true;
        if (pick(it, EFFECT_KEYS) !== undefined) return true;
        if (pick(it, TAG_KEYS) !== undefined) return true;
        if (pick(it, POS_KEYS) !== undefined) return true;
        return false;
    }

    function itemsOf(v) {
        if (!v || typeof v !== 'object') return [];
        return Array.isArray(v) ? v : Object.keys(v).map(function (k) { return v[k]; });
    }

    function looksLikeItemContainer(v, name) {
        if (!v || typeof v !== 'object') return false;
        var nm = String(name || '');
        if (CONTAINER_DENY.test(nm)) return false;
        var list = itemsOf(v);
        if (!list.length) {
            // 空对象/空数组：只有名字像背包时才认（新开局背包就是 {}）
            return BUCKET_NAME_RE.test(nm);
        }
        // 名字像背包：不再看内容（有些卡把背包做成「分类名: 内容」的二级结构）
        if (BUCKET_NAME_RE.test(nm)) return true;
        var hit = 0, total = 0;
        for (var i = 0; i < Math.min(list.length, 8); i++) {
            var it = list[i];
            if (!it || typeof it !== 'object' || Array.isArray(it)) continue;
            total++;
            if (looksLikeItem(it)) hit++;
        }
        if (!total) return false;
        return hit / total >= 0.5;
    }

    function hasPos(v) {
        var list = itemsOf(v);
        for (var i = 0; i < Math.min(list.length, 8); i++) {
            var it = list[i];
            if (it && typeof it === 'object' && pick(it, POS_KEYS) !== undefined) return true;
        }
        return false;
    }

    /**
     * 这个对象是不是「分类节点」：键里还套着 背包/装备/技能。
     * 例：{ 物品: { 背包: {...}, 装备: {...} } } —— 别名会先命中「物品」，
     * 但真正的背包在它下面一层，直接当背包读会把整包读成一件叫「背包」的东西。
     */
    function isCategoryNode(v) {
        if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
        var ks = Object.keys(v);
        if (ks.length > 24) return false;
        return ks.some(function (k) {
            return BUCKETS.some(function (b) { return b.labels.indexOf(k) >= 0; });
        });
    }

    /**
     * @returns {{heroKey:string|null, buckets:Object, via:string}}
     *   buckets[key] = { label, path?, weak } —— label 是真实字段名，path 用于嵌套
     */
    function discover(statData) {
        statData = statData || {};
        var out = { heroKey: null, buckets: {}, via: 'alias' };

        // 一级：别名
        var heroKey = null;
        for (var i = 0; i < HERO_KEYS.length; i++) {
            if (statData[HERO_KEYS[i]] && typeof statData[HERO_KEYS[i]] === 'object') { heroKey = HERO_KEYS[i]; break; }
        }
        // 一级半：根上没人叫「主角」，就找「哪个对象里装着物品容器」。
        // 有的卡把角色数据叫「角色数据 / 玩家信息 / 档案」，别名表永远列不全，
        // 但「它里面有个背包」这件事是结构事实，不依赖命名。
        if (!heroKey) {
            var roots = Object.keys(statData).filter(function (k) {
                return statData[k] && typeof statData[k] === 'object' && !Array.isArray(statData[k]);
            });
            for (var r = 0; r < roots.length && !heroKey; r++) {
                var cand = statData[roots[r]];
                var ck = Object.keys(cand);
                for (var q = 0; q < ck.length; q++) {
                    if (looksLikeItemContainer(cand[ck[q]], ck[q])) { heroKey = roots[r]; out.via = 'hero-shape'; break; }
                }
            }
        }

        if (heroKey) {
            out.heroKey = heroKey;
            var hero = statData[heroKey];
            BUCKETS.forEach(function (b) {
                for (var j = 0; j < b.labels.length; j++) {
                    var v0 = hero[b.labels[j]];
                    // 命中别名但它是分类节点（里面还套着背包）→ 交给下面的嵌套扫描
                    if (v0 && typeof v0 === 'object' && !isCategoryNode(v0)) {
                        out.buckets[b.key] = { label: b.labels[j], weak: false };
                        break;
                    }
                }
            });
            // 嵌套一层：如「物品: { 背包: {...} }」「装备: { 当前: {...} }」
            if (Object.keys(out.buckets).length < 3) {
                Object.keys(hero).forEach(function (k) {
                    var sub = hero[k];
                    if (!sub || typeof sub !== 'object' || Array.isArray(sub)) return;
                    var subKeys = Object.keys(sub);
                    if (subKeys.length > 24) return;      // 太大，不像分类节点
                    subKeys.forEach(function (k2) {
                        var b = BUCKETS.filter(function (x) { return !out.buckets[x.key]; })
                            .filter(function (x) { return x.labels.indexOf(k2) >= 0; })[0];
                        if (!b) return;
                        if (!sub[k2] || typeof sub[k2] !== 'object') return;
                        out.buckets[b.key] = { label: k2, path: [k, k2], weak: true };
                        out.via = 'nested';
                    });
                });
            }
            // 技能栏最常见的别名是「功法/法术」，别名表兜不住时靠形状
        }

        // 二级：形状启发，补上别名没找到的桶
        var need = ['bag', 'equip', 'skill'].filter(function (k) { return !out.buckets[k]; });
        if (need.length && heroKey) {
            out.via = out.via === 'alias' ? 'alias+shape' : (out.via === 'hero-shape' ? 'hero-shape+shape' : 'shape');
            var h = statData[heroKey] || {};
            var cands = Object.keys(h).filter(function (k) {
                return k.charAt(0) !== '_' && looksLikeItemContainer(h[k], k);
            });
            // 带「位置」字段的是装备栏，其余按名字/内容分
            need.forEach(function (k) {
                for (var m = 0; m < cands.length; m++) {
                    var name = cands[m], v = h[name];
                    if (out.buckets[k] && out.buckets[k].label === name) continue;
                    var taken = Object.keys(out.buckets).some(function (x) { return out.buckets[x].label === name; });
                    if (taken) continue;
                    if (k === 'equip' && hasPos(v)) { out.buckets.equip = { label: name, weak: true }; break; }
                    if (k !== 'equip' && !hasPos(v)) {
                        if (k === 'skill' && /技能|功法|法术|术法|ability|skill|spell/i.test(name)) { out.buckets.skill = { label: name, weak: true }; break; }
                        if (k === 'bag' && BUCKET_NAME_RE.test(name)) { out.buckets.bag = { label: name, weak: true }; break; }
                    }
                }
            });
        }
        return out;
    }

    /* ============================ 九、宿主接线 ============================ */

    var EVT_ENDED = 'mag_variable_update_ended';

    /** 找到 Mvu 挂在哪一层：酒馆助手脚本跑在 iframe 里，Mvu 被 set 到 window.parent。 */
    function resolveMvu(explicit) {
        if (explicit) return explicit;
        var tries = [];
        try { tries.push(root.Mvu); } catch (e) {}
        try { if (root.parent && root.parent !== root) tries.push(root.parent.Mvu); } catch (e) {}
        try { if (root.top && root.top !== root && root.top !== root.parent) tries.push(root.top.Mvu); } catch (e) {}
        for (var i = 0; i < tries.length; i++) if (tries[i] && typeof tries[i].getCurrentMvuData === 'function') return tries[i];
        return null;
    }

    /** 默认存储：优先宿主注入的 store；否则 localStorage 兜一点（酒馆助手变量不可用时）。 */
    function makeLocalStore(key) {
        return {
            get: function () {
                try { return JSON.parse(root.localStorage.getItem(key) || '{}'); } catch (e) { return {}; }
            },
            set: function (v) {
                try { root.localStorage.setItem(key, JSON.stringify(v)); } catch (e) {}
            }
        };
    }

    /** 只对三个桶做指纹，避免每轮 stringify 整棵 stat_data。 */
    function bucketFingerprint(sd) {
        var d = discover(sd);
        var h = (d.heroKey && sd[d.heroKey]) || {};
        var parts = [];
        Object.keys(d.buckets).forEach(function (k) {
            var name = d.buckets[k].label;
            parts.push(k + ':' + name + ':' + Object.keys(h[name] || {}).join(','));
            parts.push(JSON.stringify(h[name] || {}));
        });
        return hash32(parts.join('|'));
    }

    /**
     * 订阅「变量更新完成」，三级降级：
     *   1) eventOn（酒馆助手环境，最精确）
     *   2) 宿主事件总线上的同名事件（MVU 若桥接到 ST eventSource）
     *   3) 总线 MESSAGE_RECEIVED + 延迟（MVU 一定已跑完）+ 指纹去重
     */
    function subscribeEnded(host, handler) {
        if (typeof host.eventOn === 'function') {
            host.eventOn(EVT_ENDED, handler);
            return 'eventOn:' + EVT_ENDED;
        }
        var bus = host.bus;
        if (bus && typeof bus.on === 'function') {
            var direct = false;
            try { bus.on(EVT_ENDED, handler); direct = true; } catch (e) { direct = false; }
            // 无论直连是否成功都挂一个兜底；指纹会挡掉重复
            var wrapped = function () { setTimeout(function () { handler(null); }, host.delay == null ? 400 : host.delay); };
            try { bus.on('message_received', wrapped); } catch (e) {}
            return direct ? 'bus:' + EVT_ENDED + '+message_received' : 'bus:message_received+' + (host.delay || 400) + 'ms';
        }
        return 'none';
    }

    /**
     * 装上钩子。全参数可注入，便于在插件里跑（插件拿不到 eventOn 也能用）。
     * 幂等：重复调用返回同一个 keeper。
     *
     * @param {object} options
     *   Mvu      显式传入 Mvu 对象
     *   eventOn  显式传入事件订阅函数
     *   bus      ST eventSource（没有 eventOn 时使用）
     *   store    {get,set} 私有持久化；默认 localStorage
     *   salt     世界盐，决定数值分布
     *   debug    打日志
     *   mirror   是否把战斗数据投影写回 stat_data.__woa_worn（默认关）
     *   onReconcile 每次 reconcile 后的回调 (result, data)
     */
    function install(options) {
        options = options || {};
        if (root.__WOA_ITEM_KEEPER_INSTALLED__) return root.__WOA_ITEM_KEEPER__;

        var Mvu = resolveMvu(options.Mvu);
        if (!Mvu) {
            console.warn('[ItemKeeper] 未检测到 MVU，跳过接线（不影响插件其他功能）');
            return null;
        }

        var KEY = 'woa.itemkeeper.' + (options.scope || 'default');
        var store = options.store || makeLocalStore(KEY);
        var keeper = createKeeper({
            salt: options.salt || '',
            log: options.debug ? function (m) { console.info('[ItemKeeper]', m); } : function () {},
            store: store,
            // 运行时只出品质原型；数值等正文 AI 写回后再读。
            random: false,
            lexicon: options.lexicon,
            // 世界规则包直通：对象或 () => pack 都行，不给就退回内置刻度
            pack: options.pack
        });

        var lastFp = '';
        var onEnded = function (variables) {
            try {
                var data = variables && variables.stat_data ? variables : Mvu.getCurrentMvuData();
                if (!data || !data.stat_data) return;
                var fp = bucketFingerprint(data.stat_data);
                if (fp === lastFp) return;
                lastFp = fp;

                var r = keeper.reconcile(data.stat_data);

                if (options.mirror && r.bound) {
                    var mirror = {};
                    Object.keys(r.items).forEach(function (k) {
                        var it = r.items[k];
                        if (it.archived) return;
                        mirror[k] = { slot: it.slot, atk: it.base && it.base.atk, fx: it.effects.map(function (e) { return e.name; }) };
                    });
                    data.stat_data.__woa_worn = mirror;
                    if (typeof Mvu.replaceCurrentMvuData === 'function') Mvu.replaceCurrentMvuData(data);
                }
                if (typeof options.onReconcile === 'function') options.onReconcile(r, data);
            } catch (e) {
                console.error('[ItemKeeper] reconcile 失败', e);
            }
        };

        var mode = subscribeEnded({
            eventOn: options.eventOn,
            bus: options.bus,
            delay: options.delay
        }, onEnded);

        root.__WOA_ITEM_KEEPER_INSTALLED__ = true;
        root.__WOA_ITEM_KEEPER__ = keeper;
        root.__WOA_ITEM_KEEPER_MODE__ = mode;
        if (mode === 'none') console.warn('[ItemKeeper] 没有可用的订阅通道，仅保留手动 reconcile()');
        else console.info('[ItemKeeper] 已接管物品维护（' + mode + '；只读背包/装备/技能）');
        return keeper;
    }

    /** 手动触发一次（UI 刷新、或宿主事件缺失时兜底）。 */
    function reconcileNow(options) {
        var Mvu = resolveMvu(options && options.Mvu);
        if (!Mvu) return null;
        var keeper = root.__WOA_ITEM_KEEPER__;
        if (!keeper) return null;
        var data = Mvu.getCurrentMvuData();
        return data && data.stat_data ? keeper.reconcile(data.stat_data) : null;
    }

    return {
        install: install,
        reconcileNow: reconcileNow,
        createKeeper: createKeeper,
        forge: forge,
        cardBaseOf: cardBaseOf,
        registerCrafted: registerCrafted,
        forgetCrafted: forgetCrafted,
        diff: diff,
        discover: discover,
        defaultPack: defaultPack,
        readBuckets: readBuckets,
        slotOf: slotOf,
        tierOf: tierOf,
        derive: derive,
        equipItem: equipItem,
        unequipItem: unequipItem,
        recalcExtra: recalcExtra,
        useItem: useItem,
        healthMatch: healthMatch,
        manaMatch: text => text.match(MANA_RE),
        consumableCards: consumableCards,
        consumableCardsFromItems: consumableCardsFromItems,
        consumeFromBag: consumeFromBag,
        addToBag: addToBag,
        countOf: countOf,
        qualityOf: qualityOf,
        addAttrPoint: addAttrPoint,
        describeAction: describeAction,
        tierCoefByLevel: tierCoefByLevel,
        tierCoefByName: tierCoefByName,
        _hash32: hash32
    };
})();

if (typeof globalThis !== 'undefined' && !globalThis.ItemKeeper) globalThis.ItemKeeper = ItemKeeper;

export default ItemKeeper;
export const install = ItemKeeper.install;
export const reconcileNow = ItemKeeper.reconcileNow;
export const createKeeper = ItemKeeper.createKeeper;
export const discover = ItemKeeper.discover;
export const defaultPack = ItemKeeper.defaultPack;
export const registerCrafted = ItemKeeper.registerCrafted;
export const derive = ItemKeeper.derive;
export const equipItem = ItemKeeper.equipItem;
export const unequipItem = ItemKeeper.unequipItem;
export const useItem = ItemKeeper.useItem;
export const consumableCards = ItemKeeper.consumableCards;
export const consumableCardsFromItems = ItemKeeper.consumableCardsFromItems;
export const consumeFromBag = ItemKeeper.consumeFromBag;
export const addToBag = ItemKeeper.addToBag;
export const countOf = ItemKeeper.countOf;
export const qualityOf = ItemKeeper.qualityOf;
export const addAttrPoint = ItemKeeper.addAttrPoint;
export const describeAction = ItemKeeper.describeAction;
