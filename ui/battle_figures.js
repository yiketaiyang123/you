// The preview palettes are keyed by stable identity, never by current front slot.
export function figure(f){
 const name=[f.name,f.race,f.species,f.type].join(' ');
 const hostile=f.side==='enemy',wolf=hostile&&/狼|犬|狐|兽|虎|豹/.test(name);
 const ally=!hostile||(!wolf&&!/骨|骷髅|尸|亡灵/.test(name));
 const cv=document.createElement('canvas');
 cv.width=32;cv.height=ally?30:22;
 const hash=Array.from(String(f.id||f.name)).reduce((a,c)=>(a*31+c.codePointAt(0))>>>0,0);
 const i=9+hash%6;
 if(ally&&hostile)cv.style.transform='scaleX(-1)';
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
 const variant=i-9;const ctx=cv.getContext('2d'),[W,H,h,s]=ally?[hero.hair,['ffbc80','fa6143','bc3141','721f39'],['fffce1','ffe9a5','ddaa67','9f6750'],['a795ef','7464ba','493979','251e48'],['dbfbef','7bd5c7','338689','21555b'],['ffd4eb','ef90af','bf526c','883654']][variant]:wolf?['ecfbff','a5caec','506a99','293252']:['fff7d9','e2dac3','aa9d9a','636079'],[C,g,c]=([hero.coat,["ffae51","e64a42","832645"],["fffcea","ecd6a1","7498bc"],["d39bed","9157bb","402973"],["99ffdc","348580","284157"],["ffeaae","e38673","803651"]][variant]||hero.coat);
 const colors={W,H,h,s,C,g,c,o:'100f21',b:'202039',B:'353755',G:'ffc777',Y:'a86b44',r:'ff512f'};
 function paint(key,x,y){art[key].slice(1).split('\n').forEach((row,j)=>[...row].forEach((v,k)=>{if(colors[v]){ctx.fillStyle='#'+colors[v];ctx.fillRect(k+x,j+y,1,1)}}))}
 if(ally){
 paint('robe',2,13);paint('hair',2,0);
 Object.assign(colors,{f:'ffcd97',l:'d4866a'});
 paintSide(['   ohhho','  ohhffo',' ohhfofo','ohshfffo','oshslffo',' ossooo','  o'],13,6);
 paintSide(['   oGGoo',' ooGggcco','ogggcccco','occcbooo',' obbo'],13,13);
 if(variant===1||variant===2||variant===5)paintSide(['  oooo',' oHHhho','oHHhhoo','oHhhso','ohhso','ohhso','ohhhso',' ohhhso','  oshhso','   osso','    oo'],0,variant===1?2:7);
 if(variant===1)paintSide(['    W','   WH','   WH','  WH','  WH','  WH',' WH',' WH','GGGG',' Y',' Y'],21,9);
 else paint('staff',21,7)
 }
 function paintSide(rows,x,y){art.temp='\n'+rows.join('\n');paint('temp',x,y)}
 if(!ally&&wolf){paint('wolf',0,5);ctx.clearRect(0,5,18,10);paintSide(['       o    o','      oHo  oHo','     ohHHooHHho','    ohHHHhhHhho','   ohhHHHHhhhsho','  ohHsoohhhsshhhoo',' ohHhorohhhHHhhhho','oHHHHhHHHHHhhhhshh','ooWWWHHHHhhHhhhshh','  oooohHHHHHhhshhh'],0,5)}else if(!ally){paint('bone',5,1);paintSide(['ooHWWWW','oHHoooH','oHhoroH','oohHHHh'],9,4);paint('staff',3,2)}
 return cv;
}
