import {figure} from './battle_figures.js';
import {appearanceOf} from '../src/appearance.js';

export const lookKey=name=>String(name||'').normalize('NFKC').trim();
const changes=new EventTarget();
export function watchLooks(fn){
 changes.addEventListener('change',fn);
 return ()=>changes.removeEventListener('change',fn);
}
// IndexedDB is shared between chats in this browser, separate from MVU and prompts.
function access(key,value){
 return new Promise((resolve,reject)=>{
  const req=indexedDB.open('woa-battle-looks',1);
  req.onupgradeneeded=()=>req.result.createObjectStore('looks');
  req.onblocked=req.onerror=()=>reject(new Error('无法打开本地外观库'));
  req.onsuccess=()=>{
   const db=req.result;
   const tx=db.transaction('looks',value===undefined?'readonly':'readwrite'),store=tx.objectStore('looks');
   const r=value===undefined?store.get(key):value===null?store.delete(key):store.put(value,key);
   tx.oncomplete=()=>resolve(r.result);
   tx.onabort=()=>reject(new Error('保存失败，请检查浏览器存储空间'));
   db.close();
  };
 });
}
export const readLook=name=>access(lookKey(name));
async function decode(src){
 const img=new Image(); img.src=src;
 try{await img.decode()}catch{throw new Error('图片解码失败')}
 if(img.width*img.height>16777216||Math.max(img.width,img.height)>8192)throw new Error('图片过大，限 1600 万像素、单边 8192 以内');
 return img;
}
async function upload(file){
 if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>4194304)throw new Error('请选择不超过 4 MB 的 PNG、JPEG 或 WebP');
 const data=await new Promise((resolve,reject)=>{
  const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(new Error('读取失败'));r.readAsDataURL(file);
 });
 await decode(data);return data;
}
export async function spriteFor(u,look={}){
 const front=u.side==='enemy',src=front?look.enemySprite:look.sprite;
 if(!src)return {canvas:figure(u,look.parts)};
 const img=await decode(src),canvas=document.createElement('canvas');
 const cols=(front?look.enemyCols:look.cols)||1,rows=(front?look.enemyRows:look.rows)||1,fps=(front?look.enemyFps:look.fps)||8;
 canvas.dataset.facing=front?'left':'right';canvas.dataset.view=front?'front':'rear';
 if(img.width%cols||img.height%rows)throw new Error('图片尺寸必须能按行列等分');
 const w=canvas.width=img.width/cols,h=canvas.height=img.height/rows;
 const c=canvas.getContext('2d');let last=-1;
 function draw(ms){
  const i=Math.floor(ms*fps/1000)%(rows*cols);if(last===i)return;
  last=i;c.clearRect(0,0,w,h);c.drawImage(img,i%cols*w,Math.floor(i/cols)*h,w,h,0,0,w,h);
 }
 draw(0);return {canvas,draw};
}
export async function editLook(u){
 const key=lookKey(u.name);if(!key)return;
 const d=document.createElement('dialog');
 d.style.cssText='width:min(440px,92vw);max-height:88vh;overflow:auto;background:#161a27;color:#f4e7c5;padding:0;border:1px solid #997844;border-radius:14px';
 const shell=document.createElement('div');d.append(shell);const root=shell.attachShadow({mode:'open'});
 root.innerHTML=`<style>
 *{box-sizing:border-box}form{padding:18px;display:grid;gap:12px;font:14px/1.55 system-ui}
 header,footer,section,label{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
 header{justify-content:space-between}section{background:linear-gradient(#273550,#131622);justify-content:center;border-radius:8px;height:130px}
 canvas,img{max-height:126px;max-width:40%;object-fit:contain}canvas{width:100px;image-rendering:pixelated}
 button,select,input{color:inherit;background:#242938;border:1px solid #716044;padding:6px;border-radius:5px;font:inherit;min-width:0}
 input[type=file]{width:55%;flex:1}input[type=number]{width:55px}button{cursor:pointer}button:hover{border-color:#ffda87}
 small{color:#bec4d7}output{color:#ffb486}b{overflow-wrap:anywhere}
 </style><form><header><b></b><button type="button" id="cancel">关闭</button></header>
 <small>同一浏览器内跨聊天同名共享。手动设置优先，未设置的部位沿用角色档案。完整小人按敌我朝向分别上传，未上传该朝向时使用模块化小人。</small>
 <section></section><header id="parts"></header>
 ${[['portrait','立绘'],['avatar','头像'],['sprite','己方侧背小人'],['enemySprite','敌方侧前小人']].map(([k,t])=>`<label>${t}<input type="file" name="${k}" accept="image/png,image/jpeg,image/webp"><button type="button" data-clear="${k}">移除</button></label>`).join('')}
 <small>己方素材默认朝右、敌方默认朝左。旧上传素材沿用己方栏。单张小人用 1 列 1 行。等距帧表从左到右、从上到下循环，脚底居中。每张限 4 MB。</small>
 <header>己方帧表 ${[['cols','列',1],['rows','行',1],['fps','帧/秒',8]].map(([k,t,n])=>`<label>${t}<input name="${k}" type="number" value="${n}" min="1" max="32" required></label>`).join('')}</header>
 <header>敌方帧表 ${[['enemyCols','列',1],['enemyRows','行',1],['enemyFps','帧/秒',8]].map(([k,t,n])=>`<label>${t}<input name="${k}" type="number" value="${n}" min="1" max="32" required></label>`).join('')}</header>
 <output></output><footer><button type="button" id="reset">清空设置</button><button type="submit">保存外观</button></footer></form>`;
 // A dialog needs a light DOM wrapper on browsers that restrict shadow hosts.
 document.body.append(d);d.showModal();
 const q=s=>root.querySelector(s),form=q('form'),fields=form.elements;
 q('b').textContent=key+' · 战斗外观';q('#cancel').onclick=()=>d.close();
 let timer,seq=0;
 d.onclose=()=>{clearInterval(timer);d.remove()};
 const fail=e=>q('output').textContent=e.message;
 let data;
 form.querySelector('[type=submit]').disabled=true;
 try{data=await readLook(key)||{}}catch(e){fail(e);form.querySelector('[type=submit]').disabled=true;return}
 if(!d.open)return;
 form.querySelector('[type=submit]').disabled=false;
 const auto=appearanceOf(u);
 for(const [k,t,opts] of [['type','类型',{human:'人形',wolf:'兽形',skeleton:'骷髅'}],['style','发型',{short:'短发',long:'长发',pony:'马尾'}],['weapon','武器',{staff:'法杖',sword:'剑',none:'徒手'}],['hair','发色',null],['coat','服色',null]]){
  const label=document.createElement('label');label.textContent=t;
  if(opts){
   const s=document.createElement('select');s.name=k;s.add(new Option('自动 · '+(opts[auto[k]]||'默认'),''));
   for(const [v,name] of Object.entries(opts))s.add(new Option(name,v));
   s.value=data.parts?.[k]||'';label.append(s);
  }else{
   label.insertAdjacentHTML('beforeend',`<input type="checkbox" name="${k}On"><input type="color" name="${k}">`);
   const color=label.querySelector('[type=color]');color.value='#'+(data.parts?.[k]||auto[k]||'89a8de');
   label.querySelector('[type=checkbox]').checked=!!data.parts?.[k];
   color.oninput=()=>fields[k+'On'].checked=true;
  }
  q('#parts').append(label);
 }
 for(const k of ['cols','rows','fps','enemyCols','enemyRows','enemyFps'])if(data[k])fields[k].value=data[k];
 async function refresh(){
  clearInterval(timer);const n=++seq;
  data.parts={};
  for(const k of ['type','style','weapon'])if(fields[k].value)data.parts[k]=fields[k].value;
  for(const k of ['hair','coat'])if(fields[k+'On'].checked)data.parts[k]=fields[k].value.slice(1);
  for(const k of ['cols','rows','fps','enemyCols','enemyRows','enemyFps'])data[k]=Math.max(1,Math.min(32,Math.floor(+fields[k].value)));
  const [ally,enemy]=await Promise.all([spriteFor({...u,side:'ally'},data),spriteFor({...u,side:'enemy'},data)]);
  if(n!==seq||!d.open)return;
  q('section').replaceChildren();
  for(const [label,s] of [['己方',ally],['敌方',enemy]]){
   const box=document.createElement('div');box.style.cssText='display:grid;justify-items:center;min-width:0;flex:1';
   const title=document.createElement('small');title.textContent=label;
   box.append(s.canvas,title);s.canvas.style.maxWidth='100%';s.canvas.style.maxHeight='98px';q('section').append(box);
  }
  for(const k of ['portrait','avatar'])if(data[k]){const img=new Image();img.src=data[k];img.alt=k;q('section').append(img)}
  if(ally.draw||enemy.draw)timer=setInterval(()=>{const now=performance.now();ally.draw?.(now);enemy.draw?.(now)},1000/Math.max(data.fps,data.enemyFps));
  q('output').textContent='';
 }
 form.onchange=async({target:t})=>{
  try{
   if(t.files?.length){fieldsReady(false);data[t.name]=await upload(t.files[0]);t.value=''}
   await refresh();
  }catch(e){fail(e)}finally{fieldsReady(true)}
 };
 function fieldsReady(on){for(const el of fields)el.disabled=!on}
 for(const el of root.querySelectorAll('[data-clear]'))el.onclick=()=>{delete data[el.dataset.clear];refresh().catch(fail)};
 q('#reset').onclick=()=>{data={};form.reset();refresh().catch(fail)};
 form.onsubmit=async e=>{
  e.preventDefault();fieldsReady(false);
  try{await refresh();await access(key,data);changes.dispatchEvent(new CustomEvent('change',{detail:key}));d.close()}
  catch(err){fail(err);fieldsReady(true)}
 };
 refresh().catch(fail);
}
