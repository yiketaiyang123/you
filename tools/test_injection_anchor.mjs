/**
 * 注入锚点一致性（node tools/test_injection_anchor.mjs）
 * ---------------------------------------------------------------------------
 * 注入首句 HEADER（core/injector.js）是全链路的唯一锚点：
 *   - 拼注入时写在每段开头；
 *   - 隐藏正则 FIND_BODY（ui/hide_injection.js）靠它「从这句开始一直抹到结尾」。
 *
 * 两处只要有一边改了字，后果是二选一：
 *   a) 正则没跟上 → 注入块原样露在聊天界面里，玩家看到一大段工具输出；
 *   b) HEADER 没跟上 → 整段注入被吃掉，正文 AI 什么都拿不到。
 * 两种都不会报错，只会在真机上「看起来怪」，所以必须自动盯着。
 *
 * 这里不去 import ui/hide_injection.js —— 它是浏览器模块，顶层就摸 SillyTavern。
 * 改为读源码抠出正则字面量，比对锚点前缀。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HEADER, WRAP_OPEN, WRAP_CLOSE, INJECT_OPEN, INJECT_CLOSE } from '../core/injector.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = fs.readFileSync(path.join(ROOT, 'ui', 'hide_injection.js'), 'utf8');

let pass = 0, fail = 0;
const ok = (c, m, x) => {
    if (c) { pass++; console.log('  ✓', m); }
    else { fail++; console.log('  ✗', m, x !== undefined ? '  → ' + JSON.stringify(x) : ''); }
};

/** 从源码里取出某个 const 的 JS 字符串字面量，并还原转义。 */
function literalOf(name) {
    const m = SRC.match(new RegExp('const ' + name + " = '((?:[^'\\\\]|\\\\.)*)';"));
    if (!m) return null;
    // eslint-disable-next-line no-new-func
    return m[1].replace(/\\(.)/g, '$1');
}

console.log('\n[1] 锚点');
const findBody = literalOf('FIND_BODY');
ok(!!findBody, 'hide_injection.js 里找得到 FIND_BODY', findBody);
ok(typeof findBody === 'string' && findBody.indexOf('[\\s\\S]*$') > 0, 'FIND_BODY 是「一直抹到结尾」的形态', findBody);

// FIND_BODY 形如 /\n*<锚点>[\s\S]*$/ —— 抠出 <锚点> 那一段中文
const anchorMatch = String(findBody || '').match(/^\/\\n\*([^\\[\]]+)\[/);
const anchor = anchorMatch ? anchorMatch[1] : '';
ok(!!anchor, '能抠出正则里的中文锚点', anchor);
ok(anchor.length >= 6, '锚点够长（太短会误伤正文）', anchor.length);

console.log('\n[2] 两边对得上');
ok(HEADER.indexOf(anchor) === 0, 'HEADER 以 FIND_BODY 的锚点开头', { HEADER, anchor });
ok(anchor.indexOf('以下为工具插件执行结果') === 0, '锚点用的是定稿措辞「以下为工具插件执行结果」', anchor);
ok(anchor.indexOf('计算结构') < 0, '锚点没有退回旧措辞「计算结构」', anchor);

console.log('\n[3] 旧措辞只留在「清理存量」的位置');
ok(literalOf('FIND_BODY_CALC') && literalOf('FIND_BODY_CALC').indexOf('以下是工具插件计算结构') > 0,
    'v1.9 首版措辞有独立的清理正则', literalOf('FIND_BODY_CALC'));
ok(literalOf('FIND_BODY_OLD') && literalOf('FIND_BODY_OLD').indexOf('<插件注入>') > 0,
    'v1.8 外壳有独立的清理正则', literalOf('FIND_BODY_OLD'));
const wrapped = literalOf('FIND_BODY_WRAPPED');
ok(!!wrapped && wrapped.indexOf('插件工具执行结果') > 0, '当前外壳有独立的隐藏正则', wrapped);
ok(INJECT_OPEN === '[插件工具执行结果]' && INJECT_CLOSE === '[插件工具执行结果]', '外壳首尾标记为定稿值', { INJECT_OPEN, INJECT_CLOSE });

console.log('\n[4] 用户输入署名块');
ok(WRAP_OPEN === '<用户本轮输入>' && WRAP_CLOSE === '</用户本轮输入>', '署名标签常量为定稿值', { WRAP_OPEN, WRAP_CLOSE });
const findWrap = literalOf('FIND_WRAP');
ok(!!findWrap && findWrap.indexOf('用户本轮输入') > 0, 'FIND_WRAP 抹的是署名块', findWrap);

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
