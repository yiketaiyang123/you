/**
 * ui/combat_page.js — 战斗页（v2.0）
 * ============================================================================
 * 三屏，对应原型 docs/战斗系统_v5.html 的 prep / btl / char：
 *
 *   准备  左：敌方阵列（当前房间的敌人，可增删）  中：本轮指令  右：我方状态
 *   战斗  上：双方阵列（血条实时掉）              中：战报流    下：指令区
 *   结束  战报全文 + 「写入正文」（进注入队列，玩家可见零变化）
 *
 * 与原型的关系：布局、信息层级、配色语义照搬；**配牌卡池那层没搬**——
 * 它需要引擎支持「一轮 3 回合统一编排」，现在引擎是逐回合推进。
 * 指令区一次提交一组 orders（引擎已支持数组），配牌层将来可以直接接在这个口子上。
 *
 * 所有数值来自 core/combat_link.js，UI 不自己算，避免「面板显示 138，实际判定 142」。
 */

const T = {
    prep: 'prep', btl: 'btl', end: 'end',
};

let view = T.prep;          // 当前屏
let target = '';            // 选中目标 id
let note = '';              // 一行提示
let lastReport = '';        // 收战后的战报

function esc(c, x) { return (c && c.esc) ? c.esc(x) : String(x == null ? '' : x); }
function pct(cur, max) {
    const m = Number(max) || 0;
    if (!m) return 0;
    return Math.max(0, Math.min(100, Math.round((Number(cur) || 0) / m * 100)));
}

/* ---------------------------------------------------------------- 渲染 */

export function renderCombat(c, hostEl) {
    const host = hostEl || null;
    const st = c.combat.state();

    if (!st) {
        view = T.prep;
        const html = prepScreen(c);
        if (host) host.innerHTML = html;
        return html;
    }
    if (st.over) {
        view = T.end;
        const html = endScreen(c, st);
        if (host) host.innerHTML = html;
        return html;
    }
    view = T.btl;
    const html = battleScreen(c, st);
    if (host) host.innerHTML = html;
    return html;
}

/* ---------------------------------------------------------------- 准备屏 */

function prepScreen(c) {
    const room = safe(() => c.combat.room(), null);
    const hero = safe(() => c.combat.hero(), null);
    const hostiles = (room && room.hostiles) || [];

    const foeCards = hostiles.length
        ? hostiles.map((h, i) => `
        <label class="wx-btl-foe">
          <input type="checkbox" data-wx-foe="${i}" checked>
          <span class="wx-btl-foe-n">${esc(c, h.name || '敌人')}</span>
          <span class="wx-btl-foe-lv">${esc(c, h.level_info || '')}${h.count > 1 ? ' ×' + h.count : ''}</span>
        </label>`).join('')
        : '<p class="wx-btl-empty">当前房间没有登记敌人。可在右侧手动添加。</p>';

    const hp = hero ? hero.hp : null;

    return `
<div class="wx-btl">
  <div class="wx-btl-hd">
    <span class="wx-btl-loc">${esc(c, (room && room.name) || '未知场所')}</span>
    <span class="wx-btl-rule">每回合 1 次行动 · 双方按先攻交替</span>
  </div>

  <div class="wx-btl-body">
    <section class="wx-btl-col">
      <h4>敌方阵列 <em>勾选参战</em></h4>
      <div class="wx-btl-foes">${foeCards}</div>
      <div class="wx-btl-add">
        <input type="text" data-wx-add name="" placeholder="敌人名" class="wx-btl-in">
        <input type="number" data-wx-add-lv value="3" min="1" max="25" class="wx-btl-in wx-btl-lv">
        <button type="button" class="wx-btl-btn" data-wx-add-go>添加</button>
      </div>
    </section>

    <section class="wx-btl-col wx-btl-mid">
      <h4>本轮打法</h4>
      <p class="wx-btl-hint">开战后逐回合推进，指令区每回合可换目标与招式。</p>
      <div class="wx-btl-start">
        <button type="button" class="wx-btl-go" data-wx-start>⚔ 开战</button>
      </div>
      ${note ? `<p class="wx-btl-note">${esc(c, note)}</p>` : ''}
    </section>

    <section class="wx-btl-col">
      <h4>我方状态</h4>
      ${hero ? `
      <div class="wx-btl-hero">
        <div class="wx-btl-hero-n">${esc(c, hero.name)} <span>${esc(c, 'Lv' + hero.level)}</span></div>
        <div class="wx-btl-res">
          ${resRow('HP', hero.hp, 'hp')}
          ${resRow('MP', hero.mp, 'mp')}
          ${resRow('SP', hero.sp, 'sp')}
        </div>
        <dl class="wx-btl-attr">
          <div><dt>攻击</dt><dd>${hero.atk}</dd></div>
          <div><dt>防御</dt><dd>${hero.def}</dd></div>
          <div><dt>命中</dt><dd>${hero.hit >= 0 ? '+' + hero.hit : hero.hit}</dd></div>
        </dl>
      </div>` : '<p class="wx-btl-empty">读不到角色数据。</p>'}
    </section>
  </div>
</div>`;
}

/* ---------------------------------------------------------------- 战斗屏 */

function battleScreen(c, st) {
    const allies = st.allies.map(f => fighterCard(c, f, true)).join('');
    const foes = st.enemies.map(f => fighterCard(c, f, false)).join('');
    const last = st.lines.slice(-14).join('\n');

    return `
<div class="wx-btl">
  <div class="wx-btl-hd">
    <span class="wx-btl-loc">${esc(c, st.name)}</span>
    <span class="wx-btl-round">第 ${Math.max(1, st.round)} 回合</span>
  </div>

  <div class="wx-btl-arena">
    <div class="wx-btl-side"><span class="wx-btl-side-h">我方</span>${allies}</div>
    <div class="wx-btl-side wx-btl-side-e"><span class="wx-btl-side-h">敌方</span>${foes}</div>
  </div>

  <pre class="wx-btl-log">${esc(c, last || '（等待第一回合）')}</pre>

  <div class="wx-btl-cmd">
    <div class="wx-btl-tg">
      <span>目标</span>
      ${st.enemies.filter(f => f.alive).map(f => `
        <button type="button" class="wx-btl-tgt${target === f.id ? ' on' : ''}" data-wx-target="${esc(c, f.id)}">${esc(c, f.name)}</button>
      `).join('') || '<em>无</em>'}
    </div>
    <div class="wx-btl-btns">
      <button type="button" class="wx-btl-act" data-wx-act="attack">普通攻击</button>
      <button type="button" class="wx-btl-act" data-wx-act="defend">防御</button>
      <button type="button" class="wx-btl-act" data-wx-act="flee">逃跑</button>
      <button type="button" class="wx-btl-act wx-btl-auto" data-wx-act="auto">自动打完</button>
    </div>
  </div>
</div>`;
}

function fighterCard(c, f, mine) {
    const hp = f.hp;
    const dead = !f.alive;
    return `
    <div class="wx-btl-card${dead ? ' dead' : ''}${mine ? ' mine' : ''}">
      <div class="wx-btl-card-n">${esc(c, f.name)}</div>
      <div class="wx-btl-bar"><i style="width:${pct(hp.cur, hp.max)}%"></i></div>
      <div class="wx-btl-card-hp">${dead ? '已倒' : hp.cur + ' / ' + hp.max}</div>
    </div>`;
}

/* ---------------------------------------------------------------- 结束屏 */

function endScreen(c, st) {
    const text = lastReport || safe(() => c.combat.preview(), '');
    return `
<div class="wx-btl">
  <div class="wx-btl-hd">
    <span class="wx-btl-loc">${esc(c, st.outcome || '战斗结束')}</span>
    <span class="wx-btl-round">用时 ${st.round} 回合</span>
  </div>
  <pre class="wx-btl-log wx-btl-final">${esc(c, text)}</pre>
  <div class="wx-btl-cmd">
    <p class="wx-btl-hint">战报会贴在你下一条消息后面，交由正文 AI 展开叙事。</p>
    <div class="wx-btl-btns">
      <button type="button" class="wx-btl-act wx-btl-go" data-wx-commit>写入正文</button>
      <button type="button" class="wx-btl-act" data-wx-discard>丢弃</button>
    </div>
  </div>
</div>`;
}

function resRow(label, pool, key) {
    if (!pool || !pool.max) return '';
    return `<div class="wx-btl-resrow" data-k="${key}">
      <span>${label}</span>
      <div class="wx-btl-bar"><i style="width:${pct(pool.cur, pool.max)}%"></i></div>
      <b>${pool.cur}/${pool.max}</b>
    </div>`;
}

/* ---------------------------------------------------------------- 交互 */

export function bindCombat(c, rootEl) {
    if (!rootEl) return () => {};
    const onClick = (e) => {
        const t = e.target.closest('[data-wx-start],[data-wx-act],[data-wx-target],[data-wx-commit],[data-wx-discard],[data-wx-add-go]');
        if (!t) return;
        const act = t.getAttribute('data-wx-act');
        if (t.hasAttribute('data-wx-start')) return doStart(c, rootEl);
        if (t.hasAttribute('data-wx-target')) {
            target = t.getAttribute('data-wx-target');
            return repaint(c, rootEl);
        }
        if (act === 'auto') return doAuto(c, rootEl);
        if (act) return doAct(c, rootEl, act);
        if (t.hasAttribute('data-wx-commit')) return doCommit(c, rootEl);
        if (t.hasAttribute('data-wx-discard')) return doDiscard(c, rootEl);
        if (t.hasAttribute('data-wx-add-go')) return doAdd(c, rootEl);
    };
    rootEl.addEventListener('click', onClick);
    return () => rootEl.removeEventListener('click', onClick);
}

function repaint(c, rootEl) {
    renderCombat(c, rootEl);
    // 重建后需要重挂：由 shell 统一负责，这里只负责结构
}

function doStart(c, rootEl) {
    const picks = Array.from(rootEl.querySelectorAll('[data-wx-foe]'))
        .filter(x => x.checked)
        .map(x => Number(x.getAttribute('data-wx-foe')));
    const room = safe(() => c.combat.room(), null);
    const hostiles = (room && room.hostiles) || [];
    let enemies = picks.map(i => hostiles[i]).filter(Boolean).map(h => ({
        name: h.name, level: parseLv(h.level_info),
    }));

    if (!enemies.length) {
        note = '至少选一个敌人。';
        return repaint(c, rootEl);
    }
    const r = c.combat.start({ enemies, name: (room && room.name) ? room.name + ' · 遭遇' : '遭遇战' });
    if (!r.ok) { note = '开战失败：' + (r.reason || '未知'); return repaint(c, rootEl); }
    target = r.state.enemies[0] ? r.state.enemies[0].id : '';
    note = '';
    repaint(c, rootEl);
}

function doAdd(c, rootEl) {
    const nameEl = rootEl.querySelector('[data-wx-add]');
    const lvEl = rootEl.querySelector('[data-wx-add-lv]');
    const name = (nameEl && nameEl.value || '').trim();
    if (!name) return;
    // 手动添加只加进「本轮参战」，不写回地图
    const box = rootEl.querySelector('.wx-btl-foes');
    if (!box) return;
    const idx = box.querySelectorAll('[data-wx-foe]').length;
    const lab = document.createElement('label');
    lab.className = 'wx-btl-foe';
    lab.innerHTML = `<input type="checkbox" data-wx-foe="${idx}" checked>
      <span class="wx-btl-foe-n">${esc(c, name)}</span>
      <span class="wx-btl-foe-lv">Lv${Number(lvEl && lvEl.value) || 1}</span>`;
    lab.setAttribute('data-wx-manual', '1');
    lab.setAttribute('data-lv', String(Number(lvEl && lvEl.value) || 1));
    box.appendChild(lab);
    if (nameEl) nameEl.value = '';
}

function doAct(c, rootEl, kind) {
    const orders = [{ actorId: heroId(c), targetId: target, kind }];
    const r = c.combat.act(orders);
    if (!r.ok) note = r.reason || '';
    repaint(c, rootEl);
}

function doAuto(c, rootEl) {
    let guard = 0;
    while (c.combat.state() && !c.combat.state().over && guard++ < 30) {
        c.combat.act([{ actorId: heroId(c), targetId: target, kind: 'attack' }]);
    }
    repaint(c, rootEl);
}

function doCommit(c, rootEl) {
    const r = c.combat.finish();
    lastReport = r.report || '';
    if (r.queued) note = '战报已入队，发送消息时贴在末尾。';
    target = '';
    // 回到准备屏
    renderCombat(c, rootEl);
}

function doDiscard(c, rootEl) {
    c.combat.abort();
    lastReport = '';
    note = '';
    target = '';
    renderCombat(c, rootEl);
}

function heroId(c) {
    const st = c.combat.state();
    if (!st || !st.allies.length) return 'hero';
    return st.allies[0].id;
}

function parseLv(s) {
    const m = String(s || '').match(/(\d+)/);
    return m ? Number(m[1]) : 1;
}

function safe(fn, dflt) {
    try { const v = fn(); return v == null ? dflt : v; } catch (e) { return dflt; }
}

export function refreshCombat(c, hostEl) { return renderCombat(c, hostEl); }
export function teardownCombat() { view = T.prep; target = ''; note = ''; lastReport = ''; }
export function getCombatView() { return view; }

export default { renderCombat, bindCombat, refreshCombat, teardownCombat, getCombatView };
