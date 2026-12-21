/**
 * tools/preview_element_legacy_style.mjs
 * 用「词条试演」的旧版星纹卡面/法阵组件，渲染当前元素技能的几个样张。
 *
 * 视觉函数来自当前 ui/battle_runes.js（它已经支持 resolvedEffect.elements），
 * 元素图标是按 assets/element-sigils 的元素核重画的矢量线稿，不再贴 PNG。
 *
 * 运行：node tools/preview_element_legacy_style.mjs
 * 输出：outputs/元素技能星纹试演.html
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveElements } from '../src/element_resolver.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/* ---------- 1. 样张数据：全部由当前解析器生成 ---------- */
const presetSpecs = [
    {
        title: '霜暴回廊', quality: '稀有',
        options: { elements: 'Ⅲ风 Ⅲ水 Ⅱ水', rarity: '稀有', attribute: '敏捷', coreFunction: '控制', carrier: 'action', targetMode: '3名敌方' },
    },
    {
        title: '雷焰霜行', quality: '稀有',
        options: { elements: 'Ⅲ火 Ⅲ风 Ⅲ水', rarity: '稀有', attribute: '力量', coreFunction: '伤害', carrier: 'attack', targetMode: '3名敌方' },
    },
    {
        title: '冰岩守潮', quality: '史诗',
        options: { elements: 'Ⅳ土 Ⅳ土 Ⅳ水 Ⅳ水', rarity: '史诗', attribute: '体质', coreFunction: '治疗', carrier: 'action', targetMode: '全体友方' },
    },
    {
        title: '凝霜领域', quality: '史诗',
        options: { elements: 'Ⅳ水 Ⅳ水 Ⅳ水 Ⅳ水', rarity: '史诗', attribute: '智力', coreFunction: '控制', carrier: 'action', targetMode: '全体敌方' },
    },
    {
        title: '无光权柄', quality: '神话',
        options: { elements: 'Ⅵ冥 Ⅵ冥 Ⅵ冥 Ⅵ冥 Ⅵ冥 Ⅵ冥', rarity: '神话', attribute: '精神', coreFunction: '减益', carrier: 'action', targetMode: '全体敌方', promotion: '权柄' },
    },
    {
        title: '燎原·裂空终权', quality: '神话',
        options: { elements: 'Ⅵ火 Ⅵ水 Ⅴ冥 Ⅵ风 Ⅴ土 Ⅵ火', rarity: '神话', attribute: '力量', coreFunction: '伤害', carrier: 'attack', targetMode: '全体敌方' },
    },
];

const presets = presetSpecs.map((p) => {
    const full = resolveElements(p.options);
    // 只留下试演页要用的字段；完整 ResolvedEffect 仍由解析器产出。
    const effect = {
        type: 'ResolvedEffect',
        valid: full.valid,
        name: full.name,
        tier: full.tier,
        style: full.style,
        coreFunction: full.coreFunction,
        summary: full.summary,
        levelSum: full.levelSum,
        slotCount: full.slotCount,
        elements: full.elements,
        rank: full.rank || null,
        visualId: full.visualId,
        effectChain: full.effectChain.map((e) => ({
            effectId: e.effectId, name: e.name, tier: e.tier, tierIndex: e.tierIndex,
            levelSum: e.levelSum, style: e.style, summary: e.summary,
            trigger: e.trigger, roll: e.roll, duration: e.duration, visualId: e.visualId,
        })),
    };
    return { title: p.title, quality: p.quality, effect };
});

/* ---------- 2. 把当前 battle_runes 打成自包含 data URL ---------- */
const lexSrc = read('src/lexicon_data.js');
const lexUrl = 'data:text/javascript;base64,' + Buffer.from(lexSrc, 'utf8').toString('base64');
let runesSrc = read('ui/battle_runes.js');
const importLine = "import { LEXICON_BY_ID, resolveLexRef } from '../src/lexicon_data.js';";
if (!runesSrc.includes(importLine)) throw new Error('battle_runes.js 的 lexicon_data 导入行变了，需要更新生成脚本');
runesSrc = runesSrc.replace(importLine, `import { LEXICON_BY_ID, resolveLexRef } from '${lexUrl}';`);
const runesUrl = 'data:text/javascript;base64,' + Buffer.from(runesSrc, 'utf8').toString('base64');

/* ---------- 3. 复用旧版试演页的 CSS（卡面/法阵/星空） ---------- */
const legacyHtml = read('outputs/词条试演.html');
const legacyCSS = legacyHtml.match(/<style>([\s\S]*?)<\/style>/i)?.[1] || '';
if (!legacyCSS) throw new Error('读不到 outputs/词条试演.html 的旧版样式');

const extraCSS = `
#stage{--vr-rate:1;cursor:pointer}
#stage .vr-mandala{animation:none}
#stage .vr-mandala{transition:filter .5s ease,transform .5s ease}
#stage.expanded .vr-mandala .vr-spin{animation-duration:7s}
#stage.expanded .vr-mandala .vr-reverse{animation-duration:10s}
#stage.expanded .vr-mandala{filter:drop-shadow(0 0 12px var(--rune,#e9bd82));transform:scale(1.06)}
#stage.expanded #card{box-shadow:0 20px 50px #000c,0 0 80px color-mix(in srgb,var(--rune) 60%,transparent);transform:scale(1.035)}
#stage.many .vr-mandala{transform:scale(.88)}
#stage.many.expanded .vr-mandala{transform:scale(.94)}
#stage.cast .vr-mandala{animation:legacy-cast .9s ease-out both}
#stage.cast #card{animation:legacy-card-cast .9s cubic-bezier(.18,.77,.24,1.2) both}
#stage.cast .vr-mandala .vr-petal{animation-duration:.38s}
@keyframes legacy-cast{0%{opacity:.5;transform:scale(.78) rotate(-9deg)}55%{opacity:1;transform:scale(1.12) rotate(4deg)}100%{opacity:1;transform:scale(1.05) rotate(0)}}
@keyframes legacy-card-cast{0%{transform:scale(.92) translateY(13px)}55%{transform:scale(1.08) translateY(-12px);filter:drop-shadow(0 0 28px var(--rune))}100%{transform:scale(1.03) translateY(0)}}
#card h2{max-width:100%;text-align:center;line-height:1.15;overflow-wrap:anywhere}
#card .vr-insc{font-size:11px;letter-spacing:1px;color:#ebd5ac}
#slots{margin:14px 0 8px}
.slot-line{color:#c8bda6;font-size:13px;letter-spacing:1px;margin-bottom:10px}
.slot-line i{font-style:normal;color:#776e62;margin:0 3px}
.slot-line span{white-space:nowrap}
.chain-item{border-left:2px solid #8b7c6070;padding:6px 0 6px 11px;margin:9px 0;transition:opacity .18s ease}
.chain-head{display:flex;align-items:baseline;gap:7px;flex-wrap:wrap}
.chain-head b{width:17px;height:17px;display:inline-grid;place-items:center;border-radius:50%;background:#2a2633;border:1px solid #7c6a52;color:#f2d49a;font:11px Georgia,serif}
.chain-head span{color:#fff2cf;font-size:13px}
.chain-head em{font-style:normal;color:#8fdff9;font-size:11px;margin-left:auto}
.chain-item p{margin:3px 0 0;color:#b9b0a0;font-size:12px;line-height:1.55}
.chain-item small{display:block;margin-top:3px;color:#8e8792;font-size:11px;line-height:1.45}
#note{color:#d1c1a0;font-size:12px;line-height:1.7}
#note span{color:#8e8792}
.legacy-link{color:#e8ca89;text-decoration:none;border-bottom:1px solid #8b755655}
.legacy-link:hover{color:#fff2cf}
@media(max-width:850px){#stage.expanded .vr-mandala{transform:scale(1.02)}}
`;

const dataJSON = JSON.stringify(presets);
const intro = '用旧版星纹卡面与法阵渲染当前元素技能；元素图标按 assets/element-sigils 的中央元素核重画成矢量线稿，不再贴 PNG。节点圆环、等级点、效果链逻辑不变。';
const modeLinks = '<a class="legacy-link" href="./词条试演.html">对照旧版词条试演</a>';
const notePrefix = '素材元素核 → 矢量元素图标';
const html = `<!DOCTYPE html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>星纹典藏 · 元素技能试演</title><style>${legacyCSS}${extraCSS}</style>
<main><section><header>✧ 星纹典藏<small>THE ASTRAL CODEX</small></header><div id="stars"></div><div id="stage"></div><footer><small id="summary"></small><button id="play">✦　再次施放</button></footer></section>
<aside><small>WORLD OPTIMIZER　/　V7</small><h1>元素技能试演</h1><nav></nav><div id="slots"></div><p>${intro}</p><p>当前元素视觉分组：火-破、风-视、土-守、水-缚、冥-咒。旧版还有 bloom（治疗/绿）和 echo（反震/反击/橙）两组，目前没有元素对应，因此不会自动点亮。</p><p>${modeLinks}</p><div id="note"></div></aside></main>
<script type="module">
import { runes, crest, strip, mandala, runeCSS, inscription } from '${runesUrl}';
document.head.appendChild(document.createElement('style')).textContent=runeCSS;
const DATA=${dataJSON};
const NOTE_PREFIX=${JSON.stringify(notePrefix)};
const ROMAN=['','Ⅰ','Ⅱ','Ⅲ','Ⅳ','Ⅴ','Ⅵ'];
const $=s=>document.querySelector(s);
let active=0,expanded=false;
const esc=v=>String(v??'').replace(/[&<>"']/g,s=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[s]));
function render(){
 const item=DATA[active],d=item.effect;
 const rs=runes({name:item.title,resolvedEffect:d,elements:d.elements});
 const rune=rs[0]?.color||'#f2cf81';
 document.documentElement.style.setProperty('--rune',rune);
 const stage=$('#stage');
 stage.innerHTML=mandala(rs)+'<div id="card" style="--rune:'+rune+'"><small>◇　A R C A N A　◇</small>'+crest(rs)+'<h2>'+esc(item.title)+'</h2><div class="vr-strip">'+strip(rs)+'</div><small class="vr-insc">'+esc(inscription(rs))+'</small></div>';
 stage.classList.toggle('expanded',expanded);
 stage.classList.toggle('many',rs.length>=5);
 const chain=Array.isArray(d.effectChain)?d.effectChain:[];
 $('#summary').textContent=rs.length+' 枚元素　·　最高 '+ROMAN[Math.max(...rs.map(r=>r.lv),0)]+' 级　·　'+item.quality+(d.rank?' · '+d.rank:'');
 $('#slots').innerHTML='<div class="slot-line">'+rs.map(r=>'<span style="color:'+r.color+'">'+esc(r.name)+' '+ROMAN[r.lv]+'</span>').join('<i>·</i>')+'</div>'+chain.map((e,i)=>'<div class="chain-item"><div class="chain-head"><b>'+(i+1)+'</b><span>'+esc(e.name)+'</span><em>'+esc(e.tier)+' · '+e.levelSum+' 级</em></div><p>'+esc(e.summary)+'</p><small>'+esc(e.trigger||'')+(e.roll?' · '+esc(e.roll):'')+'</small></div>').join('');
 $('#note').innerHTML='<span>'+esc(NOTE_PREFIX)+'</span><br>'+rs.length+' 枚元素 · '+chain.length+' 段效果链 · '+esc(d.style||'')+(d.rank?' · '+esc(d.rank):'');
 stage.querySelector('#card').onclick=ev=>{ev.stopPropagation();expanded=!expanded;stage.classList.toggle('expanded',expanded)};
}
function cast(){
 expanded=true;render();
 const stage=$('#stage');stage.classList.add('expanded','cast');
 const rows=[...document.querySelectorAll('#slots .chain-item')];
 rows.forEach(r=>{r.style.opacity='.35';r.style.transition='opacity .18s'});
 rows.forEach((r,i)=>setTimeout(()=>{rows.forEach(x=>x.style.opacity='.35');r.style.opacity='1'},140+i*280));
 setTimeout(()=>{rows.forEach(r=>r.style.opacity='1');stage.classList.remove('cast')},140+rows.length*280+950);
}
$('#stars').innerHTML=Array.from({length:110},(_,i)=>'<i style="left:'+(i*61.8%100)+'%;top:'+(i*i*3.17%100)+'%;animation-delay:-'+(i%8)+'s"></i>').join('');
for(const [i,item] of DATA.entries()){
 const b=document.createElement('button');b.textContent=item.title;b.onclick=()=>{active=i;expanded=false;document.querySelectorAll('nav button').forEach(x=>x.classList.remove('active'));b.classList.add('active');render()};$('nav').append(b);
}
$('#play').onclick=cast;
$('#stage').onclick=()=>{expanded=!expanded;$('#stage').classList.toggle('expanded',expanded)};
const initial=Math.min(DATA.length-1,Math.max(0,(Number((location.hash||'').replace('#',''))||1)-1));
document.querySelectorAll('nav button')[initial].click();
</script></html>`;

const out = path.join(ROOT, 'outputs', '元素技能星纹试演.html');
// outputs/元素技能星纹试演.html 现在是带「效果残环」的用户定稿；这个早期生成器只输出纯元素图标版，
// 不允许无意中把它覆盖。确需重建旧版时，先备份现文件，再显式加 --force。
if (fs.existsSync(out) && !process.argv.includes('--force')) {
    throw new Error('拒绝覆盖 outputs/元素技能星纹试演.html：这是效果残环版，旧生成器不再默认写入它。需要重建纯元素版请先备份，再加 --force。');
}
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html, 'utf8');
console.log(out);
