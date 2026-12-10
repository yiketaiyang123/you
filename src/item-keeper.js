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

    // 卡里的「类型」字段是作者/正文 AI 填的，优先信它；认不出再用名字兜底
    var SLOT_RULES = [
        { slot: 'weapon', re: /剑|刀|斧|锤|枪|矛|戟|弓|弩|杖|棍|鞭|爪|匕|刃|镰|拳套|法器|水晶球|魔导书|符|扇|轮|链|钩|刺|针|sword|blade|axe|hammer|spear|lance|bow|staff|wand|dagger|scythe|mace|claw|whip|gun|rifle|pistol/i },
        { slot: 'armor', re: /甲|衣|袍|服|靴|鞋|盔|帽|盾|护腕|护手|臂|披风|斗篷|面罩|腰带|护腿|armor|armour|robe|cloak|boots|shoe|helmet|helm|shield|glove|gauntlet|belt|mail|greave/i },
        { slot: 'trinket', re: /戒|项链|吊坠|护符|坠|镯|环|饰|徽章|印记|耳|冠|面具|眼|ring|amulet|necklace|pendant|bracelet|talisman|charm|brooch|crown|mask/i },
        { slot: 'consumable', re: /药|丹|剂|卷轴|炸弹|雷|食|饮|酒|肉|果|香|粉|油|potion|elixir|scroll|bomb|food|drink|wine|meat|herb mix/i },
        { slot: 'material', re: /矿|草|皮|骨|木|石|晶|尘|丝|锭|核|材料|源质|羽毛|鳞|牙|血|精华|ore|ingot|leather|bone|wood|stone|crystal|dust|silk|essence|feather|scale|hide/i }
    ];

    // 技能条目按「类型」区分，不参与槽位判定
    var SKILL_KINDS = /战技|武技|剑技|刀法|拳法|身法|魔法|法术|咒|术|秘法|神术|权能|法则|要素|被动|天赋|功法|心法/;

    var SLOT_KEYS = ['weapon', 'armor', 'trinket', 'consumable', 'material'];

    function slotOf(item, bucket, pack) {
        if (bucket === 'skill') return 'skill';
        var type = String(item && item['类型'] || '');
        if (SKILL_KINDS.test(type)) return 'skill';

        // 卡自己的类型词表优先（worldPack.slots）—— 换卡时不用改正则
        var words = pack && pack.slots;
        if (words) {
            var nm0 = String(item && (item['名称'] || item['名字']) || '');
            for (var a = 0; a < SLOT_KEYS.length; a++) {
                var list = words[SLOT_KEYS[a]] || [];
                for (var b = 0; b < list.length; b++) {
                    if (list[b] && type.indexOf(list[b]) >= 0) return SLOT_KEYS[a];
                }
            }
            for (var c = 0; c < SLOT_KEYS.length; c++) {
                var l2 = words[SLOT_KEYS[c]] || [];
                for (var d = 0; d < l2.length; d++) {
                    if (l2[d] && nm0.indexOf(l2[d]) >= 0) return SLOT_KEYS[c];
                }
            }
        }

        for (var i = 0; i < SLOT_RULES.length; i++) {
            if (SLOT_RULES[i].re.test(type)) return SLOT_RULES[i].slot;
        }
        var name = String(item && (item['名称'] || item['名字']) || '');
        for (var j = 0; j < SLOT_RULES.length; j++) {
            if (SLOT_RULES[j].re.test(name)) return SLOT_RULES[j].slot;
        }
        return bucket === 'equip' ? 'trinket' : bucket === 'skill' ? 'skill' : 'material';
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
     * 检定修正的数值区间——《品质效果限定·检定修正表》原文：
     *   稀有 +[1-2] ｜ 史诗 +[3-5] ｜ 传说 +[6-8] ｜ 神话 +[8-10]（命中/闪避）
     *   五维检定：稀 +[1-2] ｜ 史 +[1-3] ｜ 传 +[3-4] ｜ 神 +[5-6]
     *   生产检定：稀 +[2-4] ｜ 史 +[5-7] ｜ 传 +[8-10] ｜ 神 +[11-15]
     *   普通/优良：无检定词条（只有固伤/资源）
     * 下标 = grade(1..4) - 1，即 [稀有, 史诗, 传说, 神话]。
     */
    var CHECK_RANGES = {
        attack: [[1, 2], [3, 5], [6, 8], [8, 10]],
        init: [[1, 2], [1, 4], [3, 7], [5, 10]],
        save: [[1, 2], [2, 3], [4, 5], [6, 8]],
        opposed: [[1, 2], [2, 3], [4, 5], [6, 8]],
        craft: [[2, 4], [5, 7], [8, 10], [11, 15]],
        attr: [[1, 2], [1, 3], [3, 4], [5, 6]]
    };
    var CHECK_LABEL = {
        attack: '命中检定', init: '先攻检定', save: '豁免检定',
        opposed: '对抗检定', craft: '生产检定'
    };

    // 固伤区间（《品质效果限定·品质数值总表》），下标 = grade
    var FLAT_RANGES = [[5, 25], [45, 85], [120, 180], [220, 450], [600, 1100], [1400, 2500]];

    var DEFAULT_ATTRS = ['力量', '敏捷', '体质', '智力', '精神'];

    /**
     * 词条池 = 检定（按品质缩放）+ 固伤 + 暴击；属性检定由 attrs 动态生成。
     * 属性名换了，词条跟着换，计算方式不变。
     * @param {object} pack  世界规则包
     * @param {number} grade 特效档 0-4（普通..神话）
     */
    function buildModPool(pack, grade) {
        var attrs = (pack && pack.attrs && pack.attrs.length) ? pack.attrs : DEFAULT_ATTRS;
        var g = Math.max(0, Math.min(4, Number(grade) || 0));
        var out = [];

        if (g >= 1) {
            var k = g - 1;
            ['attack', 'init', 'save', 'opposed', 'craft'].forEach(function (id) {
                var r = CHECK_RANGES[id][k];
                out.push({ id: 'check.' + id, text: CHECK_LABEL[id], lo: r[0], hi: r[1], scope: id === 'craft' ? 'craft' : id });
            });
            attrs.forEach(function (a, i) {
                var r = CHECK_RANGES.attr[k];
                out.push({ id: 'check.attr' + i, text: String(a) + '检定', lo: r[0], hi: r[1], scope: 'attr', attr: String(a) });
            });
            var crit = [3, 5, 6, 8][k];
            out.push({ id: 'mod.crit', text: '暴击率', lo: crit, hi: crit + 3, scope: 'crit' });
        }

        // 固伤：优起才有（普 0 词条，用不上；优只有这一档）
        var flat = FLAT_RANGES[Math.min(5, g + 1)] || FLAT_RANGES[1];
        out.push({ id: 'mod.flat', text: '固定伤害', lo: flat[0], hi: flat[1], scope: 'damage' });

        return out;
    }

    // 战斗特效：按触发时机分组，稀有起才有
    var EFFECT_POOL = [
        { id: 'counter', name: '反击', grade: 1, when: '被近战命中后', text: '以一半伤害反击一次' },
        { id: 'firststrike', name: '先攻', grade: 1, when: '战斗开始', text: '首回合行动轴 +3' },
        { id: 'lifesteal', name: '吸血', grade: 1, when: '造成伤害后', text: '回复伤害的 15%' },
        { id: 'pierce', name: '破甲', grade: 1, when: '命中时', text: '无视目标 20% 装备减免' },
        { id: 'combo', name: '连击', grade: 1, when: '攻击时', text: '15% 追加一次半伤攻击' },
        { id: 'frost', name: '霜冻', grade: 1, when: '命中时', text: '12% 使目标减速，持续 2 回合' },
        { id: 'burn', name: '灼烧', grade: 1, when: '命中时', text: '每回合造成 3% 最大生命的持续伤害' },
        { id: 'poison', name: '中毒', grade: 1, when: '命中时', text: '每回合损失 2% 当前生命，可叠加' },
        { id: 'stun', name: '眩晕', grade: 2, when: '暴击时', text: '目标失去下一次行动' },
        { id: 'shield', name: '护盾', grade: 2, when: '战斗开始', text: '获得 15% 最大生命的护盾' },
        { id: 'thorns', name: '反伤', grade: 2, when: '受击时', text: '反弹所受伤害的 25%' },
        { id: 'dodge', name: '闪避', grade: 2, when: '被攻击时', text: '10% 完全闪避' },
        { id: 'execute', name: '处决', grade: 2, when: '目标生命低于 25%', text: '伤害 +50%' },
        { id: 'silence', name: '沉默', grade: 2, when: '命中时', text: '目标 2 回合内无法使用技能' },
        { id: 'dispel', name: '驱散', grade: 2, when: '命中时', text: '移除目标一个增益' },
        { id: 'chain', name: '连锁', grade: 3, when: '命中时', text: '溅射至相邻目标，伤害 40%' },
        { id: 'echo', name: '回响', grade: 3, when: '施法后', text: '下回合该技能冷却 -1' },
        { id: 'timefold', name: '时序裂隙', grade: 4, when: '每 3 回合', text: '获得一次额外行动' }
    ];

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
    // 若某张卡确实有「装备 +生命上限」的设定，在 worldPack.bonusRatio 里配。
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
            attrs: DEFAULT_ATTRS,
            // 语义槽 → 卡内原词。内置包对应命定之诗 v4.3 的五维。
            // 没有这一层，world_pack.mapAttrs() 拿不到任何数值（换卡时尤其致命）。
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
            // 这是 T7「战斗内核接 pack」的前置：谁先动都必须过 test_world_pack 的等价断言，
            // 否则会出现「一次改两边，测试还全绿」，因为测试用的也是同一份包。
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
     * 按品质上限加权抽特效。
     * 权重 = 2^(-|grade - cap|)：cap 档权重 1，低一档 0.5，低两档 0.25。
     * 效果是「高品几乎必出本档特效，但仍保留小概率出低档」，不至于千篇一律。
     */
    function pickEffects(rng, cap, count) {
        var pool = EFFECT_POOL.filter(function (e) { return e.grade <= cap; })
            .map(function (e) {
                return { e: e, w: Math.pow(2, -Math.abs(e.grade - cap)) };
            });
        var out = [];
        for (var k = 0; k < count && pool.length; k++) {
            var total = 0;
            for (var i = 0; i < pool.length; i++) total += pool[i].w;
            var r = rng() * total, idx = 0;
            for (; idx < pool.length; idx++) { r -= pool[idx].w; if (r <= 0) break; }
            if (idx >= pool.length) idx = pool.length - 1;
            var e = pool.splice(idx, 1)[0].e;
            out.push({ id: e.id, name: e.name, when: e.when, text: e.text, grade: e.grade });
        }
        return out;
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

    function forge(item, bucket, salt, pack, opts) {
        opts = opts || {};
        var name = String(item && (item['名称'] || item['名字']) || '').trim();
        var quality = String(item && item['品质'] || '').trim();
        var slot = opts.slot || slotOf(item, bucket, pack);

        // 制作过的：直接还原那件成品（跨槽位一致，重开存档一致）
        var made = CRAFTED[craftedKey(name, quality, slot)];
        if (made) {
            return Object.assign({}, JSON.parse(JSON.stringify(made)), {
                unique: false,
                raw: String(item && item['效果'] ? JSON.stringify(item['效果']) : ''),
                fromCraft: true
            });
        }

        var tier = tierOf(quality, pack);

        // 「唯一」不走随机表：原样保留，战斗时按同 grade 中位数兜底
        if (!tier) {
            return {
                name: name, slot: slot, quality: quality, unique: true,
                base: null, mods: [], effects: [], raw: String(item['效果'] ? JSON.stringify(item['效果']) : ''),
                parsed: false
            };
        }

        var rng = rngFrom(hash32([salt || '', name, quality, slot].join('|')));
        var base = baseFor(rng, slot, tier.name, pack, opts.ratio);
        var bonus = null;
        var BR = (pack && pack.bonusRatio) || BONUS_RATIO;
        if (base && slot === 'armor' && base.def && BR.armor.hpPerDef > 0) {
            bonus = { hp: Math.round(base.def * BR.armor.hpPerDef) };
        } else if (base && slot === 'trinket' && base.check && BR.trinket.mpPerCheck > 0) {
            bonus = { mp: Math.round(base.check * BR.trinket.mpPerCheck) };
        }
        var out = {
            name: name, slot: slot, quality: quality, unique: false,
            base: base,
            bonus: bonus,
            mods: [],
            effects: [],
            parsed: true
        };

        // 属性词条：不重复抽取。材料/半成品不写战斗词条（卡：只写 DC 修正与材料特性）。
        var isMaterial = slot === 'material';
        var pool = isMaterial ? [] : buildModPool(pack, tier.grade);
        for (var i = 0; i < tier.mods && pool.length; i++) {
            var m = pool.splice(Math.floor(rng() * pool.length), 1)[0];
            out.mods.push({ id: m.id, text: m.text, value: intIn(rng, m.lo, m.hi), scope: m.scope, attr: m.attr });
        }

        // 特效：稀有起才有。按「离本档上限越近权重越高」抽，
        // 否则传说会抽到 grade1 的中毒，手感全失。
        if (tier.effects > 0 && !isMaterial) {
            var picked = pickEffects(rng, tier.grade, tier.effects);
            out.effects = picked;
        }

        return out;
    }

    /* ============================ 七、快照差异 ============================ */

    // 字段别名：不为某一张卡写死；按顺序取第一个存在的
    var BUCKETS = [
        { key: 'bag', labels: ['背包', '行囊', '物品', '物品栏', 'inventory', 'items', 'bag'] },
        { key: 'equip', labels: ['装备', '装备栏', 'equipment', 'equips', 'gear'] },
        { key: 'skill', labels: ['技能', '技能栏', 'abilities', 'skills', 'skill'] }
    ];
    var HERO_KEYS = ['主角', '角色', '玩家', '我', 'player', 'character', 'protagonist'];

    function pick(obj, labels) {
        for (var i = 0; i < labels.length; i++) {
            if (obj && Object.prototype.hasOwnProperty.call(obj, labels[i])) return obj[labels[i]];
        }
        return undefined;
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
            var v = found ? hero[found.label] : pick(hero, b.labels);
            out[b.key] = (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};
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

    function heroOf(statData) { return pick(statData, HERO_KEYS) || {}; }

    function slotDefaultPos(slot) {
        return slot === 'weapon' ? '右手' : slot === 'armor' ? '躯干' : slot === 'trinket' ? '饰品' : '随身';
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
        Object.keys(buckets.equip).forEach(function (n) {
            // 穿戴后记录可能还挂在 bag: 下（换桶不重掷），按名字回退即可
            var rec = items && (items['equip:' + n] || items['bag:' + n]);
            if (!rec) return;
            var b = rec.base || {};
            atk += b.atk || 0;
            def += b.def || 0;
            check += b.check || 0;
            if (Array.isArray(rec.mods)) equipMods.push.apply(equipMods, rec.mods);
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
        var src = hero['属性'] || {};
        var attrs = {};
        attrNames.forEach(function (n) { attrs[n] = Number(src[n] || 0); });
        // 卡里还有别的纯数值属性（不在包里）也带上：只用于展示，不参与语义映射
        Object.keys(src).forEach(function (n) {
            if (attrs[n] !== undefined) return;
            var v = src[n];
            if (v === null || typeof v === 'object') return;
            var num = Number(v);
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

        return {
            level: lv,
            tier: tierName,
            tierIndex: tierIndexByLevel(lv),
            tierCoef: tierCoefByName(tierName, pack) !== null ? tierCoefByName(tierName, pack) : tierCoefByLevel(lv, pack),
            attrPoints: Number(hero['属性点'] || 0),
            attrs: attrs,
            attrSlots: attrSlots,
            equipAtk: atk, equipDef: def, equipCheck: check, equipMods: equipMods,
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
        var item = bag[name];
        var rec = items && (items['bag:' + name] || items['equip:' + name]);
        var pos = position || item['位置'] || slotDefaultPos(rec && rec.slot);

        var displaced = null;
        Object.keys(equip).forEach(function (k) {
            var kpos = equip[k]['位置'] || '随身';
            if (kpos === pos) { bag[k] = equip[k]; delete equip[k]; displaced = k; }
        });

        equip[name] = Object.assign({}, item, { 位置: pos });
        delete bag[name];
        return { ok: true, name: name, position: pos, displaced: displaced };
    }

    /** 卸装备：装备 → 背包 */
    function unequipItem(statData, items, name) {
        var buckets = readBuckets(statData);
        var bag = buckets.bag, equip = buckets.equip;
        if (!Object.prototype.hasOwnProperty.call(equip, name)) {
            return { ok: false, reason: 'not_equipped', name: name };
        }
        bag[name] = equip[name];
        delete equip[name];
        return { ok: true, name: name };
    }

    /* 使用消耗品：扣数量；能从「效果」文本里读出的数值顺手结算，读不出就只扣数量 */
    var HEAL_RE = /(?:恢复|回复|治疗|愈合)[^0-9]{0,6}(\d+)/;
    var MANA_RE = /(?:法力|魔力|灵力|MP|mp)[^0-9]{0,6}(\d+)/;

    function useItem(statData, items, name, times) {
        var buckets = readBuckets(statData);
        var bag = buckets.bag;
        if (!Object.prototype.hasOwnProperty.call(bag, name)) {
            return { ok: false, reason: 'not_in_bag', name: name };
        }
        var n = Math.max(1, Number(times) || 1);
        var entry = bag[name];
        var have = Number(entry['数量'] == null ? 1 : entry['数量']);
        if (have < n) return { ok: false, reason: 'not_enough', name: name, have: have, need: n };

        var rec = items && (items['bag:' + name] || items['equip:' + name]);
        var hero = heroOf(statData);
        var applied = {};

        // 效果文本 → 数值（卡的效果是纯文本 map，能解析就解析，不能就算了）
        var texts = [];
        var eff = entry['效果'];
        if (eff && typeof eff === 'object') Object.keys(eff).forEach(function (k) { texts.push(k + '：' + eff[k]); });
        if (entry['描述']) texts.push(String(entry['描述']));
        var blob = texts.join('；');

        var heal = blob.match(HEAL_RE);
        if (heal && hero['生命值'] && hero['生命值']['上限']) {
            var cap = Number(hero['生命值']['上限']['_基础'] || 0) + Number(hero['生命值']['上限']['额外'] || 0);
            var before = Number(hero['生命值']['当前'] || 0);
            hero['生命值']['当前'] = Math.min(cap, before + Number(heal[1]));
            applied.hp = hero['生命值']['当前'] - before;
        }
        var mana = blob.match(MANA_RE);
        if (mana && hero['法力值'] && hero['法力值']['上限']) {
            var mcap = Number(hero['法力值']['上限']['_基础'] || 0) + Number(hero['法力值']['上限']['额外'] || 0);
            var mb = Number(hero['法力值']['当前'] || 0);
            hero['法力值']['当前'] = Math.min(mcap, mb + Number(mana[1]));
            applied.mp = hero['法力值']['当前'] - mb;
        }

        var left = have - n;
        if (left <= 0) delete bag[name]; else entry['数量'] = left;

        return {
            ok: true, name: name, used: n, left: Math.max(0, left),
            slot: rec ? rec.slot : 'consumable',
            applied: applied,
            effectText: blob.slice(0, 120),
            parsed: Object.keys(applied).length > 0
        };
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
                    out[b.key][n] = { q: it['品质'] || '', t: it['类型'] || '', n: it['数量'] || 1 };
                });
            });
            return out;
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
                // 卡里的物品名是 map 的 key，条目本身没有「名称」字段；
                // 补进去，否则 rec.name 为空，UI 与日志全是一串空白。
                var src = Object.assign({}, x.item, { 名称: x.name });
                var rec = forge(src, x.bucket, opts.salt, packNow());
                rec.uid = [x.bucket, x.name].join(':');
                rec.firstSeen = Date.now();
                rec.count = Number(x.item['数量'] || 1);
                s.items[rec.uid] = rec;
                bound++;
                log('绑定 ' + x.name + ' → ' + rec.slot + (rec.effects.length ? ' · ' + rec.effects.map(function (e) { return e.name; }).join('/') : ''));
            });

            // 已存在：只同步数量与品质漂移，绝不重掷
            d.changed.forEach(function (x) {
                var uid = [x.bucket, x.name].join(':');
                var rec = s.items[uid];
                if (!rec) return;
                rec.count = Number(x.item['数量'] || 1);
                if (x.item['品质'] && x.item['品质'] !== rec.quality) rec.qualityDrift = x.item['品质'];
                updated++;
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
     * 三级：别名命中 → 形状启发 → 放弃（返回 null，调用方走默认路径）。
     *
     * 形状启发的依据：MVU 卡的容器一定是 `{ 物品名: { 品质|quality, 类型|type, ... } }`。
     * 这和命名无关，所以能通吃中文卡、英文卡、以及把背包塞在「行囊/储物袋/次元袋」里的卡。
     */
    var QUALITY_KEYS = ['品质', '品质等级', '稀有度', 'quality', 'rarity', 'tier', 'grade'];
    var POS_KEYS = ['位置', '部位', 'slot', 'position', 'equipped'];

    function looksLikeItemContainer(v) {
        if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
        var names = Object.keys(v);
        if (!names.length) return false;
        var hit = 0, total = 0;
        for (var i = 0; i < Math.min(names.length, 8); i++) {
            var it = v[names[i]];
            if (!it || typeof it !== 'object' || Array.isArray(it)) continue;
            total++;
            if (pick(it, QUALITY_KEYS) !== undefined) hit++;
        }
        if (!total) {
            // 空对象也算候选：新开局背包常常是 {}
            return names.length === 0;
        }
        return hit / total >= 0.6;
    }

    function hasPos(v) {
        var names = Object.keys(v || {});
        for (var i = 0; i < Math.min(names.length, 8); i++) {
            var it = v[names[i]];
            if (it && typeof it === 'object' && pick(it, POS_KEYS) !== undefined) return true;
        }
        return false;
    }

    /**
     * @returns {{heroKey:string|null, buckets:Object, via:string}}
     *   buckets[key] = { label, weak } —— label 是真实字段名
     */
    function discover(statData) {
        statData = statData || {};
        var out = { heroKey: null, buckets: {}, via: 'alias' };

        // 一级：别名
        var heroKey = null;
        for (var i = 0; i < HERO_KEYS.length; i++) {
            if (statData[HERO_KEYS[i]] && typeof statData[HERO_KEYS[i]] === 'object') { heroKey = HERO_KEYS[i]; break; }
        }
        if (heroKey) {
            out.heroKey = heroKey;
            var hero = statData[heroKey];
            BUCKETS.forEach(function (b) {
                for (var j = 0; j < b.labels.length; j++) {
                    if (hero[b.labels[j]] && typeof hero[b.labels[j]] === 'object') {
                        out.buckets[b.key] = { label: b.labels[j], weak: false };
                        break;
                    }
                }
            });
            // 技能栏最常见的别名是「功法/法术」，别名表兜不住时靠形状
        }

        // 二级：形状启发，补上别名没找到的桶
        var need = ['bag', 'equip', 'skill'].filter(function (k) { return !out.buckets[k]; });
        if (need.length && heroKey) {
            out.via = out.via === 'alias' ? 'alias+shape' : 'shape';
            var h = statData[heroKey] || {};
            var cands = Object.keys(h).filter(function (k) {
                return k.charAt(0) !== '_' && looksLikeItemContainer(h[k]);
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
                        if (k === 'bag' && /背包|行囊|物品|储物|袋|inventory|bag|item/i.test(name)) { out.buckets.bag = { label: name, weak: true }; break; }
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
export const addAttrPoint = ItemKeeper.addAttrPoint;
export const describeAction = ItemKeeper.describeAction;
