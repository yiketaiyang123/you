/**
 * WOA · 生产内核（Craft Keeper）
 * ------------------------------------------------------------
 * 只做一件事：把「角色往炉子/釜/灶/案板上放了一堆材料」这件事，
 * 按角色卡自己的《生产制作协议》算成一次确定的结果。
 *
 * 权力边界（核心原则第 1 条：插件本地能完成的，绝不麻烦 AI）：
 *   - 掷骰、比 DC、扣材料、定数值区间：全在本地。
 *   - 正文 AI 只拿到「发生了什么」的一句话，负责描写炉火与锤声。
 *
 * 数值来源（全部照抄《命定之诗与黄昏之歌 v4.3》，非估算）：
 *   《生产制作协议》    DC 基准 / 评估档 / 精益求精阈值 / 投入损耗 / 数值区间
 *   《品质效果限定》    材料 DC 修正 / 生产加成表 / 检定修正表
 *   《核心数值总表》    生产资源消耗 / 层级与品质对照
 *
 * 修正值（v1.1 新增，用户 2026-12-09 纠正）：
 *   卡的公式是「核心属性 + 各检定修正 + d20」，而「各检定修正」来自
 *   装备、技能、以及背包里那些不装备也生效的奇物（比如一枚智力+2 的骰子）。
 *   所以 DC 不是死的：生产检定、五维检定、生产加成的 DC 减免共同决定成败。
 *   神话档搓不出来，不是 DC 不可达，而是「没学对应技能、没穿对应装备」。
 *
 * 不依赖酒馆，纯函数，可直接 node 跑测试。
 */
import {
    CRAFT_EXP as CRAFT_EXP_TABLE,
    CRAFT_TIME_BASE, CRAFT_TIME_QUALITY,
    CRAFT_FORMS as CRAFT_FORMS_TABLE,
    FORM_SLOT as FORM_SLOT_TABLE,
    CRAFT_INDUSTRIES, industryOf,
} from './craft-rules.js';
import { LEXICON } from './lexicon_data.js';

const Craft = (function () {
    'use strict';

    /* ============================ 一、卡内权威表 ============================ */

    // 《生产制作协议》第二阶段·1：DC基准
    var BASE_DC = {
        '普通': 6, '优良': 10, '稀有': 16, '史诗': 22, '传说': 30, '神话': 40
    };

    // 《品质效果限定规则》材料/半成品DC修正：最终DC = 基础DC + Σ各投入材料DC
    var MAT_DC = {
        '普通': [0, 0], '优良': [1, 2], '稀有': [3, 5],
        '史诗': [6, 9], '传说': [10, 15], '神话': [16, 25]
    };

    // 《核心数值总表》生产对应品质消耗(MP/SP/HP)，单件总量
    var CRAFT_COST = {
        '普通': [50, 100], '优良': [100, 400], '稀有': [400, 1000],
        '史诗': [1000, 2000], '传说': [2000, 4500], '神话': [4500, 7000]
    };

    // 《生产制作协议》第一阶段·2：行业对应核心属性
    var INDUSTRY = {
        '锻造': { attr: '力量', slot: 'weapon', cost: { hp: 0.3, sp: 0.7 } },
        '炼金': { attr: '智力', slot: 'consumable', cost: { mp: 0.9, sp: 0.1 } },
        '烹饪': { attr: '精神', slot: 'consumable', cost: { sp: 0.8, hp: 0.2 } },
        '裁缝': { attr: '敏捷', slot: 'armor', cost: { sp: 0.6, hp: 0.4 } }
    };

    var TYPES = { BASIC: '基础加工', SEMI: '半成品', FINAL: '成品' };
    var GRADES = { CRIT_FAIL: '大失败', FAIL: '失败', OK: '成功', REFINE: '精益求精' };
    /** 等级 → 罗马数字（修订版：词缀等级一律 Ⅰ–Ⅵ）。 */
    var ROMAN_LV = ['', 'Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ'];

    // 品质 → 层级序号（普通=1 ... 神话=6），与《核心数值总表》层级/品质对照一致
    var QUALITY_ORDER = ['普通', '优良', '稀有', '史诗', '传说', '神话'];

    // 精益求精阈值：《生产制作协议》第二阶段·1「总值≥DC+20-精益求精修正」
    var REFINE_GAP = 20;

    var DEFAULT_ATTRS = ['力量', '敏捷', '体质', '智力', '精神'];

    var SLOT_LABEL = {
        weapon: '武器', armor: '防具', trinket: '饰品',
        consumable: '消耗品', material: '材料', skill: '技能'
    };

    /* ============================ 二、基础工具 ============================ */

    // FNV-1a：字符串 → 32 位种子（与 item-keeper 同一算法，保证同名同值）
    function hash32(str) {
        var h = 0x811c9dc5;
        for (var i = 0; i < str.length; i++) {
            h ^= str.charCodeAt(i);
            h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
        }
        return h >>> 0;
    }

    // mulberry32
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

    function intIn(rng, lo, hi) {
        if (hi <= lo) return Math.round(lo);
        return Math.floor(lo + rng() * (hi - lo + 1));
    }

    function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

    function qualityName(q) {
        var s = String(q || '').trim();
        for (var i = 0; i < QUALITY_ORDER.length; i++) {
            if (s === QUALITY_ORDER[i]) return s;
            if (s.indexOf(QUALITY_ORDER[i]) === 0) return QUALITY_ORDER[i];
        }
        if (/唯一|专属|独立/.test(s)) return null; // 唯一品质无法生产
        return QUALITY_ORDER[0];
    }

    function qualityIndex(q) {
        var n = qualityName(q);
        var i = QUALITY_ORDER.indexOf(n);
        return i < 0 ? 1 : i + 1;
    }

    function downGrade(q) {
        var n = qualityName(q);
        var i = QUALITY_ORDER.indexOf(n);
        return i <= 0 ? QUALITY_ORDER[0] : QUALITY_ORDER[i - 1];
    }

    /* ============================ 三、配方 ============================ */

    /**
     * 归一化一份配方草案。
     * @param {object} spec
     *   spec.type      '基础加工'|'半成品'|'成品'
     *   spec.name      产物名（成品/半成品必填；基础加工可为空，用「材料名+加工」）
     *   spec.industry  '锻造'|'炼金'|'烹饪'|'裁缝'（基础加工可为空）
     *   spec.quality   目标品质
     *   spec.coreAttr  核心属性（缺省按行业推断）
     *   spec.materials [{ name, quality, count, dc? }]  count 为「单件」消耗
     *   spec.tools     [{ name, dc }]  工具/图纸的 DC 减免（正数，内部转负）
     */
    function normalizeSpec(spec) {
        spec = spec || {};
        var rawType = String(spec.type || '').trim();
        var type;
        if (rawType === TYPES.BASIC || /^(basic|加工|基础)$/i.test(rawType)) type = TYPES.BASIC;
        else if (rawType === TYPES.SEMI || /^(semi|半成品)$/i.test(rawType)) type = TYPES.SEMI;
        else type = TYPES.FINAL;   // 未标注按成品：有图纸才批量，最严格的一档

        var industry = spec.industry || '';
        var meta = INDUSTRY[industry] || null;

        var mats = (Array.isArray(spec.materials) ? spec.materials : []).map(function (m) {
            return {
                name: String(m && m.name || '').trim(),
                quality: qualityName(m && m.quality) || '普通',
                count: Math.max(1, Math.round(Number(m && m.count) || 1)),
                dc: (m && m.dc !== undefined && m.dc !== null) ? Number(m.dc) : null,
                // 材料特性：材料只有「品阶 / 用途域 / 数量」，特性是给成品抽词条的依据
                traits: (function (t) {
                    if (typeof t === 'string') return t.split(/[、,，\/]/).map(function (x) { return x.trim(); }).filter(Boolean);
                    return Array.isArray(t) ? t.map(function (x) { return String(x || '').trim(); }).filter(Boolean) : [];
                })((m && (m.traits || m['特性'])) || [])
            };
        }).filter(function (m) { return !!m.name; });

        var tools = (Array.isArray(spec.tools) ? spec.tools : []).map(function (t) {
            return { name: String(t && t.name || '').trim(), dc: Math.abs(Number(t && t.dc) || 0) };
        }).filter(function (t) { return !!t.name && t.dc > 0; });

        var category = String(spec.formCategory || spec.category || '').trim();
        var form = String(spec.form || '').trim();
        var slot = spec.slot || (category && FORM_SLOT_TABLE[category]) || (meta ? meta.slot : '');

        return {
            type: type,
            name: String(spec.name || '').trim(),
            industry: industry,
            quality: qualityName(spec.quality) || '普通',
            coreAttr: spec.coreAttr || (meta ? meta.attr : '力量'),
            materials: mats,
            tools: tools,
            category: category,
            form: form,
            slot: slot
        };
    }

    /**
     * 配方指纹：同样的「类型+行业+品质+单件材料配置」= 同一个配方。
     * 材料按名称排序，避免玩家调换摆放顺序导致「新配方」。
     */
    function recipeKey(spec) {
        var s = normalizeSpec(spec);
        var mats = s.materials.map(function (m) {
            return [m.name, m.quality, m.count].join('x');
        }).sort();
        return [s.type, s.industry, s.quality, s.coreAttr, s.category || '', s.form || '', mats.join('+')].join('#');
    }

    /* ============================ 四、修正值 ============================ */
    /*
     * 「各检定修正」有四个来源，全部要算：
     *   1. 装备栏里穿着的          （剑上的「力量检定+2」）
     *   2. 背包里没穿戴的奇物      （一枚骰子写着「智力+2」）
     *   3. 已学技能                （被动常驻；主动要玩家本轮手动勾选）
     *   4. 身份/背景               （ctx.identity，卡里写「身份[E]」）
     * 前三者都从物品条目里读，读法两种：
     *   a. 插件锻造过 → 用 rec.mods（插件自己算的，可信）
     *   b. 卡/正文 AI 写的 → 解析「标签」「效果」里的文本
     */

    function emptyMods() {
        return { attr: {}, craft: 0, dc: 0, refine: 0, lossCap: -1, critSafe: false, costReduce: 0, timeReduce: 0, detail: [] };
    }

    function signed(n) { return (n >= 0 ? '+' : '') + n; }

    /** 把物品条目的可读文本拼起来（标签 + 效果，不含「描述」，那是纯文风）。 */
    function textOf(item) {
        if (!item || typeof item !== 'object') return '';
        var parts = [];
        ['标签', 'tag', 'tags', '类型'].forEach(function (k) {
            var v = item[k];
            if (Array.isArray(v)) parts.push(v.join(' '));
            else if (typeof v === 'string' && v) parts.push(v);
        });
        var eff = item['效果'] || item['effects'];
        if (eff && typeof eff === 'object') {
            Object.keys(eff).forEach(function (k) { parts.push(k + ':' + eff[k]); });
        } else if (typeof eff === 'string') {
            parts.push(eff);
        }
        ['属性加成', '加成', '特性'].forEach(function (k) {
            if (typeof item[k] === 'string') parts.push(item[k]);
            else if (item[k] && typeof item[k] === 'object') parts.push(JSON.stringify(item[k]));
        });
        return parts.join(' ');
    }

    function toSigned(s) {
        var t = String(s || '').replace(/\s+/g, '');
        var neg = /^[-－—]/.test(t);
        var n = Number(t.replace(/[^0-9]/g, '')) || 0;
        return neg ? -n : n;
    }

    /**
     * 从一段卡面文本里抠出修正值。
     * 只认「明确带符号或带『检定』」的写法，避免把「精神伤害提升25%」当成属性。
     */
    function parseText(t, attrs) {
        var out = { attr: {}, craft: 0, dc: 0, refine: 0, lossCap: -1, critSafe: false, costReduce: 0, timeReduce: 0, labels: [] };
        if (!t) return out;
        var m;

        // 生产检定 +N（可叠加：《品质效果限定》允许同效果数值相加）
        var reCraft = /生产检定\s*[:：]?\s*([+\-±－]?\s*\d+)/g;
        while ((m = reCraft.exec(t))) {
            var v = toSigned(m[1]);
            out.craft += v;
            out.labels.push('生产检定' + signed(v));
        }

        // 生产加成的 DC 减免：DC -3 / DC -[4-5] / 生产DC-4
        var reDc = /(?:生产\s*)?DC\s*[:：]?\s*[-－—]\s*\[?\s*(\d+)/g;
        while ((m = reDc.exec(t))) {
            var d = Number(m[1]) || 0;
            if (d > 0) { out.dc += d; out.labels.push('DC-' + d); }
        }

        // 五维检定：力量检定+2 / 力量检定: -1
        (attrs && attrs.length ? attrs : DEFAULT_ATTRS).forEach(function (a) {
            var best = null;
            var reCheck = new RegExp(a + '\\s*检定\\s*[:：]?\\s*([+\\-±－]?\\s*\\d+)', 'g');
            while ((m = reCheck.exec(t))) {
                var val = toSigned(m[1]);
                if (best === null || Math.abs(val) > Math.abs(best)) best = val;
            }
            // 也接受「智力+2」这种直接写法（用户举的骰子例子）
            var reBare = new RegExp(a + '\\s*[+＋]\\s*(\\d+)', 'g');
            while ((m = reBare.exec(t))) {
                var val2 = Number(m[1]) || 0;
                if (best === null || val2 > best) best = val2;
            }
            if (best) {
                out.attr[a] = best;
                out.labels.push(a + '检定' + signed(best));
            }
        });

        // 精益求精阈值降低 [1-2]
        var reRef = /精益求精阈值(?:降低|下降)\s*\[?\s*(\d+)/g;
        while ((m = reRef.exec(t))) out.refine = Math.max(out.refine, Number(m[1]) || 0);

        // 失败保护：损毁降为 25%
        var reProt = /损毁降为\s*\[?\s*(\d+)\s*%?/g;
        while ((m = reProt.exec(t))) {
            var pct = (Number(m[1]) || 100) / 100;
            if (out.lossCap < 0 || pct < out.lossCap) out.lossCap = pct;
        }

        // 大失败豁免
        if (/大失败豁免|d20\s*=\s*1\s*(?:时)?可重骰/.test(t)) out.critSafe = true;

        // 资源消耗 -[3-5]%
        var reCost = /资源消耗\s*[-－—]\s*\[?\s*(\d+)/g;
        while ((m = reCost.exec(t))) out.costReduce = Math.max(out.costReduce || 0, (Number(m[1]) || 0) / 100);

        // 制作时间 -20~25%
        var reTime = /制作时间\s*[-－—]\s*\[?\s*(\d+)/g;
        while ((m = reTime.exec(t))) out.timeReduce = Math.max(out.timeReduce || 0, (Number(m[1]) || 0) / 100);

        return out;
    }

    /**
     * 汇总修正值。
     * @param {Array} sources [{ name, bucket:'equip'|'bag'|'skill', item, rec }]
     * @param {object} opts { attrs }
     */
    function collectMods(sources, opts) {
        opts = opts || {};
        var attrs = opts.attrs || DEFAULT_ATTRS;
        var out = emptyMods();

        (sources || []).forEach(function (src) {
            if (!src) return;
            var rec = src.rec || null;
            var name = src.name || (rec && rec.name) || '';
            var local = { attr: {}, craft: 0, dc: 0, refine: 0, lossCap: -1, critSafe: false, costReduce: 0, timeReduce: 0, labels: [] };
            var fromPlugin = false;

            // a) 插件侧数据优先
            if (rec && Array.isArray(rec.mods) && rec.mods.length) {
                rec.mods.forEach(function (mm) {
                    var v = Number(mm && mm.value) || 0;
                    if (!v) return;
                    if (mm.scope === 'attr' && mm.attr) {
                        local.attr[mm.attr] = Math.max(local.attr[mm.attr] || 0, v);
                        local.labels.push(mm.attr + '检定' + signed(v));
                        fromPlugin = true;
                    } else if (mm.id === 'check.craft') {
                        local.craft += v;
                        local.labels.push('生产检定' + signed(v));
                        fromPlugin = true;
                    } else if (mm.id === 'craft.dc') {
                        local.dc += Math.abs(v);
                        local.labels.push('DC-' + Math.abs(v));
                        fromPlugin = true;
                    }
                });
            }

            // b) 卡面文本补充（插件没算过的部分；同一属性取较大值，避免双算）
            var txt = parseText(textOf(src.item), attrs);
            Object.keys(txt.attr).forEach(function (a) {
                var v = txt.attr[a];
                if (local.attr[a] === undefined) {
                    local.attr[a] = v;
                    local.labels.push(a + '检定' + signed(v));
                }
            });
            var addCraft = (!fromPlugin || !local.craft) ? txt.craft : 0;
            if (addCraft) {
                local.craft += addCraft;
                local.labels.push('生产检定' + signed(addCraft));
            }
            if (txt.dc) {
                local.dc += txt.dc;
                local.labels.push('DC-' + txt.dc);
            }
            local.refine = Math.max(local.refine, txt.refine);
            local.critSafe = local.critSafe || txt.critSafe;
            local.costReduce = Math.max(local.costReduce, txt.costReduce);
            local.timeReduce = Math.max(local.timeReduce, txt.timeReduce);
            if (txt.lossCap >= 0) local.lossCap = (local.lossCap < 0 ? txt.lossCap : Math.min(local.lossCap, txt.lossCap));

            // 汇总到全局
            Object.keys(local.attr).forEach(function (a) {
                out.attr[a] = (out.attr[a] || 0) + local.attr[a];
            });
            out.craft += local.craft;
            out.dc += local.dc;
            out.refine = Math.max(out.refine, local.refine);
            out.costReduce = Math.max(out.costReduce, local.costReduce);
            out.timeReduce = Math.max(out.timeReduce, local.timeReduce);
            if (local.lossCap >= 0) out.lossCap = (out.lossCap < 0 ? local.lossCap : Math.min(out.lossCap, local.lossCap));
            out.critSafe = out.critSafe || local.critSafe;
            if (local.labels.length) {
                out.detail.push({ from: name, bucket: src.bucket || '', labels: local.labels });
            }
        });

        return out;
    }

    function ensureMods(ctx) {
        if (ctx && ctx.mods) return ctx.mods;
        if (ctx && Array.isArray(ctx.sources)) return collectMods(ctx.sources, { attrs: ctx.attrNames });
        return emptyMods();
    }

    /* ---------------------------- 技能 ---------------------------- */

    /**
     * 解析技能消耗：「300 MP」/「1200 MP」/「无」/「50 SP」/「30 HP」
     * 只写数字时按 SP（卡里技能消耗默认写 MP，但没单位的极少）。
     */
    function parseCost(text) {
        var s = String(text == null ? '' : text).trim();
        var out = { hp: 0, mp: 0, sp: 0 };
        if (!s || /^(无|none|—|--|\/|0)$/i.test(s)) return out;
        var re = /(\d+)\s*(HP|MP|SP|生命|法力|体力)/gi, m, hit = false;
        while ((m = re.exec(s))) {
            var n = Number(m[1]) || 0;
            var u = String(m[2]).toUpperCase();
            if (u === 'HP' || u === '生命') out.hp += n;
            else if (u === 'MP' || u === '法力') out.mp += n;
            else out.sp += n;
            hit = true;
        }
        if (!hit) {
            var d = s.match(/(\d+)/);
            if (d) out.sp = Number(d[1]) || 0;
        }
        return out;
    }

    function isPassiveSkill(item) {
        return /被动|passive/i.test(String(item && item['类型'] || ''));
    }

    /**
     * 定向锻造（修订版 §10.5 C）——生产技能不再是「从生产词条表选词条」，
     * 而是每项技能**绑定一个具体词缀**：使用后，下一次对应行业 + 对应部位
     * 制作成功时，成品必定附带该词缀。
     *
     * 技能的效果行形如：
     *   使用后，下次锻造武器成功时，必定附带一条该武器词缀［Ⅲ额外固定伤害］。
     *
     * @returns {null|{industry:string, part:string, lexName:string, lv:number, raw:string}}
     *          解析不出绑定词缀时返回 null（该技能按普通生产加成处理）。
     */
    function parseDirectedForge(item) {
        if (!item) return null;
        var text = '';
        ['效果', '效果行', 'effectText', '描述', '说明'].forEach(function (k) {
            var v = item[k];
            if (typeof v === 'string') text += '\n' + v;
            else if (Array.isArray(v)) v.forEach(function (x) { if (typeof x === 'string') text += '\n' + x; });
            else if (v && typeof v === 'object') Object.keys(v).forEach(function (kk) {
                if (typeof v[kk] === 'string') text += '\n' + v[kk];
            });
        });
        var tags = '';
        ['标签', 'tags'].forEach(function (k) {
            var v = item[k];
            if (typeof v === 'string') tags += ' ' + v;
            else if (Array.isArray(v)) tags += ' ' + v.join(' ');
        });
        if (!text) return null;
        // 必须真的是「定向锻造」句式，否则不认（避免把普通生产加成技能误判进来）。
        if (!/必定附带|定向锻造/.test(text)) return null;

        var industry = '';
        CRAFT_INDUSTRIES.forEach(function (x) { if (!industry && text.indexOf(x) >= 0) industry = x; });
        if (!industry) industry = industryOf(tags);

        var part = '';
        var pm = text.match(/部位\s*[:：]\s*(武器|防具|饰品|消耗品)/) || tags.match(/部位\s*[:：]\s*(武器|防具|饰品|消耗品)/);
        if (pm) part = pm[1];
        if (!part) {
            ['武器', '防具', '饰品', '消耗品'].forEach(function (x) {
                if (!part && text.indexOf(x) >= 0) part = x;
            });
        }

        // 绑定的词缀：［Ⅲ额外固定伤害］（罗马数字等级，修订版口径）
        var m = text.match(/［\s*([ⅠⅡⅢⅣⅤⅥ])\s*([^］]+?)\s*］/);
        if (!m) return null;
        var ROMAN = { 'Ⅰ': 1, 'Ⅱ': 2, 'Ⅲ': 3, 'Ⅳ': 4, 'Ⅴ': 5, 'Ⅵ': 6 };
        var lv = ROMAN[m[1]] || 1;
        var lexName = String(m[2] || '').trim();
        if (!lexName) return null;
        // 该词条自身的起始等级（修订版 §10.5 C：N ≥ 该词条的起始等级）。
        var lexEntry = null;
        for (var i = 0; i < LEXICON.length; i++) {
            if (LEXICON[i].name === lexName) { lexEntry = LEXICON[i]; break; }
        }
        // 生产技能自身的品质 L：绑定等级不得高于它（修订版 §10.5 C「品质与等级」）。
        var skillLv = qualityIndex(item['品质'] || item.quality || '');
        return {
            industry: industry, part: part, lexName: lexName, lv: lv, skillLv: skillLv,
            lexLvMin: lexEntry ? (lexEntry.lvMin || 1) : 1,
            lexKnown: !!lexEntry,
            raw: m[0],
        };
    }

    /**
     * 定向锻造能否用于本次制作（修订版 §10.5 C「规则」）：
     *  - 只对标签指定的行业与部位生效；
     *  - 写入的等级 N 必须 ≤ 生产技能品质 L，且 N ≥ 该词条起始等级；
     *  - 目标成品品质 L_item 必须满足 ceil(L_item/2) ≤ N ≤ L_item；
     *  - 目标成品必须至少有 1 个词缀名额（普通武器 / 普通防具等无名额的不能触发）。
     *
     * @returns {{ok:boolean, reason:string}}
     */
    function directedForgeCheck(dirs, spec, itemQuality) {
        if (!dirs || !dirs.length) return { ok: false, reason: '没有定向锻造' };
        var s = normalizeSpec(spec);
        var itemLv = qualityIndex(itemQuality || s.quality);
        // 名额：武器 1+(L−1)、防具 2+(L−2)、饰品 1+(L−1)、消耗品 0+L。
        // 普通防具只有 1 条基础、0 词缀；普通武器 1 基础 + 0 词缀 → 都不能触发。
        var slot = s.slot;
        var quota = itemLv;
        if (slot === 'weapon' || slot === 'trinket') quota = Math.max(0, itemLv - 1);
        else if (slot === 'armor') quota = Math.max(0, itemLv - 2);
        if (quota < 1) return { ok: false, reason: '目标成品没有词缀名额（' + (s.quality || '') + '）' };

        var slotCn = SLOT_LABEL[slot] || '';
        for (var i = 0; i < dirs.length; i++) {
            var d = dirs[i];
            if (d.industry && s.industry && d.industry !== s.industry) continue;
            if (d.part && slotCn && d.part !== slotCn) continue;
            // 绑定等级不得超过生产技能自身品质。
            if (d.skillLv && d.lv > d.skillLv) {
                return { ok: false, reason: '绑定等级 ' + d.lv + ' 高于生产技能品质 ' + d.skillLv };
            }
            // 不得低于该词条自身的起始等级。
            if (d.lexLvMin && d.lv < d.lexLvMin) {
                return { ok: false, reason: '绑定等级 ' + d.lv + ' 低于词条「' + d.lexName + '」起始等级 ' + d.lexLvMin };
            }
            if (d.lv > itemLv) return { ok: false, reason: '绑定等级 ' + d.lv + ' 高于成品品质 ' + itemLv };
            if (d.lv < Math.ceil(itemLv / 2)) {
                return { ok: false, reason: '绑定等级 ' + d.lv + ' 低于成品区间下限 ' + Math.ceil(itemLv / 2) };
            }
            return { ok: true, reason: '定向锻造生效', dir: d };
        }
        return { ok: false, reason: '行业或部位不匹配' };
    }

    /**
     * 技能调度：被动常驻，主动要玩家本轮手动勾。
     * @param {object} skills  { 技能名: 条目 }
     * @param {Array}  useNames 玩家本轮勾选的主动技能名
     * @param {object} pools   { hp, mp, sp } 当前值
     * @returns {{used:Array, passive:Array, blocked:Array, skipped:Array, cost:object, sources:Array}}
     */
    function planSkills(skills, useNames, pools) {
        var map = skills || {};
        var want = {};
        (useNames || []).forEach(function (n) { if (n) want[String(n)] = true; });

        var used = [], passive = [], blocked = [], skipped = [], sources = [];
        var cost = { hp: 0, mp: 0, sp: 0 };

        Object.keys(map).forEach(function (n) {
            var item = map[n] || {};
            var c = parseCost(item['消耗']);
            var rec = item.__rec || null;

            if (isPassiveSkill(item)) {
                passive.push(n);
                sources.push({ name: n, bucket: 'skill', item: item, rec: rec });
                used.push({ name: n, type: '被动', cost: c, auto: true });
                return;
            }
            if (!want[n]) { skipped.push(n); return; }

            if (pools) {
                var lack = [];
                if (c.hp > (Number(pools.hp) || 0)) lack.push('HP');
                if (c.mp > (Number(pools.mp) || 0)) lack.push('MP');
                if (c.sp > (Number(pools.sp) || 0)) lack.push('SP');
                if (lack.length) {
                    blocked.push({ name: n, reason: '资源不足', lack: lack, cost: c });
                    return;
                }
            }
            cost.hp += c.hp; cost.mp += c.mp; cost.sp += c.sp;
            sources.push({ name: n, bucket: 'skill', item: item, rec: rec });
            used.push({ name: n, type: '主动', cost: c, auto: false });
        });

        return { used: used, passive: passive, blocked: blocked, skipped: skipped, cost: cost, sources: sources };
    }

    /* ============================ 五、DC ============================ */

    /**
     * 材料的 DC 修正。材料条目自带 dc 时以它为准；
     * 否则按品质区间确定性取值——同一批材料（同名同品质）永远同一个 DC，
     * 玩家不会因为重开面板而「刷」到更好搓的材料。
     */
    function matDcOf(mat) {
        if (mat.dc !== null && mat.dc !== undefined && isFinite(mat.dc)) return Math.round(mat.dc);
        var band = MAT_DC[qualityName(mat.quality) || '普通'] || MAT_DC['普通'];
        if (band[0] === 0 && band[1] === 0) return 0;
        var r = hash32(mat.name + '|' + mat.quality) / 4294967296;
        return intIn(function () { return r; }, band[0], band[1]);
    }

    /**
     * 材料特性汇总。
     * 协议：半成品「汇总投入材料的材料特性」；成品词条「从主材、副材的特性延伸」。
     * 材料特性不是词条 —— 它是给成品抽词条时的依据。
     */
    function traitsOf(materials) {
        var out = [];
        (materials || []).forEach(function (m) {
            var list = (m && (m.traits || m['特性'])) || [];
            if (typeof list === 'string') list = list.split(/[、,，\/]/);
            (Array.isArray(list) ? list : []).forEach(function (t) {
                var v = String(t || '').trim();
                if (v && out.indexOf(v) < 0) out.push(v);
            });
        });
        return out;
    }

    /**
     * 最终 DC = 基础 DC + Σ材料 DC − Σ工具 DC − 装备/技能的生产加成减免
     * @param {object} spec
     * @param {object} [opts] { dcReduce:number }
     * @returns {{base:number, total:number, parts:Array, downgraded:boolean, quality:string, reduce:number}}
     */
    function computeDC(spec, opts) {
        opts = opts || {};
        var s = normalizeSpec(spec);
        var base = BASE_DC[s.quality] !== undefined ? BASE_DC[s.quality] : BASE_DC['普通'];
        var parts = [{ label: '基础DC', value: base }];
        var total = base;

        s.materials.forEach(function (m) {
            var d = matDcOf(m);
            parts.push({ label: m.name, value: d });
            total += d;
        });
        s.tools.forEach(function (t) {
            parts.push({ label: t.name, value: -t.dc });
            total -= t.dc;
        });

        // 装备/技能的生产加成（《生产加成表》：DC -1 ~ -5）
        var reduce = Math.max(0, Math.round(Number(opts.dcReduce) || 0));
        if (reduce > 0) {
            parts.push({ label: '装备/技能加成', value: -reduce });
            total -= reduce;
        }

        // 品质要求（仅半成品/成品）：需至少两种不同名称的同品质投入物，否则产物降一档。
        var downgraded = false, quality = s.quality;
        if (s.type !== TYPES.BASIC) {
            var names = {};
            s.materials.forEach(function (m) {
                if (m.quality === s.quality) names[m.name] = true;
            });
            if (Object.keys(names).length < 2) { downgraded = true; quality = downGrade(s.quality); }
        }

        return {
            base: base, total: Math.max(1, Math.round(total)), parts: parts,
            downgraded: downgraded, quality: quality, reduce: reduce
        };
    }

    /* ============================ 六、检定 ============================ */

    /**
     * 骰池：《生产制作协议》「仅比较生命层级与品质对应层级」
     *   角色层级 > 品质层级 → 2d20 取高（优势）
     *   角色层级 < 品质层级 → 2d20 取低（劣势）
     *   相等 → 1d20
     */
    function poolMode(heroTier, quality) {
        var qt = qualityIndex(quality);
        var ht = clamp(Number(heroTier) || 1, 1, 7);
        if (ht > qt) return 'adv';
        if (ht < qt) return 'dis';
        return 'normal';
    }

    /** 场景优势只推一档：普通→优势、劣势→普通、已是优势→仍优势。 */
    function sceneMode(mode, advantage) {
        if (!advantage) return mode;
        if (mode === 'dis') return 'normal';
        return 'adv';
    }

    function rollD20(rng, mode) {
        var a = intIn(rng, 1, 20);
        if (mode === 'adv') { var b = intIn(rng, 1, 20); return { value: Math.max(a, b), raw: [a, b] }; }
        if (mode === 'dis') { var c = intIn(rng, 1, 20); return { value: Math.min(a, c), raw: [a, c] }; }
        return { value: a, raw: [a] };
    }

    /**
     * 掷骰并判定。
     * @param {object} o
     *   o.spec   配方草案
     *   o.ctx    { attrs, tier, mods?, sources?, identity? }
     *   o.pack   { refineBonus?:number }
     *   o.rng    随机源（缺省 Math.random；测试注入固定序列）
     *   o.dc     已算好的 DC（省一次计算）
     */
    function judge(o) {
        o = o || {};
        var s = normalizeSpec(o.spec);
        var rng = typeof o.rng === 'function' ? o.rng : Math.random;
        var mods = ensureMods(o.ctx);
        var dcInfo = o.dc || computeDC(s, { dcReduce: mods.dc });

        // 基础加工：无检定、无大失败
        if (s.type === TYPES.BASIC) {
            return {
                spec: s, dc: dcInfo, grade: GRADES.OK, auto: true,
                mode: 'none', d20: 0, dieRaw: [], bonus: 0, total: 0,
                attr: 0, attrName: s.coreAttr, attrMod: 0, craftMod: 0, identity: 0,
                bonusDetail: [], refineGap: 0, reason: '基础加工无需检定'
            };
        }

        var attrs = (o.ctx && o.ctx.attrs) || {};
        var attrVal = Number(attrs[s.coreAttr] || 0);
        var attrMod = Number((mods.attr && mods.attr[s.coreAttr]) || 0);
        var craftMod = Number(mods.craft || 0);
        var identity = Number((o.ctx && o.ctx.identity) || 0);
        var bonus = attrVal + attrMod + craftMod + identity;

        var mode = sceneMode(poolMode(o.ctx && o.ctx.tier, dcInfo.quality), !!(o.ctx && o.ctx.sceneAdvantage));
        var die = rollD20(rng, mode);
        var rerolled = false;
        if (die.value === 1 && mods.critSafe) {
            die = rollD20(rng, mode);
            rerolled = true;
        }
        var total = bonus + die.value;
        var refineGap = REFINE_GAP
            - Math.max(0, Number(o.pack && o.pack.refineBonus) || 0)
            - Math.max(0, Number(mods.refine) || 0);

        var grade;
        if (die.value === 1 && s.type === TYPES.FINAL && !mods.critSafe && !rerolled) grade = GRADES.CRIT_FAIL;
        else if (total < dcInfo.total) grade = GRADES.FAIL;
        else if (total >= dcInfo.total + refineGap) grade = GRADES.REFINE;
        else grade = GRADES.OK;

        var detail = [];
        detail.push({ label: s.coreAttr, value: attrVal });
        if (attrMod) detail.push({ label: s.coreAttr + '检定', value: attrMod });
        if (craftMod) detail.push({ label: '生产检定', value: craftMod });
        if (identity) detail.push({ label: '身份', value: identity });

        return {
            spec: s, dc: dcInfo, grade: grade, auto: false,
            mode: mode, d20: die.value, dieRaw: die.raw, rerolled: rerolled,
            attr: attrVal, attrName: s.coreAttr, attrMod: attrMod, craftMod: craftMod, identity: identity,
            mods: mods, bonusDetail: detail, bonusExtras: mods.detail,
            bonus: bonus, total: total, refineGap: refineGap
        };
    }

    /* ============================ 七、结算 ============================ */

    /**
     * 投入物损耗：《生产制作协议》第三阶段
     *   大失败（仅成品）100% / 失败 50% / 成功或精益求精 正常
     * 装备/技能的「失败保护」可以把损毁率压到 25% / 15% / 0。
     * @returns {Array<{name, quality, count, lost, kept}>}
     */
    function consumePlan(spec, grade, times, opts) {
        var s = normalizeSpec(spec);
        var n = Math.max(1, Math.round(Number(times) || 1));
        var lossRate = grade === GRADES.CRIT_FAIL ? 1 : grade === GRADES.FAIL ? 0.5 : 0;
        var cap = opts && opts.lossCap;
        if (lossRate > 0 && typeof cap === 'number' && cap >= 0) lossRate = Math.min(lossRate, cap);
        return s.materials.map(function (m) {
            var need = m.count * n;
            var lost = lossRate > 0 ? Math.ceil(need * lossRate) : 0;
            return { name: m.name, quality: m.quality, count: need, lost: lost, kept: need - lost };
        });
    }

    /** 资源消耗（HP/MP/SP）。基础加工无消耗。 */
    function resourceCost(spec, times, opts) {
        var s = normalizeSpec(spec);
        if (s.type === TYPES.BASIC) return { hp: 0, mp: 0, sp: 0, total: 0 };
        var band = CRAFT_COST[s.quality] || CRAFT_COST['普通'];
        var n = Math.max(1, Math.round(Number(times) || 1));
        var total = Math.round(((band[0] + band[1]) / 2) * n);
        var cut = clamp(Number(opts && opts.costReduce) || 0, 0, 0.9);
        total = Math.round(total * (1 - cut));
        var split = (INDUSTRY[s.industry] && INDUSTRY[s.industry].cost) || { sp: 1 };
        var out = { hp: 0, mp: 0, sp: 0, total: total, reduce: cut };
        ['hp', 'mp', 'sp'].forEach(function (k) {
            out[k] = Math.round(total * (split[k] || 0));
        });
        return out;
    }

    /** 制作时间：插件默认值；只受明确的「制作时间 -N%」影响。 */
    function craftTime(spec, times, opts) {
        var s = normalizeSpec(spec);
        var base = CRAFT_TIME_BASE[s.type] || CRAFT_TIME_BASE[TYPES.FINAL];
        var q = CRAFT_TIME_QUALITY[s.quality] || 1;
        var n = Math.max(1, Math.round(Number(times) || 1));
        var cut = clamp(Number(opts && opts.timeReduce) || 0, 0, 0.9);
        var minutes = Math.max(1, Math.round(base * q * n * (1 - cut)));
        var text = minutes < 60 ? minutes + '分钟'
            : (Math.floor(minutes / 60) + '小时' + (minutes % 60 ? (minutes % 60) + '分钟' : ''));
        return { minutes: minutes, text: text, reduce: cut };
    }

    /**
     * 一次完整生产（纯函数，不改任何外部状态）。
     * @param {object} o
     *   o.spec    配方草案
     *   o.ctx     { attrs, tier, mods | sources, identity }
     *   o.known   已有配方（命中则复用产物快照，保证「一模一样」）
     *   o.times   批量件数
     *   o.pack    { refineBonus }
     *   o.rng     随机源
     */
    /** 制作经验：优先用 pack.craftExp；没有时使用卡内固定生产 EXP 表。 */
    function craftExpOf(pack, quality) {
        var ce = (pack && pack.craftExp) || CRAFT_EXP_TABLE;
        if (typeof ce === 'number') return ce > 0 ? Math.round(ce) : 0;
        if (ce && typeof ce === 'object') {
            var v = Number(ce[quality]);
            if (Number.isFinite(v) && v > 0) return Math.round(v);
            var vals = Object.keys(ce)
                .map(function (k) { return Number(ce[k]); })
                .filter(function (n) { return Number.isFinite(n) && n > 0; });
            return vals.length ? Math.round(Math.min.apply(null, vals)) : 0;
        }
        return 0;
    }

    function craft(o) {
        o = o || {};
        var s = normalizeSpec(o.spec);
        var times = Math.max(1, Math.round(Number(o.times) || 1));
        var rng = typeof o.rng === 'function' ? o.rng : Math.random;
        var mods = ensureMods(o.ctx);

        var dcInfo = computeDC(s, { dcReduce: mods.dc });
        s.quality = dcInfo.quality;   // 降级后的品质才是真的目标品质

        var j = judge({ spec: s, ctx: Object.assign({}, o.ctx, { mods: mods }), pack: o.pack, rng: rng, dc: dcInfo });

        var res = {
            ok: j.grade === GRADES.OK || j.grade === GRADES.REFINE,
            grade: j.grade,
            judge: j,
            spec: s,
            dc: dcInfo,
            mods: mods,
            quality: dcInfo.quality,
            downgraded: dcInfo.downgraded,
            times: times,
            consume: consumePlan(s, j.grade, times, { lossCap: mods.lossCap }),
            resources: resourceCost(s, times, { costReduce: mods.costReduce }),
            time: craftTime(s, times, { timeReduce: mods.timeReduce }),
            sceneAdvantage: !!(o.ctx && o.ctx.sceneAdvantage),
            needsForge: false,
            output: null,
            recipe: null
        };

        // 失败/大失败：没有产物
        if (!res.ok) return res;

        // 制作经验：口径来自世界规则包（卡里没写就没有，绝不替玩家发经验）
        // 协议：单次输出仅结算 1 次，与数量、制作次数无关；半成品只给成品的一半；
        // 基础加工无 EXP / FP。
        var expVal = s.type === TYPES.BASIC ? 0 : craftExpOf(o.pack, res.quality);
        if (expVal > 0) {
            res.exp = s.type === TYPES.SEMI ? Math.max(1, Math.round(expVal / 2)) : expVal;
            res.expNote = s.type === TYPES.SEMI ? '半成品（成品的一半）' : '成品（全额）';
        }
        // 记下这张卡的行业词表（promptLine 里拿不到 o.pack，只能跟着结果走）
        if (o.pack && Array.isArray(o.pack.craftDomains)) res.pack = { craftDomains: o.pack.craftDomains.slice() };

        var key = recipeKey(s);
        var known = o.known && o.known[key];

        if (s.type === TYPES.BASIC) {
            // 基础加工：按转换率产出材料，品质继承，无锻造
            var matName = s.name || (s.materials[0] ? s.materials[0].name + '·加工' : '材料');
            res.output = {
                name: matName,
                quality: s.quality,
                slot: 'material',
                category: s.category,
                form: s.form,
                // 材料只有品质 / DC 修正 / 材料特性 —— 没有词条
                dc: matDcOf({ name: matName, quality: s.quality }),
                traits: traitsOf(s.materials),
                count: times,
            };
            res.recipe = { key: key, spec: s, output: res.output, grade: j.grade, type: s.type };
            return res;
        }

        // 已有配方：直接复用快照 —— 这就是「下次按这个配方还能搓出一模一样的物品」
        if (known && known.output && (s.type === TYPES.FINAL || s.type === TYPES.SEMI)) {
            res.output = JSON.parse(JSON.stringify(known.output));
            res.reused = true;
            res.recipe = { key: key, spec: s, output: res.output, grade: j.grade, type: s.type };
            return res;
        }

        // 新配方：交给 item-keeper 生成原型
        res.needsForge = true;
        // 产出物 DC 修正：半成品要写（协议：按材料名/半成品名 + 品质确定性取值）；
        // 成品不写 DC 修正，词条由 item-keeper 从特性延伸。
        res.output = {
            name: s.name,
            quality: s.quality,
            slot: s.slot,
            category: s.category,
            form: s.form,
            dc: s.type === TYPES.SEMI ? matDcOf({ name: s.name, quality: s.quality }) : undefined,
            traits: traitsOf(s.materials),
        };

        // 精益求精增益（协议第三阶段·2）
        if (j.grade === GRADES.REFINE) {
            if (times > 1) {
                res.refine = { yield: 0.1, note: '批量产量 +10%' };
                res.output.count = Math.max(times, Math.round(times * 1.1));
            } else if (s.type === TYPES.SEMI) {
                res.refine = { dcDowngrade: 1, note: '单件 DC 修正降一档' };
            }
        }

        res.forgeSpec = {
            name: s.name,
            quality: s.quality,
            type: s.slot,
            slot: s.slot,
            traits: traitsOf(s.materials),
        };
        res.recipe = { key: key, spec: s, grade: j.grade, type: s.type };
        return res;
    }

    /* ============================ 八、表达 ============================ */

    function gradeWord(grade) {
        if (grade === GRADES.CRIT_FAIL) return '炸了';
        if (grade === GRADES.FAIL) return '未成';
        if (grade === GRADES.REFINE) return '精益求精';
        return '成了';
    }

    /** 一行给人看的结果（UI 用） */
    function describe(res) {
        if (!res) return '';
        var j = res.judge || {};
        if (res.grade === GRADES.CRIT_FAIL) {
            return '制作大失败：' + res.spec.name + ' 的材料尽数损毁。';
        }
        if (res.grade === GRADES.FAIL) {
            return '制作失败：检定 ' + j.total + ' / DC ' + (res.dc && res.dc.total) + '，损失一半材料。';
        }
        var q = res.quality;
        var extra = res.grade === GRADES.REFINE ? '（精益求精）' : '';
        return '制作成功：' + (res.output ? res.output.name : res.spec.name) + '（' + q + '）' + extra;
    }

    /** 数值 → 可读文本（词条/特效/基础值） */
    function itemDigest(output) {
        if (!output) return '';
        var bits = [];
        var slot = SLOT_LABEL[output.slot] || '';
        var head = '【' + (output.name || '') + '】' + (output.quality || '') + (slot ? '·' + slot : '');

        var base = output.base || null;
        var nums = [];
        if (base) {
            if (base.atk) nums.push('攻击 ' + base.atk);
            if (base.def) nums.push('防御 ' + base.def);
            if (base.check) nums.push('检定 +' + base.check);
            if (base.power) nums.push('威力 ' + base.power);
            if (base.cost) nums.push('消耗 ' + base.cost);
        }
        if (nums.length) bits.push(nums.join('、'));

        var mods = (output.mods || []).map(function (m) {
            return (m.text || m.id) + (m.value ? signed(m.value) : '');
        }).filter(Boolean);
        if (mods.length) bits.push('词条：' + mods.join('、'));

        var eff = (output.effects || []).map(function (e) { return e.name || e.id; }).filter(Boolean);
        if (eff.length) bits.push('特效：' + eff.join('、'));

        return [head].concat(bits).join(' ｜ ');
    }

    /**
     * 注入正文 AI 的那段内容（不含外壳，外壳由 core/injector.js 统一加）。
     *
     * 句式固定为「第三人称陈述事实」：{{user}} 指代玩家，不写「我」。
     * 原因：这段话贴在玩家消息后面，但它的身份是「插件结算结果」，不是玩家在说话。
     * 用第一人称会让 AI 以为玩家自己复述了一遍，容易写成台词。
     *
     *   {{user}}消耗霜铁锭×2、冰髓×1，以锻造之法成功制作【霜铁长剑】（稀有），成色极佳，几无瑕疵。
     *   （制作检定：力量 20 + 力量检定 5 + 生产检定 7 + d20 12 = 44 ／ DC 23；精益求精）
     */
    function promptLine(res) {
        if (!res) return '';
        var j = res.judge || {};
        var s = res.spec || {};
        var mats = (res.consume || []).map(function (m) {
            return m.name + '×' + m.count + (m.lost ? '（损毁' + m.lost + '）' : '');
        }).join('、') || '材料';
        var rc = res.resources || { hp: 0, mp: 0, sp: 0 };
        var resourceLine = '资源消耗：HP ' + (rc.hp || 0) + ' / MP ' + (rc.mp || 0) + ' / SP ' + (rc.sp || 0);

        // 检定行：基础加工不掷骰，不写「d20 0」
        var checkLine = (function () {
            if (j.auto) return '';
            if (res.grade === GRADES.CRIT_FAIL) {
                return '（制作检定：' + (j.bonus || 0) + ' + d20 ' + (j.d20 || 0) + ' = ' + (j.total || 0) +
                    ' ／ DC ' + (res.dc && res.dc.total) + '，大失败）';
            }
            var parts = (j.bonusDetail || []).map(function (d) { return d.label + ' ' + d.value; });
            var detail = parts.length ? parts.join(' + ') : String(j.bonus || 0);
            var gradeText = res.grade === GRADES.REFINE ? '精益求精' :
                (res.grade === GRADES.OK ? '成功' : (res.grade === GRADES.FAIL ? '失败' : '大失败'));
            return '（制作检定：' + detail + ' + d20 ' + (j.d20 || 0) + ' = ' + (j.total || 0) +
                ' ／ DC ' + (res.dc && res.dc.total) + '；' + gradeText + '；）';
        })();

        if (res.grade === GRADES.CRIT_FAIL) {
            return '{{user}}将' + mats + '投入制作，火候失控——整炉尽毁。\n' + checkLine
                + '\n材料消耗：' + mats + '\n' + resourceLine + '\n经验：0 EXP\n制作时间：' + (res.time && res.time.text || '未记录');
        }
        if (res.grade === GRADES.FAIL) {
            return '{{user}}将' + mats + '投入制作，终究差了半分火候，只余一半残料。\n' + checkLine
                + '\n材料消耗：' + mats + '\n' + resourceLine + '\n经验：0 EXP\n制作时间：' + (res.time && res.time.text || '未记录');
        }

        var name = res.output ? res.output.name : s.name;
        var extra = res.grade === GRADES.REFINE ? '，成色极佳，几无瑕疵' : '';
        // 制作方式必须带具体行业（锻造/炼金/附魔/炼丹…随世界背景走），不写死也不省略
        var industry = s.industry
            || (res.pack && Array.isArray(res.pack.craftDomains) && res.pack.craftDomains[0])
            || '';
        var how = '以' + (industry || '手工') + '之法';
        // 产物只给「原型」：类型与品质用方括号标签，详细描述交给正文 AI 补全
        //   {{user}}消耗霜铁锭×2、冰髓×1，成功以锻造之法制作[武器][优秀]【霜铁长剑】，成色极佳，几无瑕疵，获得经验: 320。
        var slot = (res.output && res.output.slot) || s.slot || '';
        var form = s.form || (res.output && res.output.form) || '';
        var tag = '[' + (SLOT_LABEL[slot] || '物品') + (form ? '·' + form : '') + '][' + (res.quality || '') + ']';
        var expTail = res.exp > 0 ? '，获得经验: ' + res.exp : '';
        var line1 = '{{user}}消耗' + mats + '，成功' + how + '制作' + tag + '【' + name + '】' + extra + expTail + '。';
        var traitText = (s.materials || []).filter(function (m) { return m.traits && m.traits.length; })
            .map(function (m) { return m.name + '：' + m.traits.join('/'); }).join('；');
        var facts = [
            '材料消耗：' + mats,
            resourceLine,
            '经验：' + (res.exp > 0 ? '+' + res.exp + ' EXP' : '0 EXP'),
            '制作时间：' + (res.time && res.time.text || '未记录'),
        ];
        if (traitText) facts.push('材料特性：' + traitText);
        // 定向锻造（修订版 §10.5 C）：生产技能绑定的词缀必须出现在成品效果行里。
        // 工坊只出品质原型，词条由正文 AI 补全，所以这里必须明确写出来，
        // 否则「必定附带」就落空了。
        if (res.directedForge && res.directedForge.ok && res.directedForge.dir) {
            var df = res.directedForge.dir;
            facts.push('定向锻造：本次成品必须附带一条词缀［' + ROMAN_LV[df.lv] + df.lexName
                + '］（占用成品词缀名额；成品若已有同名词条则不重复，按较高等级保留）');
        } else if (res.directedForge && !res.directedForge.ok && res.directedForge.reason) {
            facts.push('定向锻造：未生效（' + res.directedForge.reason + '）');
        }
        return [line1, checkLine, facts.join('\n'), itemDigest(res.output)].filter(Boolean).join('\n');
    }

    return {
        BASE_DC: BASE_DC,
        MAT_DC: MAT_DC,
        CRAFT_COST: CRAFT_COST,
        INDUSTRY: INDUSTRY,
        TYPES: TYPES,
        GRADES: GRADES,
        QUALITY_ORDER: QUALITY_ORDER,
        REFINE_GAP: REFINE_GAP,
        SLOT_LABEL: SLOT_LABEL,
        CRAFT_EXP: CRAFT_EXP_TABLE,
        CRAFT_FORMS: CRAFT_FORMS_TABLE,
        FORM_SLOT: FORM_SLOT_TABLE,
        normalizeSpec: normalizeSpec,
        recipeKey: recipeKey,
        matDcOf: matDcOf,
        computeDC: computeDC,
        poolMode: poolMode,
        parseCost: parseCost,
        isPassiveSkill: isPassiveSkill,
        parseDirectedForge: parseDirectedForge,
        directedForgeCheck: directedForgeCheck,
        planSkills: planSkills,
        parseText: parseText,
        collectMods: collectMods,
        emptyMods: emptyMods,
        judge: judge,
        craft: craft,
        consumePlan: consumePlan,
        resourceCost: resourceCost,
        craftTime: craftTime,
        itemDigest: itemDigest,
        describe: describe,
        promptLine: promptLine,
        gradeWord: gradeWord,
        _hash32: hash32,
        _rngFrom: rngFrom
    };
})();

export default Craft;
export const BASE_DC = Craft.BASE_DC;
export const INDUSTRY = Craft.INDUSTRY;
export const TYPES = Craft.TYPES;
export const GRADES = Craft.GRADES;
export const QUALITY_ORDER = Craft.QUALITY_ORDER;
export const CRAFT_FORMS = Craft.CRAFT_FORMS;
export const FORM_SLOT = Craft.FORM_SLOT;
export const CRAFT_EXP = Craft.CRAFT_EXP;
export const traitsOf = Craft.traitsOf;
export const normalizeSpec = Craft.normalizeSpec;
export const recipeKey = Craft.recipeKey;
export const computeDC = Craft.computeDC;
export const craftTime = Craft.craftTime;
export const collectMods = Craft.collectMods;
export const planSkills = Craft.planSkills;
export const parseCost = Craft.parseCost;
export const judge = Craft.judge;
export const craft = Craft.craft;
export const describe = Craft.describe;
export const promptLine = Craft.promptLine;
