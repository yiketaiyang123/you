(function () {
    'use strict';

    const CARDS = JSON.parse(document.getElementById('star-card-data').textContent);
    const DISPLAY_DOC = JSON.parse(document.getElementById('star-display-doc-data').textContent);
    const SHADOW_HTML = JSON.parse(document.getElementById('plugin-shadow-data').textContent);
    const host = document.getElementById('v7Host');
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = SHADOW_HTML;
    const q = (sel) => shadow.querySelector(sel);
    const qa = (sel) => Array.from(shadow.querySelectorAll(sel));
    const $ = (sel) => document.querySelector(sel);
    const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (s) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[s]));
    const attr = (v) => esc(v).replace(/`/g, '&#96;');

    const state = {
        screen: 'btl',
        tab: 'atk',
        sel: null,
        enemies: [
            { id: 'e0', name: '霜骨守卫', hp: 4600, max: 4600, tags: [] },
            { id: 'e1', name: '雾林狼', hp: 4600, max: 4600, tags: [] },
        ],
        hero: { hp: 9800, max: 9800, mp: 500, maxMp: 500, sp: 300, maxSp: 300, shield: 0 },
        lastAction: null,
        starIndex: null,
        starSource: 'btl',
        starFrameLoaded: false,
        toastTimer: null,
    };
    const tabs = {
        atk: CARDS.filter((c) => c.type === 'attack'),
        act: CARDS.filter((c) => c.type === 'action'),
    };
    const tabKeys = { attack: 'atk', action: 'act' };

    function pct(v, max) {
        return max ? Math.max(0, Math.min(100, (Number(v) || 0) / max * 100)) : 0;
    }

    function btnHTML(card, surface, selected) {
        const label = `${card.typeCn} ${card.title}，元素 ${card.elementText}`;
        if (surface === 'btl') {
            return `<button type="button" class="star-card-btn" data-star-card="${card.index}" data-surface="battle" aria-pressed="${selected ? 'true' : 'false'}" aria-label="${attr(label)}">${card.faceHtml}</button>`;
        }
        return `<button type="button" class="star-card-btn" data-star-card="${card.index}" data-surface="char" aria-label="${attr(label)}">${card.faceHtml}</button>`;
    }

    function renderDock() {
        q('#dockPool').innerHTML = (tabs[state.tab] || []).map((c) => btnHTML(c, 'btl', state.sel === c.index)).join('');
        qa('#dockTabs button').forEach((b) => b.classList.toggle('on', b.getAttribute('data-tab') === state.tab));
        renderDetail();
        updateChips();
        updateTip();
    }

    function renderDetail() {
        const el = q('#starBattleDetail');
        if (!el) return;
        if (state.sel != null) {
            el.innerHTML = CARDS[state.sel].briefHtml;
            el.scrollTop = 0;
            return;
        }
        if (state.lastAction) {
            el.innerHTML = `<div class="detail-empty"><small>上一手 · ${esc(state.lastAction.title)}</small><p>${esc(state.lastAction.text)}</p><p class="hint2">继续点牌查看下一张的文字明细；选中后，再点同一张牌面进入星纹展示。</p></div>`;
            return;
        }
        el.innerHTML = '<div class="detail-empty"><small>已选牌面</small><p>点下方技能牌选中，这里显示技能的<b>品质、类型、消耗、标签、效果、元素、组合词条与描述</b>。</p><p class="hint2">选中后：点敌方（或我方）目标施放；再点同一张牌面进入星纹展示。</p></div>';
    }

    function updateTip() {
        const tip = q('#dockTip');
        if (!tip) return;
        const sel = state.sel == null ? null : CARDS[state.sel];
        tip.textContent = sel
            ? `${sel.use.ally ? '点我方角色施放' : '点敌方目标施放'}「${sel.title}」 · 再点牌面看星纹`
            : '点牌 → 点目标；再点已选牌面看星纹';
    }

    function updateChips() {
        qa('#foeChips .chip').forEach((chip) => {
            const id = chip.getAttribute('data-id');
            const e = state.enemies.find((x) => x.id === id);
            if (!e) return;
            const bar = chip.querySelector('.c-hp .bar.hp i');
            const num = chip.querySelector('.c-hp .num');
            if (bar) bar.style.width = pct(e.hp, e.max) + '%';
            if (num) num.textContent = Math.round(e.hp) + ' / ' + e.max;
            const intent = chip.querySelector('.c-sub .intent');
            if (intent) intent.textContent = e.hp <= 0 ? '已击败' : (e.tags.length ? e.tags.join(' · ') : '普通攻击');
            chip.classList.toggle('star-dead', e.hp <= 0);
            const sel = state.sel == null ? null : CARDS[state.sel];
            chip.classList.toggle('star-targetable', !!sel && !sel.use.ally && e.hp > 0);
            chip.setAttribute('role', 'button');
            chip.setAttribute('tabindex', '0');
            chip.setAttribute('aria-label', `${e.name}，生命 ${Math.round(e.hp)}，点击作为技能目标`);
        });
        const hero = q('#allyChips .chip.a');
        if (hero) {
            const h = state.hero;
            const bar = hero.querySelector('.c-hp .bar.hp i');
            const num = hero.querySelector('.c-hp .num');
            if (bar) bar.style.width = pct(h.hp, h.max) + '%';
            if (num) num.textContent = Math.round(h.hp) + ' / ' + h.max;
            const res = hero.querySelector('.c-res');
            if (res) res.textContent = `MP ${h.mp} · SP ${h.sp}` + (h.shield > 0 ? ` · 护盾 ${h.shield}` : '');
            const sel = state.sel == null ? null : CARDS[state.sel];
            hero.classList.toggle('star-targetable', !!sel && sel.use.ally);
            hero.setAttribute('role', 'button');
            hero.setAttribute('tabindex', '0');
            hero.setAttribute('aria-label', `林言，生命 ${Math.round(h.hp)}，友方技能点击施放`);
        }
    }

    function renderCharacter() {
        const grid = q('#bagGrid');
        if (grid) {
            grid.className = 'bag-g cardgrid star-skill-bag';
            grid.innerHTML = CARDS.map((c) => btnHTML(c, 'char', false)).join('');
        }
        qa('#bagF button').forEach((b) => b.classList.toggle('on', b.getAttribute('data-bag') === 'skill'));
        const bagTitle = q('.bag .bag-hd > b');
        if (bagTitle) bagTitle.textContent = '技能牌位';
        const cnt = q('.bag .bag-cnt');
        if (cnt) cnt.textContent = CARDS.length + ' 张';
    }

    function showScreen(screen) {
        state.screen = screen === 'char' ? 'char' : (screen === 'prep' ? 'prep' : 'btl');
        qa('.seg [data-v7]').forEach((b) => b.classList.toggle('on', b.getAttribute('data-v7') === state.screen));
        qa('.scr').forEach((s) => s.classList.toggle('on', s.getAttribute('data-s') === state.screen));
        if (state.screen === 'btl') renderDock();
        else if (state.screen === 'char') renderCharacter();
    }

    function setBattleTab(tab) {
        if (!tabs[tab] || state.tab === tab) return;
        state.tab = tab;
        if (state.sel != null && CARDS[state.sel].type !== (tab === 'atk' ? 'attack' : 'action')) state.sel = null;
        renderDock();
    }

    function pickStar(index, surface) {
        if (surface === 'char') {
            openStar(index, 'char');
            return;
        }
        if (state.sel === index) openStar(index, 'btl');
        else {
            state.sel = index;
            renderDock();
        }
    }

    function toast(text) {
        const el = $('#starToast');
        if (!el) return;
        el.textContent = text;
        el.classList.add('show');
        clearTimeout(state.toastTimer);
        state.toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
    }

    function cast(card, allyFlag) {
        if (!card) return;
        if (allyFlag) {
            const h = state.hero;
            const heal = Math.min(card.use.heal, Math.max(0, h.max - h.hp));
            h.hp += heal;
            h.shield += card.use.shield;
            const bits = [];
            if (heal > 0) bits.push(`林言回复 ${heal} 点生命`);
            else bits.push('林言生命已满');
            if (card.use.shield > 0) bits.push(`获得 ${card.use.shield} 点护盾`);
            const text = bits.join('，') + '。';
            state.lastAction = { title: card.title, text };
            state.sel = null;
            renderDock();
            const sb = q('#statusBar .sb-empty');
            if (sb) sb.textContent = '已施放「' + card.title + '」 · ' + text;
            toast('已施放「' + card.title + '」 · ' + text);
            return;
        }
        const targets = state.enemies.filter((e) => e.hp > 0);
        if (!targets.length) { toast('没有可作用的目标'); return; }
        const dmg = card.use.damage;
        for (const e of targets) {
            if (dmg > 0) e.hp = Math.max(0, e.hp - dmg);
            if (card.use.statusNames.length) e.tags = e.hp > 0 ? card.use.statusNames.slice(0, 2) : [];
        }
        const names = targets.map((e) => e.name).join('、');
        const bits = [];
        if (dmg > 0) bits.push(`造成 ${dmg} 点伤害`);
        if (card.use.statusNames.length) bits.push(`施加 ${card.use.statusNames.join('、')}`);
        const text = `${names} ${bits.join('，')}。`;
        state.lastAction = { title: card.title, text };
        state.sel = null;
        renderDock();
        const sb = q('#statusBar .sb-empty');
        if (sb) sb.textContent = '已施放「' + card.title + '」 → ' + text;
        toast('已施放「' + card.title + '」 · ' + text);
    }

    function onChip(target) {
        if (!target || state.sel == null) {
            if (target) toast('先在下方点一张技能牌选中');
            return;
        }
        const card = CARDS[state.sel];
        const chip = target.closest('.chip');
        if (!chip) return;
        const id = chip.getAttribute('data-id');
        if (chip.classList.contains('e')) {
            if (card.use.ally) { toast('「' + card.title + '」是友方技能，点我方角色施放'); return; }
            const e = state.enemies.find((x) => x.id === id);
            if (!e || e.hp <= 0) { toast('这个目标已经被击败'); return; }
            cast(card, false);
        } else if (chip.classList.contains('a')) {
            if (!card.use.ally) { toast('「' + card.title + '」需要点敌方目标施放'); return; }
            cast(card, true);
        }
    }

    function openStar(index, source) {
        const card = CARDS[index];
        if (!card) return;
        state.starIndex = index;
        state.starSource = source;
        $('#starModal').hidden = false;
        $('#starBack').textContent = source === 'char' ? '← 返回角色' : '← 返回交战';
        $('#starSideBody').innerHTML = card.detailHtml;
        $('#starSideBody').scrollTop = 0;
        const frame = $('#starFrame');
        if (!state.starFrameLoaded) {
            state.starFrameLoaded = true;
            frame.addEventListener('load', () => setTimeout(postStar, 60), { once: true });
            frame.srcdoc = DISPLAY_DOC;
        } else postStar();
        setTimeout(() => $('#starBack').focus(), 60);
    }

    function postStar() {
        const frame = $('#starFrame');
        if (state.starIndex == null || !frame || !frame.contentWindow) return;
        frame.contentWindow.postMessage({ type: 'show-star', index: state.starIndex }, '*');
    }

    function closeStar() {
        if ($('#starModal').hidden) return;
        $('#starModal').hidden = true;
        state.starIndex = null;
        const back = state.starSource === 'char'
            ? q('#bagGrid .star-card-btn')
            : q('#dockPool .star-card-btn[aria-pressed="true"]');
        if (back) back.focus();
    }

    /* ---------- 绑定 ---------- */
    const battle = q('.scr[data-s="btl"]');
    if (battle) battle.classList.remove('vt-launch');

    const wrap = q('.dock-wrap');
    if (wrap) {
        const detail = document.createElement('aside');
        detail.id = 'starBattleDetail';
        detail.className = 'star-detail';
        detail.setAttribute('aria-live', 'polite');
        wrap.insertBefore(detail, q('#dockL') || null);
    }

    shadow.addEventListener('click', (event) => {
        const t = event.target;
        if (!(t instanceof Element)) return;
        const star = t.closest('.star-card-btn');
        if (star) {
            const idx = Number(star.getAttribute('data-star-card'));
            const surface = star.getAttribute('data-surface');
            pickStar(idx, surface === 'char' ? 'char' : 'btl');
            return;
        }
        const chip = t.closest('.chip');
        if (chip) { onChip(chip); return; }
        const seg = t.closest('.seg [data-v7]');
        if (seg) {
            const target = seg.getAttribute('data-v7');
            if (['prep', 'btl', 'char'].includes(target)) showScreen(target);
            return;
        }
        const tab = t.closest('#dockTabs button[data-tab]');
        if (tab) { setBattleTab(tab.getAttribute('data-tab') === 'act' ? 'act' : 'atk'); return; }
        const bag = t.closest('#bagF button[data-bag]');
        if (bag) {
            if (bag.getAttribute('data-bag') === 'skill') renderCharacter();
            else toast('原型只演示技能牌位');
            return;
        }
        if (t.closest('[data-v7]')) toast('原型只演示选牌、看星纹与施放流程');
    });
    shadow.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        const t = event.target;
        if (!(t instanceof Element)) return;
        if (t.matches('.chip')) { event.preventDefault(); onChip(t); }
    });

    $('#starBack').addEventListener('click', closeStar);
    document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeStar(); });
    window.addEventListener('message', (event) => {
        if (event.data && event.data.type === 'star-ready' && state.starIndex != null) postStar();
        if (event.data && event.data.type === 'star-close') closeStar();
    });

    /* ---------- 初始化（URL 参数可用来截图/验收指定状态） ---------- */
    const params = new URLSearchParams(location.search);
    const viewParam = params.get('view');
    const initial = viewParam === 'char' ? 'char' : (viewParam === 'prep' ? 'prep' : 'btl');
    const selParam = params.has('sel') && params.get('sel') !== '' ? Number(params.get('sel')) : null;
    const selCard = Number.isInteger(selParam) && CARDS[selParam] ? CARDS[selParam] : null;
    if (selCard) {
        state.tab = tabKeys[selCard.type] || 'atk';
        state.sel = selCard.index;
    }
    showScreen(initial);
    if (selCard && params.get('star') === '1') setTimeout(() => openStar(selCard.index, initial === 'char' ? 'char' : 'btl'), 180);
})();
