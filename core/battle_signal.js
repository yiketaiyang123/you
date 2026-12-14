/**
 * core/battle_signal.js — BATTLE_SIGNAL 解析与敌人数值夹紧（P1-4）
 * ============================================================================
 * 协议（见 docs/战斗桥接协议_v1.0.md）约定：正文 AI 在「交手前」停笔，并在最后一行
 * 输出机器可读信号：
 *
 *   <!-- BATTLE_SIGNAL: {"foes":[{"name":"灰骨守卫","level":3,"count":2}]} -->
 *
 * 这个模块只做三件事，纯函数、不碰宿主、不调 AI：
 *   1) 从一段正文里把信号抠出来（只认最后一个，与 MAP_SIGNAL 同规矩）
 *   2) 校验字段（名字/等级/数量/技能），坏字段给可读原因而不是抛异常
 *   3) 按层级把数值夹进基准区间 —— AI 给多少写多少会让战斗失衡
 *
 * 为什么必须夹紧：协议允许 AI 按世界背景生成敌人，模型很容易把「精英怪」写成
 * 9999 攻。夹紧之后既尊重它的设定（名字/技能/大致强度），又不会一回合秒人。
 * 数值区间是《核心数值总表》的层级刻度；换卡后层级系数由世界规则包决定，
 * 这里只管「同一层级内的合理范围」。
 */

/** 文档里信号的起始标记。改字必须同步 ui/hide 与 st_adapter 的剥离正则。 */
export const MARK = 'BATTLE_SIGNAL';

/** 一次信号里最多容几个敌人（含 count 展开）。再多就不是遭遇战，是攻城。 */
export const MAX_UNITS = 8;
/** 单个敌人数量的上限。 */
export const MAX_COUNT = 6;

/**
 * 临时友方上限（v2.17）。
 * 主角 + 卡内队友通常已经 1~4 人，再塞更多就没法在配牌界面里看清了。
 * 注意：这里只限「AI 现场生成的临时帮手」，卡内队友不走这条。
 */
export const MAX_FRIENDS = 4;

/** 层级基准表（与 combat_link.suggestEnemy 同一份，单源在此）。 */
export const BANDS = {
    hp: [350, 700, 1400, 3500, 7000, 14000, 35000],
    atk: [15, 65, 150, 330, 850, 1900, 4500],
    def: [100, 200, 300, 600, 1200, 2400, 4000],
};

function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
function isNum(v) { return typeof v === 'number' && Number.isFinite(v); }
function toInt(v, dflt) {
    const n = Number(v);
    return Number.isFinite(n) ? Math.round(n) : dflt;
}
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

/** 层级下标 0-6（Lv1-4 → 0）。 */
export function tierIndex(level) {
    return clamp(Math.ceil(clamp(toInt(level, 1), 1, 99) / 4) - 1, 0, BANDS.hp.length - 1);
}

/** 某一层级的基准值。 */
export function bandOf(level) {
    const i = tierIndex(level);
    return { hp: BANDS.hp[i], atk: BANDS.atk[i], def: BANDS.def[i] };
}

/**
 * 把 AI 给的数值夹进「同层级合理范围」：基准 ×0.6 ~ ×1.6。
 * 缺省就用基准。夹紧过就记一条 warning，让玩家知道模型吹过头了。
 */
function clampStat(value, base, label, name, warnings) {
    const lo = Math.round(base * 0.6);
    const hi = Math.round(base * 1.6);
    if (value === undefined || value === null || value === '') return base;
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) {
        warnings.push(name + ' 的 ' + label + ' 不是正数，已按基准 ' + base + ' 处理');
        return base;
    }
    const out = clamp(Math.round(n), lo, hi);
    if (out !== Math.round(n)) {
        warnings.push(name + ' 的 ' + label + ' ' + n + ' 超出基准区间 [' + lo + ',' + hi + ']，已夹紧为 ' + out);
    }
    return out;
}

/** 属性名归一：语义键（str/agi…）与中文五维/任意词都收，值夹进 1..(base×3)。 */
function clampAttrs(raw, base, name, warnings) {
    if (!isObj(raw)) return null;
    const out = {};
    const cap = Math.max(6, Math.round(base * 3));
    Object.keys(raw).forEach(k => {
        const v = Number(raw[k]);
        if (!Number.isFinite(v)) return;
        const c = clamp(Math.round(v), 1, cap);
        if (c !== Math.round(v)) {
            warnings.push(name + ' 的属性「' + k + '」' + v + ' 超出 [' + 1 + ',' + cap + ']，已夹紧为 ' + c);
        }
        out[k] = c;
    });
    return Object.keys(out).length ? out : null;
}

/* ------------------------------------------------------------------ 抽取 */

/**
 * 抠出正文里所有 BATTLE_SIGNAL 的 JSON 原文。
 * 与 MAP_SIGNAL 一样：注释被 HTML 包着，正文模型偶尔会多打几个空格或换行。
 */
export function extractSignals(text) {
    const s = String(text == null ? '' : text);
    const re = new RegExp('<!--\\s*' + MARK + '\\s*:\\s*([\\s\\S]+?)\\s*-->', 'g');
    const out = [];
    let m;
    while ((m = re.exec(s)) !== null) {
        out.push({ raw: m[0], body: m[1].trim(), index: m.index, end: m.index + m[0].length });
    }
    return out;
}

/** 从正文里取最后一个信号；没有就返回 null。 */
export function lastSignalBody(text) {
    const all = extractSignals(text);
    return all.length ? all[all.length - 1].body : null;
}

/* ------------------------------------------------------------------ 解析 */

/**
 * 解析单个单位（敌人与临时友方共用同一套夹紧规则）。
 *
 * 为什么友方也要夹紧：临时帮手同样是 AI 现场编的，模型很容易写出「精灵女王
 * 一击 9999」。夹紧之后既尊重它的设定，又不会让玩家看着队友秒杀全场。
 *
 * @returns {{unit:object, count:number}|null}
 */
function parseUnit(f, idx, label, side, warnings, errors) {
    if (!isObj(f)) { errors.push(label + '[' + idx + '] 不是对象'); return null; }
    const name = String(f.name == null ? '' : f.name).trim().slice(0, 24);
    if (!name) { errors.push(label + '[' + idx + '] 缺少 name'); return null; }

    // 等级：优先 level；只有 tier（境界体系）时按「一层 4 级」折算
    let level = toInt(f.level, 0);
    if (!level && isNum(Number(f.tier))) level = clamp(toInt(f.tier, 1), 1, 25) * 4 - 3;
    level = clamp(level || 1, 1, 99);

    const count = clamp(toInt(f.count, 1), 1, MAX_COUNT);
    const band = bandOf(level);

    // 战斗数据：给什么用什么，但夹进基准区间
    const hp = clampStat(f.hp, band.hp, 'HP', name, warnings);
    const atk = clampStat(f.atk, band.atk, '攻击', name, warnings);
    const def = clampStat(f.def, band.def, '防御', name, warnings);
    let attrs = clampAttrs(f.attrs, Math.max(8, Math.round(atk / 3)), name, warnings);

    // 必须给一份 attrs：startBattle 的规矩是「没有 attrs 就走 suggestEnemy 推」，
    // 而 suggestEnemy 会把 hp 当数字用（我们这里是 {cur,max}），
    // 结果就把夹紧过的数值全丢掉、重算一遍。给上 attrs 才能保住信号里的数。
    if (!attrs) {
        const b = Math.round(8 + Math.ceil(level / 4) * 4);
        attrs = {
            str: b, agi: Math.max(1, b - 2), con: Math.max(1, b - 1),
            int: Math.max(4, b - 6), spi: Math.max(4, b - 5),
        };
    }

    const skills = Array.isArray(f.skills)
        ? f.skills.slice(0, 8).map(s => {
            if (typeof s === 'string') return { name: s };
            if (!isObj(s)) return null;
            const o = { name: String(s.name == null ? '' : s.name).trim().slice(0, 20) };
            if (!o.name) return null;
            if (Number.isFinite(Number(s.power))) o.power = Math.max(0, Math.round(Number(s.power)));
            if (s.kind === 'act' || s.kind === '动作') o.kind = 'act';
            // 只给演出传元素，保留信号原有的伤害计算规则。
            const element = s.element || s.dmgType || s.attr;
            if (typeof element === 'string') o.visualElement = element.slice(0, 12);
            return o;
        }).filter(Boolean)
        : [];

    const unit = {
        name, level,
        tier: Math.ceil(level / 4),
        side,
        atk, def,
        attrs,
        hp: { cur: hp, max: hp },
        skills,
    };
    if (f.boss === true || f.isBoss === true) unit.boss = true;
    if (isObj(f.items)) unit.items = f.items;
    return { unit, count };
}

/**
 * 把一批 spec 展开成单位数组（处理 count 与上限）。
 * @returns {number} 实际收下的个数
 */
function expandUnits(list, label, side, sink, max, warnings, errors) {
    let capped = false;
    for (let i = 0; i < list.length; i++) {
        const p = parseUnit(list[i], i, label, side, warnings, errors);
        if (!p) continue;
        for (let c = 0; c < p.count; c++) {
            if (sink.length >= max) { capped = true; break; }
            sink.push(c === 0 ? p.unit : {
                ...p.unit,
                // 多只同名加编号，否则 UI 里两个「霜狼」分不清，选目标会乱
                name: p.unit.name + '·' + (c + 1),
                hp: { cur: p.unit.hp.max, max: p.unit.hp.max },
            });
        }
        if (sink.length >= max) { capped = true; break; }
    }
    return capped;
}

/* ------------------------------------------------------------------ 解析 */

/**
 * 解析一段 BATTLE_SIGNAL JSON，并展开 count、夹紧数值。
 *
 * v2.17 起支持 `friends`（剧情中临时帮玩家的角色，AI 现场生成）：
 *   <!-- BATTLE_SIGNAL: {"friends":[{"name":"游侠 凯","level":5}],"foes":[…]}
 * 注意：`friends` 只放「卡里没有的临时帮手」。卡内队伍由 core/party.js 从 MVU 读，
 * 不走这里 —— 否则同一批人会算两遍。
 *
 * @param {string} body 信号 JSON 原文（不含 <!-- -->）
 * @param {object} [pack] 世界规则包（只用来判断「有没有层级刻度」，数值夹紧用内置基准）
 * @returns {{ok:boolean, enemies:Array, allies:Array, errors:string[], warnings:string[], raw:string}}
 */
export function parseSignalBody(body, pack) {
    const errors = [];
    const warnings = [];
    const empty = { ok: false, enemies: [], allies: [], errors, warnings, raw: String(body == null ? '' : body) };
    if (!body) { errors.push('信号为空'); return empty; }

    let json = null;
    try {
        json = JSON.parse(body);
    } catch (e) {
        // 模型常写中文引号或漏引号，这里给可读提示，顺便给出前 40 字
        errors.push('信号不是合法 JSON（注意必须用半角英文引号与冒号）：' + String(e && e.message || e)
            + ' · 原文开头：' + String(body).slice(0, 40));
        return empty;
    }
    if (!isObj(json)) { errors.push('信号根节点必须是对象'); return empty; }

    const foes = json.foes;
    if (!Array.isArray(foes) || !foes.length) {
        errors.push('foes 必须是非空数组');
        return empty;
    }

    const enemies = [];
    const allies = [];

    // ---- 临时友方（可选）----
    const friends = json.friends;
    if (friends !== undefined && friends !== null) {
        if (!Array.isArray(friends)) {
            errors.push('friends 必须是数组（没有就整个省略，不要写 null）');
        } else if (friends.length) {
            const cappedF = expandUnits(friends, 'friends', 'ally', allies, MAX_FRIENDS, warnings, errors);
            if (cappedF) warnings.push('临时友方超过 ' + MAX_FRIENDS + ' 个，多余的已丢弃');
        }
    }

    // ---- 敌人（必填）----
    const cappedE = expandUnits(foes, 'foes', 'enemy', enemies, MAX_UNITS, warnings, errors);
    if (cappedE) warnings.push('敌人数超过 ' + MAX_UNITS + ' 个，多余的已丢弃');

    if (!enemies.length) {
        if (!errors.length) errors.push('foes 里没有可用的敌人');
        return empty;
    }
    return { ok: true, enemies, allies, errors, warnings, raw: String(body) };
}

/**
 * 从整段正文里解析战斗信号。
 * @returns {{ok:boolean, enemies:Array, errors:string[], warnings:string[], raw:string, count?:number}}
 */
export function parseBattleSignal(text, pack) {
    const all = extractSignals(text);
    if (!all.length) {
        return { ok: false, enemies: [], errors: [], warnings: [], raw: '', none: true };
    }
    const last = all[all.length - 1];
    const r = parseSignalBody(last.body, pack);
    if (all.length > 1 && r.ok) {
        r.warnings = r.warnings.concat(['正文里有 ' + all.length + ' 个 BATTLE_SIGNAL，只处理最后一个']);
    }
    // 信号之后还有正文 = 违反了「交手前停笔」，记 warning 但照样处理
    const tail = String(text == null ? '' : text).slice(last.end).trim();
    if (r.ok && tail) {
        r.warnings = r.warnings.concat(['BATTLE_SIGNAL 之后仍有正文（协议要求它是最后一行）']);
    }
    return { ...r, count: all.length };
}

/* ------------------------------------------------------------------ 待战 */

let pending = null;

/** 收下一条待战遭遇（P1-5 的对战按钮读它）。 */
export function setPendingEncounter(signal, sourceText) {
    pending = {
        at: Date.now(),
        enemies: (signal && signal.enemies) || [],
        // 临时友方（AI 现场生成，卡里没有）。卡内队友不在这里，由 core/party.js 读。
        allies: (signal && signal.allies) || [],
        warnings: (signal && signal.warnings) || [],
        raw: (signal && signal.raw) || '',
        excerpt: String(sourceText == null ? '' : sourceText).slice(0, 400),
    };
    return pending;
}

export function getPendingEncounter() {
    return pending;
}

export function clearPendingEncounter() {
    const had = !!pending;
    pending = null;
    return had;
}

export default {
    MARK, MAX_UNITS, MAX_COUNT, BANDS,
    tierIndex, bandOf, extractSignals, lastSignalBody,
    parseSignalBody, parseBattleSignal,
    setPendingEncounter, getPendingEncounter, clearPendingEncounter,
};
