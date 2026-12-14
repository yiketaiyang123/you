/**
 * ui/battle_v7_page.js — 真实战斗页（v7）
 * ============================================================================
 * 数据来自 ctx.combatV7（core/combat_link.js → src/combat-v7.js）。
 * 视觉 CSS 直接从已定稿的 battle_v7.html 抽出来，在 Shadow DOM 内隔离，避免
 * 污染插件其他页面。此页只负责显示和把点击交给引擎；伤害/命中/状态都由引擎算。
 */

import { BATTLE_V7_CSS } from './battle_v7_style.js';

const V7_EXTRA_CSS = `
  :host{display:flex;flex-direction:column;height:100%;min-height:620px;color:#e8dfcc;background:#0f0d0a;
    --bg:#0f0d0a;--panel:#1b1712;--panel2:#241e17;--line:#332a20;--line2:#42382a;
    --ink:#e8dfcc;--sub:#9a8e78;--dim:#6f6555;--gold:#c9a227;--gold2:#e6c65c;--golddim:#8a6a24;
    --hp:#8fbf77;--mp:#7ba7d4;--sp:#c9a227;--bad:#c0503f;
    --f-head:Georgia,"Songti SC","Noto Serif SC","Source Han Serif SC",serif;
    --f-ui:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif}
  #app{flex:1 1 auto;height:auto;min-height:0;display:flex;flex-direction:column;background:radial-gradient(1000px 560px at 50% -12%,#2b2419 0%,transparent 68%),#0f0d0a;color:var(--ink);font-family:var(--f-ui)}
  #v7-root{display:flex;flex-direction:column;height:100%;min-height:0;flex:1 1 auto}
  .stage{height:calc(100% - 46px)}
  .prep,.btl{height:100%}
  .r-log{white-space:pre-wrap;max-height:38vh;overflow:auto}
  .chip.cur{outline:1px solid rgba(230,198,92,.85);box-shadow:0 0 0 2px rgba(201,162,39,.2)}
  .chip.dead{opacity:.35}
  .chip.ff{outline:1px dashed rgba(192,80,63,.9)}
  .chip.pick{cursor:crosshair;box-shadow:0 0 0 2px rgba(230,198,92,.55),0 0 16px rgba(201,162,39,.25)}
  .v7c.on{outline:1px solid #f0d98d}
  .dock-empty,.cl-dim{font-size:10px;color:#8f846f}
  @media (max-width:860px){ .btl{height:100%!important;min-height:0;padding-bottom:8px} .fieldlog{max-height:35%;overflow:auto} }
`;

let host = null;
let shadow = null;
let ctx = null;
let unbind = null;
let U = fresh();

function fresh() {
    return {
        screen: 'prep',       // prep | btl | end
        battleSeed: '',
        testAutoOpened: false,
        tab: 'atk',
        sel: null,
        cards: [],
        logPinned: true,
        aiTimer: null,
        finishTimer: null,
        finished: false,
        result: null,
        lastError: '',
    };
}
function esc(x) {
    return String(x == null ? '' : x)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function num(v, d = 0) { const n = Number(v); return Number.isFinite(n) ? n : d; }
function stNow() {
    try { return ctx && ctx.combatV7 ? ctx.combatV7.state() : null; } catch (_) { return null; }
}
function heroOf(st) {
    return st && (st.allies || []).find(f => f && f.id === 'hero') || (st && st.allies && st.allies[0]) || null;
}
function activeOf(st) {
    return st && (st.allies || []).concat(st.enemies || []).find(f => f && f.id === st.activeId) || null;
}
function orderIds(st) {
    return (st && Array.isArray(st.order) ? st.order : []).map(x => typeof x === 'string' ? x : (x && x.id) || '').filter(Boolean);
}
function pct(cur, max) { return max > 0 ? Math.max(0, Math.min(100, Math.round(num(cur) / num(max) * 100))) : 0; }
function roman(n) { return ['', 'Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ', 'Ⅶ', 'Ⅷ', 'Ⅸ'][Math.max(0, Math.min(9, Math.round(num(n, 1))))] || String(n); }
function ecOf(id) {
    const palette = ['201,162,39', '150,125,205', '120,168,196', '196,160,100', '140,184,148', '198,124,144'];
    let h = 0;
    for (const ch of String(id || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return palette[h % palette.length];
}
function qcOf(card) {
    return card && card.quality === '神话' ? '220,180,90'
        : card && card.quality === '传说' ? '205,150,80'
            : card && card.quality === '史诗' ? '170,120,210'
                : card && card.quality === '稀有' ? '110,160,210'
                    : '201,162,39';
}
function statusText(f) {
    return (f.status || []).map(s => `${esc(s.name || s.id)}${s.turns ? '·' + s.turns : ''}`).join(' · ');
}
function statusChips(f) {
    return (f.status || []).map(s => `<span class="bf" style="--bc:${s.color || '150,160,130'}">${esc(s.name || s.id)}${s.lv ? roman(s.lv) : ''}${s.turns ? '·' + s.turns : ''}</span>`).join('');
}
function chipHTML(f, st) {
    const isFoe = f.side === 'enemy';
    const active = st && st.activeId === f.id;
    const focus = st && st.focusFire === f.id;
    const mode = U.sel && U.sel.card && U.sel.card.targetMode;
    const pick = !!(U.sel && ((mode === 'enemy' && isFoe) || (mode === 'ally' && !isFoe) || (mode === 'twoEnemies' && isFoe) || (mode === 'threeEnemies' && isFoe)));
    const buffs = statusChips(f);
    return `<div class="chip ${isFoe ? 'e' : 'a'}${f.alive ? '' : ' dead'}${active ? ' cur' : ''}${focus ? ' ff' : ''}${pick ? ' pick' : ''}" data-chip data-id="${esc(f.id)}" style="--ec:${ecOf(f.id)}">
      <span class="pos">${f.pos}</span>
      <div class="av"><span>${esc((f.name || '?').slice(0, 1))}</span></div>
      <div class="c-m">
        <div class="c-n"><b>${esc(f.name)}</b><em>${isFoe ? 'Lv' + f.level : 'Lv' + f.level}</em></div>
        <div class="c-hp"><div class="bar hp"><i style="width:${pct(f.hp.cur, f.hp.max)}%"></i></div><span class="num">${Math.max(0, Math.round(f.hp.cur))}</span></div>
        <div class="c-sub">${buffs}${f.shield > 0 ? `<span class="c-res">盾 ${Math.round(f.shield)}</span>` : ''}</div>
      </div>
      <span class="no">${st && st.order ? Math.max(0, orderIds(st).indexOf(f.id) + 1) : ''}</span>
    </div>`;
}
function cardHTML(card, i) {
    const isAtk = card.kind === 'atk' || card.basic;
    const on = U.sel && U.sel.index === i;
    const cost = card.cost && card.cost.mp ? `MP ${card.cost.mp}` : (card.cost && card.cost.sp ? `SP ${card.cost.sp}` : '—');
    const cd = card.cd > 0 ? `CD ${card.cd}` : (card.uses > 0 ? `×${card.uses}` : '');
    const desc = card.effectText || card.desc || (card.power > 0 ? `威力 ${card.power}` : (card.heal > 0 ? `回复 ${card.heal}` : ''));
    return `<button type="button" class="v7c${on ? ' on' : ''}" data-card data-i="${i}" style="--qc:${qcOf(card)}">
      <span class="v7c-cost"><b>${esc(cost)}</b>槽</span>
      <span class="v7c-type ${isAtk ? 'atk' : 'act'}">${isAtk ? '攻击' : '动作'}</span>
      ${cd ? `<span class="v7c-cd">${esc(cd)}</span>` : ''}
      <span class="v7c-sig">${esc((card.attr || (isAtk ? '攻' : '动')).slice(0, 1))}</span>
      <b class="v7c-nm">${esc(card.name)}</b>
      <span class="v7c-desc">${esc(desc).slice(0, 88)}</span>
      <span class="v7c-ft"><em>${esc(card.quality || '')}</em><i>${card.power > 0 ? '威力 ' + card.power : (card.targetMode === 'self' ? '自身' : '')}</i></span>
    </button>`;
}
function prepHTML(st, sig) {
    let allies = st ? st.allies : [];
    if (!st) {
        try {
            const h = (ctx.combatV7 && ctx.combatV7.hero && ctx.combatV7.hero())
                || (ctx.combat && ctx.combat.hero && ctx.combat.hero())
                || null;
            const p = (ctx.combatV7 && ctx.combatV7.party && ctx.combatV7.party()) || [];
            allies = (h ? [h] : []).concat(Array.isArray(p) ? p : []);
        } catch (_) { allies = []; }
    }
    const foes = st ? st.enemies : ((sig && sig.enemies) || []);
    const foeHtml = foes.map((f, i) => `<div class="foe" style="--ec:${ecOf(f.id || f.name)}">
      <span class="foe-ord">${i + 1}</span>
      <div class="foe-av">${esc((f.name || '?').slice(0, 1))}</div>
      <div class="foe-m"><div class="foe-n"><b>${esc(f.name)}</b><span>Lv${f.level || 1}</span></div>
        <div class="foe-hp"><div class="bar hp"><i style="width:100%"></i></div><em>${f.hp && f.hp.max ? f.hp.max : (f.hp || '?')}</em></div></div>
      <span class="foe-tg">${f.level >= 8 ? '极高' : f.level >= 6 ? '高' : '中'}</span>
    </div>`).join('');
    const team = allies.map((f, i) => `<div class="tm" style="--ec:${ecOf(f.id)}">
      <span class="tm-ord">${i + 1}</span><div class="tm-av">${esc((f.name || '?').slice(0, 1))}</div>
      <div class="tm-m"><div class="tm-n"><b>${esc(f.name)}</b><span>Lv${f.level}</span></div>
      <div class="tm-hp"><div class="bar hp"><i style="width:${pct(f.hp.cur, f.hp.max)}%"></i></div><em>${Math.round(f.hp.cur)}/${f.hp.max}</em></div></div>
    </div>`).join('');
    const skills = (allies[0] && allies[0].skills || []).map((s, i) => `<div class="dpsrow"><i>${i + 1}</i><b>${esc(s.name || s.n || '技能')}</b><span>${esc(s.type || (s.slotCost === 'action' ? '动作' : '攻击'))}</span></div>`).join('');
    return `<section class="scr on" data-s="prep"><div class="prep">
      <div class="prep-hd"><div class="rd"><b>${st ? (st.round || 1) : 1}</b><span>轮</span></div>
        <div class="loc"><b>${esc((st && st.name) || '遭遇战')}</b><span>${foes.length} 名敌方单位 · 全技能入场</span></div>
        <div class="rule">每回合 <b>1 攻 + 1 动</b> · 无轮数上限 · 一方全灭为止</div></div>
      <div class="prep-body">
        <aside class="col col-foes"><div class="ph"><b>敌方</b><span>${foes.length} 单位</span></div><div class="foes">${foeHtml || '<p class="cl-dim">没有敌人</p>'}</div></aside>
        <main class="col col-plan"><div class="ph"><b>交战简报</b><span>点开始后进入实时交战</span></div>
          <div class="deploy"><div class="dp-sec"><div class="dp-lb">规则</div>
            <ul class="dp-note"><li>每单位 1 攻击槽 + 1 动作槽，两槽用完自动轮下一位。</li>
            <li>点牌 → 点目标；群体牌点牌即释放。</li>
            <li>点敌方头像可设集火；队友自动按集火选择目标。</li>
            <li>先攻每回合重掷；一方全灭结束。</li></ul></div>
            <div class="dp-sec"><div class="dp-lb">我方技能</div><div class="dp-skills">${skills || '<div class="cl-dim">技能读取中</div>'}</div></div></div>
        </main>
        <aside class="col col-team"><div class="ph"><b>我方</b><span>${allies.length} 人</span></div><div class="team">${team || '<p class="cl-dim">角色快照未就绪</p>'}</div></aside>
      </div>
      <div class="prep-ft"><div class="hint">${st ? '战斗已建档，点击进入交战' : '点击进入交战后开始实时战斗'}</div>
        <button class="btn-ghost" data-v7="back">返回</button>
        <button class="btn-main" data-v7="start">进入交战</button></div>
    </div></section>`;
}
function battleHTML(st) {
    const foes = (st.enemies || []).filter(f => f.alive);
    const allies = (st.allies || []).filter(f => f.alive);
    const cur = activeOf(st);
    const hero = heroOf(st);
    const isHero = !!(cur && hero && cur.id === hero.id);
    const cards = U.cards || [];
    const pool = cards.filter(c => U.tab === 'atk' ? (c.kind === 'atk' || c.basic) : c.kind !== 'atk');
    const log = (st.lines || []).slice(-18).map(x => `<div class="flrow">${esc(x)}</div>`).join('');
    const axis = (st.order || []).map((raw, i) => {
        const f = typeof raw === 'string'
            ? (st.allies || []).concat(st.enemies || []).find(x => x.id === raw)
            : raw;
        if (!f) return '';
        return `<div class="axv ${f.side === 'ally' ? 'axa' : 'axf'}${f.id === st.activeId ? ' cur' : ''}${f.alive ? '' : ' dead'}" style="--ec:${ecOf(f.id)}"><span class="side">${f.side === 'ally' ? '友' : '敌'}</span><div class="f">${esc(f.name.slice(0, 1))}<em>${i + 1}</em></div><span class="nm">${esc(f.name)}</span></div>`;
    }).join('');
    const statuses = allies.map(f => (f.status || []).map(s => `<span class="stchip" style="--bc:${s.color || '150,160,130'}"><i>${esc(f.name.slice(0, 1))}</i>${esc(s.name || s.id)}${s.lv ? roman(s.lv) : ''}<em>·${s.turns || ''}</em></span>`).join('')).join('');
    return `<section class="scr on" data-s="btl"><div class="btl">
      <div class="line line-foe"><div class="line-hd"><b>敌方</b></div><div class="chips">${foes.map(f => chipHTML(f, st)).join('') || '<span class="chips-empty">敌方已全灭</span>'}</div></div>
      <div class="mid"><aside class="axis"><div class="axis-hd">行动</div><div class="axis-vp"><div class="axl">${axis}</div></div></aside>
        <div class="field" id="field"><div class="scene snow"></div><div class="place-mark">${esc(st.name || '战场')}</div><div class="beam"></div><div class="glowfloor"></div><div class="horizon"></div><div class="grd"></div>
          <div class="arena"><div class="lane"><div class="cast">${U.sel ? '<b>' + esc(U.sel.card.name) + '</b><span>点目标释放</span>' : '<b>' + esc(cur ? cur.name : '—') + '</b><span>' + (isHero ? '你的行动' : 'AI 行动中') + '</span>'}</div></div></div>
          <div class="turn-flag"><b id="tfRound">第 ${st.round} 回合</b><span>${cur ? esc(cur.name) + (isHero ? ' · 你的行动' : ' · AI') : '结算中'}</span></div>
          <div class="place-tag">${esc(st.name || '战 场')}</div><div class="vig"></div>
        </div><div class="fieldlog" id="fieldLog">${log || '<div class="flrow">等待行动</div>'}</div>
      </div>
      <div class="line line-ally"><div class="line-hd"><b>我方</b></div><div class="chips">${allies.map(f => chipHTML(f, st)).join('') || '<span class="chips-empty">我方已全灭</span>'}</div></div>
      <div class="statusbar" id="statusBar">${statuses || '<span class="sb-empty">我方身上没有状态</span>'}</div>
      <div class="dock on" id="dock"><div class="dock-hd"><div class="dock-tabs"><button class="${U.tab === 'atk' ? 'on' : ''}" data-tab="atk">攻击技能</button><button class="${U.tab === 'act' ? 'on' : ''}" data-tab="act">动作技能</button></div><span class="dock-tip">${U.sel ? '点目标释放' : '点牌 → 点目标'}</span></div>
        <div class="dock-wrap"><div class="dock-pool" id="dockPool">${pool.length ? pool.map(c => cardHTML(c, U.cards.indexOf(c))).join('') : '<span class="dock-empty">这一槽没有可用的牌</span>'}</div><button class="dock-nav l" data-nav="-1">‹</button><button class="dock-nav r" data-nav="1">›</button></div>
      </div>
      <div class="ctrl"><div class="ctrl-grp"><button class="on">1×</button></div>
        <button class="ctrl-btn" data-v7="skip">跳过本回合</button>
        <button class="ctrl-btn" data-v7="auto">自动战斗</button>
        <div class="ctrl-prog"><span>${st.over ? '已结束' : isHero ? '轮到你' : 'AI 行动中…'}</span></div>
        <button class="ctrl-btn" data-v7="finish">结束/收战</button></div>
    </div></section>`;
}
function resultHTML() {
    const r = U.result || {};
    return `<section class="scr on" data-s="end"><div class="result on"><div class="rbox">
      <div class="r-hd"><b>${r.win ? '胜利' : '战斗结束'}</b><span>${esc(r.outcome || '')}</span></div>
      <pre class="r-log">${esc(r.report || '没有战报')}</pre>
      <div class="r-ft"><button class="btn-ghost" data-v7="again">回到简报</button><button class="btn-main" data-v7="close">关闭</button></div>
    </div></div></section>`;
}
function shellHTML(st, sig) {
    let body;
    if (U.screen === 'end' && U.result) body = resultHTML();
    else if (U.screen === 'btl' && st && !st.over) body = battleHTML(st);
    else body = prepHTML(st, sig);
    return `<div id="app"><header class="tools"><div class="brand"><i></i>交战 · v7</div>
      <div class="seg"><button class="${U.screen === 'prep' ? 'on' : ''}" data-v7="prep">简报</button><button class="${U.screen === 'btl' ? 'on' : ''}" data-v7="btl">交战</button></div>
      <div class="spacer"></div><span class="tool-btn">${st ? '第 ' + st.round + ' 回合' : '待战'}</span></header>
      <div class="stage">${body}</div></div>`;
}
function paint() {
    if (!shadow) return;
    const st = stNow();
    // 已经有旧种子后才算「换了一场」；第一次拿到状态不要覆盖 start 刚切的屏幕。
    if (st && U.battleSeed && st.seed !== U.battleSeed) {
        U.screen = 'prep';
        U.sel = null;
        U.result = null;
        U.finished = false;
        U.testAutoOpened = false;
    }
    if (st && !U.battleSeed) U.battleSeed = st.seed;
    if (st && st.test && !U.testAutoOpened) {
        U.testAutoOpened = true;
        U.screen = 'btl';
    }
    if (st && !st.over && U.screen === 'end') {
        U.screen = 'prep';
        U.result = null;
        U.finished = false;
    }
    if (st && !st.over) {
        try { U.cards = ctx.combatV7.cards() || []; } catch (_) { U.cards = []; }
    } else {
        U.cards = [];
    }
    const sig = ctx && ctx.combatV7 ? (() => { try { return ctx.combatV7.signal(); } catch (_) { return null; } })() : null;
    if (U.screen === 'btl' && (!st || st.over)) {
        if (st && st.over) scheduleFinish();
    }
    const root = shadow.querySelector('#v7-root');
    const html = shellHTML(st, sig);
    if (root) root.innerHTML = html;
    else shadow.innerHTML = `<style>${BATTLE_V7_CSS}${V7_EXTRA_CSS}</style><div id="v7-root">${html}</div>`;
    if (U.aiTimer) { clearTimeout(U.aiTimer); U.aiTimer = null; }
    if (U.screen === 'btl' && st && !st.over) scheduleAI();
}
function toast(msg, type) {
    try { ctx && ctx.toast ? ctx.toast(msg, type || 'info') : console.info(msg); } catch (_) { /* noop */ }
}
function setCardTargets(st, card) {
    if (!card) return [];
    if (card.targetMode === 'self') return [heroOf(st)?.id, card];
    if (card.targetMode === 'allEnemies' || card.targetMode === 'allAllies' || card.targetMode === 'environment') return [];
    return null;
}
function playSelected(targetId) {
    const st = stNow();
    if (!st || !U.sel) return;
    const card = U.sel.card;
    const mode = card.targetMode;
    const targets = (mode === 'enemy' || mode === 'ally') ? [targetId] : [];
    if ((mode === 'enemy' || mode === 'ally') && !targetId) { toast('请选择目标'); return; }
    const r = (() => {
        try { return ctx.combatV7.play(card, targets); } catch (e) { toast('出牌失败：' + String(e && e.message || e), 'err'); return null; }
    })();
    if (!r) return;
    if (!r.ok) { toast('无法出牌：' + (r.reason || '未知'), 'err'); paint(); return; }
    U.sel = null;
    if (st.over) scheduleFinish();
    paint();
}
function start() {
    const st = stNow();
    if (st) { U.screen = 'btl'; paint(); return; }
    const r = ctx.combatV7.startFromSignal();
    if (!r.ok) { toast('无法进入交战：' + (r.reason || '未知'), 'err'); paint(); return; }
    U.screen = 'btl'; paint();
}
function doFinish() {
    if (U.finished) return;
    U.finished = true;
    let r;
    try { r = ctx.combatV7.finish(); } catch (e) {
        U.finished = false;
        toast('收战失败：' + String(e && e.message || e), 'err');
        return;
    }
    if (!r || !r.ok) { toast('收战失败：' + (r && r.reason || '未知'), 'err'); U.finished = false; return; }
    U.result = { report: r.report || '', outcome: r.outcome || '', win: /敌方全灭|胜利/.test(r.outcome || '') && !/我方全灭|失败|败/.test(r.outcome || ''), auto: r.auto || null };
    U.screen = 'end';
    U.sel = null;
    paint();
}
function scheduleFinish() {
    if (U.finished || U.finishTimer) return;
    U.finishTimer = setTimeout(() => { U.finishTimer = null; doFinish(); }, 650);
}
function scheduleAI() {
    const st = stNow();
    if (!st || st.over || U.screen !== 'btl') return;
    const hero = heroOf(st);
    const active = activeOf(st);
    if (!active) return;
    if (hero && hero.id === active.id) return;
    if (U.aiTimer) clearTimeout(U.aiTimer);
    U.aiTimer = setTimeout(() => {
        U.aiTimer = null;
        const s = stNow();
        if (!s || s.over) { if (s && s.over) scheduleFinish(); return; }
        const h = heroOf(s);
        const a = activeOf(s);
        if (!a || (h && h.id === a.id)) { paint(); return; }
        const r = ctx.combatV7.stepAI();
        if (!r.ok) { paint(); return; }
        paint();
    }, 420);
}
function onClick(ev) {
    const t = ev.target && ev.target.closest ? ev.target.closest('[data-v7],[data-card],[data-chip],[data-tab],[data-nav]') : null;
    if (!t) return;
    const st = stNow();
    if (t.hasAttribute('data-tab')) { U.tab = t.getAttribute('data-tab') === 'act' ? 'act' : 'atk'; U.sel = null; paint(); return; }
    if (t.hasAttribute('data-nav')) {
        const pool = shadow.querySelector('#dockPool');
        if (pool) pool.scrollBy({ left: Number(t.getAttribute('data-nav')) * 180, behavior: 'smooth' });
        return;
    }
    if (t.hasAttribute('data-v7')) {
        const k = t.getAttribute('data-v7');
        if (k === 'start') return start();
        if (k === 'prep') { U.screen = 'prep'; U.sel = null; paint(); return; }
        if (k === 'btl') { if (st) { U.screen = 'btl'; paint(); } else start(); return; }
        if (k === 'skip') { if (st) { ctx.combatV7.skip(); paint(); } return; }
        if (k === 'auto') {
            if (!st) return;
            const r = ctx.combatV7.auto();
            if (r.ok) { if (stNow() && stNow().over) scheduleFinish(); else paint(); }
            return;
        }
        if (k === 'finish') return doFinish();
        if (k === 'again') { U.screen = 'prep'; U.result = null; U.finished = false; paint(); return; }
        if (k === 'close') { try { ctx.closePanel?.(); } catch (_) { /* noop */ } return; }
        if (k === 'back') { U.screen = 'prep'; paint(); return; }
    }
    if (t.hasAttribute('data-card')) {
        const i = Number(t.getAttribute('data-i'));
        const card = U.cards[i];
        if (!card) return;
        if (!st || st.over) return;
        if (!heroOf(st) || !activeOf(st) || activeOf(st).id !== heroOf(st).id) {
            toast('现在是 AI 行动，轮到你时再出牌', 'warn');
            return;
        }
        U.sel = { card, index: i };
        if (card.targetMode === 'self') {
            const h = heroOf(st);
            if (h) { const r = ctx.combatV7.play(card, [h.id]); if (!r.ok) toast('无法出牌：' + (r.reason || ''), 'err'); U.sel = null; }
        } else if (card.targetMode === 'allEnemies' || card.targetMode === 'allAllies' || card.targetMode === 'environment') {
            const r = ctx.combatV7.play(card, []);
            if (!r.ok) toast('无法出牌：' + (r.reason || ''), 'err');
            U.sel = null;
        }
        paint();
        return;
    }
    if (t.hasAttribute('data-chip')) {
        const id = t.getAttribute('data-id');
        const f = st && (st.allies || []).concat(st.enemies || []).find(x => x.id === id);
        if (!f) return;
        if (U.sel) {
            const mode = U.sel.card.targetMode;
            if (mode === 'enemy' || mode === 'ally' || mode === 'twoEnemies' || mode === 'threeEnemies') {
                if (mode === 'twoEnemies' || mode === 'threeEnemies') {
                    const r = ctx.combatV7.play(U.sel.card, []);
                    if (!r.ok) toast('无法出牌：' + (r.reason || ''), 'err');
                    U.sel = null;
                } else playSelected(id);
                paint();
            }
            return;
        }
        if (f.side === 'enemy') { try { ctx.combatV7.focus(id); } catch (_) { /* noop */ } paint(); }
    }
}
function ensureShadow(el) {
    if (!el) return null;
    if (shadow && host === el) return shadow;
    host = el;
    host.innerHTML = '';
    shadow = host.shadowRoot || host.attachShadow({ mode: 'open' });
    if (unbind) { try { unbind(); } catch (_) { /* noop */ } unbind = null; }
    shadow.addEventListener('click', onClick);
    unbind = () => { try { shadow.removeEventListener('click', onClick); } catch (_) { /* noop */ } };
    return shadow;
}
export function renderCombat(c, hostEl) {
    ctx = c;
    if (!ensureShadow(hostEl)) return '';
    if (!U.screen || (U.screen === 'end' && !U.result)) U.screen = 'prep';
    paint();
    return shadow ? shadow.innerHTML : '';
}
export function bindCombat(c, hostEl) {
    ctx = c;
    ensureShadow(hostEl);
    return () => {
        if (U.aiTimer) clearTimeout(U.aiTimer);
        if (U.finishTimer) clearTimeout(U.finishTimer);
        U.aiTimer = null; U.finishTimer = null;
        if (unbind) { try { unbind(); } catch (_) { /* noop */ } unbind = null; }
    };
}
export function refreshCombat(c, hostEl) {
    ctx = c;
    if (hostEl && host !== hostEl) ensureShadow(hostEl);
    paint();
    return shadow ? shadow.innerHTML : '';
}
export function teardownCombat() {
    if (U.aiTimer) clearTimeout(U.aiTimer);
    if (U.finishTimer) clearTimeout(U.finishTimer);
    if (unbind) { try { unbind(); } catch (_) { /* noop */ } unbind = null; }
    shadow = null; host = null; ctx = null; U = fresh();
}
export default { renderCombat, bindCombat, refreshCombat, teardownCombat };
