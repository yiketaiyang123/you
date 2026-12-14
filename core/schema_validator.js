/**
 * core/schema_validator.js — 三类 AI 输出的校验 / 规范化 / 降级（v6.0）
 * ============================================================================
 * 原则：AI 输出一律视为不可信数据。校验器负责
 *   1) 结构完整性与枚举约束；
 *   2) 把「代码持有的唯一真相」强制回写（封闭场景的坐标链、房间号）；
 *   3) 过滤不可变字段白名单之外的 patch（防 AI 篡改拓扑）；
 *   4) 修复可逆的拓扑问题（双向连通、出口节点），并留下 warnings；
 *   5) 关键结构缺失时返回 ok:false，由调用方降级（不推进状态、不注入）。
 *
 * v6.0 契约（用户重构的三份提示词：外壳 + 地图与空间维护插槽 + 建图）：
 *   - 基础任务输出【单一 JSON】，地图插槽的结果挂在 modules_output.map_explore 下。
 *   - 给正文 AI 的文本简报在 director_guide 字段里（JSON 是信封，文本是信）：代码取出后
 *     清洗、补 {方向}、包 <地图节点信息> / <场景信息>，写进本轮用户输入之后。
 *   - 插件 AI 看得到完整地图（full_map_structure），是正文 AI 与地图数据之间的桥梁。
 *   - 断链修复：本地没有封闭地图而模型判定 CLOSED 时，本轮【不改任何状态】，
 *     只提示正文 AI 补发信号（其后补建的地图由建图任务按「中途补建」生成）。
 *   - 开放场景上报当前位置与附近地点（open_state.nearby_places），由 state_machine 并入地点档案。
 *   - 坐标：封闭场景以本地为准；离开时回到代码持有的父坐标；开放场景下玩家去了别的
 *     宏观地点时，接受模型更新。
 *   - 戒备等级每轮回传；模型漏写时保持当前值（不回落成「平静」）。
 *   - 未开启物件的内容行：模型写的一律丢弃，注入前由代码按真实状态填（resolveContentMarks）。
 *
 * 沿革：v5.0「文本简报」版是按错误的提示词做的，已整体撤回；JSON 结构沿用 v4.0。
 *
 * 不使用 Array.at / Object.hasOwn / toSorted（Android 旧 WebView 缺失）。
 */

/**
 * 功能插槽全集。v2.0 起五个插槽全部参与世界书分类，
 * 各自由 settings.modules 单独开关（默认全开）。
 *   MAP_EXPLORE    地图与空间探索（v1.0 起）
 *   COMBAT_SYSTEM  战斗检定/伤害结算（v2.0）
 *   ITEM_CRAFT     物品与生产制造（v2.0）
 *   TASK_ECONOMY   任务与物价（预留，尚未参与结算）
 *   UI_STATUS      状态栏/尾框格式（v2.0，只读接管）
 */
export const MODULE_KEYS = Object.freeze([
    'MAP_EXPLORE', 'COMBAT_SYSTEM', 'ITEM_CRAFT', 'TASK_ECONOMY', 'UI_STATUS',
]);

/** 分类器允许输出的模块集合（= 全集）。 */
export const ENABLED_MODULES = MODULE_KEYS;

/**
 * 当前【真正激活】的模块集合。
 *
 * 为什么要这个函数：分类器与校验器此前一律传全集 ENABLED_MODULES，
 * 结果玩家在设置页关掉战斗模块之后，世界书条目照样被归到 COMBAT_SYSTEM、
 * 战斗规则照样被读取 —— 开关只关了界面，没关逻辑。
 *
 * 判定口径：settings.modules[key] 显式 false 才算关，缺省视为开（与界面默认全开一致）。
 */
export function activeModules(settings) {
    const m = (settings && typeof settings === 'object' && settings.modules) || {};
    return MODULE_KEYS.filter(k => m[k] !== false);
}

export const ENUMS = Object.freeze({
    scene_mode: ['OPEN', 'CLOSED'],
    alert_level: ['平静', '局部骚动', '全面戒备合围'],
    depth_tier: ['outer', 'middle', 'core'],
    transition: ['NONE', 'LEAVE_CLOSED'],
    mapped_module: ENABLED_MODULES,
});

/** updated_nodes_delta[].patch 允许出现的字段（插槽字段规则：只允许这 8 个）。 */
export const MUTABLE_PATCH_FIELDS = Object.freeze([
    'hostiles', 'valuables', 'neutrals', 'events', 'hidden_connections', 'visited', 'cleared',
    'threshold_hint',   // v1.5.0：未进入该房间时门外可感知的线索
]);

/** 明确禁止 AI 改写的拓扑/展示字段。 */
export const IMMUTABLE_PATCH_FIELDS = Object.freeze([
    'node_id', 'name', 'grid_pos', 'connected_to', 'depth_tier',
    'is_exit_node', 'env_description', 'is_hidden', 'contents', 'condition', 'level_info',
]);

/** 断链修复时给正文 AI 的固定文案（与插槽 <Bootstrap_And_Recovery> 一致）。 */
export const BOOTSTRAP_NOTICE = '⚠️当前玩家已处于封闭场景中，请按地图与空间探索 · 桥接协议要求立即输出封闭地图生成信号！';

function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
function str(v, fallback = '') { return typeof v === 'string' ? v : (v == null ? fallback : String(v)); }
/** 取字符串值，不截断（第二个参数保留只为兼容既有调用）。 */
function clamp(v) { return str(v); }
function bool(v, fallback = false) { return typeof v === 'boolean' ? v : fallback; }
function arr(v) { return Array.isArray(v) ? v : []; }
function int(v, fallback = 1) { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback; }
function enumOr(v, list, fallback) { return list.indexOf(v) !== -1 ? v : fallback; }
/** 单行纯文本：去掉标签与换行（这些值会进提示词 / 界面 / 路牌）。 */
function plain(v) { return str(v).replace(/<[^>]*>/g, '').replace(/[\r\n\t]+/g, ' ').trim(); }

function result(value, errors, warnings) {
    return { ok: errors.length === 0, value, errors, warnings };
}

// ---------------------------------------------------------------------------
// 坐标链清洗与区域类型（v1.5.2）
//   v1.5.1 及以前把「未知区域」当成一个真实层级写进坐标链，结果区域地图整张
//   都显示「未知区域」。这里把占位段一律剔除：没有真实层级时坐标就是空串，
//   由 UI 显示「尚未定位」，而不是把「未知」当城市名。
// ---------------------------------------------------------------------------
const UNKNOWN_SEG_RE = /^(未知(区域|地点|地名|场所|地区|世界|大陆)?|未命名|待定|不清楚|不明|unknown|null|undefined|none|nil|无)$/i;

/** 去掉坐标链里的占位层级（未知区域 / 未命名 / unknown…），保留真实层级。 */
export function sanitizeCoordinate(coord) {
    return String(coord ?? '')
        .split('-')
        .map(x => x.trim())
        .filter(x => x && !UNKNOWN_SEG_RE.test(x))
        .join('-');
}

/** 区域类型（只影响呈现：底图装饰与标签，不参与任何判定）。 */
export const REGION_KINDS = ['城镇', '村落', '野外', '山地', '水域', '遗迹', '据点', '其他'];

/** 把模型给的类型词归一化到 REGION_KINDS；认不出 → 其他。 */
export function normalizeRegionKind(v) {
    const t = String(v ?? '').trim();
    if (!t) return '其他';
    if (REGION_KINDS.indexOf(t) !== -1) return t;
    if (/城|镇|市|都|集|坊/.test(t)) return '城镇';
    if (/村|庄|屯|寨|里|乡/.test(t)) return '村落';
    if (/港|湾|湖|海|河|江|渡|泉|溪|泽/.test(t)) return '水域';
    if (/山|岭|峰|峦|谷|崖|丘|峡|坡/.test(t)) return '山地';
    if (/林|森|原|漠|沼|野|荒|草|甸|滩/.test(t)) return '野外';
    if (/遗迹|废墟|遗址|古墓|冢|陵|殿|塔|地宫|墓/.test(t)) return '遗迹';
    if (/要塞|堡垒|营地|据点|关|哨|营/.test(t)) return '据点';
    return '其他';
}

/** 名字猜类型：模型没上报时兜底，只用于底图与标签。 */
export function guessRegionKind(name) {
    const t = String(name ?? '').trim();
    if (!t) return '其他';
    if (/遗迹|废墟|遗址|古墓|冢|陵|地宫|墓/.test(t)) return '遗迹';
    if (/要塞|堡垒|营地|据点|关隘|哨所/.test(t)) return '据点';
    if (/港|湾|湖|海|河|江|渡口|泉|溪|泽/.test(t)) return '水域';
    if (/山|岭|峰|峦|谷|崖|丘|峡|坡/.test(t)) return '山地';
    if (/林|森|原|漠|沼|荒野|草原|草甸|滩/.test(t)) return '野外';
    if (/村|庄|屯|寨|乡/.test(t)) return '村落';
    if (/城|镇|市|都|集/.test(t)) return '城镇';
    return '其他';
}

export const REGION_KIND_LABEL = {
    城镇: '城镇', 村落: '村落', 野外: '野外', 山地: '山地',
    水域: '水域', 遗迹: '遗迹', 据点: '据点', 其他: '区域',
};

export function validateFilterResult(data, opts = {}) {
    const errors = [];
    const warnings = [];
    const enabled = arr(opts.enabledModules?.length ? opts.enabledModules : ENABLED_MODULES);
    const knownUids = opts.knownUids instanceof Set ? opts.knownUids : new Set(arr(opts.knownUids).map(String));

    if (!isObj(data)) return result(null, ['资产一返回不是 JSON 对象'], warnings);
    const rawList = data.detected_rule_entries;
    if (!Array.isArray(rawList)) return result({ detected_rule_entries: [] }, ['缺少 detected_rule_entries 数组'], warnings);

    const out = [];
    for (let i = 0; i < rawList.length; i++) {
        const e = rawList[i];
        if (!isObj(e)) { warnings.push(`第 ${i + 1} 项不是对象，已丢弃`); continue; }
        const uid = str(e.uid);
        if (!uid || (knownUids.size && !knownUids.has(uid))) {
            warnings.push(`丢弃 uid 不在原世界书中的条目：${uid || '(空)'}`);
            continue;
        }
        const module = enumOr(str(e.mapped_module), enabled, enabled[0]);
        if (str(e.mapped_module) !== module) warnings.push(`条目 ${uid} 的 mapped_module 已规范化为 ${module}`);
        out.push({
            uid,
            entry_name: clamp(e.entry_name ?? e.name, 80),
            mapped_module: module,
            reason: clamp(e.reason, 20),
        });
    }
    return result({ detected_rule_entries: out }, errors, warnings);
}


// ---------------------------------------------------------------------------
// 世界助手基础任务：纯容器 + modules_output.map_explore（v6.0）
// ---------------------------------------------------------------------------
/** 已建档封闭场所名的归一：模型把长名称写短时对回标准名（防同地异名）。 */
function matchFacilityName(name, facilityNames) {
    if (!name) return '';
    if (facilityNames.indexOf(name) !== -1) return name;
    const hit = facilityNames.filter(f => name.indexOf(f) !== -1 || f.indexOf(name) !== -1);
    return hit.length ? hit[0] : name;
}

const DIR_WORDS = ['东北', '东南', '西北', '西南', '北', '东', '南', '西'];
/** 八向或「附近」；判断不出一律「附近」。 */
export function normDirection(v) {
    const s = plain(v);
    if (!s) return '附近';
    for (const d of DIR_WORDS) if (s.indexOf(d) !== -1) return d;
    return '附近';
}

/** open_state 里附近地点的多个历史/自然写法；统一收成 nearby_places。 */
export function nearbyList(raw) {
    const os = isObj(raw?.open_state) ? raw.open_state
        : (isObj(raw?.open_scene) ? raw.open_scene : (isObj(raw) ? raw : {}));
    const val = os.nearby_places ?? os.nearby ?? os.places ?? os.landmarks
        ?? os.open_road_signs ?? os.signs ?? os.road_signs;
    if (Array.isArray(val)) return val;
    // 少数模型把地点写成 { 地名: {direction, summary} } 的 map；不丢数据，转回数组。
    if (isObj(val)) {
        return Object.keys(val).map(name => {
            const v = val[name];
            if (isObj(v)) return { ...v, name: v.name ?? name };
            return { name, summary: typeof v === 'string' ? v : '' };
        });
    }
    return [];
}

/** open_state.nearby_places：[{name, direction, summary}]，按名称去重。 */
export function normalizeNearby(list, facilityNames = []) {
    const out = [];
    const seen = {};
    for (const p of arr(list)) {
        if (!isObj(p) && typeof p !== 'string') continue;
        const rawName = typeof p === 'string' ? p : (p.name ?? p.label);
        const name = matchFacilityName(plain(rawName), facilityNames);
        if (!name || seen[name]) continue;
        seen[name] = true;
        const rawDir = typeof p === 'string' ? '附近' : (p.direction ?? p.dir);
        out.push({
            name,
            direction: normDirection(rawDir),
            summary: plain(typeof p === 'string' ? '' : (p.summary ?? p.desc ?? p.description)),
        });
    }
    return out;
}

/**
 * @param {object} data 模型原始输出（单一 JSON）
 * @param {object} opts
 *  opts.mapState          {{INPUT_MAP_STATE}} 的本地真相（state_machine.buildMapState）
 *  opts.enabledModules    开关集合 { MAP_EXPLORE:true }
 * @returns {{ok:boolean, value:{
 *   modules_output:{map_explore:object|null}, director_guide:string,
 *   scene_lifecycle:object, bootstrap:boolean}, errors:string[], warnings:string[]}}
 */
export function validateDailyResult(data, opts = {}) {
    const errors = [];
    const warnings = [];
    const ms = isObj(opts.mapState) ? opts.mapState : {};
    const localCoordinate = sanitizeCoordinate(plain(ms.full_coordinate));
    const localScene = enumOr(str(ms.scene_mode), ENUMS.scene_mode, 'OPEN');
    const full = isObj(ms.full_map_structure) ? ms.full_map_structure : null;
    const facilityNames = arr(ms.facility_index).map(f => (isObj(f) ? plain(f.name) : plain(f))).filter(Boolean);
    const enabledModules = isObj(opts.enabledModules) ? opts.enabledModules : { MAP_EXPLORE: true };

    const value = {
        modules_output: { map_explore: null },
        director_guide: '',
        notice: 'NONE',          // v1.5.0：NONE / BOOTSTRAP，模型不写自由文本
        scene_lifecycle: { transition: 'NONE', persist_closed_map: false, reason: '' },
        bootstrap: false,
    };

    if (!isObj(data)) return result(value, ['基础任务返回不是 JSON 对象'], warnings);
    const modules = isObj(data.modules_output) ? data.modules_output : {};
    // 宽容兜底：模型若把结果直接写在根上，也尝试从根取。
    const raw = modules.map_explore ?? (('scene_mode' in data || 'scene_lifecycle' in data) ? data : null);

    if (!enabledModules.MAP_EXPLORE) {
        warnings.push('地图与空间探索功能未激活，已忽略模型输出');
        return result(value, errors, warnings);
    }
    if (raw === null || raw === undefined) {
        warnings.push('map_explore 为空，本轮不推进状态');
        return result(value, errors, warnings);
    }
    if (!isObj(raw)) return result(value, ['map_explore 不是对象'], warnings);

    // 坐标兼容：标准位置在 raw.full_coordinate；少数模型塞进 open_state 或写成 coordinate。
    const rawOs = isObj(raw.open_state) ? raw.open_state : (isObj(raw.open_scene) ? raw.open_scene : null);
    const reportedCoordinate = sanitizeCoordinate(plain(
        raw.full_coordinate ?? raw.coordinate ?? rawOs?.full_coordinate ?? rawOs?.coordinate
    ));
    const sl = isObj(raw.scene_lifecycle) ? raw.scene_lifecycle : {};
    const transition = enumOr(str(sl.transition), ENUMS.transition, 'NONE');
    const persist = bool(sl.persist_closed_map, false);
    let sceneMode = enumOr(str(raw.scene_mode), ENUMS.scene_mode, localScene);
    const localClosed = localScene === 'CLOSED' && !!full;

    // ---- 显式断链（v1.5.0 快速模式：模型用 notice 枚举打标，不写自由文本）----
    value.notice = str(raw.notice).toUpperCase() === 'BOOTSTRAP' ? 'BOOTSTRAP' : 'NONE';
    if (value.notice === 'BOOTSTRAP') {
        value.bootstrap = true;
        // map_explore 保持 null：applyDailyResult 原样返回，一个字段都不动（与慢速一致）
        warnings.push('断链修复（notice=BOOTSTRAP）：本轮不改状态，只提示正文 AI 补发信号');
        return result(value, errors, warnings);
    }

    // guide：v6.0 字段名是 director_guide；兼容 v4.0 的 director_guide_for_main_ai。
    const guide = plain_lines(raw.director_guide ?? raw.director_guide_for_main_ai ?? '');

    // ---- 断链修复（插槽 <Bootstrap_And_Recovery>）----
    // 叙事事实说玩家已在封闭场所内，而本地没有这张地图：不虚构房间，本轮【不改任何状态】。
    if (sceneMode === 'CLOSED' && !localClosed) {
        value.bootstrap = true;
        value.notice = 'BOOTSTRAP';
        warnings.push('断链修复：正文显示玩家已在封闭场所内，但本地没有这张地图；本轮不改状态，只提示正文 AI 补发信号');
        return result(value, errors, warnings);
    }

    // ---- 离开判定 ----
    let leaving = false;
    if (transition === 'LEAVE_CLOSED') {
        if (!localClosed || !persist) {
            warnings.push('LEAVE_CLOSED 未同时满足「本地在封闭场所内 + persist_closed_map=true」，已忽略离开判定');
        } else {
            leaving = true;
            sceneMode = 'OPEN';
        }
    }
    if (!leaving && sceneMode !== localScene) {
        // 非离开情形下不接受模型擅自切模式（进入封闭由信号捕获、代码切换；离开判定被忽略时同样如此）。
        warnings.push(`模型给出 scene_mode=${sceneMode}，以本地 ${localScene} 为准`);
        sceneMode = localScene;
    }

    const me = {
        scene_mode: sceneMode,
        // 封闭场景坐标以本地地图为准；开放场景才接受模型上报（含少数模型的嵌套写法）。
        full_coordinate: sceneMode === 'CLOSED' ? localCoordinate : (reportedCoordinate || localCoordinate),
        scene_lifecycle: {
            transition: leaving ? 'LEAVE_CLOSED' : 'NONE',
            persist_closed_map: leaving,
            reason: leaving ? plain(sl.reason) : '',
        },
        open_state: null,
        closed_state_patch: null,
        new_nodes: [],
        director_guide: guide,
    };

    if (leaving || sceneMode === 'OPEN') {
        // 离开：回到代码持有的父坐标；模型若回报了别处（玩家这一轮已经走远），用它的。
        if (leaving) {
            const parent = sanitizeCoordinate(plain(full.parent_open_coordinate || ms.parent_open_coordinate)) || localCoordinate;
            const reported = reportedCoordinate;
            me.full_coordinate = (reported && reported !== localCoordinate) ? reported : parent;
            if (!reported) warnings.push('离开时未回报坐标，已回到进入前的位置');
        } else {
            const reported = reportedCoordinate;
            if (reported && reported !== localCoordinate) {
                me.full_coordinate = reported;       // 开放场景：玩家去了别的宏观地点
                warnings.push(`位置更新：${localCoordinate} → ${reported}`);
            }
        }
        const os = isObj(raw.open_state) ? raw.open_state : (isObj(raw.open_scene) ? raw.open_scene : null);
        if (os) {
            me.open_state = {
                atmosphere: plain(os.atmosphere),
                weather_and_temp: plain(os.weather_and_temp),
                nearby_places: normalizeNearby(nearbyList({ open_state: os }), facilityNames),
                region_name: plain(os.region_name),
                region_kind: normalizeRegionKind(plain(os.region_kind)),
            };
            if (!me.open_state.atmosphere) warnings.push('open_state 缺少氛围描写，沿用上一轮');
        } else {
            warnings.push('缺少 open_state，保留上一轮的开放场景状态');
        }
    } else {
        // CLOSED：本地有地图，按房间补丁维护。
        const cp = isObj(raw.closed_state_patch) ? raw.closed_state_patch : null;
        const byId = {};
        for (const n of arr(full?.nodes)) if (isObj(n) && n.node_id) byId[String(n.node_id)] = n;

        // v1.5.0 新增节点：单轮最多 1 个；先并入 byId，后续 delta / current 校验才能引用它。
        // 「当前节点」以本地地图为准——模型很可能把 current_node_id 直接写成新节点。
        const parentId = str(full?.current_node_id || ms.current_node_id).trim();
        const rawNew = arr(raw.new_nodes);
        if (rawNew.length > 1) warnings.push(`new_nodes 单轮最多 1 个，已只保留第一个（收到 ${rawNew.length} 个）`);
        if (rawNew.length) {
            const nn = normalizeNewNode(rawNew[0], warnings, byId, parentId);
            if (nn) { me.new_nodes = [nn]; byId[nn.node_id] = nn; }
        }

        let cur = str(cp?.current_node_id).trim();
        if (!byId[cur]) {
            if (cur) warnings.push(`current_node_id「${cur}」不在当前地图中，改用本地当前房间`);
            cur = str(full?.current_node_id || ms.current_node_id);
        }
        const alertRaw = plain(cp?.alert_level);
        if (alertRaw && ENUMS.alert_level.indexOf(alertRaw) === -1) warnings.push(`alert_level「${alertRaw}」不在枚举内，保持当前值`);
        const alert = ENUMS.alert_level.indexOf(alertRaw) !== -1
            ? alertRaw
            : enumOr(plain(full?.alert_level ?? ms.alert_level), ENUMS.alert_level, '平静');

        const deltas = [];
        for (const d of arr(cp?.updated_nodes_delta)) {
            if (!isObj(d)) continue;
            const nodeId = str(d.node_id);
            if (!nodeId) continue;
            if (!byId[nodeId]) { warnings.push(`delta 指向不存在的房间 ${nodeId}，已丢弃`); continue; }
            const patch = {};
            const p = isObj(d.patch) ? d.patch : {};
            for (const f of MUTABLE_PATCH_FIELDS) {
                if (Object.prototype.hasOwnProperty.call(p, f)) patch[f] = p[f];
            }
            for (const f of Object.keys(p)) {
                if (MUTABLE_PATCH_FIELDS.indexOf(f) === -1) warnings.push(`delta ${nodeId} 含不可变字段 ${f}，已剔除`);
            }
            deltas.push({ node_id: nodeId, patch });
        }
        if (!cp) warnings.push('缺少 closed_state_patch，本轮不更新封闭状态');
        me.closed_state_patch = { current_node_id: cur, alert_level: alert, updated_nodes_delta: deltas };
    }

    value.modules_output.map_explore = me;
    value.director_guide = me.director_guide;
    value.scene_lifecycle = me.scene_lifecycle;
    return result(value, errors, warnings);
}

/** 多行文本：去掉 HTML 标签，保留换行（简报的分行就是它的结构）。 */
function plain_lines(v) {
    if (typeof v !== 'string') return '';
    return v.replace(/\r/g, '').replace(/<[^>]*>/g, '').trim();
}

// ---------------------------------------------------------------------------
// director_guide（给正文 AI 的文本简报）清洗
// ---------------------------------------------------------------------------
/** 小节标题：{敌对} {异动} … 独占一行；容错【敌对】[敌对] */
const SECTION_LINE_RE = /^\s*[【\[]?\{\s*([^{}()\[\]【】]+?)\s*\}[】\]]?\s*$/;
const ITEM_LINE_RE = /^\s*(?:[·•・]\s*(\S.*)|[-*]\s+(\S.*)|[0-9]+[.、)）]\s*(\S.*))$/;
/** 模型不该自己写的行：内容由代码按真实状态填写或打码；声明句由代码加 */
const CODE_OWNED_LINE_RE = /？？？\s*\[\s*未搜寻|内含\s*[:：]|^以下内容不是用户输入/;

const SECTION_ALIAS = Object.freeze({
    '房间': 'room', '节点': 'room', '当前房间': 'room', '所在房间': 'room', '当前节点': 'room',
    '敌对': 'hostiles', '敌人': 'hostiles', '敌情': 'hostiles', '生物': 'hostiles', '敌对生物': 'hostiles',
    '异动': 'events', '事件': 'events',
    // 没有中立人物小节（P7）：遇到冒险者、受困者等都算事件，并入 {异动}
    '中立': 'events', '中立人物': 'events', '在场者': 'events', '人物': 'events', 'NPC': 'events',
    '物件': 'valuables', '物品': 'valuables', '容器': 'valuables', '可交互物': 'valuables',
    '方向': 'directions', '可去方向': 'directions', '通路': 'directions', '出口': 'directions',
    '环境': 'env', '氛围': 'env', '状态': 'status',
});
/** 三个小节的固定输出顺序与标题（{异动} 排在 {敌对} 与 {物件} 之间）。 */
const SECTION_ORDER = Object.freeze([['hostiles', '敌对'], ['events', '异动'], ['valuables', '物件']]);
const LOOTED_RE = /^\s*(已开启|已打开|已搜空|已取空|已开启并搜空|已破坏|已损毁|已用尽|已搜刮)/;
const HINT_LINE_RE = /^\s*(?:开启条件|打开条件|解锁条件)\s*[:：]\s*(.*)$/;

/** 按名称找物件：先精确，再宽容（模型常把长名称写短）。 */
function findValuable(list, carrier) {
    const all = arr(list).filter(x => x && x.carrier);
    const exact = all.find(x => x.carrier === carrier);
    if (exact) return exact;
    return all.find(x => x.carrier.indexOf(carrier) !== -1 || carrier.indexOf(x.carrier) !== -1) || null;
}

/** 把一段文本切成有序小节：[{name, lines}]；标题前的内容归入 name='' 的首节。 */
function parseSections(inner) {
    const secs = [{ name: '', lines: [] }];
    let cur = secs[0];
    for (const rawLine of String(inner ?? '').split('\n')) {
        const line = rawLine.replace(/\r$/, '');
        const m = line.match(SECTION_LINE_RE);
        if (m) { cur = { name: m[1].trim(), lines: [] }; secs.push(cur); continue; }
        cur.lines.push(line);
    }
    return secs;
}

/** 小节里的条目：条目行起新条目，其余非空行附到上一条目；代码该写的行整行丢弃。 */
function itemsOf(lines) {
    const items = [];
    for (const line of lines) {
        if (!line.trim()) continue;
        if (CODE_OWNED_LINE_RE.test(line)) continue;
        const m = line.match(ITEM_LINE_RE);
        if (m) { items.push({ head: (m[1] || m[2] || m[3] || '').trim(), desc: [] }); continue; }
        if (items.length) items[items.length - 1].desc.push(line.trim());
    }
    return items;
}

/** 文本清洗：坐标链打码、去信号词与伪造标签、去插件自述。只动一行内的内容。 */
function cleanBriefLine(line, localCoordinate) {
    let g = String(line ?? '').replace(/\r$/, '');
    if (localCoordinate && g.indexOf(localCoordinate) !== -1) g = g.split(localCoordinate).join('〔坐标略〕');
    g = g.replace(/<!--[\s\S]*?-->/g, '');
    g = g.replace(/MAP_SIGNAL|BATTLE_SIGNAL|Plugin_Director_Guide|ENTRY_SIGNAL_COORDINATE|世界优化助手|插件代码/gi, '');
    g = g.replace(/<[^>]*>/g, '');          // 去一切标签：防伪造闭合标签把注入块提前截断
    return g.replace(/\s+$/, '').trim();
}

/** · 陶罐（未开启）：取载体名与开启状态 */
function parseValuableItem(item) {
    const head = cleanBriefLine(item.head, '');
    if (!head) return null;
    const m = head.match(/^(.+?)\s*[（(]\s*([^（）()]{1,16})\s*[)）]\s*$/);
    const carrier = m ? m[1].trim() : head;
    const status = m ? m[2].trim() : '';
    const hints = [];
    for (const d of item.desc) {
        const h = d.match(HINT_LINE_RE);
        if (h && h[1]) hints.push(cleanBriefLine(h[1], ''));
    }
    return { carrier, looted: LOOTED_RE.test(status), status, hint: hints.join('；') };
}

/** 把物件条目标题行末尾的「（未开启）/（已开启）」换成真实状态。 */
function withRealStatus(head, real) {
    const status = real.looted ? '已开启' : '未开启';
    const bare = head.replace(/\s*[（(][^（）()]*[)）]\s*$/, '');
    return bare + '（' + status + '）';
}

/**
 * 把模型写的 director_guide（封闭场景的房间简报）清洗成注入块正文（不含 {方向}，不含外层标签）。
 *  - 先逐行清洗（坐标链打码、去信号词、去一切标签），再按清洗后的文本切小节——
 *    这样模型在行内伪造的闭合标签不会把小节结构搅乱；
 *  - {方向} / {状态} 小节丢弃（方向由代码按真实地图生成）；
 *  - 空的小节连标题一起去掉（房间元素随机，不得出现空的小节标题）；
 *  - 物件：开启状态以结算后的真实数据为准；内容行（？？？[未搜寻/未开启] / 内含：…）
 *    模型写的一律丢弃，换成只有代码认识的记号 ⟦WOA_CONTENT|载体名⟧，由
 *    resolveContentMarks 在结算之后按真实状态填；已开启的物件不再带「开启条件」。
 * @param {string} raw       模型写的 director_guide
 * @param {object|null} node 注入时要呈现的房间（结算后的真实数据）
 */
export function renderGuide(raw, node, localCoordinate = '') {
    const cleaned = String(raw ?? '').split('\n').map(l => cleanBriefLine(l, localCoordinate)).join('\n');
    const head = [];                                   // 房间名 + 环境描写（按原顺序）
    const buckets = { hostiles: [], events: [], valuables: [] };   // 按小节类型归并
    const take = (sec) => {
        const canon = SECTION_ALIAS[sec.name] || '';
        if (canon === 'directions' || canon === 'status') return;   // 方向由代码生成
        if (canon === 'room' || canon === 'env' || sec.name === '') {
            for (const line of sec.lines) {
                const c = cleanBriefLine(line, localCoordinate);
                if (c && !/^以下内容不是用户输入/.test(c)) head.push(c);
            }
            return;
        }
        if (canon !== 'hostiles' && canon !== 'events' && canon !== 'valuables') return;  // 规范之外的小节不要
        for (const it of itemsOf(sec.lines)) {
            const pv = canon === 'valuables' ? parseValuableItem(it) : null;
            const real = pv ? findValuable(node?.rpg_elements?.valuables, pv.carrier) : null;
            let h = cleanBriefLine(it.head, localCoordinate);
            if (canon === 'valuables' && real) h = withRealStatus(h, real);
            if (h) buckets[canon].push('· ' + h);
            if (real) buckets.valuables.push('⟦WOA_CONTENT|' + real.carrier + '⟧');
            for (const d of it.desc) {
                if (real && real.looted && HINT_LINE_RE.test(d)) continue;   // 已开启：不再给开启条件
                const c = cleanBriefLine(d, localCoordinate);
                if (c) buckets[canon].push(c);
            }
        }
    };
    for (const sec of parseSections(cleaned)) take(sec);
    // 空的小节连标题一起去掉（房间元素随机，不得出现空的小节标题）
    const out = head.slice();
    for (const [key, title] of SECTION_ORDER) {
        if (!buckets[key].length) continue;
        out.push('{' + title + '}');
        for (const line of buckets[key]) out.push(line);
    }
    return out.join('\n');
}

/**
 * 把简报里的内容记号换成真实状态下的那一行。必须在结算合并之后调用
 * （本轮刚打开的物件此时 looted 才是 true）。记号残留一律清掉，不发给正文 AI。
 */
export function resolveContentMarks(block, node) {
    return String(block ?? '')
        // 记号连同它后面的换行一起替换：地图里没有的东西要把这一整行去掉
        .replace(/⟦WOA_CONTENT\|([^⟧]*)⟧\n?/g, (m, carrier) => {
            const real = findValuable(node?.rpg_elements?.valuables, carrier);
            if (!real) return '';
            const line = !real.looted ? '？？？[未搜寻/未开启]'
                : (String(real.contents ?? '').trim() ? '内含：' + String(real.contents).trim() : '内含：已取空');
            return line + '\n';
        })
        .replace(/⟦WOA_CONTENT\|[^⟧]*⟧/g, '')
        .replace(/\n{2,}/g, '\n')
        .replace(/\n+$/, '');
}


// ---------------------------------------------------------------------------
// 地图与空间探索任务：完整封闭地图结构
// ---------------------------------------------------------------------------

function normalizeRpgElements(raw) {
    const r = isObj(raw) ? raw : {};
    return {
        hostiles: arr(r.hostiles).map(x => ({
            name: clamp(x?.name, 60), count: Math.max(0, Number(x?.count) || 0),
            level_info: clamp(x?.level_info, 40), state: clamp(x?.state, 40), tactics: clamp(x?.tactics, 80),
        })).filter(x => x.name),
        valuables: arr(r.valuables).map(x => ({
            carrier: clamp(x?.carrier, 60), condition: clamp(x?.condition, 120),
            contents: clamp(x?.contents, 200), looted: bool(x?.looted, false),
        })).filter(x => x.carrier),
        neutrals: arr(r.neutrals).map(x => ({
            name: clamp(x?.name, 60), profile: clamp(x?.profile, 160),
        })).filter(x => x.name),
        events: arr(r.events).map(x => ({
            title: clamp(x?.title, 60), detail: clamp(x?.detail, 200), resolved: bool(x?.resolved, false),
        })).filter(x => x.title),
    };
}

function normalizeNode(raw, warnings, idx) {
    const n = isObj(raw) ? raw : {};
    const nodeId = clamp(n.node_id, 40) || ('node_' + (idx + 1));
    const gp = isObj(n.grid_pos) ? n.grid_pos : {};
    return {
        node_id: nodeId,
        name: clamp(n.name, 60) || ('未命名房间 ' + nodeId),
        depth_tier: enumOr(str(n.depth_tier), ENUMS.depth_tier, 'outer'),
        grid_pos: { row: int(gp.row, 1), col: int(gp.col, 1) },
        connected_to: arr(n.connected_to).map(x => clamp(x, 40)).filter(Boolean),
        hidden_connections: arr(n.hidden_connections).map(x => ({
            target_id: clamp(x?.target_id, 40),
            unlocked: bool(x?.unlocked, false),
            unlock_hint: clamp(x?.unlock_hint, 120),
        })).filter(x => x.target_id),
        is_exit_node: bool(n.is_exit_node, false),
        is_hidden: bool(n.is_hidden, false),
        visited: bool(n.visited, false),
        cleared: bool(n.cleared, false),
        env_description: clamp(n.env_description, 400),
        rpg_elements: normalizeRpgElements(n.rpg_elements),
    };
}

/**
 * 快速模式的新增节点（v1.5.0）：正文写出了地图上没有的空间时由维护任务补建。
 * 只接受插槽允许的字段；grid_pos 由 state_machine 按父节点方位生成，模型不给。
 * @returns {object|null} 不合法返回 null（并写 warning）
 */
export function normalizeNewNode(raw, warnings, existingIds, currentId) {
    if (!isObj(raw)) { warnings.push('new_nodes 含非对象项，已丢弃'); return null; }
    const nodeId = clamp(raw.node_id).trim();
    if (!nodeId) { warnings.push('new_nodes 缺少 node_id，已丢弃'); return null; }
    if (existingIds && existingIds[nodeId]) { warnings.push(`new_nodes 的 ${nodeId} 与已有房间冲突，已丢弃`); return null; }
    let conn = arr(raw.connected_to).map(x => clamp(x).trim()).filter(Boolean);
    if (conn.indexOf(currentId) === -1) {
        warnings.push(`new_nodes 的 ${nodeId} 未与当前房间 ${currentId} 相连，已丢弃`);
        return null;
    }
    conn = conn.filter(x => x !== nodeId).filter((x, i, a) => a.indexOf(x) === i);
    if (conn.indexOf(currentId) !== 0) conn = [currentId].concat(conn.filter(x => x !== currentId));
    return {
        node_id: nodeId,
        name: clamp(raw.name).trim() || ('未命名房间 ' + nodeId),
        depth_tier: enumOr(str(raw.depth_tier), ENUMS.depth_tier, 'middle'),
        grid_pos: null,                     // 由 applyDailyResult 按父节点方位生成
        connected_to: conn,
        hidden_connections: [],
        is_exit_node: false,                // 新房间默认不是出口
        is_hidden: false,
        visited: true,                      // 玩家已进入才会建节点
        cleared: false,
        env_description: clamp(raw.env_description).trim(),
        threshold_hint: clamp(raw.threshold_hint).trim(),
        rpg_elements: normalizeRpgElements(raw.rpg_elements),
    };
}

/**
 * @param {object} opts
 *  opts.locationKey         代码从 MAP_SIGNAL 注释解析出的坐标链（含场所名末段）
 *  opts.parentOpenCoordinate 代码从 locationKey 去掉末段派生
 */
export function validateMapResult(data, opts = {}) {
    const errors = [];
    const warnings = [];
    const locationKey = str(opts.locationKey);
    const parentCoordinate = str(opts.parentOpenCoordinate);

    if (!isObj(data)) return result(null, ['地图任务返回不是 JSON 对象'], warnings);
    let nodes = arr(data.nodes).map((n, i) => normalizeNode(n, warnings, i));
    if (nodes.length === 0) return result(null, ['nodes 为空，无法建图'], warnings);

    // a) node_id 唯一
    const seen = {};
    const dedup = [];
    for (const n of nodes) {
        if (seen[n.node_id]) { warnings.push(`重复 node_id ${n.node_id}，已丢弃`); continue; }
        seen[n.node_id] = true;
        dedup.push(n);
    }
    nodes = dedup;

    // Q3：hidden_connections.target_id 必须指向 nodes 里真实存在的节点，禁止悬空引用。
    // v4.0 明确「严禁引用不存在的节点（如凭空写 node_secret 却不建该节点）」——
    // 因此这里【不再补占位隐藏节点】，悬空引用一律剔除。
    const hiddenIds = {};
    for (const n of nodes) {
        const valid = [];
        for (const hc of n.hidden_connections) {
            if (!seen[hc.target_id]) {
                warnings.push(`隐藏连线 ${n.node_id} -> ${hc.target_id} 指向不存在的节点，已剔除（v4.0 禁止悬空）`);
                continue;
            }
            hiddenIds[hc.target_id] = true;
            valid.push(hc);
        }
        n.hidden_connections = valid;
    }
    // 被 hidden_connections 指向的节点即「隐藏房间」：标记 is_hidden，供玩家视图遮蔽。
    for (const n of nodes) {
        if (hiddenIds[n.node_id]) {
            if (!n.is_hidden) { n.is_hidden = true; warnings.push(`节点 ${n.node_id} 被隐藏连线指向，标记为隐秘房间`); }
            // 隐藏房间不写入任何节点的 connected_to（只经 hidden_connections 可达）。
            n.connected_to = [];
        }
    }

    // c) 双向一致（明面节点自动补齐）；隐藏房间豁免，不参与明面连线。
    for (const n of nodes) {
        if (n.is_hidden) continue;
        n.connected_to = n.connected_to.filter(id => {
            const t = nodes.filter(x => x.node_id === id)[0];
            if (!t) { warnings.push(`${n.node_id} 指向不存在的 ${id}，已移除`); return false; }
            if (t.is_hidden) { warnings.push(`${n.node_id} 的明面连线指向隐秘房间 ${id}，已移除`); return false; }
            return true;
        });
    }
    for (const n of nodes) {
        if (n.is_hidden) continue;
        for (const id of n.connected_to.slice()) {
            const t = nodes.filter(x => x.node_id === id)[0];
            if (t && !t.is_hidden && t.connected_to.indexOf(n.node_id) === -1) {
                t.connected_to.push(n.node_id);
                warnings.push(`补齐双向连通：${id} -> ${n.node_id}`);
            }
        }
    }

    // b) 明面节点从 node_1 可达（BFS）；隐藏房间豁免（v4.0 约束 b 例外）。
    const visible = nodes.filter(n => !n.is_hidden);
    const graph = {};
    for (const n of visible) graph[n.node_id] = n.connected_to;
    const reachable = { node_1: true };
    const queue = ['node_1'];
    while (queue.length) {
        const cur = queue.shift();
        for (const next of (graph[cur] ?? [])) {
            if (!reachable[next]) { reachable[next] = true; queue.push(next); }
        }
    }
    for (const n of visible) {
        if (!reachable[n.node_id]) warnings.push(`明面节点 ${n.node_id} 无法从 node_1 到达（拓扑孤立，前端仍会渲染）`);
    }
    if (visible.length < 3 || visible.length > 9) {
        warnings.push(`明面节点数 ${visible.length} 超出建议范围 3..9，已保留（不伪造房间）`);
    }

    // e) 出口节点
    const entry = nodes.filter(n => n.node_id === 'node_1')[0];
    if (!entry) {
        errors.push('缺少 node_1 入口节点');
    } else {
        if (!entry.is_exit_node) { entry.is_exit_node = true; warnings.push('node_1.is_exit_node 已强制为 true'); }
        entry.visited = true;
        entry.hidden_connections = entry.hidden_connections.map(h => ({ ...h, unlocked: false }));
    }
    if (!nodes.some(n => n.is_exit_node)) errors.push('没有任何 is_exit_node=true 的撤离出口');

    // d) grid_pos 相邻校验（明面连线）；隐藏房间豁免（v4.0 约束 d 例外）。
    for (const n of visible) {
        for (const id of n.connected_to) {
            const t = nodes.filter(x => x.node_id === id)[0];
            if (!t || t.is_hidden) continue;
            const dr = Math.abs(n.grid_pos.row - t.grid_pos.row);
            const dc = Math.abs(n.grid_pos.col - t.grid_pos.col);
            if (dr > 1 || dc > 1) warnings.push(`${n.node_id} 与 ${id} 的 grid_pos 不相邻（差值 ${dr}/${dc}），箭头可能不贴合`);
        }
    }

    // f) core 层首领
    const core = nodes.filter(n => !n.is_hidden && n.depth_tier === 'core');
    const hasBoss = core.some(n => (n.rpg_elements?.hostiles ?? []).length > 0);
    if (core.length && !hasBoss) warnings.push('core 层未部署任何 hostile，与资产生态约束不符（已保留，不伪造内容）');

    // location_key：模型从 ENTRY_CONTEXT 的注释抄出，代码做二次校验 + 本地对齐。
    if (str(data.location_key) && str(data.location_key) !== locationKey) {
        warnings.push('模型抄出的 location_key 与信号坐标不一致，已以插件对齐值为准');
    }

    const map = {
        location_key: locationKey,
        facility_name: clamp(data.facility_name, 60) || locationKey.split('-').pop() || '未命名场所',
        parent_open_coordinate: parentCoordinate,
        last_visited_timestamp: null,           // 代码在离开存档时写入
        danger_rating: clamp(data.danger_rating, 40),
        current_node_id: 'node_1',
        alert_level: '平静',
        // v6.0：九项世界观画像全部保留（插槽做跨节点警报联动时要依据物种习性与势力关系）
        worldbook_constraints: normalizeWorldbookConstraints(data.worldbook_constraints),
        nodes,
        created_at: new Date().toISOString(),
    };
    return result(map, errors, warnings);
}

export function summarizeWarnings(warnings, limit = 6) {
    const a = arr(warnings);
    if (!a.length) return '';
    const shown = a.slice(0, limit).map(w => '· ' + w).join('\n');
    return a.length > limit ? shown + `\n· …另有 ${a.length - limit} 条` : shown;
}

/** v6.0 世界观画像九项：全部保留，数组项去空白去空；模型把数组写成单个字符串时收成一元数组。 */
function strList(v) {
    if (typeof v === 'string') return v.trim() ? [v.trim()] : [];
    return arr(v).map(x => str(x).trim()).filter(Boolean);
}
export function normalizeWorldbookConstraints(w) {
    const o = isObj(w) ? w : {};
    return {
        worldview_type: str(o.worldview_type).trim(),
        power_system: str(o.power_system).trim(),
        setting_anchors: strList(o.setting_anchors),
        naming_style: str(o.naming_style).trim(),
        forbidden_elements: strList(o.forbidden_elements),
        level_cap: str(o.level_cap).trim(),
        economy_cap: str(o.economy_cap).trim(),
        faction: str(o.faction).trim(),
        creature_types: strList(o.creature_types),
    };
}

export const WORLDVIEW_FIELDS = Object.freeze([
    'worldview_type', 'power_system', 'setting_anchors', 'naming_style', 'forbidden_elements',
    'level_cap', 'economy_cap', 'faction', 'creature_types',
]);

export default {
    ENABLED_MODULES,
    MODULE_KEYS,
    ENUMS,
    MUTABLE_PATCH_FIELDS,
    IMMUTABLE_PATCH_FIELDS,
    BOOTSTRAP_NOTICE,
    validateFilterResult,
    validateDailyResult,
    validateMapResult,
    normalizeNearby,
    nearbyList,
    normDirection,
    renderGuide,
    resolveContentMarks,
    normalizeWorldbookConstraints,
    WORLDVIEW_FIELDS,
    summarizeWarnings,
};
