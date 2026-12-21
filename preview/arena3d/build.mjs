import fs from 'node:fs';
import path from 'node:path';
// 从可维护的源文件重建自包含原型（贴图以 base64 内嵌，file:// 直接打开也能跑）。
const dir=path.join('you','preview','arena3d');
let tpl=fs.readFileSync(path.join(dir,'template.html'),'utf8');
const app=fs.readFileSync(path.join(dir,'app.js'),'utf8');
const p64=fs.readFileSync(path.join(dir,'places.webp')).toString('base64');
const r64=fs.readFileSync(path.join(dir,'ring.webp')).toString('base64');
tpl=tpl.replace('__PLACES_B64__',()=>p64).replace('__RING_B64__',()=>r64).replace('__APP_JS__',()=>app);
const out=path.join('you','outputs','三维战场·天穹法阵原型.html');
fs.writeFileSync(out,tpl);
console.log('wrote',out,(tpl.length/1024).toFixed(0)+' KB');
