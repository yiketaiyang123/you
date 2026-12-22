// Keep model input descriptive only. Never take asset URLs or markup from a profile.
const palette={黑:'323249',白:'f6f4ea',银:'c0d2eb',灰:'8b93a8',红:'d64545',赤:'d64545',橙:'ee8732',金:'edbe55',黄:'efd46f',蓝:'5073bf',青:'40bab6',绿:'53a46e',紫:'9569cd',粉:'ea90b2',棕:'905837',褐:'704534'};
const MAX_TERMS=4;      // 桥接协议 v1.4：特征 1–4 个短词
const MAX_TERM_LEN=24;  // 单个短词上限（种族 / 性别 / 职业 / 特征词）
const WORD_SPLIT=/[、，,\/;；\s]+/;
function color(v){
 const s=String(v||'').trim();
 if(/^#?[0-9a-f]{6}$/i.test(s))return s.replace('#','');
 const ch=s.match(/[黑白银灰红赤橙金黄蓝青绿紫粉棕褐]/)?.[0];
 return palette[ch]||'';
}
// 描述性输入边界：剥掉 HTML 标签与 URL 后再 trim，不把标记或链接带进模型接口。
function plain(v){
 return String(v==null?'':v)
  .replace(/<[^>]*>/g,' ')
  .replace(/(?:[a-z][a-z0-9+.-]*:\/\/|data:|javascript:|www\.)[^\s<>"']*/gi,' ')
  .replace(/\s+/g,' ').trim();
}
function short(v,max=MAX_TERM_LEN){
 if(typeof v!=='string'&&typeof v!=='number')return '';
 return plain(v).replace(/[<>]/g,'').slice(0,max).trim();
}
function pickText(sources,keys){
 for(const o of sources){
  if(!o||typeof o!=='object')continue;
  for(const k of keys){const s=short(o[k]);if(s)return s;}
 }
 return '';
}
function pickWords(sources,keys){
 for(const o of sources){
  if(!o||typeof o!=='object')continue;
  for(const k of keys){
   const raw=o[k],parts=Array.isArray(raw)?raw:(typeof raw==='string'?plain(raw).split(WORD_SPLIT):[]),out=[];
   for(const x of parts){
    const w=short(x);
    if(w&&!out.includes(w))out.push(w);
    if(out.length>=MAX_TERMS)break;
   }
   if(out.length)return out;
  }
 }
 return [];
}
export function appearanceOf(u={}){
 const a=u.appearance||u.visual||u.外观||u.外貌||u.外貌特征||{};
 const src=[u,a];
 const race=pickText(src,['种族','race','species']);
 const gender=pickText(src,['性别','gender']);
 const job=pickText(src,['职业','job','occupation']);
 const traits=pickWords(src,['特征','traits']);
 const text=[typeof a==='string'?a:a.描述,u.外貌,u.外貌特征,u.特征,u.外观描述,u.外表,u.种族,u.race,u.species,u.name,traits.join(' ')].filter(x=>typeof x==='string').map(plain).join(' ').slice(0,800);
 const rawType=[a.type,a.体型,a.类型,a.种族,race].find(x=>x!=null&&String(x).trim()!=='');
 const type=plain(rawType!=null?rawType:text);
 const hair=a.hair||a.hairColor||a.发色||u.hair||u.hairColor||u.发色||text.match(/(.)色?(?:长|短|卷)?[发髮]/)?.[1];
 const coat=a.coat||a.outfitColor||a.服色||a.服装主色||u.coat||u.服色||text.match(/(.)色?(?:长|短)?[袍衣甲裙]/)?.[1];
 const style=a.style||a.hairStyle||a.发型||u.style||u.hairStyle||u.发型||text;
 const weapon=a.weapon||a.武器||u.weapon||u.武器||text;
 return {type:/skeleton|骨|骷髅|尸|亡灵/i.test(type)?'skeleton':/human|人类|人族|人形|人型|精灵|矮人|兽人|半兽人|半精灵|亚人|龙人|鱼人|翼人|地精|哥布林|巨人|妖精/i.test(type)?'human':/wolf|狼|犬|狐|虎|豹|魔兽|野兽|兽/i.test(type)?'wolf':'',
 hair:color(plain(hair)),coat:color(plain(coat)),style:/pony|马尾/.test(plain(style))?'pony':/long|长发/.test(plain(style))?'long':/short|短发/.test(plain(style))?'short':'',
 weapon:/sword|剑|刀/.test(plain(weapon))?'sword':/staff|杖/.test(plain(weapon))?'staff':/none|徒手|空手/.test(plain(weapon))?'none':'',
 race,gender,job,traits};
}
