(function () {
    'use strict';

    const CARDS = JSON.parse(document.getElementById('star-card-data').textContent);
    const DISPLAY_DOC = JSON.parse(document.getElementById('star-display-doc-data').textContent);
    const $ = (sel, root = document) => root.querySelector(sel);
    const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
    const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (s) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[s]));
    const attr = (v) => esc(v).replace(/`/g, '&#96;');

    const state = {
        view: 'battle',
        battleTab: 'attack',
        battleSel: null,
        roleFilter: 'all',
        roleSel: null,
        enemies: [
            { id: 'e1', name: '霜骨守卫', lv: 8, hp: 4600, max: 4600, tags: [] },
            { id: 'e2', name: '雾林狼', lv: 6, hp: 4600, max: 4600, tags: [] },
        ],
        hero: { name: '林言', lv: 7, hp: 783, maxHp: 900, mp: 530, maxMp: 900, sp: 602, maxSp: 900, shield: 0 },
        round: 1,
        lastAction: null,
        starIndex: null,
        starSource: null,
        starFrameLoaded: false,
        toastTimer: null,
    };

    const tabs = {
        attack: CARDS.filter((c) => c.type === 'attack'),
        action: CARDS.filter((c) => c.type === 'action'),
    };

    function pct(v, max) {
        if (!max) return 0;
        return Math.max(0, Math.min(100, (Number(v) || 0) / max * 100));
    }

    function faceButton(card, surface, selected) {
        const label = `${card.typeCn} ${card.title}，元素 ${card.elementText}`;
        return `<button type="button" class="star-card-btn${selected ? ' on' : ''}" data-card-index="${card.index}" data-surface="${surface}" aria-pressed="${selected ? 'true' : 'false'}" aria-label="${attr(label)}">${card.faceHtml}</button>`;
    }

    function renderEnemies() {
        const sel = state.battleSel == null ? null : CARDS[state.battleSel];
        const hostile = !!sel && !sel.use.ally;
        const row = $('#enemyRow');
        row.innerHTML = state.enemies.map((e) => {
            const dead = e.hp <= 0;
            const targetable = hostile && !dead;
            const tags = e.tags.length ? e.tags.join(' · ') : '普通攻击';
            return `<button type="button" class="enemy-card${targetable ? ' targetable' : ''}${dead ? ' dead' : ''}" data-enemy-id="${e.id}" aria-label="${attr(e.name + '，Lv' + e.lv + '，生命 ' + e.hp + ' / ' + e.max + (dead ? '，已击败' : ''))}">`
                + `<span class="enemy-ava" aria-hidden="true">${esc(e.name.slice(0, 1))}</span>`
                + `<span class="enemy-main"><span class="enemy-top"><b>${esc(e.name)}</b><em>Lv${e.lv}</em></span>`
                + `<span class="enemy-bar-row"><span class="bar hp"><i style="width:${pct(e.hp, e.max)}%"></i></span><span class="enemy-hp">${Math.max(0, Math.round(e.hp))}/${e.max}</span></span>`
                + `<span class="enemy-tags">${esc(dead ? '已击败' : tags)}</span></span>`
                + `</button>`;
        }).join('');
    }

    function renderHero() {
        const h = state.hero;
        $('#heroHpBar').style.width = pct(h.hp, h.maxHp) + '%';
        $('#heroMpBar').style.width = pct(h.mp, h.maxMp) + '%';
        $('#heroSpBar').style.width = pct(h.sp, h.maxSp) + '%';
        $('#heroHpNum').textContent = Math.round(h.hp) + ' / ' + h.maxHp;
        $('#heroMpNum').textContent = Math.round(h.mp) + ' / ' + h.maxMp;
        $('#heroSpNum').textContent = Math.round(h.sp) + ' / ' + h.maxSp;
        $('#heroShield').textContent = h.shield > 0 ? '护盾 ' + Math.round(h.shield) : '';
        const sel = state.battleSel == null ? null : CARDS[state.battleSel];
        $('#heroCard').classList.toggle('targetable', !!sel && sel.use.ally);
    }

    function renderBattleHand() {
        const list = tabs[state.battleTab] || [];
        $('#battleHand').innerHTML = list.map((c) => faceButton(c, 'battle', state.battleSel === c.index)).join('');
        $$('#battleTabs button').forEach((b) => b.setAttribute('aria-selected', b.getAttribute('data-battle-tab') === state.battleTab ? 'true' : 'false'));
        $('#atkCount').textContent = tabs.attack.length;
        $('#actCount').textContent = tabs.action.length;
    }

    function renderBattleDetail() {
        const el = $('#battleDetail');
        const sel = state.battleSel == null ? null : CARDS[state.battleSel];
        if (sel) {
            el.innerHTML = sel.detailHtml;
            el.scrollTop = 0;
            return;
        }
        if (state.lastAction) {
            el.innerHTML = `<div class="detail-empty"><small>上一手 · ${esc(state.lastAction.title)}</small><p>${esc(state.lastAction.text)}</p><p class="hint2">继续点牌可查看下一张的文字明细；选中后，再点同一张牌面进入星纹展示。</p></div>`;
            return;
        }
        el.innerHTML = '<div class="detail-empty"><small>已选牌面</small><p>点下方技能牌选中，这里会显示<b>名字、元素构成、组合词条和数值</b>的纯文字明细。</p><p class="hint2">选中后：点敌方（或我方）目标施放；再点同一张牌面进入星纹展示。</p></div>';
    }

    function renderBattleUI() {
        const sel = state.battleSel == null ? null : CARDS[state.battleSel];
        renderBattleHand();
        renderEnemies();
        renderHero();
        renderBattleDetail();
        $('#dockHint').textContent = sel
            ? `已选「${sel.title}」 · ${sel.use.ally ? '点我方林言施放' : '点敌方目标施放'} · 再点牌面看星纹`
            : '点牌选中 → 点目标施放；再点已选牌面看星纹';
    }

    function renderRoleHand() {
        const list = state.roleFilter === 'all' ? CARDS : tabs[state.roleFilter] || [];
        if (state.roleSel != null && !list.some((c) => c.index === state.roleSel)) state.roleSel = null;
        $('#roleHand').innerHTML = list.map((c) => faceButton(c, 'role', state.roleSel === c.index)).join('');
        $$('#roleFilters button').forEach((b) => b.setAttribute('aria-pressed', b.getAttribute('data-role-filter') === state.roleFilter ? 'true' : 'false'));
        $('#roleCount').textContent = list.length + ' 张';
    }

    function renderRoleDetail() {
        const el = $('#roleDetail');
        if (state.roleSel != null) {
            el.innerHTML = CARDS[state.roleSel].detailHtml;
            el.scrollTop = 0;
            return;
        }
        el.innerHTML = '<div class="detail-empty"><small>角色卡 · 技能牌位</small><p>点技能牌查看文字明细；再点已选牌面会打开 <b>星纹展示</b>，看到卡牌内的元素章纹和外圈的效果词条功能章纹。</p><p class="hint2">这里的牌面与交战手牌使用同一套星纹卡面。</p></div>';
    }

    function renderRoleUI() {
        renderRoleHand();
        renderRoleDetail();
    }

    function setView(view) {
        state.view = view === 'role' ? 'role' : 'battle';
        $$('#appTabs button').forEach((b) => b.setAttribute('aria-selected', b.getAttribute('data-view') === state.view ? 'true' : 'false'));
        $('#battleView').hidden = state.view !== 'battle';
        $('#roleView').hidden = state.view !== 'role';
        if (state.view === 'battle') renderBattleUI(); else renderRoleUI();
    }

    function setBattleTab(tab) {
        if (!tabs[tab] || state.battleTab === tab) return;
        state.battleTab = tab;
        if (state.battleSel != null && CARDS[state.battleSel].type !== tab) state.battleSel = null;
        renderBattleUI();
    }

    function setRoleFilter(filter) {
        if (!['all', 'attack', 'action'].includes(filter)) return;
        state.roleFilter = filter;
        renderRoleUI();
    }

    function onCardPick(index, surface) {
        const card = CARDS[index];
        if (!card) return;
        if (surface === 'battle') {
            if (state.battleSel === index) {
                openStar(index, 'battle');
            } else {
                state.battleSel = index;
                renderBattleUI();
            }
            return;
        }
        if (state.roleSel === index) openStar(index, 'role');
        else {
            state.roleSel = index;
            renderRoleUI();
        }
    }

    function toast(text) {
        const el = $('#toast');
        el.textContent = text;
        el.classList.add('show');
        clearTimeout(state.toastTimer);
        state.toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
    }

    function targetsFor(card) {
        const multi = ['allEnemies', 'threeEnemies', 'twoEnemies'].includes(card.targetMode);
        return multi ? state.enemies.filter((e) => e.hp > 0) : [];
    }

    function castCard(card, allyFlag) {
        if (allyFlag) {
            const h = state.hero;
            const heal = Math.min(card.use.heal, Math.max(0, h.maxHp - h.hp));
            h.hp += heal;
            h.shield += card.use.shield;
            const bits = [];
            if (heal > 0) bits.push(`林言回复 ${heal} 点生命`);
            if (card.use.shield > 0) bits.push(`获得 ${card.use.shield} 点护盾`);
            const text = (bits.length ? bits.join('，') : '效果已生效') + '。';
            state.lastAction = { title: card.title, text };
            state.battleSel = null;
            renderBattleUI();
            $('#battleLog').textContent = '已施放「' + card.title + '」 · ' + text;
            toast('已施放「' + card.title + '」 · ' + text);
            return;
        }
        const targets = targetsFor(card);
        if (!targets.length) {
            toast('没有可作用的目标');
            return;
        }
        const dmg = card.use.damage;
        if (dmg > 0) {
            for (const enemy of targets) enemy.hp = Math.max(0, enemy.hp - dmg);
        }
        if (card.use.statusNames.length) {
            for (const enemy of targets) {
                if (enemy.hp <= 0) { enemy.tags = []; continue; }
                enemy.tags = card.use.statusNames.slice(0, 2);
            }
        }
        const names = targets.map((e) => e.name).join('、');
        const bits = [];
        if (dmg > 0) bits.push(`造成 ${dmg} 点伤害`);
        if (card.use.statusNames.length) bits.push(`施加 ${card.use.statusNames.join('、')}`);
        const text = `${names} ${bits.join('，')}。`;
        state.lastAction = { title: card.title, text };
        state.battleSel = null;
        renderBattleUI();
        $('#battleLog').textContent = '已施放「' + card.title + '」 → ' + text;
        toast('已施放「' + card.title + '」 · ' + text);
    }

    function onEnemyPick(id) {
        if (state.battleSel == null) {
            toast('先在下方点一张技能牌选中');
            return;
        }
        const card = CARDS[state.battleSel];
        if (card.use.ally) {
            toast('「' + card.title + '」是友方技能，点我方角色施放');
            return;
        }
        const enemy = state.enemies.find((e) => e.id === id);
        if (!enemy || enemy.hp <= 0) {
            toast('这个目标已经被击败，可点「重新演练」重置');
            return;
        }
        if (!['allEnemies', 'threeEnemies', 'twoEnemies'].includes(card.targetMode)) {
            // 试演里的六张牌都是群体/多目标；保留单目标出口，方便后续换数据。
            state.lastAction = { title: card.title, text: `对 ${enemy.name} 生效。` };
            state.battleSel = null;
            renderBattleUI();
            toast('已施放「' + card.title + '」');
            return;
        }
        castCard(card, false);
    }

    function onHeroPick() {
        if (state.battleSel == null) {
            toast('先在下方点一张技能牌选中');
            return;
        }
        const card = CARDS[state.battleSel];
        if (!card.use.ally) {
            toast('「' + card.title + '」需要点敌方目标施放');
            return;
        }
        castCard(card, true);
    }

    function resetBattle() {
        state.enemies = [
            { id: 'e1', name: '霜骨守卫', lv: 8, hp: 4600, max: 4600, tags: [] },
            { id: 'e2', name: '雾林狼', lv: 6, hp: 4600, max: 4600, tags: [] },
        ];
        state.hero = { name: '林言', lv: 7, hp: 783, maxHp: 900, mp: 530, maxMp: 900, sp: 602, maxSp: 900, shield: 0 };
        state.lastAction = null;
        state.battleSel = null;
        state.round = 1;
        $('#battleLog').textContent = '我方身上没有状态';
        renderBattleUI();
        toast('已重新演练');
    }

    function postStar() {
        const frame = $('#starFrame');
        if (state.starIndex == null || !frame || !frame.contentWindow) return;
        frame.contentWindow.postMessage({ type: 'show-star', index: state.starIndex }, '*');
    }

    function openStar(index, source) {
        const card = CARDS[index];
        if (!card) return;
        state.starIndex = index;
        state.starSource = source;
        $('#starModal').hidden = false;
        $('#starBack').textContent = source === 'battle' ? '← 返回交战' : '← 返回角色卡';
        $('#starSideBody').innerHTML = card.detailHtml;
        $('#starSideBody').scrollTop = 0;
        const frame = $('#starFrame');
        if (!state.starFrameLoaded) {
            state.starFrameLoaded = true;
            frame.addEventListener('load', () => setTimeout(postStar, 60), { once: true });
            frame.srcdoc = DISPLAY_DOC;
        } else {
            postStar();
        }
        setTimeout(() => $('#starBack').focus(), 60);
    }

    function closeStar() {
        if ($('#starModal').hidden) return;
        const source = state.starSource;
        $('#starModal').hidden = true;
        state.starIndex = null;
        const back = source === 'role'
            ? $('#roleHand .star-card-btn[aria-pressed="true"]')
            : $('#battleHand .star-card-btn[aria-pressed="true"]');
        if (back) back.focus();
    }

    /* ---------- 事件绑定 ---------- */
    $('#appTabs').addEventListener('click', (event) => {
        const b = event.target.closest?.('[data-view]');
        if (b) setView(b.getAttribute('data-view'));
    });
    $('#battleTabs').addEventListener('click', (event) => {
        const b = event.target.closest?.('[data-battle-tab]');
        if (b) setBattleTab(b.getAttribute('data-battle-tab'));
    });
    $('#roleFilters').addEventListener('click', (event) => {
        const b = event.target.closest?.('[data-role-filter]');
        if (b) setRoleFilter(b.getAttribute('data-role-filter'));
    });
    $('#battleHand').addEventListener('click', (event) => {
        const b = event.target.closest?.('[data-card-index]');
        if (b) onCardPick(Number(b.getAttribute('data-card-index')), 'battle');
    });
    $('#roleHand').addEventListener('click', (event) => {
        const b = event.target.closest?.('[data-card-index]');
        if (b) onCardPick(Number(b.getAttribute('data-card-index')), 'role');
    });
    $('#enemyRow').addEventListener('click', (event) => {
        const b = event.target.closest?.('[data-enemy-id]');
        if (b) onEnemyPick(b.getAttribute('data-enemy-id'));
    });
    $('#heroCard').addEventListener('click', onHeroPick);
    $('#battleReset').addEventListener('click', resetBattle);
    $('#starBack').addEventListener('click', closeStar);
    $('#starModal').addEventListener('click', (event) => {
        if (event.target === $('#starModal')) closeStar();
    });
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') closeStar();
    });
    window.addEventListener('message', (event) => {
        if (event.data && event.data.type === 'star-ready' && state.starIndex != null) postStar();
        if (event.data && event.data.type === 'star-close') closeStar();
    });

    /* ---------- 初始化：支持用 URL 参数直接展示某一状态，便于截图/验收 ---------- */
    const q = new URLSearchParams(location.search);
    const paramView = q.get('view') === 'role' ? 'role' : 'battle';
    if (paramView === 'role') {
        state.roleFilter = 'all';
    }
    let initialSel = q.has('sel') && q.get('sel') !== '' ? Number(q.get('sel')) : null;
    if (!Number.isInteger(initialSel) || !CARDS[initialSel]) initialSel = null;
    if (initialSel != null) {
        if (paramView === 'role') state.roleSel = initialSel;
        else {
            state.battleTab = CARDS[initialSel].type;
            state.battleSel = initialSel;
        }
    }
    $('#battleLog').textContent = '我方身上没有状态';
    setView(paramView);
    if (q.get('star') === '1' && initialSel != null) {
        setTimeout(() => openStar(initialSel, paramView), 160);
    }
})();
