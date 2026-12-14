/**
 * src/craft-rules.js — 生产制度的插件默认数据
 * ============================================================================
 * 卡内没有逐级写死的职业数值、完整产物形态表和通用场景默认加成。
 * 这里按用户 2026-12-14 确认的“插件默认值”补齐，不冒充角色卡原文。
 * 如果卡内将来给出更具体的值，优先使用卡内值覆盖本文件。
 */

export const CRAFT_INDUSTRIES = ['锻造', '炼金', '烹饪', '裁缝'];

export const CRAFT_FORMS = {
    锻造: {
        武器: ['剑', '刀', '锤', '斧', '长枪', '弓', '弩', '法杖'],
        护甲: ['重甲', '中甲', '盾', '头盔', '护手', '战靴'],
        工具: ['铁锤', '凿子', '钳子', '锯', '农具'],
    },
    炼金: {
        药水: ['治疗药剂', '解毒药剂', '增益药剂', '抗性药剂'],
        炼金道具: ['烟雾弹', '闪光弹', '酸液瓶', '炼金机关'],
        爆炸物: ['炸弹', '燃烧瓶', '爆裂符文'],
    },
    烹饪: {
        增益餐食: ['炖菜', '烤肉', '药膳', '甜点'],
        恢复料理: ['汤', '面包', '干粮', '蜜饮'],
    },
    裁缝: {
        布皮甲: ['布甲', '皮甲', '长袍', '披风'],
        时装: ['礼服', '常服', '衣饰'],
        容器: ['背包', '腰包', '箭袋', '卷轴袋'],
    },
};

export const FORM_SLOT = {
    武器: 'weapon',
    护甲: 'armor',
    工具: 'trinket',
    药水: 'consumable',
    炼金道具: 'consumable',
    爆炸物: 'consumable',
    增益餐食: 'consumable',
    恢复料理: 'consumable',
    布皮甲: 'armor',
    时装: 'armor',
    容器: 'trinket',
};

/** 插件默认生产经验；卡内《经验值获取规则》固定值。 */
export const CRAFT_EXP = {
    普通: 50,
    优良: 120,
    稀有: 400,
    史诗: 1200,
    传说: 3000,
    神话: 6000,
};

/** 插件默认制作时间（分钟/件，再乘品质倍率）。 */
export const CRAFT_TIME_BASE = {
    基础加工: 10,
    半成品: 30,
    成品: 120,
};

export const CRAFT_TIME_QUALITY = {
    普通: 1,
    优良: 1.5,
    稀有: 2,
    史诗: 4,
    传说: 8,
    神话: 12,
};

/**
 * 职业档 → 生产默认值。
 * 这里是插件默认值，不是角色卡原文；卡内只给了阶级名与品质档。
 */
export const RANK_BONUS = {
    普通: { craft: 0, dc: 1, cost: 0, time: 0, refine: 0, lossCap: -1, critSafe: false },
    优良: { craft: 0, dc: 2, cost: 0.04, time: 0, refine: 0, lossCap: -1, critSafe: false },
    稀有: { craft: 3, dc: 4, cost: 0.08, time: 0.22, refine: 0, lossCap: -1, critSafe: false },
    史诗: { craft: 6, dc: 6, cost: 0.14, time: 0.30, refine: 1, lossCap: 0.25, critSafe: false },
    传说: { craft: 9, dc: 0, cost: 0.20, time: 0.43, refine: 4, lossCap: 0.15, critSafe: false },
    神话: { craft: 13, dc: 0, cost: 0.28, time: 0.60, refine: 8, lossCap: 0, critSafe: true },
};

const RANK_TOKENS = [
    ['神话', ['神话', '圣匠']],
    ['传说', ['传说', '贤者', '传奇', '宗师']],
    ['史诗', ['史诗', '大师', '匠师']],
    ['稀有', ['稀有', '专家', '高级']],
    ['优良', ['优良', '正式', '熟练', '中级']],
    ['普通', ['普通', '学徒', '注册', '初级']],
];

export function rankOf(text) {
    const s = String(text || '');
    for (const [rank, tokens] of RANK_TOKENS) {
        if (tokens.some(t => s.indexOf(t) >= 0)) return rank;
    }
    return '';
}

export function industryOf(text) {
    const s = String(text || '');
    return CRAFT_INDUSTRIES.find(x => s.indexOf(x) >= 0) || '';
}

export function formCategories(industry) {
    return Object.keys(CRAFT_FORMS[industry] || {});
}

export function formOptions(industry, category) {
    return ((CRAFT_FORMS[industry] || {})[category] || []).slice();
}

export function defaultForm(industry) {
    const cat = formCategories(industry)[0] || '';
    return { category: cat, form: formOptions(industry, cat)[0] || '' };
}

function textOfValue(v) {
    if (v == null) return '';
    if (Array.isArray(v)) return v.map(textOfValue).join(' ');
    if (typeof v === 'object') {
        try { return JSON.stringify(v); } catch (_) { return ''; }
    }
    return String(v);
}

/**
 * 从身份/职业数组或拼接文本里提取职业生产加成。
 * 同一行业取最高档；不同行业分别保留。
 */
export function professionEntries(hero) {
    const raw = [
        hero && hero['身份'], hero && hero['职业'],
        hero && hero.identity, hero && hero.profession,
    ];
    const pieces = [];
    raw.forEach(v => {
        if (Array.isArray(v)) v.forEach(x => pieces.push(String(x || '')));
        else if (v) pieces.push(String(v));
    });
    const found = new Map();
    pieces.forEach(p => {
        p.split(/[·、,，/|()（）]+/).forEach(part => {
            const text = part.trim();
            if (!text) return;
            const industry = industryOf(text);
            const rank = rankOf(text);
            if (!industry || !rank) return;
            const prev = found.get(industry);
            const order = RANK_TOKENS.map(x => x[0]);
            if (!prev || order.indexOf(rank) < order.indexOf(prev.rank)) {
                found.set(industry, { industry, rank, text });
            }
        });
    });
    return Array.from(found.values());
}

function signed(n) { return (n >= 0 ? '+' : '') + n; }

export function professionModText(entry) {
    const b = RANK_BONUS[entry.rank] || RANK_BONUS['普通'];
    const parts = [];
    if (b.craft) parts.push('生产检定 ' + signed(b.craft));
    if (b.dc) parts.push('生产DC -' + b.dc);
    if (b.cost) parts.push('资源消耗 -' + Math.round(b.cost * 100) + '%');
    if (b.time) parts.push('制作时间 -' + Math.round(b.time * 100) + '%');
    if (b.refine) parts.push('精益求精阈值降低 ' + b.refine);
    if (b.lossCap >= 0) parts.push('损毁降为 ' + Math.round(b.lossCap * 100) + '%');
    if (b.critSafe) parts.push('大失败豁免');
    return parts.join(' ') || '生产加成 无';
}

export function professionSources(hero) {
    const entries = professionEntries(hero || {});
    return {
        entries,
        sources: entries.map(e => ({
            name: '职业·' + e.text,
            bucket: 'profession',
            item: {
                标签: [e.industry, e.rank],
                效果: professionModText(e),
            },
        })),
    };
}

const SCENE_DEVICE_WORDS = {
    锻造: ['锻造', '熔炉', '铁砧', '淬火', '锻炉', '铁匠'],
    炼金: ['炼金', '坩埚', '蒸馏', '实验室', '药炉'],
    烹饪: ['厨房', '灶台', '烤炉', '烹饪'],
    裁缝: ['裁缝', '织机', '染缸', '缝纫'],
};

function assetText(obj) {
    if (!obj || typeof obj !== 'object') return '';
    const parts = [];
    ['名称', '类型', '标签', '效果', '描述', '位置'].forEach(k => {
        if (obj[k] != null) parts.push(k + ':' + textOfValue(obj[k]));
    });
    if (obj['内部资产'] && typeof obj['内部资产'] === 'object') {
        Object.keys(obj['内部资产']).forEach(k => parts.push(k + ':' + assetText(obj['内部资产'][k])));
    }
    return parts.join(' ');
}

function walkAssets(node, out) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(x => walkAssets(x, out)); return; }
    const text = assetText(node);
    if (text) out.push(text);
    Object.keys(node).forEach(k => {
        if (k === '内部资产') return;
        walkAssets(node[k], out);
    });
}

/**
 * 场景识别：
 *   1) 角色资产/内部资产的明确工坊/设备文本；
 *   2) 当前地点字符串里明确出现设备词。
 * 设备存在但没写数值时，只给一档优势；明确的生产数值可另加。
 */
export function sceneContext(statData) {
    const hero = (statData && (statData['主角'] || statData['角色'])) || {};
    const texts = [];
    walkAssets(hero['资产'] || {}, texts);
    const loc = String((statData && statData['世界'] && statData['世界']['地点']) || '');
    if (loc) texts.push('地点:' + loc);

    const labels = [];
    const sources = [];
    let advantage = false;
    let genericHit = '';
    CRAFT_INDUSTRIES.forEach(industry => {
        const words = SCENE_DEVICE_WORDS[industry] || [];
        const hit = texts.find(t => t.indexOf(industry) >= 0 && words.some(w => t.indexOf(w) >= 0));
        if (!hit) return;
        labels.push(hit.slice(0, 120));
        sources.push({
            name: '场景·' + industry,
            bucket: 'scene',
            item: { 标签: [industry], 效果: hit },
        });
        advantage = true;
    });
    // 通用工坊/工作台：没有写具体行业，但明确允许生产。
    if (!labels.length) {
        genericHit = texts.find(t => /生产|制作|工坊|工作台/.test(t)) || '';
        if (genericHit) {
            labels.push(genericHit.slice(0, 120));
            sources.push({
                name: '场景·通用工坊',
                bucket: 'scene',
                item: { 标签: ['生产'], 效果: genericHit },
            });
            advantage = true;
        }
    }
    return {
        labels: Array.from(new Set(labels)).slice(0, 3),
        sources,
        advantage,
        text: labels.length ? ('场景加成：' + labels.join('；')) : '',
    };
}

export function timeText(minutes) {
    const n = Math.max(0, Math.round(Number(minutes) || 0));
    if (n < 60) return n + '分钟';
    const d = Math.floor(n / 1440);
    const h = Math.floor((n % 1440) / 60);
    const m = n % 60;
    return [d ? d + '天' : '', h ? h + '小时' : '', m ? m + '分钟' : ''].filter(Boolean).join('');
}
