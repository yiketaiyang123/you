/**
 * core/state_machine.js — 场景状态机、增量合并、地点档案、双视图（v6.0）
 * ============================================================================
 * 状态按聊天隔离（storage_manager.chatScope），地图单独存（maps 表）。
 *
 * v6.0 关键语义：
 *  - 【工作台 = 地图页】有小地图 ⟺ scene_mode=CLOSED ⟺ 工作台挂载了当前封闭地图。
 *  - 【插件 AI 是桥梁，看得到完整地图】buildMapState() 输出给插件 AI 的
 *    {{INPUT_MAP_STATE}}：工作台挂载时 full_map_structure 是完整原始地图（含未探索
 *    房间、未开启容器 contents），由插件 AI 推演其他房间的动向；正文 AI 只通过
 *    director_guide 简报了解当前房间；玩家看 getViewModel() 的打码视图。
 *  - 【地点档案】开放场景每轮上报「当前位置 + 附近地点」，并入 place_archive：
 *    按坐标链存附近地点（名称 / 方向 / 简介）。路牌与 <场景信息> 的 {方向} 都由
 *    档案生成，不由模型直接决定。
 *  - 【方向由代码生成】封闭场景的 {方向} 按真实地图生成（listDirections），
 *    previous_node_id 只在真正移动时更新，用来标注「（来的方向）」。
 *  - 【离开存档】先落盘当前地图进度（写真实到访时间），再转 OPEN。
 *    进入封闭场所期间区域地图保持进入前的样子，不更新。
 *  - 【visited / cleared 以代码判定为准】进入房间即 visited=true；hostiles 全失效
 *    才 cleared=true，之后房间里又有了活着的敌人就退回 false。模型的 visited=true
 *    只作参考（正文描写过某房间时接受，且只增不减）。
 *  - story_timestamp（永远是「秋日午后」的旧字段）不再发给模型。
 *
 * 不使用 Array.at / Object.hasOwn / toSorted / structuredClone（Android 旧 WebView 缺失）。
 */

import {
    MUTABLE_PATCH_FIELDS, normalizeNearby, nearbyList,
    sanitizeCoordinate, normalizeRegionKind, guessRegionKind, REGION_KINDS, REGION_KIND_LABEL,
} from './schema_validator.js';

const MASKED_CONTENT = '？？？[未搜寻/未开启]';

function deepCopy(v) {
    try { return JSON.parse(JSON.stringify(v)); } catch (_) { return v; }
}
function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
function arr(v) { return Array.isArray(v) ? v : []; }
function bool(v, d = false) { return typeof v === 'boolean' ? v : d; }
function str(v, d = '') { return typeof v === 'string' ? v : (v == null ? d : String(v)); }



export function createInitialState(coordinate = '') {
    return normalizeState({
        schema: 3,
        scene_mode: 'OPEN',
        full_coordinate: sanitizeCoordinate(coordinate),
        open_state: { atmosphere: '', weather_and_temp: '', nearby_places: [], region_name: '', region_kind: '' },
        place_archive: {},
        knownFacilities: {},
        facility_keys: {},
        current_map_key: null,
        current_node_id: null,
        alert_level: '平静',
        parent_open_coordinate: null,
        last_visited_timestamp: null,
        last_generation_key: null,
        last_director_guide: '',
        previous_node_id: null,
        bootstrap_pending: false,
    });
}

/** 补齐缺失字段 / schema 迁移，避免旧存档让 UI 崩。 */
export function normalizeState(raw) {
    const s = (raw && typeof raw === 'object') ? { ...raw } : {};
    const os = (s.open_state && typeof s.open_state === 'object') ? s.open_state : {};
    // v6.0 开放场景 = 氛围 + 天气气温 + 附近地点；旧版的「摘要 / 路牌」自动迁移
    let near;
    if (Array.isArray(os.nearby_places)) near = normalizeNearby(os.nearby_places);
    else near = normalizeNearby(nearbyList({ open_state: os }));
    s.open_state = {
        atmosphere: str(os.atmosphere, str(os.tail_summary)),
        weather_and_temp: str(os.weather_and_temp),
        nearby_places: near,
        region_name: str(os.region_name),
        region_kind: normalizeRegionKind(os.region_kind) === '其他' ? '' : normalizeRegionKind(os.region_kind),
    };
    if (!isObj(s.place_archive) || Array.isArray(s.place_archive)) s.place_archive = {};
    if (!isObj(s.knownFacilities)) s.knownFacilities = {};
    // 坐标链清洗：占位段（未知区域 / 未命名）不参与任何层级与匹配
    s.full_coordinate = sanitizeCoordinate(s.full_coordinate);
    if (s.parent_open_coordinate) {
        s.parent_open_coordinate = sanitizeCoordinate(s.parent_open_coordinate) || null;
    }
    if (s.full_coordinate && !Array.isArray(s.knownFacilities[s.full_coordinate])) s.knownFacilities[s.full_coordinate] = [];
    if (!isObj(s.facility_keys)) s.facility_keys = {};
    if (!s.scene_mode) s.scene_mode = 'OPEN';
    if (!s.alert_level) s.alert_level = '平静';
    if (s.previous_node_id === undefined) s.previous_node_id = null;
    if (s.bootstrap_pending === undefined) s.bootstrap_pending = false;
    s.schema = 3;
    return s;
}

// ---------------------------------------------------------------------------
// 工作台 / 插件 AI 数据
// ---------------------------------------------------------------------------

/** 工作台是否挂载了当前封闭地图（未来物品/战斗/制造模块的通用激活判据）。 */
export function isWorkbenchMounted(state, map) {
    const s = normalizeState(state);
    return s.scene_mode === 'CLOSED' && !!s.current_map_key && isObj(map);
}

/** 已建档封闭场所：[{name, location_key}]（坐标以登记时记下的为准，缺省按「父坐标-场所名」推出）。 */
export function facilityEntries(state) {
    const s = normalizeState(state);
    const out = [];
    const seen = {};
    for (const k of Object.keys(s.knownFacilities || {})) {
        for (const name of arr(s.knownFacilities[k])) {
            if (seen[name]) continue;
            seen[name] = true;
            out.push({ name: str(name), location_key: str(s.facility_keys?.[name], (k ? k + '-' : '') + name) });
        }
    }
    return out;
}

/** 坐标链末段 = 地点名 */
export function placeNameOf(coord) {
    const seg = str(coord).split('-').filter(Boolean);
    return seg.length ? seg[seg.length - 1] : '';
}

/** 某个坐标在地点档案里的附近地点，按八向顺序排好。已建档的封闭场所每次读取时重新标记。 */
const DIR_ORDER = ['北', '东北', '东', '东南', '南', '西南', '西', '西北', '附近'];
export function nearbyOf(state, coordinate) {
    const s = normalizeState(state);
    const key = str(coordinate);
    const entry = s.place_archive?.[key];
    if (!isObj(entry) || !arr(entry.nearby).length) {
        // 兼容：AI 已回报附近地点，但本轮档案还没来得及落盘 / 存档是旧结构。
        // 只在当前坐标上使用这份「本轮视图」，查上级区域时仍只认档案。
        if (key && key === s.full_coordinate) {
            const live = normalizeNearby(nearbyList(s.open_state));
            if (live.length) return live;
        }
        return [];
    }
    const fac = {};
    for (const f of facilityEntries(s)) fac[f.name] = f;
    return arr(entry.nearby).map(n => {
        const f = fac[n?.name];
        // 建档时还不是封闭场所、之后才建图的地点：读的时候补上标记与坐标
        if (f && (!n.facility || !n.full_coordinate)) return { ...n, facility: true, full_coordinate: n.full_coordinate || f.location_key };
        return n;
    }).sort((a, b) => {
        const ia = DIR_ORDER.indexOf(a?.direction ?? '附近');
        const ib = DIR_ORDER.indexOf(b?.direction ?? '附近');
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
}

/**
 * 把这一轮上报的附近地点并入地点档案（不改动入参，返回新的 place_archive）。
 *  - 报过的地点保留坐标：同一个名称在别处已有坐标（或它是已建档封闭场所）时沿用；
 *  - 之前报过、这一轮没再报的地点不丢（同一地点的相邻关系是稳定的）。
 */
export function mergePlaceArchive(state, fullCoordinate, nearbyPlaces) {
    const s = normalizeState(state);
    const coord = str(fullCoordinate).trim();
    const archive = deepCopy(s.place_archive || {});
    if (!coord) return archive;

    const byName = {};
    const remember = (name, c, summary) => {
        if (!name) return;
        const prev = byName[name];
        if (!prev) byName[name] = { full_coordinate: c || null, summary: summary || '' };
        else {
            if (!prev.full_coordinate && c) prev.full_coordinate = c;
            if (!prev.summary && summary) prev.summary = summary;
        }
    };
    for (const k of Object.keys(archive)) {
        const e = archive[k];
        remember(e.name, e.full_coordinate, '');
        for (const n of arr(e.nearby)) remember(n.name, n.full_coordinate, n.summary);
    }
    const facilities = facilityEntries(s);
    const facilityNames = facilities.map(f => f.name);
    for (const f of facilities) remember(f.name, f.location_key, '已建档的封闭场所');

    const old = archive[coord];
    const merged = [];
    const seen = {};
    for (const p of normalizeNearby(nearbyPlaces, facilityNames)) {
        if (seen[p.name]) continue;
        seen[p.name] = true;
        const known = byName[p.name] || {};
        const fac = facilities.filter(f => f.name === p.name)[0];
        merged.push({
            name: p.name,
            direction: p.direction,
            summary: p.summary || known.summary || '',
            full_coordinate: known.full_coordinate || null,
            facility: !!fac,
        });
    }
    for (const n of arr(old?.nearby)) {
        if (seen[n.name]) continue;
        seen[n.name] = true;
        merged.push(n);
    }
    archive[coord] = {
        name: old?.name || placeNameOf(coord),
        full_coordinate: coord,
        summary: old?.summary || byName[placeNameOf(coord)]?.summary || '',
        nearby: merged,
        updated_at: new Date().toISOString(),
    };
    return archive;
}

/** 给插件 AI 的 known_places：[{name, full_coordinate, summary}]，按名称去重。 */
export function getKnownPlaces(state) {
    const s = normalizeState(state);
    const out = [];
    const seen = {};
    const push = (name, coord, summary) => {
        if (!name || seen[name]) return;
        seen[name] = true;
        out.push({ name, full_coordinate: coord || null, summary: summary || '' });
    };
    for (const k of Object.keys(s.place_archive || {})) {
        const e = s.place_archive[k];
        push(e.name, e.full_coordinate, e.summary);
    }
    for (const k of Object.keys(s.place_archive || {})) {
        for (const n of arr(s.place_archive[k]?.nearby)) push(n.name, n.full_coordinate, n.summary);
    }
    for (const f of facilityEntries(s)) push(f.name, f.location_key, '已建档的封闭场所');
    return out;
}

/**
 * {{INPUT_MAP_STATE}}（插槽的 <地图与地点数据>）——给插件 AI 的完整上下文。
 *  - full_map_structure：工作台已挂载时为【完整原始地图】（不脱敏、不删 contents）；
 *    未挂载时为 null。
 *  - 其余键恒在；封闭场景的 location_key / facility_name / parent_open_coordinate /
 *    current_node_id / alert_level 另在顶层镜像一份，字段说明里不用写它们藏在哪。
 */
export function buildMapState(state, map) {
    const s = normalizeState(state);
    const closed = isWorkbenchMounted(s, map);
    let full = null;
    if (closed) {
        full = deepCopy(map);
        full.current_node_id = s.current_node_id;  // 以代码状态为准
        full.alert_level = s.alert_level;
    }
    return {
        scene_mode: s.scene_mode,
        full_coordinate: s.full_coordinate,
        // 区域层：让插件 AI 知道「现在这一层区域叫什么、是什么类型」，跨区域时才改
        region_name: str(s.open_state?.region_name),
        region_kind: str(s.open_state?.region_kind),
        full_map_structure: full,
        location_key: closed ? str(map.location_key, s.current_map_key) : null,
        facility_name: closed ? str(map.facility_name) : null,
        parent_open_coordinate: closed ? str(map.parent_open_coordinate || s.parent_open_coordinate) : null,
        current_node_id: closed ? s.current_node_id : null,
        alert_level: closed ? s.alert_level : null,
        facility_index: facilityEntries(s),
        known_places: getKnownPlaces(s),
    };
}

// ---------------------------------------------------------------------------
// 增量合并
// ---------------------------------------------------------------------------

/** 按 key 合并数组：patch 项按 identityKey 匹配 base 项，保留 base 中未被覆盖的字段。 */
function mergeByKey(base, patch, key, allowFields = null) {
    const out = arr(base).map(x => ({ ...(isObj(x) ? x : {}) }));
    for (const p of arr(patch)) {
        if (!isObj(p)) continue;
        const k = p[key];
        if (!k) continue;
        const idx = out.findIndex(x => x[key] === k);
        if (idx === -1) {
            out.push({ ...p });
        } else {
            const merged = { ...out[idx] };
            for (const f of Object.keys(p)) {
                if (f === key) continue;
                if (allowFields && allowFields.indexOf(f) === -1) continue;
                merged[f] = p[f];
            }
            out[idx] = merged;
        }
    }
    return out;
}

/** valuables 专用：已存在 carrier 只允许更新 looted；contents / condition 保留（防剧透 + 防丢失）。 */
function mergeValuables(base, patch) {
    const out = arr(base).map(x => ({ ...(isObj(x) ? x : {}) }));
    for (const p of arr(patch)) {
        if (!isObj(p) || !p.carrier) continue;
        const idx = out.findIndex(x => x.carrier === p.carrier);
        if (idx === -1) {
            out.push({
                carrier: String(p.carrier), condition: String(p.condition ?? ''),
                contents: String(p.contents ?? ''), looted: bool(p.looted, false),
            });
        } else if (typeof p.looted === 'boolean') {
            out[idx].looted = p.looted;
        }
    }
    return out;
}

/** 把一个 delta.patch 合并进节点（先应用模型 patch，再由代码判定覆盖）。 */
export function mergePatchIntoNode(node, patch) {
    if (!isObj(node) || !isObj(patch)) return node;
    const n = { ...node };
    n.rpg_elements = { ...(isObj(node.rpg_elements) ? node.rpg_elements : {}) };
    for (const f of MUTABLE_PATCH_FIELDS) {
        if (!Object.prototype.hasOwnProperty.call(patch, f)) continue;
        if (f === 'hostiles') n.rpg_elements.hostiles = mergeByKey(n.rpg_elements.hostiles, patch.hostiles, 'name');
        else if (f === 'neutrals') n.rpg_elements.neutrals = mergeByKey(n.rpg_elements.neutrals, patch.neutrals, 'name');
        else if (f === 'events') n.rpg_elements.events = mergeByKey(n.rpg_elements.events, patch.events, 'title');
        else if (f === 'valuables') n.rpg_elements.valuables = mergeValuables(n.rpg_elements.valuables, patch.valuables);
        else if (f === 'hidden_connections') n.hidden_connections = mergeByKey(
            arr(n.hidden_connections), patch.hidden_connections, 'target_id', ['unlocked', 'unlock_hint'],
        );
        else if (f === 'threshold_hint') {
            // 未进入房间的门外线索：只由模型写入，代码不做推断
            if (typeof patch.threshold_hint === 'string') n.threshold_hint = patch.threshold_hint.trim();
        }
        else if (f === 'visited') {
            // 模型说「正文描写过某房间」时接受，且只增不减（禁止批量置位由模型自己约束）
            if (patch.visited === true) n.visited = true;
        }
        // cleared 不直接采用模型值：由 enforceRoomFlags 按合并后的真实敌对判定。
    }
    return n;
}

/**
 * 给新增节点挑一个空着的网格位置（v1.5.0）：优先父节点四邻，再按螺旋外扩。
 * 保持建图时的约束「相连房间行差或列差不超过 1」。
 */
function allocateGridPos(nodes, parentId) {
    const byId = {};
    const used = {};
    for (const n of arr(nodes)) {
        if (n?.node_id) byId[n.node_id] = n;
        const gp = n?.grid_pos;
        if (gp && Number(gp.row) > 0 && Number(gp.col) > 0) used[gp.row + ',' + gp.col] = true;
    }
    const gp = byId[parentId]?.grid_pos;
    const baseRow = Number(gp?.row) > 0 ? Number(gp.row) : 1;
    const baseCol = Number(gp?.col) > 0 ? Number(gp.col) : 1;
    const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
    for (let r = 1; r <= 8; r++) {
        for (const d of dirs) {
            const row = Math.max(1, baseRow + d[0] * r);
            const col = Math.max(1, baseCol + d[1] * r);
            if (!used[row + ',' + col]) return { row, col };
        }
    }
    return { row: baseRow, col: baseCol + 9 };   // 极端兜底：同一行右侧
}

/** 代码判定 visited / cleared（以合并后的节点真实数据为准）。 */
function enforceRoomFlags(node, isCurrent) {    if (!isObj(node)) return node;
    const n = { ...node };
    if (isCurrent) n.visited = true;                 // 进入/停留在某房间即已探索
    const hostiles = arr(n.rpg_elements?.hostiles);
    const alive = hostiles.filter(h => Number(h.count) > 0 && !/击退|歼灭|击溃|撤退|已亡|失效|已不在/.test(str(h.state)));
    if (alive.length) n.cleared = false;            // 房间里又有活着的敌人：已清理标记退回
    else if (hostiles.length && n.visited) n.cleared = true;
    if (typeof n.visited !== 'boolean') n.visited = false;
    if (typeof n.cleared !== 'boolean') n.cleared = false;
    return n;
}

/**
 * 把校验过的基础任务结果应用到状态。
 * @returns {{state:object, map:object|null, changed:boolean, lifecycle:object}}
 *   lifecycle = { leaving: boolean, persist: boolean, reason: string }
 *   —— leaving=true 时，管线须【先落盘当前地图进度】，再保存返回的 state（转 OPEN）。
 */
// 本地旅行记录随聊天状态存档，不写入模型输入。
function recordVisit(s,coord) {
    if(!coord) return s.travel_log || {};
    const old=s.travel_log?.[coord];
    return {...s.travel_log,[coord]:{at:new Date().toISOString(),count:(old?.count||0)+1}};
}

export function applyDailyResult(state, validated, currentMap) {
    const s = normalizeState(state);
    const lifecycle = { leaving: false, persist: false, reason: '' };
    if (!isObj(validated)) return { state: s, map: currentMap, changed: false, lifecycle };
    const me = validated.modules_output?.map_explore;
    const sl = validated.scene_lifecycle ?? (isObj(me?.scene_lifecycle) ? me.scene_lifecycle : {});
    const next = { ...s };
    // 没有可结算的 map_explore（如断链修复轮）：原样返回，一个字段都不动。
    if (!isObj(me)) return { state: s, map: currentMap, changed: false, lifecycle };
    next.last_director_guide = str(validated.director_guide);

    const leaving = sl.transition === 'LEAVE_CLOSED' && !!sl.persist_closed_map;
    if (leaving) {
        lifecycle.leaving = true;
        lifecycle.persist = true;
        lifecycle.reason = str(sl.reason);
    }

    if (me.scene_mode === 'OPEN') {
        next.full_coordinate = sanitizeCoordinate(str(me.full_coordinate, s.full_coordinate)) || sanitizeCoordinate(s.full_coordinate);
        if (next.full_coordinate !== s.full_coordinate || !s.travel_log?.[next.full_coordinate])
            next.travel_log=recordVisit(s,next.full_coordinate);
        next.open_state = { ...s.open_state };
        if (isObj(me.open_state)) {
            const os = me.open_state;
            const moved = next.full_coordinate !== s.full_coordinate;
            const reported = normalizeNearby(nearbyList({ open_state: os }));
            // 这轮没报附近地点：原地不动就沿用上一轮；到了新地点则调出那里的档案
            const near = reported.length ? reported : (moved ? nearbyOf(s, next.full_coordinate) : arr(s.open_state.nearby_places));
            next.open_state = {
                atmosphere: str(os.atmosphere) || (moved ? '' : str(s.open_state.atmosphere)),
                weather_and_temp: str(os.weather_and_temp) || (moved ? '' : str(s.open_state.weather_and_temp)),
                nearby_places: near,
                // 区域层：随位置一起更新；模型没报就沿用上一轮（跨区域时模型必须报）
                region_name: str(os.region_name) || (moved ? '' : str(s.open_state.region_name)),
                region_kind: str(os.region_kind) ? normalizeRegionKind(os.region_kind) : (moved ? '' : str(s.open_state.region_kind)),
            };
            if (reported.length) next.place_archive = mergePlaceArchive(s, next.full_coordinate, reported);
        }
        if (leaving) {
            // 接回外部开放坐标，收起小地图；到访时间写真实时间。
            next.scene_mode = 'OPEN';
            next.current_map_key = null;
            next.current_node_id = null;
            next.alert_level = '平静';
            next.last_visited_timestamp = new Date().toISOString();
            next.previous_node_id = null;
        }
        return { state: next, map: currentMap, changed: true, lifecycle };
    }

    // CLOSED：增量维护工作台当前封闭地图。
    let map = currentMap;
    if (isObj(currentMap)) {
        const cp = isObj(me.closed_state_patch) ? me.closed_state_patch : {};
        const nodes = arr(currentMap.nodes).map(n => ({ ...n }));

        // v1.5.0：先并入新增节点（grid_pos 由代码按父节点方位分配，模型不给）
        for (const nn of arr(me.new_nodes)) {
            if (!isObj(nn) || !nn.node_id) continue;
            if (nodes.some(n => n.node_id === nn.node_id)) continue;
            const parentId = arr(nn.connected_to)[0] || s.current_node_id;
            nodes.push({ ...nn, grid_pos: allocateGridPos(nodes, parentId) });
        }

        for (const d of arr(cp.updated_nodes_delta)) {
            const idx = nodes.findIndex(n => n.node_id === d.node_id);
            if (idx === -1) continue;
            nodes[idx] = mergePatchIntoNode(nodes[idx], d.patch);
        }
        const curId = str(cp.current_node_id || s.current_node_id);
        const exists = nodes.some(n => n.node_id === curId);
        // 位置真的变了才更新 previous_node_id，供下一轮标「来的方向」。
        if (exists && curId !== s.current_node_id) next.previous_node_id = s.current_node_id || null;
        // 逐节点代码判定 visited / cleared。
        for (let i = 0; i < nodes.length; i++) {
            nodes[i] = enforceRoomFlags(nodes[i], exists && nodes[i].node_id === curId);
        }
        map = { ...currentMap, nodes };
        if (exists) next.current_node_id = curId;
        next.alert_level = str(cp.alert_level, s.alert_level) || s.alert_level;
        map.alert_level = next.alert_level;
        map.current_node_id = next.current_node_id;
    }
    return { state: next, map, changed: true, lifecycle };
}

// ---------------------------------------------------------------------------
// 场所登记 / 进出
// ---------------------------------------------------------------------------

/** 登记已建档封闭场所标准名（按外部开放坐标分桶，防同地异名重复建图），并记下它的坐标链。 */
export function registerFacility(state, map) {
    const s = normalizeState(state);
    const key = str(map?.parent_open_coordinate, s.full_coordinate);
    const name = str(map?.facility_name).trim();
    if (!name) return s;
    const list = arr(s.knownFacilities[key]).slice();
    if (list.indexOf(name) === -1) list.push(name);
    return {
        ...s,
        knownFacilities: { ...s.knownFacilities, [key]: list },
        facility_keys: { ...s.facility_keys, [name]: str(map?.location_key, key + '-' + name) },
    };
}

/** 当前开放坐标下已建档的封闭场所名（给地图页 / 建图防重复）。 */
export function getKnownFacilities(state) {
    const s = normalizeState(state);
    return arr(s.knownFacilities[s.full_coordinate]).slice();
}

/** 全部已建档封闭场所名（旧接口，界面仍在用）。 */
export function getFacilityIndex(state) {
    return facilityEntries(state).map(f => f.name);
}

export function enterFacility(state, map) {
    const s = normalizeState(state);
    return {
        ...s,
        scene_mode: 'CLOSED',
        travel_log:recordVisit(s,map?.location_key),
        current_map_key: str(map?.location_key),
        current_node_id: str(map?.current_node_id, 'node_1'),
        alert_level: str(map?.alert_level, '平静'),
        // 进入前记住当前开放坐标，离开时原样接回。
        parent_open_coordinate: str(map?.parent_open_coordinate, s.full_coordinate),
        full_coordinate: str(map?.location_key, s.full_coordinate),
        previous_node_id: null,
        bootstrap_pending: false,
    };
}

/** 离开场所：转 OPEN、保留已收录地图、接回父坐标（不清空）。 */
export function leaveFacility(state) {
    const s = normalizeState(state);
    return {
        ...s,
        scene_mode: 'OPEN',
        current_map_key: null,
        current_node_id: null,
        alert_level: '平静',
        travel_log:recordVisit(s,s.parent_open_coordinate || s.full_coordinate),
        full_coordinate: s.parent_open_coordinate || s.full_coordinate,
        last_visited_timestamp: new Date().toISOString(),
        previous_node_id: null,
    };
}

// 撤回 B13：保留两个空实现，仅为兼容旧存档字段读取，不参与任何链路。
export function buildEntrySignalCoordinate() { return null; }
export function clearPendingEntrySignal(state) {
    const s = normalizeState(state);
    if (s.pending_entry_signal === undefined) return s;
    const n = { ...s };
    delete n.pending_entry_signal;
    return n;
}

// ---------------------------------------------------------------------------
// 路牌 / {方向} / 玩家防剧透视图
// ---------------------------------------------------------------------------

/**
 * 尾框路牌（玩家可点击的快捷行动）。
 *  OPEN   ：按地点档案出——附近地点，带方向；已建档的封闭场所用「进入」。
 *  CLOSED ：按真实地图出——当前房间的可去方向，发出的句子与 {方向} 小节对得上。
 */
export function buildRoadSigns(state, map) {
    const s = normalizeState(state);
    const signs = [];
    if (s.scene_mode === 'OPEN') {
        const facNames = {};
        for (const f of facilityEntries(s)) facNames[f.name] = true;
        for (const p of nearbyOf(s, s.full_coordinate)) {
            const isFacility = !!p.facility || !!facNames[p.name];
            const far = p.direction !== '附近';
            signs.push({
                label: `${p.direction} · ${isFacility ? '进入' : '前往'}：${p.name}`,
                text: isFacility
                    ? `决定进入${p.name}，走到入口处停下，准备探索内部。`
                    : (far ? `我往${p.direction}走，前往${p.name}，观察四周并继续探索。` : `前往${p.name}，观察四周并继续探索。`),
                kind: isFacility ? 'facility' : 'open', target: p.name, direction: p.direction,
            });
        }
        return signs;
    }

    // 点击后发出的句子带方位，与 {方向} 小节对得上，插件 AI 据此判定位置。
    for (const x of listDirections(s, map)) {
        if (x.kind === 'exit') {
            signs.push({
                label: '离开场所（返回外部）',
                text: `离开${map.facility_name || '此处'}，返回外部开放区域。`,
                kind: 'exit', target: null, direction: x.dir,
            });
        } else if (x.kind === 'hidden') {
            signs.push({
                label: `${x.dir} · 密道：${x.name}`,
                text: `沿${x.dir}刚发现的隐秘通路前往${x.name}，观察四周并继续探索。`,
                kind: 'hidden', target: x.node_id, direction: x.dir,
            });
        } else {
            signs.push({
                label: `${x.dir} · 前往：${x.name}`,
                text: `我往${x.dir}走，前往${x.name}，观察四周并继续探索。`,
                kind: 'node', target: x.node_id, direction: x.dir,
            });
        }
    }
    return signs;
}


/** 两个房间在网格上的相对方位（row 向下增大为南）。同格或取不到网格时返回空串。 */
export function directionBetween(fromNode, toNode) {
    const a = isObj(fromNode?.grid_pos) ? fromNode.grid_pos : null;
    const b = isObj(toNode?.grid_pos) ? toNode.grid_pos : null;
    if (!a || !b) return '';
    const dr = Number(b.row) - Number(a.row);
    const dc = Number(b.col) - Number(a.col);
    const ns = dr > 0 ? '南' : (dr < 0 ? '北' : '');
    const ew = dc > 0 ? '东' : (dc < 0 ? '西' : '');
    if (!ns && !ew) return '';
    return ew + ns + '侧';                       // 汉语习惯是「西北」「东南」：东西在前
}

/**
 * v5.0 当前房间的「全部可去方向」（代码依据真实地图生成，模型不书写节点名）。
 * 每项：{ node_id, name, dir, tag, kind }。kind = node | hidden | exit。
 *  - 未解锁的暗道不列；
 *  - 上一轮所在的房间标「来的方向」；否则按 visited 标「未探索 / 已探索」；
 *  - 出口节点加「出口」，当前房间本身是出口时另给一条离开此处的方向。
 * @param {string|null} prevNodeId 进入本轮前所在的房间（state.previous_node_id）
 */
export function listDirections(state, map, prevNodeId = undefined) {
    const s = normalizeState(state);
    if (s.scene_mode !== 'CLOSED' || !isObj(map)) return [];
    const byId = {};
    for (const n of arr(map.nodes)) if (isObj(n)) byId[n.node_id] = n;
    const cur = byId[s.current_node_id];
    if (!cur) return [];
    const prev = prevNodeId === undefined ? s.previous_node_id : prevNodeId;
    const out = [];
    const tagOf = (t, id) => {
        const marks = [];
        if (prev && prev !== s.current_node_id && id === prev) marks.push('来的方向');
        else marks.push(t.visited ? '已探索' : '未探索');
        if (t.is_exit_node) marks.push('出口');
        return '（' + marks.join(' · ') + '）';
    };
    for (const id of arr(cur.connected_to)) {
        const t = byId[id];
        if (!t || t.is_hidden) continue;                 // 隐藏房间只走已解锁的密道
        out.push({ node_id: id, name: String(t.name ?? id), dir: directionBetween(cur, t) || '前方', tag: tagOf(t, id), kind: 'node' });
    }
    for (const hc of arr(cur.hidden_connections)) {
        if (!hc.unlocked || !byId[hc.target_id]) continue;
        if (out.some(x => x.node_id === hc.target_id)) continue;
        const t = byId[hc.target_id];
        out.push({
            node_id: hc.target_id, name: String(t.name ?? hc.target_id),
            dir: directionBetween(cur, t) || '前方',
            tag: '（密道，' + (t.visited ? '已探索' : '未探索') + '）', kind: 'hidden',
        });
    }
    if (cur.is_exit_node) {
        const parent = String(map.parent_open_coordinate || s.parent_open_coordinate || '');
        const name = parent ? parent.split('-').pop() : '外部';
        out.push({ node_id: null, name, dir: '外侧', tag: '（离开此处）', kind: 'exit' });
    }
    return out;
}

/** {方向} 小节的文本行：`北侧:主墓室（未探索）`，给正文 AI 逐条对照，防虚空造房间。 */
export function buildDirectionLines(state, map, prevNodeId) {
    return listDirections(state, map, prevNodeId).map(x => `${x.dir}:${x.name}${x.tag}`);
}

/**
 * 以 fromId 为起点的 BFS（v1.5.0 状态块用）。
 * 只走 connected_to 与已解锁的 hidden_connections；环状地图取最短路。
 * @returns {{[node_id]: {steps:number, dir:string, via:string}}}
 *   steps=0 表示起点本身；dir 是从起点看过去的第一段方位（去掉「侧」字）；
 *   via 是上一跳节点 id（便于调试）。
 */
export function bfsReachable(map, fromId) {
    const nodes = arr(map?.nodes).filter(isObj);
    const byId = {};
    for (const n of nodes) byId[n.node_id] = n;
    const start = byId[fromId];
    if (!start) return {};
    const out = {};
    out[fromId] = { steps: 0, dir: '', via: '' };
    let frontier = [fromId];
    let step = 0;
    while (frontier.length && step < 64) {
        step++;
        const next = [];
        for (const id of frontier) {
            const cur = byId[id];
            if (!cur) continue;
            const links = [];
            for (const t of arr(cur.connected_to)) links.push(String(t));
            for (const hc of arr(cur.hidden_connections)) {
                if (hc && hc.unlocked && hc.target_id) links.push(String(hc.target_id));
            }
            for (const tid of links) {
                const t = byId[tid];
                if (!t || out[tid]) continue;
                const here = out[id];
                const firstDir = here.steps === 0
                    ? String(directionBetween(start, t) || '').replace(/侧$/, '')
                    : here.dir;
                out[tid] = { steps: step, dir: firstDir, via: id };
                next.push(tid);
            }
        }
        frontier = next;
    }
    return out;
}

/** 节点是否还有「值得展开」的剩余内容（活敌 / 未开容器 / 未解决事件）。 */
export function nodeHasRemaining(node) {
    if (!isObj(node)) return false;
    const el = isObj(node.rpg_elements) ? node.rpg_elements : {};
    const alive = arr(el.hostiles).filter(h => Number(h.count) > 0 && !/击退|歼灭|击溃|撤退|已亡|失效|已不在/.test(str(h.state)));
    if (alive.length) return true;
    if (arr(el.valuables).some(v => !v.looted)) return true;
    if (arr(el.events).some(e => !e.resolved)) return true;
    return false;
}

/** 判断某个隐藏节点是否已被任一明面节点解锁。 */
function collectUnlockedHidden(map) {
    const ids = {};
    for (const n of arr(map?.nodes)) {
        for (const hc of arr(n.hidden_connections)) {
            if (hc.unlocked && hc.target_id) ids[hc.target_id] = true;
        }
    }
    return ids;
}

/**
 * 区域地图（地图页「区域地图」页签，界面参考千千结）的数据：
 *  - chain   坐标链逐级：[{name, full_coordinate}]，由大到小；
 *  - coordinate / here  当前这一级的坐标与地名；
 *  - nearby  这一级的附近地点（来自地点档案）；
 *  - focus   「你在这里」高亮的那一个：开放场景 = 当前地名；在封闭场所内 = 进入的场所。
 * 在封闭场所内时取「进入前的开放坐标」，区域地图保持进入前的样子、不更新。
 */
export function buildRegion(state, map) {
    const s = normalizeState(state);
    const closed = s.scene_mode === 'CLOSED';
    let coord = closed
        ? sanitizeCoordinate(str(s.parent_open_coordinate || map?.parent_open_coordinate))
        : sanitizeCoordinate(s.full_coordinate);
    // 父坐标本身若是另一个已建档封闭场所（场所套场所），逐级去掉，直到落在开放地点上
    const facKeys = {};
    for (const f of facilityEntries(s)) facKeys[f.location_key] = true;
    for (let guard = 0; coord && facKeys[coord] && guard < 6; guard++) {
        coord = coord.split('-').slice(0, -1).join('-');
    }
    if (!coord) coord = sanitizeCoordinate(s.full_coordinate);
    const segs = coord.split('-').filter(Boolean);
    const chain = segs.map((name, i) => ({ name, full_coordinate: segs.slice(0, i + 1).join('-') }));
    const here = segs.length ? segs[segs.length - 1] : '';
    const focus = closed ? str(map?.facility_name || placeNameOf(s.full_coordinate), here) : here;

    // ---- 区域层（v1.5.2）----
    // 区域 = 一个城 / 镇 / 村 / 山 / 一片野外；它下面是具体地点（可再往下才是房间）。
    // 优先用插件 AI 上报的 region_name（它知道这一层叫什么）；没上报就按名字形态判断：
    //   末段像区域（灰岩镇 / 灰桦岭）→ 就是末段；不像（灰岩镇西北 / 古石冢）→ 退一级。
    const declaredName = String(s.open_state?.region_name ?? '').trim();
    let regionIndex = declaredName ? chain.map(c => c.name).lastIndexOf(declaredName) : -1;
    // 「灰岩镇西北」「矿洞外围」这类带方位 / 范围的写法是具体地点，不是区域本身
    const DIR_SUFFIX_RE = /(东南|东北|西南|西北|以东|以西|以南|以北|东|南|西|北|郊外|郊|附近|外围|深处|一带|周边)$/;
    const directional = DIR_SUFFIX_RE.test(here);
    if (regionIndex < 0) {
        const lastKind = guessRegionKind(here);
        // 末段是「城 / 镇 / 村 / 山 / 野 / 水」这类区域名 → 就是它；
        // 末段是遗迹 / 据点 / 说不清的具体地点（古石冢、矿洞口）→ 退一级找区域。
        const regional = lastKind === '城镇' || lastKind === '村落'
            || lastKind === '山地' || lastKind === '野外' || lastKind === '水域';
        regionIndex = (regional || segs.length < 2) ? segs.length - 1 : segs.length - 2;
    }
    if (regionIndex < 0) regionIndex = 0;
    // 带方位的末段：显示去掉方位词的基名（灰岩镇西北 → 灰岩镇），但仍指向这一段坐标
    let regionName = segs[regionIndex] || here;
    if (directional && regionIndex === segs.length - 1) regionName = here.replace(DIR_SUFFIX_RE, '') || here;
    const declaredKind = normalizeRegionKind(s.open_state?.region_kind);
    const regionKind = (declaredName && declaredName === regionName && declaredKind !== '其他')
        ? declaredKind
        : (guessRegionKind(regionName) !== '其他' ? guessRegionKind(regionName) : (declaredKind || '其他'));

    const nearby = nearbyOf(s, coord);
    // 人在这处封闭场所里：把它自己也作为一个点位放回区域地图上
    if (closed && focus && !nearby.some(n => n.name === focus)) {
        nearby.push({ name: focus, direction: '附近', summary: '已建档的封闭场所', full_coordinate: s.full_coordinate, facility: true });
    }
    // 每个地点补一个类型标签（仅供 UI 图标 / 标签，不落盘）
    const places = Object.keys(s.place_archive || {}).map(k => s.place_archive[k]).filter(isObj);
    return {
        chain, coordinate: coord, here, focus, in_facility: closed,
        summary: str(s.place_archive?.[coord]?.summary),
        region: {
            name: regionName,
            kind: regionKind,
            label: REGION_KIND_LABEL[regionKind] || '区域',
            index: regionIndex,
            full_coordinate: chain[regionIndex]?.full_coordinate ?? '',
        },
        nearby, places,
    };
}

/**
 * 玩家视图（防剧透）：只服务工作台 UI 与尾框。插件 AI 的输入另走 buildMapState()。
 *  - 未解锁隐藏节点不出现；未 visited 节点不给详情；looted=false 的 contents 打码。
 */
export function getViewModel(state, map) {
    const s = normalizeState(state);
    const base = {
        scene_mode: s.scene_mode,
        full_coordinate: s.full_coordinate,
        open_state: s.open_state,
        alert_level: s.alert_level,
        current_node_id: s.current_node_id,
        facility_name: map?.facility_name ?? '',
        nodes: [], edges: [], signs: buildRoadSigns(s, map),
        region: buildRegion(s, map),
    };
    if (s.scene_mode !== 'CLOSED' || !isObj(map)) return base;

    const unlocked = collectUnlockedHidden(map);
    const visibleNodes = arr(map.nodes).filter(n => !(n.is_hidden && !unlocked[n.node_id]));
    const nodes = visibleNodes.map(n => {
        const detailAllowed = !!n.visited;
        const re = isObj(n.rpg_elements) ? n.rpg_elements : {};
        return {
            node_id: n.node_id, name: n.name, depth_tier: n.depth_tier,
            grid_pos: n.grid_pos, is_exit_node: !!n.is_exit_node,
            is_hidden: !!n.is_hidden, visited: detailAllowed, cleared: !!n.cleared, detailAllowed,
            env_description: detailAllowed ? String(n.env_description ?? '') : '尚未探索，暂无详情。',
            rpg_elements: {
                hostiles: detailAllowed ? arr(re.hostiles) : [],
                neutrals: detailAllowed ? arr(re.neutrals) : [],
                events: detailAllowed ? arr(re.events) : [],
                valuables: detailAllowed
                    ? arr(re.valuables).map(v => ({ ...v, contents: v.looted ? String(v.contents ?? '') : MASKED_CONTENT }))
                    : [],
            },
        };
    });
    const visibleIds = {};
    for (const n of nodes) visibleIds[n.node_id] = true;
    const edges = [];
    for (const n of visibleNodes) {
        for (const id of arr(n.connected_to)) {
            if (visibleIds[id]) edges.push({ from: n.node_id, to: id, hidden: false });
        }
        for (const hc of arr(n.hidden_connections)) {
            if (hc.unlocked && visibleIds[hc.target_id]) edges.push({ from: n.node_id, to: hc.target_id, hidden: true });
        }
    }
    return { ...base, nodes, edges };
}

export {
    MASKED_CONTENT, sanitizeCoordinate, normalizeRegionKind, guessRegionKind,
    REGION_KINDS, REGION_KIND_LABEL,
};

export default {
    createInitialState,
    normalizeState,
    isWorkbenchMounted,
    buildMapState,
    facilityEntries,
    placeNameOf,
    nearbyOf,
    mergePlaceArchive,
    getKnownPlaces,
    mergePatchIntoNode,
    applyDailyResult,
    registerFacility,
    getKnownFacilities,
    getFacilityIndex,
    enterFacility,
    leaveFacility,
    directionBetween,
    listDirections,
    buildDirectionLines,
    buildEntrySignalCoordinate,
    clearPendingEntrySignal,
    buildRoadSigns,
    buildRegion,
    getViewModel,
    MASKED_CONTENT,
    MUTABLE_PATCH_FIELDS,
    sanitizeCoordinate,
    normalizeRegionKind,
    guessRegionKind,
    REGION_KINDS,
    REGION_KIND_LABEL,
};
