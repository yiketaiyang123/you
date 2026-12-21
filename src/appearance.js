// Keep model input descriptive only. Never take asset URLs or markup from a profile.
const palette={黑:'323249',白:'f6f4ea',银:'c0d2eb',灰:'8b93a8',红:'d64545',赤:'d64545',橙:'ee8732',金:'edbe55',黄:'efd46f',蓝:'5073bf',青:'40bab6',绿:'53a46e',紫:'9569cd',粉:'ea90b2',棕:'905837',褐:'704534'};
function color(v){
 const s=String(v||'').trim();
 if(/^#?[0-9a-f]{6}$/i.test(s))return s.replace('#','');
 const ch=s.match(/[黑白银灰红赤橙金黄蓝青绿紫粉棕褐]/)?.[0];
 return palette[ch]||'';
}
export function appearanceOf(u={}){
 const a=u.appearance||u.visual||u.外观||u.外貌||u.外貌特征||{};
 const text=[typeof a==='string'?a:a.描述,u.外貌,u.外貌特征,u.特征,u.外观描述,u.外表,u.种族,u.race,u.species,u.name].filter(x=>typeof x==='string').join(' ').slice(0,800);
 const type=a.type||a.体型||a.类型||a.种族||text;
 const hair=a.hair||a.hairColor||a.发色||u.hair||u.hairColor||u.发色||text.match(/(.)色?(?:长|短|卷)?[发髮]/)?.[1];
 const coat=a.coat||a.outfitColor||a.服色||a.服装主色||u.coat||u.服色||text.match(/(.)色?(?:长|短)?[袍衣甲裙]/)?.[1];
 const style=a.style||a.hairStyle||a.发型||u.style||u.hairStyle||u.发型||text;
 const weapon=a.weapon||a.武器||u.weapon||u.武器||text;
 return {type:/skeleton|骨|骷髅|尸|亡灵/.test(type)?'skeleton':/wolf|狼|犬|狐|兽|虎|豹/.test(type)?'wolf':/human|人形/.test(type)?'human':'',
 hair:color(hair),coat:color(coat),style:/pony|马尾/.test(style)?'pony':/long|长发/.test(style)?'long':/short|短发/.test(style)?'short':'',
 weapon:/sword|剑|刀/.test(weapon)?'sword':/staff|杖/.test(weapon)?'staff':/none|徒手|空手/.test(weapon)?'none':''};
}
