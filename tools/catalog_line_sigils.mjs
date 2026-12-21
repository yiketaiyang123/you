/**
 * tools/catalog_line_sigils.mjs
 * 从用户提供的 outputs/素材线稿图鉴.html 提取的星纹线稿函数与图形数据。
 * 只抽出纯 SVG 生成部分（不包含图鉴页面的 DOM 渲染），供试演页复用。
 */

const repeat=(n,fn)=>Array.from({length:n},(_,i)=>fn(i,i*360/n)).join('');
const POLAR=(r,a)=>{const t=a*Math.PI/180;return [r*Math.sin(t),-r*Math.cos(t)];};
const f2=n=>Math.round(n*100)/100;
function arc(r,a1,a2){const [x1,y1]=POLAR(r,a1),[x2,y2]=POLAR(r,a2);const large=Math.abs(a2-a1)>180?1:0;const sweep=a2>a1?1:0;return `M${f2(x1)} ${f2(y1)}A${r} ${r} 0 ${large} ${sweep} ${f2(x2)} ${f2(y2)}`;}
function sparkAt(cx,cy,l=3,c=.34){const k=f2(l*c);return `M${f2(cx)} ${f2(cy-l)}L${f2(cx+k)} ${f2(cy-k)} ${f2(cx+l)} ${f2(cy)} ${f2(cx+k)} ${f2(cy+k)} ${f2(cx)} ${f2(cy+l)} ${f2(cx-k)} ${f2(cy+k)} ${f2(cx-l)} ${f2(cy)} ${f2(cx-k)} ${f2(cy-k)}Z`;}
function compass(l,w,c){return `M0 ${-l}L${c} ${-c} ${w} 0 ${c} ${c} 0 ${l} ${-c} ${c} ${-w} 0 ${-c} ${-c}Z`;}
function polyStar(n,R,r,off=-90){const pts=[];for(let k=0;k<2*n;k++){const rr=k%2?r:R,a=(off+k*180/n)*Math.PI/180;pts.push(`${f2(rr*Math.cos(a))} ${f2(rr*Math.sin(a))}`);}return 'M'+pts.join('L')+'Z';}
const GOLD='#f9dc9b';

const EL={
 fire:{name:'火',en:'IGNIS',core:'三焰火种',color:'#ff7144',
  mark:()=>`
   <path d="M0 16C-8 11-9 3-2-4C-1 1 1 2 3-15C9-8 12 0 9 7C7 12 3 16 0 16Z"/>
   <path d="M0 10C-3 7-3 3 0 0C1 3 3 4 2-2C4.4 1 4.6 5 2.6 8C1.8 9.4.8 10 0 10Z"/>
   <path d="M-13 11C-17 6-15 1-11-2C-11 2-8 4-5 3"/>
   <path d="M13 11C17 6 15 1 11-2C11 2 8 4 5 3"/>`},
 water:{name:'水',en:'UNDA',core:'潮汐水滴',color:'#83deff',
  mark:()=>`
   <path d="M0-19C5-11 12-4 12 4A12 12 0 0 1-12 4C-12-3-5-11 0-19Z"/>
   <path d="M-6 4.6Q-4 9.6 0 10.6Q4 9.6 6 4.6"/>
   <path d="M-15 10Q-18 6-15 2M15 10Q18 6 15 2" opacity=".65"/>`},
 wind:{name:'风',en:'VENTUS',core:'三叶旋流',color:'#66f5ce',
  mark:()=>`
   <path d="M1.4-4.6C2.4-10.6 6.8-15 14-17C13-9 9-4 3-2Z"/>
   <path transform="rotate(120)" d="M1.4-4.6C2.4-10.6 6.8-15 14-17C13-9 9-4 3-2Z"/>
   <path transform="rotate(240)" d="M1.4-4.6C2.4-10.6 6.8-15 14-17C13-9 9-4 3-2Z"/>
   <circle r="1.5" fill="currentColor" stroke="none"/>`},
 earth:{name:'土',en:'TERRA',core:'晶岩山核',color:'#ffc35a',
  mark:()=>`
   <path d="M-20 15L-10 2 0 11 10-1 20 15Z"/>
   <path d="M0-20L5-11 0-3-5-11ZM0-20V-3"/>
   <path d="M-13-10L-9-16-5-10-9-4ZM13-10L9-16 5-10 9-4Z"/>`},
 void:{name:'冥',en:'ABYSSUS',core:'蚀月',color:'#c69aff',
  mark:()=>`
   <circle r="11.2"/>
   <path d="M3.4-10.7A13 13 0 0 1 3.4 10.7"/>
   <path d="${sparkAt(-12.6,-10.6,3.6,.32)}" fill="currentColor" fill-opacity=".22"/>
   <path d="${sparkAt(12.8,9.6,2.5,.32)}" fill="currentColor" fill-opacity=".22"/>`}
};

function emblemSVG(el){
 const c=el.color;
 return `<svg viewBox="-31 -31 62 62" class="em" aria-hidden="true"><g fill="none" stroke="${c}" stroke-linecap="round" stroke-linejoin="round">
  <circle r="21.5" stroke-width=".9"/>
  <circle r="18.4" stroke-width=".42" opacity=".55"/>
  ${repeat(4,(_,a)=>`<path transform="rotate(${a+45}) translate(0 -21.5)" d="${sparkAt(0,0,2.1,.34)}" fill="${c}" stroke="none" opacity=".85"/>`)}
  ${repeat(4,(_,a)=>`<g transform="rotate(${a}) translate(0 -22.4)"><path d="${compass(5.6,3.3,1.2)}" fill="${c}" fill-opacity=".2" stroke-width=".85"/></g>`)}
  <g transform="scale(.82)" stroke-width="${2.4/.82}">${el.mark()}</g>
 </g></svg>`;
}

function fxBadgeSVG(fx){
 const c=fx.color;
 return `<svg viewBox="-41 -41 82 82" class="fx" aria-hidden="true"><g fill="none" stroke="${c}" stroke-linecap="round" stroke-linejoin="round">
  <circle r="30.4" stroke-width=".9"/><circle r="27.2" stroke-width=".38" opacity=".55"/>
  ${repeat(4,(_,a)=>`<path transform="rotate(${a+45})" d="${arc(34.0,19,71)}" stroke-width=".85" opacity=".7"/>`)}
  ${repeat(4,(_,a)=>`<g transform="rotate(${a}) translate(0 -34.2)"><path d="${compass(6,3.4,1.15)}" fill="${c}" fill-opacity=".22" stroke-width=".7"/></g>`)}
  <g transform="scale(.98)" stroke-width="1.7">${fx.mark()}</g>
 </g></svg>`;
}

function bandItems(insts){
 const n=insts.length;
 const m=n===2?6:n===3?4:n===4?3:n===5?3:2;
 const step=360/n/m, out=[];
 insts.forEach((r,i)=>{for(let j=0;j<m;j++)out.push({a:i*360/n+(j-(m-1)/2)*step,el:r.el});});
 return out;
}
function glyphAt(el,a,R,scale){
 return `<g transform="rotate(${f2(a)}) translate(0 ${-R}) rotate(${f2(-a)})" opacity=".94"><g style="color:${el.color}" transform="scale(${scale})"><g stroke-width="${f2(.55/scale)}">${el.mark()}</g></g></g>`;
}
function astralFrame(items,accent,apex){
 let s=`<g color="${GOLD}" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">`;
 s+=`<circle r="51.2" stroke-width=".3"/>`;
 s+=repeat(60,(i)=>{const long=i%5===0;return `<path transform="rotate(${i*6})" d="M0 ${long?'-51.8':'-52'}V${long?'-54.2':'-53.6'}" stroke-width="${long?'.55':'.3'}"/>`;});
 s+=`<circle r="54.8" stroke-width=".34"/><circle r="59.8" stroke-width=".4"/><circle r="60.7" stroke-width=".5"/><circle r="61.5" stroke-width="1.25" stroke-dasharray=".45 1.95" opacity=".8"/>`;
 s+=items.map(b=>glyphAt(b.el,b.a,57.3,.17)).join('');
 if(apex==='domain'){
  s+=`<circle r="62.7" stroke-width=".5"/>`+repeat(8,(_,a)=>`<g transform="rotate(${a+22.5}) translate(0 -62.7)"><path d="${sparkAt(0,0,2.9,.32)}" fill="${accent}" fill-opacity=".28" stroke="${accent}" stroke-width=".55"/></g>`);
 }
 if(apex==='law') s+=repeat(5,(_,a)=>`<path transform="rotate(${a+36})" d="M-4.2-60.6L0-69 4.2-60.6Z" fill="${accent}" fill-opacity=".26" stroke="${accent}" stroke-width=".6"/>`);
 if(apex==='sovereign'){
  s+=repeat(6,(_,a)=>`<path transform="rotate(${a})" d="M-5-60.6L0-69.6 5-60.6Z" fill="${accent}" fill-opacity=".3" stroke="${accent}" stroke-width=".65"/>`);
  s+=repeat(12,(_,a)=>`<path transform="rotate(${a+15})" d="M0-61.8V-66" stroke-width=".5"/>`);
 }
 s+=repeat(4,(_,a)=>`<g transform="rotate(${a}) translate(0 -60.2)"><path d="${compass(7.8,4.8,1.55)}" fill="${GOLD}" fill-opacity=".16" stroke-width=".7"/><path d="${sparkAt(0,0,2.7,.36)}" fill="${accent}" stroke="none"/></g>`);
 s+=`</g>`;
 return s;
}
function magicCircleSVG(el){
 const inner=`<g color="${GOLD}" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
   <circle r="44.6" stroke-width=".3"/>
   ${repeat(36,(i)=>{const long=i%3===0;return `<path transform="rotate(${i*10})" d="M0 ${long?'-40.9':'-41.3'}V${long?'-44.1':'-43.8'}" stroke-width="${long?'.5':'.28'}"/>`;})}
   <circle r="40.4" stroke-width=".4"/>
   ${repeat(4,(_,a)=>`<g transform="rotate(${a+45}) translate(0 -37.2)"><path d="${sparkAt(0,0,2.5,.34)}" fill="${el.color}" stroke="none"/></g>`)}
   <circle r="34.4" stroke-width=".34"/><circle r="33.2" stroke-width=".5" stroke-dasharray="1 3.2"/><circle r="30.2" stroke-width="1.25" stroke-dasharray=".45 1.95" opacity=".7"/>
  </g>`;
 const items=Array.from({length:12},(_,j)=>({a:(j+.5)*30,el}));
 return `<svg viewBox="-66 -66 132 132" class="mc" aria-hidden="true"><g class="spin">${astralFrame(items,el.color)}${inner}</g></svg>`;
}

const FX={
 damage:{name:'伤害',en:'DAMAGE',core:'爆裂星芒',color:'#ff8a4c',
  mark:()=>`<path d="${polyStar(8,20,8.2)}"/><path d="${sparkAt(0,0,7.4,.34)}" fill="currentColor" fill-opacity=".3"/>`},
 heal:{name:'治疗',en:'HEAL',core:'心叶新芽',color:'#5fe89e',
  mark:()=>`<path d="M0 16C-16 6-20-1-20-7-20-14-11-18-5-12-2-9-1-6 0-3 1-6 2-9 5-12 10-18 20-14 20-7 20-1 16 6 0 16Z"/><path d="M0-4V-16M0-11Q-4-13-5-17M0-11Q4-13 5-17"/><path d="M-1 17Q-11 15-16 6Q-6 8-1 17ZM1 17Q11 15 16 6Q6 8 1 17Z"/>`},
 guard:{name:'护盾',en:'GUARD',core:'棱面之盾',color:'#f3c86a',
  mark:()=>`<path d="M0-20L15-14 13-1C12 8 6 13 0 16-6 13-12 8-13-1L-15-14Z"/><path d="M0-16V-5M-11-7L0-1 11-7M-10 3L0 8.6 10 3"/>`},
 pursuit:{name:'追击',en:'PURSUIT',core:'连珠追刃',color:'#59d8ff',
  mark:()=>`<path d="M-16 9Q-23 0-16-10" stroke-dasharray="1.4 2.6"/><circle cx="-17.6" cy="8" r="1.5" fill="currentColor" stroke="none"/><circle cx="-20" cy="0" r="1.5" fill="currentColor" stroke="none"/><circle cx="-17.4" cy="-8.4" r="1.5" fill="currentColor" stroke="none"/><path d="M-5-10L2-13 9-10 2-7Z"/><path d="M-11-1L-1-4.8 13 0-1 4.8Z"/><path d="M-4 10L2 7 8 10 2 13Z"/>`},
 control:{name:'控制',en:'CONTROL',core:'晶簇之锁',color:'#8fa6ff',
  mark:()=>`<path d="M0-20L5-13 3-6-3-6-5-13ZM0-20V-6M-10-8L-7-14-5-8-7-4ZM10-8L7-14 5-8 7-4Z"/><rect x="-6.4" y="1" width="12.8" height="11" rx="2.2"/><path d="M-4 1V-2.4A4 4 0 0 1 4-2.4V1"/><circle cy="5.4" r="1.3" fill="currentColor" stroke="none"/><path d="M0 6V8.8"/>`},
 mobility:{name:'机动',en:'MOBILITY',core:'迅星疾线',color:'#3fe0cc',
  mark:()=>`<path d="M6-14L9.6-2.4 22 0 9.6 2.4 6 14 2.4 2.4-12 0 2.4-2.4Z" fill="currentColor" fill-opacity=".12"/><path d="M-20-9.5H-8M-22-3.2H-7M-20 3.2H-9M-17 9.5H-8" stroke-width="1.4"/><path d="M-9-16Q3-19 13-12.4M-13 15.6Q-1 19.4 11 12.6" stroke-width="1" opacity=".75"/>`},
 weaken:{name:'削弱',en:'WEAKEN',core:'裂盾坠箭',color:'#e57ba0',
  mark:()=>`<path d="M0-20L14-14 12-1C11 8 5 13 0 16-5 13-11 8-12-1L-14-14Z"/><path d="M0-20L-2.8-12 2-6-3 1 1 7-1 16"/><path d="M-5 18.4L0 22.4 5 18.4" stroke-width="1.5"/>`},
 curse:{name:'诅咒',en:'CURSE',core:'蚀月锁链',color:'#b77bff',
  mark:()=>`<circle cy="1" r="8.4"/><ellipse cy="1" rx="13.8" ry="4.6" transform="rotate(-24 0 1)" stroke-dasharray="3.2 1.7" stroke-width="1.3"/>
   <path transform="translate(0 -13) scale(1.05)" d="M0 0C-4.4-3.4-3.2-7.4 0-11.4 1-7.4 5.4-6.2 3.4-1.4 2.4.6 1 1.4 0 0Z" fill="currentColor" fill-opacity=".18"/>
   <path transform="translate(-8.6 10.4) rotate(128) scale(.8)" d="M0 0C-4.4-3.4-3.2-7.4 0-11.4 1-7.4 5.4-6.2 3.4-1.4 2.4.6 1 1.4 0 0Z" fill="currentColor" fill-opacity=".18"/>
   <path transform="translate(8.6 10.4) rotate(-128) scale(.8)" d="M0 0C-4.4-3.4-3.2-7.4 0-11.4 1-7.4 5.4-6.2 3.4-1.4 2.4.6 1 1.4 0 0Z" fill="currentColor" fill-opacity=".18"/>
   <path d="${sparkAt(-14.5,-11,2.6,.34)}" fill="currentColor" stroke="none"/><path d="${sparkAt(14.5,-11,2.6,.34)}" fill="currentColor" stroke="none"/>`},
 counter:{name:'反制',en:'COUNTER',core:'双刃回环',color:'#ecd08a',
  mark:()=>`<path d="${arc(17.5,-142,-46)}" stroke-width="1.3"/><g transform="rotate(-46) translate(0 -17.5)"><path d="M-3.2-3.4L3.4 0-3.2 3.4Z" fill="currentColor" fill-opacity=".4"/></g>
   <path d="${arc(17.5,38,134)}" stroke-width="1.3"/><g transform="rotate(134) translate(0 -17.5)"><path d="M-3.2-3.4L3.4 0-3.2 3.4Z" fill="currentColor" fill-opacity=".4"/></g>
   <path d="M-16 13L16-13M-16-13L16 13" stroke-width="1.8"/>
   <path d="M-12.4 8.2L-8.2 11.8M8.2 8.2L12.4 11.8M-12.4-8.2L-8.2-11.8M8.2-8.2L12.4-11.8" stroke-width="1.4"/>
   <path d="M-17.5 14.5L-13 17.5M13 17.5L17.5 14.5M-17.5-14.5L-13-17.5M13-17.5L17.5-14.5" stroke-width="1.6"/>
   <path d="${sparkAt(0,0,7.4,.3)}" fill="currentColor" fill-opacity=".32"/>`}
};


export { EL, FX, GOLD, emblemSVG, fxBadgeSVG, magicCircleSVG, astralFrame, glyphAt, bandItems, repeat, sparkAt, compass };
export function emblemInner(el) { return emblemSVG(el).replace(/^<svg[^>]*>/u, '').replace(/<\/svg>\s*$/u, ''); }
export function fxBadgeInner(fx) { return fxBadgeSVG(fx).replace(/^<svg[^>]*>/u, '').replace(/<\/svg>\s*$/u, ''); }
export const ELEMENT_ID_BY_NAME = { '火': 'fire', '水': 'water', '风': 'wind', '土': 'earth', '冥': 'void' };
export const EFFECT_ORDER = ['damage', 'heal', 'guard', 'pursuit', 'control', 'mobility', 'weaken', 'curse', 'counter'];
