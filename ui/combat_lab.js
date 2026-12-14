/**
 * ui/combat_lab.js — 战斗词条测试台
 * ============================================================================
 * 从设置页入口打开，不依赖正文 AI / BATTLE_SIGNAL / MVU。
 * 可以：
 *   - 选任意词条、任意 1–6 级，挂到自己 / 目标 / 测试牌
 *   - 添加/删除敌人，调整等级和属性
 *   - 自己攻击、自己动作、敌人行动、推一轮、重置
 *   - 一键逐条探测全部 61 条词条
 * 结果只显示在弹窗内，不写存档、不注入聊天。
 */

import C, {
    createBattle, createFighter, playCard, skipTurn, currentFighter,
    findFighter, allFighters, report,
} from '../src/combat-v7.js';
import { LEXICON, LEXICON_BY_ID, valueAt } from '../src/lexicon_data.js';

const $ = (root, sel) => root && root.querySelector ? root.querySelector(sel) : null;
const $$ = (root, sel) => root && root.querySelectorAll ? Array.from(root.querySelectorAll(sel)) : [];

const LAB = {
    root: null,
    actorLex: [],
    targetLex: [],
    cardLex: [],
    enemies: [],
    targetIndex: 0,
    targetMode: 'enemy',
    st: null,
    log: [],
};

function esc(ctx, s) {
    if (ctx && typeof ctx.esc === 'function') return ctx.esc(s);
    return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function makeEnemy(i) {
    return {
        name: '木桩 ' + (i + 1),
        level: 5,
        hpMax: 10000,
        atk: 80,
        def: 100,
        hit: 5,
        eva: 0,
        attrs: { str: 30, agi: 30, con: 30, int: 30, spi: 30 },
    };
}
function resetAll() {
    LAB.actorLex = [];
    LAB.targetLex = [];
    LAB.cardLex = [];
    LAB.enemies = [makeEnemy(0)];
    LAB.targetIndex = 0;
    LAB.targetMode = 'enemy';
    LAB.log = [];
    buildBattle();
}
function resetLab() {
    const keepActor = LAB.actorLex.slice();
    const keepTarget = LAB.targetLex.slice();
    const keepCard = LAB.cardLex.slice();
    resetAll();
    LAB.actorLex = keepActor;
    LAB.targetLex = keepTarget;
    LAB.cardLex = keepCard;
    buildBattle();
}
function makeUnit(name, side, lex, cfg, pos) {
    return createFighter({
        id: side === 'ally' ? 'lab-ally' : 'lab-enemy-' + pos,
        name,
        side,
        pos,
        level: cfg.level,
        attrs: cfg.attrs || { str: 50, agi: 50, con: 50, int: 50, spi: 50 },
        hp: { max: cfg.hpMax || 10000 },
        mp: { max: cfg.mpMax || 5000 },
        sp: { max: cfg.spMax || 5000 },
        atk: cfg.atk || 100,
        def: cfg.def || 100,
        hit: cfg.hit == null ? 10 : cfg.hit,
        eva: cfg.eva == null ? 0 : cfg.eva,
        lex,
    });
}
function buildBattle() {
    const ally = makeUnit('测试者', 'ally', LAB.actorLex, {
        level: 6, hpMax: 20000, atk: 150, def: 150, hit: 15, eva: 5,
        attrs: { str: 60, agi: 60, con: 60, int: 60, spi: 60 },
    }, 1);
    // 协同/援护需要同侧另一个单位；测试台给一个只带协同词条的辅助友军。
    const helperLex = LAB.actorLex.filter(x => {
        const e = LEXICON_BY_ID.get(x.id);
        return e && e.hook === 'assist';
    });
    const allies = helperLex.length
        ? [ally, makeUnit('协同测试友军', 'ally', helperLex, {
            level: 5, hpMax: 5000, atk: 80, def: 80, hit: 5, eva: 0,
            attrs: { str: 30, agi: 30, con: 30, int: 30, spi: 30 },
        }, 2)]
        : [ally];
    const enemies = LAB.enemies.map((e, i) => makeUnit(e.name, 'enemy', LAB.targetLex, {
        level: e.level, hpMax: e.hpMax, atk: e.atk, def: e.def, hit: e.hit, eva: e.eva, attrs: e.attrs,
    }, i + 1));
    LAB.st = createBattle({ seed: 'lab-' + Date.now(), allies, enemies });
    forceActive(LAB.st, ally.id);
    LAB.log = ['测试开始 · 我方 ' + allies.length + ' 人 / 敌方 ' + enemies.length + ' 人'];
}
function forceActive(st, id) {
    const f = findFighter(st, id);
    if (!f) return;
    let idx = st.order.findIndex(x => x.id === id);
    if (idx < 0) { st.order.unshift(f); idx = 0; }
    st.order = st.order.filter(x => x.id !== id || x === f);
    st.turnIndex = idx;
    st.activeId = id;
    st.phase = 'turn';
}
function activeActor() {
    return LAB.st ? currentFighter(LAB.st) : null;
}
function currentTarget() {
    if (!LAB.st) return null;
    return (LAB.st.enemies || [])[LAB.targetIndex] || null;
}
function chips(list, side) {
    return (list || []).map((x, i) => {
        const e = LEXICON_BY_ID.get(x.id);
        return `<button type="button" class="cl-chip" data-cl="del" data-side="${side}" data-i="${i}" title="点击移除">${esc(null, e ? e.name : x.id)} <b>${x.lv}</b> ×</button>`;
    }).join('') || '<span class="cl-dim">未添加</span>';
}
function optionList() {
    return LEXICON.map(e => `<option value="${esc(null, e.id)}">${esc(null, e.name)} [${e.lvMin}-${e.lvMax}]</option>`).join('');
}
function levelOptions() {
    return [1, 2, 3, 4, 5, 6].map(n => `<option value="${n}">${n} 级</option>`).join('');
}
function renderBody() {
    const st = LAB.st;
    const a = st ? st.allies[0] : null;
    const t = currentTarget();
    const status = st ? allFighters(st).map(f => `<div class="cl-statline"><b>${esc(null, f.name)}</b> HP ${f.hp.cur}/${f.hp.max} · 盾 ${f.shield} · 槽 ${f.slots.attack ? '攻已用' : '攻可用'} / ${f.slots.action ? '动已用' : '动可用'}${f.status.length ? ' · ' + f.status.map(s => `${esc(null, s.name || s.id)}${s.turns || ''}`).join(' / ') : ''}</div>`).join('') : '';
    const events = st ? (st.events || []).slice(-10).map(e => `<div class="cl-ev"><span>${esc(null, e.kind)}</span> ${esc(null, e.actor || '')}${e.target ? ' → ' + esc(null, e.target) : ''} ${esc(null, e.skill || '')} <b>${e.value != null ? e.value : ''}</b></div>`).join('') : '';
    const lines = st ? report(st).split('\n').slice(-24).join('\n') : '尚未开始';
    const enemyOpts = LAB.enemies.map((e, i) => `<option value="${i}"${i === LAB.targetIndex ? ' selected' : ''}>${esc(null, e.name)} Lv${e.level}</option>`).join('');
    return `<div class="cl-root">
      <div class="cl-note">这是一个本地测试台：不会发信号、不会读取聊天、不会写 MVU。词条挂上后点执行，结果只在这里显示。</div>
      <div class="cl-grid">
        <section class="cl-card">
          <h4>测试者</h4>
          <div class="cl-kv"><span>HP</span><b>${a ? a.hp.cur + ' / ' + a.hp.max : '—'}</b><span>攻/防</span><b>${a ? a.atk + ' / ' + a.def : '—'}</b></div>
          <div class="cl-label">持有词条</div>
          <div class="cl-chips">${chips(LAB.actorLex, 'actor')}</div>
        </section>
        <section class="cl-card">
          <h4>目标 / 敌人</h4>
          <div class="cl-row">
            <select id="cl-target">${enemyOpts}</select>
            <button type="button" class="wx-btn sm" data-cl="enemyAdd">加木桩</button>
            <button type="button" class="wx-btn danger sm" data-cl="enemyDel">删当前</button>
          </div>
          <div class="cl-kv"><span>当前目标</span><b>${t ? esc(null, t.name) + ' HP ' + t.hp.cur + '/' + t.hp.max : '无'}</b></div>
          <div class="cl-label">敌方持有词条（应用到所有木桩）</div>
          <div class="cl-chips">${chips(LAB.targetLex, 'target')}</div>
        </section>
      </div>

      <section class="cl-card">
        <h4>词条库 · 自由组装</h4>
        <div class="cl-row">
          <select id="cl-entry">${optionList()}</select>
          <select id="cl-lv">${levelOptions()}</select>
          <button type="button" class="wx-btn sm" data-cl="addActor">加到自己</button>
          <button type="button" class="wx-btn sm" data-cl="addTarget">加到目标</button>
          <button type="button" class="wx-btn sm" data-cl="addCard">加到测试牌</button>
        </div>
        <div class="cl-label">测试牌词条（点执行时使用）</div>
        <div class="cl-chips">${chips(LAB.cardLex, 'card')}</div>
        <div class="cl-row">
          <select id="cl-targetmode">
            <option value="enemy"${LAB.targetMode === 'enemy' ? ' selected' : ''}>单体敌方</option>
            <option value="allEnemies"${LAB.targetMode === 'allEnemies' ? ' selected' : ''}>全体敌方</option>
            <option value="ally"${LAB.targetMode === 'ally' ? ' selected' : ''}>单体友方</option>
            <option value="self"${LAB.targetMode === 'self' ? ' selected' : ''}>自身</option>
          </select>
          <button type="button" class="wx-btn sm" data-cl="probe">逐条探测当前词条</button>
          <button type="button" class="wx-btn sm" data-cl="probeAll">全部 61 条自检</button>
        </div>
      </section>

      <div class="cl-actions">
        <button type="button" class="wx-btn primary sm" data-cl="attack">自己普攻</button>
        <button type="button" class="wx-btn sm" data-cl="action">自己动作</button>
        <button type="button" class="wx-btn sm" data-cl="enemyAct">敌人行动</button>
        <button type="button" class="wx-btn sm" data-cl="round">推一轮</button>
        <button type="button" class="wx-btn danger sm" data-cl="reset">重置测试</button>
      </div>

      <div class="cl-status">${status}</div>
      <div class="cl-label">最近事件</div>
      <div class="cl-events">${events || '<span class="cl-dim">还没有事件</span>'}</div>
      <div class="cl-label">战报 / 自检结果</div>
      <pre class="cl-log">${esc(null, LAB.log.join('\n') || lines)}</pre>
    </div>`;
}
function paint() {
    if (!LAB.root) return;
    LAB.root.innerHTML = renderBody();
}
function parseSide(side) {
    if (side === 'actor') return LAB.actorLex;
    if (side === 'target') return LAB.targetLex;
    return LAB.cardLex;
}
function addEntry(side) {
    const root = LAB.root;
    const id = $('#cl-entry', root)?.value;
    const lv = Number($('#cl-lv', root)?.value) || 1;
    if (!id) return;
    const e = LEXICON_BY_ID.get(id);
    if (!e) return;
    if (lv < e.lvMin || lv > e.lvMax) {
        LAB.log.push(`[拒绝] ${e.name} 的可用等级是 ${e.lvMin}–${e.lvMax}`);
        paint(); return;
    }
    const list = parseSide(side);
    // 同一名词条不重复挂；同名词条换级
    const old = list.find(x => x.id === id);
    if (old) old.lv = lv;
    else list.push({ id, lv });
    LAB.log.push(`[加入] ${e.name} ${lv}级 → ${side === 'actor' ? '自己' : side === 'target' ? '目标' : '测试牌'}`);
    buildBattle();
    paint();
}
function removeEntry(side, i) {
    const list = parseSide(side);
    if (list[i]) list.splice(i, 1);
    buildBattle();
    paint();
}
function appendResult(label, result) {
    const st = LAB.st;
    LAB.log.push('--- ' + label + ' ---');
    if (result && result.ok === false) LAB.log.push('未执行：' + (result.reason || '未知'));
    if (st) LAB.log.push(...st.lines.slice(-8));
    paint();
}
function playerAttack() {
    if (!LAB.st) buildBattle();
    if (LAB.st.over) { LAB.log.push('战斗已结束 · 点重置'); paint(); return; }
    const a = LAB.st.allies[0];
    forceActive(LAB.st, a.id);
    const t = currentTarget();
    if (!t) { LAB.log.push('没有目标'); paint(); return; }
    const r = playCard(LAB.st, a, {
        name: '测试普攻', kind: 'atk', power: 200, pct: 1, target: 'enemy',
        lex: LAB.cardLex.slice(),
    }, [t.id]);
    appendResult('自己普攻', r);
}
function playerAction() {
    if (!LAB.st) buildBattle();
    if (LAB.st.over) { LAB.log.push('战斗已结束 · 点重置'); paint(); return; }
    const a = LAB.st.allies[0];
    forceActive(LAB.st, a.id);
    const t = LAB.targetMode === 'self' ? a : (LAB.targetMode === 'ally' ? a : currentTarget());
    if (!t) { LAB.log.push('没有目标'); paint(); return; }
    const r = playCard(LAB.st, a, {
        name: '测试动作', kind: 'act', target: LAB.targetMode,
        lex: LAB.cardLex.slice(),
    }, [t.id]);
    appendResult('自己动作', r);
}
function enemyAct() {
    if (!LAB.st) buildBattle();
    const t = currentTarget();
    if (!t) return;
    forceActive(LAB.st, t.id);
    const a = LAB.st.allies[0];
    const r = playCard(LAB.st, t, { name: '敌人攻击', kind: 'atk', power: 120, pct: 1, target: 'enemy' }, [a.id]);
    appendResult('敌人行动', r);
}
function nextRound() {
    if (!LAB.st) buildBattle();
    if (LAB.st.over) { LAB.log.push('战斗已结束 · 点重置'); paint(); return; }
    // 把当前行动者剩余槽跳掉，直到整轮结束；最多 12 个行动
    let guard = 0;
    const r0 = LAB.st.round;
    while (!LAB.st.over && LAB.st.round === r0 && guard++ < 20) skipTurn(LAB.st);
    LAB.log.push('--- 推一轮 ---');
    LAB.log.push(...LAB.st.lines.slice(-10));
    paint();
}
function probeOne(entry, lv) {
    const e = LEXICON_BY_ID.get(entry.id || entry);
    if (!e) return false;
    const level = Math.max(e.lvMin, Math.min(e.lvMax, Number(lv) || e.lvMin));
    const a = makeUnit('探测者', 'ally', [], {
        level: 6, hpMax: 20000, atk: 150, def: 150, hit: 20, eva: 5,
        attrs: { str: 100, agi: 100, con: 100, int: 100, spi: 100 },
    }, 1);
    const b = makeUnit('探测目标', 'enemy', [], {
        level: 5, hpMax: 20000, atk: 80, def: 100, hit: 5, eva: 0,
        attrs: { str: 100, agi: 100, con: 0, int: 100, spi: 100 },
    }, 1);
    const extra = [];
    // 防守/负面放目标；其他放自己
    const onTarget = ['guard_shield', 'guard_heal', 'disrupt_attack', 'suppress_both',
        'interrupt_action', 'dot_pct', 'check_down', 'hit_down', 'eva_down', 'resist_down',
        'counter', 'thorns', 'block', 'deflect'].includes(e.hook);
    if (onTarget) b.lex.push({ id: e.id, lv: level }); else a.lex.push({ id: e.id, lv: level });
    // 拒潮/汲川/断江要保证对抗成功，才能看到挡下/打断
    if (['guard_shield', 'guard_heal', 'disrupt_attack', 'suppress_both', 'interrupt_action'].includes(e.hook)) {
        // 词条表用 per 表示精神，引擎五维是 spi；写错键对抗就只靠掷骰
        b.attrs[e.attr === 'per' ? 'spi' : e.attr] = 1000;
    }
    if (e.hook === 'assist') {
        const helper = makeUnit('协同友军', 'ally', [{ id: e.id, lv: level }], {
            level: 5, hpMax: 5000, atk: 80, def: 80, hit: 5, eva: 0,
            attrs: { str: 30, agi: 30, con: 30, int: 30, spi: 30 },
        }, 2);
        extra.push(helper);
    }
    if (e.hook === 'cover') {
        const guardian = makeUnit('援护友军', 'enemy', [{ id: e.id, lv: level }], {
            level: 5, hpMax: 5000, atk: 80, def: 80, hit: 5, eva: 0,
            attrs: { str: 30, agi: 30, con: 30, int: 30, spi: 30 },
        }, 2);
        extra.push(guardian);
    }
    const st = createBattle({
        seed: 'probe-' + e.id + '-' + level,
        allies: [a].concat(extra.filter(x => x.side === 'ally')),
        enemies: [b].concat(extra.filter(x => x.side === 'enemy')),
    });
    st.allies[0].hp.cur = Math.max(1, Math.floor(st.allies[0].hp.max * 0.6));
    forceActive(st, a.id);
    let card;
    if (['heal', 'shield'].includes(e.hook)) card = { name: '探测术', kind: 'act', target: 'self', lex: [{ id: e.id, lv: level }] };
    else if (e.hook === 'interrupt_action') card = { name: '探测动作', kind: 'act', target: 'enemy', lex: [{ id: 'CHECKDOWN_STR', lv: 3 }] };
    else if (['dot_pct', 'check_down', 'hit_down', 'eva_down', 'resist_down'].includes(e.hook)) card = { name: '探测攻击', kind: 'atk', power: 200, pct: 1, target: 'enemy', lex: [{ id: e.id, lv: level }] };
    else card = { name: '探测攻击', kind: 'atk', power: 200, pct: 1, target: 'enemy', lex: [{ id: e.id, lv: level }] };
    const r = playCard(st, a, card, [b.id]);
    LAB.log.push(`[自检] ${e.name} ${level}级 · ${r.ok ? '已执行' : '未执行(' + r.reason + ')'} · 事件 ${st.events.length}`);
    if (st.lines.length) LAB.log.push('  ' + st.lines.slice(-3).join('\n  '));
    return true;
}
function probeCurrent() {
    const id = $('#cl-entry', LAB.root)?.value;
    const lv = Number($('#cl-lv', LAB.root)?.value) || 1;
    if (!id) return;
    probeOne(id, lv);
    paint();
}
function probeAll() {
    let n = 0, fail = 0;
    LEXICON.forEach(e => {
        try { probeOne(e, e.lvMax); n++; } catch (_) { fail++; LAB.log.push('[自检失败] ' + e.name); }
    });
    LAB.log.push(`[自检汇总] ${n} / ${LEXICON.length} 条已执行，异常 ${fail}`);
    paint();
}
function bind() {
    if (!LAB.root) return;
    LAB.root.addEventListener('click', (ev) => {
        const t = ev.target && ev.target.closest ? ev.target.closest('[data-cl]') : null;
        if (!t) return;
        const k = t.getAttribute('data-cl');
        if (k === 'del') { removeEntry(t.getAttribute('data-side'), Number(t.getAttribute('data-i'))); return; }
        if (k === 'addActor') return addEntry('actor');
        if (k === 'addTarget') return addEntry('target');
        if (k === 'addCard') return addEntry('card');
        if (k === 'enemyAdd') {
            LAB.enemies.push(makeEnemy(LAB.enemies.length));
            buildBattle(); paint(); return;
        }
        if (k === 'enemyDel') {
            if (LAB.enemies.length <= 1) { LAB.log.push('至少保留一个敌人'); paint(); return; }
            LAB.enemies.splice(LAB.targetIndex, 1);
            LAB.targetIndex = Math.max(0, Math.min(LAB.targetIndex, LAB.enemies.length - 1));
            buildBattle(); paint(); return;
        }
        if (k === 'attack') return playerAttack();
        if (k === 'action') return playerAction();
        if (k === 'enemyAct') return enemyAct();
        if (k === 'round') return nextRound();
        if (k === 'probe') return probeCurrent();
        if (k === 'probeAll') return probeAll();
        if (k === 'reset') {
            const keepActor = LAB.actorLex.slice();
            const keepTarget = LAB.targetLex.slice();
            const keepCard = LAB.cardLex.slice();
            resetLab();
            LAB.actorLex = keepActor; LAB.targetLex = keepTarget; LAB.cardLex = keepCard;
            buildBattle(); paint(); return;
        }
    });
    LAB.root.addEventListener('change', (ev) => {
        const id = ev.target && ev.target.id;
        if (id === 'cl-target') { LAB.targetIndex = Number(ev.target.value) || 0; buildBattle(); paint(); }
        if (id === 'cl-targetmode') { LAB.targetMode = ev.target.value; paint(); }
    });
}
export function openCombatLab(ctx) {
    LAB.root = null;
    LAB.actorLex = [];
    LAB.targetLex = [];
    LAB.cardLex = [];
    LAB.enemies = [makeEnemy(0)];
    LAB.targetIndex = 0;
    LAB.targetMode = 'enemy';
    LAB.log = [];
    buildBattle();
    const { ov } = ctx.openModal({
        title: '战斗测试台 · 61 条词条',
        bodyHtml: '<div id="cl-mount"></div>',
        buttons: [{ label: '关闭', cls: '' }],
        onOpen: (root) => {
            LAB.root = root.querySelector('#cl-mount');
            paint();
            bind();
        },
    });
    return ov;
}
export default { openCombatLab };
