// One back per battle shadow root. All geometry is drawn in a 200 x 282 frame.
const tiers = ['普通','优良','稀有','史诗','传说','神话'];
const repeat = (n, draw) => Array.from({length:n}, (_,i)=>draw(i,i*360/n)).join('');
const corner = `
 <path d="M-91-72V-114L-74-132H-28L-49-124H-70L-84-110V-92Z" fill="url(#vr-metal)" stroke="none"/>
 <path d="M-92-95Q-67-108-62-132M-91-78Q-80-104-48-111T-24-130M-91-129L-58-96M-80-126Q-92-98-61-110Q-49-126-69-119Q-73-110-64-114"/>
 <path d="M-88-124L-72-113-83-110Z M-85-90Q-64-103-53-109Q-69-92-85-90" fill="url(#vr-metal)"/>
 <path d="M-95-134L-85-134-95-124Z" fill="var(--jewel)"/>
 <path d="M-94-61L-83-42V-16L-92 0M-92-93Q-74-74-85-61Q-92-66-85-74"/>
`;
const crown = `
 <path d="M0-133L21-119 10-104 0-71-10-104-21-119Z" fill="#101525"/>
 <path d="M-51-132Q-18-128 0-89Q18-128 51-132L23-117 0-78-23-117Z" fill="url(#vr-metal)"/>
 <path d="M0-138L10-120 0-98-10-120Z" fill="#141426" stroke-width="2"/>
 <path d="M0-132L5-120 0-106-5-120Z" fill="var(--jewel)"/>
 <path d="M-63-90Q-15-103 0-57Q15-103 63-90M-52-95L0-57 52-95M-16-88L0-60 16-88"/>
`;
export function cardBack(rs, quality, attack) {
    const rank=Math.max(1,tiers.indexOf(quality)+1);
    const primary=rs[0];
    const mark=primary?.path || (attack ? 'M0-19L5 6H-5ZM-11 6H11M0 6V17' : 'M0-17L15-9 12 6 0 17-12 6-15-9Z');
    const rays=primary?.ray || 'M0 0L-3-8 0-17 3-8Z';
    const gems=repeat(rank,i=>`<path transform="translate(${(i-(rank-1)/2)*10} 88)" d="M0-5L3 0 0 5-3 0Z" fill="var(--jewel)"/>`);
    return `<svg aria-hidden="true" viewBox="-100 -141 200 282" preserveAspectRatio="none" style="--jewel:${primary?.color || '#ffe4a4'}" fill="none" stroke="url(#vr-metal)" stroke-linejoin="round">
    <defs>
      <linearGradient id="vr-metal" x1="0" y1="0" x2=".55" y2="1">
       <stop stop-color="#936039"/><stop offset=".24" stop-color="#fff2bf"/><stop offset=".48" stop-color="#be8549"/><stop offset=".68" stop-color="#fff1af"/><stop offset="1" stop-color="#ad713b"/>
      </linearGradient>
      <radialGradient id="vr-gem"><stop stop-color="var(--jewel)" stop-opacity=".72"/><stop offset=".8" stop-color="var(--jewel)" stop-opacity=".23"/><stop offset="1" stop-color="#090a16"/></radialGradient>
    </defs>
    <rect x="-96" y="-137" width="192" height="274" rx="7" stroke-width="2"/>
    <rect x="-91" y="-132" width="182" height="264" rx="4" stroke-dasharray="1 3"/>
    <path d="M0-119L88 0 0 119-88 0ZM0-101L78 0 0 101-78 0Z" stroke="currentColor" stroke-width="1.6"/>
    ${[1,-1].map(y=>`<g transform="scale(1 ${y})">${corner}<g transform="scale(-1 1)">${corner}</g>${crown}</g>`).join('')}
    <g class="vb-dial">
      <circle r="68" stroke-width="2"/><circle r="62" stroke="currentColor" stroke-width="4" stroke-dasharray="1 3.06"/>
      ${repeat(8,(_,a)=>`<g transform="rotate(${a})"><path d="M-9-49L0-81 9-49 0-40Z" fill="#0e1221" stroke-width="1.6"/><path d="M0-75L4-53 0-46Z" fill="url(#vr-metal)"/><path d="${rays}" transform="translate(0 -45) rotate(22.5)" stroke="var(--jewel)"/></g>`)}
    </g>
    <circle r="49" fill="#0c1020" stroke-width="3"/>
    ${repeat(12,(_,a)=>`<path transform="rotate(${a})" d="M-10-39L0-48 10-39" fill="currentColor" fill-opacity=".38"/>`)}
    <circle r="38" fill="url(#vr-gem)" stroke="var(--jewel)" stroke-width="2"/>
    <path class="vb-mark" d="${mark}" transform="scale(1.55)" stroke="#fff6d8" stroke-width="2.3" stroke-linecap="round"/>
    <path d="M-36 88L-29 80H29L36 88 29 96H-29Z" fill="#101321" stroke-width="1.5"/>
    ${gems}
    </svg>`;
}
export const backCSS=`
.flipcard .face.back{color:rgb(var(--ec));border:1px solid #f1cf89;background:radial-gradient(ellipse at center,rgba(var(--ec),.32),transparent 72%),repeating-linear-gradient(45deg,#f9d29509 0 1px,transparent 1px 5px),linear-gradient(155deg,#202038,#090c19 52%,#201d2f);box-shadow:0 8px 20px #000a,0 0 22px rgba(var(--ec),.58)}
.flipcard .face.back svg{display:block;width:100%;height:100%;position:absolute;inset:0}
.flipcard .face.back:before{display:none}
.flipcard .face.back:after{inset:0;border:0;background:linear-gradient(112deg,transparent 35%,#ffe4a94d 46%,#fffad99c 49%,transparent 62%);opacity:0}
.cardwrap.in .face.back:after{opacity:1;animation:vb-foil .48s ease-out both}
.vb-dial{transform-origin:0 0;animation:vb-turn .52s ease-out both}
.vb-mark{filter:drop-shadow(0 0 4px var(--jewel))}
.cardwrap.pre .inner{transition:none}
@keyframes vb-turn{from{transform:rotate(-34deg)}to{transform:rotate(0)}}
@keyframes vb-foil{from{transform:translateX(-110%)}to{transform:translateX(110%)}}
@media(prefers-reduced-motion:reduce){.flipcard .face.back:after,.vb-dial{animation:none!important}.flipcard .face.back:after{display:none}}
`;
