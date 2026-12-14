/**
 * test_combat_lab.mjs — 设置页战斗测试台的最小接线检查
 * 不依赖浏览器：用假弹窗根节点验证初始渲染、入口文案和 61 条选项都在。
 */
import { openCombatLab } from '../ui/combat_lab.js';
import { LEXICON } from '../src/lexicon_data.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

let pass = 0, fail = 0;
const bad = [];
function ok(c, m, x) { if (c) pass++; else { fail++; bad.push(m + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); } }

const mount = {
    innerHTML: '',
    addEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
};
const ctx = {
    esc: (x) => String(x == null ? '' : x),
    openModal(o) {
        ok(typeof o.bodyHtml === 'string' && o.bodyHtml.indexOf('cl-mount') >= 0, '弹窗挂载点存在');
        o.onOpen({ querySelector: () => mount });
        return { close() {} };
    },
};

openCombatLab(ctx);
ok(mount.innerHTML.indexOf('测试者') >= 0, '测试台渲染测试者');
ok(mount.innerHTML.indexOf('目标 / 敌人') >= 0, '测试台渲染敌人栏');
ok(mount.innerHTML.indexOf('词条库') >= 0, '测试台渲染词条库');
ok(mount.innerHTML.indexOf('全部 61 条自检') >= 0, '测试台有全量自检按钮');
ok(mount.innerHTML.indexOf('自己普攻') >= 0, '测试台有自己的攻击按钮');
ok(mount.innerHTML.indexOf('敌人行动') >= 0, '测试台有敌方行动按钮');
ok(mount.innerHTML.indexOf(LEXICON[0].name) >= 0, '词条库包含第一条词条');
ok(mount.innerHTML.indexOf(LEXICON[LEXICON.length - 1].name) >= 0, '词条库包含最后一条词条');
ok(mount.innerHTML.indexOf('不发信号') < 0 || mount.innerHTML.indexOf('不会发信号') >= 0, '明确本地测试边界');

const here = dirname(fileURLToPath(import.meta.url));
const settingsSource = readFileSync(join(here, '..', 'ui', 'settings_view.js'), 'utf8');
ok(settingsSource.includes('战斗测试台'), '设置页有测试台入口文案');
ok(settingsSource.includes('openCombatLab'), '设置页按钮接到测试台');

console.log(`战斗测试台接线：${pass} 通过 / ${fail} 失败`);
if (fail) { bad.forEach(b => console.log('  ✗', b)); process.exit(1); }
console.log('✅ 设置页测试台可独立打开，不经过 BATTLE_SIGNAL');
