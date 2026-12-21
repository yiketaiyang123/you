/* 角色档案 · 星纹技能牌交互。由 tools/preview_role_archive_star.mjs 注入到角色档案底稿。 */
(() => {
    'use strict';
    const payload = (id) => JSON.parse(document.getElementById(id).textContent);
    const CARDS = payload('star-role-data');
    const DISPLAY_DOC = payload('star-role-display-doc');
    const state = { filter: 'all', sel: null, starIndex: null, starFrameLoaded: false, autoOpened: false };
    const FILTERS = [
        ['all', '全部', 6],
        ['attack', '攻击', 2],
        ['action', '动作', 4],
        ['passive', '被动', 0],
        ['production', '生产', 0]
    ];
    const pop = document.getElementById('starRolePopover');
    const modal = document.getElementById('starModal');
    const frame = document.getElementById('starFrame');
    const side = document.getElementById('starSideBody');
    const back = document.getElementById('starBack');

    const matches = (card, filter) => filter === 'all' || card.type === filter;
    const activeBag = () => document.querySelector('.wv-bagcard');

    function setPressed() {
        document.querySelectorAll('.star-role-grid .star-card-btn').forEach((btn) => {
            const i = Number(btn.getAttribute('data-star-role-card'));
            btn.setAttribute('aria-pressed', String(state.sel === i));
        });
    }

    function hidePopover() {
        if (pop) pop.hidden = true;
        state.sel = null;
        setPressed();
    }

    function showPopover(index, button) {
        if (!pop || !button) return;
        const card = CARDS[index];
        pop.innerHTML = '<div class="role-pop-kicker">技能梗概</div>'
            + '<div class="role-pop-body">' + card.briefHtml + '</div>'
            + '<div class="role-pop-hint">再点一次牌面进入星纹展示</div>';
        pop.hidden = false;
        pop.className = 'star-role-pop';

        const grid = button.closest('.star-role-grid');
        const buttons = grid ? [...grid.querySelectorAll('.star-card-btn')] : [];
        const col = buttons.indexOf(button) % 3;
        const r = button.getBoundingClientRect();
        const gap = 10, edge = 8, preferred = 300, minW = 196;
        const wantSide = col === 2 ? 'left' : 'right';
        const available = wantSide === 'left' ? r.left - gap - edge : innerWidth - edge - (r.right + gap);
        const width = Math.max(180, Math.min(preferred, available));
        pop.style.width = width + 'px';
        const popW = pop.offsetWidth, popH = pop.offsetHeight;
        let side = wantSide;
        if (side === 'right' && r.right + gap + popW > innerWidth - edge) side = 'left';
        if (side === 'left' && r.left - gap - popW < edge) side = 'right';
        let left = side === 'left' ? r.left - gap - popW : r.right + gap;
        left = Math.max(edge, Math.min(left, innerWidth - edge - popW));
        let top = r.top;
        if (top + popH > innerHeight - edge) top = innerHeight - edge - popH;
        top = Math.max(edge, top);
        pop.style.left = Math.round(left) + 'px';
        pop.style.top = Math.round(top) + 'px';
        pop.classList.add(side === 'left' ? 'open-left' : 'open-right');
    }

    function selectCard(index, button) {
        state.sel = index;
        setPressed();
        showPopover(index, button);
    }

    function renderChips(bag) {
        const chips = bag.querySelector('.wv-chips');
        if (!chips) return;
        chips.innerHTML = FILTERS.map(([key, label, count]) => (
            '<button type="button" class="wv-chip' + (state.filter === key ? ' on' : '')
            + '" data-star-role-filter="' + key + '" aria-pressed="' + (state.filter === key) + '">'
            + label + ' ' + count + '</button>'
        )).join('');
    }

    function renderStars(grid) {
        const visible = CARDS.filter((card) => matches(card, state.filter));
        if (!visible.length) {
            grid.innerHTML = '<p class="star-role-empty">该分类暂无技能。</p>';
            return;
        }
        grid.innerHTML = visible.map((card) => {
            const index = CARDS.indexOf(card);
            const pressed = state.sel === index;
            return '<button type="button" class="star-card-btn" data-star-role-card="' + index
                + '" aria-pressed="' + pressed + '" aria-label="' + card.title + '，' + card.quality + '，' + card.typeCn + '">'
                + card.faceHtml + '</button>';
        }).join('');
    }

    function applyToBag() {
        const bag = activeBag();
        if (!bag) return;
        const tab = bag.querySelector('[data-wv-tab="skill"]');
        const isSkill = tab && (tab.getAttribute('aria-pressed') === 'true' || tab.classList.contains('on'));
        if (!isSkill) {
            if (state.sel != null || (pop && !pop.hidden)) hidePopover();
            return;
        }
        const small = tab.querySelector('small');
        if (small && small.textContent !== '6') small.textContent = '6';
        const grid = bag.querySelector('.wv-skillgrid');
        if (!grid) return;
        if (grid.classList.contains('star-role-grid')) return;
        state.filter = 'all';
        state.sel = null;
        pop.hidden = true;
        grid.classList.add('star-role-grid');
        renderChips(bag);
        renderStars(grid);
    }

    function postStar() {
        if (state.starIndex == null) return;
        try {
            frame.contentWindow.postMessage({ type: 'show-star', index: state.starIndex }, '*');
        } catch (_) { /* 状态待下一帧重发 */ }
    }

    function openStar(index) {
        const card = CARDS[index];
        if (!card) return;
        state.starIndex = index;
        pop.hidden = true;
        modal.hidden = false;
        back.textContent = '← 返回角色档案';
        side.innerHTML = card.detailHtml;
        side.scrollTop = 0;
        if (!state.starFrameLoaded) {
            state.starFrameLoaded = true;
            frame.addEventListener('load', postStar);
            frame.srcdoc = DISPLAY_DOC;
        } else {
            postStar();
        }
        setTimeout(() => { try { back.focus({ preventScroll: true }); } catch (_) {} }, 0);
    }

    function closeStar() {
        modal.hidden = true;
        state.starIndex = null;
        const selected = state.sel == null ? null : document.querySelector('.star-role-grid .star-card-btn[data-star-role-card="' + state.sel + '"]');
        if (selected) showPopover(state.sel, selected);
    }

    document.addEventListener('click', (event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (!target) return;
        const cardButton = target.closest('.star-role-grid .star-card-btn');
        if (cardButton) {
            event.preventDefault();
            event.stopImmediatePropagation();
            const index = Number(cardButton.getAttribute('data-star-role-card'));
            if (state.sel === index) openStar(index);
            else selectCard(index, cardButton);
            return;
        }
        const filterButton = target.closest('[data-star-role-filter]');
        if (filterButton) {
            event.preventDefault();
            event.stopImmediatePropagation();
            const next = filterButton.getAttribute('data-star-role-filter');
            const bag = activeBag();
            if (next && next !== state.filter && bag) {
                state.filter = next;
                state.sel = null;
                pop.hidden = true;
                renderChips(bag);
                const grid = bag.querySelector('.star-role-grid');
                if (grid) renderStars(grid);
            }
            return;
        }
        if (target.closest('#starRolePopover')) return;
        if (modal && !modal.hidden) return;
        if (pop && !pop.hidden) hidePopover();
    }, true);

    window.addEventListener('message', (event) => {
        const data = event.data || {};
        if (data.type === 'star-ready' && state.starIndex != null) postStar();
        if (data.type === 'star-close') closeStar();
    });
    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        if (modal && !modal.hidden) closeStar();
        else if (state.sel != null) hidePopover();
    });
    back.addEventListener('click', closeStar);
    document.addEventListener('scroll', (event) => {
        const t = event.target;
        if (t instanceof Element && t.closest('#starRolePopover')) return;
        if (modal && !modal.hidden) return;
        if (state.sel != null) hidePopover();
    }, true);
    window.addEventListener('resize', () => {
        if (state.sel != null) hidePopover();
    });

    let tries = 0;
    function boot() {
        const tab = document.querySelector('.wv-bagcard [data-wv-tab="skill"]');
        if (!tab) {
            if (tries++ < 80) setTimeout(boot, 120);
            return;
        }
        if (!state.autoOpened) {
            state.autoOpened = true;
            const current = document.querySelector('.wv-bagcard [data-wv-tab][aria-pressed="true"]');
            if (!current || current.getAttribute('data-wv-tab') !== 'skill') tab.click();
        }
        applyToBag();
    }
    setTimeout(boot, 120);
    new MutationObserver(() => applyToBag()).observe(document.body, { childList: true, subtree: true });
})();
