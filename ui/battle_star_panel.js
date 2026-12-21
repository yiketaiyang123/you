/**
 * ui/battle_star_panel.js
 * 席位 C · 正式交战页 ↔ 已验收共享星纹模块（star_card_model / star_card_view /
 * star_display_frame / star_card_style）之间的适配层。
 *
 * 职责：
 *   1. buildBattleStarModels：把正式战斗页真实卡对象（U.cards / cardsOf 输出）映射为
 *      StarCard 模型。选中身份只认稳定 starId；rawIndex 只用于当前数组内定位，不作跨刷新身份。
 *   2. starDockButtonHTML：真实主动元素卡（攻击/动作）输出星纹牌面按钮；旧卡/无效卡由调用方
 *      走旧牌兼容显示，本模块明确标出 isStarCard=false 与 compatReason，不伪装成有效星纹链。
 *   3. starBriefHTML：底部操作面板右框（.dock-wrap 内、手牌右侧）的简明技能信息
 *      （B 的 briefHtml，非完整数值链）；不写进战场 #combatSpell，也不触发 field.spell-open。
 *   4. updateStarDockButtons：按稳定 ID 调用 B 的 updateCardButtons 更新选中/可用态。
 *   5. STAR_PANEL_CSS / battleStarModalHTML / createStarPanel：Shadow DOM 内星纹展示层的
 *      CSS、标记与 iframe 控制器封装（消息来源、Esc、焦点、销毁均委托 B 的 createStarDisplay）。
 *
 * 边界：
 *   - 不读演示 STARCARDS / star_interaction_data / use 值，不带固定血量或演示结算。
 *   - 不扣血、不扣资源、不轮回合、不结算、不调用引擎；只产出展示 HTML 与 UI 状态。
 *   - 不依赖 battle_world / battle_cue_player 等未定战场试验模块。
 */
import { buildStarCard } from './star_card_model.js';
import { faceButtonHtml, briefHtml, updateCardButtons } from './star_card_view.js';
import { createStarDisplay, starDisplayModalHTML } from './star_display_frame.js';
import { STAR_CARD_CSS } from './star_card_style.js';

const ACTIVE_SLOTS = new Set(['attack', 'action']);
const COMPAT_SLOT_REASON = {
    passive: '被动技能不在此面板展开星纹',
    production: '生产技能不参与战斗元素组合',
    item: '消耗品仍按旧牌显示',
    unknown: '未确认技能类型',
};

/** C 席面板适配 CSS：B 的已定卡面/右框/详情样式 + 牌坞槽宽收口（沿用旧牌 108px 基准）。 */
export const STAR_PANEL_CSS = STAR_CARD_CSS + `
/* ---------- 交战面板适配（C 席） ---------- */
.dock-pool{align-items:center}
.dock-pool .star-card-btn{width:108px}
.dock-wrap .dock-brief{min-width:0}
/* 操作面板右框（.dock-wrap 内、手牌右侧）：沿用已定原型 .star-detail 的尺寸与自身滚动 */
.dock-wrap .star-detail{flex:0 0 322px;min-width:230px;max-width:360px;align-self:stretch;min-height:0;max-height:178px;
  overflow-y:auto;overscroll-behavior:contain;border:1px solid rgba(201,162,39,.24);border-radius:8px;
  background:rgba(0,0,0,.26);padding:7px 10px 8px;box-shadow:inset 0 0 20px rgba(0,0,0,.28);
  scrollbar-width:thin;scrollbar-color:#6c5b48 transparent}
.dock-wrap .star-detail::-webkit-scrollbar{width:5px}
.dock-wrap .star-detail::-webkit-scrollbar-thumb{background:#5d4e3e;border-radius:4px}
.dock-wrap .star-detail .detail-empty{font-size:11.5px;line-height:1.6;padding:2px}
.dock-wrap .star-detail .detail-empty small{font-size:10px;margin-bottom:4px}
.dock-wrap .star-detail .detail-empty .hint2{font-size:10px;margin-top:4px}
@media (max-width:860px){
  .dock-pool .star-card-btn{width:96px}
  .dock-wrap .star-detail{flex-basis:210px;min-width:150px;max-width:230px;max-height:150px;padding:6px 8px}
}
/* 矮屏侧栏牌坞（max-height:500px 且 min-width:560px）：右框改为同列内跟在牌坞之后，不挤坏 202px 侧栏 */
@media (max-height:500px) and (min-width:560px){
  .dock-wrap{flex-wrap:wrap}
  .dock-wrap .star-detail{flex:1 1 100%;min-width:0;max-width:none;max-height:120px}
}
`;

/**
 * 是否走新星纹牌面：攻击/动作槽 + 真实元素解析有效 + 组合链已识别。
 * 旧卡（未声明元素）与元素非法/越级卡返回 false，交给兼容显示。
 */
export function isStarCard(card) {
    return !!(card
        && ACTIVE_SLOTS.has(card.slot)
        && card.elementValid
        && card.resolved
        && card.resolved.valid !== false);
}

function compatReasonOf(star) {
    if (!star || typeof star !== 'object') return '无法建立技能卡模型';
    if (!ACTIVE_SLOTS.has(star.slot)) return COMPAT_SLOT_REASON[star.slot] || '非主动技能';
    if (star.elementError) return `元素组合未识别：${star.elementError}`;
    if (star.legacy) return '旧卡：未声明元素';
    return '不满足星纹卡条件';
}

/**
 * 真实战斗卡数组 → 星纹模型条目数组（保持传入顺序）。
 * @param {Array} rawCards U.cards / cardsOf 输出的当前手牌
 * @param {object|string} owner 归属角色（用于稳定 ID 的 ownerId）
 * @returns {Array<{raw,rawIndex,star,starId,isStarCard,compatReason,slot}>}
 */
export function buildBattleStarModels(rawCards, owner) {
    const list = Array.isArray(rawCards) ? rawCards : [];
    const seen = new Map();
    const out = [];
    list.forEach((raw, index) => {
        if (!raw || typeof raw !== 'object') return;
        const ownerArg = owner || (raw.ownerId ? { id: raw.ownerId } : { id: 'owner' });
        let star = null;
        try { star = buildStarCard(raw, ownerArg); } catch (_) { star = null; }
        let starId = star && star.id ? String(star.id) : '';
        if (!starId) {
            // 模型构建失败也给出仅限当前数组的兜底定位符，避免整块牌坞崩掉
            starId = `compat:${index}:${String(raw.name || 'card')}`;
        } else {
            const n = (seen.get(starId) || 0) + 1;
            seen.set(starId, n);
            if (n > 1) starId = `${starId}#${n}`;
        }
        const ok = isStarCard(star);
        out.push({
            raw,
            rawIndex: index,
            star,
            starId,
            isStarCard: ok,
            compatReason: ok ? '' : compatReasonOf(star),
            slot: star && star.slot ? star.slot : 'unknown',
        });
    });
    return out;
}

/** 按稳定 ID 在当前模型数组里找条目（不使用数组下标当身份）。 */
export function findStarEntry(models, starId) {
    if (!Array.isArray(models) || !starId) return null;
    return models.find((m) => m && m.starId === starId) || null;
}

/**
 * 星纹牌面按钮 HTML（仅主动元素卡）。旧卡/无效卡返回空串，由调用方走兼容显示。
 * options: { selected, disabled, reason, surface }
 */
export function starDockButtonHTML(entry, options = {}) {
    if (!entry || !entry.isStarCard || !entry.star) return '';
    return faceButtonHtml(entry.star, {
        selected: !!options.selected,
        disabled: !!options.disabled,
        reason: options.reason == null ? '' : String(options.reason),
        surface: options.surface || 'battle',
    });
}

/** 底部操作面板右框的简明技能信息：B 的 briefHtml（不铺完整数值链）。旧卡也如实显示降级说明。 */
export function starBriefHTML(star) {
    return briefHtml(star && typeof star === 'object' ? star : null, {});
}

/**
 * 按稳定 ID 更新牌坞内按钮的选中/可用态（委托 B 的 updateCardButtons）。
 * root 必须是牌坞容器，避免误改右框/展示层里同样带 data-star-id 的节点。
 */
export function updateStarDockButtons(root, options = {}) {
    if (!root || typeof root.querySelectorAll !== 'function') return 0;
    return updateCardButtons(root, {
        selectedId: options.selectedId == null ? null : String(options.selectedId),
        availability: Array.isArray(options.availability) ? options.availability : [],
    });
}

/** 展示层标记（挂进 Shadow DOM 一次；返回交战入口的返回按钮文案）。 */
export function battleStarModalHTML() {
    return starDisplayModalHTML({
        backLabel: '← 返回交战',
        kicker: '星纹展示',
        kickerSub: '仅展示当前技能',
        frameTitle: '技能星纹展示',
    });
}

/**
 * 宿主侧展示层控制器封装：委托 B 的 createStarDisplay。
 * options: { modal, frame, side?, back?, messageTarget?, keyTarget?, source?, onOpen?, onClose? }
 */
export function createStarPanel(options = {}) {
    const display = createStarDisplay({
        modal: options.modal,
        frame: options.frame,
        side: options.side || null,
        back: options.back || null,
        messageTarget: options.messageTarget || null,
        keyTarget: options.keyTarget || null,
        source: options.source || 'battle',
        onOpen: typeof options.onOpen === 'function' ? options.onOpen : null,
        onClose: typeof options.onClose === 'function' ? options.onClose : null,
    });
    return {
        open: (card, opts) => display.open(card, Object.assign({ source: options.source || 'battle' }, opts || {})),
        update: (card) => display.update(card),
        close: () => display.close(),
        isOpen: () => display.isOpen(),
        getCard: () => display.getCard(),
        handleMessage: (event) => display.handleMessage(event),
        handleKeydown: (event) => display.handleKeydown(event),
        destroy: () => display.destroy(),
    };
}

export default {
    STAR_PANEL_CSS,
    buildBattleStarModels,
    findStarEntry,
    isStarCard,
    starDockButtonHTML,
    starBriefHTML,
    updateStarDockButtons,
    battleStarModalHTML,
    createStarPanel,
};
