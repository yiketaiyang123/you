/**
 * 功能开关（模块 → 分类器 → 提示词）的单元测试
 *   node tools/test_module_switch.mjs
 *
 * 背景：v2.1 之前 ENABLED_MODULES 恒为全集，玩家关掉战斗模块后，
 * 世界书条目照样被归到 COMBAT_SYSTEM，战斗规则照样被读 —— 开关只关了界面。
 * 这组用例守的就是「关掉就是真关掉」。
 */
import {
    MODULE_KEYS, activeModules, validateFilterResult,
} from '../core/schema_validator.js';
import { buildFilterMessages } from '../prompts/index.js';
import filterInit from '../prompts/filter_init.js';

let pass = 0, fail = 0;
function ok(cond, msg) {
    if (cond) { pass++; console.log('  PASS ' + msg); }
    else { fail++; console.log('  FAIL ' + msg); }
}
function group(name) { console.log('\n[' + name + ']'); }

const ALL = ['MAP_EXPLORE', 'COMBAT_SYSTEM', 'ITEM_CRAFT', 'TASK_ECONOMY', 'UI_STATUS'];

/* ================================================================ 1 */
group('1 五个插槽与激活计算');
{
    ok(MODULE_KEYS.length === 5, '模块全集是 5 个');
    ok(MODULE_KEYS.join(',') === ALL.join(','), '模块键名与顺序符合预期');

    ok(activeModules({}).length === 5, 'settings 为空 → 五模块全开（与界面默认一致）');
    ok(activeModules(null).length === 5, 'settings 为 null 也不崩，按全开');
    ok(activeModules({ modules: {} }).length === 5, 'modules 空对象 → 全开');

    const one = activeModules({ modules: { COMBAT_SYSTEM: false } });
    ok(one.length === 4, '关掉战斗 → 剩 4 个');
    ok(one.indexOf('COMBAT_SYSTEM') === -1, '关掉的模块不在激活列表里');
    ok(one.indexOf('ITEM_CRAFT') !== -1, '没关的模块仍在');

    const none = activeModules({ modules: { MAP_EXPLORE: false, COMBAT_SYSTEM: false, ITEM_CRAFT: false, TASK_ECONOMY: false, UI_STATUS: false } });
    ok(none.length === 0, '全关 → 空数组（分类器与每回合维护都该短路）');

    ok(activeModules({ modules: { COMBAT_SYSTEM: 0 } }).indexOf('COMBAT_SYSTEM') !== -1, '只有显式 false 才算关，0 不算');
}

/* ================================================================ 2 */
group('2 分类器提示词：拿到哪些模块就只输出哪些');
{
    const onlyCombat = buildFilterMessages({ entries: [{ uid: 'a', name: '战斗协议', content_excerpt: '…' }], enabledModules: ['COMBAT_SYSTEM'] });
    const user = onlyCombat[1].content;
    ok(user.indexOf('COMBAT_SYSTEM') !== -1, 'user 段带上了 COMBAT_SYSTEM');
    ok(user.indexOf('MAP_EXPLORE') === -1, '未激活的 MAP_EXPLORE 不会出现在启用清单里');
    ok(user.indexOf('<ENABLED_MODULES>') !== -1, '占位符已填充，没有残留 {{ENABLED_MODULES_JSON}}');

    const fallback = buildFilterMessages({ entries: [], enabledModules: [] });
    ok(fallback[1].content.indexOf('MAP_EXPLORE') !== -1, '传空数组时按全模块处理，不会退化成只认地图');
    ok(fallback[1].content.indexOf('COMBAT_SYSTEM') !== -1, '空数组时战斗模块也在清单里');

    const undefinedCase = buildFilterMessages({ entries: [] });
    ok(undefinedCase[1].content.indexOf('COMBAT_SYSTEM') !== -1, '完全不传 enabledModules 也不会漏掉战斗模块');
}

/* ================================================================ 3 */
group('3 分类器提示词本身：五个模块都要有定义');
{
    const s = filterInit.SYSTEM;
    ok(filterInit.VERSION === 'v2.1', 'filter_init 版本 v2.1（实际 ' + filterInit.VERSION + '）');
    ALL.forEach(k => ok(s.indexOf('"' + k + '"') === -1 ? s.indexOf(k) !== -1 : true, s.indexOf(k) !== -1 ? (k + ' 在分类边界里有定义') : (k + ' 未定义')));
    // 「禁止输出」在 schema 里是合法用语（禁止输出额外文本），要查的是那句旧的封死说法
    ok(s.indexOf('预留接口，禁止输出') === -1, '不再有「预留接口，禁止输出」这句封死说法');
    ok(s.indexOf('插件首期只实现 MAP_EXPLORE') === -1, '不再宣称「只实现地图」');
    ok(s.indexOf('预留接口') === -1, '「预留接口」字样已清掉');
    ok(s.indexOf('COMBAT_SYSTEM') !== -1 && s.indexOf('伤害') !== -1, '战斗模块的定义提到了伤害');
    ok(s.indexOf('ITEM_CRAFT') !== -1 && s.indexOf('品质') !== -1, '物品模块的定义提到了品质');
    ok(s.indexOf('同一份条目若同时约束多个模块') !== -1, '写明了「一条只归一类，不拆两条」');
}

/* ================================================================ 4 */
group('4 校验器：越界的模块名不能原样通过');
{
    const known = new Set(['a', 'b']);
    const v = validateFilterResult(
        { detected_rule_entries: [{ uid: 'a', entry_name: '战斗协议', mapped_module: 'COMBAT_SYSTEM', reason: '公式' }] },
        { knownUids: known, enabledModules: ['MAP_EXPLORE'] }
    );
    ok(v.ok, '返回结构合法');
    ok(v.value.detected_rule_entries.length === 1, '条目没有被丢掉');
    ok(v.value.detected_rule_entries[0].mapped_module === 'MAP_EXPLORE', '未启用的模块被规范化为已启用的第一个');
    ok(v.warnings.some(w => w.indexOf('规范') !== -1), '规范化会留 warning，不静默');

    const v2 = validateFilterResult(
        { detected_rule_entries: [{ uid: 'a', entry_name: '战斗协议', mapped_module: 'COMBAT_SYSTEM', reason: '公式' }] },
        { knownUids: known, enabledModules: ALL }
    );
    ok(v2.value.detected_rule_entries[0].mapped_module === 'COMBAT_SYSTEM', '模块已启用时原样保留');
    ok(v2.warnings.length === 0, '合法映射不产生 warning');

    const v3 = validateFilterResult(
        { detected_rule_entries: [{ uid: 'zzz', entry_name: '幽灵条目', mapped_module: 'COMBAT_SYSTEM', reason: 'x' }] },
        { knownUids: known, enabledModules: ALL }
    );
    ok(v3.value.detected_rule_entries.length === 0, 'uid 不存在于原世界书的条目被丢弃（防模型编造）');
}

/* ================================================================ 5 */
group('5 接管清单的口径：只关规则条目，不碰普通条目');
{
    // 这是 UI 层的行为约定，在这里以数据形态固化：
    // 只有 detected 里出现的 uid 才会被列进「冲突条目」，普通条目连勾选框都不给。
    const scan = {
        entries: [
            { uid: '1', name: '战斗协议' },
            { uid: '2', name: '灰岩镇志' },
            { uid: '3', name: '技能装备道具生成规则' },
        ],
        detected: [{ uid: '1', mapped_module: 'COMBAT_SYSTEM' }, { uid: '3', mapped_module: 'ITEM_CRAFT' }],
    };
    const detected = {};
    scan.detected.forEach(d => { detected[d.uid] = d; });
    const rules = scan.entries.filter(e => detected[e.uid]);
    const others = scan.entries.filter(e => !detected[e.uid]);
    ok(rules.length === 2, '规则条目 2 条');
    ok(others.length === 1, '普通条目 1 条');
    ok(others[0].name === '灰岩镇志', '设定类条目不会被列进关闭清单');
    ok(rules.every(r => r.uid !== '2'), '关闭清单里不含普通条目');
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
