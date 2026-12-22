import {refreshResolvedEffect} from '../src/element_resolver.js';
import {describeChainEntry} from '../src/resolved_effect.js';
import { LEXICON_BY_ID, resolveLexRef } from '../src/lexicon_data.js';

// Paths use a shared 48-unit seal. Only trusted dictionary data enters SVG.
const marks = {
    interrupt_action:'M-15 14L-5 1H-14L8-17 2-4H15L-6 17 0 4H-5',
    disrupt_attack:'M0-18L4-5 17-8 7 2 13 15 0 8-13 15-7 2-17-8-4-5Z',
    suppress_both:'M-16-12L-9 0 0-16 9 0 16-12 12 7H-12ZM-11 12H11M0 7V17',
    dot_pct:'M0-17C-4-7-14 0-12 8S5 22 11 9Q16 0 0-17ZM-6 5Q0 17 6 4Q5-2 0 3',
    guard_shield:'M0-16L15-10 12 6 0 17-12 6-15-10ZM-10-1Q-5-6 0-1T10-1M0 1V11',
    guard_heal:'M-15 5Q-5 13 0 6T15 5Q13 16 0 17T-15 5M0-17V1M-9-8H9',
    check_up:'M-14 7L0-9 14 7M-9 13L0 3 9 13M0-16V-10',
    check_down:'M-14-7L0 9 14-7M-9-13L0-3 9-13M0 16V10',
    flat_dmg:'M-15 15L3-10 16-16 10-3ZM-13 1L-1 13M-16 16L-7 7',
    true_dmg:'M0-19L5-3 16 0 5 3 0 19-5 3-16 0-5-3ZM-11-11L11 11M11-11L-11 11',
    ignore_shield:'M-6 11L-13 5-15-10 0-16 6-13M14-6L12 6 0 17M-16 16L16-16H5M16-16V-5',
    armor_pen:'M-14-10L0-16 14-10 11 6 0 16-11 6ZM3-16L-5 0H4L-1 15M-16 0H-9M9 0H16',
    hit_up:'M-16 0Q0-20 16 0Q0 20-16 0ZM0-15V15M-5 0H5',
    hit_down:'M-16 0Q0-20 16 0Q0 20-16 0ZM-13 14L13-14',
    eva_up:'M-17 10Q-6-15 16-14Q10 0-7 3M-9 10Q4 10 11 4M-4 15L4 14',
    eva_down:'M-17-9Q-6 13 16 13Q10 0-7-3M-9-10Q4-10 11-4M0-15V15',
    init_up:'M-16-10L-3 0-16 10M-4-13L11 0-4 13M16-14V14',
    resist_up:'M0-17L14-8V8L0 17-14 8V-8ZM-8 0L0-8 8 0 0 8Z',
    resist_down:'M0-17L14-8V8L0 17-14 8V-8ZM-8 0H8',
    heal:'M0 17Q-20 2-14-8Q-7-16 0-6Q7-16 14-8Q20 2 0 17ZM0-3V9M-6 3H6',
    shield:'M0-17L15-10 12 6 0 17-12 6-15-10ZM0-12V11L8 4 10-7Z',
    fortify:'M-15 14V-11H-9V-5H-3V-11H3V-5H9V-11H15V14ZM-4 14V4Q0-2 4 4V14',
    block:'M-13-11L13 11M13-11L-13 11M-14 4L-6 13M14 4L6 13M-16-1V-15H-3M16-1V-15H3',
    deflect:'M-15 10Q0 10 8-12L-3-8M8-12L13-2M-12-9L13 14',
    thorns:'M-16 7L-13-9-6 0 0-17 6 0 13-9 16 7 0 16ZM-6 5L0 10 6 5',
    cover:'M0-17L16-7 12 8 0 17-12 8-16-7ZM-10 3L0-6 10 3M-6 8L0 3 6 8',
    counter:'M-13-1A14 14 0 1 1-7 12M-17-10L-13 0-3-5M-5 6L9-8',
    assist:'M-16 0L-6-10 4 0-6 10ZM-4 0L6-10 16 0 6 10Z',
    sure_hit:'M0-13A13 13 0 1 1-.1-13M0-19V-6M0 19V6M-19 0H-6M19 0H6M0-3L3 0 0 3-3 0Z',
};
const elements = {
    str:['#ff7144','M0 0Q-9-8 0-21Q-2-12 5-10Q9-3 0 0Z'],
    agi:['#66f5ce','M-5 0Q-1-15 13-19Q3-11 3 0Z'],
    con:['#ffc35a','M-4-2L-6-13 0-19 6-13 4-2ZM0-19V-2'],
    int:['#83deff','M0 0V-22M-6-14L0-8 6-14M-4-19L0-15 4-19'],
    per:['#c69aff','M0 0Q-12-8 1-22Q-3-8 6-6Z'],
};
const groups = {
    rupture:'armor_pen ignore_shield true_dmg flat_dmg',
    bind:'interrupt_action disrupt_attack suppress_both dot_pct',
    ward:'guard_shield shield block fortify deflect cover resist_up',
    bloom:'heal guard_heal',
    echo:'thorns counter assist',
    sight:'hit_up sure_hit init_up eva_up check_up',
    curse:'hit_down eva_down check_down resist_down',
};
const colors = {rupture:'#ff865e',bind:'#c599ff',ward:'#76c6ff',bloom:'#65f5ae',echo:'#ffb75f',sight:'#ffe593',curse:'#fa77a7'};
const family = new Map(Object.entries(groups).flatMap(([f,str])=>str.split(' ').map(h=>[h,f])));
const roman = ['','Ⅰ','Ⅱ','Ⅲ','Ⅳ','Ⅴ','Ⅵ'];

// 元素组合使用与旧词条相同的星纹容器，元素节点和等级直接来自 ResolvedEffect。
// 这样战斗牌、技能预览、战报演出都只依赖同一份解析结果。
const elementVisuals = {
    // 元素纹章：按素材元素核重画成矢量线稿——火焰、旋风涡纹、晶岩山、水滴涡纹、蚀月星。
    // shift 是包围盒中心的微调；icon() 先把路径移到原点再缩放。
    '火': { color:'#ff8951', group:'rupture', path:'M1 -12 C3 -7 8 -4 8 1 C8 6 4 10 -1 12 C-6 10 -9 6 -9 1 C-9 -3 -5 -6 -3 -9 C-3 -6 -3 -3 -1 -1 C0 -4 0 -8 1 -12 Z M1 -3 C3 1 2 5 0 8 C-2 5 -2 1 1 -3 Z M-9 2 C-12 4 -12 7 -10 9 M8 2 C11 4 11 7 9 9', shift:[0.5, 0], ray:'M0 0L-4-10 0-22 4-10Z' },
    '风': { color:'#69ffd8', group:'sight', path:'M0 0 C3 -1 4 -4 2 -6 C0 -8 -4 -7 -5 -4 C-7 -1 -5 3 -2 4 C2 6 7 4 8 0 C9 -5 5 -9 0 -10 C-6 -11 -11 -6 -11 0', size:1.1, shift:[1.423, 2.672], ray:'M0 0V-22M-6-14L0-8 6-14M-4-19L0-15 4-19' },
    '土': { color:'#ffcb77', group:'ward', path:'M0 -12 L5 -4 L4 7 L0 10 L-4 7 L-5 -4 Z M-5 -4 L0 0 L5 -4 M0 -12 V0 L4 7 M0 0 L-4 7 M-10 8 L-7 0 L-3 8 Z M10 8 L7 0 L3 8 Z', shift:[0, 1], ray:'M0 0L-8-12 0-23 8-12Z' },
    '水': { color:'#88e4ff', group:'bind', path:'M0 -12 C-2 -7 -8 -2 -8 3 C-8 8 -4 11 0 11 C4 11 8 8 8 3 C8 -2 2 -7 0 -12 Z M-4 4 C-2 0 2 -1 4 2 C5 4 4 6 2 7 C0 8 -2 7 -3 5 C-4 3 -2 2 0 3', shift:[0, 0.5], ray:'M0 0Q-10-10 0-24Q10-10 0 0Z' },
    '冥': { color:'#ca91ff', group:'curse', path:'M2 -11 A11 11 0 1 0 2 11 A9 9 0 1 1 2 -11 Z M5 -3.5 L7.5 0 L5 3.5 L2.5 0 Z', shift:[0.75, 0], ray:'M0 0C-16-8 12-18-2-26C17-17-12-9 0 0Z' },
};

function resolvedEffectOf(card) {
    return refreshResolvedEffect(card?.resolvedEffect || card?.resolved || card?.effectResolved || null);
}

function elementEntriesOf(card) {
    const effect = resolvedEffectOf(card);
    const list = Array.isArray(effect?.elements) ? effect.elements
        : Array.isArray(card?.elements) ? card.elements : [];
    return list.filter(Boolean).map((e, i) => ({
        key: e.key || e.element || e.name || e.type || '',
        level: Number(e.level ?? e.lv ?? e.grade ?? 1) || 1,
        index: i,
    })).filter(e => elementVisuals[e.key]);
}

function elementRunes(card) {
    const effect = resolvedEffectOf(card);
    const elementsList = elementEntriesOf(card);
    if (!elementsList.length || effect?.valid === false) return [];
    const chain = Array.isArray(effect?.effectChain) ? effect.effectChain : [];
    return elementsList.map((e, i) => {
        const v = elementVisuals[e.key];
        const linked = chain[i] || chain[chain.length - 1] || {};
        return {
            order: i, line: i, id: `element_${e.key}_${i}`, name: e.key, element: e.key,
            lv: Math.max(1, Math.min(6, e.level)), hook: 'element', group: v.group,
            path: v.path, shift: v.shift, size: v.size, color: v.color, ray: v.ray,
            effectId: linked.effectId || '', visualId: linked.visualId || effect?.visualId || '',
        };
    });
}
export function runes(card) {
    const elementRs = elementRunes(card);
    if (elementRs.length) return elementRs;
    const d = card?.domain;
    const source = d?.entries?.length ? d.entries : card?.lex;
    const out = [];
    const lines=String(card?.effectText || '').split(/\r?\n/).filter(Boolean);
    for (const x of Array.isArray(source) ? source : []) {
        const ref = resolveLexRef(x);
        if (!ref || out.some(y=>y.id===ref.id)) continue;
        const {id,lv} = ref;
        const e = LEXICON_BY_ID.get(id);
        const f = family.get(e.hook);
        const el = elements[e.attr] || elements[e.id.split('_').at(-1).toLowerCase()];
        const line=lines.findIndex(text=>text.includes('级'+e.name+'］') || text.includes('级'+e.name+']'));
        out.push({order:out.length,line:line<0 ? -1 : line,id:e.id, name:e.name, lv, hook:e.hook, group:f, path:marks[e.hook],
            color:el?.[0] || colors[f], ray:el?.[1] || elements[{ward:'con',bloom:'agi',bind:'per',rupture:'str',sight:'int',echo:'con',curse:'per'}[f]][1]});
    }
    return out.sort((a,b)=>b.lv-a.lv || a.id.localeCompare(b.id));
}
const repeat = (n,fn)=>Array.from({length:n},(_,i)=>fn(i,i*360/n)).join('');
const svg = (body,cls='')=>`<svg aria-hidden="true" class="${cls}" viewBox="-50 -50 100 100" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round">${body}</svg>`;
const icon = (r,k=1)=>`<path d="${r.path}" transform="scale(${k * (r.size || 1)})${r.shift ? ` translate(${r.shift[0]} ${r.shift[1]})` : ''}" stroke-width="2.2"/>`;
function seal(r) {
    const n = r.lv + 3;
    return `<g style="color:${r.color}"><circle r="25"/>${repeat(n,(_,a)=>`<path transform="rotate(${a}) translate(0 -26)" d="${r.ray}" fill="currentColor" fill-opacity=".18"/>`)}
    ${r.lv>=2?'<circle r="38" stroke-dasharray="1 4"/>':''}
    ${r.lv>=3?'<circle r="45" stroke-width=".65"/>':''}
    ${r.lv>=4?repeat(n,(_,a)=>`<path transform="rotate(${a+180/n})" d="M-7-32L0-46 7-32"/>`):''}
    ${r.lv>=5?'<circle r="49" stroke-dasharray="11 3 1 3"/>':''}
    ${r.lv===6?'<path d="M0-48L42 24H-42ZM0 48L42-24H-42Z" opacity=".65"/>':''}</g>`;
}

export function crest(rs) {
    if (!rs.length) return '';
    const r=rs[0];
    return svg(`<g class="vr-spin">${seal(r)}</g>`+
        `<g style="color:${r.color}">${icon(r,1.08)}</g>`+
        repeat(rs.length,(i,a)=>`<g transform="rotate(${a}) translate(0 -38) rotate(${-a})" style="color:${rs[i].color}"><circle r="9" fill="#100f18"/>${icon(rs[i],.38)}</g>`),'vr-crest');
}
export function inscription(rs) {
    return rs.map(r=>r.name+' '+roman[r.lv]).join(' · ');
}

export function effectChainOf(card) {
    const effect = resolvedEffectOf(card);
    return Array.isArray(effect?.effectChain) ? effect.effectChain.filter(Boolean) : [];
}
export function effectTitleOf(card) {
    const effect = resolvedEffectOf(card);
    return effect?.valid === false ? '元素组合未识别' : (effect?.name || card?.name || '元素效果');
}
export function effectSummaryOf(card) {
    const effect = resolvedEffectOf(card);
    if (effect?.valid === false) return effect.error || '元素组合未识别';
    const chain = effectChainOf(card);
    return chain.length?chain.map(e=>e.tier+' '+e.name+'：'+describeChainEntry(e)).join('；'):(effect?.summary||'');
}
export function strip(rs) {
    return rs.map(r=>`<span style="color:${r.color}" title="${r.name} ${r.lv}级">${svg(icon(r,2.35))}${roman[r.lv]}</span>`).join('');
}
// Every affix contributes a separate petal and trajectory, even with equal levels.
const trails = {
    rupture:'M0 0L-4-22 0-57 4-22Z',
    bind:'M0 0Q-26-15 0-41Q26-15 0 0M0-9Q20-25 0-46Q-20-25 0-9',
    ward:'M0-6L-10-18-8-36 0-43 8-36 10-18Z',
    bloom:'M0 0Q-24-34 0-43Q24-34 0 0M0 0V-37',
    echo:'M-5-7L8-21 0-21 10-44-9-19 0-19Z',
    sight:'M0 0V-50M-8-33L0-44 8-33M-5-24L0-31 5-24',
    curse:'M0 0C-29-11 19-21-4-44C24-21-14-11 0 0Z',
};
// The engine flattens the original effect lines in order. Recover explicit
// boundaries when available, otherwise keep adjacent pairs together.
export function effectRows(rs) {
    const rows=[];
    for (const r of [...rs].sort((a,b)=>a.order-b.order)) {
        const last=rows.at(-1);
        if (!last || last.length===2 || last[0].line!==r.line) rows.push([r]);
        else last.push(r);
    }
    return rows;
}
function fusion(rs) {
    const has=g=>rs.some(r=>r.group===g);
    const designs=[];
    if (has('ward') && has('bloom')) designs.push(repeat(8,(_,a)=>`<path transform="rotate(${a})" d="M0 0Q-32-22 0-46Q32-22 0 0" stroke="#8effcc" fill="#8effcc12"/>`));
    if (has('rupture') && (has('sight') || has('bind'))) designs.push(repeat(4,(_,a)=>`<path transform="rotate(${a+45})" d="M-8-42L0-55 8-42M0-55V-21" stroke="#ffcf8b"/>`));
    if (has('echo') && has('ward')) designs.push(repeat(12,(_,a)=>`<path transform="rotate(${a})" d="M-8-38L0-51 8-38 0-42Z" fill="#ffa56166"/>`));
    if (has('bind') && (has('curse') || rs.filter(x=>x.group==='bind').length>1)) designs.push(repeat(3,(_,a)=>`<ellipse transform="rotate(${a})" rx="22" ry="48" stroke-dasharray="5 2" stroke="#baaaff"/>`));
    // One band per distinct resonance. Keep the previously drawn bands faint.
    return designs.map((d,i)=>`<g transform="scale(${[.99,.86,.73,.60][i]})"><g class="vr-resonance" style="--beat:${i}">${d}</g></g>`).join('');
}
function pairedOrbits(rs) {
    const rows=effectRows(rs);
    if (rs.length<2) return '';
    return rows.map((row,i)=>{
        const a=i*360/rows.length;
        const n=row.length===1 ? 1 : 2;
        const half=rows.length===1 ? 76 : 150/rows.length;
        return `<g transform="rotate(${a})"><g class="vr-pair" style="--beat:${i}">
            ${repeat(n,j=>{
                const r=row[j],sign=j===0?1:-1;
                const x=51*Math.sin(half*Math.PI/180),y=-51*Math.cos(half*Math.PI/180);
                return `<g transform="scale(${sign} 1)" color="${r.color}">
                   <path d="M0-51A51 51 0 0 1 ${x} ${y}" stroke-width="${.35+r.lv*.1}"/>
                   <g transform="rotate(${half*.64}) translate(0 -51) scale(${sign} 1) rotate(${-a-sign*half*.64})"><circle r="5.6" fill="#100f1c"/>${icon(r,.24)}</g>
                   <path d="${r.ray}" transform="translate(0 -51) scale(.28)" fill="currentColor"/>
                </g>`;
            })}
        </g></g>`;
    }).join('');
}
export function mandala(rs) {
    if (!rs.length) return '';
    const count=rs.length;
    const petals=repeat(count,(i,a)=>{
        const r=rs[i];
        const n=count===1 ? 6 : count===2 ? 4 : 2;
        return `<g style="color:${r.color};--delay:${i*38}ms" transform="rotate(${a/n})">${repeat(n,(_,b)=>
            `<g transform="rotate(${b})"><g class="vr-petal">
            <path d="${trails[r.group]}" transform="scale(1 ${.72+r.lv*.061})" fill="currentColor" fill-opacity=".11" stroke-width=".46"/>
            ${repeat(r.lv,j=>`<path transform="translate(0 ${-13-j*4})" d="M-1 0L0-2 1 0 0 2Z" fill="currentColor" stroke="none"/>`)}
            <path d="${r.ray}" transform="translate(0 -40) scale(.55)" stroke-width="1"/>
            </g></g>`)}</g>`;
    });
    const nodes=repeat(count,(i,a)=>{
        const r=rs[i];
        return `<g transform="rotate(${a+90}) translate(0 -41) rotate(${-a-90})" style="color:${r.color}">
            <g class="vr-node"><circle r="7.7" fill="#0c101d" stroke-width=".4"/>${icon(r,.31)}
            ${repeat(r.lv,(_,b)=>`<circle transform="rotate(${b})" cy="-7.7" r=".85" fill="currentColor" stroke="none"/>`)}</g></g>`;
    });
    return svg(`<g stroke-width=".34" color="#f9dc9b"><g class="vr-spin"><circle r="45"/><circle r="46" stroke-dasharray=".3 2.11" stroke-width="1.4"/><circle r="36"/>${fusion(rs)}</g><g class="vr-reverse">${petals}</g>${nodes}${pairedOrbits(rs)}</g>`,'vr-mandala');
}


export function burst(layer, avatar, rs, speed=1) {
    if (!layer || !avatar || !rs.length || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const b=avatar.getBoundingClientRect(), o=layer.getBoundingClientRect();
    const el=document.createElement('div');
    el.className='vr-burst';
    el.style.cssText=`left:${b.left+b.width/2-o.left}px;top:${b.top+b.height/2-o.top}px;--duration:${700/speed}ms;--size:${72+rs[0].lv*15}px`;
    el.innerHTML=svg(repeat(rs.length,(i,a)=>{
        const r=rs[i];
        return `<g transform="rotate(${a})" style="color:${r.color}">${repeat(Math.min(r.lv+2,Math.ceil(18/rs.length)),(_,b)=>`<g transform="rotate(${b+i*17})"><path transform="scale(.42 ${.4+r.lv*.09})" d="${trails[r.group]}" stroke-width="1.2" fill="currentColor" fill-opacity=".18"/></g>`)}</g>`;
    })+icon(rs[0]),'vr-rays');
    el.style.color=rs[0].color;
    el.onanimationend=e=>{if(e.target===el) el.remove();};
    while (layer.querySelectorAll('.vr-burst').length>=6) layer.querySelector('.vr-burst').remove();
    layer.appendChild(el);
}
export const runeCSS=`
.vr-crest,.vr-mandala,.vr-rays{display:block;overflow:visible;pointer-events:none;width:100%;height:100%}
.vr-pair,.vr-resonance{transform-origin:0 0;animation:vr-combine calc(235ms / var(--vr-rate,1)) calc((140ms + var(--beat)*245ms) / var(--vr-rate,1)) ease-out both}
@keyframes vr-combine{0%{opacity:0;transform:scale(.78)}45%{opacity:1;transform:scale(1)}100%{opacity:.38;transform:scale(1)}}
.vr-pair{animation-name:vr-link}
@keyframes vr-link{0%{opacity:0;transform:scale(.8)}65%{opacity:1;transform:scale(1.02)}100%{opacity:.86;transform:scale(1)}}
.vr-spin,.vr-reverse,.vr-node,.vr-petal{transform-origin:0 0}
.vr-mandala .vr-spin,.flipcard .vr-spin,.v7c:is(.on,:hover) .vr-spin{animation:vr-orbit 16s linear infinite}
.vr-reverse{animation:vr-orbit 19s linear infinite reverse}
.vr-node{animation:vr-open .5s cubic-bezier(.17,.82,.25,1.4) both}
.vr-petal{animation:vr-open .55s var(--delay) cubic-bezier(.17,.82,.25,1.25) both}
.vr-crest{filter:drop-shadow(0 0 4px var(--rune,#f2cf81))}
.v7c .v7c-sig.vr-small{outline:none;border:0;background:none}
.v7c .vr-small .vr-crest{width:36px;height:36px;margin:-3px}
.v7c:has(.vr-small){background:radial-gradient(ellipse at 50% 23%,color-mix(in srgb,var(--rune) 22%,transparent),transparent 49%),linear-gradient(150deg,#272534,#11131f 55%,#211e27)}
.vr-altar{position:absolute;inset:0;display:grid;place-items:center;pointer-events:none}
.vr-mandala{width:min(94%,65vh);height:min(94%,65vh);filter:drop-shadow(0 0 4px #e9bd8270);animation:vr-arrive .6s ease-out both}
.lane:not(.lit) .vr-altar{display:none}
.lane:has(.vr-mandala):before{display:none}
#frontFace:has(.vr-crest){background:radial-gradient(ellipse at 50% 32%,color-mix(in srgb,var(--rune) 28%,transparent),transparent 54%),linear-gradient(150deg,#242137,#0c0f18 64%,#201c26);box-shadow:inset 0 0 0 3px #12121b,inset 0 0 0 4px rgba(var(--ec),.58),0 0 26px rgba(var(--ec),.52)}
#frontFace:has(.vr-crest) .f-sig{width:66%;height:auto;aspect-ratio:1;top:32%;transform:translate(-50%,-50%);border:none}
#frontFace:has(.vr-crest) .f-glyph{display:none}
#frontFace:has(.vr-crest) .f-nm{top:58%;bottom:auto;line-height:1.2;padding:0 6%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
#frontFace:has(.vr-crest) .f-desc{top:81%;bottom:4%;font-size:clamp(7px,1vh,10px);line-height:1.45}
.vr-strip{position:absolute;top:69%;left:5%;width:90%;display:flex;justify-content:center;gap:3%;height:9%}
.vr-strip span{display:flex;align-items:center;font:10px Georgia;min-width:0}
.vr-strip svg{width:14px;max-width:70%;height:100%}
.vr-burst{position:absolute;width:var(--size);height:var(--size);pointer-events:none;animation:vr-impact var(--duration) ease-out both;filter:drop-shadow(0 0 4px currentColor)}
@keyframes vr-impact{0%{transform:translate(-50%,-50%) scale(.14) rotate(-25deg);opacity:0}18%{opacity:1}100%{transform:translate(-50%,-50%) scale(1.24) rotate(12deg);opacity:0}}
@keyframes vr-orbit{to{transform:rotate(360deg)}}
@keyframes vr-arrive{from{opacity:0;transform:scale(.48) rotate(-24deg)}to{opacity:1;transform:scale(1)}}
@keyframes vr-open{from{opacity:0;transform:scale(.1)}to{opacity:1;transform:scale(1)}}
@media(prefers-reduced-motion:reduce){.vr-mandala *,.vr-crest *,.vr-mandala{animation:none!important}}

/* Size the spell against the actual play area, including embedded previews. */
:host{min-height:0;min-width:0}
#v7-root,#app,.stage,.scr,.btl,.mid,.field,.line,.dock,.dock-wrap,.dock-pool,.statusbar,.ctrl{min-width:0}
#app,.btl{min-height:0}
.arena{container:spell / size;display:block}
.arena .lane{position:absolute;inset:0;display:block}
.arena .vr-altar{display:block;position:absolute;inset:0;margin:auto;width:80%;height:80%;max-width:100%;max-height:100%}
.arena .vr-mandala{display:block;width:100%;height:100%}
@supports (width:1cqh){
 .arena .vr-altar{width:min(75cqw,75cqh);height:min(75cqw,75cqh)}
}
.arena .lane:not(.lit) .vr-altar{display:none}
.arena .lane.lit .halo{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%)}
.arena .cast{display:none}
.arena .flipcard{transform-origin:center}
.arena .cardwrap.in{transition-timing-function:ease-out}
.arena .cardwrap.pre,.arena .cardwrap.out{--fromY:0px!important}
.mid .fieldlog{transition:opacity .14s}
.mid.v7-casting .fieldlog,.mid.v7-casting .turn-flag,.mid.v7-casting .place-tag{opacity:0;pointer-events:none}
.mid.v7-casting .fieldlog{visibility:hidden}
@container spell (max-height:410px) or (max-width:410px){.arena .flipcard{scale:.86}}
@container spell (max-height:330px) or (max-width:330px){.arena .flipcard{scale:.68}}
@container spell (max-height:270px) or (max-width:270px){.arena .flipcard{scale:.54}}
@container spell (max-height:216px) or (max-width:216px){.arena .flipcard{scale:.43}}
@container spell (max-height:170px) or (max-width:170px){.arena .flipcard{scale:.34}}
@media(max-width:860px){
 .arena .cardwrap .flipcard{zoom:1.14}
 .btl{padding:4px max(6px,env(safe-area-inset-right)) max(5px,env(safe-area-inset-bottom)) max(6px,env(safe-area-inset-left));gap:4px}
 .btl>.line{display:flex;align-items:center;width:min(100%,396px);gap:3px}
 .btl .line-hd{position:static;transform:none;flex:0 0 15px;line-height:1.25}
 .btl .line-hd b{width:1em;font-size:10px}
 .btl .chips{min-width:0;flex:1;overflow-x:auto;overscroll-behavior-x:contain;scroll-snap-type:x proximity;padding:2px}
 .btl .chip{scroll-snap-align:start}
 .btl .chip.a,.btl .chip.e{flex:0 0 clamp(93px,calc((100% - 8px)/3),118px);min-width:0;gap:4px}
 .btl .c-m,.btl .c-n b,.btl .dock-tip{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .btl .dock-pool{overflow-x:auto;overscroll-behavior-x:contain;scroll-snap-type:x proximity}
 .dock-pool .v7c{flex-shrink:0;scroll-snap-align:start}
 .btl .dock-tabs{flex:none}
 .btl .dock-tabs button,.btl .ctrl-btn,.btl .ctrl-grp button{font-size:11px;letter-spacing:0;min-height:30px;padding:0 5px}
 .btl .ctrl-grp button{width:30px}
 .btl .ctrl{height:auto;padding:3px;gap:4px}
 .btl .fieldlog{width:46%;padding-top:34px;justify-content:safe flex-end}
 .btl .dock .v7c-nm{font-size:10px}
 .btl .dock .v7c-desc{font-size:9px}
 .btl .dock .v7c-ft{font-size:8.5px}
}
@media(max-width:520px){
 .btl .ctrl{display:grid;grid-template-columns:1.25fr 1fr 1fr}
 .btl .ctrl-prog,.btl .c-n em{display:none}
 .btl .ctrl-grp{padding:0;gap:1px}
 .btl .ctrl-grp button{flex:1;min-width:0;width:auto}
 .btl .ctrl-btn{padding:0 2px;min-width:0}
 .btl .fieldlog{width:65%}
 .btl .chip .av{width:24px;height:24px;flex-basis:24px}
 .btl .v7c .v7c-sig.vr-small{margin-bottom:4px}
 .btl .dock-pool .v7c{width:96px}
}
@media(max-height:720px){
 .btl .dock{padding:3px;gap:2px}
 .btl .dock-pool .v7c{min-height:0;height:102px;padding:18px 4px 4px}
 .btl .dock-pool .v7c-desc{display:none}
 .btl .dock-pool .v7c-nm{margin-top:3px;height:2.4em}
 .btl .dock-pool .v7c-sig{width:23px;height:23px;flex-basis:23px}
 .btl .dock-pool .vr-small .vr-crest{width:28px;height:28px}
 .btl .chip.e,.btl .chip.a{height:52px}
 .btl .statusbar{min-height:24px;padding:2px 5px}
}
@media(max-height:590px){
 .btl{overflow-y:auto;overscroll-behavior:contain}
 .btl>.mid{min-height:118px}
 .btl .dock-pool .v7c{height:76px;padding-top:16px}
 .btl .dock-pool .v7c-ft{display:none}
 .btl .dock-pool .v7c-nm{height:1.3em}
}
@media(max-height:500px) and (min-width:560px){
 .btl{display:grid;grid-template-columns:minmax(0,1fr) 202px;grid-template-rows:auto minmax(132px,1fr) auto auto;gap:3px;padding:3px 5px}
 .btl>.line,.btl>.mid,.btl>.statusbar{grid-column:1}
 .btl>.dock{grid-column:2;grid-row:1/4;min-height:0}
 .btl>.ctrl{grid-column:1/3;grid-row:4}
 .btl>.mid{min-height:0}
 .btl .dock-wrap{min-height:0;flex:1}
 .btl .dock-pool{flex-wrap:wrap;overflow-y:auto;max-height:100%;align-content:start}
 .btl .dock-pool .v7c{width:calc(50% - 4px)}
 .btl .dock-nav,.btl .dock-tip{display:none}
 .btl>.statusbar{grid-column:2;grid-row:3;align-self:end}
 .btl>.dock{grid-row:1/3}
}

`;
