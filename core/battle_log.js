/**
 * core/battle_log.js — 战斗记录（插件页的历史，最多 20 条）
 * ============================================================================
 * 与「对战界面」是两件事：
 *   对战界面 = 打的时候用，只在需要战斗时从正文末尾的按钮调起；
 *   战斗记录 = 打完之后留档，给玩家回看「上次怎么赢的」。
 * 所以这份记录是**只读**的，写入时机只有收战（finishBattle）。
 *
 * 存的是「结算面板」需要的全部字段：胜负、用时、四人统计、每人 HP/MP/SP 终值、
 * 敌方存活、经验与战利品、以及那份战报原文（与注入正文的是同一份）。
 */
let rt = { getScope: null, read: null, write: null };
let cache = null;
const KEY = 'battle_log';
export const MAX_RECORDS = 20;

export function installBattleLog(deps = {}) {
    rt.getScope = typeof deps.getScope === 'function' ? deps.getScope : null;
    rt.read = typeof deps.read === 'function' ? deps.read : null;
    rt.write = typeof deps.write === 'function' ? deps.write : null;
    return { ok: !!(rt.getScope && rt.read && rt.write) };
}

function scope() {
    try { return rt.getScope ? String(rt.getScope() || '') : ''; } catch (_) { return ''; }
}

export async function loadBattleRecords() {
    try {
        const v = rt.read ? await rt.read(scope(), KEY, null) : null;
        cache = Array.isArray(v) ? v.slice(0, MAX_RECORDS) : [];
    } catch (_) { cache = []; }
    return cache;
}

export function listBattleRecords() { return Array.isArray(cache) ? cache : []; }

/** 收战时写一条。超出上限丢最早的。 */
export async function pushBattleRecord(rec) {
    if (!rec || typeof rec !== 'object') return { ok: false, reason: 'bad-record' };
    const list = listBattleRecords().slice();
    list.unshift(rec);
    cache = list.slice(0, MAX_RECORDS);
    try { if (rt.write) await rt.write(scope(), KEY, cache); } catch (e) {
        return { ok: false, reason: String(e && e.message || e) };
    }
    return { ok: true, count: cache.length };
}

export async function clearBattleRecords() {
    cache = [];
    try { if (rt.write) await rt.write(scope(), KEY, []); } catch (_) { /* noop */ }
    return { ok: true };
}

/**
 * 从一场战斗对象里抽出记录（字段与结算面板一一对应）。
 * @param {object} st  Combat.buildEncounter 的产物
 * @param {object} meta { scene, report, exp, loot }
 */
export function recordOf(st, meta) {
    meta = meta || {};
    const allies = Array.isArray(st && st.allies) ? st.allies : [];
    const enemies = Array.isArray(st && st.enemies) ? st.enemies : [];
    const allyIds = {};
    allies.forEach(f => { allyIds[f.id] = 1; });

    let dealt = 0, taken = 0, healed = 0, heaviest = 0;
    (st && Array.isArray(st.events) ? st.events : []).forEach(e => {
        const v = Math.abs(Number(e && e.value) || 0);
        if (!v) return;
        if (e.kind === 'hit') {
            if (allyIds[e.actorId]) { dealt += v; if (v > heaviest) heaviest = v; }
            if (allyIds[e.targetId]) taken += v;
        } else if (e.kind === 'heal') {
            if (allyIds[e.actorId] || allyIds[e.targetId]) healed += v;
        }
    });

    const pools = allies.map(f => ({
        name: f.name,
        hp: { cur: Number(f.hp && f.hp.cur) || 0, max: Number(f.hp && f.hp.max) || 0 },
        mp: { cur: Number(f.mp && f.mp.cur) || 0, max: Number(f.mp && f.mp.max) || 0 },
        sp: { cur: Number(f.sp && f.sp.cur) || 0, max: Number(f.sp && f.sp.max) || 0 },
        down: !f.alive,
    }));

    const rounds = Math.max(1, Math.round(Number(st && (st.beat || st.round)) || 0) / Math.max(1, Number(st && st.beatsPerRound) || 3));

    return {
        id: 'b' + Date.now().toString(36),
        at: Date.now(),
        scene: String(meta.scene || ''),
        outcome: String((st && st.outcome) || ''),
        win: /敌方全灭|胜利|胜/.test(String((st && st.outcome) || '')) && !/我方全灭|败/.test(String((st && st.outcome) || '')),
        escaped: /撤离|脱离/.test(String((st && st.outcome) || '')),
        beats: Number(st && st.beat) || 0,
        rounds: Math.max(1, Math.round(rounds)),
        alive: pools.filter(p => !p.down).length,
        total: pools.length || 1,
        stats: { dealt, taken, healed, heaviest },
        pools,
        foes: enemies.filter(f => f.alive).map(f => f.name),
        exp: Number(meta.exp) || 0,
        loot: Array.isArray(meta.loot) ? meta.loot : [],
        report: String(meta.report || ''),
    };
}

export default {
    installBattleLog, loadBattleRecords, listBattleRecords,
    pushBattleRecord, clearBattleRecords, recordOf, MAX_RECORDS,
};
