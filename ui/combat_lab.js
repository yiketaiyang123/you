/**
 * ui/combat_lab.js — 设置页「战斗测试」
 * ============================================================================
 * 摆一场想测的战斗，然后点「进入对战界面」：
 *   · 我方：主角 + 队友（最多 5 人），等级 / 五维 / HP·MP·SP / 攻防命中闪避都能改
 *   · 敌方：数量随意（最多 8 个），每个都能单独设实力与技能
 *   · 技能：按《物品技能生成协议》用词条拼 —— 词条数 = 品质等级，一条效果行最多 2 条，
 *           效果句数 = ⌈词条数 ÷ 2⌉（神话 6 条 = 3 句）。规则全部由 src/lexicon_build.js 判，
 *           这里只负责摆界面，不另写一份规则。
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
import { resolveElements } from '../src/element_resolver.js';

/** 与 core/combat_link.js 的 MAX_ALLIES 一致：超出会被接线层按顺序截断。 */
const MAX_ALLIES = 5;
const MAX_ENEMIES = 8;

const ATTRS = [['str', '力量'], ['agi', '敏捷'], ['con', '体质'], ['int', '智力'], ['spi', '精神']];
const KINDS = [['atk', '攻击技'], ['act', '动作技'], ['passive', '被动']];

const LAB = {
    root: null,
    ctx: null,
    close: null,
    allies: [],
    enemies: [],
    builder: null,     // { key, index, spec }
    msg: null,         // { type:'err'|'ok', text }
    uid: 0,
};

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

const CSS_ID = 'cl-css';
const CSS = `
.wx-modal.cl-wide{max-width:min(880px,96vw);max-height:92vh;display:flex;flex-direction:column;padding:14px 16px}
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
.cl-row{display:flex;flex-wrap:wrap;gap:6px;margin:5px 0}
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
.cl-err{font-size:11px;color:#B3261E;background:#FDECEA;border-radius:7px;padding:5px 8px;margin:5px 0;line-height:1.65}
.cl-warn{font-size:11px;color:#8A6D1F;background:#FBF3DF;border-radius:7px;padding:5px 8px;margin:5px 0;line-height:1.65}
.cl-foot{position:sticky;bottom:0;display:flex;gap:8px;align-items:center;flex-wrap:wrap;
  padding:9px 0 2px;background:var(--wx-surface);border-top:1px solid var(--wx-line);margin-top:10px}
.cl-foot .cl-sp{flex:1 1 auto}
.cl-msg{font-size:11.5px;margin:6px 0;line-height:1.6}
.cl-msg.err{color:#B3261E}
.cl-msg.ok{color:var(--wx-ok)}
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
    };
}
function makeSkillSpec() {
    return {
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
function makeElementSkillSpec() {
    return {
        elementSkill: true, name: '霜暴回廊', kind: 'act', quality: '稀有', target: '全体敌方',
        coreFunction: '控制', attribute: '敏捷', elements: [{ key: '风', level: 3 }, { key: '水', level: 3 }, { key: '水', level: 2 }],
        costMp: 12, costSp: 0, cd: 0, uses: 0,
    };
}
function resolveElementTestCard(spec) {
    const carrier = spec.kind === 'atk' ? 'attack' : spec.kind === 'passive' ? 'passive' : 'action';
    try {
        const effect = resolveElements({ elements: spec.elements, rarity: spec.quality, attribute: spec.attribute, coreFunction: spec.coreFunction, carrier, targetMode: spec.target });
        return { ...spec, resolvedEffect: effect, hasElementData: true, power: spec.kind === 'atk' ? 180 : 0, pct: spec.kind === 'atk' ? 1 : 0 };
    } catch (err) { return { ok: false, error: err?.message || String(err) }; }
}
function elementSkillValidation(spec) {
    const card = resolveElementTestCard(spec);
    if (card.ok === false) return { ok: false, errors: [card.error], count: spec.elements?.length || 0, lines: 0 };
    return { ok: card.resolvedEffect?.valid !== false, errors: card.resolvedEffect?.valid === false ? [card.resolvedEffect.error || '元素组合未识别'] : [], count: spec.elements.length, lines: card.resolvedEffect?.effectChain?.length || 0 };
}
function resetLab() {
    LAB.uid = 0;
    LAB.allies = [makeUnit('ally', 1, true)];
    LAB.enemies = [makeUnit('enemy', 1, false)];
    LAB.builder = null;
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

/* ------------------------------------------------------------------ 渲染 */

function fieldNum(label, key, f, value, opt = {}) {
    const step = opt.step ? ` step="${opt.step}"` : '';
    const min = opt.min != null ? ` min="${opt.min}"` : '';
    const max = opt.max != null ? ` max="${opt.max}"` : '';
    return `<label class="cl-f">${esc(label)}<input type="number" data-cl="unit-field" data-key="${esc(key)}"`
        + ` data-f="${esc(f)}" value="${esc(value)}"${step}${min}${max}></label>`;
}

function renderSkill(u, spec, i) {
    const v = spec.elementSkill ? elementSkillValidation(spec) : validateBuild(spec);
    const kindLabel = (KINDS.find(k => k[0] === spec.kind) || ['', '技能'])[1];
    const lines = spec.elementSkill ? (resolveElementTestCard(spec).resolvedEffect?.effectChain || []).map(e => `${e.tier} ${e.name}｜${e.summary}`) : effectLinesOf(spec);
    return `<div class="cl-skill">
      <b>${esc(spec.name || '（未命名技能）')}</b>
      <span class="cl-tag">${esc(kindLabel)} · ${esc(spec.quality)}</span>
      <span class="cl-dim">${v.count} 条词条 / ${v.lines} 句效果</span>
      <button type="button" class="wx-btn sm" data-cl="skill-open" data-key="${esc(u.key)}" data-i="${i}">编辑</button>
      <button type="button" class="wx-btn danger sm" data-cl="skill-del" data-key="${esc(u.key)}" data-i="${i}">删除</button>
      ${v.ok ? '' : `<div class="cl-err">${esc(v.errors[0])}</div>`}
      <div class="cl-eff">${lines.map(l => esc(l)).join('<br>') || '（还没有效果行）'}</div>
    </div>`;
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

/** 组装器的「要几条 / 几句」提示（数值改动时只重画这一块，不动按钮）。 */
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
/** 组装器的报错 / 警告（同样只重画这一块）。 */
function msgsHTML(spec) {
    const v = validateBuild(spec);
    return v.errors.map(e => '<div class="cl-err">' + esc(e) + '</div>').join('')
        + v.warnings.map(e => '<div class="cl-warn">' + esc(e) + '</div>').join('');
}
/** 只替换组装器里的提示块：数值框失焦时不能整页重绘，否则刚按下的按钮会被换掉、那一次点击就丢了。 */
function repaintVals() {
    const b = LAB.builder;
    if (!b || !LAB.root || !LAB.root.querySelector) return;
    const a = LAB.root.querySelector('#cl-vals');
    if (a) a.innerHTML = valsHTML(b.spec);
    const m = LAB.root.querySelector('#cl-msgs');
    if (m) m.innerHTML = msgsHTML(b.spec);
}

function renderBuilder(u) {
    const b = LAB.builder;
    const spec = b.spec;
    const passive = spec.kind === 'passive';

    const sel = (f, list, cur) => `<select data-cl="skill-field" data-f="${esc(f)}">`
        + list.map(o => {
            const val = Array.isArray(o) ? o[0] : o;
            const lab = Array.isArray(o) ? o[1] : o;
            return `<option value="${esc(val)}"${String(val) === String(cur) ? ' selected' : ''}>${esc(lab)}</option>`;
        }).join('') + '</select>';
    const numF = (label, f, value, opt = {}) => {
        const step = opt.step ? ` step="${opt.step}"` : '';
        const min = opt.min != null ? ` min="${opt.min}"` : '';
        return `<label class="cl-f">${esc(label)}<input type="number" data-cl="skill-field" data-f="${esc(f)}"`
            + ` value="${esc(value)}"${step}${min}></label>`;
    };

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
      <h5>组装技能 · ${esc(u.name || '')}</h5>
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
        <button type="button" class="wx-btn primary sm" data-cl="skill-save">保存这个技能</button>
        <button type="button" class="wx-btn sm" data-cl="skill-cancel">取消</button>
      </div>
    </div>`;
}

function renderUnit(u) {
    const isAlly = u.side === 'ally';
    const head = `<div class="cl-uhead">
      <b>${esc(u.isHero ? '主角' : (isAlly ? '队友' : '敌人'))}</b>
      <label class="cl-f">名字<input type="text" data-cl="unit-field" data-key="${esc(u.key)}" data-f="name" value="${esc(u.name)}"></label>
      ${fieldNum('等级', u.key, 'level', u.level, { min: 1, max: 99 })}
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
    const builder = (LAB.builder && LAB.builder.key === u.key) ? renderBuilder(u) : '';
    return `<section class="cl-unit${u.isHero ? ' cl-hero' : ''}">
      ${head}${attrs}${stats}
      <div class="cl-row"><b style="font-size:11.5px">技能</b>
        <button type="button" class="wx-btn sm" data-cl="skill-open" data-key="${esc(u.key)}" data-i="-1">＋ 加技能</button>
        <button type="button" class="wx-btn sm" data-cl="element-skill-add" data-key="${esc(u.key)}">＋ 添加元素组合技能</button>
      </div>
      ${skills}${builder}
    </section>`;
}

function renderBody() {
    const msg = LAB.msg
        ? `<div class="cl-msg ${LAB.msg.type === 'err' ? 'err' : 'ok'}">${esc(LAB.msg.text)}</div>`
        : '';
    return `<div class="cl-root">
      <p class="cl-note">本地测试台：这里配的数据只用于这一场测试战斗。<b>不读角色面板、不写存档、不回灌正文、不进战报记录、不动正文战牌。</b>
        默认角色按正常天赋、同品质中位武器/防具生成（含防具 HP）；技能和道具为空，由你添加。
        技能按当前元素组合协议生成：品质决定元素槽位（普通 1 … 神话 6），元素等级使用Ⅰ–Ⅵ，组合效果由战斗引擎解析。旧词条组装器仍保留用于兼容性测试。</p>
      ${msg}
      <div class="cl-sec">
        <h4>我方（${LAB.allies.length} / ${MAX_ALLIES}）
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
    LAB.root.innerHTML = renderBody();
}

/* ------------------------------------------------------------------ 交互 */

function setMsg(type, text) { LAB.msg = { type, text }; }

function openBuilder(key, index) {
    const u = unitByKey(key);
    if (!u) return;
    if (index >= 0 && u.skills[index]) {
        LAB.builder = { key, index, spec: JSON.parse(JSON.stringify(u.skills[index])) };
    } else {
        LAB.builder = { key, index: -1, spec: makeSkillSpec() };
    }
    paint();
}
function saveSkill() {
    const b = LAB.builder;
    if (!b) return;
    const u = unitByKey(b.key);
    if (!u) { LAB.builder = null; paint(); return; }
    const v = validateBuild(b.spec);
    if (!v.ok) { setMsg('err', '这个技能还不合规：' + v.errors[0]); paint(); return; }
    if (b.index < 0) u.skills.push(b.spec);
    else u.skills[b.index] = b.spec;
    LAB.builder = null;
    setMsg('ok', '技能「' + b.spec.name + '」已保存（' + v.count + ' 条词条 / ' + v.lines + ' 句效果）');
    paint();
}
function randomAssemble() {
    const b = LAB.builder;
    if (!b) return;
    const lex = randomLex(b.spec.quality, 'skill');
    if (!lex.length) { setMsg('err', '这个品质抽不到合规组合（同名/冲突/排不出合规效果行），手选吧'); paint(); return; }
    b.spec.lines = toLines(lex);
    if (!String(b.spec.name || '').trim()) b.spec.name = b.spec.quality + '试招';
    setMsg('ok', '已随机组装 ' + lex.length + ' 条词条');
    paint();
}

/** 把界面上的单位 + 技能方案转成引擎能直接吃的对象；不合规的技能收集成错误。 */
function collectUnits() {
    const errors = [];
    const conv = (u) => {
        const hp = clampInt(u.hpMax, 1, 99999999, 1);
        const mp = clampInt(u.mpMax, 0, 99999999, 0);
        const sp = clampInt(u.spMax, 0, 99999999, 0);
        const out = {
            id: u.isHero ? 'hero' : (u.side + ':' + u.key),
            name: String(u.name || '').trim() || (u.side === 'ally' ? '队友' : '敌人'),
            side: u.side,
            level: clampInt(u.level, 1, 99, 1),
            attrs: {
                str: num(u.attrs.str), agi: num(u.attrs.agi), con: num(u.attrs.con),
                int: num(u.attrs.int), spi: num(u.attrs.spi),
            },
            hp: { cur: hp, max: hp },
            atk: num(u.atk), def: num(u.def), hit: num(u.hit), eva: num(u.eva),
            lex: [], skills: [], items: [],
        };
        if (mp > 0) out.mp = { cur: mp, max: mp };
        if (sp > 0) out.sp = { cur: sp, max: sp };
        const tag = (u.isHero ? '主角' : (u.side === 'ally' ? '队友' : '敌人')) + '「' + out.name + '」';
        u.skills.forEach((spec, i) => {
            if (spec.elementSkill) {
                const card = resolveElementTestCard(spec);
                if (card.ok === false || card.resolvedEffect?.valid === false) {
                    errors.push(tag + '的元素技能「' + (spec.name || ('#' + (i + 1))) + '」：' + (card.error || card.resolvedEffect?.error || '元素组合未识别'));
                } else if (spec.kind === 'passive') out.lex.push(...(card.resolvedEffect.effectChain || []).flatMap(() => []));
                else out.skills.push(card);
                return;
            }
            const r = buildSkill(spec);
            if (!r.ok) { errors.push(tag + '的技能「' + (spec.name || ('#' + (i + 1))) + '」：' + r.errors[0]); return; }
            if (r.passive) out.lex.push(...r.lex);
            else out.skills.push(r.card);
        });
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

function startBattle() {
    const { errors, allies, enemies, hero } = collectUnits();
    if (errors.length) { setMsg('err', errors.join('；')); paint(); return; }
    if (!hero || !enemies.length) { setMsg('err', '至少要有一个我方和一个敌方'); paint(); return; }
    const cv = LAB.ctx && LAB.ctx.combatV7;
    if (!cv || typeof cv.startTest !== 'function') { setMsg('err', '当前接线没有测试开战接口'); paint(); return; }
    const r = cv.startTest({ name: '战斗测试', units: { hero, allies, enemies } });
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

function onClick(ev) {
    const t = ev.target && ev.target.closest ? ev.target.closest('[data-cl]') : null;
    if (!t) return;
    const k = t.getAttribute('data-cl');
    const key = t.getAttribute('data-key');
    const li = Number(t.getAttribute('data-li'));
    const xi = Number(t.getAttribute('data-xi'));
    const i = Number(t.getAttribute('data-i'));

    if (k === 'unit-add') {
        const side = t.getAttribute('data-side');
        const list = side === 'ally' ? LAB.allies : LAB.enemies;
        const cap = side === 'ally' ? MAX_ALLIES : MAX_ENEMIES;
        if (list.length >= cap) { setMsg('err', (side === 'ally' ? '我方' : '敌方') + '最多 ' + cap + ' 个'); paint(); return; }
        list.push(makeUnit(side, list.length + 1, false));
        paint(); return;
    }
    if (k === 'element-skill-add') {
        const u = unitByKey(key);
        if (!u) return;
        const spec = makeElementSkillSpec();
        spec.name = u.side === 'enemy' ? '霜骨回响' : '霜暴回廊';
        u.skills.push(spec);
        setMsg('ok', '已添加合法元素组合技能「' + spec.name + '」');
        paint(); return;
    }
    if (k === 'unit-del') {
        const u = unitByKey(key);
        if (!u || u.isHero) return;
        const list = u.side === 'ally' ? LAB.allies : LAB.enemies;
        if (list.length <= 1) { setMsg('err', '至少留一个'); paint(); return; }
        list.splice(list.indexOf(u), 1);
        if (LAB.builder && LAB.builder.key === key) LAB.builder = null;
        paint(); return;
    }
    if (k === 'skill-open') { openBuilder(key, i); return; }
    if (k === 'skill-del') {
        const u = unitByKey(key);
        if (!u) return;
        u.skills.splice(i, 1);
        if (LAB.builder && LAB.builder.key === key) LAB.builder = null;
        paint(); return;
    }
    if (k === 'skill-save') { saveSkill(); return; }
    if (k === 'skill-cancel') { LAB.builder = null; paint(); return; }
    if (k === 'skill-random') { randomAssemble(); return; }
    if (k === 'line-add') {
        const b = LAB.builder; if (!b) return;
        const x = defaultLexFor(b.spec);
        b.spec.lines.push({ lex: x ? [x] : [] });
        paint(); return;
    }
    if (k === 'line-del') { const b = LAB.builder; if (!b) return; b.spec.lines.splice(li, 1); paint(); return; }
    if (k === 'lex-add') {
        const b = LAB.builder; if (!b) return;
        const line = b.spec.lines[li]; if (!line || line.lex.length >= 2) return;
        const x = defaultLexFor(b.spec);
        if (x) line.lex.push(x);
        paint(); return;
    }
    if (k === 'lex-del') {
        const b = LAB.builder; if (!b) return;
        const line = b.spec.lines[li]; if (!line) return;
        line.lex.splice(xi, 1);
        if (!line.lex.length) b.spec.lines.splice(li, 1);
        paint(); return;
    }
    if (k === 'reset') { resetLab(); setMsg('ok', '已重置为默认测试阵容'); paint(); return; }
    if (k === 'start') { startBattle(); return; }
}

function onChange(ev) {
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
    if (k === 'skill-field') {
        const b = LAB.builder; if (!b) return;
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
        // 数值框的 change 是在失焦时触发的：此刻用户可能正按着某个按钮，
        // 整页重绘会把那个按钮换掉、那一次点击就丢了。只更新提示块。
        spec[f] = num(t.value, 0);
        repaintVals(); return;
    }
    if (k === 'lex-id') {
        const b = LAB.builder; if (!b) return;
        const line = b.spec.lines[Number(t.getAttribute('data-li'))];
        if (!line) return;
        const xi = Number(t.getAttribute('data-xi'));
        const e = LEXICON_BY_ID.get(t.value);
        const r = e && levelRange(e, b.spec.quality);
        line.lex[xi] = { id: t.value, lv: r ? r[0] : (e ? e.lvMin : 1) };
        paint(); return;
    }
    if (k === 'lex-lv') {
        const b = LAB.builder; if (!b) return;
        const line = b.spec.lines[Number(t.getAttribute('data-li'))];
        if (!line) return;
        const x = line.lex[Number(t.getAttribute('data-xi'))];
        if (x) x.lv = Math.max(1, Math.round(num(t.value, 1)));
        paint(); return;
    }
    if (k === 'line-turns') {
        const b = LAB.builder; if (!b) return;
        const line = b.spec.lines[Number(t.getAttribute('data-li'))];
        if (!line) return;
        const v = Math.round(num(t.value, 1));
        if (v >= 1) line.turns = v; else delete line.turns;
        repaintVals(); return;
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
    LAB.builder = null; LAB.msg = null;
}

export default { openCombatLab, teardownCombatLab };
