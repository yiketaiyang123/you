// The preview palettes are keyed by stable identity, never by current front slot.
import {appearanceOf} from '../src/appearance.js';
export function figure(f,manual={}){
 const look={...appearanceOf(f),...manual};
 const wolf=look.type==='wolf',human=!wolf&&look.type!=='skeleton',front=f.side==='enemy';
 const cv=document.createElement('canvas');
 cv.width=32;cv.height=human?30:22;
 const hash=Array.from(String(f.name||f.id)).reduce((a,c)=>(a*31+c.codePointAt(0))>>>0,0);
 const i=9+hash%6;

 const art={
 hair:`
         ooo
      ooohhhooo
     ohhHHHHhhho
    ohHHWWWHHHhho
   ohHWWWHHHHHHHho
   ohWHHHHHHHHhHho
  ohHHhHHHHhHHhhhoo
  ohHhhHhHHhhHhhsho
  oshhhHhhHhhhhhso
   oshhhhhhhshhso
   oshsshshhshsso
    ososshssosso
    oo oshso oso
        oso   o`,
 robe:`
      ooooooooo
    ooGGgggggGGoo
   oGgCgggggggCgGo
  oGgCggcccccggCgGo
  ogCgcbbGGGbbcgCgo
  oggcbBGGWGGBbcggo
  obccbBBbGbBBbccbo
  oGgbBBbbGbbBBbgGo
  oYobBbbGGGbbBboYo
   obBbbGbGbGbbBbo
  obBbbGbbbbbGbbBbo
  obbbGbbbGbbbGbbbo
 obbbGbbbgGgbbbGbbbo
 oGGGggGGGbGGGggGGGo
 ooobbbbooooobbbooo
    oYYo     oYYo
    oooo     oooo`,
 staff:`
   G
  GWo
 GWHHo
 oHHho
oGssoGo
 oGGGo
  oGo
   Y
  GYG
   Y
   Y
   Y
   Y
  oGo
   Y
   Y
   Y
   Y
   G
   Y`,
 bone:`
       ooooooo
     ooWWWWWWWo
    oWWWWWWWWHHo
    oWWHWWWWHHho
    oHoooHoooHho
    ohoroHorohso
     oHHoWoHHho
      ohWHWHho
    oogoooooogoo
   oHggGsssssGggHo
   ogcboWHHWHobcgo
   obboohHHhoobbbo
   oHooWHooHWo oHo
   ohoohHHHHho oho
   oWoobGGGGbo oWo
  oGGGobbgcbbbo oo
    oobcgccgcbo
      oHo  oHo
      oho  oho
     oHHo  oHHo
     oooo  oooo`,
 wolf:`
      o         o
      oo       oo
      oHo oooooho
      ohHohHHHhso
      ohhhHHHhhso       oo
     ohshhHHHhhsho    oohHo
     ohsoohHhoosho  oohHhoo
    oHhsorhHhroshhoohHhhso
    ohhHhHWWWHhhhHHhhhsso
   ohhHHHWoWoWHHHhhhssso
    ohhHhHoooHhhhshhsoo
     ohhHHHWHHhhsshho
     oshhHHHHhhssosho
     ohooshhhsoo  oho
    ohho ohso ohhoohho
    oWWo oHHo oHHo oHo
    oooo oooo oooo ooo`};
 const hero={hair:['fff7ef','d9f4ff','91b4dd','54608e'],coat:['50dfd0','238486','194361'],staff:true};
 const variant=i-9;const ctx=cv.getContext('2d'),[W,H,h,s]=human?[hero.hair,['ffbc80','fa6143','bc3141','721f39'],['fffce1','ffe9a5','ddaa67','9f6750'],['a795ef','7464ba','493979','251e48'],['dbfbef','7bd5c7','338689','21555b'],['ffd4eb','ef90af','bf526c','883654']][variant]:wolf?['ecfbff','a5caec','506a99','293252']:['fff7d9','e2dac3','aa9d9a','636079'],[C,g,c]=([hero.coat,["ffae51","e64a42","832645"],["fffcea","ecd6a1","7498bc"],["d39bed","9157bb","402973"],["99ffdc","348580","284157"],["ffeaae","e38673","803651"]][variant]||hero.coat);
 const colors={W,H,h,s,C,g,c,o:'100f21',b:'202039',B:'353755',G:'ffc777',Y:'a86b44',r:'ff512f'};
 function tint(rgb,k){
   return rgb.match(/../g).map(x=>Math.round(k<1?parseInt(x,16)*k:parseInt(x,16)+(255-parseInt(x,16))*(k-1)).toString(16).padStart(2,'0')).join('')
 }
 if(look.hair)['W','H','h','s'].forEach((v,j)=>colors[v]=tint(look.hair,[1.65,1,.72,.43][j]));
 if(look.coat)['C','g','c'].forEach((v,j)=>colors[v]=tint(look.coat,[1.5,1,.55][j]));
 const style=look.style||(variant===1?'pony':[2,5].includes(variant)?'long':'short');
 const weapon=look.weapon||(variant===1?'sword':'staff');
 function paint(key,x,y){art[key].slice(1).split('\n').forEach((row,j)=>[...row].forEach((v,k)=>{if(colors[v]){ctx.fillStyle='#'+colors[v];ctx.fillRect(k+x,j+y,1,1)}}))}
 if(human){
 paint('robe',2,13);paint('hair',2,0);
 Object.assign(colors,{f:'ffcd97',l:'d4866a',O:'332641'});
 if(front){
   // Human enemies expose the face and the front of the robe.
   paintSide(['  oohhHHHHhoo',' ohHHHHHHHhho','ohHHHHHHHHhho','ohHHffHffhho','ohhfffffffho','ohhfOffOffho',' ohffffffffo','  ohflfflfo','   offfffo','    ooooo'],6,3);
   paintSide(['   oGGGGGGo','  oGfflffGo',' oGgGWoWGgGo','oCgGbbGbbGgCo','ogGbBBGBBbGgo','ogGbBbGbBbGgo','ogGbBbGbBbGgo','oGbBbBGBbBbGo','oGbBBbGbBBbGo','oGbBBbGbBBbGo','oGGGggGggGGGo'],5,14);
 }else{
   paintSide(['   ohhho','  ohhffo',' ohhfofo','ohshfffo','oshslffo',' ossooo','  o'],13,6);
   paintSide(['   oGGoo',' ooGggcco','ogggcccco','occcbooo',' obbo'],13,13);
 }
 if(style!=='short')paintSide(['  oooo',' oHHhho','oHHhhoo','oHhhso','ohhso','ohhso','ohhhso',' ohhhso','  oshhso','   osso','    oo'],0,style==='pony'?2:7);
 if(weapon==='sword')paintSide(['    W','   WH','   WH','  WH','  WH','  WH',' WH',' WH','GGGG',' Y',' Y'],21,9);
 else if(weapon==='staff')paint('staff',21,7)
 }
 function paintSide(rows,x,y){art.temp='\n'+rows.join('\n');paint('temp',x,y)}
 if(!human&&wolf){paint('wolf',0,5);ctx.clearRect(0,5,18,10);paintSide(['       o    o','      oHo  oHo','     ohHHooHHho','    ohHHHhhHhho','   ohhHHHHhhhsho','  ohHsoohhhsshhhoo',' ohHhorohhhHHhhhho','oHHHHhHHHHHhhhhshh','ooWWWHHHHhhHhhhshh','  oooohHHHHHhhshhh'],0,5)}else if(!human){paint('bone',5,1);paintSide(['ooHWWWW','oHHoooH','oHhoroH','oohHHHh'],9,4);paint('staff',3,2)}
 cv.dataset.facing=human?'right':'left';
 cv.dataset.view=human?(front?'front':'rear'):'creature';
 return cv;
}
