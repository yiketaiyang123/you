import { setPendingEncounter, getPendingEncounter } from '../core/battle_signal.js';
import { restorePending } from '../core/combat_link.js';
import { isProtectedEntry, normalizeEntries } from '../core/worldbook.js';
import { normalizeNearby, validateDailyResult } from '../core/schema_validator.js';
import { nearbyOf, createInitialState } from '../core/state_machine.js';

let pass = 0, fail = 0;
const ok = (c, m, x) => {
    if (c) { pass++; console.log('  ✓ ' + m); }
    else { fail++; console.log('  ✗ ' + m + (x === undefined ? '' : ' → ' + JSON.stringify(x))); }
};

console.log('[1] 换聊天清空待战');
setPendingEncounter({ enemies: [{ name: '霜狼', level: 3 }] }, 'old chat');
ok(!!getPendingEncounter(), '旧聊天有待战');
ok(restorePending(null) === false, '新聊天没有待战存档');
ok(getPendingEncounter() === null, '待战内存被清空，旧“进入对战”不会挂到新聊天');

console.log('[2] MVU 变量规则保护');
ok(isProtectedEntry({ name: '[本体][变量][mvu_update]变量输出规则' }), '变量输出规则受保护');
ok(isProtectedEntry({ name: '[本体][变量][mvu_update]变量更新规则' }), '变量更新规则受保护');
ok(!isProtectedEntry({ name: '[本体][额外设定]战斗生产规则' }), '战斗规则不在保护名单');
const rows = normalizeEntries({ entries: {
    6: { uid: 6, comment: '[本体][变量][mvu_update]变量输出规则', disable: false },
    46: { uid: 46, comment: '[本体][额外设定]战斗生产规则', disable: false },
}});
ok(rows.find(x => x.uid === '6').protected === true, 'normalizeEntries 标记受保护');
ok(rows.find(x => x.uid === '46').protected === false, '普通规则不标记');

console.log('[3] 开放场景附近地点兼容');
const near = normalizeNearby([
    '老磨坊',
    { label: '灰桦岭', dir: '西北方', desc: '松林山岭' },
    { name: '灰岩矿洞', direction: '北', summary: '旧矿洞' },
]);
ok(near.length === 3 && near[0].name === '老磨坊', '字符串写法也能收进地点');
ok(near.find(x => x.name === '灰桦岭')?.direction === '西北', '别名 dir/方位词归一');
ok(near.find(x => x.name === '灰桦岭')?.summary === '松林山岭', '别名 desc/summary 归一');
const liveState = createInitialState('阿斯塔利亚-灰岩镇');
liveState.open_state = {
    ...liveState.open_state,
    nearby_places: [{ name: '老磨坊', direction: '东', summary: '磨坊' }],
};
ok(nearbyOf(liveState, liveState.full_coordinate).length === 1,
    '档案未落盘时直接用本轮 open_state 渲染');
ok(nearbyOf(liveState, '阿斯塔利亚-灰岩镇-别处').length === 0,
    '上级/其他坐标不误用本轮附近地点');

const nested = validateDailyResult({
    modules_output: { map_explore: {
        scene_mode: 'OPEN',
        open_state: {
            full_coordinate: '阿斯塔利亚-灰岩镇-老磨坊',
            region_name: '灰岩镇', region_kind: '城镇',
            atmosphere: '磨盘声从河岸传来。',
            landmarks: { 老磨坊: { direction: '东', summary: '河岸磨坊' } },
        },
        closed_state_patch: null,
        scene_lifecycle: { transition: 'NONE', persist_closed_map: false },
    } },
}, { mapState: { scene_mode: 'OPEN', full_coordinate: '阿斯塔利亚-灰岩镇' }, enabledModules: { MAP_EXPLORE: true } });
ok(nested.ok, '嵌套坐标 + landmarks 的开放场景输出通过校验', nested.errors);
if (nested.ok) {
    ok(nested.value.modules_output.map_explore.full_coordinate === '阿斯塔利亚-灰岩镇-老磨坊',
        '兼容 open_state.full_coordinate');
    ok(nested.value.modules_output.map_explore.open_state.nearby_places[0]?.name === '老磨坊',
        '兼容 landmarks map');
}
console.log(`\n换聊天 / MVU 保护：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
