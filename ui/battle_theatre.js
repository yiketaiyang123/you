import { LEXICON_BY_ID } from '../src/lexicon_data.js';

const modes=['标准','极致','精简'];
const key='woa.battle.visuals.v1';
export function modeIndex(next) {
    try {
        if (next != null) localStorage.setItem(key,String(next));
        const i=Number(localStorage.getItem(key));
        if (modes[i]) return i;
    } catch { /* private browsing */ }
    return next ?? 0;
}
export function setMode(root,mode,speed) {
    if(!root) return;
    root.dataset.detail=String(mode);
    root.style.setProperty('--tempo',String(speed));
    const button=root.querySelector('[data-v7="visuals"]');
    if(button) button.textContent='特效 · '+modes[mode];
}
export const reduced=()=>!!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const many=(n,draw)=>Array.from({length:n},(_,i)=>draw(i,360*i/n)).join('');
const palette={
    fire:'#ff8951',ice:'#88e4ff',wind:'#69ffd8',stone:'#ffcb77',void:'#ca91ff',
    heal:'#70ffc0',ward:'#83baff',steel:'#ffe2a0',retort:'#ff8389'
};
const affinity={__proto__:null,STR:'fire',AGI:'wind',CON:'stone',INT:'ice',PER:'void',力量:'fire',敏捷:'wind',体质:'stone',智力:'ice',精神:'void',灼热:'fire',锐风:'wind',磐岩:'stone',冰冷:'ice',幽冥:'void',火:'fire',风:'wind',土:'stone',水:'ice',冥:'void',str:'fire',agi:'wind',con:'stone',int:'ice',spi:'void',per:'void'};
const elementKind={火:'fire',风:'wind',土:'stone',水:'ice',冥:'void',fire:'fire',wind:'wind',earth:'stone',water:'ice',void:'void'};
function resolvedOf(card, ev={}) { return ev.resolvedEffect || card?.resolvedEffect || card?.resolved || card?.effectResolved || null; }
function resolvedKind(effect) {
    const els=Array.isArray(effect?.elements) ? effect.elements.map(e=>e?.key || e?.element || e?.name).filter(Boolean) : [];
    const text=`${effect?.visualId||''} ${effect?.name||''} ${effect?.style||''} ${effect?.summary||''}`;
    const base=elementKind[els[0]] || (/火|灼|燃|熔/.test(text)?'fire':/风|锐|机动/.test(text)?'wind':/土|岩|磐|震/.test(text)?'stone':/水|冰|霜|寒/.test(text)?'ice':/冥|幽|魂|诅|无光/.test(text)?'void':'steel');
    if(effect?.rank==='领域' || effect?.rank==='法则' || effect?.rank==='权柄') return base;
    return base;
}
export function school(card,rs,ev={}) {
    const resolved=resolvedOf(card,ev);
    if(ev.heal || card?.heal) return 'heal';
    if(ev.shield || ev.kind==='guard' || ev.kind==='cover' || ev.kind==='defend') return 'ward';
    if(['counter','assist','thorns','interrupt'].includes(ev.kind)) return 'retort';
    if(resolved) return resolvedKind(resolved);
    const elem=rs.map(r=>affinity[r.element] || affinity[r.id.split('_').at(-1)]).find(Boolean);
    return affinity[card?.visualElement] || affinity[card?.dmgType] || elem || affinity[card?.attr] ||
        (rs[0]?.group==='bloom'?'heal':rs[0]?.group==='ward'?'ward':'steel');
}
export function avatarState(f,leader) {
    const effects=(f.status||[]).map(x=>LEXICON_BY_ID.get(x.lexId)).filter(Boolean);
    const bound=effects.some(e=>['interrupt_action','disrupt_attack','suppress_both'].includes(e.hook));
    const dot=effects.find(e=>e.hook==='dot_pct');
    const c=palette[affinity[dot?.id.split('_').at(-1)] || 'void'];
    return `<span aria-hidden="true" class="vt-state">${f.hp?.cur<=f.hp?.max*.25?'<i class="vt-low"></i>':''}
        ${f.shield>0?'<i class="vt-shield"></i>':''}${leader?'<i class="vt-crown">♛</i>':''}
        ${dot?`<i class="vt-dot" style="color:${c}"></i>`:''}
        ${bound?'<i class="vt-chain"></i>':''}<i class="vt-reticle"></i></span>`;
}
const ring=`<g stroke="currentColor" fill="none"><circle r="96"/><circle r="89" stroke-dasharray="1 3" stroke-width="4"/>
    <circle r="81"/><circle r="54"/>${many(12,(_,a)=>`<path transform="rotate(${a})" d="M0-94L5-71 0-54-5-71Z M-18-79L0-64 18-79"/>`)}
    <path d="M0-80L69 40H-69ZM0 80L69-40H-69Z"/></g>`;
const tower=`<path d="M0 0V-105H6V-145L13-152 19-212 25-152 32-145V-107H40V0ZM39 0V-73L49-91V-135L55-168 61-135V-95L82-68V0Z"/>
    <path stroke="#e6c081" stroke-width="2" d="M15-120v13m8-13v13m-8 9v9m8-9v9m30-21v10m5-10v10M18-211v-12m-5 6h10"/>`;
import {horizon} from './atlas.js';
export function arenaArt(location){
    return `<div class="vt-hall" aria-hidden="true">
    ${location?.name?horizon(location.name,location.kind,location.weather,true):''}
    <svg class="vt-land" viewBox="0 0 840 320" preserveAspectRatio="none">
    <path fill="#303449" d="M0 120L101 66 194 142 224 124 310 175 380 150 452 171 583 106 619 121 716 56 840 136V320H0Z"/>
    <path fill="#181e31" d="M0 130L118 164 211 135 333 211 490 197 596 167 658 181 783 115 840 129V320H0Z"/>
    ${[1,-1].map(d=>`<g transform="translate(${d===1?0:840} 0) scale(${d} 1)">
    <g fill="#161727" transform="translate(177 213) scale(.51)">${tower}</g>
    <g fill="#0e1221" transform="translate(50 240)">${tower}</g>
    <path fill="#0a0d18" d="M0 176L105 202 148 194 205 211 318 219 430 219V320H0Z"/>
    <path d="M110 207L345 217M35 205L352 220M0 231L368 221M16 304L370 223M200 320L390 223M338 320L408 223" stroke="#807055" opacity=".36"/>
    <path fill="#080a13" d="M0 0H296Q19 56 37 224L48 320H0Z"/>
    <path d="M310 0Q10 60 47 260M335 0Q28 58 56 238M42 114L56 144 44 184 31 148Z" stroke="#d4ad6e" opacity=".52"/>
    </g>`).join('')}</svg>
    <div class="vt-haze"></div>
    <div class="vt-floor"><svg viewBox="-100 -100 200 200">${ring}</svg></div>
    <div class="vt-motes">${many(30,i=>`<i style="left:${(i*61.8)%100}%;top:${30+i*i*13%70}%;animation-delay:-${i*.53}s"></i>`)}</div>
    ${many(4,i=>`<i class="vt-corner" style="transform:scale(${i%2?-1:1},${i>1?-1:1});${i%2?'right':'left'}:6px;${i>1?'bottom':'top'}:6px"></i>`)}
    </div><div class="vt-intro"></div>`;
}
export function opening(field,st){
    if(!field || reduced()) return;
    const box=field.querySelector('.vt-intro');
    if(!box) return;
    field.closest('.btl')?.classList.add('vt-launch');
    box.onanimationend=box.onanimationcancel=()=>field.closest('.btl')?.classList.remove('vt-launch');
    box.innerHTML='<strong></strong><span></span>';
    box.firstChild.textContent=st.name || '遭遇战';
    box.lastChild.textContent='第 '+st.round+' 回合  ·  '+(st.order?.[0]?.name || '双方')+' 先攻';
    box.classList.remove('visible');void box.offsetWidth;box.classList.add('visible');
}
export function outcome(title){
    const defeat=title==='战败';
    return `<div class="vt-emblem ${defeat?'lost':''}" aria-hidden="true"><svg viewBox="-100 -100 200 200">${ring}</svg><b>${defeat?'✧':title==='胜利'?'♛':'◇'}</b></div>`;
}


// Layer coordinates stay local to the battle shadow root.
function point(layer,node){
    const o=layer.getBoundingClientRect(),r=node?.getBoundingClientRect();
    if(!r?.width || !r.height) return null;
    return [r.left+r.width/2-o.left,r.top+r.height/2-o.top];
}
function transient(layer,cls,ms,x=0,y=0) {
    const el=document.createElement('div');
    el.className='vt-transient '+cls;
    el.style.cssText=`left:${x}px;top:${y}px;--life:${ms}ms`;
    el.onanimationend=e=>{if(e.target===el)el.remove()};
    const old=layer.querySelectorAll('.vt-transient');
    if(old.length>=16) old[0].remove();
    layer.appendChild(el);
    return el;
}
const heads={
    fire:'M-35 2Q-17 0-26-8Q-11-3-13-10Q17-3 6 6Q-3 14-24 6L-14 4Z',
    ice:'M-36 4L-10-10L4-30L16-7L34 0L13 9L2 31L-11 11Z',
    stone:'M-14-6L-5-11 9-7 13 3 4 10-9 7ZM-14-6L4 0 9-7M4 0V10',
    wind:'M-32 7Q-4-31 38-12Q16 0-10 18Q-25 28-32 7ZM-24 5Q4-10 31-11',
    void:'M-35-8Q-28 18-10-5A10 10 0 1 1-9 6Q-24 12-35-8Z',
    heal:'M-4-11H4V-4H11V4H4V11H-4V4H-11V-4H-4Z',
    ward:'M-10-9L0-14 10-9V9L0 14-10 9ZM-5-5L0-8 5-5V5L0 8-5 5Z',
    steel:'M-31 0L-14-4 16 0-14 4Z',
    retort:'M-28 6L-8-5-10 1 18-6-4 7-3 2Z'
};
export function flight(layer,source,target,type,level,ms,mode,miss){
    if(!layer || reduced() || mode===2) return false;
    const from=point(layer,source),to=point(layer,target);
    if(!from || !to) return false;
    const [x,y]=from,[tx,ty]=to;
    const dx=tx-x,dy=ty-y,len=Math.hypot(dx,dy);
    if(len<8) return false;
    const el=transient(layer,`vt-flight vt-flight-${type}`,ms);
    el.style.color=palette[type];
    const endX=tx+(miss?(tx>layer.clientWidth/2?-36:36):0);
    const count=mode===1?Math.min(4,1+Math.floor(level/2)):level>=5?2:1;
    const bend=Math.min(len*.32,95);
    const motif = type === 'wind'
        ? '<path class="vt-wind-arc" d="M-42 0Q0-34 42 0Q0 25-42 0Z"/><path class="vt-wind-cut" d="M-30 12Q0-2 30-12"/>'
        : type === 'ice'
            ? '<path class="vt-ice-halo" d="M0-38L9-12L34-18L14 0L34 18L9 12L0 38L-9 12L-34 18L-14 0L-34-18L-9-12Z"/><path class="vt-ice-line" d="M-12-20L0 0L12-20M-16 11L0 0L16 11"/>'
            : '';
    el.innerHTML=`<svg width="100%" height="100%" fill="none" stroke-linecap="round">
    ${many(count,i=>{
        const h=(i%2===0?1:-1)*bend*(.48+.32*i);
        const path=`M${x} ${y}Q${(x+endX)/2-h*dy/len} ${(y+ty)/2+h*dx/len} ${endX} ${ty}`;
        return `<g opacity="${i?.72:1}">
          <path d="${path}" stroke="currentColor" stroke-width="${i?3:8}" opacity=".24" pathLength="100" class="vt-streak vt-streak-wide"/>
          <path d="${path}" stroke="currentColor" stroke-width="${i?2.4:5.5}" opacity=".48" pathLength="100" class="vt-streak"/>
          <path d="${path}" stroke="#fff9db" stroke-width="1.2" pathLength="100" class="vt-streak vt-streak-core"/>
          <g class="vt-head" style="offset-path:path('${path}')">${motif}<path d="${heads[type]}" fill="currentColor" stroke="white" stroke-width="1.7" transform="scale(${i?.78:1.22+level*.11})"/><circle r="5" fill="#fff"/><circle r="9" fill="none" stroke="currentColor" stroke-width="1.2" opacity=".7"/></g>
        </g>`;
    })}<circle class="vt-launch-orb" cx="${x}" cy="${y}" r="8" fill="currentColor"/><g class="vt-impact-mark" transform="translate(${endX} ${ty})"><circle r="12"/><path d="M-24 0H24M0-24V24"/></g></svg>`;
    return true;
}
export function feedback(layer,avatar,ev,type,dead,mode,speed){
    if(!layer || reduced() || mode===2) return;
    const p=point(layer,avatar);
    if(!p) return;
    const block=ev.mitigation || ev.shieldHit>0 || ev.kind==='guard' || ev.kind==='defend';
    const crit=ev.crit?(ev.grade?.rate>=2?3:ev.grade?.rate>=1.6?2:1):0;
    const el=transient(layer,'vt-contact', (dead?870:crit?660:485)/speed,...p);
    el.style.color=block?palette.ward:crit?'#ffcb53':palette[type];
    const n=mode===1?20:10;
    const tag=[ev.mitigation?ev.mitigation+' −'+ev.mitigated:'',ev.shieldHit?'盾 −'+Math.round(ev.shieldHit):'',crit?ev.word:'',
        ['counter','thorns','assist','interrupt','cover','guard'].includes(ev.kind)?ev.skill:'',
        ev.shield?'盾 +'+Math.round(ev.shield):'',dead?'倒下':''].filter(Boolean).join(' · ');
    if(tag){
        const badge=document.createElement('b');badge.textContent=tag;
        badge.style.left=Math.max(52-p[0],Math.min(layer.clientWidth-52-p[0],0))+'px';
        el.appendChild(badge);
    }
    if(ev.kind==='miss')return;
    const halo=document.createElement('div');
    halo.className='vt-shards';
    halo.innerHTML=`<svg viewBox="-60 -60 120 120" fill="none" stroke="currentColor">
    ${block?'<path d="M0-34L30-17V17L0 34-30 17V-17Z" fill="#88ddff28" stroke-width="2"/>':''}
    ${crit?'<circle r="31" stroke-width="2"/><circle r="36" stroke-dasharray="9 3"/>':''}
    ${many(n,(i,a)=>`<path transform="rotate(${a})" d="M0-19L${i%3+1}-${29+i%5} 0-${37+(i*13)%22}Z" fill="currentColor" opacity="${.4+i%4*.19}"/>`)}
    </svg>`;
    el.appendChild(halo);
    if(dead){
        const ghost=avatar.cloneNode(true);
        ghost.removeAttribute('data-av');
        ghost.className='vt-ghost';
        el.appendChild(ghost);
    }
    if(crit>=2 && mode===1){
        const shock=transient(layer,'vt-shock',420/speed,...p);
        if(crit===3) shock.innerHTML=`<svg width="100%" height="100%" stroke="#ffe4af" stroke-width="1" fill="none">${many(9,(_,a)=>`<path transform="rotate(${a})" d="M0 0L24 12 68 5 100 24 179 15 237 47M68 5L91-12 119-16"/>`)}</svg>`;
    }
}
export function recoil(chip,before,ev,speed,mode){
    if(!chip || reduced())return;
    const bar=chip.querySelector('.bar.hp');
    const cur=parseFloat(bar?.firstElementChild?.style.width);
    if(before>cur){
        const trail=document.createElement('span');
        trail.className='vt-lag';
        trail.style.cssText=`left:${cur}%;width:${before-cur}%;--life:${500/speed}ms`;
        bar.appendChild(trail);
    }
    if(mode===2)return;
    chip.classList.add(ev.kind==='miss'?'vt-dodge':ev.heal?'vt-recover':ev.value<0?'vt-hit':'vt-aegis');
}

/**
 * 元素效果的具体演出。visualId 决定组合母题，事件类型决定是命中、区域还是持续状态。
 * 这里只读效果链元数据，不参与数值结算，因此即使某个新组合没有专属图形也会回退到元素主题。
 */
export function effectStep(layer, source, target, effect = {}, mode = 0, speed = 1) {
    if (!layer || reduced() || mode === 2) return false;
    const from = point(layer, source), to = point(layer, target || source);
    if (!from || !to) return false;
    const visual = String(effect.visualId || effect.effectId || effect.name || '');
    const text = `${visual} ${effect.name || ''} ${effect.summary || ''}`;
    const elementKeys = Array.isArray(effect.elements) ? effect.elements.map(x=>x?.key || x?.element || x?.name).join('') : '';
    const kind = /火|fire/i.test(elementKeys) ? 'fire'
        : /风|wind/i.test(elementKeys) ? 'wind'
        : /土|earth|stone/i.test(elementKeys) ? 'stone'
        : /水|water|ice/i.test(elementKeys) ? 'frost'
        : /冥|void/i.test(elementKeys) ? 'void'
        : /火|灼|燃|熔/.test(text) ? 'fire'
        : /土|岩|磐|壁|震/.test(text) ? 'stone'
            : /冥|幽|魂|诅|蚀|无光/.test(text) ? 'void'
                : /风|锐|机动/.test(text) && !/水|冰|霜|寒/.test(text) ? 'wind' : 'frost';
    const isZone = /区域|回廊|领域|法则|权柄/.test(`${effect.name || ''} ${effect.summary || ''}`)
        || /zone|domain|law|authority|领域|法则|权柄/i.test(String(effect.op || ''));
    const duration = (isZone ? 920 : 620) / Math.max(.5, speed);
    const [x, y] = from, [tx, ty] = to;
    const dx = tx - x, dy = ty - y, len = Math.max(1, Math.hypot(dx, dy));
    const bend = Math.min(len * .28, 80);
    const path = `M${x} ${y}Q${(x + tx) / 2 - bend * dy / len} ${(y + ty) / 2 + bend * dx / len} ${tx} ${ty}`;
    const el = transient(layer, `vt-effect vt-effect-${kind}`, duration, 0, 0);
    el.style.color = palette[kind === 'frost' ? 'ice' : kind];
    const shards = Math.max(3, Math.min(8, 3 + Number(effect.tierIndex || 1)));
    const projectile = kind === 'frost' ? many(shards, i => `<g class="vt-fx-shard vt-fx-icicle" style="offset-path:path('${path}');animation-delay:${i * 46 / speed}ms"><path d="M-17 4L-3-24L7-10L16 0L6 10L-4 27Z" fill="currentColor" fill-opacity=".62" stroke="#e9ffff" stroke-width="1.5" transform="rotate(${i % 2 ? 18 : -18})"/><path d="M-4-17L3 8L-1 20M-10 2L8 0" stroke="#fff" stroke-width="1.1" opacity=".9"/></g>`).join('')
        : kind === 'fire' ? many(shards, i => `<g class="vt-fx-shard" style="offset-path:path('${path}');animation-delay:${i * 38 / speed}ms"><path d="M-16 0Q-4-${9 + i} 13 0Q-4 ${9 + i} -16 0Z" fill="currentColor" fill-opacity=".48" stroke="#fff2cf" stroke-width=".8"/></g>`).join('')
            : kind === 'wind' ? many(shards, i => `<g class="vt-fx-shard vt-fx-windblade" style="offset-path:path('${path}');animation-delay:${i * 42 / speed}ms"><path d="M-34 5Q-6-28 32-8Q12 2-10 17Q-24 26-34 5Z" fill="currentColor" fill-opacity=".28" stroke="currentColor" stroke-width="${2 + i % 2}"/><path d="M-26 5Q1-9 25-8" fill="none" stroke="#f3ffff" stroke-width="1.5"/></g>`).join('')
                : kind === 'stone' ? many(shards, i => `<g class="vt-fx-shard" style="offset-path:path('${path}');animation-delay:${i * 54 / speed}ms"><path d="M-9-6L4-11 12 2 2 10-11 5Z" fill="currentColor" fill-opacity=".45" stroke="#fff0c2" stroke-width=".7"/></g>`).join('')
                    : many(shards, i => `<g class="vt-fx-shard" style="offset-path:path('${path}');animation-delay:${i * 48 / speed}ms"><path d="M-14 0Q0-${12 + i} 14 0Q0 ${12 + i} -14 0Z" fill="currentColor" fill-opacity=".34" stroke="#eadbff" stroke-width=".8"/></g>`).join('');
    const zone = isZone ? `<g class="vt-fx-zone" transform="translate(${tx} ${ty})"><circle r="20"/><circle r="42"/><circle r="65"/><path d="M-76 0H76M0-76V76"/><path d="M-54-54L54 54M54-54L-54 54"/></g>` : '';
    const impactMark = `<g class="vt-fx-impact" transform="translate(${tx} ${ty})">${kind === 'frost' ? '<path d="M0-25L7-7 25 0 7 7 0 25-7 7-25 0-7-7Z"/>' : '<circle r="24"/><circle r="8"/>'}</g>`;
    el.innerHTML = `<svg width="100%" height="100%" viewBox="0 0 ${Math.max(1, layer.clientWidth)} ${Math.max(1, layer.clientHeight)}" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="${path}" class="vt-fx-track"/>${projectile}${zone}${impactMark}</svg>`;
    const caption = document.createElement('b');
    caption.className = 'vt-effect-caption';
    caption.textContent = `${effect.tier || ''} ${effect.name || '元素效果'}`.trim();
    caption.style.left = `${tx}px`;
    caption.style.top = `${ty}px`;
    el.appendChild(caption);
    return true;
}


export const theatreCSS=`
#v7-root{--tempo:1;--spell:#e4bb73}
.vt-hall,.vt-land,.vt-haze,.vt-motes,.vt-intro{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.vt-hall>.at-scene{position:absolute;inset:0;width:100%;height:100%;opacity:.74}
.vt-hall>.at-scene+.vt-land{opacity:.34}
.vt-hall{z-index:2;overflow:hidden;background:radial-gradient(ellipse at 50% 52%,#665264 0,#29334a 39%,#101323 79%)}
.vt-land{opacity:.88}
.vt-haze{background:radial-gradient(ellipse 70% 19% at 50% 65%,color-mix(in srgb,var(--spell) 24%,transparent),transparent),linear-gradient(0deg,#090b16a6,transparent 60%);transition:opacity .4s}
.vt-floor{position:absolute;left:50%;top:73%;width:min(71%,62vh);transform:translate(-50%,-50%) scaleY(.27);color:var(--spell);opacity:.46}
.vt-floor svg{display:block;width:100%;animation:vr-orbit 95s linear infinite}
.vt-motes i{position:absolute;width:2px;height:2px;background:#fff4d4;box-shadow:0 0 6px 1px var(--spell);border-radius:50%;animation:vt-drift 6s linear infinite}
@keyframes vt-drift{0%{opacity:0;transform:translateY(24px)}42%{opacity:.87}100%{opacity:0;transform:translate(28px,-85px)}}
.vt-corner{position:absolute;width:32px;height:20px;border-top:1px solid #d9b775;border-left:1px solid #d9b775}
.vt-corner:after{content:"";position:absolute;top:2px;left:2px;width:5px;height:5px;transform:rotate(45deg);border:1px solid #dfbe80}
.mid.v7-casting .vt-land{opacity:.34}
.mid.v7-casting .vt-hall{background:radial-gradient(ellipse at center,color-mix(in srgb,var(--spell) 26%,#101120),#080b14 74%)}
.mid.v7-casting .vt-intro{display:none}
.vt-intro{display:none;z-index:15}
#field.vt-critical .vt-hall{animation:vt-dark calc(.38s / var(--tempo)) ease-out}
@keyframes vt-dark{8%{filter:brightness(.28);transform:scale(1.06)}100%{filter:brightness(1);transform:scale(1)}}
#v7-root[data-detail="1"] .vt-motes i:nth-child(3n){width:3px;height:3px;animation-duration:4s}
#v7-root[data-detail="1"] .vt-haze{animation:vt-mist 6s ease-in-out infinite alternate}
@keyframes vt-mist{to{opacity:.5;transform:scaleX(1.2)}}
#v7-root .mid:has(.vt-intro.visible):not(.v7-casting) .fieldlog{transition:opacity .18s}
#v7-root .vt-crown{left:45%;top:-12px;line-height:1}
#v7-root .vt-launch .chip{animation:vt-march .45s ease-out both}
#v7-root .vt-launch .chip:nth-child(even){animation-delay:.12s}
@keyframes vt-march{from{opacity:0;transform:translateX(-14px)}}
#result:has(.lost){background:radial-gradient(ellipse,#431b22e8,#09090bf7);backdrop-filter:grayscale(1) blur(6px)}
#result:has(.lost) .rbox{border-color:#92494a}
#result:has(.vt-emblem:not(.lost)) .rbox{box-shadow:0 0 65px #e9b04824}
#result .rbox .rs{animation:vt-stats .4s .3s both}
@keyframes vt-stats{from{opacity:0;transform:translateY(8px)}}
.vt-hall .vt-land{pointer-events:none}
@media(max-width:540px){.vt-land{width:100%;height:100%}.vt-floor{width:83%}}

.vt-intro.visible{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;background:linear-gradient(transparent,#070813cc,transparent);animation:vt-entry 1.45s both}
.vt-intro strong{color:#fff0cd;font:600 clamp(18px,2.2vw,30px) var(--f-head);letter-spacing:.23em;text-shadow:0 0 15px #ffb960}
.vt-intro span{font-size:12px;color:#edcf95;border-top:1px solid #ddbd7777;padding:6px 20px}
@keyframes vt-entry{0%{opacity:0;scale:.9}20%,68%{opacity:1;scale:1}100%{opacity:0;scale:1.08;visibility:hidden}}
#v7-root .vt-mode{flex:none;font:11px var(--f-ui);border:1px solid #93744188;padding:5px 9px;color:#e8cc93;border-radius:5px;background:#241e1a;cursor:pointer}
@media(max-width:420px){.tools .tool-btn{display:none}.tools .brand{font-size:10px}.tools .vt-mode{margin-left:auto}}
.chip .av{position:relative;overflow:visible}
.chip .av .vt-state,.vt-state i{position:absolute;inset:-2px;pointer-events:none;border-radius:50%;display:block}
.cur .vt-state{outline:1.5px dashed #ffe19c;outline-offset:2px}
.vt-state .vt-low{box-shadow:0 0 12px #ff4a43,inset 0 0 8px #d30017;animation:vt-pulse 1s ease-in-out infinite alternate}
.vt-state .vt-shield{border:2px solid #8cdaff;box-shadow:0 0 7px #46abff,inset 0 0 9px #78baff}
.vt-state .vt-crown{top:-11px;left:52%;font:16px Georgia;color:#ffe396;text-shadow:0 1px 3px #351602}
.chip:has(.vt-crown) .bar.hp{height:6px;outline:1px solid #ac8059}
.vt-state .vt-dot{border:2px dotted currentColor;animation:vr-orbit 6s linear infinite;box-shadow:0 0 10px currentColor}
.vt-chain:before,.vt-chain:after{content:"";position:absolute;inset:46% -5%;border:2px dashed #d4c9ee;background:#413057;transform:rotate(37deg)}
.vt-chain:after{transform:rotate(-37deg)}
.chip:is(.ff,.pick,.tgt) .vt-reticle{inset:-5px;background:repeating-conic-gradient(#ffe197 0deg 30deg,transparent 30deg 90deg);mask:radial-gradient(closest-side,transparent 83%,black 85%);animation:vr-orbit 4s linear infinite}
.chip:is(.ff,.tgt) .vt-reticle{background:repeating-conic-gradient(#ff7161 0deg 44deg,transparent 44deg 90deg)}
@keyframes vt-pulse{to{opacity:.45}}
.bar.hp .vt-lag{position:absolute;top:0;bottom:0;background:#ffb775;transform-origin:left;animation:vt-lag var(--life) ease-out both}
@keyframes vt-lag{0%,36%{scale:1 1}100%{scale:0 1}}
.chip.vt-hit{animation:vt-kick calc(.26s / var(--tempo)) both}
.chip.vt-dodge{animation:vt-step calc(.32s / var(--tempo)) both}
.chip.vt-recover{animation:vt-green calc(.48s / var(--tempo)) both}
.chip.vt-aegis{animation:vt-blue calc(.38s / var(--tempo)) both}
@keyframes vt-kick{15%{filter:brightness(2.2);translate:-5px 0}50%{translate:3px 0}}
@keyframes vt-step{35%{translate:14px 0;opacity:.55;filter:drop-shadow(-12px 0 3px #93bfff)}}
@keyframes vt-green{30%{box-shadow:inset 0 0 18px #57e8a4aa}}
@keyframes vt-blue{30%{box-shadow:inset 0 0 18px #56bff5aa}}
#v7-root .cardwrap.pre{transform:translate(-50%,-50%) translate(var(--launch-x,0px),var(--launch-y,0px)) scale(.2) rotate(-10deg);opacity:.4}
#v7-root .cardwrap.in{transition-duration:calc(.38s / var(--tempo)),calc(.17s / var(--tempo))}
#v7-root .flipcard .inner{transition-duration:calc(.45s / var(--tempo))}
#v7-root .cardwrap.pre .inner{transition:none}
#v7-root .lane.vt-release .cardwrap{transform:translate(-50%,-50%) scale(.24);opacity:0;transition:all calc(.19s / var(--tempo)) ease-in}
.lane.vt-release .vr-altar{opacity:.23;transition:opacity .24s}
.vt-transient{position:absolute;pointer-events:none;animation:vt-life var(--life) linear both}
.vt-flight{width:100%;height:100%;overflow:visible}
.vt-flight svg{overflow:visible}
.vt-head{offset-rotate:auto;offset-anchor:0px 0px;animation:vt-fly var(--life) linear both;filter:drop-shadow(0 0 5px currentColor)}
.vt-streak{stroke-dasharray:42 142;animation:vt-tail var(--life) linear both}
.vt-streak-wide{stroke-dasharray:20 180;filter:blur(1.5px);animation:vt-tail-wide var(--life) linear both}
.vt-streak-core{filter:drop-shadow(0 0 3px #fff)}
.vt-launch-orb{opacity:0;transform-origin:center;animation:vt-launch-orb var(--life) ease-out both;filter:drop-shadow(0 0 9px currentColor)}
.vt-impact-mark{opacity:0;transform-origin:center;animation:vt-impact-mark var(--life) ease-out both;stroke:currentColor;stroke-width:1.6;fill:none;filter:drop-shadow(0 0 5px currentColor)}
.vt-flight-wind .vt-head{filter:drop-shadow(0 0 8px currentColor) drop-shadow(0 0 2px #dfffff)}
.vt-flight-ice .vt-head{filter:drop-shadow(0 0 9px #bffaff) drop-shadow(0 0 3px white)}
.vt-wind-arc,.vt-wind-cut,.vt-ice-halo,.vt-ice-line{fill:none;stroke:currentColor;stroke-linecap:round;stroke-linejoin:round;opacity:0;transform-origin:center;animation:vt-motif var(--life) ease-out both}
.vt-wind-arc{stroke-width:2.4;stroke-dasharray:9 12;animation-delay:.04s}
.vt-wind-cut{stroke:#f2ffff;stroke-width:1.4;animation-delay:.08s}
.vt-ice-halo{stroke:#d8ffff;stroke-width:1.5;stroke-dasharray:4 5;animation-delay:.03s}
.vt-ice-line{stroke:#fff;stroke-width:1.2;animation-delay:.08s}
@keyframes vt-fly{from{offset-distance:0%}to{offset-distance:100%}}
@keyframes vt-tail{from{stroke-dashoffset:42}to{stroke-dashoffset:-58}}
@keyframes vt-tail-wide{0%{stroke-dashoffset:120;opacity:0}18%{opacity:.55}100%{stroke-dashoffset:-90;opacity:0}}
@keyframes vt-launch-orb{0%{opacity:.9;scale:.3}18%{opacity:.7;scale:1.7}35%,100%{opacity:0;scale:3.2}}
@keyframes vt-impact-mark{0%,68%{opacity:0;scale:.2}78%{opacity:.95;scale:1}100%{opacity:0;scale:2.1}}
@keyframes vt-motif{0%{opacity:0;scale:.35;rotate:-18deg}22%{opacity:.95}72%{opacity:.7}100%{opacity:0;scale:1.5;rotate:24deg}}
@keyframes vt-life{0%,94%{opacity:1}100%{opacity:0}}
.vt-contact b{position:absolute;white-space:nowrap;transform:translate(-50%,23px);font:600 12px var(--f-ui);text-shadow:0 1px 4px #000;background:#100f18df;padding:2px 6px;border-radius:4px}
.vt-shards,.vt-ghost{position:absolute;translate:-50% -50%;animation:vt-break var(--life) ease-out both}
.vt-shards{width:124px;filter:drop-shadow(0 0 4px currentColor)}
.vt-ghost{width:40px;height:40px;border:1px solid #b8aaa3;background:#211e22;color:#ccc;border-radius:50%;display:grid;place-items:center;animation:vt-ash var(--life) ease-out both}
.vt-ghost .vt-state{display:none}
@keyframes vt-break{0%{scale:.25}28%{opacity:1}100%{scale:1.3;opacity:0}}
@keyframes vt-ash{0%{clip-path:inset(0);opacity:1}100%{clip-path:inset(0 0 100%);opacity:0;transform:translateY(-38px) rotate(-22deg)}}
.vt-shock{width:170vmax;height:170vmax;translate:-50% -50%;background:radial-gradient(circle,transparent 3%,#f6bc5930 5%,#07081770 22%);animation:vt-wave var(--life) both}
.vt-shock svg{position:absolute;left:50%;top:50%;overflow:visible}
@keyframes vt-wave{from{scale:.68;opacity:1}to{scale:1;opacity:0}}
.vt-effect{inset:0;width:100%;height:100%;overflow:visible;z-index:9;filter:drop-shadow(0 0 7px currentColor)}
.vt-effect svg{position:absolute;inset:0;overflow:visible}
.vt-fx-track{stroke:currentColor;stroke-width:2.4;stroke-dasharray:7 10;opacity:.5;animation:vt-track var(--life) linear both;filter:drop-shadow(0 0 3px currentColor)}
.vt-fx-shard{position:absolute;left:0;top:0;offset-anchor:0 0;offset-rotate:auto;animation:vt-effect-flight calc(var(--life) * .72) cubic-bezier(.18,.75,.3,1) both;filter:drop-shadow(0 0 7px currentColor) drop-shadow(0 0 2px #fff)}
.vt-fx-icicle{transform-origin:center;}
.vt-fx-windblade{transform-origin:center;}
.vt-fx-impact{transform-origin:0 0;stroke:#fff7d0;stroke-width:1.4;opacity:0;animation:vt-effect-impact calc(var(--life) * .5) ease-out .26s both}
.vt-fx-zone{transform-origin:0 0;stroke:currentColor;stroke-width:1.2;stroke-dasharray:4 6;opacity:0;animation:vt-zone-in calc(var(--life) * .82) ease-out .32s both}
.vt-effect-caption{position:absolute;white-space:nowrap;transform:translate(-50%,27px);font:600 11px var(--f-ui);color:#fff4ce;text-shadow:0 1px 5px #05060b,0 0 10px currentColor;background:#0c1020d9;border:1px solid currentColor;padding:3px 8px;border-radius:5px;letter-spacing:.04em;animation:vt-caption calc(var(--life) * .8) ease-out both}
@keyframes vt-effect-flight{0%{offset-distance:0%;opacity:0;scale:.45}12%{opacity:1}82%{opacity:1}100%{offset-distance:100%;opacity:0;scale:1.05}}
@keyframes vt-effect-impact{0%{opacity:0;scale:.25}24%{opacity:1}100%{opacity:0;scale:1.8}}
@keyframes vt-zone-in{0%{opacity:0;scale:.28;rotate:-18deg}30%{opacity:.95}100%{opacity:0;scale:1;rotate:24deg}}
@keyframes vt-track{0%{stroke-dashoffset:38;opacity:0}24%{opacity:.55}100%{stroke-dashoffset:-52;opacity:0}}
@keyframes vt-caption{0%{opacity:0;translate:-50% 15px}18%{opacity:1;translate:-50% 27px}82%{opacity:1}100%{opacity:0;translate:-50% 12px}}
#floatLayer{overflow:hidden}
#floatLayer .dmg{z-index:5}
#floatLayer .dmg.crit{font-size:clamp(26px,4vw,52px);color:#ffe792}
#result .rbox{max-height:90dvh;overflow:auto}
.vt-emblem{position:relative;display:grid;place-items:center;width:88px;aspect-ratio:1;margin:0 auto 8px;color:#ffe1a0;animation:realm-land .65s both}
.vt-emblem svg{position:absolute;width:100%;animation:vr-orbit 26s linear infinite}
.vt-emblem b{font-size:28px;text-shadow:0 0 12px currentColor}
.vt-emblem.lost,.rbox:has(.lost) .rt{color:#dc796e}
.vt-emblem.lost{clip-path:polygon(0 0,53% 0,43% 50%,59% 43%,50% 100%,0 100%,0 0,58% 0,48% 47%,64% 40%,55% 100%,100% 100%,100% 0)}
#v7-root:not([data-detail="1"]) .vt-motes i:nth-child(even),#v7-root[data-detail="2"] :is(.vt-motes,.vt-floor,.vr-altar,.vt-intro,.vt-shards,.halo,#fx){display:none}
#v7-root[data-detail="2"] :is(.realm-sky,.realm-orbits,.vr-spin,.vt-reticle,.vt-dot,.vt-low){animation:none}
@media(prefers-reduced-motion:reduce){.vt-motes,.vt-intro,.vt-floor{display:none!important}}
#v7-root .cardwrap.cast-inline.pre{transform:translate(-50%,-50%) translate(var(--launch-x,0px),var(--launch-y,0px)) scale(.34);opacity:.68}
#v7-root .cardwrap.cast-inline.in{transform:translate(-50%,-50%) translate(var(--launch-x,0px),var(--launch-y,0px)) scale(.46);opacity:.86;transition:transform .18s ease-out,opacity .18s ease-out}
#v7-root .cast.cast-origin{left:var(--cast-x);top:var(--cast-y);bottom:auto;transform:translate(-50%,20px) scale(.72)}
#v7-root .cast.cast-origin.on{transform:translate(-50%,0) scale(.72)}
#v7-root .cast.cast-origin::before{width:150px;height:42px}
/* 横向对轰站位：让施法者成为飞弹的真实起点 */
#v7-root .btl{position:relative}
#v7-root .btl>.line-foe,#v7-root .btl>.line-ally{position:absolute;top:50%;z-index:18;width:142px;transform:translateY(-50%);pointer-events:none}
#v7-root .btl>.line-foe{left:4px}
#v7-root .btl>.line-ally{right:4px}
#v7-root .btl>.line-foe .chips,#v7-root .btl>.line-ally .chips{display:flex;flex-direction:column;gap:8px;overflow:visible;padding:0;align-items:center}
#v7-root .btl>.line-foe .line-hd,#v7-root .btl>.line-ally .line-hd{top:-24px;left:50%;transform:translateX(-50%);width:auto;flex-direction:row;gap:4px}
#v7-root .btl>.line-foe .chip,#v7-root .btl>.line-ally .chip{width:128px;transform:scale(.9);transform-origin:center}
#v7-root .btl>.line-foe .chips-empty,#v7-root .btl>.line-ally .chips-empty{font-size:9px;color:#998b72}
#v7-root .btl>.mid{position:relative;z-index:2;min-height:0}
@media(max-width:860px){#v7-root .btl>.line-foe,#v7-root .btl>.line-ally{width:104px}.btl>.line-foe{left:0}.btl>.line-ally{right:0}#v7-root .btl>.line-foe .chip,#v7-root .btl>.line-ally .chip{width:96px;transform:scale(.78)}}
`;
export function light(field,type) {
    field?.style.setProperty('--spell',palette[type] || palette.steel);
}
