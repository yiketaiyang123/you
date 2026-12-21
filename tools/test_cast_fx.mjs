/**
 * tools/test_cast_fx.mjs — 技能释放特效方案的自动化验收
 * 对应 docs/技能释放特效方案_v1.md §11
 */
import { resolveElements } from '../src/element_resolver.js';
import { buildCastPlan, drawCast, castDuration, deriveCategories, tierOf, CATEGORY_NAME, pathPoint } from '../ui/cast_fx.js';

let pass = 0, fail = 0;
const bad = [];
const ok = (name, cond, extra = '') => {
    if (cond) pass++;
    else { fail++; bad.push(`${name}${extra ? ' :: ' + extra : ''}`); }
};

const ROMAN = ['', 'Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ'];
const ELS = ['火', '风', '土', '水', '冥'];
const QUALITY = ['普通', '优良', '稀有', '史诗', '传说', '神话'];
const ATTR = { 火: '力量', 风: '敏捷', 土: '体质', 水: '智力', 冥: '精神' };

/* ── 1. 枚举全部 456 组合，逐个生成 plan ── */
const multisets = (n) => {
    const out = [];
    const rec = (start, cur) => {
        if (cur.length === n) { out.push(cur.slice()); return; }
        for (let i = start; i < ELS.length; i++) { cur.push(ELS[i]); rec(i, cur); cur.pop(); }
    };
    rec(0, []);
    return out;
};

const stage = { w: 640, h: 360 };
const from = { x: 120, y: 260 };
const targets = [{ x: 480, y: 120 }, { x: 520, y: 160 }, { x: 440, y: 90 }];

let total = 0, withRank = 0;
const catSeen = new Set(), rankSeen = new Set(), elSeen = new Set();

for (let n = 1; n <= 6; n++) {
    for (const combo of multisets(n)) {
        const pure = new Set(combo).size === 1;
        const level = n; // 元素等级 = 品质等级
        const elements = combo.map(k => `${ROMAN[level]}${k}`).join(' ');
        const rarity = QUALITY[n - 1];
        const carrier = n % 2 ? 'attack' : 'action';
        const coreFunction = carrier === 'attack' ? '伤害' : ['治疗', '控制', '增益', '减益', '功能'][(n + combo.length) % 5];
        const promotion = pure && n === 5 ? '法则' : pure && n === 6 ? '权柄' : null;
        let resolved;
        try {
            resolved = resolveElements({
                elements, rarity, carrier, coreFunction,
                attribute: ATTR[combo[0]],
                targetMode: carrier === 'attack' ? (n >= 4 ? '全体敌方' : n >= 2 ? '3名敌方' : '单体敌方') : (coreFunction === '治疗' ? '单体友方' : '3名敌方'),
                promotion,
            });
        } catch (err) {
            // 纯五/六元素未给晋升标记时解析器会拒绝，这是协议预期行为
            if (pure && n >= 5 && !promotion) continue;
            ok(`解析 ${elements}`, false, err.message);
            continue;
        }
        total++;
        let plan;
        try {
            plan = buildCastPlan(resolved, { actorId: 'a1', round: 1, side: 'ally', from, targets, stage, px: 3 });
        } catch (err) {
            ok(`buildCastPlan ${elements}`, false, err.message);
            continue;
        }
        const tag = `${elements} ${carrier}/${coreFunction}`;
        ok(`plan 字段 ${tag}`,
            plan && plan.paths.length > 0 && plan.element && plan.category
            && Array.isArray(plan.satellites) && plan.satellites.length === n
            && Array.isArray(plan.particles) && plan.particles.length === plan.particleCount
            && plan.bodySize > 0 && plan.trailLen > 0 && plan.seed > 0);
        ok(`时长区间 ${tag}`, castDuration(plan) >= 900 && castDuration(plan) <= 2400, String(castDuration(plan)));
        ok(`粒子数档位 ${tag}`, plan.particleCount === tierOf(resolved.levelSum).particles);
        ok(`大类合法 ${tag}`, !!CATEGORY_NAME[plan.category] && plan.aux.length <= 2
            && plan.aux.every(c => c !== plan.category && !!CATEGORY_NAME[c]));
        ok(`卫星数=槽位 ${tag}`, plan.satellites.length === resolved.slotCount);
        ok(`卫星色=元素色 ${tag}`, plan.satellites.every(s => /^#[0-9a-f]{6}$/i.test(s.color)));
        if (plan.rank) { withRank++; rankSeen.add(plan.rank); }
        catSeen.add(plan.category);
        elSeen.add(plan.element);

        // 确定性：同输入同输出
        const again = buildCastPlan(resolved, { actorId: 'a1', round: 1, side: 'ally', from, targets, stage, px: 3 });
        ok(`确定性 ${tag}`, JSON.stringify(again) === JSON.stringify(plan));

        // 运动学：路径点必须在舞台内且有界（弹射链按段检查）
        for (const path of plan.paths) {
            const segs = path.kind === 'bounce' ? path.chain : [path];
            for (const seg of segs) {
                for (const p of [0, 0.25, 0.5, 0.75, 1]) {
                    const pt = pathPoint(seg, p, plan.element);
                    ok(`路径有界 ${tag}`, Number.isFinite(pt.x) && Number.isFinite(pt.y) && pt.alpha >= 0 && pt.alpha <= 1);
                }
            }
        }

        // 穹顶散落：扇形序号互不相同（否则目标共线时弹道叠成一根），且落点偏移必须归零
        const domes = plan.paths.filter(p => p.kind === 'dome');
        if (domes.length > 1) {
            ok(`散落扇形互异 ${tag}`, new Set(domes.map(p => p.fan)).size === domes.length);
            const end = pathPoint(domes[0], 1, plan.element);
            ok(`扇形落点收敛 ${tag}`, Math.hypot(end.x - domes[0].to.x, end.y - domes[0].to.y) < 1e-6);
        }
    }
}

ok('456 组合覆盖', total >= 456, `实际 ${total}`);
ok('主动技能覆盖 8 类', catSeen.size === 8 && !catSeen.has('counter'), [...catSeen].join(','));
ok('5 元素全覆盖', elSeen.size === 5, [...elSeen].join(','));
ok('三个位格都出现', rankSeen.has('领域') && rankSeen.has('法则') && rankSeen.has('权柄'), [...rankSeen].join(','));

/* ── 1b. counter 大类只在被动 / 装备载体产生（主动技能没有 counterDmg 操作），单独验证 ── */
{
    const r = resolveElements({ elements: 'Ⅳ土 Ⅳ土 Ⅳ土 Ⅳ土', carrier: 'passive', coreFunction: '功能', rarity: '史诗' });
    const plan = buildCastPlan(r, { actorId: 'a1', round: 1, from, targets, stage });
    const lastOps = r.effectChain.at(-1).ops.map(o => o.op + ':' + o.id).join(',');
    ok('被动载体可产生 counter', plan.category === 'counter' || plan.aux.includes('counter'), `主=${plan.category} 辅=${plan.aux} ops=${lastOps}`);
    ok('9 类至此全部可达', catSeen.size === 8 && (plan.category === 'counter' || plan.aux.includes('counter')));
}

/* ── 2. 同一组合不同等级：形态层不变，差异只在量级层 ── */
{
    const mk = (lv) => resolveElements({ elements: `Ⅲ风 ${ROMAN[lv]}水 ${ROMAN[lv]}水`, carrier: 'attack', coreFunction: '伤害', targetMode: '3名敌方' });
    const a = buildCastPlan(mk(1), { actorId: 'a1', round: 1, from, targets, stage });
    const b = buildCastPlan(mk(6), { actorId: 'a1', round: 1, from, targets, stage });
    ok('等级不影响形态', a.element === b.element && a.category === b.category
        && JSON.stringify(a.aux) === JSON.stringify(b.aux) && a.paths.length === b.paths.length);
    ok('等级影响量级', a.levelSum !== b.levelSum && a.particleCount <= b.particleCount && a.bodySize <= b.bodySize);
}

/* ── 3. ops → 大类映射覆盖 ── */
{
    const cases = [
        [{ op: 'damage', id: 'x' }, 'damage'],
        [{ op: 'damage', id: 'elem-followup' }, 'pursuit'],
        [{ op: 'execute', id: 'elem-execute' }, 'damage'],
        [{ op: 'dot', id: 'elem-burn', element: '火' }, 'damage'],
        [{ op: 'dot', id: 'elem-curse', element: '冥' }, 'curse'],
        [{ op: 'heal', id: 'h' }, 'heal'],
        [{ op: 'healOverTime', id: 'r' }, 'heal'],
        [{ op: 'cleanse', id: 'c' }, 'heal'],
        [{ op: 'shield', id: 's' }, 'guard'],
        [{ op: 'bounce', id: 'b' }, 'pursuit'],
        [{ op: 'control', id: 'k' }, 'control'],
        [{ op: 'status', id: 'ch', chill: true }, 'control'],
        [{ op: 'debuff', id: 'd' }, 'weaken'],
        [{ op: 'mark', id: 'm' }, 'curse'],
        [{ op: 'buff', id: 'ct', counterDmg: 1 }, 'counter'],
        [{ op: 'buff', id: 'th', thornsPct: 1 }, 'guard'],
        [{ op: 'buff', id: 'ev', mods: { eva: 1 } }, 'mobility'],
        [{ op: 'zone', id: 'z' }, 'control'],
        [{ op: 'resource', id: 'rs' }, 'heal'],
    ];
    const { categoryOfOp } = await import('../ui/cast_fx.js');
    for (const [op, want] of cases) ok(`ops 映射 ${op.op}/${op.id}`, categoryOfOp(op) === want, `得到 ${categoryOfOp(op)}`);
    ok('未知 op 返回 null', categoryOfOp({ op: 'nope' }) === null);
}

/* ── 4. 动作技能基础词条 → 大类 ── */
{
    const { categoryOfBaseEntry } = await import('../ui/cast_fx.js');
    ok('基础词条 预攻', categoryOfBaseEntry('Ⅲ预攻') === 'guard');
    ok('基础词条 援护', categoryOfBaseEntry('Ⅰ援护') === 'guard');
    ok('基础词条 治疗', categoryOfBaseEntry('Ⅵ治疗') === 'heal');
    ok('基础词条 迅捷', categoryOfBaseEntry('Ⅱ迅捷') === 'mobility');
    ok('基础词条 招架', categoryOfBaseEntry('Ⅳ招架') === 'guard');
}

/* ── 5. drawCast 用假 ctx 跑一遍，确认不抛错且不读 DOM ── */
{
    const calls = { fillRect: 0, stroke: 0, fill: 0, arc: 0 };
    const g = new Proxy({}, {
        get(_, k) {
            if (k === 'createRadialGradient') return () => ({ addColorStop() {} });
            if (k in calls) return (...a) => { calls[k]++; };
            if (k === 'beginPath' || k === 'closePath' || k === 'moveTo' || k === 'lineTo' || k === 'quadraticCurveTo'
                || k === 'save' || k === 'restore' || k === 'translate' || k === 'rotate' || k === 'ellipse') return () => {};
            return undefined;
        },
        set() { return true; },
    });
    const samples = [
        ['Ⅲ风 Ⅲ水 Ⅲ水', 'attack', '伤害', '稀有', null],
        ['Ⅳ水 Ⅳ水 Ⅳ水 Ⅳ水', 'action', '控制', '史诗', null],
        ['Ⅴ火 Ⅴ火 Ⅴ火 Ⅴ火 Ⅴ火', 'action', '伤害', '传说', '法则'],
        ['Ⅵ冥 Ⅵ冥 Ⅵ冥 Ⅵ冥 Ⅵ冥 Ⅵ冥', 'action', '减益', '神话', '权柄'],
    ];
    for (const [elements, carrier, coreFunction, rarity, promotion] of samples) {
        const r = resolveElements({ elements, carrier, coreFunction, rarity, promotion, targetMode: '全体敌方' });
        const plan = buildCastPlan(r, { actorId: 'a1', round: 2, from, targets, stage });
        for (const t of [0, 0.06, 0.2, 0.4, 0.62, 0.7, 0.85, 1]) {
            for (const light of [false, true]) {
                try { drawCast(g, plan, t, { light }); ok(`drawCast ${elements} t=${t} light=${light}`, true); }
                catch (err) { ok(`drawCast ${elements} t=${t} light=${light}`, false, err.message); }
            }
        }
    }
    ok('drawCast 确实画了东西', calls.fillRect + calls.stroke + calls.fill + calls.arc > 0);
}

/* ── 6. 源码不得有按卡牌下标的硬编码分支（先剥注释，只查代码） ── */
{
    const { readFileSync } = await import('node:fs');
    const raw = readFileSync(new URL('../ui/cast_fx.js', import.meta.url), 'utf8');
    const src = raw
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:])\/\/.*$/gm, '$1');
    ok('无 shadowBlur', !/shadowBlur/.test(src));
    ok('无 Math.random', !/Math\.random/.test(src));
    ok('无 performance.now', !/performance\.now/.test(src));
    ok('无 document/window', !/\bdocument\b|\bwindow\b/.test(src));
    ok('无下标硬编码分支', !/\bk\s*===\s*\d+/.test(src) && !/\bindex\s*===\s*\d+/.test(src));
    // 像素基元：低分辨率层上不允许矢量描边（抗锯齿线放大后破坏像素感）。
    ok('无矢量描边', !/g\.stroke\(|g\.strokeStyle|\.beginPath\(|\.arc\(/.test(src));
    ok('有像素基元', /function pixDisc/.test(src) && /function pixRing/.test(src)
        && /function pixLine/.test(src) && /function pixPoly/.test(src) && /function pixEllipse/.test(src));
}

console.log(`\ncast_fx 测试：${pass} 通过 / ${fail} 失败（组合覆盖 ${total}，含位格 ${withRank}）`);
if (bad.length) { console.log('失败项：'); bad.slice(0, 30).forEach(b => console.log('  - ' + b)); }
process.exit(fail ? 1 : 0);
