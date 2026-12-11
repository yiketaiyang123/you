/**
 * ui/combat_page.js — 战斗页（v2.1 · 配牌卡池）
 * ============================================================================
 * 四屏，视觉与操作顺序对齐 docs/战斗系统_v5.html：
 *
 *   foe   敌情   房间敌人勾选 / 手动添加 → 建档
 *   plan  编排   3 击 ×（攻槽 + 动槽）+ 战术 + 技能卡池 + 「开始推演」
 *   btl   对战   行动轴 / 战场（翻牌 · 出牌名 · 伤害数字 · 箭头）/ 对战记录 / 控制条
 *   end   收战   战报全文 + 「写入正文」（进注入队列，玩家可见零变化）
 *
 * 为什么拆成 foe / plan 两屏，而不是 v5 那样并排三栏：插件面板最宽 430px，
 * 三栏并排必然挤成一条线（v5 自己在 860px 断点也会重排）。这里保的是同一套
 * 视觉语言（暗金战场、槽位、卡池、行动轴、翻牌）与同一套操作顺序，不硬抄栅格。
 *
 * 数据边界：所有数值来自 core/combat_link.js，UI 不自己算，避免「面板显示 138，
 * 实际判定 142」。配牌只是计划书——资源在出牌瞬间才扣，所以配牌不改任何角色数据。
 */

const T = { foe: 'foe', plan: 'plan', btl: 'btl', end: 'end' };

/** 对外暴露的三态（兼容 v2.0 的 getCombatView 契约）。 */
const PUBLIC_VIEW = { foe: 'prep', plan: 'prep', btl: 'btl', end: 'end' };

/** 单位识别色（rgba 三通道字符串，配合 style="--ec:..." 使用）。 */
const EC_PAL = ['214,140,110', '150,130,200', '120,168,196', '196,160,100', '140,184,148', '198,124,144'];

/** 卡牌识别色：攻槽偏红，动槽偏蓝。 */
const CARD_EC = { atk: '200,110,90', act: '110,150,200' };

/** 演出节奏（毫秒）。4× 只保留伤害数字，不放翻牌，避免糊成一片。 */
const SPD = { 1: 620, 2: 320, 4: 120 };

/** 战意补充指令的注入组（core/injector.js 的 GROUPS 之一）。 */
const EXTRA_GROUP = 'custom';

let U = fresh();

function fresh() {
    return {
        view: T.foe,
        deck: newDeck(),
        sel: null,              // { beat:0, slot:'attack' }
        filter: 'all',          // 卡池筛选 all | atk | act
        tactic: 'focus',
        extra: '',              // 自由战意，收战时随战报一起注入
        note: '',
        blogOpen: true,
        lastReport: '',
        speed: 1,
        busy: false,
        queued: false,          // 演出中又按了一下，等这一击演完补上
        token: 0,
        pool: [],               // 本次渲染用的卡池（已按 filter 过滤）
        check: null,            // validateDeck 结果
        picks: {},              // 敌情屏勾选：'r0' / 'm0' → bool（缺省 = 勾上）
        manual: [],             // 手动添加的敌人
    };
}

function newDeck() {
    const out = [];
    for (let i = 0; i < 3; i++) out.push({ attack: null, action: null });
    return out;
}

/* ================================================================ 小工具 */

function esc(c, x) { return (c && c.esc) ? c.esc(x) : String(x == null ? '' : x); }

function num(v, d) {
    const n = Number(v);
    return Number.isFinite(n) ? n : (d || 0);
}

function pct(cur, max) {
    const m = num(max);
    if (!m) return 0;
    return Math.max(0, Math.min(100, Math.round(num(cur) / m * 100)));
}

function safe(fn, dflt) {
    try {
        const v = fn();
        return v == null ? dflt : v;
    } catch (e) { return dflt; }
}

function parseLv(s) {
    const m = String(s || '').match(/(\d+)/);
    return m ? Number(m[1]) : 1;
}

function wait(ms) { return new Promise(r => setTimeout(r, Math.max(0, ms))); }

/** 单位识别色：同一个 id 永远同一个颜色，重绘不闪。 */
function ecOf(id) {
    const s = String(id || '');
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return EC_PAL[h % EC_PAL.length];
}

function cardEc(card) {
    return (card && card.kind === 'act') ? CARD_EC.act : CARD_EC.atk;
}

/* ---------------------------------------------------------------- 卡面文案 */

function cardSlot(card) { return card && card.kind === 'act' ? 'action' : 'attack'; }

function cardSlotLabel(card) { return cardSlot(card) === 'action' ? '动' : '攻'; }

function cardDesc(card) {
    if (!card) return '';
    // 卡里写了描述就用它；没写才退回机制文案
    let base = String(card.desc || '').trim();
    if (!base) {
        if (card.kind === 'defend') base = '减伤五成，挡到下次行动前';
        else if (card.kind === 'flee') base = '敏捷对抗，成功即撤离';
        else if (card.basic) base = '不耗资源，占攻槽';
        else if (num(card.heal) > 0) base = '治疗 ' + num(card.heal) + (num(card.mp) > 0 ? ' · MP ' + num(card.mp) : '');
        else if (num(card.power) > 0) base = '威力 ' + num(card.power) + (num(card.hits, 1) > 1 ? ' ×' + num(card.hits, 1) : '');
        else base = card.target === 'self' ? '自身增益' : '常规攻击';
    }
    // 特效也上卡面：光有描述、看不到「附带什么」，玩家没法判断这张牌值不值得占槽
    const eff = (card.effects || [])
        .map(e => (e && (e.name || e.text || e.id)) || '')
        .filter(Boolean);
    return eff.length ? base + ' ｜ ' + eff.join(' / ') : base;
}

function cardCost(card) {
    const bits = [];
    if (card && card.cost && num(card.cost.mp) > 0) bits.push('MP' + num(card.cost.mp));
    if (card && card.cost && num(card.cost.sp) > 0) bits.push('SP' + num(card.cost.sp));
    return bits.join('·') || '无耗';
}

function cardGlyph(card) {
    if (!card) return '·';
    if (card.glyph) return String(card.glyph);
    return String(card.name || '击').slice(0, 1);
}

function cdLabel(card) {
    if (!card) return '';
    if (num(card.uses) > 0) return '每场 ' + num(card.uses) + ' 次';
    if (num(card.cd) > 0) return 'CD ' + num(card.cd);
    return '';
}

/* ================================================================ 渲染入口 */

/**
 * 战斗记录（只读回顾）。
 * 用原生 <details>，不新增事件绑定：展开/折叠是浏览器行为，
 * 这样重绘（repaint）不会把展开态和事件处理器一起冲掉。
 */
function recordsHtml(c) {
    let list = [];
    try { list = c.battleRecords ? c.battleRecords() : []; } catch (_) { list = []; }
    if (!Array.isArray(list) || !list.length) return '';

    const pad = n => (Number(n) < 10 ? '0' : '') + Number(n);
    const rows = list.map(r => {
        const tag = r.win ? '胜' : (r.escaped ? '逃' : '败');
        const cls = r.win ? 'win' : (r.escaped ? 'run' : 'lose');
        const d = new Date(num(r.at) || Date.now());
        const date = (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
        const s = r.stats || {};
        const pools = (r.pools || []).map(p => {
            const bits = ['HP ' + num(p.hp && p.hp.cur) + '/' + num(p.hp && p.hp.max)];
            if (num(p.mp && p.mp.max) > 0) bits.push('MP ' + num(p.mp.cur) + '/' + num(p.mp.max));
            if (num(p.sp && p.sp.max) > 0) bits.push('SP ' + num(p.sp.cur) + '/' + num(p.sp.max));
            return `<div class="b2-rp${p.down ? ' down' : ''}"><b>${esc(c, p.name)}</b><span>${esc(c, bits.join('  '))}</span></div>`;
        }).join('');
        const loot = (r.loot || []).map(x => String((x && x.name) || '') + (num(x && x.qty, 1) > 1 ? ' ×' + num(x.qty, 1) : '')).filter(Boolean).join(' · ');
        const lines = String(r.report || '').split('\n').filter(Boolean).length;
        return `<details class="b2-rec ${cls}">
          <summary>
            <span class="b2-rtag">${tag}</span>
            <span class="b2-rname">${esc(c, r.scene || '战斗')}</span>
            <span class="b2-rmeta">${esc(c, date)} · ${num(r.rounds)} 轮 ${num(r.beats)} 击 · 存活 ${num(r.alive)}/${num(r.total)}</span>
          </summary>
          <div class="b2-rbody">
            <div class="b2-rline">${esc(c, r.outcome || '')}</div>
            <div class="b2-rstats">造成 ${num(s.dealt)} ｜ 承受 ${num(s.taken)} ｜ 治疗 ${num(s.healed)} ｜ 最重 ${num(s.heaviest)}</div>
            ${pools}
            ${num(r.exp) > 0 ? `<div class="b2-rline">获得经验 ${num(r.exp)}</div>` : ''}
            ${loot ? `<div class="b2-rline">物品 ${esc(c, loot)}</div>` : ''}
            <details class="b2-reclog"><summary>战报 ${lines} 行</summary><pre class="b2-log">${esc(c, r.report || '（没有战报）')}</pre></details>
          </div>
        </details>`;
    }).join('');

    return `<div class="b2-recs">
      <div class="b2-recshd"><b>战斗记录</b><span>共 ${list.length} 条 · 保留最近 20 条</span></div>
      ${rows}
    </div>`;
}

export function renderCombat(c, hostEl) {
    const host = hostEl || null;
    const st = safe(() => c.combat.state(), null);

    // 视图跟着状态走：没建档 → 敌情；已结束 → 收战；其余由 U.view 决定
    if (!st) {
        if (U.view === T.btl || U.view === T.plan || U.view === T.end) U.view = T.foe;
        U.deck = newDeck();
        U.sel = null;
        U.check = null;
    } else if (st.over) {
        U.view = T.end;
    } else if (U.view === T.foe || U.view === T.end) {
        U.view = T.plan;          // 外部直接 startBattle 了，接着编排
    }

    let html;
    if (U.view === T.foe) html = foeScreen(c);
    else if (U.view === T.end) html = endScreen(c, st);
    else if (U.view === T.btl) html = battleScreen(c, st);
    else html = planScreen(c, st);

    // 记录永远在最上面：这一屏的第一职责是「回看」，对战才是临时调起的
    html = recordsHtml(c) + html;

    if (host) host.innerHTML = html;
    return html;
}

function repaint(c, rootEl) {
    renderCombat(c, rootEl);
}

/* ================================================================ 共用件 */

function headHtml(c, box, title, sub, rule) {
    return `
  <div class="b2-hd">
    <div class="b2-rd"><b>${esc(c, box)}</b><span>轮</span></div>
    <div class="b2-loc"><b>${esc(c, title)}</b><span>${esc(c, sub)}</span></div>
    <div class="b2-rule">${rule}</div>
  </div>`;
}

function barHtml(kind, cur, max) {
    return `<div class="b2-bar b2-bar-${kind}"><i style="width:${pct(cur, max)}%"></i></div>`;
}

function resRowHtml(c, label, kind, pool) {
    if (!pool || !num(pool.max)) return '';
    return `
      <div class="b2-rrow">
        <span class="b2-lb">${esc(c, label)}</span>
        ${barHtml(kind, pool.cur, pool.max)}
        <span class="b2-num">${num(pool.cur)} / ${num(pool.max)}</span>
      </div>`;
}

/* ================================================================ ① 敌情屏 */

function foeScreen(c) {
    const room = safe(() => c.combat.room(), null);
    const hero = safe(() => c.combat.hero(), null);
    const hostiles = (room && room.hostiles) || [];
    const total = hostiles.length + U.manual.length;
    // 行数 ≠ 单位数：「灰骨守卫 ×2」是一行两只。标题上要报实际只数，
    // 否则开战前写着「1 名敌方单位」，打完却冒出两个名字。
    const units = hostiles.reduce((n, h) => n + num(h.count, 1), 0) + U.manual.length;

    const rows = hostiles.map((h, i) => foeRow(c, 'r' + i, h.name || '敌人', h.level_info || '', num(h.count, 1)))
        .concat(U.manual.map((m, i) => foeRow(c, 'm' + i, m.name, 'Lv' + m.level, 1)))
        .join('');

    const empty = total
        ? ''
        : '<p class="b2-empty">当前房间没有登记敌人。可在下方手动添加。</p>';

    return `
<div class="wx-b2">
  <div class="b2-prep">
    ${headHtml(c, 1, (room && room.name) || '未知场所',
        '遭遇 · ' + units + ' 名敌方单位',
        '每轮 <b>3</b> 击 · 每击 <b>1 攻 + 1 动</b> · 共 <b>6</b> 张')}

    <div class="b2-card">
      <div class="b2-ph"><b>敌方阵列</b><span>点一下切换是否参战</span><em>${esc(c, units + ' 单位')}</em></div>
      <div class="b2-foes">${rows}${empty}</div>
      <div class="b2-add">
        <input type="text" class="b2-in" data-b2-add placeholder="敌人名" value="" autocomplete="off">
        <input type="number" class="b2-in b2-inlv" data-b2-addlv value="3" min="1" max="25">
        <button type="button" class="b2-btn" data-b2-addgo>添加</button>
      </div>
      ${U.note ? `<p class="b2-note">${esc(c, U.note)}</p>` : ''}
    </div>

    <div class="b2-card">
      <div class="b2-ph"><b>我方状态</b><span>数值取自角色卡</span></div>
      ${hero ? `
      <div class="b2-hero">
        <div class="b2-av" style="--ec:${ecOf('hero')}">${esc(c, String(hero.name || '你').slice(0, 1))}</div>
        <div class="b2-hm">
          <div class="b2-hn"><b>${esc(c, hero.name || '你')}</b><em>Lv${num(hero.level)}</em></div>
          <div class="b2-hs">攻 ${num(hero.atk)} · 防 ${num(hero.def)} · 中 ${num(hero.hit) >= 0 ? '+' + num(hero.hit) : num(hero.hit)}</div>
        </div>
      </div>
      <div class="b2-resbox">
        ${resRowHtml(c, 'HP', 'hp', hero.hp)}
        ${resRowHtml(c, 'MP', 'mp', hero.mp)}
        ${resRowHtml(c, 'SP', 'sp', hero.sp)}
      </div>` : '<p class="b2-empty">读不到角色数据。</p>'}
    </div>

    <div class="b2-ft">
      <span class="b2-hint">勾好敌人后建立战斗，再排三击的牌。</span>
      <button type="button" class="b2-main" data-b2-start>开战</button>
    </div>
  </div>
</div>`;
}

function foeRow(c, key, name, lvText, count) {
    const on = U.picks[key] !== false;
    return `
      <div class="b2-foe${on ? ' on' : ''}" data-b2-foe="${esc(c, key)}" style="--ec:${ecOf(key + name)}">
        <div class="b2-fav">${esc(c, String(name).slice(0, 1))}</div>
        <div class="b2-fm">
          <div class="b2-fn"><b>${esc(c, name)}</b><span>${esc(c, lvText)}${count > 1 ? ' ×' + count : ''}</span></div>
          <div class="b2-fhp"><span class="b2-chk">${on ? '✓ 参战' : '未选'}</span></div>
        </div>
      </div>`;
}

/* ================================================================ ② 编排屏 */

function planScreen(c, st) {
    const beats = num(st.beatsPerRound, 3);
    syncDeck(beats);

    // 卡池：主角可用技能；建档后才能预检，未建档时也能先看着配
    const all = safe(() => c.combat.cards(), []) || [];
    const pool = all.filter(x => U.filter === 'all' || (U.filter === 'atk' ? x.kind !== 'act' : x.kind === 'act'));
    U.pool = pool;
    U.check = safe(() => c.combat.check(U.deck), null);

    const foes = (st.enemies || []).filter(f => f.alive);
    // 主角认 id：有了队友之后「第 0 个一定是玩家」不再是可靠假设
    const ally = (st.allies || []).find(f => f && f.id === 'hero') || (st.allies || [])[0];
    // 友方名单（卡内队友 + AI 临时友方）：玩家开打前要能看见谁跟着上
    const mates = (st.allies || []).filter(f => f && ally && f.id !== ally.id).map(f => f.name);
    const mateTxt = mates.length
        ? '（' + mates.slice(0, 3).join('、') + (mates.length > 3 ? ' 等' : '') + '）'
        : '';
    const picked = countPicked();

    const beatRows = [];
    for (let i = 0; i < beats; i++) beatRows.push(beatHtml(c, i, beats));

    return `
<div class="wx-b2">
  <div class="b2-prep">
    ${headHtml(c, num(st.round) + 1, st.name || '遭遇战',
        '敌 ' + foes.length + ' 名存活 · 我方 ' + (st.allies || []).length + ' 人' + mateTxt,
        '每轮 <b>' + beats + '</b> 击 · 共 <b>' + (beats * 2) + '</b> 张')}

    <div class="b2-foestrip">
      ${foes.map(f => `
        <div class="b2-fchip" style="--ec:${ecOf(f.id)}">
          <div class="b2-fcav">${esc(c, String(f.name || '?').slice(0, 1))}</div>
          <div class="b2-fcm"><b>${esc(c, f.name)}</b>${barHtml('hp', f.hp.cur, f.hp.max)}</div>
          <span class="b2-fcn">${num(f.hp.cur)}</span>
        </div>`).join('') || '<p class="b2-empty">敌方已全灭。</p>'}
    </div>

    <div class="b2-resbox b2-resbox-flat">
      ${ally ? `
        <div class="b2-rhead"><span>${esc(c, ally.name)}</span><em>本轮配牌</em></div>
        ${resRowHtml(c, 'HP', 'hp', ally.hp)}
        ${resRowHtml(c, 'MP', 'mp', ally.mp)}
        ${resRowHtml(c, 'SP', 'sp', ally.sp)}` : ''}
    </div>

    <div class="b2-card b2-card-plan">
      <div class="b2-ph"><b>出牌编排</b><span>顺序执行 · 先攻决定先后</span><em>点卡入槽</em></div>
      <div class="b2-beats">${beatRows.join('')}</div>
      <div class="b2-tactic">
        <span class="b2-tlb">战斗策略</span>
        <div class="b2-tgs">
          <button type="button" class="b2-tg${U.tactic === 'focus' ? ' on' : ''}" data-b2-tactic="focus">集火 <b>集中</b></button>
          <button type="button" class="b2-tg${U.tactic === 'spread' ? ' on' : ''}" data-b2-tactic="spread">分散 <b>压制</b></button>
          <button type="button" class="b2-tg${U.tactic === 'guard' ? ' on' : ''}" data-b2-tactic="guard">护佑 <b>保守</b></button>
        </div>
        <input type="text" class="b2-tin" data-b2-extra placeholder="补充战意 · 例如「优先打断施法者」" value="${esc(c, U.extra)}" autocomplete="off">
      </div>
    </div>

    <div class="b2-poolw">
      <div class="b2-ph">
        <b>可用技能</b><span>${pool.length} 张 · 左右滑动</span>
        <div class="b2-pf">
          <button type="button" class="b2-pfb${U.filter === 'all' ? ' on' : ''}" data-b2-filter="all">全部</button>
          <button type="button" class="b2-pfb${U.filter === 'atk' ? ' on' : ''}" data-b2-filter="atk">攻击</button>
          <button type="button" class="b2-pfb${U.filter === 'act' ? ' on' : ''}" data-b2-filter="act">动作</button>
        </div>
      </div>
      <div class="b2-pool">
        ${pool.length ? pool.map((card, i) => poolCardHtml(c, card, i)).join('')
        : '<p class="b2-empty">这张角色卡没有可入槽的技能，只能普攻与防御。</p>'}
      </div>
    </div>

    ${U.note ? `<p class="b2-note">${esc(c, U.note)}</p>` : ''}

    <div class="b2-ft">
      <span class="b2-hint">已配 <b>${picked}</b> / ${beats * 2} 张 · 攻槽空 = 普攻，动槽空 = 不出手</span>
      <button type="button" class="b2-ghost" data-b2-auto>自动配牌</button>
      <button type="button" class="b2-ghost" data-b2-clear>清空</button>
      <button type="button" class="b2-main" data-b2-launch>开始推演</button>
    </div>
  </div>
</div>`;
}

function beatHtml(c, i, total) {
    return `
      <div class="b2-beat">
        <div class="b2-bn"><b>${i + 1}</b><span>击</span></div>
        ${slotHtml(c, i, 'attack')}
        ${slotHtml(c, i, 'action')}
      </div>`;
}

function slotHtml(c, beat, slot) {
    const card = U.deck[beat] ? U.deck[beat][slot] : null;
    const hot = U.sel && U.sel.beat === beat && U.sel.slot === slot;
    const cls = ['b2-slot', slot === 'attack' ? 'b2-slot-atk' : 'b2-slot-act'];
    if (card) cls.push('filled');
    if (hot) cls.push('hot');

    const status = slotStatus(beat, slot);
    const bad = status && status.status !== 'ok' && status.status !== 'empty';
    if (bad) cls.push('bad');

    const flag = `<span class="b2-sflag">${slot === 'attack' ? '攻' : '动'}</span>`;
    const attr = `data-b2-slot="${beat}:${slot}"`;

    if (!card) {
        return `
        <div class="${cls.join(' ')}" ${attr}>
          ${flag}
          <div class="b2-sempty"><b>＋</b><span>${slot === 'attack' ? '普攻' : '留空'}</span></div>
        </div>`;
    }

    return `
    <div class="${cls.join(' ')}" ${attr}>
      ${flag}
      <div class="b2-mini" style="--ec:${cardEc(card)}">
        <em>${esc(c, cardGlyph(card))}</em>
        <s>${esc(c, cardSlotLabel(card))}</s>
      </div>
      <div class="b2-sinfo">
        <div class="b2-sn">${esc(c, card.name)}</div>
        <div class="b2-sd">${esc(c, bad ? (status.note || cardDesc(card)) : cardDesc(card))}</div>
        <div class="b2-sc">
          <span class="b2-cchip ${cardSlot(card) === 'action' ? 'act' : 'atk'}">${esc(c, cardCost(card))}</span>
          ${cdLabel(card) ? `<span class="b2-cchip cd">${esc(c, cdLabel(card))}</span>` : ''}
        </div>
      </div>
      <button type="button" class="b2-sx" data-b2-unslot="${beat}:${slot}" title="取出">✕</button>
    </div>`;
}

function slotStatus(beat, slot) {
    const ck = U.check;
    if (!ck || !ck.slots) return null;
    const idx = beat * 2 + (slot === 'action' ? 1 : 0);
    return ck.slots[idx] || null;
}

function poolCardHtml(c, card, i) {
    const st = U.check ? statusOfCard(card) : null;
    const dis = st && st !== 'ok';
    return `
      <button type="button" class="b2-pc${dis ? ' dis' : ''}" data-b2-card="${i}" style="--ec:${cardEc(card)}">
        <div class="b2-pc-art">
          <span class="b2-pc-sig"></span>
          <span class="b2-pc-glyph">${esc(c, cardGlyph(card))}</span>
          <span class="b2-pc-cost">${esc(c, cardSlotLabel(card))}</span>
          ${cdLabel(card) ? `<span class="b2-pc-cd">${esc(c, cdLabel(card))}</span>` : ''}
        </div>
        <div class="b2-pc-body">
          <div class="b2-pc-name">${esc(c, card.name)}</div>
          <div class="b2-pc-desc">${esc(c, cardDesc(card))}</div>
          <div class="b2-pc-tags">
            <span>${esc(c, cardCost(card))}</span>
            <span>${esc(c, card.quality || (card.kind === 'act' ? '动作' : '攻击'))}</span>
          </div>
        </div>
      </button>`;
}

/** 卡池里这张牌「现在能不能用」：查预检里同名槽位的结论。 */
function statusOfCard(card) {
    const ck = U.check;
    if (!ck || !ck.slots) return 'ok';
    const hit = ck.slots.find(s => s.name && s.name === card.name);
    if (!hit) return 'ok';
    return hit.status;
}

function countPicked() {
    let n = 0;
    U.deck.forEach(b => {
        if (b.attack) n++;
        if (b.action) n++;
    });
    return n;
}

function syncDeck(n) {
    while (U.deck.length < n) U.deck.push({ attack: null, action: null });
    if (U.deck.length > n) U.deck.length = n;
}

/* ================================================================ ③ 对战屏 */

function battleScreen(c, st) {
    const dead = [];
    const enemies = (st.enemies || []).map(f => chipHtml(c, f, 'e')).join('');
    const allies = (st.allies || []).map(f => chipHtml(c, f, 'a')).join('');
    const axis = axisHtml(c, st);
    const beatNo = num(st.beatInRound) || (num(st.beat) ? 1 : 0);

    return `
<div class="wx-b2">
  <div class="b2-btl">
    <div class="b2-line">
      <div class="b2-lh"><b>敌方</b></div>
      <div class="b2-chips" data-b2-chips="enemy">${enemies}</div>
    </div>

    <div class="b2-mid">
      <div class="b2-axis">
        <div class="b2-axh">行 动</div>
        <div class="b2-axl">${axis}</div>
      </div>
      <div class="b2-field" data-b2-field>
        <div class="b2-scene"></div>
        <div class="b2-horizon"></div>
        <div class="b2-beam"></div>
        <div class="b2-glow"></div>
        <div class="b2-grd"></div>
        <div class="b2-turn">
          <b>第 ${Math.max(1, num(st.round))} 轮</b>
          <span>第 ${Math.max(1, beatNo)} 击 / ${num(st.beatsPerRound, 3)}</span>
        </div>
        <div class="b2-wm">${esc(c, placeName(st.name))}</div>
        <div class="b2-place">${esc(c, st.name || '遭遇战')}</div>
        <div class="b2-lane">
          <div class="b2-halo"></div>
          <div class="b2-cw" data-b2-cw>
            <div class="b2-flip" data-b2-flip>
              <div class="b2-inner">
                <div class="b2-face b2-back"><em>技</em></div>
                <div class="b2-face b2-front" data-b2-front>
                  <span class="b2-fsig"></span>
                  <span class="b2-fglyph" data-b2-fglyph>技</span>
                  <span class="b2-fcost" data-b2-fcost></span>
                  <span class="b2-fcd" data-b2-fcd></span>
                  <span class="b2-fnm" data-b2-fnm></span>
                  <span class="b2-fdesc" data-b2-fdesc></span>
                </div>
              </div>
            </div>
          </div>
          <div class="b2-cast" data-b2-cast><b data-b2-castn></b><span data-b2-castb></span></div>
        </div>
        <div class="b2-vig"></div>
      </div>
    </div>

    <div class="b2-line">
      <div class="b2-lh"><b>我方</b></div>
      <div class="b2-chips" data-b2-chips="ally">${allies}</div>
    </div>

    <div class="b2-blog${U.blogOpen ? '' : ' off'}" data-b2-blog>
      <div class="b2-blog-hd">
        <b>对战记录</b>
        <span class="b2-bs">${esc(c, '第 ' + Math.max(1, num(st.round)) + ' 轮 · 第 ' + Math.max(1, beatNo) + ' 击')}</span>
        <button type="button" class="b2-blog-tg" data-b2-blogtg>${U.blogOpen ? '收起' : '展开'}</button>
      </div>
      <div class="b2-blog-bd" data-b2-blogbd>${blogRows(c, st)}</div>
    </div>

    <div class="b2-ctrl">
      <div class="b2-spd">
        <button type="button" class="${U.speed === 1 ? 'on' : ''}" data-b2-spd="1">1×</button>
        <button type="button" class="${U.speed === 2 ? 'on' : ''}" data-b2-spd="2">2×</button>
        <button type="button" class="${U.speed === 4 ? 'on' : ''}" data-b2-spd="4">4×</button>
      </div>
      <button type="button" class="b2-ctrl-btn" data-b2-step>单步一击</button>
      <button type="button" class="b2-ctrl-btn" data-b2-round>推完本轮</button>
      <button type="button" class="b2-ctrl-btn" data-b2-all>自动打完</button>
      <button type="button" class="b2-ctrl-btn b2-end" data-b2-end>结束</button>
    </div>
  </div>
</div>`;
}

/** 战场水印只取地点名（「古石冢 · 列柱陪葬廊」→「古石冢」），太长的字排不进残影。 */
function placeName(name) {
    const s = String(name || '遭遇战');
    return s.split(/[·・|｜]/)[0].trim().slice(0, 6) || '遭遇战';
}

function chipHtml(c, f, side) {
    const dead = !f.alive;
    const ratio = num(f.hp.cur) / (num(f.hp.max) || 1);
    const intent = dead ? '' : (ratio < 0.3 ? '<span class="b2-intent">濒危</span>' : '');
    return `
      <div class="b2-chip ${side === 'e' ? 'b2-chip-e' : 'b2-chip-a'}${dead ? ' dead' : ''}"
           data-b2-chip="${esc(c, f.id)}" style="--ec:${ecOf(f.id)}">
        <div class="b2-cav">${esc(c, String(f.name || '?').slice(0, 1))}</div>
        <div class="b2-cm">
          <div class="b2-cn"><b>${esc(c, f.name)}</b><em>Lv${num(f.level)}${intent}</em></div>
          ${barHtml('hp', f.hp.cur, f.hp.max)}
          <div class="b2-chp"><span>${dead ? '已倒' : num(f.hp.cur) + ' / ' + num(f.hp.max)}</span></div>
        </div>
      </div>`;
}

function axisHtml(c, st) {
    const all = (st.allies || []).concat(st.enemies || []);
    const order = (st.order && st.order.length) ? st.order : all.map(f => f.id);
    const byId = {};
    all.forEach(f => { byId[f.id] = f; });

    return order.map((id, i) => {
        const f = byId[id];
        if (!f) return '';
        const cls = f.alive ? '' : ' dead';
        return `
        <div class="b2-axv${cls}" data-b2-axv="${esc(c, id)}" style="--ec:${ecOf(id)}">
          <div class="b2-axf">${esc(c, String(f.name || '?').slice(0, 1))}<em>${i + 1}</em></div>
          <span class="b2-axn">${esc(c, f.name)}</span>
        </div>`;
    }).join('');
}

/* ---------------------------------------------------------------- 对战记录 */

function parseLine(line) {
    const s = String(line || '');
    const m = s.match(/^\[(\d+)\]\s*([\s\S]*)$/);
    const no = m ? m[1] : '';
    const body = m ? m[2] : s;
    const ar = body.match(/^(.+?)→(.+?)\s+(\S+)\s+([\s\S]+)$/);
    if (!ar) return { no, actor: '', target: '', skill: '', word: body, value: '', kind: '' };
    const word = ar[4];
    const vm = word.match(/^(.*?)\s*([+-]?\d+)\s*(击倒)?$/);
    if (!vm) return { no, actor: ar[1], target: ar[2], skill: ar[3], word: word, value: '', kind: '' };
    return {
        no,
        actor: ar[1].trim(),
        target: ar[2].trim(),
        skill: ar[3].trim(),
        word: vm[1].trim(),
        value: vm[2],
        kind: vm[2].charAt(0) === '-' ? 'd' : (vm[1].indexOf('治疗') >= 0 ? 'h' : ''),
        killed: !!vm[3],
    };
}

function blogRows(c, st) {
    const lines = st.lines || [];
    if (!lines.length) {
        return '<div class="b2-empty b2-bempty">开战后，行动顺序、出手、结算会逐条记在这里。</div>';
    }
    return lines.map(l => {
        const r = parseLine(l);
        if (!r.actor) {
            return `<div class="b2-lr"><span class="b2-n">${esc(c, r.no)}</span><span class="b2-tx">${esc(c, r.word)}</span></div>`;
        }
        return `
        <div class="b2-lr">
          <span class="b2-n">${esc(c, r.no)}</span>
          <span class="b2-a">${esc(c, r.actor)}</span>
          <span class="b2-ar">→</span>
          <span class="b2-t">${esc(c, r.target)}</span>
          <span class="b2-s">${esc(c, r.skill)}</span>
          <span class="b2-lead"></span>
          ${r.killed ? '<span class="b2-k">击倒</span>' : ''}
          <span class="b2-v ${esc(c, r.kind)}">${esc(c, r.value || r.word)}</span>
        </div>`;
    }).join('');
}

/* ================================================================ ④ 收战屏 */

function endScreen(c, st) {
    const text = U.lastReport || safe(() => c.combat.preview(), '') || '';
    const beats = Math.max(1, num(st.beat, st.round));
    // 自动回灌开着时，玩家什么都不用打；关掉才回落到「贴在下一条消息后」
    const auto = safe(() => c.combat.autoEnabled(), true) !== false;
    const hint = auto
        ? '点「写入正文」后插件会替你发一条消息，战报随之交给正文 AI 展开叙事。'
        : '战报会贴在你下一条消息后面，交由正文 AI 展开叙事。';
    return `
<div class="wx-b2">
  <div class="b2-end">
    <div class="b2-rt">${esc(c, st.outcome || '战斗结束')}</div>
    <div class="b2-rs">用时 <b>${beats}</b> 回合 · 我方 ${(st.allies || []).filter(f => f.alive).length} / ${(st.allies || []).length} 存活</div>
    <div class="b2-each">
      ${(st.allies || []).map(f => `
        <div class="b2-echip" style="--ec:${ecOf(f.id)}">
          <span>${esc(c, f.name)}</span>
          <b>${num(f.hp.cur)} / ${num(f.hp.max)}</b>
        </div>`).join('')}
    </div>
    <pre class="b2-log">${esc(c, text || '（没有战报）')}</pre>
    <p class="b2-hint b2-hint-c">${esc(c, hint)}</p>
    <div class="b2-btns">
      <button type="button" class="b2-main" data-b2-commit>写入正文</button>
      <button type="button" class="b2-ghost" data-b2-again>再打一场</button>
      <button type="button" class="b2-ghost" data-b2-discard>丢弃</button>
    </div>
  </div>
</div>`;
}

/* ================================================================ 交互 */

export function bindCombat(c, rootEl) {
    if (!rootEl) return () => { };
    const onClick = (e) => {
        const t = e.target && e.target.closest ? e.target.closest('[data-b2-foe],[data-b2-start],[data-b2-addgo],[data-b2-slot],[data-b2-unslot],[data-b2-card],[data-b2-filter],[data-b2-tactic],[data-b2-auto],[data-b2-clear],[data-b2-launch],[data-b2-step],[data-b2-round],[data-b2-all],[data-b2-end],[data-b2-spd],[data-b2-blogtg],[data-b2-commit],[data-b2-again],[data-b2-discard]') : null;
        if (!t) return;
        const g = (k) => t.getAttribute(k);

        if (g('data-b2-foe') != null) return toggleFoe(c, rootEl, g('data-b2-foe'));
        if (t.hasAttribute('data-b2-start')) return doStart(c, rootEl);
        if (t.hasAttribute('data-b2-addgo')) return doAdd(c, rootEl);
        if (g('data-b2-slot')) return selectSlot(c, rootEl, g('data-b2-slot'));
        if (g('data-b2-unslot')) return unslot(c, rootEl, g('data-b2-unslot'));
        if (g('data-b2-card') != null) return placeCard(c, rootEl, Number(g('data-b2-card')));
        if (g('data-b2-filter')) return setFilter(c, rootEl, g('data-b2-filter'));
        if (g('data-b2-tactic')) return setTactic(c, rootEl, g('data-b2-tactic'));
        if (t.hasAttribute('data-b2-auto')) return doAutoDeck(c, rootEl);
        if (t.hasAttribute('data-b2-clear')) return doClear(c, rootEl);
        if (t.hasAttribute('data-b2-launch')) return doLaunch(c, rootEl);
        if (t.hasAttribute('data-b2-step')) return stepOnce(c, rootEl);
        if (t.hasAttribute('data-b2-round')) return roundOnce(c, rootEl);
        if (t.hasAttribute('data-b2-all')) return playAll(c, rootEl);
        if (t.hasAttribute('data-b2-end')) return doEnd(c, rootEl);
        if (g('data-b2-spd')) return setSpeed(c, rootEl, Number(g('data-b2-spd')));
        if (t.hasAttribute('data-b2-blogtg')) return toggleBlog(c, rootEl);
        if (t.hasAttribute('data-b2-commit')) return doCommit(c, rootEl);
        if (t.hasAttribute('data-b2-again')) return doAgain(c, rootEl);
        if (t.hasAttribute('data-b2-discard')) return doDiscard(c, rootEl);
    };

    const onChange = (e) => {
        const t = e.target;
        if (t && t.hasAttribute && t.hasAttribute('data-b2-extra')) U.extra = String(t.value || '');
    };
    const onInput = (e) => {
        const t = e.target;
        if (t && t.hasAttribute && t.hasAttribute('data-b2-extra')) U.extra = String(t.value || '');
    };

    rootEl.addEventListener('click', onClick);
    rootEl.addEventListener('change', onChange);
    rootEl.addEventListener('input', onInput);
    return () => {
        rootEl.removeEventListener('click', onClick);
        rootEl.removeEventListener('change', onChange);
        rootEl.removeEventListener('input', onInput);
    };
}

/* ---------------------------------------------------------------- 敌情屏 */

function toggleFoe(c, rootEl, key) {
    U.picks[key] = U.picks[key] === false;
    U.note = '';
    repaint(c, rootEl);
}

function doAdd(c, rootEl) {
    const nameEl = rootEl.querySelector('[data-b2-add]');
    const lvEl = rootEl.querySelector('[data-b2-addlv]');
    const name = String((nameEl && nameEl.value) || '').trim();
    if (!name) { U.note = '先写个名字。'; return repaint(c, rootEl); }
    U.manual.push({ name, level: Math.max(1, num(lvEl && lvEl.value, 1)) });
    if (nameEl) nameEl.value = '';
    U.note = '';
    repaint(c, rootEl);
}

function picked(key) { return U.picks[key] !== false; }

/** 同名敌人成群出现时的后缀：灰骨守卫·甲 / ·乙 … 战报读起来才分得清谁是谁。 */
const GROUP_SUFFIX = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸'];

function doStart(c, rootEl) {
    const room = safe(() => c.combat.room(), null);
    const hostiles = (room && room.hostiles) || [];
    const enemies = [];

    hostiles.forEach((h, i) => {
        if (!picked('r' + i)) return;
        const base = h.name || '敌人';
        const lv = parseLv(h.level_info);
        const cnt = Math.max(1, Math.min(10, num(h.count, 1)));
        // count > 1 表示「同名一群」。名称和 id 都要拆开，否则同一 name 的
        // 多个战斗者会撞 id（createFighter 默认 id = name），血条和行动轴全乱。
        for (let k = 0; k < cnt; k++) {
            const nm = cnt > 1 ? base + '·' + (GROUP_SUFFIX[k] || (k + 1)) : base;
            enemies.push({ id: nm, name: nm, level: lv });
        }
    });

    U.manual.forEach((m, i) => {
        if (!picked('m' + i)) return;
        enemies.push({ id: m.name, name: m.name, level: m.level });
    });

    if (!enemies.length) { U.note = '至少选一个敌人。'; return repaint(c, rootEl); }

    const nm = (room && room.name) ? room.name + ' · 遭遇' : '遭遇战';
    const r = c.combat.start({ enemies, name: nm, tactic: U.tactic });
    if (!r || !r.ok) {
        U.note = '建档失败：' + ((r && r.reason) || '未知');
        return repaint(c, rootEl);
    }
    U.view = T.plan;
    U.deck = newDeck();
    U.sel = null;
    U.note = '';
    U.lastReport = '';
    repaint(c, rootEl);
}

/* ---------------------------------------------------------------- 编排屏 */

function selectSlot(c, rootEl, key) {
    const parts = key.split(':');
    const beat = Number(parts[0]);
    const slot = parts[1];
    if (U.sel && U.sel.beat === beat && U.sel.slot === slot) U.sel = null;
    else U.sel = { beat, slot };
    repaint(c, rootEl);
}

function unslot(c, rootEl, key) {
    const parts = key.split(':');
    const beat = Number(parts[0]);
    const slot = parts[1];
    if (U.deck[beat]) U.deck[beat][slot] = null;
    U.sel = { beat, slot };
    repaint(c, rootEl);
}

function placeCard(c, rootEl, idx) {
    const card = U.pool[idx];
    if (!card) return;
    const slot = cardSlot(card);
    let beat = -1;

    if (U.sel && U.sel.slot === slot) beat = U.sel.beat;
    if (beat < 0 || beat >= U.deck.length) beat = U.deck.findIndex(b => !b[slot]);
    if (beat < 0) beat = U.deck.length - 1;

    // 同一个技能在同一轮里重复放多半是误触，第二张自动挪到下一个空槽
    const dup = U.deck.some((b, i) => i !== beat && b[slot] && b[slot].name === card.name);
    if (dup) {
        const alt = U.deck.findIndex((b, i) => i !== beat && !b[slot]);
        if (alt >= 0) beat = alt;
    }

    U.deck[beat][slot] = Object.assign({}, card);
    U.sel = null;
    U.note = '';
    repaint(c, rootEl);
}

function setFilter(c, rootEl, f) {
    U.filter = (f === 'atk' || f === 'act') ? f : 'all';
    repaint(c, rootEl);
}

function setTactic(c, rootEl, t) {
    U.tactic = (t === 'spread' || t === 'guard') ? t : 'focus';
    const cb = c && c.combat;
    if (cb && typeof cb.tactic === 'function') { try { cb.tactic(U.tactic); } catch (e) { /* noop */ } }
    else {
        const st = safe(() => c.combat.state(), null);
        if (st) st.tactic = U.tactic;
    }
    repaint(c, rootEl);
}

function doAutoDeck(c, rootEl) {
    const auto = safe(() => (c.combat.auto ? c.combat.auto() : null), null);
    if (auto && auto.length) {
        U.deck = auto.map(b => ({
            attack: b.attack ? Object.assign({}, b.attack) : null,
            action: b.action ? Object.assign({}, b.action) : null,
        }));
        syncDeck(3);
    } else {
        U.deck = simpleDeck(c);
    }
    U.sel = null;
    U.note = '';
    repaint(c, rootEl);
}

/** 引擎没给自动配牌（还没建档）时的兜底：能负担的最高威力 + 残血先治疗。 */
function simpleDeck(c) {
    const all = safe(() => c.combat.cards(), []) || [];
    const atks = all.filter(x => x.kind !== 'act').slice()
        .sort((a, b) => num(b.power) - num(a.power));
    const heals = all.filter(x => num(x.heal) > 0);
    const acts = all.filter(x => x.kind === 'act' && num(x.heal) <= 0);
    const hero = safe(() => c.combat.hero(), null) || {};
    const hp = hero.hp || { cur: 1, max: 1 };
    const hurt = num(hp.max) > 0 && num(hp.cur) / num(hp.max) < 0.5;

    return newDeck().map((b, i) => ({
        attack: atks[i % Math.max(1, atks.length)] || null,
        action: (i === 0 && heals.length && hurt) ? heals[0] : (i === 0 && acts.length ? acts[0] : null),
    }));
}

function doClear(c, rootEl) {
    U.deck = newDeck();
    U.sel = null;
    U.note = '';
    repaint(c, rootEl);
}

function doLaunch(c, rootEl) {
    const r = c.combat.plan(U.deck);
    if (!r || !r.ok) {
        U.note = '有槽位放不出来，先看标红的牌或换个排法。';
        return repaint(c, rootEl);
    }
    U.view = T.btl;
    U.note = '';
    repaint(c, rootEl);
    // 进来先推一击，画面不至于空着等玩家按按钮
    setTimeout(() => { if (U.view === T.btl && !U.busy) stepOnce(c, rootEl); }, 280);
}

/* ---------------------------------------------------------------- 对战屏 */

function setSpeed(c, rootEl, s) {
    U.speed = (s === 2 || s === 4) ? s : 1;
    repaint(c, rootEl);
}

function toggleBlog(c, rootEl) {
    U.blogOpen = !U.blogOpen;
    repaint(c, rootEl);
}

async function stepOnce(c, rootEl) {
    // 演出还在放的时候又按了一下：记一笔，等这一击演完补上，
    // 而不是把点击吞掉（连点两下只该是两击，不该是「两下里少一下」）。
    if (U.busy) { U.queued = true; return; }
    const r = c.combat.step();
    if (!r || !r.ok) {
        if (r && r.reason === 'already-over') { U.view = T.end; repaint(c, rootEl); }
        return;
    }
    repaint(c, rootEl);
    await playEvents(rootEl, r.events || []);
    if (r.over) { U.view = T.end; repaint(c, rootEl); }
    else if (U.queued) { U.queued = false; if (U.view === T.btl) await stepOnce(c, rootEl); }
}

async function roundOnce(c, rootEl) {
    if (U.busy) return;
    const r = c.combat.runRound();
    if (!r || !r.ok) {
        if (r && r.reason === 'already-over') { U.view = T.end; repaint(c, rootEl); }
        return;
    }
    repaint(c, rootEl);
    await playEvents(rootEl, r.events || []);
    if (r.over) { U.view = T.end; repaint(c, rootEl); }
}

async function playAll(c, rootEl) {
    if (U.busy) return;
    const old = U.speed;
    U.speed = 4;
    let guard = 0;
    try {
        while (guard++ < 40) {
            const st = c.combat.state();
            if (!st || st.over) break;
            const r = c.combat.runRound();
            if (!r || !r.ok) break;
            repaint(c, rootEl);
            await playEvents(rootEl, r.events || []);
            if (r.over) break;
        }
    } finally {
        U.speed = old;
    }
    const st = safe(() => c.combat.state(), null);
    if (st && st.over) { U.view = T.end; repaint(c, rootEl); }
}

function doEnd(c, rootEl) {
    const st = safe(() => c.combat.state(), null);
    if (st && !st.over) { try { c.combat.act([]); } catch (e) { /* noop */ } }
    U.view = T.end;
    repaint(c, rootEl);
}

/* ================================================================ 演出 */

function $(rootEl, sel) {
    try { return rootEl.querySelector(sel); } catch (e) { return null; }
}

function setText(el, v) { if (el) el.textContent = String(v == null ? '' : v); }

function clearHighlight(rootEl) {
    let list = [];
    try { list = rootEl.querySelectorAll('.b2-chip.act, .b2-chip.tgt, .b2-axv.cur, .b2-lane.lit'); } catch (e) { list = []; }
    Array.prototype.forEach.call(list, el => {
        el.classList.remove('act');
        el.classList.remove('tgt');
        el.classList.remove('cur');
        el.classList.remove('lit');
    });
    const cast = $(rootEl, '[data-b2-cast]');
    if (cast) cast.classList.remove('on');
    const flip = $(rootEl, '[data-b2-flip]');
    if (flip) flip.classList.remove('flip', 'spin');
}

function highlight(rootEl, ev) {
    clearHighlight(rootEl);
    if (!ev) return;

    const lane = $(rootEl, '.b2-lane');
    if (lane) lane.classList.add('lit');

    if (ev.actorId) {
        const chip = $(rootEl, '[data-b2-chip="' + cssId(ev.actorId) + '"]');
        if (chip) chip.classList.add('act');
        const ax = $(rootEl, '[data-b2-axv="' + cssId(ev.actorId) + '"]');
        if (ax) ax.classList.add('cur');
    }
    if (ev.targetId && ev.kind !== 'defend') {
        const t = $(rootEl, '[data-b2-chip="' + cssId(ev.targetId) + '"]');
        if (t) { t.classList.add('tgt'); }
    }
}

function cssId(v) { return String(v == null ? '' : v).replace(/["\\]/g, '\\$&'); }

function showCast(rootEl, ev) {
    const card = ev || {};
    const ec = ev.kind === 'heal' ? '120,190,140'
        : ev.kind === 'defend' ? '150,160,180'
            : ev.kind === 'blocked' ? '150,150,150'
                : CARD_EC.atk;

    const flip = $(rootEl, '[data-b2-flip]');
    const front = $(rootEl, '[data-b2-front]');
    if (front) front.style.setProperty('--ec', ec);
    setText($(rootEl, '[data-b2-fglyph]'), String(card.skill || '').slice(0, 1) || '技');
    setText($(rootEl, '[data-b2-fnm]'), card.skill || '');
    setText($(rootEl, '[data-b2-fcost]'), card.kind === 'defend' ? '守' : '攻');
    setText($(rootEl, '[data-b2-fcd]'), ev.kind === 'heal' ? '治疗' : (ev.kind === 'blocked' ? '受阻' : ''));
    setText($(rootEl, '[data-b2-fdesc]'),
        ev.kind === 'heal' ? '回复 ' + num(ev.value)
            : ev.kind === 'miss' ? '失手'
                : ev.kind === 'blocked' ? (ev.note || '未能出手')
                    : ev.kind === 'defend' ? '减伤五成'
                        : '造成 ' + Math.abs(num(ev.value)) + ' 伤害');

    const cast = $(rootEl, '[data-b2-cast]');
    setText($(rootEl, '[data-b2-castn]'), card.skill || '');
    setText($(rootEl, '[data-b2-castb]'), (card.actor || '') + (card.target ? ' → ' + card.target : ''));
    if (cast) cast.classList.add('on');

    const cw = $(rootEl, '[data-b2-cw]');
    if (cw && U.speed < 4) {
        cw.classList.remove('pre', 'out');
        cw.classList.add('in');
        if (flip) flip.classList.add('flip');
    }
}

function hideCast(rootEl) {
    const cw = $(rootEl, '[data-b2-cw]');
    if (cw) { cw.classList.remove('in'); cw.classList.add('out'); }
    const cast = $(rootEl, '[data-b2-cast]');
    if (cast) cast.classList.remove('on');
}

async function playEvents(rootEl, events) {
    if (!events || !events.length) return;
    const tok = ++U.token;
    U.busy = true;
    const d = SPD[U.speed] || 620;
    try {
        for (let i = 0; i < events.length; i++) {
            if (tok !== U.token) return;
            const ev = events[i];
            highlight(rootEl, ev);
            showCast(rootEl, ev);
            drawArrow(rootEl, ev);
            floatNum(rootEl, ev);
            await wait(U.speed >= 4 ? d * 0.5 : d);
        }
    } catch (e) {
        /* 演出失败不影响战局 */
    } finally {
        if (tok === U.token) {
            U.busy = false;
            hideCast(rootEl);
            clearHighlight(rootEl);
            drawArrow(rootEl, null);
            scrollBlog(rootEl);
        }
    }
}

function scrollBlog(rootEl) {
    const bd = $(rootEl, '[data-b2-blogbd]');
    if (bd) { try { bd.scrollTop = bd.scrollHeight; } catch (e) { /* noop */ } }
}

function rectOf(rootEl, sel) {
    const el = $(rootEl, sel);
    if (!el || typeof el.getBoundingClientRect !== 'function') return null;
    try {
        const r = el.getBoundingClientRect();
        return (r && r.width) ? r : null;
    } catch (e) { return null; }
}

/** 伤害数字：从目标身上飘起来。 */
function floatNum(rootEl, ev) {
    if (typeof document === 'undefined' || !document.body) return;
    const v = num(ev && ev.value);
    const word = String((ev && ev.word) || '');
    if (!v && !/失手|未能|落空|无目标|脱离/.test(word)) return;

    const r = rectOf(rootEl, '[data-b2-chip="' + cssId(ev.targetId || ev.actorId) + '"]');
    if (!r) return;

    let cls = 'b2-dmg';
    let text = '';
    if (ev.kind === 'heal') { cls += ' heal'; text = '+' + Math.abs(v); }
    else if (ev.kind === 'miss' || ev.kind === 'blocked') { cls += ' miss'; text = ev.kind === 'miss' ? '失手' : '受阻'; }
    else if (ev.kind === 'defend') { cls += ' small'; text = '据守'; }
    else if (ev.kind === 'flee') { cls += ' small'; text = word || '脱离'; }
    else { text = '-' + Math.abs(v); if (ev.crit) cls += ' crit'; }

    const div = document.createElement('div');
    div.className = cls;
    div.textContent = text;
    div.style.left = Math.round(r.left + r.width / 2) + 'px';
    div.style.top = Math.round(r.top + r.height / 2) + 'px';
    document.body.appendChild(div);
    setTimeout(() => { try { div.remove(); } catch (e) { /* noop */ } }, 1100);
}

/** 出手箭头：从出手者身上指到目标身上。纯装饰，取不到位置就不画。 */
function drawArrow(rootEl, ev) {
    const svg = arrowLayer(rootEl);
    if (!svg) return;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    if (!ev || !ev.actorId || !ev.targetId || ev.actorId === ev.targetId) return;
    if (ev.kind === 'defend' || ev.kind === 'blocked') return;

    const a = rectOf(rootEl, '[data-b2-chip="' + cssId(ev.actorId) + '"]');
    const b = rectOf(rootEl, '[data-b2-chip="' + cssId(ev.targetId) + '"]');
    if (!a || !b) return;

    const x1 = a.left + a.width / 2, y1 = a.top + a.height / 2;
    const x2 = b.left + b.width / 2, y2 = b.top + b.height / 2;
    const col = ev.kind === 'heal' ? 'rgba(120,200,150,.85)' : 'rgba(224,140,110,.9)';

    svg.appendChild(mk('line', {
        x1: x1, y1: y1, x2: x2, y2: y2,
        stroke: col, 'stroke-width': 1.6, 'stroke-dasharray': '5 5',
        'stroke-linecap': 'round', opacity: .9,
    }));
    svg.appendChild(mk('circle', { cx: x1, cy: y1, r: 3, fill: col }));
    const ang = Math.atan2(y2 - y1, x2 - x1);
    const s = 9;
    svg.appendChild(mk('polygon', {
        points: [
            [x2, y2],
            [x2 - s * Math.cos(ang - 0.42), y2 - s * Math.sin(ang - 0.42)],
            [x2 - s * Math.cos(ang + 0.42), y2 - s * Math.sin(ang + 0.42)],
        ].map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' '),
        fill: col,
    }));
}

/**
 * 箭头层。挂到 body 上而不是面板里：`.wx-panel` 带 transform，
 * 会把 fixed 子元素的定位基准改成面板自身，跟 getBoundingClientRect 的
 * 视口坐标对不上，箭头就会整体偏移。
 */
function arrowLayer(rootEl) {
    if (typeof document === 'undefined' || !document.createElement || !document.body) return null;
    let svg = null;
    try { svg = document.querySelector('.b2-arrows'); } catch (e) { svg = null; }
    if (svg) return svg;
    svg = document.createElementNS
        ? document.createElementNS('http://www.w3.org/2000/svg', 'svg')
        : document.createElement('svg');
    svg.setAttribute('class', 'b2-arrows');
    document.body.appendChild(svg);
    return svg;
}

function mk(tag, attrs) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.keys(attrs || {}).forEach(k => el.setAttribute(k, attrs[k]));
    return el;
}

/* ================================================================ 收战 */

function doCommit(c, rootEl) {
    // 自由战意单独成一组注入，不塞进战报正文，协议格式不动
    if (U.extra) {
        try {
            const inj = c && c.inject;
            if (inj && typeof inj.push === 'function') inj.push(EXTRA_GROUP, ['战意：' + U.extra]);
        } catch (e) { /* noop */ }
    }
    const r = c.combat.finish();
    U.lastReport = (r && r.report) || '';
    if (r && r.queued) {
        // 自动回灌的成败都要如实说：没发出去时战报仍在队列里，下次发言照样带上
        U.note = (r.auto && r.auto.note) || '战报已入队，发送消息时贴在末尾。';
    } else {
        U.note = U.lastReport ? '战报已生成（未入队）。' : '没有战报。';
    }
    U.view = T.foe;
    U.deck = newDeck();
    U.sel = null;
    U.extra = '';
    U.picks = {};
    U.manual = [];
    repaint(c, rootEl);
}

function doAgain(c, rootEl) {
    try { c.combat.abort(); } catch (e) { /* noop */ }
    U.lastReport = '';
    U.note = '';
    U.view = T.foe;
    U.deck = newDeck();
    U.sel = null;
    U.check = null;
    repaint(c, rootEl);
}

function doDiscard(c, rootEl) {
    try { c.combat.abort(); } catch (e) { /* noop */ }
    U.lastReport = '';
    U.note = '';
    U.view = T.foe;
    U.deck = newDeck();
    U.sel = null;
    U.check = null;
    repaint(c, rootEl);
}

/* ================================================================ 导出 */

export function refreshCombat(c, hostEl) { return renderCombat(c, hostEl); }

export function teardownCombat() {
    U = fresh();
    try {
        const svg = typeof document !== 'undefined' && document.querySelector ? document.querySelector('.b2-arrows') : null;
        if (svg && svg.parentNode) svg.parentNode.removeChild(svg);
    } catch (e) { /* noop */ }
}

export function getCombatView() {
    return PUBLIC_VIEW[U.view] || 'prep';
}

/** 测试/调试用：当前内部视图与配牌快照。 */
export function getCombatDebug() {
    return {
        view: U.view,
        deck: U.deck.map(b => ({
            attack: b.attack ? b.attack.name : '',
            action: b.action ? b.action.name : '',
        })),
        filter: U.filter,
        tactic: U.tactic,
        speed: U.speed,
        busy: U.busy,
        note: U.note,
    };
}

/**
 * 预览/调试用：强制切屏。
 * 只影响「画哪一屏」，不改战局；正常交互仍走 bindCombat 的点击。
 */
export function setCombatView(v) {
    U.view = (v === T.btl || v === T.plan || v === T.end) ? v : T.foe;
}

/**
 * 预览/调试用：直接铺一副牌。
 * 接受 [{attack,action}] 的卡对象（与 autoDeck() 的输出同形），也接受卡名数组。
 */
export function setCombatDeck(deck) {
    const n = U.deck.length || 3;
    const out = [];
    for (let i = 0; i < n; i++) {
        const b = Array.isArray(deck) ? deck[i] : null;
        const pick = (v) => {
            if (!v) return null;
            if (typeof v === 'string') {
                return U.pool.find(c => c.name === v) || { name: v, kind: 'atk' };
            }
            return Object.assign({}, v);
        };
        out.push(Array.isArray(b)
            ? { attack: pick(b[0]), action: pick(b[1]) }
            : { attack: pick(b && b.attack), action: pick(b && b.action) });
    }
    U.deck = out;
    U.sel = null;
}

export default {
    renderCombat, bindCombat, refreshCombat, teardownCombat, getCombatView,
    getCombatDebug, setCombatView, setCombatDeck,
};
