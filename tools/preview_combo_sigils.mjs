/**
 * tools/preview_combo_sigils.mjs
 * 用用户提供的 outputs/素材线稿图鉴.html 的线稿函数，做「元素章纹 + 效果章纹」的组合试演。
 *
 * 内圈：元素章纹（按元素槽位排列，保留元素与等级）。
 * 外圈：九种效果章纹；根据解析后的效果链，把本组合触发的效果章纹点亮。
 * 线稿全部是实时 SVG 路径（从图鉴模块复用），不使用位图贴图。
 *
 * 运行：node tools/preview_combo_sigils.mjs
 * 输出：outputs/元素组合星纹试演.html
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveElements } from '../src/element_resolver.js';
import {
    EL, FX, GOLD, emblemSVG, emblemInner, fxBadgeInner,
    ELEMENT_ID_BY_NAME, EFFECT_ORDER, repeat,
} from './catalog_line_sigils.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const ROMAN = ['', 'Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ'];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (s) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[s]));
const polar = (r, deg) => { const t = deg * Math.PI / 180; return [r * Math.sin(t), -r * Math.cos(t)]; };
const fxName = (id) => FX[id]?.name || id;

const presetSpecs = [
    { title: '霜暴回廊', quality: '稀有', options: { elements: 'Ⅲ风 Ⅲ水 Ⅱ水', rarity: '稀有', attribute: '敏捷', coreFunction: '控制', carrier: 'action', targetMode: '3名敌方' } },
    { title: '雷焰霜行', quality: '稀有', options: { elements: 'Ⅲ火 Ⅲ风 Ⅲ水', rarity: '稀有', attribute: '力量', coreFunction: '伤害', carrier: 'attack', targetMode: '3名敌方' } },
    { title: '冰岩守潮', quality: '史诗', options: { elements: 'Ⅳ土 Ⅳ土 Ⅳ水 Ⅳ水', rarity: '史诗', attribute: '体质', coreFunction: '治疗', carrier: 'action', targetMode: '全体友方' } },
    { title: '凝霜领域', quality: '史诗', options: { elements: 'Ⅳ水 Ⅳ水 Ⅳ水 Ⅳ水', rarity: '史诗', attribute: '智力', coreFunction: '控制', carrier: 'action', targetMode: '全体敌方' } },
    { title: '无光权柄', quality: '神话', options: { elements: 'Ⅵ冥 Ⅵ冥 Ⅵ冥 Ⅵ冥 Ⅵ冥 Ⅵ冥', rarity: '神话', attribute: '精神', coreFunction: '减益', carrier: 'action', targetMode: '全体敌方', promotion: '权柄' } },
    { title: '燎原·裂空终权', quality: '神话', options: { elements: 'Ⅵ火 Ⅵ水 Ⅴ冥 Ⅵ风 Ⅴ土 Ⅵ火', rarity: '神话', attribute: '力量', coreFunction: '伤害', carrier: 'attack', targetMode: '全体敌方' } },
];

/* ---------- 效果链 → 九种效果章纹（试演分类） ---------- */
function effectTypes(entry) {
    const set = new Set();
    const ops = Array.isArray(entry.ops) ? entry.ops : [];
    const core = entry.coreFunction || '';
    const style = entry.style || '';
    const summary = entry.summary || '';
    const text = `${style} ${core} ${summary} ${ops.map((o) => o.name || o.id || '').join(' ')}`;

    // 核心功能是下限保证：即便该组合的 ops 较少，也能体现卡牌在做什么。
    if (/伤害/.test(core)) set.add('damage');
    if (/治疗/.test(core)) set.add('heal');
    if (/控制/.test(core)) set.add('control');
    if (/减益/.test(core)) set.add('weaken');

    for (const [id, re] of [
        ['mobility', /机动/], ['control', /控制/], ['counter', /反制/],
        ['curse', /诅咒/], ['damage', /爆发/], ['pursuit', /连击/], ['guard', /重装/],
    ]) if (re.test(style)) set.add(id);

    for (const op of ops) {
        const t = op && op.op, name = (op && (op.name || op.id)) || '';
        if (t === 'damage') set.add(/追击/.test(name) ? 'pursuit' : 'damage');
        else if (t === 'execute') set.add('damage');
        else if (t === 'dot') set.add((/魂|诅咒|幽冥/.test(name) || op.element === '冥') ? 'curse' : 'damage');
        else if (['heal', 'healOverTime', 'cleanse'].includes(t)) set.add('heal');
        else if (t === 'shield') set.add('guard');
        else if (t === 'control') set.add('control');
        else if (t === 'debuff') set.add('weaken');
        else if (t === 'status') set.add(/寒意|冻结/.test(name) ? 'control' : 'weaken');
        else if (t === 'buff') {
            if (/反震|反击/.test(name)) set.add('counter');
            else if (/闪避|命中|残影|蓄锐|先攻/.test(name)) set.add('mobility');
            else if (/护/.test(name)) set.add('guard');
            else if (/追击/.test(name)) set.add('pursuit');
        } else if (t === 'bounce' || t === 'charge') set.add('pursuit');
        else if (t === 'resource') set.add('mobility');
    }

    // 摘要关键词只补充 ops 没直接写出的结果; 治疗只从 ops/核心功能判断, 避免“降低治疗效果”误判成治疗。
    for (const [id, re] of [
        ['damage', /伤害|灼烧|灼热|爆破|爆裂/],
        ['guard', /护盾|减伤|格挡|防御/],
        ['pursuit', /追击|追刃|追加|弹射|连击/],
        ['control', /控制|减速|冻结|失衡|幻惑|延迟|压制|击退/],
        ['mobility', /闪避|先攻|位移|残影/],
        ['weaken', /破甲|削弱|治疗衰减|减疗|降低[^。；]{0,4}(闪避|命中|抵抗|防御|治疗)/],
        ['curse', /诅咒|灵魂|魂印|幽冥|蚀/],
        ['counter', /反制|反震|反击/],
    ]) if (re.test(text)) set.add(id);
    return EFFECT_ORDER.filter((id) => set.has(id));
}
function effectTypesForChain(chain) {
    const set = new Set();
    for (const entry of chain) for (const id of effectTypes(entry)) set.add(id);
    return EFFECT_ORDER.filter((id) => set.has(id));
}

/* ---------- 组合星纹构图 ---------- */
function buildWheel(full, active) {
    const activeSet = new Set(active);
    const els = full.elements || [];
    let s = `<svg class="sigil-wheel" viewBox="-104 -104 208 208" role="img" aria-label="元素章纹与效果章纹环">`;
    s += `<g fill="none" stroke="${GOLD}" stroke-linecap="round" stroke-linejoin="round">`;
    s += `<circle r="101" stroke-width=".32" opacity=".32"/>`;
    s += `<circle r="98.6" stroke-width=".22" opacity=".22" stroke-dasharray=".45 2.2"/>`;
    s += `<circle r="85" stroke-width=".28" opacity=".18"/>`;
    s += `<circle r="69" stroke-width=".24" opacity=".18"/>`;
    s += `<circle r="53" stroke-width=".28" opacity=".16"/>`;
    s += `<circle r="37" stroke-width=".24" opacity=".16" stroke-dasharray=".7 2.2"/>`;
    s += repeat(72, (i) => {
        const long = i % 6 === 0;
        return `<path transform="rotate(${i * 5})" d="M0 ${long ? '-101.8' : '-101.3'}V${long ? '-103.2' : '-102.4'}" stroke-width="${long ? '.5' : '.26'}" opacity=".42"/>`;
    });
    s += `</g>`;

    // 内圈：元素槽位章纹（不替换）
    els.forEach((e, i) => {
        const el = EL[ELEMENT_ID_BY_NAME[e.key]];
        if (!el) return;
        const angle = i * 360 / els.length;
        const [x, y] = polar(53, angle);
        s += `<g class="el-slot" data-element="${esc(e.key)}" style="--ec:${el.color}" transform="translate(${x.toFixed(2)} ${y.toFixed(2)})"><g transform="scale(.285)">${emblemInner(el)}</g></g>`;
        const [lx, ly] = polar(65.8, angle);
        s += `<text class="el-label" x="${lx.toFixed(2)}" y="${ly.toFixed(2)}" text-anchor="middle" dominant-baseline="middle" font-family="'Microsoft YaHei','SimSun',sans-serif" font-size="3.4" fill="#ead8b1">${esc(e.key)} ${ROMAN[e.level] || ''}</text>`;
    });

    // 外圈：九种效果章纹。本组合触发的点亮，其余压暗作对照。
    EFFECT_ORDER.forEach((id, i) => {
        const fx = FX[id];
        if (!fx) return;
        const angle = i * 360 / EFFECT_ORDER.length;
        const [x, y] = polar(85, angle);
        const on = activeSet.has(id);
        s += `<g class="fx-slot ${on ? 'on' : 'off'}" data-effect="${id}" style="--fc:${fx.color}" transform="translate(${x.toFixed(2)} ${y.toFixed(2)})"><g transform="scale(.205)">${fxBadgeInner(fx)}</g></g>`;
        const [lx, ly] = polar(96.3, angle);
        s += `<text class="fx-label ${on ? 'on' : 'off'}" x="${lx.toFixed(2)}" y="${ly.toFixed(2)}" text-anchor="middle" dominant-baseline="middle" font-family="'Microsoft YaHei','SimSun',sans-serif" font-size="3.1" fill="${on ? fx.color : '#676074'}">${esc(fx.name)}</text>`;
    });
    s += `</svg>`;
    return s;
}

function buildCard(title, quality, full, active) {
    const els = full.elements || [];
    const primary = EL[ELEMENT_ID_BY_NAME[els[0]?.key]] || EL.fire;
    const effectLine = active.map((id) => `<span style="color:${FX[id].color}">${esc(FX[id].name)}</span>`).join('');
    return `<div class="combo-card" style="--rune:${primary.color}">`
        + `<small class="card-kicker">◇　A R C A N A　◇</small>`
        + `<div class="card-emblem">${emblemSVG(primary)}</div>`
        + `<h2>${esc(title)}</h2>`
        + `<div class="card-meta">${esc(quality)} · ${els.length} 枚元素${full.rank ? ' · ' + esc(full.rank) : ''}</div>`
        + `<div class="card-fx"><b>点亮　</b>${effectLine}</div>`
        + `</div>`;
}

function buildChain(full) {
    const chain = full.effectChain || [];
    let html = `<div class="active-box"><small>本组合点亮的效果章纹（试演归类）</small><div class="fx-chips">`
        + effectTypesForChain(chain)
            .map((id) => `<span class="fx-chip" style="color:${FX[id].color};border-color:${FX[id].color}66">${esc(FX[id].name)}</span>`).join('')
        + `</div></div>`;
    html += chain.map((e, i) => {
        const types = effectTypes(e);
        const chips = types.length
            ? `<div class="chain-fx">${types.map((id) => `<span style="color:${FX[id].color}">${esc(FX[id].name)}</span>`).join('')}</div>`
            : '';
        return `<div class="chain-item"><div class="chain-head"><b>${i + 1}</b><span>${esc(e.name)}</span><em>${esc(e.tier)} · ${e.levelSum} 级</em></div><p>${esc(e.summary)}</p>${chips}<small>${esc(e.trigger || '')}${e.roll ? ' · ' + esc(e.roll) : ''}</small></div>`;
    }).join('');
    return html;
}

const presets = presetSpecs.map((p) => {
    const full = resolveElements(p.options);
    const active = effectTypesForChain(full.effectChain || []);
    const els = full.elements || [];
    const maxLv = Math.max(...els.map((e) => e.level), 0);
    const summary = `${els.length} 枚元素　·　最高 ${ROMAN[maxLv] || ''} 级　·　${p.quality}${full.rank ? ' · ' + full.rank : ''}`;
    return {
        title: p.title,
        stageHtml: `<div class="wheel" style="--rune:${(EL[ELEMENT_ID_BY_NAME[els[0]?.key]] || EL.fire).color}">${buildWheel(full, active)}${buildCard(p.title, p.quality, full, active)}</div>`,
        chainHtml: buildChain(full),
        summary,
    };
});

/* ---------- 复用旧版页面的外框样式，只替换舞台 ---------- */
const legacyHtml = read('outputs/词条试演.html');
const legacyCSS = legacyHtml.match(/<style>([\s\S]*?)<\/style>/i)?.[1] || '';
if (!legacyCSS) throw new Error('读不到 outputs/词条试演.html 的旧版样式');

const css = `
section{background:radial-gradient(ellipse at 50% 46%,#1b1e31 0,#0e111d 55%,#07090f 100%)}
#stage{position:relative;isolation:isolate;display:grid;place-items:center;min-height:720px;overflow:hidden}
.wheel{position:relative;display:grid;place-items:center;width:min(96%,94vh);max-width:1050px;aspect-ratio:1;--rune:#e9bd82}
.wheel:before{content:"";position:absolute;inset:12%;border-radius:50%;background:radial-gradient(circle,color-mix(in srgb,var(--rune) 14%,transparent) 0,transparent 68%);filter:blur(5px);pointer-events:none;z-index:0}
.sigil-wheel{position:absolute;inset:0;width:100%;height:100%;display:block;overflow:visible;z-index:1;pointer-events:none}
.el-slot{filter:drop-shadow(0 0 2.2px color-mix(in srgb,var(--ec) 55%,transparent))}
.fx-slot{transition:opacity .25s ease,filter .25s ease}
.fx-slot.on{filter:drop-shadow(0 0 2.8px color-mix(in srgb,var(--fc) 75%,transparent))}
.fx-slot.off{opacity:.22;filter:grayscale(.85)}
.combo-card{position:relative;z-index:2;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:5px;width:clamp(200px,22vw,250px);min-height:280px;padding:16px 16px 18px;border:1px solid #b5955c;border-radius:15px;background:linear-gradient(160deg,#1a1d2c 0,#0e111b 70%);text-align:center;box-shadow:0 20px 50px #000b,0 0 52px color-mix(in srgb,var(--rune) 22%,transparent)}
.card-kicker{font:11px Georgia,serif;letter-spacing:4px;color:#cbb389}
.card-emblem{width:94px;height:94px;flex:0 0 auto}
.card-emblem svg{display:block;width:100%;height:100%}
.combo-card h2{font:700 24px/1.2 SimSun,serif;letter-spacing:3px;color:#ffe8b6;margin:1px 0 0;max-width:100%;overflow-wrap:anywhere}
.card-meta{font:12px "Microsoft YaHei",sans-serif;color:#a99e8b}
.card-fx{display:flex;justify-content:center;align-items:baseline;flex-wrap:wrap;gap:2px 7px;font:11px/1.5 "Microsoft YaHei",sans-serif;color:#cbbd9f}
.card-fx b{font-weight:normal;color:#8f8676}
.active-box{border:1px solid #484153;border-radius:8px;padding:9px 11px;margin:8px 0 14px;background:#11142670}
.active-box small{display:block;color:#9c8d73;font-size:11px;margin-bottom:5px;letter-spacing:1px}
.fx-chips{display:flex;gap:5px 6px;flex-wrap:wrap}
.fx-chip{border:1px solid;border-radius:999px;padding:1px 8px;font-size:12px;line-height:1.6;white-space:nowrap}
#slots{margin:14px 0 8px}
.chain-item{padding:7px 0 7px 11px;margin:8px 0;border-left:2px solid #8b7c6070}
.chain-head{display:flex;align-items:baseline;gap:7px;flex-wrap:wrap}
.chain-head b{width:17px;height:17px;display:inline-grid;place-items:center;border-radius:50%;background:#2a2633;border:1px solid #7c6a52;color:#f2d49a;font:11px Georgia,serif}
.chain-head span{color:#fff2cf;font-size:13px}
.chain-head em{font-style:normal;color:#8fdff9;font-size:11px;margin-left:auto}
.chain-item p{margin:3px 0 0;color:#b9b0a0;font-size:12px;line-height:1.55}
.chain-item small{display:block;margin-top:3px;color:#8e8792;font-size:11px;line-height:1.45}
.chain-fx{display:flex;flex-wrap:wrap;gap:2px 7px;margin-top:3px;font-size:11px}
.legacy-link{color:#e8ca89;text-decoration:none;border-bottom:1px solid #8b755655}
.legacy-link:hover{color:#fff2cf}
#note{color:#d1c1a0;font-size:12px;line-height:1.7}
#note span{color:#8e8792}
@keyframes wheel-cast{0%{opacity:.45;transform:scale(.88) rotate(-3deg)}55%{opacity:1;transform:scale(1.035) rotate(1deg)}100%{opacity:1;transform:none}}
@keyframes card-cast{0%{transform:scale(.93) translateY(10px)}55%{transform:scale(1.045) translateY(-8px)}100%{transform:scale(1) translateY(0)}}
.wheel.cast .sigil-wheel{animation:wheel-cast .9s ease-out both}
.wheel.cast .combo-card{animation:card-cast .9s cubic-bezier(.18,.77,.24,1.2) both}
.wheel.cast .fx-slot.on{animation:fx-pop .9s ease-out both}
@keyframes fx-pop{0%{opacity:.2;filter:none}55%{opacity:1;filter:drop-shadow(0 0 7px var(--fc))}100%{opacity:1}}
@media(max-width:850px){
  #stage{min-height:460px}
  .wheel{width:min(96%,86vw)}
  .combo-card{width:clamp(140px,27vw,200px);min-height:0;padding:12px}
  .card-emblem{width:70px;height:70px}
  .combo-card h2{font-size:19px}
}
@media(max-width:560px){
  .wheel{width:100%;max-width:100%}
  .combo-card{width:112px;gap:3px;padding:8px 8px 9px;border-radius:11px}
  .card-kicker{font-size:7px;letter-spacing:2px}
  .card-emblem{width:38px;height:38px}
  .combo-card h2{font-size:13px;letter-spacing:1px}
  .card-meta{font-size:8px}
  .card-fx{font-size:0;gap:0}
  .card-fx b{display:none}
  .el-label,.fx-label{font-size:2.3px}
}
`;

const dataJSON = JSON.stringify(presets);
const html = `<!DOCTYPE html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>星纹典藏 · 元素组合星纹</title><style>${legacyCSS}${css}</style>
<main><section><header>✧ 星纹典藏<small>THE ASTRAL CODEX</small></header><div id="stars"></div><div id="stage"></div><footer><small id="summary"></small><button id="play">✦　再次施放</button></footer></section>
<aside><small>WORLD OPTIMIZER　/　V7</small><h1>元素组合星纹</h1><nav></nav><div id="slots"></div><p>内圈保留元素章纹；外圈是九种效果章纹，本组合触发的亮起。线稿取自素材线稿图鉴，全部是实时 SVG 路径，不是贴图。</p><p><a class="legacy-link" href="./元素技能星纹试演.html">对照元素图标版</a> · <a class="legacy-link" href="./素材线稿图鉴.html">素材线稿图鉴</a></p><div id="note"></div></aside></main>
<script>
const DATA=${dataJSON};
const $=s=>document.querySelector(s);
let active=0;
function render(){
 const item=DATA[active];
 $('#stage').innerHTML=item.stageHtml;
 $('#slots').innerHTML=item.chainHtml;
 $('#summary').textContent=item.summary;
 $('#note').innerHTML='<span>内圈 元素章纹 = 配方　/　外圈 效果章纹 = 组合效果</span><br>亮起的是按当前效果链试演归类点亮的效果章纹；暗下的为效果图鉴中的其他类型。';
}
$('#stars').innerHTML=Array.from({length:110},(_,i)=>'<i style="left:'+(i*61.8%100)+'%;top:'+(i*i*3.17%100)+'%;animation-delay:-'+(i%8)+'s"></i>').join('');
for(const [i,item] of DATA.entries()){
 const b=document.createElement('button');b.textContent=item.title;b.onclick=()=>{active=i;document.querySelectorAll('nav button').forEach(x=>x.classList.remove('active'));b.classList.add('active');render()};$('nav').append(b);
}
$('#play').onclick=()=>{const w=$('.wheel');if(!w)return;w.classList.remove('cast');void w.offsetWidth;w.classList.add('cast');setTimeout(()=>w.classList.remove('cast'),1000)};
const initial=Math.min(DATA.length-1,Math.max(0,(Number((location.hash||'').replace('#',''))||1)-1));
document.querySelectorAll('nav button')[initial].click();
</script></html>`;

const out = path.join(ROOT, 'outputs', '元素组合星纹试演.html');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html, 'utf8');
console.log(out);
