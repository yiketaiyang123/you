/**
 * ui/cast_fx.js — 技能释放特效（出手 → 飞行 → 命中 → 余韵）
 * ============================================================================
 * 设计依据：docs/技能释放特效方案_v1.md
 *
 * 四层正交合成，全部由 ResolvedEffect 推导，**没有任何按卡牌下标的分支**：
 *   元素层   elements[]          → 材质 / 运动学 / 落点质感        （5 种）
 *   大类层   effectChain 末段 ops → 飞行体形态 / 落点形态           （9 类 + 最多 2 辅）
 *   位格层   rank                → 外环 / 舞台调度                 （无 / 领域 / 法则 / 权柄）
 *   量级层   levelSum, slotCount → 粒子数 / 尺寸 / 元素卫星数
 *   拓扑层   targetCount + ops   → 弹道条数 / 分裂 / 穹顶 / 弹射
 *
 * 三个导出全部是纯函数：
 *   buildCastPlan(resolved, ctx)  不读 DOM，同输入同输出
 *   drawCast(g, plan, t, opt)     同 plan + t 同画面
 *   castDuration(plan)
 *
 * 渲染约定：特效画在**低分辨率离屏 canvas**（px = 像素格，默认 3）上，
 * 由调用方 imageSmoothingEnabled=false 放大到主层，与 32px 像素角色同密度。
 * 本模块不使用 shadowBlur，辉光一律用两级色阶。
 */

/* ───────────────────────── 基础工具 ───────────────────────── */

const PI = Math.PI;
const TAU = PI * 2;
const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (v) => { v = clamp(v); return v * v * (3 - 2 * v); };
const easeOut = (v) => 1 - (1 - clamp(v)) ** 3;
const easeIn = (v) => clamp(v) ** 3;

/** 元素主色：沿用 ui/battle_runes.js 的 elementVisuals，不新造一套。 */
export const ELEMENT_COLOR = Object.freeze({
    火: '#ff8951', 风: '#69ffd8', 土: '#ffcb77', 水: '#88e4ff', 冥: '#ca91ff',
});

/* ───────────────────────── 像素基元 ─────────────────────────
 * 低分辨率层上的一切都用整数像素块画，不用 stroke / arc：
 * 抗锯齿的矢量线在放大后会变成 1 像素格的半透明渐变，破坏像素感。
 */

/** 实心像素圆。 */
function pixDisc(g, cx, cy, r, color) {
    const R = Math.max(1, Math.round(r));
    g.fillStyle = color;
    const x0 = Math.round(cx), y0 = Math.round(cy);
    for (let y = -R; y <= R; y++) {
        const w = Math.round(Math.sqrt(Math.max(0, R * R - y * y)));
        if (w > 0) g.fillRect(x0 - w, y0 + y, w * 2 + 1, 1);
    }
}

/** 像素圆弧（默认整圆）。 */
function pixRing(g, cx, cy, r, color, a0 = 0, a1 = TAU) {
    const R = Math.max(1, Math.round(r));
    const span = Math.abs(a1 - a0);
    const n = Math.max(8, Math.round(R * 4 * (span / TAU) + 6));
    g.fillStyle = color;
    const x0 = Math.round(cx), y0 = Math.round(cy);
    for (let i = 0; i <= n; i++) {
        const t = a0 + (a1 - a0) * (i / n);
        g.fillRect(x0 + Math.round(Math.cos(t) * R), y0 + Math.round(Math.sin(t) * R), 1, 1);
    }
}

/** 像素椭圆（透视地面上的环）。 */
function pixEllipse(g, cx, cy, rx, ry, color) {
    const n = Math.max(16, Math.round(Math.max(rx, ry) * 5));
    g.fillStyle = color;
    const x0 = Math.round(cx), y0 = Math.round(cy);
    for (let i = 0; i <= n; i++) {
        const t = (i / n) * TAU;
        g.fillRect(x0 + Math.round(Math.cos(t) * rx), y0 + Math.round(Math.sin(t) * ry), 1, 1);
    }
}

/** Bresenham 像素线，w 为线宽（像素格）。 */
function pixLine(g, x0, y0, x1, y1, color, w = 1) {
    g.fillStyle = color;
    let ax = Math.round(x0), ay = Math.round(y0);
    const bx = Math.round(x1), by = Math.round(y1);
    const dx = Math.abs(bx - ax), dy = Math.abs(by - ay);
    const sx = ax < bx ? 1 : -1, sy = ay < by ? 1 : -1;
    let err = dx - dy;
    const o = Math.floor((w - 1) / 2);
    for (let guard = 0; guard < 2000; guard++) {
        g.fillRect(ax - o, ay - o, w, w);
        if (ax === bx && ay === by) break;
        const e2 = err * 2;
        if (e2 > -dy) { err -= dy; ax += sx; }
        if (e2 < dx) { err += dx; ay += sy; }
    }
}

/** 像素多边形（扫描线填充）。 */
function pixPoly(g, pts, color) {
    const ys = pts.map(p => p[1]);
    const y0 = Math.round(Math.min(...ys)), y1 = Math.round(Math.max(...ys));
    g.fillStyle = color;
    for (let y = y0; y <= y1; y++) {
        const xs = [];
        for (let i = 0; i < pts.length; i++) {
            const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
            if ((ay <= y && by > y) || (by <= y && ay > y)) xs.push(ax + (y - ay) / (by - ay) * (bx - ax));
        }
        xs.sort((a, b) => a - b);
        for (let i = 0; i + 1 < xs.length; i += 2) {
            const a = Math.round(xs[i]), b = Math.round(xs[i + 1]);
            if (b >= a) g.fillRect(a, y, b - a + 1, 1);
        }
    }
}

function hexToRgb(h) {
    const n = parseInt(String(h).slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function mixRgb(a, b, t) {
    const A = hexToRgb(a), B = hexToRgb(b);
    return [Math.round(lerp(A[0], B[0], t)), Math.round(lerp(A[1], B[1], t)), Math.round(lerp(A[2], B[2], t))];
}
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
/** 暗色（外扩色阶）与亮色（内核色阶）。 */
const darkOf = (hex) => mixRgb(hex, '#05060f', 0.52);
const liteOf = (hex) => mixRgb(hex, '#ffffff', 0.72);

/** FNV-1a + xorshift：确定性种子，保证跳过 / 重放 / 截图回归画面一致。 */
function hashOf(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
}
function rngOf(seed) {
    let s = (seed >>> 0) || 1;
    return () => {
        s ^= s << 13; s >>>= 0;
        s ^= s >>> 17;
        s ^= s << 5; s >>>= 0;
        return s / 4294967296;
    };
}

/* ───────────────────────── 时间线 ───────────────────────── */

/** t 的四个拍点。命中点因弹道错开而不同，这里是主弹道的基准。 */
export const BEAT = Object.freeze({ castEnd: 0.12, flyEnd: 0.62, hitEnd: 0.80 });

/** 穹顶散落弹道的扇形间距（逻辑像素 / 每个序号）。发射端展开、落点收拢。 */
const DOME_FAN = 28;

/** 落点半径上限（逻辑像素）。超过这个尺寸落点会盖住半个舞台。 */
const IMPACT_MAX = 30;

/** 位格地面阵纹半径上限（逻辑像素）。 */
const GROUND_MAX = 96;

/* ───────────────────────── 大类层：ops → 9 类 ───────────────────────── */

export const CATEGORY_NAME = Object.freeze({
    damage: '伤害', heal: '治疗', guard: '护盾', pursuit: '追击', control: '控制',
    mobility: '机动', weaken: '削弱', curse: '诅咒', counter: '反制',
});

/**
 * 单个 op → 效果大类。对应 docs/效果大类与章纹映射_v1.md §1 的九类。
 * 顺序敏感：先判带元素/字段特征的，再判通用 op。
 */
export function categoryOfOp(op) {
    if (!op || typeof op !== 'object') return null;
    const id = String(op.id || '');
    switch (op.op) {
        case 'damage':
            return /followup/.test(id) ? 'pursuit' : 'damage';
        case 'execute':
            return 'damage';
        case 'dot':
            return op.element === '冥' || /curse/.test(id) ? 'curse' : 'damage';
        case 'heal':
        case 'healOverTime':
        case 'cleanse':
            return 'heal';
        case 'shield':
            return 'guard';
        case 'bounce':
            return 'pursuit';
        case 'control':
            return 'control';
        case 'status':
            return op.chill ? 'control' : 'weaken';
        case 'debuff':
            return 'weaken';
        case 'mark':
            return 'curse';
        case 'buff':
            if (op.counterDmg != null) return 'counter';
            if (op.thornsPct != null) return 'guard';
            if (op.mods && op.mods.eva != null) return 'mobility';
            return 'guard';
        case 'zone':
            return 'control';
        case 'resource':
            return 'heal';
        case 'charge':
            return 'guard';
        default:
            return null;
    }
}

/** 动作技能基础词条 → 大类（协议 §6.1 五选一）。 */
export function categoryOfBaseEntry(name) {
    switch (String(name || '').replace(/^[ⅠⅡⅢⅣⅤⅥ1-6]/, '')) {
        case '预攻': return 'guard';
        case '援护': return 'guard';
        case '治疗': return 'heal';
        case '迅捷': return 'mobility';
        case '招架': return 'guard';
        default: return null;
    }
}

/**
 * 推导主章纹 + 辅章纹。
 *
 * 优先级（docs/技能释放特效方案_v1.md §3.1）：
 *   1. 动作技能的基础词条（预攻 / 援护 / 治疗 / 迅捷 / 招架）——它决定这个动作技能在干什么；
 *   2. 元素追加 ops 的第一个命中大类——攻击技能没有基础词条，形态由元素组合决定；
 *   3. 攻击技能的基础倍率段只作兜底：它必然是伤害，不参与主章纹竞争，
 *      否则所有攻击技能的主章纹都会退化成 damage，元素语义被抹掉。
 */
export function deriveCategories(resolved, baseEntry) {
    const chain = Array.isArray(resolved?.effectChain) ? resolved.effectChain : [];
    const last = chain.length ? chain[chain.length - 1] : null;
    const ops = (last && Array.isArray(last.ops)) ? last.ops : [];
    const list = [];
    const base = categoryOfBaseEntry(baseEntry);
    if (base) list.push(base);
    for (const op of ops) {
        const c = categoryOfOp(op);
        if (c) list.push(c);
        // 映射文档 §2：反弹 / 承伤回响在 guard 之外追加 counter。
        // 引擎目前只有 thorns（反震）能产出这一语义，counterDmg 保留给后续机制。
        if (op && (op.thornsPct != null || op.counterDmg != null)) list.push('counter');
    }
    if (!list.length && last && last.numbers && last.numbers.directDamage > 0) list.push('damage');
    const primary = list[0] || 'damage';
    const aux = [];
    for (const c of list.slice(1)) {
        if (c !== primary && !aux.includes(c) && aux.length < 2) aux.push(c);
    }
    return { primary, aux, ops };
}

/* ───────────────────────── 量级层 ───────────────────────── */

const TIER_TABLE = Object.freeze([
    { max: 5, tier: 1, particles: 8, size: 0.80, trail: 8 },
    { max: 11, tier: 2, particles: 14, size: 0.90, trail: 11 },
    { max: 17, tier: 3, particles: 20, size: 1.00, trail: 14 },
    { max: 23, tier: 4, particles: 28, size: 1.15, trail: 17 },
    { max: Infinity, tier: 5, particles: 36, size: 1.30, trail: 20 },
]);
export function tierOf(levelSum) {
    const n = Number(levelSum) || 0;
    return TIER_TABLE.find(r => n <= r.max) || TIER_TABLE[TIER_TABLE.length - 1];
}

/* ───────────────────────── 位格层 ───────────────────────── */

const RANK_CFG = Object.freeze({
    领域: { rings: 1, ms: 250, dim: 0.34, shake: 0, stop: 0, flash: 0, ground: true, rule: false },
    法则: { rings: 2, ms: 350, dim: 0.46, shake: 2, stop: 40, flash: 0.18, ground: true, rule: true },
    权柄: { rings: 3, ms: 450, dim: 0.58, shake: 4, stop: 80, flash: 0.34, ground: true, rule: true },
});

/* ───────────────────────── buildCastPlan ───────────────────────── */

/**
 * @param resolved ResolvedEffect（element_resolver 输出）
 * @param ctx { actorId, round, side:'ally'|'foe', from:{x,y}, targets:[{x,y,id}], baseEntry, px, stage:{w,h} }
 * @returns plan（可 JSON 序列化，drawCast 的唯一输入）
 */
export function buildCastPlan(resolved, ctx = {}) {
    const elements = Array.isArray(resolved?.elements) ? resolved.elements : [];
    const from = ctx.from || { x: 0, y: 0 };
    const targets = Array.isArray(ctx.targets) && ctx.targets.length ? ctx.targets : [{ x: from.x + 120, y: from.y }];
    const px = ctx.px || 3;
    const stage = ctx.stage || { w: 640, h: 360 };

    const primaryEl = elements.length ? elements[0].key : '火';
    const cat = deriveCategories(resolved, ctx.baseEntry);
    const rank = resolved?.rank || null;
    const rankCfg = rank ? RANK_CFG[rank] : null;
    const levelSum = Number(resolved?.levelSum) || elements.reduce((s, e) => s + (e.level || 1), 0);
    const t = tierOf(levelSum);

    const seed = hashOf([resolved?.effectId || '', ctx.actorId || '', ctx.round ?? 0, primaryEl].join(':'));
    const rnd = rngOf(seed);
    const particles = Array.from({ length: t.particles }, () => [rnd(), rnd(), rnd(), rnd()]);

    // 元素卫星：每个元素一颗，色 = 元素主色，大小 = 等级。
    const satellites = elements.map((e, i) => ({
        key: e.key, level: e.level || 1, index: i,
        color: ELEMENT_COLOR[e.key] || '#ffffff',
        size: lerp(0.6, 1.2, (clamp(e.level || 1, 1, 6) - 1) / 5),
        phase: (i / Math.max(1, elements.length)) * TAU,
    }));

    const count = resolved?.targetCount === 'all' ? Infinity : Number(resolved?.targetCount) || 1;
    const bounceOp = cat.ops.find(o => o.op === 'bounce');
    const zoneOp = cat.ops.find(o => o.op === 'zone');
    const friendly = !!resolved?.friendlyTarget || ctx.side === 'ally-self';

    // 拓扑层按 targetCount 取目标：单体技能即使场上人多也只打一条弹道。
    const useTargets = count === Infinity ? targets : targets.slice(0, Math.max(1, Math.min(count, targets.length)));

    const paths = buildPaths({ from, targets: useTargets, count, rank, bounceOp, primaryEl, rnd });

    const duration = castDurationOf({ rankCfg, targets: useTargets, bounce: !!bounceOp });

    return {
        version: 1,
        seed,
        px,
        stage,
        elements: elements.map(e => ({ key: e.key, level: e.level })),
        element: primaryEl,
        color: ELEMENT_COLOR[primaryEl] || '#ffffff',
        category: cat.primary,
        aux: cat.aux,
        rank,
        rankCfg,
        levelSum,
        tier: t.tier,
        particles,
        particleCount: t.particles,
        bodySize: 24 * t.size,
        trailLen: t.trail,
        satellites,
        paths,
        friendly,
        zone: !!zoneOp,
        bounce: bounceOp ? Math.max(1, Math.min(bounceOp.maxTargets || 2, useTargets.length - 1)) : 0,
        duration,
        effectId: resolved?.effectId || '',
        name: resolved?.name || '',
    };
}

function castDurationOf({ rankCfg, targets, bounce }) {
    const base = 1400;
    const rankMs = rankCfg ? rankCfg.ms : 0;
    const targetMs = Math.min(240, Math.max(0, targets.length - 1) * 60);
    const bounceMs = bounce ? 150 * Math.max(1, targets.length - 1) : 0;
    return Math.min(2400, base + rankMs + targetMs + bounceMs);
}

export function castDuration(plan) {
    return plan && plan.duration ? plan.duration : 1400;
}

/** 拓扑层：按目标数 / 位格 / 弹射构造弹道。 */
function buildPaths({ from, targets, count, rank, bounceOp, primaryEl, rnd }) {
    const paths = [];
    const n = targets.length;
    const sideSign = rnd() < 0.5 ? -1 : 1;

    if (bounceOp && n > 1) {
        // 弹射：命中第一个后折线到下一个，视觉逐次缩小。
        const chain = targets.map((to, i) => ({ from: i ? targets[i - 1] : from, to, scale: 1 - i * 0.18 }));
        paths.push({
            kind: 'bounce', chain, hitT: BEAT.flyEnd, delay: 0, side: sideSign, ground: true,
            // 顶层也带 from / to，调用方不必区分弹道类型。
            from, to: targets[targets.length - 1],
        });
        return paths;
    }

    if (rank || count === Infinity || n >= 4) {
        // 穹顶式：主弹体升到高点，再依次向每个目标散落。
        const apex = {
            x: lerp(from.x, targets.reduce((s, p) => s + p.x, 0) / n, 0.42),
            y: Math.min(from.y, ...targets.map(p => p.y)) - 46,
        };
        paths.push({ kind: 'rise', from, to: apex, hitT: 0.32, delay: 0, side: 0, ring: true });
        targets.forEach((to, i) => {
            paths.push({
                // 目标多时封顶，保证命中拍不越界（敌方最多 9 人）。
                kind: 'dome', from: apex, to, hitT: BEAT.flyEnd + Math.min(i * 0.06, 0.16),
                delay: Math.min(i * 0.07, 0.2), side: sideSign * (i % 2 ? 1 : -1),
                // 目标排在同一条斜线上时弹道会叠成一根粗光柱：发射端按序号扇形展开，
                // 飞行中线性收拢到落点（fan 在 pathPoint 里按 (1-u) 衰减）。
                fan: i - (n - 1) / 2, fanW: DOME_FAN,
                scale: 0.58, sat: false,   // 散落子弹比主弹体小一号，且不带元素卫星
                ground: i === 0,   // 位格阵纹全场一个，只在第一条落点弹道上画
                ring: false,       // 位格外环只跟主弹体，散落子弹不重复画
            });
        });
        return paths;
    }

    if (n >= 2) {
        // 主目标直飞，其余在主弹道 0.5 处分裂。
        const main = targets[0];
        paths.push({ kind: 'main', from, to: main, hitT: BEAT.flyEnd, delay: 0, side: sideSign, ground: true, ring: true });
        const fork = { x: lerp(from.x, main.x, 0.5), y: lerp(from.y, main.y, 0.5) };
        targets.slice(1).forEach((to, i) => {
            paths.push({
                kind: 'split', from: fork, to, hitT: BEAT.flyEnd + Math.min((i + 1) * 0.04, 0.12),
                delay: Math.min((i + 1) * 0.04, 0.12), side: -sideSign, short: true, ring: false, sat: false,
            });
        });
        return paths;
    }

    paths.push({ kind: 'single', from, to: targets[0], hitT: BEAT.flyEnd, delay: 0, side: sideSign, ground: true, ring: true });
    return paths;
}

/* ───────────────────────── 运动学（元素层） ───────────────────────── */

/**
 * 弹道上一点的位置与朝向。元素决定运动学：
 *   火 直线末段加速 ｜ 风 贝塞尔弧线侧漂 ｜ 土 高抛物线 ｜ 水 正弦蛇行 ｜ 冥 断续瞬移
 */
export function pathPoint(path, p, element) {
    const { from, to } = path;
    const dx = to.x - from.x, dy = to.y - from.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    const side = path.side || 1;
    let u = clamp(p);
    let off = 0, arc = 0, alpha = 1;

    switch (element) {
        case '火':
            u = lerp(u, easeIn(u), 0.55);
            arc = Math.sin(u * PI) * len * 0.05;
            break;
        case '风':
            arc = Math.sin(u * PI) * len * 0.06;
            off = Math.sin(u * PI) * len * 0.16 * side;
            break;
        case '土':
            u = smooth(u);
            arc = Math.sin(u * PI) * len * 0.34;
            break;
        case '水':
            arc = Math.sin(u * PI) * len * 0.10;
            off = Math.sin(u * PI * 3) * len * 0.055 * side;
            break;
        case '冥': {
            const step = 0.08;
            const seg = Math.floor(u / step);
            const local = (u - seg * step) / step;
            u = clamp((seg + 0.5) * step);
            alpha = Math.sin(clamp(local) * PI);
            arc = Math.sin(u * PI) * len * 0.12;
            break;
        }
        default:
            arc = Math.sin(u * PI) * len * 0.10;
    }
    // 穹顶散落的扇形展开：发射端最宽，沿途线性收拢到落点（落点仍精确命中目标）。
    if (path.fan) off += path.fan * (path.fanW || 0) * (1 - u);
    return {
        x: from.x + dx * u + nx * off,
        y: from.y + dy * u + ny * off - arc,
        alpha,
    };
}

function pathAngle(path, p, element) {
    const a = pathPoint(path, clamp(p - 0.02), element);
    const b = pathPoint(path, clamp(p + 0.02), element);
    return Math.atan2(b.y - a.y, b.x - a.x);
}

/** 飞行段进度：把全局 t 映射到 [castEnd, hitT]。 */
const flyProgress = (path, t) => clamp((t - BEAT.castEnd - path.delay * 0.5) / Math.max(0.05, path.hitT - BEAT.castEnd - path.delay * 0.5));

/* ───────────────────────── 绘制：主体（元素层） ───────────────────────── */

function drawBody(g, plan, x, y, ang, scale, alpha) {
    const el = plan.element;
    const col = plan.color;
    const dark = darkOf(col), lite = liteOf(col), mid = hexToRgb(col);
    const r = Math.max(2, plan.bodySize * scale / plan.px);
    const cx = x / plan.px, cy = y / plan.px;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    g.globalAlpha = alpha;
    const rot = (px, py) => [cx + px * ca - py * sa, cy + px * sa + py * ca];
    const P = (pts) => pts.map(([a, b]) => rot(a * r, b * r));
    const D = (ox, oy, rad, c) => { const [px, py] = rot(ox * r, oy * r); pixDisc(g, px, py, rad * r, c); };

    // 两级色阶：外扩暗色 + 内核亮色（代替 shadowBlur）。全部走像素基元。
    switch (el) {
        case '火': { // 彗星：圆头 + 抖动尾焰
            const f = Math.sin(plan._clock * 40) * 0.35;
            const tail = 2.6 + Math.sin(plan._clock * 23) * 0.5;
            pixPoly(g, P([[0.2, -1.5], [-tail, f], [0.2, 1.5]]), rgba(dark, 1));
            D(0.4, 0, 1.5, rgba(dark, 1));
            pixPoly(g, P([[0.2, -1.0], [-tail * 0.6, f * 0.5], [0.2, 1.0]]), rgba(mid, 1));
            D(0.4, 0, 1.1, rgba(mid, 1));
            D(0.6, 0, 0.6, rgba(lite, 1));
            break;
        }
        case '风': { // 弧刃：月牙
            pixPoly(g, P([[2.0, 0], [0.9, -1.5], [-0.8, -1.9], [-2.2, -0.6], [-0.4, -0.9], [0.8, -0.7]]), rgba(dark, 1));
            pixPoly(g, P([[1.5, 0], [0.7, -1.0], [-0.8, -1.2], [-1.4, -0.5], [-0.2, -0.6], [0.7, -0.4]]), rgba(lite, 1));
            break;
        }
        case '土': { // 岩块：缓慢自转的不规则多边形
            const a2 = plan._clock * 1.6;
            const c2 = Math.cos(a2), s2 = Math.sin(a2);
            const Q = (pts) => pts.map(([a, b]) => rot((a * c2 - b * s2) * r, (a * s2 + b * c2) * r));
            pixPoly(g, Q([[-1.5, -0.6], [-0.3, -1.6], [1.3, -1.0], [1.6, 0.4], [0.3, 1.5], [-1.3, 1.0]]), rgba(dark, 1));
            pixPoly(g, Q([[-1.0, -0.4], [-0.2, -1.1], [0.9, -0.7], [1.1, 0.3], [0.2, 1.0], [-0.9, 0.7]]), rgba(mid, 1));
            pixPoly(g, Q([[-0.5, -0.2], [0, -0.7], [0.5, -0.3], [0.2, 0.2], [-0.4, 0.2]]), rgba(lite, 1));
            break;
        }
        case '水': { // 冰棱：梭形
            pixPoly(g, P([[2.3, 0], [0.4, -0.8], [-1.8, -0.35], [-2.4, 0], [-1.8, 0.35], [0.4, 0.8]]), rgba(dark, 1));
            pixPoly(g, P([[1.7, 0], [0.3, -0.5], [-1.2, -0.2], [-1.6, 0], [-1.2, 0.2], [0.3, 0.5]]), rgba(mid, 1));
            const [hx, hy] = rot(-0.2 * r, -0.2 * r);
            g.fillStyle = rgba(lite, 1);
            g.fillRect(Math.round(hx), Math.round(hy), Math.max(1, Math.round(r * 0.9)), Math.max(1, Math.round(r * 0.35)));
            break;
        }
        case '冥':
        default: { // 蚀月：缺口圆环 + 暗核
            pixRing(g, cx, cy, r * 1.5, rgba(dark, 1), PI * 0.35, PI * 1.65);
            pixRing(g, cx, cy, r * 1.15, rgba(mid, 1), PI * 0.35, PI * 1.65);
            D(0, 0, 0.5, rgba(lite, 1));
            break;
        }
    }
    g.globalAlpha = 1;
}

/* ───────────────────────── 绘制：拖尾（元素层） ───────────────────────── */

function drawTrail(g, plan, path, p, light) {
    const el = plan.element;
    const col = hexToRgb(plan.color);
    const n = light ? Math.ceil(plan.trailLen * 0.4) : plan.trailLen;
    for (let i = 1; i <= n; i++) {
        // 从主体尾部之后起算，避免被主体盖住。
        const q = p - 0.03 - i * 0.05;
        if (q <= 0) break;
        const pt = pathPoint(path, q, el);
        const k = 1 - (i - 1) / n;
        const x = Math.round(pt.x / plan.px), y = Math.round(pt.y / plan.px);
        g.globalAlpha = Math.min(1, k * 1.25) * pt.alpha * (light ? 0.55 : 0.95);
        const jit = plan.particles[i % plan.particles.length];
        switch (el) {
            case '火': // 火星上飘
                g.fillStyle = rgba(i % 3 ? col : liteOf(plan.color), 1);
                g.fillRect(x + Math.round((jit[0] - 0.5) * 6), y - Math.round(i * 1.1), 2, 2);
                break;
            case '风': // 细长弧线
                g.fillStyle = rgba(i % 2 ? col : liteOf(plan.color), 1);
                g.fillRect(x, y, Math.max(2, Math.round(5 * k)), 1);
                break;
            case '土': // 碎石贴地落
                g.fillStyle = rgba(col, 1);
                g.fillRect(x + Math.round((jit[1] - 0.5) * 8), y + Math.round(i * 1.3), 2, 2);
                break;
            case '水': // 渐隐水带
                g.fillStyle = rgba(i % 2 ? col : liteOf(plan.color), 1);
                g.fillRect(x - 2, y - 2, 5, Math.max(1, Math.round(5 * k)));
                break;
            case '冥':
            default: // 暗蚀残像
                g.fillStyle = rgba(darkOf(plan.color), 1);
                g.fillRect(x - 2, y - 2, 5, 5);
                g.fillStyle = rgba(col, 1);
                g.fillRect(x - 1, y - 1, 3, 3);
                break;
        }
    }
    g.globalAlpha = 1;
}

/* ───────────────────────── 绘制：元素卫星（量级层） ───────────────────────── */

function drawSatellites(g, plan, x, y, p, light) {
    const n = plan.satellites.length;
    if (!n) return;
    const rad = (plan.bodySize * 2.4) / plan.px;
    for (const s of plan.satellites) {
        const a = s.phase + plan._clock * 5.2;
        const sx = Math.round(x / plan.px + Math.cos(a) * rad);
        const sy = Math.round(y / plan.px + Math.sin(a) * rad * 0.62);
        const sz = Math.max(1, Math.min(3, Math.round(1 + (s.size - 0.6) / 0.6 * 2)) - (light ? 1 : 0));
        g.globalAlpha = 0.95;
        g.fillStyle = darkOf(s.color);
        g.fillRect(sx - sz, sy - sz, sz * 2 + 1, sz * 2 + 1);
        g.fillStyle = s.color;
        g.fillRect(sx - sz + 1, sy - sz + 1, Math.max(1, sz * 2 - 1), Math.max(1, sz * 2 - 1));
        g.fillStyle = liteOf(s.color);
        g.fillRect(sx, sy, 1, 1);
    }
    g.globalAlpha = 1;
}

/* ───────────────────────── 绘制：位格外环 ───────────────────────── */

function drawRings(g, plan, x, y, light) {
    const cfg = plan.rankCfg;
    if (!cfg || light) return;
    const cx = x / plan.px, cy = y / plan.px;
    const base = (plan.bodySize * 1.9) / plan.px;
    for (let i = 0; i < cfg.rings; i++) {
        const r = base * (1 + i * 0.42);
        const dir = i % 2 ? -1 : 1;
        const a0 = plan._clock * 2.4 * dir + i * 1.3;
        pixRing(g, cx, cy, r, rgba(i % 2 ? liteOf(plan.color) : hexToRgb(plan.color), 0.95), a0, a0 + PI * 1.35);
        pixRing(g, cx, cy, r + 1, rgba(darkOf(plan.color), 0.95), a0 + PI * 1.4, a0 + PI * 1.9);
    }
}

/* ───────────────────────── 绘制：落点（大类层 × 元素层） ───────────────────────── */

function drawImpact(g, plan, path, t, light) {
    const hitT = path.hitT;
    if (t < hitT) return;
    const f = clamp((t - hitT) / (1 - hitT));             // 命中后进度
    const core = clamp((t - hitT) / (BEAT.hitEnd - hitT)); // 命中拍内进度
    const cx = path.to.x / plan.px, cy = path.to.y / plan.px;
    const col = hexToRgb(plan.color), lite = liteOf(plan.color), dark = darkOf(plan.color);
    // 落点半径：封顶，且落点越多单个越小 —— 三个目标挨着时各画满尺寸会糊成一片。
    const crowd = Math.max(1, plan.paths.filter(p => p.kind !== 'rise').length);
    const r0 = Math.min(plan.bodySize * 1.25, IMPACT_MAX) / plan.px / (1 + (crowd - 1) * 0.2);
    const fade = 1 - smooth((f - 0.45) / 0.55);
    const R = (v) => Math.max(1, Math.round(v));
    const X = Math.round(cx), Y = Math.round(cy);

    // 命中白闪：十字星，只在伤害主章纹时出现（位格的全屏白闪在 drawStage 里）。
    if (core < 0.3 && plan.category === 'damage') {
        const s = R(r0 * 0.75 * (1 - core / 0.3));
        g.globalAlpha = 0.9;
        g.fillStyle = '#ffffff';
        g.fillRect(X - s, Y - 1, s * 2, 2);
        g.fillRect(X - 1, Y - s, 2, s * 2);
    }

    switch (plan.category) {
        case 'heal': { // 向上光羽 + 向心脉冲环
            g.globalAlpha = fade;
            for (let i = 0; i < (light ? 3 : 6); i++) {
                const h = r0 * (1.2 + (i % 3) * 0.5) * easeOut(core);
                g.fillStyle = rgba(i % 2 ? lite : col, 1);
                g.fillRect(Math.round(cx + (i - 2.5) * r0 * 0.5), Math.round(cy - h), 2, R(h * 0.7));
            }
            pixRing(g, cx, cy, r0 * lerp(2.4, 0.7, easeOut(core)), rgba(lite, 0.9));
            break;
        }
        case 'guard': { // 盾罩：正六边形，持续到余韵
            const s = r0 * lerp(0.4, 1.25, easeOut(core));
            g.globalAlpha = lerp(0.95, 0.55, f);
            const pts = [];
            for (let i = 0; i < 6; i++) {
                const a = PI / 6 + i * PI / 3;
                pts.push([cx + Math.cos(a) * s, cy + Math.sin(a) * s]);
            }
            pixPoly(g, pts, rgba(col, 0.22));
            for (let i = 0; i < 6; i++) {
                const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % 6];
                pixLine(g, ax, ay, bx, by, rgba(lite, 0.95), 1);
            }
            break;
        }
        case 'pursuit': { // 串联节点
            g.globalAlpha = fade;
            const pts = [[-r0, 0], [0, -r0 * 0.6], [r0, 0], [0, r0 * 0.6]].map(([a, b]) => [cx + a, cy + b]);
            for (let i = 0; i < 4; i++) {
                const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % 4];
                pixLine(g, ax, ay, bx, by, rgba(col, 0.9), 1);
            }
            g.fillStyle = rgba(lite, 1);
            g.fillRect(X - 1, Y - 1, 3, 3);
            break;
        }
        case 'control': { // 锁环由 2.2r 收到 1.0r + 4 根刻度
            const s = r0 * lerp(2.2, 1.0, easeOut(core));
            g.globalAlpha = lerp(1, 0.7, f);
            pixRing(g, cx, cy, s, rgba(lite, 1));
            for (let i = 0; i < 4; i++) {
                const a = i * PI / 2 + PI / 4;
                pixLine(g, cx + Math.cos(a) * s, cy + Math.sin(a) * s,
                    cx + Math.cos(a) * (s + r0 * 0.5), cy + Math.sin(a) * (s + r0 * 0.5), rgba(lite, 1), 2);
            }
            break;
        }
        case 'mobility': { // 断环
            const s = r0 * lerp(0.8, 1.8, easeOut(core));
            g.globalAlpha = fade;
            for (let i = 0; i < 3; i++) {
                const a = i * TAU / 3 + core * 2;
                pixRing(g, cx, cy, s, rgba(col, 1), a, a + PI * 0.45);
            }
            break;
        }
        case 'weaken': { // 自上而下裂纹 + 剥落碎片
            g.globalAlpha = fade;
            pixLine(g, cx, cy - r0 * 1.6, cx + r0 * 0.4, cy - r0 * 0.6, rgba(lite, 1), 1);
            pixLine(g, cx + r0 * 0.4, cy - r0 * 0.6, cx - r0 * 0.3, cy, rgba(lite, 1), 1);
            pixLine(g, cx - r0 * 0.3, cy, cx + r0 * 0.5, cy + r0 * 0.9 * easeOut(core), rgba(lite, 1), 1);
            for (let i = 0; i < (light ? 3 : 6); i++) {
                const pt = plan.particles[i % plan.particles.length];
                g.fillStyle = rgba(i % 2 ? col : dark, 1);
                g.fillRect(Math.round(cx + (pt[0] - 0.5) * r0 * 3), Math.round(cy + r0 * 0.6 + pt[1] * r0 * 2 * easeOut(core)), 2, 2);
            }
            break;
        }
        case 'curse': { // 蚀月 + 锁链（朝施法者）+ 回响环
            const s = r0 * lerp(1.9, 1.0, easeOut(core));
            g.globalAlpha = lerp(1, 0.75, f);
            pixRing(g, cx, cy, s, rgba(col, 1), PI * 0.3, PI * 1.7);
            pixRing(g, cx, cy, s * 0.6, rgba(lite, 1), PI * 0.3, PI * 1.7);
            if (!light) {
                // 锁链朝施法者方向，不是固定朝上。
                const src = plan.paths[0] && plan.paths[0].from;
                const back = src ? Math.atan2(src.y - path.to.y, src.x - path.to.x) : -PI / 2;
                for (let i = 0; i < 3; i++) {
                    const a = back + (i - 1) * 0.45;
                    pixLine(g, cx + Math.cos(a) * s, cy + Math.sin(a) * s,
                        cx + Math.cos(a) * s * 1.5, cy + Math.sin(a) * s * 1.5, rgba(dark, 1), 1);
                }
            }
            if (f > 0.3) { // 回响环留到余韵
                g.globalAlpha = (1 - (f - 0.3) / 0.7) * 0.7;
                pixRing(g, cx, cy, s * lerp(1.2, 2.4, (f - 0.3) / 0.7), rgba(lite, 1));
            }
            break;
        }
        case 'counter': { // 对向双刃交叉
            g.globalAlpha = fade;
            pixLine(g, cx - r0 * 1.4, cy - r0 * 0.9, cx + r0 * 1.4, cy + r0 * 0.9, rgba(lite, 1), 2);
            pixLine(g, cx - r0 * 1.4, cy + r0 * 0.9, cx + r0 * 1.4, cy - r0 * 0.9, rgba(col, 1), 2);
            break;
        }
        case 'damage':
        default: { // 爆裂核心 + 放射尖刺
            g.globalAlpha = fade;
            const s = r0 * lerp(0.4, 1.5, easeOut(core));
            pixDisc(g, cx, cy, s * 0.45, rgba(lite, 1));
            const spikes = light ? 6 : 12;
            for (let i = 0; i < spikes; i++) {
                const a = (i / spikes) * TAU;
                const r1 = s * (0.75 + (i % 2) * 0.55);
                pixLine(g, cx + Math.cos(a) * s * 0.5, cy + Math.sin(a) * s * 0.5,
                    cx + Math.cos(a) * r1, cy + Math.sin(a) * r1, rgba(i % 2 ? col : lite, 1), 2);
            }
            break;
        }
    }

    // 元素质感叠加（不改变落点语义）。
    if (!light) {
        g.globalAlpha = fade * 0.9;
        switch (plan.element) {
            case '火': // 余烬上浮
                for (let i = 0; i < 6; i++) {
                    const pt = plan.particles[i % plan.particles.length];
                    g.fillStyle = rgba(i % 2 ? col : lite, 1);
                    g.fillRect(Math.round(cx + (pt[0] - 0.5) * r0 * 3), Math.round(cy - r0 * (0.5 + pt[1] * 2.4 * f)), 2, 2);
                }
                break;
            case '风': // 横向切割
                for (let i = 0; i < 3; i++) {
                    const o = (i - 1) * r0 * 0.7;
                    pixLine(g, cx - r0 * 2.2, cy + o - r0 * 0.4, cx + r0 * 2.2, cy + o + r0 * 0.4, rgba(lite, 1), 1);
                }
                break;
            case '土': // 地面裂纹 + 贴地碎石
                pixLine(g, cx - r0 * 2, cy + r0, cx - r0 * 0.6, cy + r0 * 0.7, rgba(dark, 1), 1);
                pixLine(g, cx - r0 * 0.6, cy + r0 * 0.7, cx, cy + r0, rgba(dark, 1), 1);
                pixLine(g, cx, cy + r0, cx + r0 * 0.8, cy + r0 * 0.75, rgba(dark, 1), 1);
                pixLine(g, cx + r0 * 0.8, cy + r0 * 0.75, cx + r0 * 2, cy + r0, rgba(dark, 1), 1);
                for (let i = 0; i < 5; i++) {
                    const pt = plan.particles[i % plan.particles.length];
                    g.fillStyle = rgba(col, 1);
                    g.fillRect(Math.round(cx + (pt[0] - 0.5) * r0 * 4), Math.round(cy + r0 * (0.9 + pt[2] * 0.5)), 2, 2);
                }
                break;
            case '水': // 冰锥自下而上生长
                for (let i = -1; i <= 1; i++) {
                    const h = r0 * (1.4 - Math.abs(i) * 0.5) * easeOut(core);
                    pixPoly(g, [
                        [cx + i * r0 * 0.8 - 2, cy + r0],
                        [cx + i * r0 * 0.8, cy + r0 - h],
                        [cx + i * r0 * 0.8 + 2, cy + r0],
                    ], rgba(i ? col : lite, 1));
                }
                break;
            case '冥': // 向内收缩的环
                pixRing(g, cx, cy, r0 * lerp(2.6, 0.6, easeOut(core)), rgba(dark, 1));
                break;
            default: break;
        }
    }

    // 领域 / 法则 / 权柄：地面阵纹全场一个（不是每个目标一个），中心取目标中点。
    if (plan.rankCfg && plan.rankCfg.ground && path.ground) {
        const pts = plan.paths.filter(p => p.to).map(p => p.to);
        const mx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
        const my = pts.reduce((s, p) => s + p.y, 0) / pts.length;
        const spread = Math.max(...pts.map(p => Math.hypot(p.x - mx, p.y - my)), plan.bodySize * 2);
        g.globalAlpha = lerp(0.75, 0.4, f);
        const gx = mx / plan.px, gy = (my + plan.bodySize) / plan.px;
        const gr = Math.min(spread, GROUND_MAX) / plan.px;
        pixEllipse(g, gx, gy, gr * 1.15, gr * 0.36, rgba(col, 1));
        pixEllipse(g, gx, gy, gr * 0.72, gr * 0.22, rgba(lite, 1));
    }

    g.globalAlpha = 1;
}

/* ───────────────────────── 绘制：舞台调度（位格层） ───────────────────────── */

function drawStage(g, plan, t, light) {
    const cfg = plan.rankCfg;
    const W = Math.ceil(plan.stage.w / plan.px), H = Math.ceil(plan.stage.h / plan.px);
    if (!cfg || light) return;
    const on = smooth((t - 0.25) / 0.2) * (1 - smooth((t - 0.72) / 0.26));
    if (on <= 0) return;
    // 全场压暗 + vignette 收窄
    g.globalAlpha = on * cfg.dim;
    g.fillStyle = '#04050c';
    g.fillRect(0, 0, W, H);
    const vg = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.18, W / 2, H / 2, Math.max(W, H) * 0.72);
    vg.addColorStop(0, 'rgba(4,5,12,0)');
    vg.addColorStop(1, `rgba(4,5,12,${on * 0.75})`);
    g.globalAlpha = 1;
    g.fillStyle = vg;
    g.fillRect(0, 0, W, H);
    // 位格命中全屏白闪（法则 / 权柄）。只给两三帧、且压低亮度：
    // 像素风里长时间半透明白会把整个舞台洗成灰色。
    if (cfg.flash > 0 && t > BEAT.flyEnd) {
        const k = 1 - clamp((t - BEAT.flyEnd) / 0.05);
        if (k > 0) {
            g.globalAlpha = k * cfg.flash * 0.55;
            g.fillStyle = '#ffffff';
            g.fillRect(0, 0, W, H);
            g.globalAlpha = 1;
        }
    }
    // 法则 / 权柄：规则线（施法者 → 主目标）
    if (cfg.rule && plan.paths.length) {
        const main = plan.paths[plan.paths.length - 1];
        g.globalAlpha = on * 0.7;
        pixLine(g, main.from.x / plan.px, main.from.y / plan.px,
            main.to.x / plan.px, main.to.y / plan.px, rgba(liteOf(plan.color), 1), 1);
        g.globalAlpha = 1;
    }
}

/* ───────────────────────── drawCast ───────────────────────── */

/**
 * @param g   低分辨率 2d context（调用方已 setTransform 到像素格）
 * @param plan buildCastPlan 的输出
 * @param t   0..1
 * @param opt { light: 精简模式 }
 */
export function drawCast(g, plan, t, opt = {}) {
    if (!g || !plan) return;
    const light = !!opt.light;
    const tt = clamp(t);
    plan._clock = tt * (plan.duration / 1000);   // 确定性时钟，不读 performance.now()

    const cfg = plan.rankCfg;
    g.save();

    // 屏幕震动（位格层，关闭动态效果时不触发）
    if (cfg && cfg.shake && !light && tt > BEAT.flyEnd && tt < BEAT.hitEnd + 0.08) {
        const k = 1 - clamp((tt - BEAT.flyEnd) / (BEAT.hitEnd + 0.08 - BEAT.flyEnd));
        const amp = cfg.shake / plan.px * k;
        g.translate(Math.round(Math.sin(tt * 913) * amp), Math.round(Math.cos(tt * 677) * amp));
    }

    drawStage(g, plan, tt, light);

    // 起手：枪口闪光（1 帧白 + 元素色环）
    if (tt < BEAT.castEnd + 0.04) {
        const k = clamp(tt / (BEAT.castEnd + 0.04));
        const ox = plan.paths[0].from.x / plan.px, oy = plan.paths[0].from.y / plan.px;
        g.globalAlpha = 1 - k;
        pixDisc(g, ox, oy, 2, '#ffffff');
        pixRing(g, ox, oy, 3 + k * 12, plan.color);
        g.globalAlpha = 1;
    }

    for (const path of plan.paths) {
        const isBounce = path.kind === 'bounce';

        // 落点先画（在下层）。升空弹道没有落点，弹射链每一段有自己的命中时刻。
        if (isBounce) {
            const segs = path.chain.length;
            const total = BEAT.flyEnd - BEAT.castEnd;
            path.chain.forEach((seg, i) => {
                const hitT = BEAT.castEnd + total * (i + 1) / segs;
                drawImpact(g, plan, { to: seg.to, hitT, ground: i === 0 }, tt, light);
            });
        } else if (path.kind !== 'rise') {
            drawImpact(g, plan, path, tt, light);
        }

        const p = flyProgress(path, tt);
        if (path.kind === 'rise' && tt >= path.hitT && tt < BEAT.flyEnd + 0.12) {
            // 升空弹道到达高点后悬停成「分裂核」，直到散落子弹全部出发。
            const k = clamp((tt - path.hitT) / 0.12);
            const ax = path.to.x / plan.px, ay = path.to.y / plan.px;
            g.globalAlpha = 1 - smooth((tt - BEAT.flyEnd) / 0.12);
            pixDisc(g, ax, ay, 3, rgba(liteOf(plan.color), 1));
            pixRing(g, ax, ay, 4 + k * 6, plan.color);
            if (plan.rankCfg && plan.rankCfg.rings > 1) pixRing(g, ax, ay, 7 + k * 6, rgba(darkOf(plan.color), 1));
            g.globalAlpha = 1;
            continue;
        }
        if (p <= 0 || p >= 1) continue;

        if (isBounce) {
            drawBounce(g, plan, path, tt, light);
            continue;
        }

        const pt = pathPoint(path, p, plan.element);
        const ang = pathAngle(path, p, plan.element);
        const grow = Math.min(1, p * 9, (1 - p) * 10);
        const scale = path.scale != null ? path.scale : (path.short ? 0.72 : 1);
        drawTrail(g, plan, path, p, light);
        drawBody(g, plan, pt.x, pt.y, ang, grow * scale, pt.alpha);
        // 元素卫星只跟主弹体：散落 / 分裂子弹各带一套只会把画面糊满。
        if (path.sat !== false) drawSatellites(g, plan, pt.x, pt.y, p, light);
        if (path.ring) drawRings(g, plan, pt.x, pt.y, light);
    }

    g.restore();
    g.globalAlpha = 1;
}

/** 追击 / 弹射：主体命中后不消失，沿折线到下一个目标，逐次缩小。 */
function drawBounce(g, plan, path, tt, light) {
    const segs = path.chain.length;
    const total = BEAT.flyEnd - BEAT.castEnd;
    const local = clamp((tt - BEAT.castEnd) / total) * segs;
    const idx = Math.min(segs - 1, Math.floor(local));
    const p = clamp(local - idx);
    const seg = path.chain[idx];
    const sub = { from: seg.from, to: seg.to, side: path.side };
    const pt = pathPoint(sub, p, plan.element);
    const ang = pathAngle(sub, p, plan.element);
    drawTrail(g, plan, sub, p, light);
    drawBody(g, plan, pt.x, pt.y, ang, seg.scale * Math.min(1, p * 8, (1 - p) * 8), 1);
    drawSatellites(g, plan, pt.x, pt.y, p, light);
    if (plan.rankCfg) drawRings(g, plan, pt.x, pt.y, light);
    // 已在链上命中过的节点画串联标记
    for (let i = 0; i < idx; i++) {
        const c = path.chain[i];
        g.globalAlpha = 0.7;
        pixRing(g, c.to.x / plan.px, c.to.y / plan.px, 3, plan.color);
        g.globalAlpha = 1;
    }
}

export default { buildCastPlan, drawCast, castDuration, categoryOfOp, categoryOfBaseEntry, deriveCategories, tierOf, pathPoint, ELEMENT_COLOR, CATEGORY_NAME, BEAT };
