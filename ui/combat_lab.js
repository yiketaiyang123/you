import {quickDefaults,quickOptions,quickHTML,randomParty} from './combat_lab_random.js';
import {editLook} from './battle_looks.js';
/**
 * ui/combat_lab.js — 设置页「战斗测试」
 * ============================================================================
 * 摆一场想测的战斗，然后点「进入对战界面」：
 *   · 我方：主角 + 队友（常驻最多 6 人，另加临时友方 4 人），等级 / 五维 / HP·MP·SP / 攻防命中闪避都能改
 *   · 敌方：数量随意（最多 9 个），每个都能单独设实力与技能
 *   · 技能（当前协议 · 元素组合）：进入运行时元素编辑面板，可选名称、攻击/动作/被动、
 *     品质普通–神话、关联属性、核心功能、目标、真实威力/消耗，逐槽选五元素与等级；
 *     动作技能必须且只能选一条基础词条（预攻/援护/治疗/迅捷/招架 + Ⅰ–Ⅵ）。
 *     「随机填充」快速产出合法样例，但仍可编辑保存；所有字段用正式 resolveElements /
 *     actionAffix 校验，失败给出可读原因、不提交。
 *   · 装备：每个角色有自己的已生成装备清单与选择（武器/防具/饰品槽，各槽最多一件），
 *     可生成 / 编辑 / 移除 / 更换；基础攻防与资源在结算时折算进角色，饰品五维检定走
 *     引擎的 check_up 词条；元素组合走引擎的 equip 数组（常驻/触发），不生成领域/权柄/额外技能。
 *   · 道具（消耗品）：每个角色可生成并选择，调数量与本场次数；作为一次性卡进入真实卡池，
 *     用后次数递增扣减；元素组合不给消耗品追加直接攻击伤害。基础数值只支持引擎真实可结算的
 *     伤害 / HP 回复 / MP 回复与纯功能（SP 回复现有引擎无字段，会被明确拒绝）。
 *   · 旧版词缀组装器（61 词缀）保留在明确的「旧版兼容测试」入口，不再称当前协议。
 *
 * 隔离（用户定：完全隔离）：
 *   对战读的是这里配的数据，**不读角色面板**；开出来的测试战斗不写 MVU、
 *   不进注入队列、不进战报记录、不动正文战牌、不落盘。
 */

import {
    QUALITIES, POWER_RANGE, COST_RANGE, TARGETS, DMG_TYPES, DOMAIN_KINDS,
    qualityLevel, lexCount, lineCount, levelRange, verbOf, defaultTurns,
    describeValue, effectLinesOf, validateBuild, buildSkill, randomLex, toLines, optionsFor,
} from '../src/lexicon_build.js';
import { LEXICON_BY_ID } from '../src/lexicon_data.js';
import { attrsForLevel, poolsFor, EQUIP_ATKDEF, EQUIP_HP, EQUIP_CHECK } from '../src/core_numbers.js';
import * as EL from './combat_lab_elements.js';

/** 与 core/combat_link.js 的 MAX_ALLIES 一致：超出会被接线层按顺序截断。 */
const MAX_ALLIES = 6;
const MAX_ENEMIES = 9;

const ATTRS = EL.ATTR_LIST;
const KINDS = EL.SKILL_KINDS;

const LAB = {
    root: null,
    ctx: null,
    close: null,
    allies: [],
    enemies: [],
    builder: null,        // { key, index, mode:'element'|'legacy', spec }
    equipBuilder: null,   // { key, index, spec }
    itemBuilder: null,    // { key, index, spec }
    msg: null,            // { type:'err'|'ok', text }
    uid: 0,
    seed: 1,
};

function nextSeed() { LAB.seed += 1; return LAB.seed; }

/* ------------------------------------------------------------------ 工具 */

function esc(s) {
    if (LAB.ctx && typeof LAB.ctx.esc === 'function') return LAB.ctx.esc(s);
    return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function num(v, d = 0) { const n = Number(v); return Number.isFinite(n) ? n : d; }
function clampInt(v, lo, hi, d) {
    const n = Math.round(num(v, d));
    return Math.max(lo, Math.min(hi, n));
}
function unitByKey(key) {
    return LAB.allies.concat(LAB.enemies).find(u => u && u.key === key) || null;
}
function unitTag(u) {
    return (u.isHero ? '主角' : (u.side === 'ally' ? '队友' : '敌人')) + '「' + String(u.name || '') + '」';
}
function selHtml(cl, f, list, cur, extraAttr = '') {
    const opts = list.map(o => {
        const val = Array.isArray(o) ? o[0] : o;
        const lab = Array.isArray(o) ? o[1] : o;
        return `<option value="${esc(val)}"${String(val) === String(cur) ? ' selected' : ''}>${esc(lab)}</option>`;
    }).join('');
    return `<select data-cl="${esc(cl)}" data-f="${esc(f)}"${extraAttr}>${opts}</select>`;
}
function numHtml(cl, f, value, opt = {}) {
    const step = opt.step ? ` step="${opt.step}"` : '';
    const min = opt.min != null ? ` min="${opt.min}"` : '';
    const max = opt.max != null ? ` max="${opt.max}"` : '';
    return `<input type="number" data-cl="${esc(cl)}" data-f="${esc(f)}" value="${esc(value)}"${step}${min}${max}>`;
}
function textHtml(cl, f, value) {
    return `<input type="text" data-cl="${esc(cl)}" data-f="${esc(f)}" value="${esc(value)}">`;
}
function lineList(lines, cls) {
    return (lines || []).filter(Boolean).map(l => `<div class="${cls}">${esc(l)}</div>`).join('');
}

const CSS_ID = 'cl-css';
const CSS = `
.wx-modal.cl-wide{max-width:min(940px,96vw);max-height:92vh;display:flex;flex-direction:column;padding:14px 16px}
.wx-modal.cl-wide .wx-modal-body{flex:1 1 auto;min-height:0;overflow-y:auto;padding-right:4px}
.cl-note{font-size:11px;color:var(--wx-sub);margin:0 0 10px;line-height:1.75}
.cl-sec{margin:0 0 14px}
.cl-sec>h4{margin:0 0 6px;font-size:12.5px;font-weight:700;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.cl-unit{border:1px solid var(--wx-line);border-radius:10px;background:var(--wx-surface2);padding:9px 10px;margin:0 0 8px}
.cl-unit.cl-hero{border-color:var(--wx-accent2)}
.cl-uhead{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:6px}
.cl-uhead b{font-size:12px}
.cl-f{display:inline-flex;align-items:center;gap:3px;font-size:11px;color:var(--wx-sub)}
.cl-f>input,.cl-f>select{height:26px;border:1px solid var(--wx-line);border-radius:7px;
  background:var(--wx-surface);color:var(--wx-text);padding:0 6px;font-size:11.5px;min-width:0}
.cl-f>input[type=number]{width:64px}
.cl-f>input[type=text]{width:92px}
.cl-row{display:flex;flex-wrap:wrap;gap:6px;margin:5px 0;align-items:center}
.cl-skill{border:1px dashed var(--wx-line);border-radius:8px;padding:6px 8px;margin:5px 0;background:var(--wx-surface)}
.cl-skill b{font-size:12px}
.cl-tag{display:inline-block;font-size:10.5px;padding:1px 6px;border-radius:999px;
  background:var(--wx-accent-soft);color:var(--wx-accent);margin-left:5px}
.cl-dim{color:var(--wx-sub);font-size:11px}
.cl-eff{font-size:11px;color:var(--wx-sub);margin-top:3px;line-height:1.65;word-break:break-all}
.cl-builder{border:1px solid var(--wx-accent2);border-radius:10px;padding:9px 10px;margin:8px 0;background:var(--wx-surface)}
.cl-builder h5{margin:0 0 6px;font-size:12px}
.cl-line{border:1px solid var(--wx-line);border-radius:8px;padding:6px 7px;margin:6px 0;background:var(--wx-surface2)}
.cl-ln{font-size:11px;color:var(--wx-sub);margin-right:6px}
.cl-lex{display:flex;align-items:center;gap:4px;flex-wrap:wrap;margin:3px 0}
.cl-lex select{height:26px;border:1px solid var(--wx-line);border-radius:7px;
  background:var(--wx-surface);color:var(--wx-text);font-size:11.5px;max-width:250px}
.cl-need{font-size:11px;padding:4px 8px;border-radius:7px;background:var(--wx-blue-soft);color:var(--wx-blue);margin:6px 0}
.cl-legacy{border-top:1px dashed var(--wx-line);margin-top:8px;padding-top:7px}
.cl-err{font-size:11px;color:#B3261E;background:#FDECEA;border-radius:7px;padding:5px 8px;margin:5px 0;line-height:1.65}
.cl-warn{font-size:11px;color:#8A6D1F;background:#FBF3DF;border-radius:7px;padding:5px 8px;margin:5px 0;line-height:1.65}
.cl-foot{position:sticky;bottom:0;display:flex;gap:8px;align-items:center;flex-wrap:wrap;
  padding:9px 0 2px;background:var(--wx-surface);border-top:1px solid var(--wx-line);margin-top:10px}
.cl-foot .cl-sp{flex:1 1 auto}
.cl-msg{font-size:11.5px;margin:6px 0;line-height:1.6}
.cl-msg.err{color:#B3261E}
.cl-msg.ok{color:var(--wx-ok)}
.cl-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:8px 0}
.cl-grid.three{grid-template-columns:repeat(3,minmax(0,1fr))}
.cl-grid label{font-size:12px;display:grid;gap:4px;min-width:0}
.cl-grid select{box-sizing:border-box;min-width:0;width:100%;height:34px;border:1px solid var(--wx-line);border-radius:7px;background:var(--wx-surface);color:var(--wx-text);padding:0 6px;font:inherit}
.cl-quick{border:1px solid var(--wx-line);padding:12px;border-radius:10px;background:var(--wx-surface2)}
.cl-quick small{display:block;color:var(--wx-sub);line-height:1.6;margin:9px 0}
.cl-quick h4{margin:0;font-size:14px;color:var(--wx-accent)}
.cl-quick .cl-grid label{color:var(--wx-sub)}
.cl-quick .cl-grid select{color:var(--wx-text)}
.cl-quick small,.cl-note{overflow-wrap:anywhere}
.cl-quick .wx-btn{min-height:36px;flex:1}
.cl-root summary{cursor:pointer;padding:6px}
.cl-root .cl-unit{overflow-wrap:anywhere}
@media(max-width:540px){.cl-root .cl-foot{position:static}.cl-root .cl-sec{padding:7px}.cl-root .cl-f{flex-wrap:wrap}}
.cl-badge{font-size:10.5px;padding:1px 6px;border-radius:999px;background:var(--wx-blue-soft);color:var(--wx-blue);margin-left:5px}
`;

function ensureCss() {
    if (typeof document === 'undefined' || document.getElementById(CSS_ID)) return;
    const st = document.createElement('style');
    st.id = CSS_ID;
    st.textContent = CSS;
    document.head.appendChild(st);
}

/* ------------------------------------------------------------------ 模型 */

function makeUnit(side, i, isHero) {
    const ally = side === 'ally';
    LAB.uid += 1;
    const level = ally ? 6 : 5;
    const attrs = attrsForLevel(level, 'normal');
    const pools = poolsFor(attrs, level);
    const q = Math.min(6, Math.max(1, Math.ceil(level / 4)));
    const mid = (r) => (r ? Math.round((r[0] + r[1]) / 2) : 0);
    const atk = mid(EQUIP_ATKDEF[q - 1]);
    const def = mid(EQUIP_ATKDEF[q - 1]);
    const check = EQUIP_CHECK.hitEva[q - 1];
    const hit = check ? mid(check) : 0;
    return {
        key: side + '-' + LAB.uid,
        side,
        isHero: !!isHero,
        name: isHero ? '测试者' : (ally ? '队友 ' + i : '敌人 ' + i),
        level,
        attrs,
        // 默认按卡内角色生成 + 同品质中位武器/防具；防具的第二条基础是 HP。
        hpMax: pools.hp + mid(EQUIP_HP[q - 1]),
        mpMax: pools.mp,
        spMax: pools.sp,
        atk,
        def,
        hit,
        eva: hit,
        skills: [],
        // 每个角色自己的已生成装备清单 + 各槽选择（最多一件 / 槽）
        equipLib: [],
        equipSel: { weapon: '', armor: '', accessory: '' },
        // 每个角色自己的道具清单（selected = 是否带入本场）
        itemLib: [],
    };
}

/* ---------- 旧版词缀技能（兼容测试） ---------- */

function makeSkillSpec() {
    return {
        family: 'legacy',
        name: '',
        kind: 'atk',
        quality: '普通',
        target: '单体敌方',
        dmgType: '物理',
        pct: 1,
        power: POWER_RANGE[1][1],
        hits: 1,
        costMp: COST_RANGE[1][0],
        costSp: 0,
        cd: 0,
        uses: 0,
        domain: '',
        lines: [],
    };
}
function resetLab() {
    LAB.rollSeed=null;
    LAB.quick={...quickDefaults};
    LAB.uid = 0;
    LAB.seed = 1;
    LAB.options={manual:'yes',world:'yes',scene:'诸王陵寝',portraits:'yes',seed:''};
    LAB.allies = [makeUnit('ally', 1, true)];
    LAB.enemies = [makeUnit('enemy', 1, false)];
    LAB.builder = null;
    LAB.equipBuilder = null;
    LAB.itemBuilder = null;
    LAB.msg = null;
}

/** 换品质时把威力/消耗摆到新区间的起点，免得一上来就红一片。 */
function applyQuality(spec, q) {
    const L = qualityLevel(q);
    spec.quality = QUALITIES[L - 1];
    // 动作技 / 被动不写威力：留着会被 validateBuild 记一条「已忽略」警告
    spec.power = spec.kind === 'atk' ? POWER_RANGE[L][0] : 0;
    spec.costMp = COST_RANGE[L][0];
    spec.costSp = 0;
    // 已选的词条等级跟着新品质夹回区间
    (spec.lines || []).forEach(line => {
        (line.lex || []).forEach(x => {
            const e = LEXICON_BY_ID.get(x.id);
            const r = e && levelRange(e, L);
            if (r) x.lv = Math.max(r[0], Math.min(r[1], Math.round(num(x.lv, r[0]))));
        });
    });
}
function defaultLexFor(spec) {
    const opts = optionsFor(spec.quality, 'skill').filter(o => o.range);
    if (!opts.length) return null;
    const o = opts[0];
    return { id: o.id, lv: o.range[0] };
}

/* ------------------------------------------------------------------ 旧版词缀组装器（兼容测试） */

function valsHTML(spec) {
    const v = validateBuild(spec);
    const L = qualityLevel(spec.quality);
    return '<div class="cl-need">「' + esc(QUALITIES[L - 1]) + '」要正好 <b>' + lexCount(L)
        + '</b> 条词条、最多 <b>' + lineCount(L)
        + '</b> 句效果（一句最多 2 条，且「获得」与「施加/附加」不能同句）—— 现在 '
        + v.count + ' 条 / ' + v.lines + ' 句。'
        + (spec.kind === 'atk' ? '威力区间 ' + POWER_RANGE[L][0] + '–' + POWER_RANGE[L][1] + '，' : '')
        + '消耗区间 ' + COST_RANGE[L][0] + '–' + COST_RANGE[L][1] + '。</div>';
}
function msgsHTML(spec) {
    const v = validateBuild(spec);
    return v.errors.map(e => '<div class="cl-err">' + esc(e) + '</div>').join('')
        + v.warnings.map(e => '<div class="cl-warn">' + esc(e) + '</div>').join('');
}
function repaintVals() {
    const b = LAB.builder;
    if (!b || b.mode !== 'legacy' || !LAB.root || !LAB.root.querySelector) return;
    const a = LAB.root.querySelector('#cl-vals');
    if (a) a.innerHTML = valsHTML(b.spec);
    const m = LAB.root.querySelector('#cl-msgs');
    if (m) m.innerHTML = msgsHTML(b.spec);
}
function lexOptions(spec, curId) {
    const opts = optionsFor(spec.quality, 'skill');
    return opts.map(o => {
        const range = o.range ? (o.range[0] + '–' + o.range[1] + '级') : '此品质不可用';
        const dis = o.range ? '' : ' disabled';
        const sel = o.id === curId ? ' selected' : '';
        return `<option value="${esc(o.id)}"${sel}${dis}>${esc(o.name)}（${esc(o.verb)}）${esc(range)}</option>`;
    }).join('');
}
function lvOptions(spec, x) {
    const e = LEXICON_BY_ID.get(x.id);
    const r = e && levelRange(e, spec.quality);
    if (!r) return `<option value="${esc(x.lv)}" selected>${esc(x.lv)} 级</option>`;
    let out = '';
    for (let lv = r[0]; lv <= r[1]; lv++) {
        out += `<option value="${lv}"${lv === Number(x.lv) ? ' selected' : ''}>${lv} 级 · ${esc(describeValue(e, lv))}</option>`;
    }
    return out;
}
function renderLegacyBuilder(u) {
    const b = LAB.builder;
    const spec = b.spec;
    const passive = spec.kind === 'passive';
    const sel = (f, list, cur) => selHtml('skill-field', f, list, cur);
    const numF = (label, f, value, opt = {}) =>
        `<label class="cl-f">${esc(label)}${numHtml('skill-field', f, value, opt)}</label>`;

    const lines = (spec.lines || []).map((line, li) => {
        const lex = (line.lex || []).map((x, xi) => {
            const e = LEXICON_BY_ID.get(x.id);
            return `<div class="cl-lex">
              <select data-cl="lex-id" data-li="${li}" data-xi="${xi}">${lexOptions(spec, x.id)}</select>
              <select data-cl="lex-lv" data-li="${li}" data-xi="${xi}">${lvOptions(spec, x)}</select>
              <span class="cl-dim">${esc(e ? (e.note || '') : '')}</span>
              <button type="button" class="wx-btn danger sm" data-cl="lex-del" data-li="${li}" data-xi="${xi}">×</button>
            </div>`;
        }).join('');
        const showTurns = !passive && (line.lex || []).some(x => {
            const e = LEXICON_BY_ID.get(x.id);
            return e && verbOf(e) !== '附加';
        });
        const defTurns = (() => {
            const x = (line.lex || [])[0];
            const e = x && LEXICON_BY_ID.get(x.id);
            return e ? defaultTurns(e, x.lv) : 2;
        })();
        return `<div class="cl-line">
          <span class="cl-ln">第 ${li + 1} 句</span>
          ${showTurns ? `<label class="cl-f">持续<input type="number" min="1" data-cl="line-turns" data-li="${li}" value="${esc(line.turns != null ? line.turns : defTurns)}"></label>` : ''}
          <button type="button" class="wx-btn danger sm" data-cl="line-del" data-li="${li}">删这一句</button>
          ${lex}
          ${(line.lex || []).length < 2 ? `<button type="button" class="wx-btn sm" data-cl="lex-add" data-li="${li}">＋ 加一条词条</button>` : '<span class="cl-dim">这一句已满 2 条</span>'}
        </div>`;
    }).join('');

    return `<div class="cl-builder">
      <h5>旧版词缀组装器（61 词缀兼容测试，非当前协议）· ${esc(u.name || '')}</h5>
      <p class="cl-dim">仅用于旧词条回归测试；新技能请用上方的「＋ 添加元素技能」。</p>
      <div class="cl-row">
        <label class="cl-f">名字<input type="text" data-cl="skill-field" data-f="name" value="${esc(spec.name)}"></label>
        <label class="cl-f">类型${sel('kind', KINDS, spec.kind)}</label>
        <label class="cl-f">品质${sel('quality', QUALITIES, spec.quality)}</label>
        <label class="cl-f">目标${sel('target', TARGETS, passive ? '自身' : spec.target)}</label>
      </div>
      <div class="cl-row">
        ${spec.kind === 'atk' ? `
        <label class="cl-f">伤害类型${sel('dmgType', DMG_TYPES, spec.dmgType)}</label>
        ${numF('威力', 'power', spec.power, { min: 0 })}
        ${numF('伤害比例', 'pct', spec.pct, { step: '0.05', min: 0 })}
        ${numF('段数', 'hits', spec.hits, { min: 1 })}` : ''}
        ${numF('消耗MP', 'costMp', spec.costMp, { min: 0 })}
        ${numF('消耗SP', 'costSp', spec.costSp, { min: 0 })}
        ${numF('冷却', 'cd', spec.cd, { min: 0 })}
        ${numF('次数', 'uses', spec.uses, { min: 0 })}
        <label class="cl-f">领域${sel('domain', [['', '无'], ...Object.keys(DOMAIN_KINDS).map(k => [k, k])], spec.domain)}</label>
      </div>
      <div id="cl-vals">${valsHTML(spec)}</div>
      ${lines || '<div class="cl-dim">还没有效果句。点「＋ 加一句」或「随机组装」。</div>'}
      <div class="cl-row">
        <button type="button" class="wx-btn sm" data-cl="line-add">＋ 加一句</button>
        <button type="button" class="wx-btn sm" data-cl="skill-random">按品质随机组装</button>
      </div>
      <div id="cl-msgs">${msgsHTML(spec)}</div>
      <div class="cl-row">
        <button type="button" class="wx-btn primary sm" data-cl="skill-save">保存这个旧版技能</button>
        <button type="button" class="wx-btn sm" data-cl="skill-cancel">取消</button>
      </div>
    </div>`;
}

/* ------------------------------------------------------------------ 元素技能编辑面板 */

function elementSlotsHtml(cl, elements, quality, attrKey) {
    const cap = EL.levelCapOfQuality(quality);
    const firstKey = EL.ATTR_ELEMENT[attrKey] || '火';
    return (elements || []).map((e, i) => {
        const keyOpts = EL.ELEMENT_KEYS.map(k =>
            `<option value="${esc(k)}"${k === e.key ? ' selected' : ''}>${esc(k)}</option>`).join('');
        const lvOpts = EL.ROMAN.map((r, idx) => {
            const lv = idx + 1;
            return `<option value="${lv}"${lv === Number(e.level) ? ' selected' : ''}${lv > cap ? ' disabled' : ''}>${esc(r)}</option>`;
        }).join('');
        return `<div class="cl-lex" data-slot="${i}">
          <span class="cl-ln">槽 ${i + 1}${i === 0 ? '（须为 ' + esc(firstKey) + '）' : ''}</span>
          <select data-cl="${esc(cl)}-elem-key" data-i="${i}">${keyOpts}</select>
          <select data-cl="${esc(cl)}-elem-lv" data-i="${i}">${lvOpts}</select>
        </div>`;
    }).join('');
}

function skillPreviewHtml(spec) {
    const r = EL.resolveSkillSpec(spec);
    if (!r.ok) return lineList(r.errors, 'cl-err');
    const eff = r.effect;
    const card = r.card;
    const lines = [
        `元素：${card.elements}（${eff.slotCount} 槽，等级和 ${eff.levelSum}）`,
        `组合：${eff.name}${eff.rank ? ' · ' + eff.rank : ''}${eff.style ? ' · ' + eff.style : ''}`,
    ];
    if (card.kind === 'atk') lines.push(`伤害类型：${card.dmgType}；威力 ${card.power}；消耗 ${card.mp || card.sp} ${card.mp ? 'MP' : 'SP'}（攻击槽）`);
    if (card.kind === 'act') lines.push(`基础词条：［${card.basicAffix}］（引擎 actionAffix 读取）；消耗 ${card.mp || card.sp} ${card.mp ? 'MP' : 'SP'}（动作槽）`);
    if (card.kind === 'passive') lines.push('被动技能：引擎编译为常驻 / 触发效果，不写消耗、威力、目标、核心功能');
    (eff.effectChain || []).forEach(e => lines.push(`${e.tier} ${e.name}｜${e.summary}`));
    if (!(eff.effectChain || []).length) lines.push('普通 1 元素不产生组合档位，只保留基础效果。');
    return lineList(lines, 'cl-eff');
}

function renderElementSkillBuilder(u) {
    const b = LAB.builder;
    const spec = b.spec;
    const kind = spec.kind;
    const quality = spec.quality;
    const attrKey = spec.attribute;
    const sr = EL.skillRanges(quality) || { power: [0, 0], cost: [0, 0] };
    const targetOpts = EL.TARGETS_OF_KIND[kind] || EL.ALL_TARGETS;
    const affix = spec.affix && typeof spec.affix === 'object' ? spec.affix : { name: '', lv: 1 };

    return `<div class="cl-builder" data-editor="element-skill">
      <h5>元素技能编辑 · 当前协议：元素组合 · ${esc(u.name || '')}</h5>
      <div class="cl-row">
        <label class="cl-f">名称${textHtml('sb-field', 'name', spec.name)}</label>
        <label class="cl-f">类型${selHtml('sb-field', 'kind', EL.SKILL_KINDS, kind)}</label>
        <label class="cl-f">品质${selHtml('sb-field', 'quality', EL.QUALITIES, quality)}</label>
        <label class="cl-f">关联属性${selHtml('sb-field', 'attribute', EL.ATTR_LIST, attrKey)}</label>
        ${kind === 'passive' ? '' : `<label class="cl-f">核心功能${selHtml('sb-field', 'coreFunction', EL.CORE_FUNCTIONS, spec.coreFunction)}</label>`}
        ${kind === 'passive' ? '' : `<label class="cl-f">目标${selHtml('sb-field', 'target', targetOpts, spec.target)}</label>`}
      </div>
      <div class="cl-row">
        ${kind === 'atk' ? `<label class="cl-f">威力${numHtml('sb-field', 'power', spec.power, { min: 0 })}</label>
          <span class="cl-dim">区间 ${sr.power[0]}–${sr.power[1]}</span>` : ''}
        ${kind === 'passive' ? '<span class="cl-dim">被动技能不写消耗、威力、目标、核心功能。</span>' : `
          <label class="cl-f">消耗 MP${numHtml('sb-field', 'costMp', spec.costMp, { min: 0 })}</label>
          <label class="cl-f">消耗 SP${numHtml('sb-field', 'costSp', spec.costSp, { min: 0 })}</label>
          <span class="cl-dim">MP / SP 二选一，区间 ${sr.cost[0]}–${sr.cost[1]}</span>`}
        ${kind === 'act' ? `
          <label class="cl-f">基础词条${selHtml('sb-field', 'affixName', [['', '（请选择）'], ...EL.AFFIX_NAMES.map(n => [n, n])], affix.name || '')}</label>
          <label class="cl-f">词条等级${selHtml('sb-field', 'affixLv', EL.ROMAN.map((r, i) => [String(i + 1), r]), String(affix.lv || 1))}</label>
          <span class="cl-dim">动作技能必须且只能一条：预攻 / 援护 / 治疗 / 迅捷 / 招架</span>` : ''}
      </div>
      <div class="cl-row">
        <b style="font-size:11.5px">元素槽</b>
        <span class="cl-dim">「${esc(quality)}」→ ${EL.slotsOfQuality(quality)} 槽；单元素等级 ≤ ${esc(EL.ROMAN[EL.levelCapOfQuality(quality) - 1])}；首元素须为 ${esc(EL.ATTR_ELEMENT[attrKey] || '火')}</span>
      </div>
      ${elementSlotsHtml('sb', spec.elements, quality, attrKey)}
      <div id="cl-el-preview">${skillPreviewHtml(spec)}</div>
      <div class="cl-row">
        <button type="button" class="wx-btn sm" data-cl="sb-sample">随机填充合法示例</button>
        <button type="button" class="wx-btn primary sm" data-cl="sb-save">保存元素技能</button>
        <button type="button" class="wx-btn sm" data-cl="sb-cancel">取消</button>
      </div>
    </div>`;
}

/* ------------------------------------------------------------------ 装备生成 / 编辑面板 */

function equipPreviewHtml(spec) {
    const r = EL.resolveEquipSpec(spec);
    if (!r.ok) return lineList(r.errors, 'cl-err');
    const card = r.card;
    const lines = [
        `${EL.EQUIP_SLOT_LABEL[card.slot]} · ${card.form} · ${card.quality} · 关联属性 ${card.attribute}`,
        `基础：${card.baseText}`,
        `元素：${card.elements}（${card.resolvedEffect.slotCount} 槽，等级和 ${card.resolvedEffect.levelSum}）`,
        `元素效果：${card.resolvedEffect.effectChain.map(e => e.name).join(' / ') || '普通 1 元素无组合效果'}`,
    ];
    return lineList(lines, 'cl-eff');
}

function renderEquipBuilder(u) {
    const b = LAB.equipBuilder;
    const spec = b.spec;
    const slot = spec.slot;
    const quality = spec.quality;
    const attrKey = spec.attribute;
    const rng = EL.equipRanges(slot, quality) || {};
    const qi = EL.qualityIndex(quality);
    let baseFields = '';
    if (slot === 'weapon') {
        baseFields = `<label class="cl-f">攻击${numHtml('eq-field', 'atk', spec.atk, { min: 0 })}</label>
          <span class="cl-dim">武器基础攻：区间 ${rng.atk ? rng.atk[0] + '–' + rng.atk[1] : '—'}</span>`;
    } else if (slot === 'armor') {
        baseFields = `<label class="cl-f">防御${numHtml('eq-field', 'def', spec.def, { min: 0 })}</label>
          <span class="cl-dim">防御区间 ${rng.def ? rng.def[0] + '–' + rng.def[1] : '—'}</span>`;
        if (qi > 0) {
            const rk = spec.resourceKind || 'hp';
            const rr = rng.resource ? rng.resource[rk] : null;
            baseFields += `<label class="cl-f">附加资源${selHtml('eq-field', 'resourceKind', EL.ARMOR_RESOURCE_KINDS, rk)}</label>
              <label class="cl-f">数值${numHtml('eq-field', 'resourceVal', spec.resourceVal, { min: 0 })}</label>
              <span class="cl-dim">优良以上三选一（HP/MP/SP），区间 ${rr ? rr[0] + '–' + rr[1] : '—'}</span>`;
        } else {
            baseFields += '<span class="cl-dim">普通防具只写［防御：N］，不写 HP / MP / SP。</span>';
        }
    } else {
        baseFields = `<label class="cl-f">检定属性${selHtml('eq-field', 'checkAttr', EL.ATTR_LIST, spec.checkAttr || 'str')}</label>
          <label class="cl-f">检定值${numHtml('eq-field', 'checkVal', spec.checkVal, { min: 0 })}</label>
          <span class="cl-dim">饰品五维检定区间 +${rng.check ? rng.check[0] + '~+' + rng.check[1] : '—'}</span>`;
    }
    const formOpts = (EL.EQUIP_FORMS[slot] || []).map(f => [f, f]);
    return `<div class="cl-builder" data-editor="equip">
      <h5>${b.index >= 0 ? '编辑装备' : '生成装备'} · ${esc(u.name || '')}</h5>
      <div class="cl-row">
        <label class="cl-f">名称${textHtml('eq-field', 'name', spec.name)}</label>
        <label class="cl-f">槽位${selHtml('eq-field', 'slot', EL.EQUIP_SLOTS, slot)}</label>
        <label class="cl-f">形态${selHtml('eq-field', 'form', formOpts, spec.form)}</label>
        <label class="cl-f">品质${selHtml('eq-field', 'quality', EL.QUALITIES, quality)}</label>
        <label class="cl-f">关联属性${selHtml('eq-field', 'attribute', EL.ATTR_LIST, attrKey)}</label>
      </div>
      <div class="cl-row">${baseFields}</div>
      <div class="cl-row">
        <b style="font-size:11.5px">元素槽</b>
        <span class="cl-dim">「${esc(quality)}」→ ${EL.slotsOfQuality(quality)} 槽；单元素等级 ≤ ${esc(EL.ROMAN[EL.levelCapOfQuality(quality) - 1])}；首元素须为 ${esc(EL.ATTR_ELEMENT[attrKey] || '火')}；装备不写消耗/目标/核心功能/威力，不生成领域/法则/权柄</span>
      </div>
      ${elementSlotsHtml('eq', spec.elements, quality, attrKey)}
      <div id="cl-eq-preview">${equipPreviewHtml(spec)}</div>
      <div class="cl-row">
        <button type="button" class="wx-btn sm" data-cl="eq-sample">随机填充合法示例</button>
        <button type="button" class="wx-btn primary sm" data-cl="eq-save">${b.index >= 0 ? '保存装备修改' : '生成这件装备'}</button>
        <button type="button" class="wx-btn sm" data-cl="eq-cancel">取消</button>
      </div>
    </div>`;
}

/* ------------------------------------------------------------------ 道具（消耗品）生成 / 编辑面板 */

function itemPreviewHtml(spec) {
    const r = EL.resolveConsumableSpec(spec);
    if (!r.ok) return lineList(r.errors, 'cl-err');
    const card = r.card;
    const lines = [
        `${card.quality} · 关联属性 ${card.attribute} · 目标 ${card.target} · 核心功能 ${card.coreFunction}`,
        `基础：${card.effectText || '（纯功能，无数值效果行）'}；数量 ${card.qty} / 本场次数 ${card.uses}`,
        `元素：${card.elements}（${card.resolvedEffect.slotCount} 槽）；消耗品不追加直接元素攻击伤害`,
        `元素效果：${card.resolvedEffect.effectChain.map(e => e.name).join(' / ') || '普通 1 元素无组合效果'}`,
    ];
    return lineList(lines, 'cl-eff');
}

function renderItemBuilder(u) {
    const b = LAB.itemBuilder;
    const spec = b.spec;
    const quality = spec.quality;
    const attrKey = spec.attribute;
    const core = spec.coreFunction;
    const rng = EL.consumableRanges(quality) || { damage: [0, 0], heal: [0, 0] };
    let valueFields = '';
    if (core === '伤害') {
        const dt = spec.damageType || EL.damageTypeOfAttribute(attrKey);
        valueFields = `<label class="cl-f">伤害类型${selHtml('it-field', 'damageType', EL.DAMAGE_TYPES, dt)}</label>
          <label class="cl-f">单次伤害${numHtml('it-field', 'amount', spec.amount, { min: 0 })}</label>
          <span class="cl-dim">区间 ${rng.damage[0]}–${rng.damage[1]}</span>`;
    } else if (core === '治疗') {
        const hk = spec.healKind || 'hp';
        valueFields = `<label class="cl-f">回复${selHtml('it-field', 'healKind', EL.HEAL_RESOURCE_KINDS, hk)}</label>
          <label class="cl-f">单次回复${numHtml('it-field', 'amount', spec.amount, { min: 0 })}</label>
          <span class="cl-dim">区间 ${rng.heal[0]}–${rng.heal[1]}；SP 回复现有引擎无字段，暂不提供</span>`;
    } else {
        valueFields = '<span class="cl-dim">纯功能（控制 / 增益 / 减益 / 功能）不写基础数值，元素组合生成全部效果。</span>';
    }
    return `<div class="cl-builder" data-editor="item">
      <h5>${b.index >= 0 ? '编辑道具（消耗品）' : '生成道具（消耗品）'} · ${esc(u.name || '')}</h5>
      <div class="cl-row">
        <label class="cl-f">名称${textHtml('it-field', 'name', spec.name)}</label>
        <label class="cl-f">品质${selHtml('it-field', 'quality', EL.QUALITIES, quality)}</label>
        <label class="cl-f">关联属性${selHtml('it-field', 'attribute', EL.ATTR_LIST, attrKey)}</label>
        <label class="cl-f">核心功能${selHtml('it-field', 'coreFunction', EL.CORE_FUNCTIONS, core)}</label>
        <label class="cl-f">目标${selHtml('it-field', 'target', EL.ALL_TARGETS, spec.target)}</label>
      </div>
      <div class="cl-row">${valueFields}</div>
      <div class="cl-row">
        <label class="cl-f">数量${numHtml('it-field', 'qty', spec.qty, { min: 1 })}</label>
        <label class="cl-f">本场使用次数${numHtml('it-field', 'uses', spec.uses, { min: 1 })}</label>
        <span class="cl-dim">数量随卡携带；引擎按「本场使用次数」逐次扣减（用满即不可再出）</span>
      </div>
      <div class="cl-row">
        <b style="font-size:11.5px">元素槽</b>
        <span class="cl-dim">「${esc(quality)}」→ ${EL.slotsOfQuality(quality)} 槽；单元素等级 ≤ ${esc(EL.ROMAN[EL.levelCapOfQuality(quality) - 1])}；首元素须为 ${esc(EL.ATTR_ELEMENT[attrKey] || '火')}</span>
      </div>
      ${elementSlotsHtml('it', spec.elements, quality, attrKey)}
      <div id="cl-it-preview">${itemPreviewHtml(spec)}</div>
      <div class="cl-row">
        <button type="button" class="wx-btn sm" data-cl="it-sample">随机填充合法示例</button>
        <button type="button" class="wx-btn primary sm" data-cl="it-save">${b.index >= 0 ? '保存道具修改' : '生成这件道具'}</button>
        <button type="button" class="wx-btn sm" data-cl="it-cancel">取消</button>
      </div>
    </div>`;
}

/* ------------------------------------------------------------------ 列表渲染 */

function renderSkill(u, spec, i) {
    const isElement = spec && spec.family === 'element';
    if (isElement) {
        const r = EL.resolveSkillSpec(spec);
        const kindLabel = (EL.SKILL_KINDS.find(k => k[0] === spec.kind) || ['', '技能'])[1];
        const lines = r.ok
            ? [
                ...(spec.clusterRange?['集群试验 · 范围 '+spec.clusterRange]:[]),
                `元素：${r.card.elements}${r.card.kind === 'act' ? '　基础词条：［' + r.card.basicAffix + '］' : ''}`,
                `组合：${r.effect.name}${r.effect.rank ? ' · ' + r.effect.rank : ''}（${r.effect.slotCount} 槽）`,
                ...(r.effect.effectChain || []).map(e => `${e.tier} ${e.name}｜${e.summary}`),
            ]
            : [];
        const vcount = r.ok ? `${r.effect.slotCount} 槽 / ${(r.effect.effectChain || []).length} 档效果` : '未通过校验';
        return `<div class="cl-skill">
          <b>${esc(spec.name || '（未命名元素技能）')}</b>
          <span class="cl-tag">${esc(kindLabel)} · ${esc(spec.quality || '')}</span>
          <span class="cl-dim">${esc(vcount)}</span>
          <button type="button" class="wx-btn sm" data-cl="element-skill-edit" data-key="${esc(u.key)}" data-i="${i}">编辑</button>
          <button type="button" class="wx-btn danger sm" data-cl="skill-del" data-key="${esc(u.key)}" data-i="${i}">删除</button>
          ${r.ok ? '' : `<div class="cl-err">${esc(r.errors[0])}</div>`}
          <div class="cl-eff">${lines.map(l => esc(l)).join('<br>') || '（还没有效果）'}</div>
        </div>`;
    }
    const v = validateBuild(spec);
    const kindLabel = (KINDS.find(k => k[0] === spec.kind) || ['', '技能'])[1];
    const lines = effectLinesOf(spec);
    return `<div class="cl-skill">
      <b>${esc(spec.name || '（未命名旧版技能）')}</b>
      <span class="cl-tag">旧版词缀 · ${esc(kindLabel)} · ${esc(spec.quality)}</span>
      <span class="cl-dim">${v.count} 条词条 / ${v.lines} 句效果</span>
      <button type="button" class="wx-btn sm" data-cl="legacy-open" data-key="${esc(u.key)}" data-i="${i}">编辑</button>
      <button type="button" class="wx-btn danger sm" data-cl="skill-del" data-key="${esc(u.key)}" data-i="${i}">删除</button>
      ${v.ok ? '' : `<div class="cl-err">${esc(v.errors[0])}</div>`}
      <div class="cl-eff">${lines.map(l => esc(l)).join('<br>') || '（还没有效果行）'}</div>
    </div>`;
}

function equipCardOf(i) {
    const spec = i && i.spec;
    const r = EL.resolveEquipSpec(spec);
    return r.ok ? r.card : null;
}
function selectedEquipCards(u) {
    const cards = [];
    EL.EQUIP_SLOTS.forEach(([slot]) => {
        const id = u.equipSel && u.equipSel[slot];
        if (!id) return;
        const item = (u.equipLib || []).find(x => x.id === id);
        const card = item && equipCardOf(item);
        if (card) cards.push(card);
    });
    return cards;
}
function renderEquipSection(u) {
    const cards = selectedEquipCards(u);
    const bonus = EL.equipBonusOf(cards);
    const bonusText = bonus.lines.length ? '已装备加成：' + bonus.lines.join(' · ') : '未装备（基础攻防/资源不叠加）';
    const rows = (u.equipLib || []).map((item, i) => {
        const spec = item.spec || {};
        const card = equipCardOf(item);
        const equipped = Object.values(u.equipSel || {}).includes(item.id);
        const slotLabel = EL.EQUIP_SLOT_LABEL[spec.slot] || '装备';
        const elementText = EL.elementTextOf(spec.elements);
        return `<div class="cl-skill">
          <b>${esc(spec.name || '（未命名装备）')}</b>
          <span class="cl-tag">${esc(slotLabel)} · ${esc(spec.quality || '')}</span>
          ${equipped ? '<span class="cl-badge">已装备</span>' : ''}
          <span class="cl-dim">${esc(spec.form || '')} · 元素 ${esc(elementText)} · ${esc(card ? card.baseText : '（未通过校验）')}</span>
          <button type="button" class="wx-btn sm" data-cl="equip-toggle" data-key="${esc(u.key)}" data-i="${i}">${equipped ? '卸下' : '装备'}</button>
          <button type="button" class="wx-btn sm" data-cl="equip-edit" data-key="${esc(u.key)}" data-i="${i}">编辑</button>
          <button type="button" class="wx-btn danger sm" data-cl="equip-del" data-key="${esc(u.key)}" data-i="${i}">移除</button>
          ${card ? `<div class="cl-eff">${esc(card.resolvedEffect.effectChain.map(e => e.name).join(' / ') || '普通 1 元素无组合效果')}</div>`
                : `<div class="cl-err">${esc(EL.resolveEquipSpec(spec).errors[0])}</div>`}
        </div>`;
    }).join('') || '<div class="cl-dim">还没有生成的装备。</div>';
    const editor = (LAB.equipBuilder && LAB.equipBuilder.key === u.key) ? renderEquipBuilder(u) : '';
    return `<div class="cl-row"><b style="font-size:11.5px">装备</b>
        <button type="button" class="wx-btn sm" data-cl="equip-open" data-key="${esc(u.key)}">＋ 生成装备</button>
        <span class="cl-dim">${esc(bonusText)}</span>
      </div>
      ${rows}${editor}`;
}

function renderItemSection(u) {
    const rows = (u.itemLib || []).map((item, i) => {
        const spec = item.spec || {};
        const r = EL.resolveConsumableSpec(spec);
        const selected = item.selected !== false;
        const eqText = r.ok ? r.card.effectText : '（未通过校验）';
        return `<div class="cl-skill">
          <b>${esc(spec.name || '（未命名道具）')}</b>
          <span class="cl-tag">消耗品 · ${esc(spec.quality || '')}</span>
          ${selected ? '<span class="cl-badge">带入本场</span>' : ''}
          <span class="cl-dim">${esc(spec.coreFunction || '')} · 目标 ${esc(spec.target || '')} · 元素 ${esc(EL.elementTextOf(spec.elements))} · ${esc(eqText)}</span>
          <button type="button" class="wx-btn sm" data-cl="item-toggle" data-key="${esc(u.key)}" data-i="${i}">${selected ? '撤下' : '带入本场'}</button>
          <label class="cl-f">数量<input type="number" min="1" data-cl="item-field" data-key="${esc(u.key)}" data-i="${i}" data-f="qty" value="${esc(spec.qty)}"></label>
          <label class="cl-f">本场次数<input type="number" min="1" data-cl="item-field" data-key="${esc(u.key)}" data-i="${i}" data-f="uses" value="${esc(spec.uses)}"></label>
          <button type="button" class="wx-btn sm" data-cl="item-edit" data-key="${esc(u.key)}" data-i="${i}">编辑</button>
          <button type="button" class="wx-btn danger sm" data-cl="item-del" data-key="${esc(u.key)}" data-i="${i}">移除</button>
          ${r.ok ? '' : `<div class="cl-err">${esc(r.errors[0])}</div>`}
        </div>`;
    }).join('') || '<div class="cl-dim">还没有生成的道具。</div>';
    const editor = (LAB.itemBuilder && LAB.itemBuilder.key === u.key) ? renderItemBuilder(u) : '';
    return `<div class="cl-row"><b style="font-size:11.5px">道具（消耗品）</b>
        <button type="button" class="wx-btn sm" data-cl="item-open" data-key="${esc(u.key)}">＋ 生成道具</button>
        <span class="cl-dim">作为一次性卡进入真实卡池，用后次数递增扣减</span>
      </div>
      ${rows}${editor}`;
}

function renderUnit(u) {
    if(!u.talent)return unitBody(u);
    const editing=[LAB.builder,LAB.equipBuilder,LAB.itemBuilder].some(x=>x?.key===u.key);
    return `<details data-unit="${esc(u.key)}" class="cl-unit" ${editing?'open':''}><summary>${esc(u.name)} · Lv.${esc(u.level)} · ${esc(u.talent)}天赋 · ${u.skills.length} 技能${u.clusterSize>1?' · 集群 ×'+esc(u.clusterSize):''}</summary>${unitBody(u)}</details>`;
}
function unitBody(u) {
    const isAlly = u.side === 'ally';
    const head = `<div class="cl-uhead">
      <b>${esc(u.isHero ? '主角' : (u.temp?'临时友方':isAlly ? '队友' : '敌人'))}</b>
      <label class="cl-f">名字<input type="text" data-cl="unit-field" data-key="${esc(u.key)}" data-f="name" value="${esc(u.name)}"></label>
      ${isAlly?'':fieldNum('集群人数',u.key,'clusterSize',u.clusterSize||1,{min:1,max:30})}
      ${fieldNum('等级', u.key, 'level', u.level, { min: 1, max: 99 })}
      <button type="button" class="wx-btn sm" data-cl="look" data-key="${esc(u.key)}">战斗外观</button>
      ${u.isHero ? '' : `<button type="button" class="wx-btn danger sm" data-cl="unit-del" data-key="${esc(u.key)}">删除</button>`}
    </div>`;
    const attrs = `<div class="cl-row">` + ATTRS.map(([k, label]) =>
        `<label class="cl-f">${esc(label)}<input type="number" data-cl="unit-attr" data-key="${esc(u.key)}" data-a="${k}" value="${esc(u.attrs[k])}"></label>`
    ).join('') + `</div>`;
    const stats = `<div class="cl-row">
      ${fieldNum('HP上限', u.key, 'hpMax', u.hpMax, { min: 1 })}
      ${fieldNum('MP上限', u.key, 'mpMax', u.mpMax, { min: 0 })}
      ${fieldNum('SP上限', u.key, 'spMax', u.spMax, { min: 0 })}
      ${fieldNum('攻击', u.key, 'atk', u.atk, { min: 0 })}
      ${fieldNum('防御', u.key, 'def', u.def, { min: 0 })}
      ${fieldNum('命中', u.key, 'hit', u.hit)}
      ${fieldNum('闪避', u.key, 'eva', u.eva)}
    </div>`;
    const skills = u.skills.length
        ? u.skills.map((s, i) => renderSkill(u, s, i)).join('')
        : '<div class="cl-dim">没有技能（只有普攻与防御）。</div>';
    const elementBuilder = (LAB.builder && LAB.builder.key === u.key && LAB.builder.mode === 'element')
        ? renderElementSkillBuilder(u) : '';
    const legacyBuilder = (LAB.builder && LAB.builder.key === u.key && LAB.builder.mode === 'legacy')
        ? renderLegacyBuilder(u) : '';
    return `<section class="cl-unit${u.isHero ? ' cl-hero' : ''}">
      ${head}${attrs}${stats}
      <div class="cl-row"><b style="font-size:11.5px">技能（当前协议：元素组合）</b>
        <button type="button" class="wx-btn sm" data-cl="element-skill-new" data-key="${esc(u.key)}">＋ 添加元素技能</button>
      </div>
      ${skills}${elementBuilder}
      <div class="cl-legacy">
        <div class="cl-row"><span class="cl-dim">旧版兼容测试（61 词缀，非当前协议）</span>
          <button type="button" class="wx-btn sm" data-cl="legacy-open" data-key="${esc(u.key)}" data-i="-1">＋ 旧版词缀技能</button>
        </div>
        ${legacyBuilder}
      </div>
      ${renderEquipSection(u)}
      ${renderItemSection(u)}
    </section>`;
}

function renderBody() {
    const msg = LAB.msg
        ? `<div class="cl-msg ${LAB.msg.type === 'err' ? 'err' : 'ok'}">${esc(LAB.msg.text)}</div>`
        : '';
    return `<div class="cl-root">
      <details><summary>测试说明与数据来源</summary><p class="cl-note">外观保存在本机，同名跨聊天共享。可保存一份本地阵容模板。这里配的数据只用于这一场测试战斗。<b>不读角色面板、不写存档、不回灌正文、不进战报记录、不动正文战牌。</b>
        默认角色按正常天赋、同品质中位武器/防具生成（含防具 HP）；技能、装备、道具为空，由你添加。
        技能按当前元素组合协议生成：品质决定元素槽位（普通 1 … 神话 6），元素等级使用Ⅰ–Ⅵ，组合效果由战斗引擎解析；
        动作技能必须且只能带一条基础词条（预攻 / 援护 / 治疗 / 迅捷 / 招架 + Ⅰ–Ⅵ）。
        装备与道具按协议生成后，基础数值会折算进角色基础攻防/资源（饰品检定走五维检定词条），元素组合随 equip 数组真实生效；
        道具作为一次性卡进入卡池，用后次数递增扣减。旧词缀组装器保留在「旧版兼容测试」入口。</p></details>
      ${LAB.ctx?.combatV7?.state?.()?.test?'<button class="wx-btn primary" data-cl="resume">继续未收战的测试</button>':''}

      <div class="cl-row">
        ${[['manual','操作',[['yes','双方手动'],['no','仅主角手动']]],['world','战场',[['yes','天穹'],['no','经典']]],['scene','场景',['诸王陵寝','时钟塔城','风暴堡','红叶镇·古战场花海'].map(x=>[x,x])],['portraits','立绘',[['yes','显示'],['no','隐藏']]]].map(([k,label,options])=>`<label class="cl-f">${label}<select data-cl="option" data-f="${k}">${options.map(([v,t])=>`<option value="${v}" ${LAB.options[k]===v?'selected':''}>${t}</option>`).join('')}</select></label>`).join('')}
        <label class="cl-f">随机种子<input data-cl="option" data-f="seed" maxlength="60" placeholder="留空随机" value="${esc(LAB.options.seed)}"></label>
      </div>
      ${quickHTML(LAB.quick)}
      ${msg}
      <div class="cl-row">
        <button type="button" class="wx-btn" data-cl="template-save">保存模板</button>
        <button type="button" class="wx-btn" data-cl="template-load">载入模板</button>
        <button type="button" class="wx-btn" data-cl="samples">给空技能角色配牌</button>
        <button type="button" class="wx-btn" data-cl="fill">补齐 6 对 9</button>
      </div>
      <div class="cl-sec">
        <h4>我方（${LAB.allies.filter(x=>!x.temp).length} / ${MAX_ALLIES}）临时 ${LAB.allies.filter(x=>x.temp).length} / 4 <button type="button" class="wx-btn sm" data-cl="unit-add" data-side="temp">＋ 临时友方</button>
          <button type="button" class="wx-btn sm" data-cl="unit-add" data-side="ally">＋ 加队友</button>
        </h4>
        ${LAB.allies.map(renderUnit).join('')}
      </div>
      <div class="cl-sec">
        <h4>敌方（${LAB.enemies.length} / ${MAX_ENEMIES}）
          <button type="button" class="wx-btn sm" data-cl="unit-add" data-side="enemy">＋ 加敌人</button>
        </h4>
        ${LAB.enemies.map(renderUnit).join('')}
      </div>
      <div class="cl-foot">
        <button type="button" class="wx-btn sm" data-cl="reset">重置为默认</button>
        <span class="cl-sp"></span>
        <button type="button" class="wx-btn primary" data-cl="start">进入对战界面</button>
      </div>
    </div>`;
}

function paint() {
    if (!LAB.root) return;
    const expanded=Array.from(LAB.root.querySelectorAll?.('details[open][data-unit]')||[],d=>d.dataset.unit);
    LAB.root.innerHTML = renderBody();
    for(const d of LAB.root.querySelectorAll?.('details[data-unit]')||[])if(expanded.includes(d.dataset.unit))d.open=true;
}

/* ------------------------------------------------------------------ 交互 */

function fieldNum(label, key, f, value, opt = {}) {
    const step = opt.step ? ` step="${opt.step}"` : '';
    const min = opt.min != null ? ` min="${opt.min}"` : '';
    const max = opt.max != null ? ` max="${opt.max}"` : '';
    return `<label class="cl-f">${esc(label)}<input type="number" data-cl="unit-field" data-key="${esc(key)}"`
        + ` data-f="${esc(f)}" value="${esc(value)}"${step}${min}${max}></label>`;
}

function setMsg(type, text) { LAB.msg = { type, text }; }

/* ---------- 元素技能编辑器的状态迁移 ---------- */

function openElementSkillEditor(key, index) {
    const u = unitByKey(key);
    if (!u) return;
    if (index >= 0 && u.skills[index] && u.skills[index].family === 'element') {
        LAB.builder = { key, index, mode: 'element', spec: JSON.parse(JSON.stringify(u.skills[index])) };
    } else {
        LAB.builder = { key, index: -1, mode: 'element', spec: EL.sampleElementSkillSpec(nextSeed(), {}) };
    }
    LAB.msg = null;
    paint();
}
function openLegacyBuilder(key, index) {
    const u = unitByKey(key);
    if (!u) return;
    if (index >= 0 && u.skills[index] && u.skills[index].family !== 'element') {
        LAB.builder = { key, index, mode: 'legacy', spec: JSON.parse(JSON.stringify(u.skills[index])) };
    } else {
        LAB.builder = { key, index: -1, mode: 'legacy', spec: makeSkillSpec() };
    }
    LAB.msg = null;
    paint();
}
function saveElementSkill() {
    const b = LAB.builder;
    if (!b || b.mode !== 'element') return;
    const u = unitByKey(b.key);
    if (!u) { LAB.builder = null; paint(); return; }
    const r = EL.resolveSkillSpec(b.spec);
    if (!r.ok) {
        setMsg('err', '元素技能还不合规：' + r.errors.join('；'));
        paint();
        return;
    }
    const spec = JSON.parse(JSON.stringify(b.spec));
    if (b.index >= 0 && u.skills[b.index]) u.skills[b.index] = spec;
    else u.skills.push(spec);
    LAB.builder = null;
    setMsg('ok', '元素技能「' + spec.name + '」已保存（' + r.effect.slotCount + ' 槽 / '
        + (r.effect.effectChain || []).length + ' 档效果）');
    paint();
}

/* ---------- 旧版词缀组装器 ---------- */

function saveSkill() {
    const b = LAB.builder;
    if (!b || b.mode !== 'legacy') return;
    const u = unitByKey(b.key);
    if (!u) { LAB.builder = null; paint(); return; }
    const v = validateBuild(b.spec);
    if (!v.ok) { setMsg('err', '这个技能还不合规：' + v.errors[0]); paint(); return; }
    const spec = JSON.parse(JSON.stringify(b.spec));
    spec.family = 'legacy';
    if (b.index < 0) u.skills.push(spec);
    else u.skills[b.index] = spec;
    LAB.builder = null;
    setMsg('ok', '技能「' + spec.name + '」已保存（' + v.count + ' 条词条 / ' + v.lines + ' 句效果）');
    paint();
}
function randomAssemble() {
    const b = LAB.builder;
    if (!b || b.mode !== 'legacy') return;
    const lex = randomLex(b.spec.quality, 'skill');
    if (!lex.length) { setMsg('err', '这个品质抽不到合规组合（同名/冲突/排不出合规效果行），手选吧'); paint(); return; }
    b.spec.lines = toLines(lex);
    if (!String(b.spec.name || '').trim()) b.spec.name = b.spec.quality + '试招';
    setMsg('ok', '已随机组装 ' + lex.length + ' 条词条');
    paint();
}

/* ---------- 装备 / 道具编辑器 ---------- */

function openEquipEditor(key, index) {
    const u = unitByKey(key);
    if (!u) return;
    if (index >= 0 && u.equipLib[index]) {
        LAB.equipBuilder = { key, index, spec: JSON.parse(JSON.stringify(u.equipLib[index].spec)) };
    } else {
        LAB.equipBuilder = { key, index: -1, spec: EL.sampleEquipSpec(nextSeed(), {}) };
    }
    LAB.msg = null;
    paint();
}
function saveEquip() {
    const b = LAB.equipBuilder;
    if (!b) return;
    const u = unitByKey(b.key);
    if (!u) { LAB.equipBuilder = null; paint(); return; }
    const r = EL.resolveEquipSpec(b.spec);
    if (!r.ok) { setMsg('err', '装备还不合规：' + r.errors.join('；')); paint(); return; }
    const spec = JSON.parse(JSON.stringify(b.spec));
    const slot = spec.slot;
    if (b.index >= 0 && u.equipLib[b.index]) {
        u.equipLib[b.index].spec = spec;
        u.equipLib[b.index].card = r.card;
        if (u.equipSel[slot] === u.equipLib[b.index].id) u.equipSel[slot] = u.equipLib[b.index].id;
        setMsg('ok', '装备「' + spec.name + '」已更新（' + r.card.baseText + '）');
    } else {
        LAB.uid += 1;
        const id = 'eq-' + LAB.uid;
        u.equipLib.push({ id, spec, card: r.card });
        const auto = !u.equipSel[slot];
        if (auto) u.equipSel[slot] = id;
        setMsg('ok', '装备「' + spec.name + '」已生成' + (auto ? '并装备（' + r.card.baseText + '）' : '（该槽已有装备，点「装备」可换装）'));
    }
    LAB.equipBuilder = null;
    paint();
}
function toggleEquip(key, index) {
    const u = unitByKey(key);
    if (!u || !u.equipLib[index]) return;
    const item = u.equipLib[index];
    const slot = item.spec.slot;
    if (!EL.EQUIP_SLOT_LABEL[slot]) { setMsg('err', '装备槽位无效'); paint(); return; }
    if (u.equipSel[slot] === item.id) {
        u.equipSel[slot] = '';
        setMsg('ok', '已卸下「' + (item.spec.name || '') + '」');
    } else {
        u.equipSel[slot] = item.id;
        setMsg('ok', '已装备「' + (item.spec.name || '') + '」（' + EL.EQUIP_SLOT_LABEL[slot] + '槽）');
    }
    paint();
}
function removeEquip(key, index) {
    const u = unitByKey(key);
    if (!u || !u.equipLib[index]) return;
    const item = u.equipLib[index];
    const slot = item.spec.slot;
    const name = item.spec.name || '';
    u.equipLib.splice(index, 1);
    if (u.equipSel[slot] === item.id) u.equipSel[slot] = '';
    if (LAB.equipBuilder && LAB.equipBuilder.key === key) LAB.equipBuilder = null;
    setMsg('ok', '已移除装备「' + name + '」');
    paint();
}

function openItemEditor(key, index) {
    const u = unitByKey(key);
    if (!u) return;
    if (index >= 0 && u.itemLib[index]) {
        LAB.itemBuilder = { key, index, spec: JSON.parse(JSON.stringify(u.itemLib[index].spec)) };
    } else {
        LAB.itemBuilder = { key, index: -1, spec: EL.sampleConsumableSpec(nextSeed(), {}) };
    }
    LAB.msg = null;
    paint();
}
function saveItem() {
    const b = LAB.itemBuilder;
    if (!b) return;
    const u = unitByKey(b.key);
    if (!u) { LAB.itemBuilder = null; paint(); return; }
    const r = EL.resolveConsumableSpec(b.spec);
    if (!r.ok) { setMsg('err', '道具还不合规：' + r.errors.join('；')); paint(); return; }
    const spec = JSON.parse(JSON.stringify(b.spec));
    if (b.index >= 0 && u.itemLib[b.index]) {
        u.itemLib[b.index].spec = spec;
        u.itemLib[b.index].card = r.card;
        setMsg('ok', '道具「' + spec.name + '」已更新（' + r.card.effectText + '）');
    } else {
        LAB.uid += 1;
        u.itemLib.push({ id: 'it-' + LAB.uid, spec, card: r.card, selected: true });
        setMsg('ok', '道具「' + spec.name + '」已生成并带入本场（数量 ' + spec.qty + ' / 本场次数 ' + spec.uses + '）');
    }
    LAB.itemBuilder = null;
    paint();
}
function toggleItem(key, index) {
    const u = unitByKey(key);
    if (!u || !u.itemLib[index]) return;
    const item = u.itemLib[index];
    item.selected = item.selected === false;
    setMsg('ok', '道具「' + (item.spec.name || '') + '」' + (item.selected ? '已带入本场' : '已撤下'));
    paint();
}
function removeItem(key, index) {
    const u = unitByKey(key);
    if (!u || !u.itemLib[index]) return;
    const name = u.itemLib[index].spec.name || '';
    u.itemLib.splice(index, 1);
    if (LAB.itemBuilder && LAB.itemBuilder.key === key) LAB.itemBuilder = null;
    setMsg('ok', '已移除道具「' + name + '」');
    paint();
}

/** 把界面上的单位 + 技能 / 装备 / 道具方案转成引擎能直接吃的对象；不合规的收集成错误。 */
function collectUnits() {
    const errors = [];
    const conv = (u) => {
        let hp = clampInt(u.hpMax, 1, 99999999, 1);
        let mp = clampInt(u.mpMax, 0, 99999999, 0);
        let sp = clampInt(u.spMax, 0, 99999999, 0);
        let atk = num(u.atk);
        let def = num(u.def);
        const hit = num(u.hit);
        const eva = num(u.eva);
        const out = {
            fromAI: !!u.temp,
            id: u.isHero ? 'hero' : (u.side + ':' + u.key),
            name: String(u.name || '').trim() || (u.side === 'ally' ? '队友' : '敌人'),
            side: u.side,
            level: clampInt(u.level, 1, 99, 1),
            attrs: {
                str: num(u.attrs.str), agi: num(u.attrs.agi), con: num(u.attrs.con),
                int: num(u.attrs.int), spi: num(u.attrs.spi),
            },
            atk, def, hit, eva,
            hp: { cur: hp, max: hp },
            lex: [], skills: [], items: [], equip: [],
        };
        const tag = unitTag(u);

        // 1) 技能：元素组合技能走正式 resolveSkillSpec；旧版词缀技能走 buildSkill（兼容）
        (u.skills || []).forEach((spec, i) => {
            if (spec && spec.family === 'element') {
                const r = EL.resolveSkillSpec(spec);
                if (!r.ok) {
                    errors.push(tag + '的元素技能「' + (spec.name || ('#' + (i + 1))) + '」：' + r.errors[0]);
                    return;
                }
                // 被动：放进 skills 并带 passive:true —— 接线层 toV7Unit 只透传 skills，
                // createFighter 会把它分到 passiveSkills 并编译成常驻/触发效果。
                if(spec.kind==='atk'&&spec.clusterRange)r.card.clusterRange=spec.clusterRange;
                out.skills.push(r.card);
                return;
            }
            const r = buildSkill(spec);
            if (!r.ok) { errors.push(tag + '的旧版技能「' + (spec.name || ('#' + (i + 1))) + '」：' + r.errors[0]); return; }
            if (r.passive) out.lex.push(...r.lex);
            else out.skills.push(r.card);
        });

        // 2) 装备：每槽最多一件；基础攻防/资源折算进单位，饰品检定走 check_up 词条
        const eqCards = [];
        EL.EQUIP_SLOTS.forEach(([slot]) => {
            const id = u.equipSel && u.equipSel[slot];
            if (!id) return;
            const item = (u.equipLib || []).find(x => x.id === id);
            if (!item) return;
            const r = EL.resolveEquipSpec(item.spec);
            if (!r.ok) {
                errors.push(tag + '的装备「' + (item.spec.name || EL.EQUIP_SLOT_LABEL[slot]) + '」：' + r.errors[0]);
                return;
            }
            eqCards.push(r.card);
        });
        const eb = EL.equipBonusOf(eqCards);
        atk += eb.atk; def += eb.def; hp += eb.hp; mp += eb.mp; sp += eb.sp;
        out.lex.push(...eb.lex);
        out.equip = eqCards;

        // 3) 道具（消耗品）：selected 的进 items（引擎会并入卡池，item:true）
        (u.itemLib || []).forEach(item => {
            if (!item || item.selected === false) return;
            const r = EL.resolveConsumableSpec(item.spec);
            if (!r.ok) {
                errors.push(tag + '的道具「' + (item.spec.name || '未命名') + '」：' + r.errors[0]);
                return;
            }
            out.items.push(r.card);
        });

        out.atk = atk; out.def = def;
        out.clusterSize=u.side==='enemy'?clampInt(u.clusterSize,1,30,1):1;
        out.hp = { cur: hp, max: hp };
        if (mp > 0) out.mp = { cur: mp, max: mp };
        if (sp > 0) out.sp = { cur: sp, max: sp };
        return out;
    };
    const allies = LAB.allies.map(conv);
    const enemies = LAB.enemies.map(conv);
    // 接线层按名字去重（同名队友会被悄悄丢掉），这里先说清楚
    const seen = {};
    allies.forEach((a, i) => {
        if (i === 0) { seen[a.name] = 1; return; }
        if (seen[a.name]) errors.push('我方有重名「' + a.name + '」：接线层会只留第一个，改个名字');
        seen[a.name] = 1;
    });
    return { errors, allies, enemies, hero: allies[0] || null };
}

function startBattle(seedOverride) {
    const { errors, allies, enemies, hero } = collectUnits();
    if (errors.length) { setMsg('err', errors.join('；')); paint(); return; }
    if (!hero || !enemies.length) { setMsg('err', '至少要有一个我方和一个敌方'); paint(); return; }
    const cv = LAB.ctx && LAB.ctx.combatV7;
    if (!cv || typeof cv.startTest !== 'function') { setMsg('err', '当前接线没有测试开战接口'); paint(); return; }
    const r = cv.startTest({ name: '战斗测试', seed:seedOverride||LAB.options.seed||LAB.rollSeed, scene:LAB.options.scene, manual:LAB.options.manual==='yes', world:LAB.options.world==='yes', portraits:LAB.options.portraits==='yes', units: { hero, allies, enemies } });
    if (!r || !r.ok) {
        const M = {
            'in-battle': '还有一场真实战斗没收战：先把它打完或放弃，再开测试',
            'in-test': '已经有一场测试战斗在打：先收战或放弃',
        };
        setMsg('err', M[r && r.reason] || ('开不了测试战斗：' + ((r && r.reason) || '未知原因')));
        paint();
        return;
    }
    try { if (LAB.close) LAB.close(); } catch (_) { /* noop */ }
    try {
        if (LAB.ctx && typeof LAB.ctx.openBattleStage === 'function') {
            LAB.ctx.openBattleStage({ note: '测试战斗 · 数据来自战斗测试页，不写存档、不回灌正文' });
        }
    } catch (_) { /* noop */ }
}

/* ---------- 点击 ---------- */

function onClick(ev) {
    const t = ev.target && ev.target.closest ? ev.target.closest('[data-cl]') : null;
    if (!t) return;
    const k = t.getAttribute('data-cl');
    const key = t.getAttribute('data-key');
    const li = Number(t.getAttribute('data-li'));
    const xi = Number(t.getAttribute('data-xi'));
    const i = Number(t.getAttribute('data-i'));

    if(k==='roll'||k==='roll-start'){
        try{
            const seed=LAB.options.seed.trim()||String(Math.floor(Math.random()*2147483646)+1);
            LAB.quick=quickOptions(LAB.quick);
            const result=randomParty(LAB.quick,seed);
            Object.assign(LAB,result,{rollSeed:seed,builder:null,equipBuilder:null,itemBuilder:null});
            setMsg('ok','种子 '+seed+' · '+LAB.allies.length+' 对 '+LAB.enemies.length+' · '+LAB.quick.groups+' 支集群。可展开角色查看或修改配置。');
            if(k==='roll-start'){startBattle(seed);return}
        }catch(err){setMsg('err',err.message)}
        paint();return;
    }
    if(k==='resume' && LAB.ctx.combatV7?.state?.()?.test){
        LAB.close?.();LAB.ctx.openBattleStage({note:'继续测试战斗 · 不写存档'});return;
    }
    if(k==='template-save'||k==='template-load'){
        const key='woa.lab.template.v1';
        try{
            if(k==='template-save'){
                const {allies,enemies,seed,uid,options,quick}=LAB;
                localStorage.setItem(key,JSON.stringify({allies,enemies,seed,uid,options,quick,rollSeed:LAB.rollSeed}));
                setMsg('ok','已保存到本机');
            }else{
                const data=JSON.parse(localStorage.getItem(key)||'null');
                if(!data)throw new Error('还没有保存模板');
                const {allies,enemies,seed,uid,options}=data;
                if(!Array.isArray(allies)||!allies[0]?.isHero||allies.length>10||!Array.isArray(enemies)||!enemies.length||enemies.length>9||!options)throw new Error('模板无效');
                resetLab();Object.assign(LAB,{allies,enemies,seed,uid,options,rollSeed:data.rollSeed||null,quick:quickOptions(data.quick||{})});
                setMsg('ok','已载入模板');
            }
        }catch(e){setMsg('err',e.message)}
        paint();return;
    }
    if(k==='samples'){
        for(const u of [...LAB.allies,...LAB.enemies])if(!u.skills.length){
            u.skills=['atk','act'].map(kind=>EL.sampleElementSkillSpec(nextSeed(),{kind,quality:'优良'}));
        }
        setMsg('ok','已为双方空技能角色分别生成攻击与动作技能');paint();return;
    }
    if(k==='look'){const u=unitByKey(key);if(u?.name.trim())editLook(u);else{setMsg('err','请先填写名字');paint()}return}
    if(k==='fill'){
        for(const [side,list,cap] of [['ally',LAB.allies,MAX_ALLIES],['enemy',LAB.enemies,MAX_ENEMIES]]){
            while(list.filter(x=>!x.temp).length<cap){
                let i=list.length+1;
                while(list.some(x=>x.name===(side==='ally'?'队友 ':'敌人 ')+i))i++;
                list.push(makeUnit(side,i,false));
            }
        }
        paint();return;
    }
    if (k === 'unit-add') {
        const temp=t.getAttribute('data-side')==='temp';
        const side=temp?'ally':t.getAttribute('data-side');
        const list=side==='ally'?LAB.allies:LAB.enemies;
        const cap=temp?4:side==='ally'?MAX_ALLIES:MAX_ENEMIES;
        if(list.filter(x=>!!x.temp===temp).length>=cap){setMsg('err','人数上限 '+cap);paint();return}
        let i=list.length+1;
        while(list.some(x=>x.name===(side==='ally'?'队友 ':'敌人 ')+i))i++;
        const u=makeUnit(side,i,false); u.temp=temp;
        if(temp)u.name='援军 '+LAB.uid;
        list.push(u);paint();return;
    }
    if (k === 'unit-del') {
        const u = unitByKey(key);
        if (!u || u.isHero) return;
        const list = u.side === 'ally' ? LAB.allies : LAB.enemies;
        if (list.length <= 1) { setMsg('err', '至少留一个'); paint(); return; }
        list.splice(list.indexOf(u), 1);
        if (LAB.builder && LAB.builder.key === key) LAB.builder = null;
        if (LAB.equipBuilder && LAB.equipBuilder.key === key) LAB.equipBuilder = null;
        if (LAB.itemBuilder && LAB.itemBuilder.key === key) LAB.itemBuilder = null;
        paint(); return;
    }
    // 元素技能编辑
    if (k === 'element-skill-new') { openElementSkillEditor(key, -1); return; }
    if (k === 'element-skill-edit') { openElementSkillEditor(key, i); return; }
    if (k === 'sb-save') { saveElementSkill(); return; }
    if (k === 'sb-cancel') { LAB.builder = null; paint(); return; }
    if (k === 'sb-sample') {
        const b = LAB.builder;
        if (!b || b.mode !== 'element') return;
        const cur = b.spec || {};
        b.spec = EL.sampleElementSkillSpec(nextSeed(), {
            quality: cur.quality, kind: cur.kind, attribute: cur.attribute,
            name: String(cur.name || '').trim(),
        });
        setMsg('ok', '已随机填充一条合法元素技能（可继续编辑后保存）');
        paint(); return;
    }
    if (k === 'skill-del') {
        const u = unitByKey(key);
        if (!u) return;
        u.skills.splice(i, 1);
        if (LAB.builder && LAB.builder.key === key) LAB.builder = null;
        paint(); return;
    }
    // 旧版词缀（兼容测试）
    if (k === 'legacy-open') { openLegacyBuilder(key, i); return; }
    if (k === 'skill-save') { saveSkill(); return; }
    if (k === 'skill-cancel') { LAB.builder = null; paint(); return; }
    if (k === 'skill-random') { randomAssemble(); return; }
    if (k === 'line-add') {
        const b = LAB.builder; if (!b || b.mode !== 'legacy') return;
        const x = defaultLexFor(b.spec);
        b.spec.lines.push({ lex: x ? [x] : [] });
        paint(); return;
    }
    if (k === 'line-del') {
        const b = LAB.builder; if (!b || b.mode !== 'legacy') return;
        b.spec.lines.splice(li, 1); paint(); return;
    }
    if (k === 'lex-add') {
        const b = LAB.builder; if (!b || b.mode !== 'legacy') return;
        const line = b.spec.lines[li]; if (!line || line.lex.length >= 2) return;
        const x = defaultLexFor(b.spec);
        if (x) line.lex.push(x);
        paint(); return;
    }
    if (k === 'lex-del') {
        const b = LAB.builder; if (!b || b.mode !== 'legacy') return;
        const line = b.spec.lines[li]; if (!line) return;
        line.lex.splice(xi, 1);
        if (!line.lex.length) b.spec.lines.splice(li, 1);
        paint(); return;
    }
    // 装备
    if (k === 'equip-open') { openEquipEditor(key, -1); return; }
    if (k === 'equip-edit') { openEquipEditor(key, i); return; }
    if (k === 'eq-save') { saveEquip(); return; }
    if (k === 'eq-cancel') { LAB.equipBuilder = null; paint(); return; }
    if (k === 'eq-sample') {
        const b = LAB.equipBuilder;
        if (!b) return;
        const cur = b.spec || {};
        b.spec = EL.sampleEquipSpec(nextSeed(), {
            slot: cur.slot, quality: cur.quality, attribute: cur.attribute,
            name: String(cur.name || '').trim(),
        });
        setMsg('ok', '已随机填充一件合法装备（可继续编辑后保存）');
        paint(); return;
    }
    if (k === 'equip-toggle') { toggleEquip(key, i); return; }
    if (k === 'equip-del') { removeEquip(key, i); return; }
    // 道具
    if (k === 'item-open') { openItemEditor(key, -1); return; }
    if (k === 'item-edit') { openItemEditor(key, i); return; }
    if (k === 'it-save') { saveItem(); return; }
    if (k === 'it-cancel') { LAB.itemBuilder = null; paint(); return; }
    if (k === 'it-sample') {
        const b = LAB.itemBuilder;
        if (!b) return;
        const cur = b.spec || {};
        b.spec = EL.sampleConsumableSpec(nextSeed(), {
            quality: cur.quality, attribute: cur.attribute, coreFunction: cur.coreFunction,
            name: String(cur.name || '').trim(),
        });
        setMsg('ok', '已随机填充一件合法道具（可继续编辑后保存）');
        paint(); return;
    }
    if (k === 'item-toggle') { toggleItem(key, i); return; }
    if (k === 'item-del') { removeItem(key, i); return; }
    if (k === 'reset') { resetLab(); setMsg('ok', '已重置为默认测试阵容'); paint(); return; }
    if (k === 'start') { startBattle(); return; }
}

/* ---------- 字段改动 ---------- */

function repaintBlock(id, html) {
    if (!LAB.root || !LAB.root.querySelector) return;
    const el = LAB.root.querySelector('#' + id);
    if (el) el.innerHTML = html;
}

function changeSkillSpec(spec, f, el) {
    if (f === 'name') { spec.name = el.value; repaintBlock('cl-el-preview', skillPreviewHtml(spec)); return; }
    if (f === 'kind') {
        spec.kind = el.value;
        if (spec.kind === 'passive') {
            spec.target = '自身';
            spec.coreFunction = '';
            spec.power = 0;
            spec.costMp = 0;
            spec.costSp = 0;
            delete spec.affix;
        } else if (spec.kind === 'atk') {
            if (!EL.CORE_FUNCTIONS.includes(spec.coreFunction)) spec.coreFunction = '伤害';
            if (!EL.ENEMY_TARGETS.includes(spec.target)) spec.target = '单体敌方';
            delete spec.affix;
            const sr = EL.skillRanges(spec.quality);
            if (sr) {
                spec.power = clampInt(spec.power || sr.power[0], sr.power[0], sr.power[1], sr.power[0]);
                if (!(spec.costMp > 0) && !(spec.costSp > 0)) spec.costMp = sr.cost[0];
                if (spec.costMp > 0) spec.costMp = clampInt(spec.costMp, sr.cost[0], sr.cost[1], sr.cost[0]);
                if (spec.costSp > 0) spec.costSp = clampInt(spec.costSp, sr.cost[0], sr.cost[1], sr.cost[0]);
            }
        } else {
            // 动作
            if (!EL.CORE_FUNCTIONS.includes(spec.coreFunction) || spec.coreFunction === '伤害') spec.coreFunction = '控制';
            if (!EL.ALL_TARGETS.includes(spec.target)) spec.target = '自身';
            spec.power = 0;
            if (!spec.affix || !spec.affix.name) spec.affix = { name: '预攻', lv: 1 };
            const sr = EL.skillRanges(spec.quality);
            if (sr) {
                if (!(spec.costMp > 0) && !(spec.costSp > 0)) spec.costMp = sr.cost[0];
                if (spec.costMp > 0) spec.costMp = clampInt(spec.costMp, sr.cost[0], sr.cost[1], sr.cost[0]);
                if (spec.costSp > 0) spec.costSp = clampInt(spec.costSp, sr.cost[0], sr.cost[1], sr.cost[0]);
            }
        }
        paint(); return;
    }
    if (f === 'quality') {
        spec.quality = el.value;
        spec.elements = EL.resizeElements(spec.elements, spec.quality, spec.attribute);
        const sr = EL.skillRanges(spec.quality);
        if (sr) {
            if (spec.kind === 'atk') spec.power = clampInt(spec.power, sr.power[0], sr.power[1], sr.power[0]);
            if (spec.kind !== 'passive') {
                if (spec.costMp > 0) spec.costMp = clampInt(spec.costMp, sr.cost[0], sr.cost[1], sr.cost[0]);
                else if (spec.costSp > 0) spec.costSp = clampInt(spec.costSp, sr.cost[0], sr.cost[1], sr.cost[0]);
                else spec.costMp = sr.cost[0];
            }
        }
        paint(); return;
    }
    if (f === 'attribute') {
        spec.attribute = el.value;
        const first = EL.ATTR_ELEMENT[spec.attribute] || '火';
        if (Array.isArray(spec.elements) && spec.elements[0]) spec.elements[0].key = first;
        paint(); return;
    }
    if (f === 'coreFunction') { spec.coreFunction = el.value; paint(); return; }
    if (f === 'target') { spec.target = el.value; paint(); return; }
    if (f === 'affixName') {
        const lv = spec.affix && spec.affix.lv ? spec.affix.lv : 1;
        spec.affix = { name: el.value, lv };
        paint(); return;
    }
    if (f === 'affixLv') {
        const name = spec.affix && spec.affix.name ? spec.affix.name : '';
        spec.affix = { name, lv: clampInt(el.value, 1, 6, 1) };
        paint(); return;
    }
    if (f === 'power' || f === 'costMp' || f === 'costSp') {
        spec[f] = Math.max(0, num(el.value, 0));
        repaintBlock('cl-el-preview', skillPreviewHtml(spec));
        return;
    }
}

function changeEquipSpec(spec, f, el) {
    if (f === 'name') { spec.name = el.value; repaintBlock('cl-eq-preview', equipPreviewHtml(spec)); return; }
    if (f === 'slot') {
        spec.slot = el.value;
        spec.form = (EL.EQUIP_FORMS[spec.slot] || [''])[0];
        Object.assign(spec, EL.defaultEquipBase(spec.slot, spec.quality));
        paint(); return;
    }
    if (f === 'quality') {
        spec.quality = el.value;
        spec.elements = EL.resizeElements(spec.elements, spec.quality, spec.attribute);
        Object.assign(spec, EL.defaultEquipBase(spec.slot, spec.quality));
        paint(); return;
    }
    if (f === 'attribute') {
        spec.attribute = el.value;
        const first = EL.ATTR_ELEMENT[spec.attribute] || '火';
        if (Array.isArray(spec.elements) && spec.elements[0]) spec.elements[0].key = first;
        paint(); return;
    }
    if (f === 'form') { spec.form = el.value; paint(); return; }
    if (f === 'resourceKind') {
        spec.resourceKind = el.value;
        const ranges = EL.equipRanges(spec.slot, spec.quality);
        const rr = ranges && ranges.resource ? ranges.resource[spec.resourceKind] : null;
        spec.resourceVal = rr ? EL.midOf(rr) : 0;
        paint(); return;
    }
    if (f === 'checkAttr') { spec.checkAttr = el.value; paint(); return; }
    if (f === 'atk' || f === 'def' || f === 'resourceVal' || f === 'checkVal') {
        spec[f] = Math.max(0, Math.round(num(el.value, 0)));
        repaintBlock('cl-eq-preview', equipPreviewHtml(spec));
        return;
    }
}

function changeItemSpec(spec, f, el) {
    if (f === 'name') { spec.name = el.value; repaintBlock('cl-it-preview', itemPreviewHtml(spec)); return; }
    if (f === 'quality') {
        spec.quality = el.value;
        spec.elements = EL.resizeElements(spec.elements, spec.quality, spec.attribute);
        const rng = EL.consumableRanges(spec.quality);
        if (rng && spec.coreFunction === '伤害') spec.amount = clampInt(spec.amount, rng.damage[0], rng.damage[1], EL.midOf(rng.damage));
        if (rng && spec.coreFunction === '治疗') spec.amount = clampInt(spec.amount, rng.heal[0], rng.heal[1], EL.midOf(rng.heal));
        paint(); return;
    }
    if (f === 'attribute') {
        spec.attribute = el.value;
        const first = EL.ATTR_ELEMENT[spec.attribute] || '火';
        if (Array.isArray(spec.elements) && spec.elements[0]) spec.elements[0].key = first;
        if (spec.coreFunction === '伤害' && !EL.DAMAGE_TYPES.includes(spec.damageType)) {
            spec.damageType = EL.damageTypeOfAttribute(spec.attribute);
        }
        paint(); return;
    }
    if (f === 'coreFunction') {
        spec.coreFunction = el.value;
        const rng = EL.consumableRanges(spec.quality);
        if (spec.coreFunction === '伤害') {
            if (!EL.DAMAGE_TYPES.includes(spec.damageType)) spec.damageType = EL.damageTypeOfAttribute(spec.attribute);
            if (!(spec.amount > 0) || !rng) spec.amount = rng ? EL.midOf(rng.damage) : 0;
            if (!EL.ENEMY_TARGETS.includes(spec.target)) spec.target = '单体敌方';
        } else if (spec.coreFunction === '治疗') {
            if (!['hp', 'mp'].includes(spec.healKind)) spec.healKind = 'hp';
            if (!(spec.amount > 0) || !rng) spec.amount = rng ? EL.midOf(rng.heal) : 0;
            if (!EL.FRIENDLY_TARGETS.includes(spec.target)) spec.target = '自身';
        } else {
            spec.amount = 0;
        }
        paint(); return;
    }
    if (f === 'target') { spec.target = el.value; paint(); return; }
    if (f === 'damageType') { spec.damageType = el.value; paint(); return; }
    if (f === 'healKind') { spec.healKind = el.value; paint(); return; }
    if (f === 'amount') {
        spec.amount = Math.max(0, Math.round(num(el.value, 0)));
        repaintBlock('cl-it-preview', itemPreviewHtml(spec));
        return;
    }
    if (f === 'uses' || f === 'qty') {
        spec[f] = clampInt(el.value, 1, 999, 1);
        repaintBlock('cl-it-preview', itemPreviewHtml(spec));
        return;
    }
}

function onChange(ev) {
    if(ev.target?.dataset?.cl==='quick'){
        const key=ev.target.dataset.f;
        LAB.quick[key]=ev.target.value;
        if(key==='groups'&&+LAB.quick.groups>+LAB.quick.foes)LAB.quick.foes=LAB.quick.groups;
        LAB.quick=quickOptions(LAB.quick);
        if(['foes','groups','atk','act','passive'].includes(key)){
            const panel=LAB.root?.querySelector('.cl-quick');
            if(panel)panel.outerHTML=quickHTML(LAB.quick);
        }
        return;
    }
    if(ev.target?.dataset?.cl==='option'){LAB.options[ev.target.dataset.f]=ev.target.value;return}
    const t = ev.target;
    if (!t || !t.getAttribute) return;
    const k = t.getAttribute('data-cl');
    if (!k) return;
    const key = t.getAttribute('data-key');
    const f = t.getAttribute('data-f');

    if (k === 'unit-field') {
        const u = unitByKey(key);
        if (!u) return;
        if (f === 'name') { u.name = t.value; return; }          // 文本不重绘，保住光标
        u[f] = num(t.value, 0);
        return;                                                  // 数值已经显示在框里，不必重绘
    }
    if (k === 'unit-attr') {
        const u = unitByKey(key);
        if (!u) return;
        u.attrs[t.getAttribute('data-a')] = num(t.value, 0);
        return;
    }

    /* ---- 元素技能编辑 ---- */
    if (k === 'sb-field') {
        const b = LAB.builder;
        if (!b || b.mode !== 'element') return;
        changeSkillSpec(b.spec, f, t);
        return;
    }
    if (k === 'sb-elem-key' || k === 'sb-elem-lv') {
        const b = LAB.builder;
        if (!b || b.mode !== 'element') return;
        const i = Number(t.getAttribute('data-i'));
        const e = Array.isArray(b.spec.elements) ? b.spec.elements[i] : null;
        if (!e) return;
        if (k === 'sb-elem-key') e.key = t.value;
        else e.level = clampInt(t.value, 1, 6, 1);
        paint();
        return;
    }

    /* ---- 旧版词缀组装器 ---- */
    if (k === 'skill-field') {
        const b = LAB.builder;
        if (!b || b.mode !== 'legacy') return;
        const spec = b.spec;
        if (f === 'name') { spec.name = t.value; return; }
        if (f === 'kind') {
            spec.kind = t.value;
            if (spec.kind === 'passive') {
                spec.target = '自身';
                spec.domain = '';
                spec.lines.forEach(l => { delete l.turns; });
            } else if (spec.target === '自身' && spec.kind === 'atk') {
                spec.target = '单体敌方';
            }
            paint(); return;
        }
        if (f === 'quality') { applyQuality(spec, t.value); paint(); return; }
        if (f === 'dmgType' || f === 'target' || f === 'domain') { spec[f] = t.value; paint(); return; }
        spec[f] = num(t.value, 0);
        repaintVals(); return;
    }
    if (k === 'lex-id') {
        const b = LAB.builder;
        if (!b || b.mode !== 'legacy') return;
        const line = b.spec.lines[Number(t.getAttribute('data-li'))];
        if (!line) return;
        const xi = Number(t.getAttribute('data-xi'));
        const e = LEXICON_BY_ID.get(t.value);
        const r = e && levelRange(e, b.spec.quality);
        line.lex[xi] = { id: t.value, lv: r ? r[0] : (e ? e.lvMin : 1) };
        paint(); return;
    }
    if (k === 'lex-lv') {
        const b = LAB.builder;
        if (!b || b.mode !== 'legacy') return;
        const line = b.spec.lines[Number(t.getAttribute('data-li'))];
        if (!line) return;
        const x = line.lex[Number(t.getAttribute('data-xi'))];
        if (x) x.lv = Math.max(1, Math.round(num(t.value, 1)));
        paint(); return;
    }
    if (k === 'line-turns') {
        const b = LAB.builder;
        if (!b || b.mode !== 'legacy') return;
        const line = b.spec.lines[Number(t.getAttribute('data-li'))];
        if (!line) return;
        const v = Math.round(num(t.value, 1));
        if (v >= 1) line.turns = v; else delete line.turns;
        repaintVals(); return;
    }

    /* ---- 装备编辑 ---- */
    if (k === 'eq-field') {
        const b = LAB.equipBuilder;
        if (!b) return;
        changeEquipSpec(b.spec, f, t);
        return;
    }
    if (k === 'eq-elem-key' || k === 'eq-elem-lv') {
        const b = LAB.equipBuilder;
        if (!b) return;
        const i = Number(t.getAttribute('data-i'));
        const e = Array.isArray(b.spec.elements) ? b.spec.elements[i] : null;
        if (!e) return;
        if (k === 'eq-elem-key') e.key = t.value;
        else e.level = clampInt(t.value, 1, 6, 1);
        paint();
        return;
    }

    /* ---- 道具编辑 / 列表 ---- */
    if (k === 'it-field') {
        const b = LAB.itemBuilder;
        if (!b) return;
        changeItemSpec(b.spec, f, t);
        return;
    }
    if (k === 'it-elem-key' || k === 'it-elem-lv') {
        const b = LAB.itemBuilder;
        if (!b) return;
        const i = Number(t.getAttribute('data-i'));
        const e = Array.isArray(b.spec.elements) ? b.spec.elements[i] : null;
        if (!e) return;
        if (k === 'it-elem-key') e.key = t.value;
        else e.level = clampInt(t.value, 1, 6, 1);
        paint();
        return;
    }
    if (k === 'item-field') {
        const u = unitByKey(key);
        if (!u) return;
        const i = Number(t.getAttribute('data-i'));
        const item = (u.itemLib || [])[i];
        if (!item) return;
        if (f === 'qty' || f === 'uses') {
            item.spec[f] = clampInt(t.value, 1, 999, 1);
            if (t && 'value' in t) t.value = String(item.spec[f]);
        }
        return;
    }
}

function bind(root) {
    root.addEventListener('click', onClick);
    root.addEventListener('change', onChange);
}

/**
 * 从设置页「战斗测试」打开。
 * @param {object} ctx 插件 ctx（要带 combatV7.startTest / openBattleStage / openModal / esc）
 */
export function openCombatLab(ctx) {
    ensureCss();
    LAB.ctx = ctx || {};
    LAB.close = null;
    resetLab();
    const { ov, close } = ctx.openModal({
        title: '战斗测试 · 本地摆阵',
        bodyHtml: '<div id="cl-mount"></div>',
        buttons: [{ label: '关闭', cls: '' }],
        onOpen: (root, closeFn) => {
            const modal = root.querySelector ? root.querySelector('.wx-modal') : null;
            if (modal && modal.classList) modal.classList.add('cl-wide');
            LAB.root = root.querySelector('#cl-mount');
            if (closeFn) LAB.close = closeFn;
            paint();
            bind(LAB.root);
        },
    });
    if (!LAB.close) LAB.close = close;
    return ov;
}

/** 停用插件时清状态（层由 shell 的 teardown 统一移除）。 */
export function teardownCombatLab() {
    LAB.root = null; LAB.ctx = null; LAB.close = null;
    LAB.builder = null; LAB.equipBuilder = null; LAB.itemBuilder = null; LAB.msg = null;
}

export default { openCombatLab, teardownCombatLab };
