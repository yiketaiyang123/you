import { runes, crest, inscription } from './battle_runes.js';

const ranks=['领域','法则','权柄'];
const tones=['#61e8d2','#b5a0ff','#ffce71'];
const around=(n,fn)=>Array.from({length:n},(_,i)=>fn(i*360/n,i)).join('');
export function realmKind(card,entries=[]) {
    const d=card?.domain;
    const text=d?.kind || card?.domainKind || card?.domainName || (typeof d==='string'?d:'');
    const tag=ranks.find(k=>text.startsWith?.(k));
    if (tag) return tag;
    if (!d && !entries.length) return '';
    const list=d?.entries?.length?d.entries:entries;
    const lv=Number(d?.lv) || (list.length && list.every(x=>x.lv===list[0].lv) ? Number(list[0].lv) : 4);
    return ranks[lv-4] || '领域';
}
// Linked circles for a domain, interlocking celestial orbits for a law,
// a winged solar crown for authority. Keep one large background per field.
export function regalia(kind) {
    const z=ranks.indexOf(kind);
    if (z<0) return '';
    const wings=around(2,(_,i)=>`<g transform="scale(${i?1:-1} 1)">
        ${around(6,(_,j)=>`<path transform="rotate(${j*7} 34 0)" d="M33 0Q61-5 95-48Q88-16 33 0Z" fill="currentColor" fill-opacity="${.22-j*.022}"/>`)}
        <path d="M33-2Q80-15 91-49Q62-12 33-9" stroke-width=".9"/>
    </g>`);
    return `<svg class="realm-art tier-${z}" viewBox="-102 -77 204 154" fill="none" stroke="currentColor" stroke-width=".45" style="color:${tones[z]}" aria-hidden="true">
    ${z===2?wings:''}
    <g class="realm-sky">
    ${around(12,(a,i)=>`<g transform="rotate(${a})"><path d="M0-55L3-43 0-32-3-43Z" fill="currentColor" fill-opacity="${i%2?.08:.3}"/><circle cy="-51" r="1" fill="#ffefcf"/></g>`)}
    <circle r="48"/><circle r="46" stroke-dasharray=".3 1.3" stroke-width="1.5"/><circle r="39"/>
    ${z===0?around(6,a=>`<circle transform="rotate(${a})" cy="-17" r="22"/>`):around(3,a=>`<path transform="rotate(${a})" d="M0-43L37 21H-37Z"/>`)}
    </g>
    ${z>=1?'<g class="realm-orbits">'+around(3,a=>`<g transform="rotate(${a})"><ellipse rx="71" ry="29"/><circle cx="71" r="2" fill="#fff5d2"/></g>`)+'</g>':''}
    ${z===2?'<path d="M-21-12L-9-4 0-22 9-4 21-12 15 8H-15ZM-14 13H14" fill="#ffca5d44" stroke-width="1.6"/>':'<path d="M0-22L12 0 0 22-12 0Z M-22 0L0-12 22 0 0 12Z" stroke-width="1"/>'}
    </svg>`;
}
function descriptor(a,st) {
    const owner=[...(st.allies || []),...(st.enemies || [])].find(u=>u.id===a.ownerId);
    const raw=owner?.skills?.find(s=>s.domain && (s.name===a.source || s.domain.name===a.name));
    const kind=realmKind(raw,a.entries) || '领域';
    return {a,kind,rs:runes({lex:a.entries}),tone:tones[ranks.indexOf(kind)]};
}
export function renderRealms(st,layer,rail) {
    if (!layer || !rail) return;
    const list=(st?.auras || []).filter(a=>a.kind==='skill').map(a=>descriptor(a,st));
    const live=new Set(list.map(x=>x.a.auraId));
    for (const node of Array.from(rail.children)) {
        if (live.has(node.dataset.aura) || node.classList.contains('fading')) continue;
        node.disabled=true;
        node.classList.add('fading');
        const finish=()=>{node.remove();if(!rail.children.length)rail.classList.remove('on');};
        node.onanimationend=ev=>{if(ev.target===node)finish();};
        setTimeout(finish,850);
    }
    if (list.length) rail.classList.add('on');
    for(const {a,kind,rs,tone} of list){
        let node=Array.from(rail.children).find(n=>!n.disabled && n.dataset.aura===a.auraId);
        const label=[kind,a.name,a.ownerName,inscription(rs)].join(' · ');
        if(node?.title===label) continue;
        if(!node){
            node=document.createElement('button');
            node.type='button';
            node.dataset.aura=a.auraId;
            rail.appendChild(node);
        }
        node.className='realm-card tier-'+ranks.indexOf(kind)+' '+(a.side==='enemy'?'hostile':'friendly');
        node.title=label;
        node.style.setProperty('--tone',tone);
        node.style.setProperty('--rune',rs[0]?.color || tone);
        node.innerHTML='<strong></strong><div class="realm-seal">'+crest(rs)+'</div><b></b><small></small>';
        node.querySelector('strong').textContent=kind;
        node.querySelector('b').textContent=a.name;
        node.querySelector('small').textContent=(a.side==='enemy'?'敌 · ':'友 · ')+a.ownerName;
        rail.scrollLeft=rail.scrollWidth;
    }
    // Strongest current aura controls the sky. Ties favor the latest cast.
    const focus=list.reduce((best,d)=>!best || ranks.indexOf(d.kind)>=ranks.indexOf(best.kind)?d:best,null);
    const key=focus ? JSON.stringify([focus.a.auraId,focus.kind]) : '';
    if(layer.dataset.focus!==key){
        layer.dataset.focus=key;
        layer.innerHTML=focus?regalia(focus.kind):'';
        layer.style.setProperty('--tone',focus?.tone || 'transparent');
        layer.classList.toggle('on',!!focus);
    }
}
export const realmCSS=`
#domainLayer{display:grid;place-items:center;transition:opacity .4s;background:radial-gradient(ellipse at center,color-mix(in srgb,var(--tone) 13%,transparent),transparent 73%)}
.realm-art{display:block;width:100%;height:100%;position:absolute;inset:0;pointer-events:none;filter:drop-shadow(0 0 2px currentColor)}
#domainLayer .realm-art{opacity:.56;animation:realm-dawn 1s ease-out}
.realm-sky,.realm-orbits{transform-origin:0 0;animation:vr-orbit 62s linear infinite}
.realm-orbits{animation-duration:38s;animation-direction:reverse}
.vr-altar .realm-art{width:130%;height:130%;inset:-15%;opacity:.9;animation:realm-dawn .76s ease-out}
#domainCard{left:6px;bottom:5px;width:max-content;max-width:55%;padding:5px;gap:6px;overflow-x:auto;scrollbar-width:thin;scrollbar-color:#9a8151 transparent;scroll-snap-type:x proximity;transition:opacity .24s}
#domainCard.on{display:flex}
.mid.v7-casting #domainCard{opacity:.48;pointer-events:none;max-width:23%;scrollbar-width:none}
.mid.v7-casting #domainLayer{opacity:.08}
.mid.v7-casting #domainCard .realm-card{max-width:100%}
#field:has(#domainCard.on) .place-tag{display:none}
.realm-card{flex:none;position:relative;display:flex;flex-direction:column;align-items:center;justify-content:space-evenly;gap:2px;width:84px;height:120px;padding:4px;cursor:pointer;color:var(--tone);border-radius:7px;border:1px solid currentColor;outline:1px solid color-mix(in srgb,var(--tone) 40%,transparent);outline-offset:-4px;background:radial-gradient(ellipse at 50% 42%,color-mix(in srgb,var(--tone) 20%,#101323),#0c0e19 72%);box-shadow:0 0 7px color-mix(in srgb,var(--tone) 36%,transparent);scroll-snap-align:start;animation:realm-land .54s ease-out both}
.realm-card .realm-seal{width:49px;aspect-ratio:1}
.realm-card.tier-1 .realm-seal{outline:1px dashed #ccb6ff9c;outline-offset:2px;border-radius:50%}
.realm-card.tier-2{background:radial-gradient(ellipse at 50% 42%,#684021,#291825 53%,#0f0e1e);border-color:#ffeab4;box-shadow:inset 0 0 12px #e69e455c,0 0 8px #e8a92e88}
.realm-card.tier-2 strong:before,.realm-card.tier-2 strong:after{content:"✦";font-size:8px;color:#fff1bd}
.realm-card.tier-2 .realm-seal{position:relative}
.realm-card.tier-2 .realm-seal:before{content:"";position:absolute;inset:-2px;border:1px solid #ffc476bb;transform:rotate(45deg) scale(.81)}
.realm-card .vr-spin{animation:vr-orbit 23s linear infinite}
.realm-card strong{font:600 11px var(--f-head);letter-spacing:.25em}
.realm-card b,.realm-card small{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:10px var(--f-ui);color:#ffedc6}
.realm-card small{color:#90daca;font-size:9px}
.realm-card.hostile small{color:#ff9586}
.realm-card.fading{animation:realm-end .65s ease-in both;pointer-events:none}
@keyframes realm-land{from{opacity:0;transform:translateY(-18%) rotate(-9deg);filter:brightness(3)}}
@keyframes realm-end{to{opacity:0;clip-path:inset(0 0 100%);transform:translateY(-14px);filter:brightness(2.6)}}
@keyframes realm-dawn{from{opacity:0;transform:scale(.54) rotate(-14deg)}}
@media(max-width:860px),(max-height:610px){
 #domainCard{bottom:2px;left:1px;gap:4px}
 .realm-card{width:65px;height:95px;gap:0}
 .realm-card .realm-seal{width:33px}
 .realm-card b,.realm-card small{font-size:9px}
 .mid:has(.realm-card) .fieldlog{width:37%}
}
@media(prefers-reduced-motion:reduce){.realm-sky,.realm-orbits,.realm-card .vr-spin{animation:none!important}}
`;
