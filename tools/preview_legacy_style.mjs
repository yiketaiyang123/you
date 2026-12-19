import fs from 'node:fs';
import path from 'node:path';
import { resolveElements } from '../src/element_resolver.js';
import { crest, mandala, runeCSS, strip } from './legacy_rune_visual.mjs';

const legacy = fs.readFileSync('C:/Users/86136/Documents/Codex/2026-12-14/sillytavern-ui-3/outputs/词条试演.html', 'utf8');
const legacyCSS = legacy.match(/<style>([\s\S]*?)<\/style>/i)?.[1] || '';
const legacyInline = fs.readFileSync('tools/legacy_rune_visual.mjs', 'utf8')
  .replace(/^import[^\n]*\n/, '')
  .replace(/^export\s+/gm, '');

const cards = [
  { title: '霜暴回廊', data: resolveElements({ elements: ['Ⅲ风','Ⅲ水','Ⅱ水'], rarity: '稀有', attribute: '敏捷', coreFunction: '控制', carrier: 'attack', targetMode: '3名敌方' }) },
  { title: '灰潮蚀界', data: resolveElements({ elements: ['Ⅵ火','Ⅵ水','Ⅴ冥','Ⅵ风','Ⅴ土','Ⅵ火'], rarity: '神话', attribute: '力量', coreFunction: '伤害', carrier: 'attack', targetMode: '全体敌方' }) },
  { title: '凝霜领域', data: resolveElements({ elements: ['Ⅳ水','Ⅳ水','Ⅳ水','Ⅳ水'], rarity: '史诗', attribute: '智力', coreFunction: '控制', carrier: 'action', targetMode: '全体敌方' }) },
  { title: '无光权柄', data: resolveElements({ elements: ['Ⅵ冥','Ⅵ冥','Ⅵ冥','Ⅵ冥','Ⅵ冥','Ⅵ冥'], rarity: '神话', attribute: '精神', coreFunction: '减益', carrier: 'action', targetMode: '全体敌方', promotion: '权柄' }) },
];

const elements = {
  火: { color: '#ff865e', group: 'rupture', path: 'M0 0Q-9-8 0-21Q-2-12 5-10Q9-3 0 0Z', ray: 'M0 0L-4-7 0-16 4-7Z' },
  风: { color: '#66f5ce', group: 'sight', path: 'M-5 0Q-1-15 13-19Q3-11 3 0Z', ray: 'M0 0L-4-7 0-18 4-7Z' },
  土: { color: '#ffc35a', group: 'ward', path: 'M-4-2L-6-13 0-19 6-13 4-2ZM0-19V-2', ray: 'M0 0L-5-6 0-15 5-6Z' },
  水: { color: '#83deff', group: 'bind', path: 'M0 0V-22M-6-14L0-8 6-14M-4-19L0-15 4-19', ray: 'M0 0L-4-7 0-17 4-7Z' },
  冥: { color: '#c69aff', group: 'curse', path: 'M0 0Q-12-8 1-22Q-3-8 6-6Z', ray: 'M0 0L-4-7 0-17 4-7Z' },
};
const roman = ['', 'Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ'];
const runeData = d => d.elements.map((e, i) => ({
  id: e.key + i, name: e.key, lv: e.level, order: i, line: Math.floor(i / 2), ...elements[e.key],
}));
const safe = v => String(v ?? '').replace(/[&<>"']/g, s => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[s]));
const cardJSON = JSON.stringify(cards.map(x => ({ title: x.title, data: x.data })));
const out = path.resolve('outputs/元素组合星纹预览.html');
fs.mkdirSync(path.dirname(out), { recursive: true });

const extraCSS = `
#stage{--vr-rate:1;cursor:pointer}
#stage .vr-mandala{transition:filter .5s ease,transform .5s ease}
#stage .vr-mandala .vr-spin{animation-duration:16s}
#stage .vr-mandala .vr-reverse{animation-duration:19s}
#stage.expanded .vr-mandala .vr-spin{animation-duration:7s}
#stage.expanded .vr-mandala .vr-reverse{animation-duration:10s}
#stage.expanded .vr-mandala{filter:drop-shadow(0 0 12px var(--rune,#e9bd82));transform:scale(1.06)}
#stage.expanded #card{box-shadow:0 20px 50px #000c,0 0 80px color-mix(in srgb,var(--rune) 60%,transparent);transform:scale(1.035)}
#stage.cast .vr-mandala{animation:legacy-cast .9s ease-out both}
#stage.cast #card{animation:legacy-card-cast .9s cubic-bezier(.18,.77,.24,1.2) both}
#stage.cast .vr-mandala .vr-petal{animation-duration:.38s}
@keyframes legacy-cast{0%{opacity:.5;transform:scale(.78) rotate(-9deg)}55%{opacity:1;transform:scale(1.12) rotate(4deg)}100%{opacity:1;transform:scale(1.05) rotate(0)}}
@keyframes legacy-card-cast{0%{transform:scale(.92) translateY(13px)}55%{transform:scale(1.08) translateY(-12px);filter:drop-shadow(0 0 28px var(--rune))}100%{transform:scale(1.03) translateY(0)}}
.combo-row{display:flex;align-items:center;gap:8px;padding:9px 0;border-bottom:1px solid #3a3540;color:#d8ccaf}.combo-row:last-child{border-bottom:0}.combo-gem{display:inline-grid;place-items:center;width:29px;height:29px;border:1px solid var(--ec);border-radius:50%;color:var(--ec);font-size:13px;box-shadow:0 0 8px color-mix(in srgb,var(--ec) 55%,transparent)}.combo-level{color:var(--ec);font-family:Georgia,serif;font-size:13px}.combo-label{color:#9f9aaa;font-size:12px;margin-left:auto}.chain-row{display:flex;gap:8px;align-items:baseline;padding:5px 0;color:#c9bdab;font-size:12px}.chain-row b{color:#f2d49a;font-weight:500}.chain-row em{font-style:normal;color:#8fdff9;font-size:10px}.chain-row p{margin:0;color:#aaa6ad;font-size:11px;line-height:1.45}.rank-badge{display:inline-block;margin-top:8px;border:1px solid #b7965d;border-radius:12px;padding:2px 8px;color:#e8ca89;font-size:11px}
@media(max-width:850px){#stage.expanded .vr-mandala{transform:scale(1.02)}.combo-row{padding:7px 0}}
`;

const html = `<!DOCTYPE html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>星纹典藏 · 元素组合试演</title><style>${legacyCSS}${runeCSS}${extraCSS}</style><main><section><header>✧ 星纹典藏<small>THE ASTRAL CODEX</small></header><div id="stars"></div><div id="stage"></div><footer><small id="summary"></small><button id="play">✦　再次施放</button></footer></section><aside><small>WORLD OPTIMIZER　/　V7</small><h1>元素组合试演</h1><nav></nav><div id="slots"></div><button id="add">＋ 展开效果链</button><p>元素节点使用专属符号，罗马数字表示元素等级。点击卡牌展开法阵，点击“再次施放”观看效果链逐层点亮。</p><div id="note"></div></aside></main><script>${legacyInline}
const DATA=${cardJSON};const ELEMENTS=${JSON.stringify(elements)};const ROMAN=${JSON.stringify(roman)};let active=0;let expanded=false;const $=s=>document.querySelector(s);const runesFor=d=>d.elements.map((e,i)=>({id:e.key+i,name:e.key,lv:e.level,order:i,line:Math.floor(i/2),...ELEMENTS[e.key]}));const esc=v=>String(v??'').replace(/[&<>"']/g,s=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[s]));
function render(){const item=DATA[active],d=item.data,rs=runesFor(d);const root=document.documentElement;root.style.setProperty('--rune',rs[0]?.color||'#f2cf81');$('#stage').innerHTML=mandala(rs)+'<div id="card" style="--rune:'+(rs[0]?.color||'#f2cf81')+'"><small>◇　A R C A N A　◇</small>'+crest(rs)+'<h2>'+esc(item.title||d.name)+'</h2><div class="vr-strip">'+strip(rs)+'</div><small>✦　✧　✦</small></div>';
$('#stage').classList.toggle('expanded',expanded);$('#summary').textContent=rs.length+' 枚元素　·　最高 '+Math.max(...rs.map(x=>x.lv))+' 级　·　'+(d.domain?.rank||d.style||'组合技能');
$('#slots').innerHTML='<div class="rank-badge">'+esc(d.tier||'元素组合')+' · '+esc(d.style||'复合流派')+'</div>'+rs.map(r=>'<div class="combo-row"><span class="combo-gem" style="--ec:'+r.color+'">'+r.name+'</span><span class="combo-level">'+ROMAN[r.lv]+'</span><span>'+r.name+'元素</span><span class="combo-label">第 '+(r.order+1)+' 槽</span></div>').join('');
$('#note').innerHTML='<div style="margin-top:12px">'+(d.effectChain||[]).map((e,i)=>'<div class="chain-row"><b>'+(i+1)+'. '+esc(e.name)+'</b><em>'+esc(e.tier)+' · '+(e.numbers?.levelSum||e.levelSum||'—')+'级</em><p>'+esc(e.summary)+'</p></div>').join('')+'</div>';
$('#stage').querySelector('#card').onclick=e=>{e.stopPropagation();expanded=!expanded;$('#stage').classList.toggle('expanded',expanded)};
}
function cast(){expanded=true;$('#stage').classList.add('expanded','cast');const rows=[...$('#note .chain-row')];rows.forEach((r,i)=>{r.style.opacity='.42';setTimeout(()=>{rows.forEach(x=>x.style.opacity='.42');r.style.opacity='1'},i*380)});setTimeout(()=>$('#stage').classList.remove('cast'),1100)}
for(const item of DATA){const b=document.createElement('button');b.textContent=item.title||item.data.name;b.onclick=()=>{active=DATA.indexOf(item);expanded=false;document.querySelectorAll('nav button').forEach(x=>x.classList.remove('active'));b.classList.add('active');render()};$('nav').append(b)}
$('#add').onclick=()=>{expanded=!expanded;$('#stage').classList.toggle('expanded',expanded)};$('#play').onclick=cast;$('#stage').onclick=()=>{expanded=!expanded;$('#stage').classList.toggle('expanded',expanded)};document.querySelector('nav button').click();
</script></html>`;
fs.writeFileSync(out, html, 'utf8');
console.log(out);
