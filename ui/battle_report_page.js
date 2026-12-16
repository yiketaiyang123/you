/**
 * ui/battle_report_page.js — 插件面板「战报」页
 * ============================================================================
 * 这一页**只记录战报**，不是对战入口（对战界面只在正文交战牌 / 设置页测试里打开）。
 * 顶部二级切换：
 *   战报    —— 收战时存下的战斗记录（最多 20 条），可展开看详情与战报原文
 *   词条表  —— 全部 61 条词条的详细效果，按分类 / 动词筛选，可搜索
 *
 * 词条数据只有一个来源：src/lexicon_data.js（口径 = docs/战斗词条表.md v1.10）。
 * 这里只做展示，不重新解释规则；数值、等级区间、部位、冲突全部现读数据。
 *
 * 视觉：与角色档案（.wv-root）/ 地图册（.at-atlas）/ 工坊（.wf-root）同一套
 * 「暗金星盘」语言 —— 深蓝黑底 + 金线描边 + Georgia 衬线标题。样式仍由本文件
 * 自注入（前缀 wr-），不依赖 style.css，行为与 data-wr-* 契约不变。
 */

import { LEXICON, ATTR_ELEM, valueAt } from '../src/lexicon_data.js';
import { verbOf, describeValue, QUALITIES } from '../src/lexicon_build.js';

const CSS_ID = 'wr-report-css';
const CSS = `
.wr-root{
  --wr-card:#161b29;--wr-card2:#1d2334;--wr-line:#b99a5e45;--wr-hair:#ffffff1c;
  --wr-ink:#eee9dd;--wr-sub:#c1bdba;--wr-dim:#8d8a86;--wr-gold:#efcd87;--wr-gold2:#ffebbe;
  --wr-bad:#e0705f;--wr-ok:#7fd6a4;--wr-blue:#8fb4d6;
  color:var(--wr-ink);font:13px/1.6 system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;
  background:#0d101a;min-height:calc(100vh - 132px);
  padding:10px 10px 14px;display:flex;flex-direction:column;gap:9px;container-type:inline-size;min-width:0;
}
.wr-root *{box-sizing:border-box;min-width:0}
.wr-root :is(button,input){font-family:inherit}
.wr-root [hidden]{display:none!important}

/* 顶部 hero：与工坊 / 角色档案同款 */
.wr-hero{
  position:relative;isolation:isolate;overflow:hidden;display:flex;flex-direction:column;gap:10px;
  padding:15px 14px;border:1px solid var(--wr-line);border-radius:12px;
  background:radial-gradient(ellipse at 15% 80%,#54476b66,transparent 60%),linear-gradient(112deg,#302f43,#182236 65%,#101622);
}
.wr-hero:before{
  content:"";position:absolute;right:-55px;top:-118px;width:226px;height:226px;z-index:-1;opacity:.4;border-radius:50%;
  background:repeating-conic-gradient(#d6b477 0 1deg,transparent 1deg 6deg);
  mask:radial-gradient(circle,transparent 46%,black 47% 48%,transparent 49% 60%,black 61% 67%,transparent 68%);
  border:1px solid #e2bc69;
}
.wr-title small{display:block;font-size:11px;letter-spacing:.24em;color:#eed3a0}
.wr-title h2{margin:3px 0 0;font:700 22px/1.25 Georgia,"Songti SC",serif;letter-spacing:2px;color:var(--wr-gold2)}

/* 二级切换 */
.wr-seg{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
.wr-seg button{
  height:36px;border-radius:9px;border:1px solid #ffffff17;background:#ffffff05;color:#c9c9d6;
  font-size:13px;cursor:pointer;
}
.wr-seg button:hover{border-color:#dfbd76}
.wr-seg button.on{color:#ffe2a1;border-color:#b58b4e;background:linear-gradient(#59432c,#362a22);font-weight:600}

/* 内容卡 */
.wr-sec{
  display:flex;flex-direction:column;gap:8px;padding:12px;border:1px solid var(--wr-line);border-radius:12px;
  background:linear-gradient(120deg,#1d2130,#121620);
}
.wr-head{display:flex;align-items:baseline;gap:8px}
.wr-head h3{margin:0;font:600 14px Georgia,"Songti SC",serif;letter-spacing:1px;color:#e4c791}
.wr-head span{color:var(--wr-dim);font-size:11px}
.wr-head .wr-sp{flex:1 1 auto}
.wr-hint{margin:0;font-size:11.5px;line-height:1.65;color:var(--wr-sub)}

.wr-btn{
  height:28px;padding:0 10px;border-radius:7px;border:1px solid var(--wr-hair);background:#ffffff05;
  color:#c9c9d6;font-size:12px;cursor:pointer;white-space:nowrap;
}
.wr-btn:hover{border-color:#dfbd76;color:#ffe2a1}
.wr-btn.danger:hover{border-color:#d55746aa;color:#f09a8c}

.wr-empty{
  border:1px dashed #c9a56655;border-radius:10px;padding:26px 14px;text-align:center;
  color:var(--wr-dim);font-size:12px;background:#ffffff04;
}

/* 战报记录 */
.wr-rec{
  border:1px solid var(--wr-hair);border-left:3px solid #8d8a86;border-radius:9px;margin-bottom:6px;overflow:hidden;
  background:linear-gradient(105deg,#272d40,#171b29);
}
.wr-rec.win{border-left-color:#efcd87}
.wr-rec.lose{border-left-color:#d55746}
.wr-rec.esc{border-left-color:#7fa3c4}
.wr-rec-hd{
  width:100%;display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;padding:9px 10px;border:0;background:transparent;
  color:inherit;text-align:left;cursor:pointer;font:inherit;
}
.wr-badge{
  flex:0 0 auto;width:30px;height:30px;border-radius:50%;display:grid;place-items:center;
  font:700 13px Georgia,serif;border:1px solid var(--wr-hair);color:var(--wr-sub);background:#ffffff06;
}
.wr-badge.win{border-color:#deb972;color:#f8dfac;background:radial-gradient(circle,#484059,#18182b)}
.wr-badge.lose{border-color:#d55746aa;color:#f09a8c;background:#5b352733}
.wr-badge.esc{border-color:#7fa3c4aa;color:#a9cfe6;background:#22303f}
.wr-rec-main{flex:1 1 auto;min-width:0}
.wr-rec-main b{display:block;font-size:13px;color:#ffe5b4;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wr-rec-main small{display:block;color:var(--wr-dim);font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wr-rec-stat{flex:1 1 100%;padding-left:40px;color:var(--wr-sub);font-size:11px;text-align:left;font-variant-numeric:tabular-nums}
.wr-rec-body{border-top:1px solid var(--wr-hair);padding:10px 10px 12px;display:flex;flex-direction:column;gap:8px}
.wr-kv{display:flex;flex-wrap:wrap;gap:6px;margin:0}
.wr-kv span{
  border:1px solid var(--wr-hair);border-radius:7px;padding:3px 8px;background:#ffffff05;
  color:var(--wr-sub);font-size:11.5px;
}
.wr-kv b{color:#ffe5b4;font-weight:600;font-variant-numeric:tabular-nums}
.wr-pool{display:flex;flex-wrap:wrap;gap:6px;margin:0}
.wr-pool span{border:1px solid var(--wr-hair);border-radius:8px;padding:4px 8px;font-size:11px;color:var(--wr-sub);background:#ffffff05}
.wr-pool span.down{border-color:#d5574688;color:#f09a8c;background:#5b352733}
.wr-pre{
  margin:0;padding:9px 10px;background:#10131d;border:1px solid var(--wr-hair);border-radius:9px;
  font-size:11px;line-height:1.7;white-space:pre-wrap;word-break:break-word;max-height:320px;overflow:auto;color:#c4ccdb;
}

/* 词条表：筛选 */
.wr-tools{display:flex;flex-wrap:wrap;gap:6px;margin:0}
.wr-search{
  flex:1 1 160px;min-width:0;height:34px;border:1px solid var(--wr-hair);background:#141926;color:var(--wr-ink);
  border-radius:7px;padding:0 9px;font-size:12.5px;
}
.wr-search:focus-visible{outline:2px solid #edcf82;outline-offset:1px}
.wr-chip{
  border:1px solid #ffffff17;background:#ffffff05;color:#c9c9d6;border-radius:7px;
  padding:5px 10px;font-size:12px;cursor:pointer;
}
.wr-chip:hover{border-color:#dfbd76}
.wr-chip.on{color:#ffe2a1;border-color:#b58b4e;background:linear-gradient(#59432c,#362a22)}

.wr-rules{border:1px solid #c9a56644;border-radius:10px;background:#151a26;padding:10px 12px}
.wr-rules summary{cursor:pointer;font-size:12px;color:var(--wr-gold)}
.wr-rules ul{margin:8px 0 0;padding-left:18px;color:var(--wr-sub);font-size:11.5px;line-height:1.7}
.wr-rules li{margin:3px 0}

/* 词条表：分组与条目 */
.wr-grp{margin:8px 2px 2px;display:flex;align-items:baseline;gap:8px;padding-bottom:4px;border-bottom:1px solid var(--wr-hair)}
.wr-grp b{font:600 13px Georgia,"Songti SC",serif;letter-spacing:1px;color:#e4c791}
.wr-grp span{color:var(--wr-dim);font-size:11px}
.wr-lex{
  border:1px solid var(--wr-hair);border-left:3px solid var(--wr-hair);border-radius:9px;
  background:linear-gradient(105deg,#272d40,#171b29);padding:10px 12px;margin-bottom:6px;
}
.wr-lex.v-获得{border-left-color:#7fd6a4}
.wr-lex.v-施加{border-left-color:#e0705f}
.wr-lex.v-附加{border-left-color:#efcd87}
.wr-lex-hd{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.wr-lex-hd b{font-size:13px;color:#ffe5b4}
.wr-tag{border:1px solid var(--wr-hair);border-radius:6px;padding:1px 6px;font-size:10.5px;color:var(--wr-sub);background:#ffffff05}
.wr-tag.v-获得{border-color:#7fd6a477;color:#a9e3c2}
.wr-tag.v-施加{border-color:#e0705f77;color:#f0a79b}
.wr-tag.v-附加{border-color:#efcd8777;color:#ffe2a1}
.wr-tag.lv{margin-left:auto;color:var(--wr-dim)}
.wr-note{color:var(--wr-sub);font-size:11.5px;margin:6px 0 0;line-height:1.65}
.wr-meta{color:var(--wr-dim);font-size:11px;margin:4px 0 0}
.wr-vals{display:flex;flex-wrap:wrap;gap:5px;margin:7px 0 0}
.wr-vals span{border:1px solid var(--wr-hair);border-radius:7px;padding:2px 7px;font-size:11px;color:var(--wr-sub);background:#ffffff05}
.wr-vals span i{font-style:normal;color:var(--wr-dim);margin-right:4px}
.wr-warn{color:#f0a79b;font-size:11px;margin:6px 0 0;line-height:1.6}

@container (min-width:620px){
  .wr-hero,.wr-sec{padding:16px 20px}
}
@container (max-width:350px){
  .wr-rec-stat{padding-left:0}
}
`;

const CATS = [
    { key: 'all', label: '全部' },
    { key: 'counter', label: '六类对抗' },
    { key: 'attrcheck', label: '属性检定' },
    { key: 'dmg', label: '伤害与穿透' },
    { key: 'check', label: '战斗检定' },
    { key: 'survive', label: '生存与减伤' },
    { key: 'trigger', label: '触发' },
    { key: 'sure', label: '必中' },
];
const VERBS = ['all', '获得', '施加', '附加'];

const SLOT_CN = { weapon: '武器', skill: '技能', armor: '防具', accessory: '饰品', item: '道具', any: '任意' };
const TYPE_CN = { attr: '属性（常驻）', status: '状态（须写时机+持续）', stack: '附加（跟本次攻击）' };

const GROUP_INFO = {
    duanjiang: { name: '断江', desc: '打断动作 · 4 级起' },
    luanxing: { name: '乱星', desc: '干扰攻击 · 4 级起' },
    zhentian: { name: '镇天', desc: '打断 + 干扰 · 5 级起' },
    shihai: { name: '蚀海', desc: '持续伤害 · 3 级起' },
    juchao: { name: '拒潮', desc: '防反回盾 · 5 级起' },
    jichuan: { name: '汲川', desc: '防反回血 · 5 级起' },
    check_up: { name: '五维检定 +', desc: '属性类 · 2 级起' },
    check_down: { name: '五维检定 −', desc: '负面状态 · 3 级起' },
    dmg: { name: '伤害与穿透', desc: '附加类 · 跟着本次攻击走' },
    check: { name: '战斗检定', desc: '命中 / 闪避 / 先攻 / 抵抗' },
    survive: { name: '生存与减伤', desc: '回复 / 护盾 / 坚固 / 格挡 / 偏斜 / 反震 / 援护' },
    trigger: { name: '触发', desc: '反击 / 协同' },
    sure: { name: '必中', desc: '6 级专属' },
};

/** 引擎结算口径（协议 + v7 引擎的实际行为），词条表里逐条展示。 */
const HOOK_DETAIL = {
    interrupt_action: '敌方执行［动作］时与施法者做属性对抗：失败则该次动作被打断，并吃一次罚伤。6 级额外：对抗检定 +5。',
    disrupt_attack: '敌方执行［攻击］时与施法者做属性对抗：失败则该次攻击 50% 落空，并吃一次罚伤。6 级额外：对抗检定 +5。',
    suppress_both: '敌方执行［动作］或［攻击］时对抗：失败则动作被打断（攻击 50% 落空），并吃一次罚伤。6 级额外：对抗检定 +5。',
    dot_pct: '命中后每回合按目标最大生命百分比掉血，持续回合按等级；附带一条随机负面（减检定 / 减命中 / 减闪避 / 减抵抗，等级与蚀海相同）。',
    guard_shield: '敌方攻击施法者时对抗：成功则这次攻击被打断、获得按最大生命百分比的护盾、并附带一条正面状态（2 回合）。只挡攻击不挡动作。',
    guard_heal: '与拒潮同构，把护盾换成真实回复。',
    flat_dmg: '直接加进本次伤害的固定点数（走伤害点数曲线），不参与倍率。',
    true_dmg: '无视减免与抗性的真实伤害，命中后直接结算。',
    ignore_shield: '按百分比无视目标护盾（护盾吸收打折）。',
    armor_pen: '按百分比削减目标防御（护甲率 = 防御 ÷ (防御 + 2000)）。',
    check_up: '五维检定加值（d20 加值）。属性类：装备 / 被动写［常驻］，主动技要写成「获得N级X + 时机 + 持续」。',
    check_down: '五维检定减值，负面状态：先过对方的抵抗检定，挂上后按持续回合生效。',
    hit_up: '命中检定加值。', hit_down: '命中检定减值（负面，先过抵抗）。',
    eva_up: '闪避检定加值。', eva_down: '闪避检定减值（负面，先过抵抗）。',
    init_up: '先攻加值：每回合重掷先攻时的排序权。',
    resist_up: '状态抵抗加值：抵抗负面状态时加值。',
    resist_down: '状态抵抗减值（负面，先过抵抗）。',
    heal: '释放时按目标最大生命百分比立即回复。',
    shield: '释放时按目标最大生命百分比生成护盾，先于生命扣除。',
    fortify: '减伤百分比：受到的伤害按比例减少。',
    block: '按次格挡：受击时按百分比减伤，每挡一次消耗一次；对抗体质。',
    deflect: '按次偏斜：受击时按百分比减伤，每挡一次消耗一次；对抗精神。',
    thorns: '反震：受击时按对方本次伤害的百分比反弹给攻击者。',
    cover: '援护：替同屏可见的友方承担伤害的百分比。',
    counter: '反击：被攻击后对攻击者追加一次固定点数伤害。',
    assist: '协同：同屏友方攻击同一目标时，追加一次固定点数伤害。',
    sure_hit: '该次攻击必定命中，跳过命中检定（等级只有 6）。',
};

const RULES = [
    '词条数 = 品质等级（普通 1 / 优良 2 / 稀有 3 / 史诗 4 / 传说 5 / 神话 6）；技能没有「基础条目」，威力与消耗是基础数值。',
    '一条效果行最多 2 条词缀；总词缀数必须等于品质等级（生成器会按每行不超过 2 条紧凑排版）。',
    '词缀等级区间 = [⌈品质等级 ÷ 2⌉, 品质等级]，且不得越过词条自身的起始等级与上限。',
    '同一件物品 / 技能内不得出现同名词条（跨行也不行）。想要更强就把那一条升到更高等级，不是堆两条。',
    '镇天不与断江、乱星并存；拒潮与汲川二选一。',
    '动词只有三个：［获得］（自身或友方）、［施加］（给敌方挂负面）、［附加］（本次伤害附带）。用错整条无效。',
    '［常驻］只能用于属性类；状态类必须同时写「时机」与「持续」。主动技上的属性类词条也要写成限时状态。',
    '被动技能只能用「获得」与「附加」，禁用一切「施加」，且只能作用［自身］。',
    '部位白名单只约束装备与技能；道具不受部位限制，但只能带状态类。',
    '光环：装备光环只有武器能带（按品质取 史 1 / 传 2 / 神 3 级），拿在身上就生效；技能光环是领域 4 / 法则 5 / 权柄 6 级，需要释放。每角色只能有 1 个领域。普通驱散驱不掉光环。',
];

const S = {
    view: 'report',      // report | lexicon
    q: '',
    cat: 'all',
    verb: 'all',
    open: {},            // 记录 id → 是否展开
    allOpen: false,
    host: null,
    ctx: null,
    bound: false,
};

function esc(s) {
    return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function num(v, d = 0) { const n = Number(v); return Number.isFinite(n) ? n : d; }

function ensureCss() {
    if (typeof document === 'undefined' || document.getElementById(CSS_ID)) return;
    const st = document.createElement('style');
    st.id = CSS_ID;
    st.textContent = CSS;
    document.head.appendChild(st);
}

function catOf(e) {
    if (e.cat === 'counter') return 'counter';
    if (e.cat === 'check') return 'attrcheck';
    return e.group || 'other';
}

function groupKeyOf(e) {
    if (e.cat === 'counter') return e.group;          // duanjiang / luanxing / ...
    if (e.cat === 'check') return e.group;            // check_up / check_down
    return e.group;                                   // dmg / check / survive / trigger / sure
}

function constraintsOf(e) {
    const out = [];
    if (e.conflictsWith && e.conflictsWith.length) {
        out.push('不与' + e.conflictsWith.map(g => (GROUP_INFO[g] ? GROUP_INFO[g].name : g)).join('、') + '并存');
    }
    if (e.group === 'juchao' || e.group === 'jichuan') out.push('拒潮与汲川二选一');
    if (e.turns) {
        const parts = Object.keys(e.turns).map(lv => lv + '级' + e.turns[lv] + '回合');
        out.push('持续回合按等级：' + parts.join(' / '));
    }
    if (e.maxTrigger) out.push('每场最多触发 ' + e.maxTrigger + ' 次');
    if (e.missRate) out.push('对抗失败时攻击 ' + Math.round(e.missRate * 100) + '% 落空');
    if (e.onGuardBuff) out.push('成功时附带【' + e.onGuardBuff + '】' + (e.buffTurns || 2) + ' 回合');
    if (e.hook === 'block' || e.hook === 'deflect') out.push('按次消耗：持续段写「N 次受击」');
    if (e.hook === 'dot_pct') out.push('附带负面由插件随机抽，等级与蚀海相同');
    if (e.lvMin > 1) out.push(e.lvMin + ' 级起');
    if (e.lvMax < 6) out.push('最高 ' + e.lvMax + ' 级');
    return out;
}

function entryHTML(e) {
    const verb = verbOf(e);
    const lv = [];
    for (let n = e.lvMin; n <= e.lvMax; n++) {
        const v = valueAt(e, n);
        if (v === null) continue;
        lv.push('<span><i>' + n + '级</i>' + esc(describeValue(e, n)) + '</span>');
    }
    const slots = (e.slots || []).map(s => SLOT_CN[s] || s).join(' / ');
    const attr = e.attr && ATTR_ELEM[e.attr] ? ATTR_ELEM[e.attr].cn : '';
    const cons = constraintsOf(e);
    return '<div class="wr-lex v-' + verb + '" data-lex="' + esc(e.id) + '">'
        + '<div class="wr-lex-hd"><b>' + esc(e.name) + '</b>'
        + '<span class="wr-tag v-' + verb + '">' + verb + '</span>'
        + '<span class="wr-tag">' + esc(TYPE_CN[e.type] || e.type) + '</span>'
        + (attr ? '<span class="wr-tag">' + esc(attr) + '</span>' : '')
        + '<span class="wr-tag lv">' + e.lvMin + '–' + e.lvMax + ' 级</span></div>'
        + (e.note ? '<p class="wr-note">' + esc(e.note) + '</p>' : '')
        + '<p class="wr-meta">部位：' + esc(slots || '—')
        + (e.vs && ATTR_ELEM[e.vs] ? ' · 对抗属性：' + esc(ATTR_ELEM[e.vs].cn) : '')
        + (e.doc ? ' · 出处：' + esc(e.doc) : '') + '</p>'
        + '<div class="wr-vals">' + lv.join('') + '</div>'
        + (HOOK_DETAIL[e.hook] ? '<p class="wr-note">结算：' + esc(HOOK_DETAIL[e.hook]) + '</p>' : '')
        + (cons.length ? '<p class="wr-warn">约束：' + esc(cons.join('；')) + '</p>' : '')
        + '</div>';
}

function lexiconHTML() {
    const q = S.q.trim().toLowerCase();
    const list = LEXICON.filter(e => {
        if (S.cat !== 'all' && catOf(e) !== S.cat) return false;
        if (S.verb !== 'all' && verbOf(e) !== S.verb) return false;
        if (q) {
            const hay = (e.name + ' ' + e.id + ' ' + (e.note || '') + ' ' + (HOOK_DETAIL[e.hook] || '')).toLowerCase();
            if (!hay.includes(q)) return false;
        }
        return true;
    });
    const groups = new Map();
    list.forEach(e => {
        const k = groupKeyOf(e);
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(e);
    });
    let html = '<div class="wr-head"><h3>战斗词条表</h3><span>共 ' + LEXICON.length + ' 条 · 当前筛出 ' + list.length + ' 条</span></div>'
        + '<div class="wr-tools">'
        + '<input class="wr-search" id="wr-q" placeholder="搜词条名 / 效果（如 护盾、破甲、力量）" value="' + esc(S.q) + '">'
        + '</div>'
        + '<div class="wr-tools">'
        + CATS.map(c => '<button type="button" class="wr-chip' + (S.cat === c.key ? ' on' : '') + '" data-wr-cat="' + c.key + '">' + esc(c.label) + '</button>').join('')
        + '</div>'
        + '<div class="wr-tools">'
        + VERBS.map(v => '<button type="button" class="wr-chip' + (S.verb === v ? ' on' : '') + '" data-wr-verb="' + v + '">' + (v === 'all' ? '全部动词' : v) + '</button>').join('')
        + '</div>'
        + '<details class="wr-rules"><summary>总则（怎么组词条）</summary><ul>'
        + RULES.map(r => '<li>' + esc(r) + '</li>').join('')
        + '<li>品质档位：' + QUALITIES.join(' / ') + '（1–6 级）。</li>'
        + '</ul></details>';
    if (!list.length) {
        html += '<div class="wr-empty">没有符合条件的词条，换个筛选或清空搜索</div>';
        return html;
    }
    groups.forEach((items, key) => {
        const info = GROUP_INFO[key] || { name: key, desc: '' };
        html += '<div class="wr-grp"><b>' + esc(info.name) + '</b><span>' + esc(info.desc || '') + ' · ' + items.length + ' 条</span></div>';
        items.forEach(e => { html += entryHTML(e); });
    });
    return html;
}

function recordsOf(ctx) {
    try {
        const list = ctx && typeof ctx.battleRecords === 'function' ? ctx.battleRecords() : [];
        return Array.isArray(list) ? list : [];
    } catch (_) { return []; }
}

function badgeOf(r) {
    if (r.escaped) return { cls: 'esc', txt: '撤退' };
    if (r.win) return { cls: 'win', txt: '胜' };
    return { cls: 'lose', txt: '败' };
}

function recordHTML(r, i) {
    const b = badgeOf(r);
    const open = S.allOpen || !!S.open[r.id || i];
    const st = r.stats || {};
    const statLine = (num(r.rounds, 1) + ' 轮 ' + num(r.beats, 0) + ' 击')
        + '　存活 ' + num(r.alive, 0) + '/' + num(r.total, 1)
        + '　造成 ' + num(st.dealt, 0)
        + '　承受 ' + num(st.taken, 0);
    const pools = (r.pools || []).map(p => '<span class="' + (p.down ? 'down' : '') + '">' + esc(p.name)
        + ' HP ' + num(p.hp && p.hp.cur, 0) + '/' + num(p.hp && p.hp.max, 0)
        + ' · MP ' + num(p.mp && p.mp.cur, 0) + '/' + num(p.mp && p.mp.max, 0)
        + ' · SP ' + num(p.sp && p.sp.cur, 0) + '/' + num(p.sp && p.sp.max, 0)
        + (p.down ? '（倒）' : '') + '</span>').join('');
    const body = open ? (
        '<div class="wr-rec-body">'
        + '<div class="wr-kv">'
        + '<span>结果：<b>' + esc(r.outcome || (r.win ? '战斗胜利' : '战斗失败')) + '</b></span>'
        + (r.scene ? '<span>场景：<b>' + esc(r.scene) + '</b></span>' : '')
        + '<span>造成 <b>' + num(st.dealt, 0) + '</b></span>'
        + '<span>承受 <b>' + num(st.taken, 0) + '</b></span>'
        + '<span>治疗 <b>' + num(st.healed, 0) + '</b></span>'
        + '<span>最重一击 <b>' + num(st.heaviest, 0) + '</b></span>'
        + (r.exp ? '<span>经验 <b>' + num(r.exp, 0) + '</b></span>' : '')
        + '</div>'
        + (pools ? '<div class="wr-pool">' + pools + '</div>' : '')
        + ((r.foes && r.foes.length) ? '<p class="wr-meta">敌方存活：' + esc(r.foes.join('、')) + '</p>' : '<p class="wr-meta">敌方全灭</p>')
        + ((r.loot && r.loot.length) ? '<p class="wr-meta">战利品：' + esc(r.loot.map(x => (x && x.name) ? x.name : String(x)).join('、')) + '</p>' : '')
        + '<pre class="wr-pre">' + esc(r.report || '（这一场没有存下战报原文）') + '</pre>'
        + '</div>'
    ) : '';
    return '<div class="wr-rec ' + b.cls + '">'
        + '<button type="button" class="wr-rec-hd" data-wr-toggle="' + esc(String(r.id || i)) + '">'
        + '<span class="wr-badge ' + b.cls + '">' + b.txt + '</span>'
        + '<span class="wr-rec-main"><b>' + esc(r.scene || r.outcome || '战斗') + '</b>'
        + '<small>' + esc(r.outcome || '') + (r.at ? ' · ' + new Date(num(r.at, 0)).toLocaleString('zh-CN', { hour12: false }) : '') + '</small></span>'
        + '<span class="wr-rec-stat">' + esc(statLine) + '</span>'
        + '</button>'
        + body
        + '</div>';
}

function reportHTML(ctx) {
    const list = recordsOf(ctx);
    let html = '<div class="wr-head"><h3>战报</h3><span>共 ' + list.length + ' 条 · 保留最近 20 条</span>'
        + '<span class="wr-sp"></span>'
        + '<button type="button" class="wr-btn" data-wr="expandAll">' + (S.allOpen ? '全部收起' : '全部展开') + '</button>'
        + '<button type="button" class="wr-btn danger" data-wr="clear">清空</button></div>'
        + '<p class="wr-hint">这里只记录打过的战斗。对战界面从正文末尾的交战牌进入；想先试手，去设置页「战斗测试」。</p>';
    if (!list.length) {
        html += '<div class="wr-empty">还没有战报。打完一场（收战）后会自动记在这里。</div>';
        return html;
    }
    list.forEach((r, i) => { html += recordHTML(r, i); });
    return html;
}

function paint() {
    if (!S.host) return;
    ensureCss();
    S.host.innerHTML = '<div class="wr-root">'
        + '<header class="wr-hero">'
        + '<div class="wr-title"><small>战斗记录 · 词条</small><h2>战报</h2></div>'
        + '<div class="wr-seg">'
        + '<button type="button" class="' + (S.view === 'report' ? 'on' : '') + '" data-wr-view="report">战报</button>'
        + '<button type="button" class="' + (S.view === 'lexicon' ? 'on' : '') + '" data-wr-view="lexicon">词条表</button>'
        + '</div>'
        + '</header>'
        + '<section class="wr-sec">'
        + (S.view === 'lexicon' ? lexiconHTML() : reportHTML(S.ctx))
        + '</section>'
        + '</div>';
}

function bind() {
    if (S.bound || !S.host) return;
    S.bound = true;
    S.host.addEventListener('click', (ev) => {
        const t = ev.target && ev.target.closest ? ev.target.closest('[data-wr-view],[data-wr-cat],[data-wr-verb],[data-wr-toggle],[data-wr]') : null;
        if (!t) return;
        if (t.hasAttribute('data-wr-view')) { S.view = t.getAttribute('data-wr-view'); paint(); return; }
        if (t.hasAttribute('data-wr-cat')) { S.cat = t.getAttribute('data-wr-cat'); paint(); return; }
        if (t.hasAttribute('data-wr-verb')) { S.verb = t.getAttribute('data-wr-verb'); paint(); return; }
        if (t.hasAttribute('data-wr-toggle')) {
            const id = t.getAttribute('data-wr-toggle');
            S.open[id] = !S.open[id];
            paint();
            return;
        }
        const k = t.getAttribute('data-wr');
        if (k === 'expandAll') { S.allOpen = !S.allOpen; if (!S.allOpen) S.open = {}; paint(); return; }
        if (k === 'clear') {
            const doClear = () => {
                try { S.ctx && S.ctx.clearBattleRecords ? S.ctx.clearBattleRecords() : null; } catch (_) { /* noop */ }
                S.open = {}; S.allOpen = false; paint();
            };
            if (S.ctx && S.ctx.confirmBox) S.ctx.confirmBox('清空全部战报记录？清掉就找不回来了。', doClear);
            else doClear();
        }
    });
    S.host.addEventListener('input', (ev) => {
        if (ev.target && ev.target.id === 'wr-q') {
            const pos = ev.target.selectionStart;
            S.q = ev.target.value;
            paint();
            const again = S.host.querySelector('#wr-q');
            if (again) { try { again.focus(); again.setSelectionRange(pos, pos); } catch (_) { /* noop */ } }
        }
    });
}

export function renderReport(ctx, hostEl) {
    S.ctx = ctx; S.host = hostEl;
    if (!hostEl) return '';
    bind();
    paint();
    return hostEl.innerHTML;
}

export function refreshReport(ctx, hostEl) {
    if (hostEl) S.host = hostEl;
    S.ctx = ctx || S.ctx;
    paint();
    return S.host ? S.host.innerHTML : '';
}

export function teardownReport() {
    S.host = null; S.ctx = null; S.bound = false;
    S.open = {}; S.allOpen = false; S.q = ''; S.cat = 'all'; S.verb = 'all'; S.view = 'report';
    const css = typeof document !== 'undefined' ? document.getElementById(CSS_ID) : null;
    if (css && css.parentNode) css.parentNode.removeChild(css);
}

export default { renderReport, refreshReport, teardownReport };
