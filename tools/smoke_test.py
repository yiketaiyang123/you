#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
v2.15.0 无头浏览器烟测（模拟 SillyTavern / TauriTavern 宿主）

    python3 tools/smoke_test.py <bundle_dir> <shots_dir> [--tt]

bundle_dir 里需有 esbuild 打包后的 index.js + style.css + manifest.json。
打包：esbuild index.js --bundle --format=esm --target=es2019 --charset=utf8

覆盖（提示词 v6.0）：首次引导 → 设置页（世界书 / API 预设 / 拉取模型 / 任务路由）
     → 地图页两个页面切换（区域地图 / 导航地图，不在封闭场所时只有一句话）
     → 开放场景基础任务（单一 JSON；位置上报 → 地点档案 → <场景信息> 注入到本轮
       用户消息之后）→ 区域地图（坐标链 / 联网底图 / 点位 / 地点列表 / 快捷出发）
     → MAP_SIGNAL → 地图任务 → 导航地图立即呈现（隐藏房间不渲染）
     → 进入封闭场所后区域地图保留并高亮 → 封闭场景基础任务（插件 AI 看完整地图、
       简报清洗、{方向} 由代码补、未开启物件打码、幂等）
     → 桥接协议经宿主 saveWorldInfo 写入（无该接口时回落 HTTP）→ 插件 AI 不读桥接条目
     → 离开存档 → 断链修复（不改状态 → 提示补发信号 → 中途补建）
     → 收发全文 / 完整结构只在设置页 → 刷新后引导不再弹 → teardown 清理
只依赖 playwright（已预装 chromium），不需要真实酒馆。
"""
import base64
import json
import re as _re
import sys
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright

BUNDLE = Path(sys.argv[1] if len(sys.argv) > 1 else "out").resolve()
SHOTS = Path(sys.argv[2] if len(sys.argv) > 2 else "shots").resolve()
SHOTS.mkdir(parents=True, exist_ok=True)
IS_TT = "--tt" in sys.argv
VIEW = {"width": 412, "height": 900}   # 近似 TauriTavern 安卓竖屏

COORD_OPEN = "阿斯塔利亚北部-灰岩镇"
LOCATION_KEY = COORD_OPEN + "-灰岩矿洞"
BRIDGE_NAME = "【WOA】地图与空间探索 · 桥接协议"
BRIDGE_MARK = "Map_And_Space_Exploration_Bridge"   # 桥接协议正文特有的标签名
INJECT_MARK = "以下内容不是用户输入"
BOOT_NOTICE = "⚠️当前玩家已处于封闭场景中，请按地图与空间探索 · 桥接协议要求立即输出封闭地图生成信号！"
# 1×1 透明 PNG：烟测里用它应答联网底图的瓦片请求（不真出网）
TILE_PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==")

HOST_HTML = """<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>WOA smoke host</title>
<link rel="stylesheet" href="/style.css">
<style>
 body{margin:0;background:#f4f1ec;font-family:sans-serif}
 #topbar{height:40px;background:#333;color:#fff;display:flex;align-items:center;padding:0 10px}
 #chat{padding:8px;min-height:260px}
 .mes{border:1px solid #ccc;margin:4px 0;padding:6px;border-radius:6px;background:#fff;white-space:pre-wrap}
 #form_sheld{display:flex;gap:6px;padding:8px;position:fixed;bottom:0;left:0;right:0;background:#eee;align-items:flex-start}
 #send_textarea{flex:1;height:56px}
</style></head><body>
<div id="topbar">Mock SillyTavern</div>
<div id="chat"></div>
<div id="form_sheld"><textarea id="send_textarea"></textarea><button id="send_but">send</button></div>
<script>
(function(){
  var L = {};
  window.__prompts = {};
  // 与真实 ST 一致：extension_settings 是稳定引用（getContext 每次返回同一个对象）
  window.__extSettings = { regex: [], disabledExtensions: [] };      // setExtensionPrompt 记录
  window.__sends = [];        // sendUserMessage 实际发送次数（通过按钮点击）
  var realClick = HTMLElement.prototype.click;
  window.__clicks = [];
  HTMLElement.prototype.click = function(){ window.__clicks.push(this.id || this.className); return realClick.apply(this, arguments); };
  window.eventSource = {
    on: function(n, f){ (L[n] = L[n] || []).push(f); },
    off: function(n, f){ if (L[n]) L[n] = L[n].filter(function(x){ return x !== f; }); },
    // 与官方 ST 的 public/lib/eventemitter.js 一致：逐个 await 监听器
    emit: async function(n){ var a = Array.prototype.slice.call(arguments, 1);
      window.__events = window.__events || []; window.__events.push(n);
      var list = (L[n] || []).slice();
      for (var i = 0; i < list.length; i++) {
        try { await list[i].apply(null, a); } catch (e) { console.error('[mock] listener error', n, e); }
      } },
  };
  window.event_types = {
    MESSAGE_RECEIVED:'message_received', MESSAGE_SENT:'message_sent', MESSAGE_UPDATED:'message_updated',
    MESSAGE_DELETED:'message_deleted', MESSAGE_EDITED:'message_edited', MESSAGE_SWIPED:'message_swiped',
    MESSAGE_SWIPE_DELETED:'message_swipe_deleted', MORE_MESSAGES_LOADED:'more_messages_loaded',
    CHARACTER_MESSAGE_RENDERED:'character_message_rendered', USER_MESSAGE_RENDERED:'user_message_rendered',
    GENERATION_STARTED:'generation_started', GENERATION_ENDED:'generation_ended',
    GENERATION_AFTER_COMMANDS:'GENERATION_AFTER_COMMANDS', CHAT_CHANGED:'chat_id_changed',
    WORLD_INFO_ACTIVATED:'world_info_activated', APP_READY:'app_ready',
  };
  window.chat = [
    { name:'Tester', is_user:false, mesid:0,
      mes:'<p>灰岩镇的暮色压下来。你站在矿洞入口，冷风裹着铁锈味。</p>\\n<!-- MAP_SIGNAL: """ + LOCATION_KEY + """ -->' },
  ];
  // 宿主世界书：可被 saveWorldInfo 改写；存 sessionStorage 以便刷新后仍在（真实宿主是磁盘文件）
  window.__wi_saves = [];   // ctx.saveWorldInfo 的调用记录（name / 是否立即落盘）
  var WI0 = {
    '0': { uid:0, key:[], keysecondary:[], comment:'灰岩镇地理志', content:'灰岩镇位于阿斯塔利亚北部，盛产铁矿。',
           constant:true, selective:false, disable:false, position:0, depth:4, order:100, probability:100, useProbability:false },
    '1': { uid:1, key:['矿洞'], keysecondary:[], comment:'矿洞守则', content:'矿洞内禁止携带明火，守卫会没收火折。',
           constant:false, selective:false, disable:false, position:0, depth:4, order:100, probability:100, useProbability:false },
  };
  try { var saved = sessionStorage.getItem('__hostWI'); if (saved) WI0 = JSON.parse(saved); } catch (e) {}
  window.__hostWI = WI0;
  window.getWorldInfo = function(){ return window.__hostWI; };
  window.setExtensionPrompt = function(key, value, position, depth, scan, role, filter){
    window.__prompts[key] = {
      value:value, position:position, depth:depth,
      role:(role === undefined ? 0 : role),
    };
  };
  function ctx(){
    return {
      chat: window.chat, chatId:'smoke-chat', characterId:0, this_chid:0,
      characters:[{ name:'Tester', avatar:'tester.png', data:{ extensions:{ world:'smoke-world' } } }],
      eventSource: window.eventSource, eventTypes: window.event_types,
      setExtensionPrompt: window.setExtensionPrompt,
      getRequestHeaders: function(){ return {}; },
      saveSettingsDebounced: function(){},
      extensionSettings: window.__extSettings, MessageFormatter: null,
      // 真实 ST 的 getContext() 里 extensionPrompts 是 extension_prompts 的引用
      extensionPrompts: window.__prompts,
      // 官方 SillyTavern 1.19.1 的上下文自带：立即写盘并刷新宿主 worldInfoCache
      saveWorldInfo: function(name, data, immediately){
        window.__wi_saves.push({ name: name, immediate: !!immediately, keys: Object.keys((data||{}).entries||{}) });
        window.__hostWI = JSON.parse(JSON.stringify((data||{}).entries||{}));
        try { sessionStorage.setItem('__hostWI', JSON.stringify(window.__hostWI)); } catch (e) {}
        return Promise.resolve();
      },
    };
  }
  // 烟测需要时可以撤掉保存函数，模拟「宿主没提供缓存刷新接口」的老版本
  window.__hostHasSave = true;
  window.__origCtx = ctx;
  window.SillyTavern = { getContext: function(){ var c = ctx(); if (!window.__hostHasSave) delete c.saveWorldInfo; return c; } };
})();
</script>
<script type="module" src="/index.js"></script>
</body></html>
"""

# ---------------------------------------------------------------------------
# 模拟接口返回（v6.0：插件 AI 只输出一个 JSON；给正文 AI 的文本在 director_guide 字段里）
# ---------------------------------------------------------------------------
# 合格的地图任务输出（坐标字段由代码强制回写；含 1 个隐藏房间，供「玩家视图不渲染」检查）
MAP_RAW = {
    "location_key": "x", "facility_name": "灰岩矿洞", "parent_open_coordinate": "x",
    "danger_rating": "Lv1-3", "current_node_id": "node_3", "alert_level": "局部骚动",
    "worldbook_constraints": {"worldview_type": "低魔封建割据", "power_system": "冷兵器", "setting_anchors": ["灰岩镇以铁矿为生", "矿洞由矿工行会看管"],
                              "naming_style": "偏口语的汉语地名", "forbidden_elements": ["火器"], "level_cap": "Lv10",
                              "economy_cap": "50 金", "faction": "矿工行会", "creature_types": ["洞穴蝠"]},
    "nodes": [
        {"node_id": "node_1", "name": "矿洞入口", "depth_tier": "outer", "grid_pos": {"row": 1, "col": 1},
         "connected_to": ["node_2"], "hidden_connections": [], "is_exit_node": True, "visited": False,
         "env_description": "冷风裹着铁锈味", "rpg_elements": {}},
        {"node_id": "node_2", "name": "主运矿巷道", "depth_tier": "middle", "grid_pos": {"row": 1, "col": 2},
         "connected_to": ["node_1", "node_3"],
         "hidden_connections": [{"target_id": "node_secret", "unlocked": False, "unlock_hint": "敲响三下矿铃"}],
         "is_exit_node": False, "visited": False, "env_description": "轨枕浸水",
         "rpg_elements": {"valuables": [{"carrier": "遇难矿工背囊", "condition": "需搜索", "contents": "铜币 12 枚、破损矿灯", "looted": False}]}},
        {"node_id": "node_3", "name": "塌方主采区", "depth_tier": "core", "grid_pos": {"row": 1, "col": 3},
         "connected_to": ["node_2"], "hidden_connections": [], "is_exit_node": False, "visited": False,
         "env_description": "穹顶裂隙漏下天光",
         "rpg_elements": {"hostiles": [{"name": "矿脉守卫头目", "count": 1, "level_info": "Lv5", "state": "休眠"}]}},
        {"node_id": "node_secret", "name": "守墓人密室", "depth_tier": "middle", "grid_pos": {"row": 2, "col": 2},
         "connected_to": [], "hidden_connections": [], "is_exit_node": False, "is_hidden": True, "visited": False,
         "env_description": "低矮石室，壁龛供着褪色牌位", "rpg_elements": {}},
    ],
}

# 开放场景：上报当前位置与附近地点（插件据此建地点档案、出区域地图与路牌）
OPEN_RAW = {
    "scene_mode": "OPEN", "full_coordinate": COORD_OPEN,
    "open_state": {
        "atmosphere": "暮色压下来，铁匠铺的锤音渐歇。",
        "weather_and_temp": "晴 · 14℃",
        "nearby_places": [
            {"name": "灰岩矿洞", "direction": "西北", "summary": "镇北的旧矿洞"},
            {"name": "灰桦岭", "direction": "西", "summary": "松林间的山岭"},
        ],
    },
    "closed_state_patch": None,
    "director_guide": "暮色压下来，铁匠铺的锤音渐歇。",
    "scene_lifecycle": {"transition": "NONE", "persist_closed_map": False},
}
# 封闭场景：玩家「往东走」进主运矿巷道；模型偷写的内含物与 {方向} 都会被代码丢掉
CLOSED_RAW = {
    "scene_mode": "CLOSED", "full_coordinate": LOCATION_KEY, "open_state": None,
    "closed_state_patch": {
        "current_node_id": "node_2", "alert_level": "局部骚动",
        "updated_nodes_delta": [{
            "node_id": "node_2",
            "patch": {"visited": True,
                      "hostiles": [{"name": "矿脉守卫头目", "count": 1, "state": "休眠", "tactics": "在阴影里一动不动"}],
                      "valuables": [{"carrier": "遇难矿工背囊", "looted": False, "contents": "模型偷写的内含物"}]},
        }],
    },
    "director_guide": "主运矿巷道\n轨枕浸水，滴水声在巷道深处回响。\n{敌对}\n· 矿脉守卫头目 ×1　Lv5 · 休眠\n在阴影里一动不动\n{物件}\n· 遇难矿工背囊（未开启）\n？？？[未搜寻/未开启]\n内含：铜币 12 枚、破损矿灯\n{方向}\n东侧:守墓人密室",
    "scene_lifecycle": {"transition": "NONE", "persist_closed_map": False},
}
# 离开封闭场所：先存档再转开放
LEAVE_RAW = {
    "scene_mode": "OPEN", "full_coordinate": COORD_OPEN,
    "open_state": {"atmosphere": "山风微凉，天光刺眼。",
                   "nearby_places": [{"name": "灰岩矿洞", "direction": "附近", "summary": "刚走出的矿洞"}]},
    "closed_state_patch": None, "director_guide": "山风微凉，天光刺眼。",
    "scene_lifecycle": {"transition": "LEAVE_CLOSED", "persist_closed_map": True},
}
# 断链修复：本地没有地图而叙事说玩家在封闭场所里（插槽规定此时 director_guide 固定为提示）
BOOTSTRAP_RAW = {
    "scene_mode": "CLOSED", "full_coordinate": COORD_OPEN, "open_state": None, "closed_state_patch": None,
    "director_guide": BOOT_NOTICE,
    "scene_lifecycle": {"transition": "NONE", "persist_closed_map": False},
}
MOCK = {"daily": OPEN_RAW}      # 当前让基础任务返回哪一份（离开 / 断链用例会切换）


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(BUNDLE), **kw)

    def do_GET(self):
        if self.path in ("/", "/index.html"):
            body = HOST_HTML.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if self.path.startswith("/version"):
            b = b'{"agent":"1.19.1-smoke"}'
            self.send_response(200); self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
            return
        super().do_GET()

    def log_message(self, *a):
        pass


results = []
api_calls = []        # 插件 AI 请求记录
wi_edits = []         # 世界书写回记录
console_errors = []
PAGE = None   # 当前页；世界书读取 mock 需要读页面里的最新世界书


def check(name, cond, detail=""):
    results.append((name, bool(cond), detail))
    print(("  ✓ " if cond else "  ✗ ") + name + (("  — " + str(detail)[:200]) if (detail and not cond) else ""))
    return bool(cond)


def route_api(route):
    """OpenAI 兼容接口的 mock：按 system 提示词区分任务，三类任务都返回单一 JSON。"""
    req = route.request
    url = req.url
    if "/proxy/" in url:  # TauriTavern 宿主代理：/proxy/{url}
        url = url.split("/proxy/", 1)[1]
    if url.endswith("/models"):
        route.fulfill(status=200, content_type="application/json",
                      body=json.dumps({"data": [{"id": "mock-model-a"}, {"id": "mock-model-b"}]}))
        return
    body = json.loads(req.post_data or "{}")
    msgs = body.get("messages", [])
    fmt = body.get("response_format")
    last_role = msgs[-1].get("role") if msgs else None
    last_prefix = str(msgs[-1].get("content", ""))[:1] if msgs else ""
    sys_text = " ".join(m.get("content", "") for m in msgs if m.get("role") == "system")
    user_text = " ".join(m.get("content", "") for m in msgs if m.get("role") == "user")
    task = "probe"
    out = {}
    if "Plugin_Daily_Maintenance_Framework" in sys_text:
        task, out = "daily", MOCK["daily"]
    elif "Plugin_Closed_Map_Generator_Tool" in sys_text:
        task, out = "map", MAP_RAW
    elif "detected_rule_entries" in (sys_text + user_text):
        task, out = "filter", {"detected_rule_entries": []}
    api_calls.append({"task": task, "via": "proxy" if "/proxy/" in req.url else "direct", "model": body.get("model"), "auth": req.headers.get("authorization", ""),
                      "sys": sys_text, "user": user_text, "n": len(msgs),
                      "response_format": fmt, "last_role": last_role, "last_prefix": last_prefix})
    route.fulfill(status=200, content_type="application/json", body=json.dumps(
        {"choices": [{"message": {"role": "assistant", "content": json.dumps(out, ensure_ascii=False)}}]}, ensure_ascii=False))


def route_host(route):
    """酒馆宿主后端的 mock。"""
    req = route.request
    path = req.url.split("?")[0]
    if "api.smoke.test" in path or "/proxy/" in path:   # 直连或 TT 代理，都交给 API mock
        route_api(route)
        return
    if path.endswith("/version"):
        route.fulfill(status=200, content_type="application/json", body='{"agent":"1.19.1-smoke"}')
    elif path.endswith("/csrf-token"):
        route.fulfill(status=200, content_type="application/json", body='{"token":"t"}')
    elif path.endswith("/api/worldinfo/get"):
        live = PAGE.evaluate("window.__hostWI || null") if PAGE else HOST_WI
        route.fulfill(status=200, content_type="application/json", body='{"entries":' + json.dumps(live, ensure_ascii=False) + "}")
    elif path.endswith("/api/worldinfo/edit"):
        wi_edits.append(json.loads(req.post_data or "{}"))
        route.fulfill(status=200, content_type="application/json", body="{}")
    elif path.endswith("/api/worldinfo/list"):
        route.fulfill(status=200, content_type="application/json", body="[]")
    elif "/api/settings/" in path:
        route.fulfill(status=200, content_type="application/json", body="{}")
    else:
        route.fulfill(status=404, content_type="application/json", body='{"error":"mock 404"}')


HOST_WI = {
    "0": {"uid": 0, "key": [], "keysecondary": [], "comment": "灰岩镇地理志", "content": "灰岩镇位于阿斯塔利亚北部，盛产铁矿。",
          "constant": True, "selective": False, "disable": False, "position": 0, "depth": 4, "order": 100, "probability": 100, "useProbability": False},
    "1": {"uid": 1, "key": ["矿洞"], "keysecondary": [], "comment": "矿洞守则", "content": "矿洞内禁止携带明火，守卫会没收火折。",
          "constant": False, "selective": False, "disable": False, "position": 0, "depth": 4, "order": 100, "probability": 100, "useProbability": False},
}


def push_user(page, mes, mesid):
    """推一条用户消息并返回本次请求（coreChat）的深拷贝句柄。"""
    page.evaluate("window.chat.push({name:'User', is_user:true, mesid:%d, mes:%s})" % (mesid, json.dumps(mes, ensure_ascii=False)))
    page.evaluate("window.__req = JSON.parse(JSON.stringify(window.chat))")


def run_interceptor(page, n):
    api_calls.clear()
    page.evaluate("window.woaGenerateInterceptor(window.__req, %d, function(){}, 'normal')" % n)
    page.wait_for_timeout(2500)


def last_user_mes(page, where="window.chat"):
    return page.evaluate("%s.filter(function(m){return m.is_user;}).pop().mes" % where)


def main():
    srv = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    port = srv.server_address[1]
    with sync_playwright() as p:
        browser = p.chromium.launch()
        ctx = browser.new_context(viewport=VIEW, device_scale_factor=2)
        if IS_TT:
            # 模拟 TauriTavern：注入 __TAURITAVERN__ 扩展存储（内存实现），请求通道应优先走宿主代理
            ctx.add_init_script("""
            (function(){
              // 用 localStorage 模拟落盘：刷新页面后数据仍在（真实 TT store 是磁盘 KV）
              var P = '__ttstore__:';
              var mem = { get: function(k){ var v = window.localStorage.getItem(P + k); return v === null ? undefined : JSON.parse(v); },
                          set: function(k, v){ window.localStorage.setItem(P + k, JSON.stringify(v)); },
                          del: function(k){ window.localStorage.removeItem(P + k); } };
              Object.defineProperty(mem, 'keys', { get: function(){ var out = []; for (var i = 0; i < window.localStorage.length; i++) { var k = window.localStorage.key(i); if (k.indexOf(P) === 0) out.push(k.slice(P.length)); } return out; } });
              window.__TAURITAVERN__ = { ready: Promise.resolve(), api: { extension: { store: {
                setJson: function(a){ mem.set(a.table + '/' + a.key, a.value); return Promise.resolve(); },
                tryGetJson: function(a){ var v = mem.get(a.table + '/' + a.key); return Promise.resolve(v === undefined ? { found: false, value: null } : { found: true, value: v }); },
                deleteJson: function(a){ mem.del(a.table + '/' + a.key); return Promise.resolve(); },
                listKeys: function(a){ return Promise.resolve(mem.keys.filter(function(k){ return k.indexOf(a.table + '/') === 0; }).map(function(k){ return k.split('/').slice(1).join('/'); })); },
                listTables: function(){ return Promise.resolve([]); },
              } } } };
            })();
            """)
        page = ctx.new_page()
        global PAGE, MOCK
        PAGE = page
        page.on("pageerror", lambda e: console_errors.append("pageerror: " + str(e)))
        page.on("console", lambda m: console_errors.append("console.error: " + m.text) if m.type == "error" else None)

        tile_hits = []

        def dispatch(r):
            u = r.request.url
            host = u.replace("http://", "").replace("https://", "")
            if _re.search(r"/(api/|version$|csrf-token$)", host) or "api.smoke.test" in u or "/proxy/" in u:
                route_host(r)
            elif "tile.openstreetmap.org" in u:
                # 联网底图：烟测不真出网，回一张 1×1 图，验证「瓦片请求确实发出」
                tile_hits.append(u)
                r.fulfill(status=200, content_type="image/png", body=TILE_PNG)
            else:
                r.continue_()
        page.route("**/*", dispatch)

        print("\n[1] 启动 + 首次引导")
        page.goto(f"http://127.0.0.1:{port}/")
        page.wait_for_function("window.WOA && window.WOA.version === '2.15.0'", timeout=20000)
        check("WOA.version = 2.15.0", page.evaluate("WOA.version === '2.15.0'"))
        check("拦截器已挂到 window（宿主按 manifest 里的名字查找）",
              page.evaluate("typeof window.woaGenerateInterceptor === 'function'"))
        check("诊断里能看到拦截器与注入通道",
              page.evaluate("WOA.diag().pipeline && WOA.diag().pipeline.interceptor === true"))
        check("API 超时默认 5 分钟（不是 30 秒）", page.evaluate("WOA.diag().settings.timeoutMs") == 300000, page.evaluate("WOA.diag().settings.timeoutMs"))
        if IS_TT:
            check("TT：识别为 TauriTavern 且使用扩展存储", page.evaluate("WOA.diag().host.isTT === true && WOA.diag().storage.backend === 'tt-store'"), page.evaluate("JSON.stringify(WOA.diag().storage)"))
        else:
            check("ST：使用 localStorage", page.evaluate("WOA.diag().storage.backend") == "localStorage")
        check("聊天框旁入口已挂载", page.is_visible(".wx-entry"))
        entry_parent = page.evaluate("document.querySelector('.wx-entry').parentNode.id || document.querySelector('.wx-entry').parentNode.className")
        check("入口位于输入框旁（不是降级悬浮按钮）", "fallback" not in page.evaluate("document.querySelector('.wx-entry').className"), entry_parent)
        check("首次安装：引导页弹出", page.is_visible(".wx-guide.show"))
        check("引导页标题", "欢迎来到" in page.inner_text(".wx-guide"))
        page.screenshot(path=str(SHOTS / "01_guide.png"), full_page=False)

        page.locator("#wx-guide-modmap").click()      # 点卡片勾选（原生 checkbox 视觉隐藏）
        page.wait_for_timeout(200)
        check("勾选后卡片进入选中态", page.evaluate("document.querySelector('#wx-guide-modmap').classList.contains('checked') && document.querySelector('#wx-guide-chkmap').checked"))
        page.click('[data-wx-init="wi"]')
        page.wait_for_timeout(700)
        check("手动初始化后引导页收起", not page.is_visible(".wx-guide.show"))
        check("自动跳到设置页 · 功能与数据输入", page.evaluate("document.querySelector('.wx-panel').classList.contains('open') && document.querySelector('#grpInput').open"))
        check("initialized 已写入", page.evaluate("WOA.diag().settings.initialized === true"))
        br = page.evaluate("JSON.stringify(window.__prompts || null)")
        eff = page.evaluate("WOA.diag().bridge.effective")
        check("初始化后桥接协议已注入（世界书条目 / 扩展提示位）",
              eff == "worldbook" or "MAP_SIGNAL" in br, (eff, br[:200]))

        # v1.5.0：后续用例验证慢速（前置简报）链路；快速模式在 [13b] 单独验证
        page.evaluate("document.querySelector('#wx-mode-slow').click()")
        page.wait_for_timeout(600)
        check("叙事节奏可切到慢速", page.evaluate("WOA.diag().settings.narrativeMode") == "slow")

        print("\n[2] 设置页 · 世界书 / API 预设 / 任务路由")
        page.wait_for_selector("#wx-wi-list .wx-wi", timeout=8000)
        rows = page.locator("#wx-wi-list .wx-wi")
        check("世界书清单真实读取 2 条", rows.count() == 2, rows.count())
        check("默认：基础任务不加载世界书", page.locator("#wx-wi-list .wx-wi.sel").count() == 0)
        page.click('[data-wx-act="wiTask:map"]')
        page.wait_for_timeout(300)
        check("默认：地图任务加载全部条目", page.locator("#wx-wi-list .wx-wi.sel").count() == 2)
        page.click('#wx-wi-list [data-wx-wi="1"]')
        page.wait_for_timeout(300)
        sel = page.evaluate("(WOA.diag().settings.worldbookByTask || {}).map")
        check("地图任务取消「矿洞守则」后只剩另一条", bool(sel) and sel.get("mode") == "pick" and sel.get("uids") == ["0"], sel)
        page.click('[data-wx-act="wiTask:daily"]')
        page.wait_for_timeout(250)
        page.click('[data-wx-act="wiMode:all"]')
        page.wait_for_timeout(300)
        page.click('#wx-wi-list [data-wx-wi="1"]')
        page.wait_for_timeout(300)
        dsel = page.evaluate("(WOA.diag().settings.worldbookByTask || {}).daily")
        check("基础任务改为自定义并同样排除该条", bool(dsel) and dsel.get("mode") == "pick" and dsel.get("uids") == ["0"], dsel)
        page.screenshot(path=str(SHOTS / "02_settings_input.png"))

        page.click('[data-wx-act="newPreset"]')
        page.wait_for_selector("#wx-api-url")
        page.fill("#wx-api-name", "建图接口")
        page.fill("#wx-api-url", "https://api.smoke.test/v1")
        page.fill("#wx-api-key", "sk-smoke")
        page.click("#wx-api-fetch")
        page.wait_for_selector("[data-wx-model]", timeout=8000)
        page.click('[data-wx-model="mock-model-b"]')
        check("拉取模型并回填", page.input_value("#wx-api-model") == "mock-model-b")
        page.screenshot(path=str(SHOTS / "03_api_modal.png"))
        page.locator(".wx-modal-foot .wx-btn.primary").click()
        page.wait_for_timeout(400)
        check("API 预设已保存", "建图接口" in page.inner_text("#wx-preset-list"))
        check("API 密钥不出现在明文界面", "sk-smoke" not in page.inner_text(".wx-panel"))

        page.evaluate("document.querySelectorAll('.wx-panel details').forEach(function(d){ d.open = true; })")
        page.wait_for_timeout(200)
        pid = page.evaluate("WOA.diag().settings.apiPresets[0].id")
        page.select_option("#wx-route-map", pid)       # 调用分配：地图任务 → 新预设
        page.wait_for_timeout(400)
        check("地图任务路由到新预设（基础任务仍走默认配置）", page.evaluate("WOA.diag().settings.taskRoutes.map") == pid and page.evaluate("WOA.diag().settings.taskRoutes.daily") == "", page.evaluate("JSON.stringify(WOA.diag().settings.taskRoutes)"))
        page.click('[data-wx-act="editRoute:map"]')     # 已路由：编辑按钮打开该预设
        page.wait_for_selector("#wx-api-url")
        check("已路由任务的「编辑」打开对应预设", page.input_value("#wx-api-name") == "建图接口")
        page.locator(".wx-modal-foot .wx-btn").first.click()
        check("预设已持久化", len(page.evaluate("WOA.diag().settings.apiPresets")) == 1)
        page.screenshot(path=str(SHOTS / "04_route.png"))

        print("\n[3] 地图页 · 两个页面切换（区域地图 / 导航地图）")
        page.click('[data-wx-tab="map"]')
        page.wait_for_timeout(500)
        check("两个页签都在", page.locator('#wx-ptabs [data-wx-page="region"]').count() == 1 and page.locator('#wx-ptabs [data-wx-page="nav"]').count() == 1)
        check("默认落在区域地图", page.locator('#wx-ptabs [data-wx-page="region"].on').count() == 1 and page.is_visible("#wx-region-view") and not page.is_visible("#wx-nav-view"))
        check("尚未定位时给出引导而非空白", "等待启程" in page.inner_text("#wx-region-view"), page.inner_text("#wx-region-view")[:200])
        page.click('#wx-ptabs [data-wx-page="nav"]')
        page.wait_for_timeout(300)
        check("不在封闭场所：导航地图只留一句话", page.is_visible("#wx-nav-view") and not page.is_visible("#wx-region-view") and "自由探索吧，在你需要时他就会存在。" in page.inner_text("#wx-nav-view"), page.inner_text("#wx-nav-view")[:200])
        check("不在封闭场所：标题行 / 星图 / 离开按钮都藏起来", not page.is_visible("#wx-closed-head") and not page.is_visible("#wx-starmap") and not page.is_visible("#wx-leave"))
        check("地图页不再有「完整结构」视图", page.locator('[data-wx-view="full"]').count() == 0)
        page.screenshot(path=str(SHOTS / "05_map_nav_empty.png"))
        page.click('#wx-ptabs [data-wx-page="region"]')
        page.wait_for_timeout(200)

        print("\n[4] 开放场景基础任务：位置上报 → 地点档案 → <场景信息> 注入到本轮用户消息之后")
        MOCK["daily"] = OPEN_RAW
        push_user(page, "我在镇上四处走走。", 1)
        page.evaluate("(function(){var d=document.createElement('div'); d.className='mes'; d.setAttribute('is_user','false'); document.getElementById('chat').appendChild(d);})()")
        run_interceptor(page, 10)
        daily = [c for c in api_calls if c["task"] == "daily"]
        print("    pipeline:", json.dumps(page.evaluate("WOA.diag().pipeline"), ensure_ascii=False)[:600])
        check("世界助手基础任务被调用 1 次", len(daily) == 1, [c["task"] for c in api_calls])
        if daily:
            d = daily[0]
            u = d["user"]
            check("输出规则：不强求 response_format（由提示词约束单一 JSON）", d["response_format"] is None, d["response_format"])
            check("没有 assistant 预填充", d["last_role"] != "assistant" and d["last_prefix"] != "{", (d["last_role"], d["last_prefix"]))
            check("<本轮用户输入> 单独给", "<本轮用户输入>" in u and "我在镇上四处走走。" in u.split("<本轮用户输入>")[1].split("</本轮用户输入>")[0])
            check("<前文剧情> 与 <本轮用户输入> 是两个数据块，前文不含本轮输入", "<前文剧情>" in u and "我在镇上四处走走。" not in u.split("<前文剧情>")[1].split("</前文剧情>")[0])
            check("完整地图只在插槽的 <地图与地点数据> 里（未建图时为 null）", '"full_map_structure":null' in (d["sys"]) and "<地图与地点数据>" in d["sys"])
            check("known_places 随地图数据给插件 AI", '"known_places":[]' in d["sys"])
            check("桥接协议不发给插件 AI", BRIDGE_MARK not in (d["sys"] + u))
            check("未勾选的世界书条目不发给插件 AI", "禁止携带明火" not in u and "灰岩镇地理志" in u)
        st = page.evaluate("WOA.getState().then(s=>JSON.stringify(s))")
        check("位置与附近地点已入地点档案", "灰桦岭" in st and "place_archive" in st and "晴 · 14℃" in st, st[:300])
        inj = last_user_mes(page)
        check("注入块已追加到最后一条用户消息之后", INJECT_MARK in inj and inj.index(INJECT_MARK) > inj.index("我在镇上四处走走"), inj[:200])
        check("玩家原话仍在注入块之前、未被改写", inj.startswith("我在镇上四处走走。"))
        check("开放场景用 <场景信息>：氛围 + 天气 + {方向}", "<场景信息>" in inj and "{氛围}" in inj and "晴 · 14℃" in inj and "{方向}" in inj and "西北:灰岩矿洞" in inj and "西:灰桦岭" in inj and "</场景信息>" in inj, inj[-400:])
        check("模型自己写的附近地点清单没有重复出现在 {方向} 之外", inj.count("灰桦岭") == 1, inj.count("灰桦岭"))
        inj_req = page.evaluate("window.__req.filter(function(m){return m.is_user;}).pop().mes")
        check("本次请求（coreChat）里也写了同一份",
              INJECT_MARK in inj_req and INJECT_MARK in inj and inj_req.split(INJECT_MARK)[-1] == inj.split(INJECT_MARK)[-1],
              inj_req[-300:])
        check("扩展提示位不承载场景素材", not page.evaluate("(window.__prompts.WOA_DIRECTOR||{}).value || ''"))
        check("顶部思考提示已收起", page.locator(".woa-thinking").count() == 0)
        tail = page.inner_text(".woa-tail") if page.locator(".woa-tail").count() else ""
        check("尾框：地名 + 天气 + 氛围，路牌来自地点档案", "灰岩镇" in tail and "晴 · 14℃" in tail and "暮色压下来" in tail and page.locator(".woa-tail .woa-sign").count() == 2, tail[:200])
        page.screenshot(path=str(SHOTS / "06_scene_injected.png"), full_page=False)

        print("\n[4b] TauriTavern 兜底：宿主不调 generate_interceptor，改由 chat_completion_prompt_ready 注入")
        MOCK["daily"] = OPEN_RAW
        push_user(page, "我在镇口看看来往的人。", 2)
        api_calls.clear()
        page.evaluate("""(function(){
            var req = [{role:'system', content:'mock system prompt'}, {role:'user', content:'我在镇口看看来往的人。'}];
            window.__promptReq = req;
            window.eventSource.emit('chat_completion_prompt_ready', { chat: req, dryRun: false });
        })()""")
        page.wait_for_timeout(2500)
        pr_daily = [c for c in api_calls if c["task"] == "daily"]
        check("兜底通道触发基础任务 1 次（宿主没调拦截器）", len(pr_daily) == 1, [c["task"] for c in api_calls])
        pr = page.evaluate("window.__promptReq")
        check("注入写进本次请求数组的最后一条 user",
              isinstance(pr, list) and INJECT_MARK in pr[-1]["content"]
              and pr[-1]["content"].startswith("我在镇口看看来往的人。"),
              (pr[-1]["content"][-300:] if isinstance(pr, list) and pr else pr))
        check("dryRun（宿主算 token）时不介入", page.evaluate("""(function(){
            var req = [{role:'user', content:'dry'}];
            window.__dryReq = req;
            window.eventSource.emit('chat_completion_prompt_ready', { chat: req, dryRun: true });
            return req[0].content;
        })()""") == "dry")

        print("\n[4c] 主通道：GENERATION_AFTER_COMMANDS（真实 ST 上唯一能卡住生成的钩子）")
        # 真实时序：点击发送 → ST 读输入框前 await 这个事件 → 我们跑基础任务并写回输入框
        MOCK["daily"] = OPEN_RAW
        page.evaluate("document.querySelector('#send_textarea').value = '我去市集打听消息。'")
        api_calls.clear()
        page.evaluate("window.eventSource.emit('GENERATION_AFTER_COMMANDS', 'normal', {}, false)")
        ac_daily = [c for c in api_calls if c["task"] == "daily"]
        check("主通道触发了基础任务 1 次", len(ac_daily) == 1, [c["task"] for c in api_calls])
        # mock emit 与 ST 一样逐个 await：emit 返回即可读到注入 = 证明发送真的被卡住了
        ta = page.evaluate("document.querySelector('#send_textarea').value")
        check("注入写回发送框：玩家原话在前、注入块在后", ta.startswith("我去市集打听消息。") and INJECT_MARK in ta, ta[-300:])
        check("发送框里注入块排在原话之后（§21.1 硬规则）", ta.find(INJECT_MARK) > ta.find("我去市集打听消息。"), ta[:200])
        # 模拟 ST 随后读走输入框并清空（4401/4402 行），再 push 进聊天记录
        page.evaluate("""(function(){
            var v = document.querySelector('#send_textarea').value;
            document.querySelector('#send_textarea').value = '';
            window.__lastSent = v;
        })()""")
        check("宿主读走的文本就是带注入的本轮请求", INJECT_MARK in page.evaluate("window.__lastSent"))
        check("本轮不再回落扩展提示位", not page.evaluate("(window.__prompts.WOA_DIRECTOR||{}).value || ''"))
        # 同一轮重复触发（连点 / 宿主重试）：不得再调一次插件 AI
        api_calls.clear()
        page.evaluate("document.querySelector('#send_textarea').value = '我去市集打听消息。'")
        page.evaluate("window.eventSource.emit('GENERATION_AFTER_COMMANDS', 'normal', {}, false)")
        page.wait_for_timeout(900)
        check("同一轮重复触发不重复调 API", len([c for c in api_calls if c["task"] == "daily"]) == 0, [c["task"] for c in api_calls])
        check("重复触发只补注入", INJECT_MARK in page.evaluate("document.querySelector('#send_textarea').value"))
        # dryRun（宿主算 token）与 regenerate 不介入
        page.evaluate("document.querySelector('#send_textarea').value = '重算 token 不该触发。'")
        api_calls.clear()
        page.evaluate("window.eventSource.emit('GENERATION_AFTER_COMMANDS', 'normal', {}, true)")
        page.evaluate("window.eventSource.emit('GENERATION_AFTER_COMMANDS', 'regenerate', {}, false)")
        page.wait_for_timeout(700)
        check("dryRun / regenerate 不介入", len([c for c in api_calls if c["task"] == "daily"]) == 0, [c["task"] for c in api_calls])
        check("dryRun 不改写发送框", page.evaluate("document.querySelector('#send_textarea').value") == "重算 token 不该触发。")
        page.evaluate("document.querySelector('#send_textarea').value = ''")

        print("\n[5] 区域地图：坐标链 / 内置底图 / 点位 / 地点列表 / 快捷出发")
        page.wait_for_timeout(500)
        page.click('[data-wx-tab="map"]')
        page.wait_for_timeout(800)
        check("标题显示当前地名", "灰岩镇" in page.inner_text("#wx-mode-title"), page.inner_text("#wx-mode-title"))
        caps = page.locator("#wx-caps .wx-cap")
        check("面包屑逐级：大区 → 地点", caps.count() == 2 and "阿斯塔利亚北部" in caps.nth(0).inner_text() and "灰岩镇" in caps.nth(1).inner_text(), caps.count())
        # v1.4.1 起：默认是内置示意底图（羊皮纸），不再默认拉真实地图——现代地名与西幻 / 修仙题材违和
        check("默认底图是内置羊皮纸", page.locator("#wx-art svg.bg").count() == 1 and page.locator("#wx-tiles .wx-tile").count() == 0,
              page.locator("#wx-art svg.bg").count())
        check("默认不发任何瓦片请求", len(tile_hits) == 0, tile_hits[:2])
        check("底图署名写「羊皮纸 · 示意底图」而不是 OSM",
              "羊皮纸" in page.inner_text("#wx-attr") and "OpenStreetMap" not in page.inner_text("#wx-attr"),
              page.inner_text("#wx-attr"))
        check("点位：当前所在 + 附近地点", page.locator("#wx-markers .wx-marker").count() == 3 and "当前所在" in page.inner_text("#wx-markers"), page.inner_text("#wx-markers")[:200])
        check("地点列表可点（带方位与简介）", page.locator("#wx-places .wx-place").count() == 2 and "西北" in page.inner_text("#wx-places") and "松林间的山岭" in page.inner_text("#wx-places"))
        page.screenshot(path=str(SHOTS / "07_region_map.png"), full_page=False)
        page.locator('#wx-places .wx-place', has_text="灰岩矿洞").first.click()
        page.wait_for_timeout(600)
        check("点地点 = 把行动句子填进输入框并发送", page.evaluate("document.querySelector('#send_textarea').value").startswith("我往西北走，前往灰岩矿洞"), page.evaluate("document.querySelector('#send_textarea').value"))
        page.evaluate("document.querySelector('#send_textarea').value = ''")

        print("\n[5b] 底图风格：水墨 / 联网真实地图 / 回到羊皮纸")
        page.click('[data-wx-tab="settings"]')
        page.wait_for_timeout(400)
        page.evaluate("document.querySelectorAll('details').forEach(function(d){ d.open = true; })")
        page.wait_for_timeout(200)
        page.click('[data-wx-act="rmapStyle:ink"]')
        page.wait_for_timeout(500)
        page.click('[data-wx-tab="map"]')
        page.wait_for_timeout(600)
        check("切到水墨：换成宣纸淡墨底图",
              page.evaluate("document.querySelector('#wx-art').innerHTML.indexOf('wxig') !== -1") and "水墨" in page.inner_text("#wx-attr"),
              page.inner_text("#wx-attr"))
        page.screenshot(path=str(SHOTS / "07b_ink.png"), full_page=False)

        page.click('[data-wx-tab="settings"]')
        page.wait_for_timeout(300)
        page.click('[data-wx-act="rmapStyle:online"]')
        page.wait_for_timeout(400)
        page.click('[data-wx-tab="map"]')
        page.wait_for_timeout(900)
        check("切到联网：真的去取瓦片并铺上", len(tile_hits) > 0 and page.locator("#wx-tiles .wx-tile").count() > 0,
              (len(tile_hits), page.locator("#wx-tiles .wx-tile").count()))
        check("联网时署名 OSM", "OpenStreetMap" in page.inner_text("#wx-attr"), page.inner_text("#wx-attr"))

        page.click('[data-wx-tab="settings"]')
        page.wait_for_timeout(300)
        page.click('[data-wx-act="rmapStyle:parchment"]')
        page.wait_for_timeout(400)
        page.click('[data-wx-tab="map"]')
        page.wait_for_timeout(600)
        check("切回羊皮纸后瓦片隐退", page.locator("#wx-tiles .wx-tile").count() == 0 and "羊皮纸" in page.inner_text("#wx-attr"),
              page.inner_text("#wx-attr"))

        print("\n[6] MAP_SIGNAL → 地图任务 → 导航地图立即呈现")
        page.click(".wx-x")
        page.wait_for_timeout(300)
        check("面板已关闭", not page.evaluate("document.querySelector('.wx-panel').classList.contains('open')"))
        api_calls.clear()
        page.evaluate("window.eventSource.emit('message_received', 1)")
        page.wait_for_function("document.querySelector('.wx-panel') && document.querySelector('.wx-panel').classList.contains('open')", timeout=15000)
        page.wait_for_timeout(800)
        map_calls = [c for c in api_calls if c["task"] == "map"]
        if IS_TT:
            check("TT：先走宿主代理通道", any(c.get("via") == "proxy" for c in api_calls), api_calls[:2])
        check("地图与空间探索任务被调用 1 次", len(map_calls) == 1, [c["task"] for c in api_calls])
        if map_calls:
            check("地图任务用的是路由预设的模型", map_calls[0]["model"] == "mock-model-b", map_calls[0]["model"])
            check("地图任务带路由预设的密钥", map_calls[0]["auth"] == "Bearer sk-smoke")
            check("地图任务输入含该轮正文（保留 MAP_SIGNAL 注释）", "冷风裹着铁锈味" in map_calls[0]["user"] and ("MAP_SIGNAL: " + LOCATION_KEY) in map_calls[0]["user"], map_calls[0]["user"][-200:])
            check("地图任务输入含已勾选的世界书条目", '<WI_ENTRY name="灰岩镇地理志">' in map_calls[0]["user"])
            check("未勾选的世界书条目不发给插件 AI", "禁止携带明火" not in map_calls[0]["user"])
        check("自动打开面板并切到地图页", page.evaluate("document.querySelector('.wx-tab.on').getAttribute('data-wx-tab')") == "map")
        check("进入封闭场所：自动切到导航地图", page.locator('#wx-ptabs [data-wx-page="nav"].on').count() == 1 and page.is_visible("#wx-nav-view") and not page.is_visible("#wx-region-view"))
        check("工作台状态 CLOSED", page.evaluate("WOA.getState().then(s=>s.scene_mode)") == "CLOSED")
        check("封闭地图已落盘", page.evaluate("WOA.getState().then(s=>s.current_map_key)") == LOCATION_KEY)
        check("导航地图标题行 / 星图 / 离开按钮都在", page.is_visible("#wx-closed-head") and page.is_visible("#wx-starmap") and page.is_visible("#wx-leave"))
        check("刚建图时戒备等级为初始值「平静」", "平静" in page.inner_text("#wx-closed-alert"), page.inner_text("#wx-closed-alert"))
        n_player = page.locator("#wx-starmap .wx-node").count()
        check("玩家视图：隐藏房间不渲染", n_player == 3, n_player)
        page.screenshot(path=str(SHOTS / "08_nav_closed.png"), full_page=False)
        page.locator('#wx-starmap [data-wx-node="node_3"]').first.click()
        page.wait_for_timeout(300)
        region = page.inner_text("#wx-region")
        check("玩家视图：未踏足房间不展开详情", "尚未踏足" in region and "穹顶裂隙" not in region, region[:120])
        check("地图页不显示完整结构（只在设置页）", "矿脉守卫头目" not in page.inner_text("#wx-nav-view"))

        print("\n[7] 进入封闭场所后：区域地图保留进入前的样子，进入的地点高亮")
        page.click('#wx-ptabs [data-wx-page="region"]')
        page.wait_for_timeout(400)
        check("手动切回区域地图后尊重玩家选择", page.is_visible("#wx-region-view") and not page.is_visible("#wx-nav-view"))
        check("仍是进入前这一级（灰岩镇）", "灰岩镇" in page.inner_text("#wx-mode-title") and "灰桦岭" in page.inner_text("#wx-places"), page.inner_text("#wx-mode-title"))
        check("进入的封闭场所作为点位出现并标「你在这里」", "灰岩矿洞" in page.inner_text("#wx-markers") and "你在这里" in page.inner_text("#wx-places") and "封闭中" in page.inner_text("#wx-mode-tag"), page.inner_text("#wx-places")[:300])
        page.screenshot(path=str(SHOTS / "09_region_in_facility.png"), full_page=False)

        print("\n[8] 封闭场景基础任务：完整地图给插件 AI → 单一 JSON → 简报注入")
        MOCK["daily"] = CLOSED_RAW
        page.click(".wx-x")
        page.wait_for_timeout(200)
        push_user(page, "我往东走，进主运矿巷道。", 2)
        run_interceptor(page, 11)
        daily = [c for c in api_calls if c["task"] == "daily"]
        print("    pipeline:", json.dumps(page.evaluate("WOA.diag().pipeline"), ensure_ascii=False)[:600])
        check("世界助手基础任务被调用 1 次", len(daily) == 1, [c["task"] for c in api_calls])
        if daily:
            d = daily[0]
            u = d["user"]
            s = d["sys"]
            check("插件 AI 看得到完整地图（含未踏足房间与未开启物件的真实内容）", '"full_map_structure":{"location_key"' in s and "铜币 12 枚、破损矿灯" in s and "守墓人密室" in s, s[-600:])
            check("地图数据在插槽的 <地图与地点数据> 里，九键齐全", all(k in s for k in ('"scene_mode":"CLOSED"', '"full_coordinate"', '"location_key"', '"facility_name"', '"parent_open_coordinate"', '"current_node_id":"node_1"', '"alert_level"', '"facility_index":[', '"known_places":[', '"full_map_structure"')), s[:200])
            check("不再发 story_timestamp", "story_timestamp" not in s)
            check("<本轮用户输入> 是这一轮的行动，前文剧情不含它", "我往东走，进主运矿巷道。" in u.split("<本轮用户输入>")[1].split("</本轮用户输入>")[0] and "我往东走，进主运矿巷道。" not in u.split("<前文剧情>")[1].split("</前文剧情>")[0])
            check("前文剧情剥掉了上一轮写进用户消息的 <场景信息>", INJECT_MARK not in u.split("<前文剧情>")[1].split("</前文剧情>")[0] and "我在镇上四处走走。" in u)
            check("桥接协议不发给插件 AI", BRIDGE_MARK not in (s + u))
        st = page.evaluate("WOA.getState().then(s=>JSON.stringify(s))")
        check("状态回写：房间 node_2、戒备升级", '"current_node_id":"node_2"' in st and '"alert_level":"局部骚动"' in st, st[:300])
        inj = last_user_mes(page)
        check("注入块已追加到最后一条用户消息之后", INJECT_MARK in inj and inj.index(INJECT_MARK) > inj.index("我往东走"), inj[:200])
        check("玩家原话仍在注入块之前、未被改写", inj.startswith("我往东走，进主运矿巷道。"))
        check("封闭场景用 <地图节点信息>：房间名 + 环境 + 花括号小节", "<地图节点信息>" in inj and "主运矿巷道" in inj and "轨枕浸水" in inj and "{敌对}" in inj and "{物件}" in inj and "</地图节点信息>" in inj)
        check("没有 {房间} 小节标题（v6.0：第一行直接是房间名）", "{房间}" not in inj)
        dirs = inj.split("{方向}")[1] if "{方向}" in inj else ""
        check("{方向} 由代码按真实地图补上", "{方向}" in inj and "塌方主采区" in dirs and "矿洞入口" in dirs and "来的方向" in dirs, inj[-400:])
        check("模型自己写的 {方向} 被丢弃，隐藏房间不出现", "东侧:守墓人密室" not in inj and "守墓人密室" not in inj, inj[-400:])
        check("未开启物件：模型偷写的内含物被丢掉，打码生效", "？？？[未搜寻/未开启]" in inj and "铜币" not in inj, inj)
        check("没有 {状态} 小节、没有 node_id", "{状态}" not in inj and "node_" not in inj.split("{方向}")[0])
        inj_req = page.evaluate("window.__req.filter(function(m){return m.is_user;}).pop().mes")
        check("本次请求（coreChat）里也写了同一份",
              INJECT_MARK in inj_req and INJECT_MARK in inj and inj_req.split(INJECT_MARK)[-1] == inj.split(INJECT_MARK)[-1],
              inj_req[-300:])
        check("扩展提示位不承载地图简报", not page.evaluate("(window.__prompts.WOA_DIRECTOR||{}).value || ''"))
        check("顶部思考提示已收起", page.locator(".woa-thinking").count() == 0)
        page.screenshot(path=str(SHOTS / "10_node_injected.png"), full_page=False)

        # 幂等：同一轮再触发（swipe / 重新生成），不重复调用、注入块不叠加
        api_calls.clear()
        page.evaluate("window.woaGenerateInterceptor(JSON.parse(JSON.stringify(window.chat)), 12, function(){}, 'normal')")
        page.wait_for_timeout(1800)
        inj2 = last_user_mes(page)
        check("同一轮重复触发不再次调用插件 AI", len([c for c in api_calls if c["task"] == "daily"]) == 0, [c["task"] for c in api_calls])
        check("注入块不叠加（只有一份）", inj2.count(INJECT_MARK) == 1, inj2.count(INJECT_MARK))

        print("\n[9] 桥接协议写入角色卡世界书（经宿主 saveWorldInfo，刷新宿主缓存）")
        page.click(".wx-entry")
        page.wait_for_timeout(300)
        page.click('[data-wx-tab="settings"]')
        page.wait_for_timeout(400)
        page.evaluate("document.querySelector('#grpInput').open = true")
        page.evaluate("window.__wi_saves.length = 0")
        page.click('[data-wx-act="reinject"]')
        page.wait_for_function("window.WOA.diag().bridgeMode === 'worldbook'", timeout=10000)
        page.wait_for_timeout(400)
        check("模式切换为世界书条目", page.evaluate("WOA.diag().bridgeMode") == "worldbook")
        saves = page.evaluate("window.__wi_saves")
        check("经宿主 saveWorldInfo 写入（写盘 + 刷新缓存），而不是只写文件", len(saves) == 1 and saves[0].get("immediate") is True, saves)
        hit = page.evaluate("""(function(){
          var all = window.__hostWI || {};
          for (var k of Object.keys(all)) { if (all[k].comment === %s) return all[k]; }
          return null; })()""" % json.dumps(BRIDGE_NAME))
        check("宿主世界书里出现桥接条目", hit is not None)
        if hit:
            check("条目为绿灯常驻 / 系统位置 / 深度 0", hit.get("constant") is True and hit.get("position") == 0 and hit.get("depth") == 0 and hit.get("disable") is False,
                  {k: hit.get(k) for k in ("constant", "position", "depth", "disable")})
            _c = hit.get("content", "")
            check("条目内容含 MAP_SIGNAL 规则与末行约束", "MAP_SIGNAL" in _c and "<!-- MAP_SIGNAL:" in _c and "最后一行" in _c)
            check("条目内容不含已撤回的坐标注入占位符", "<ENTRY_SIGNAL_COORDINATE>" not in hit.get("content", ""))
            check("条目 uid 是数字（字符串 uid 会被 ST 前端静默丢掉）", isinstance(hit.get("uid"), int), hit.get("uid"))
            check("条目带触发词，世界书面板搜「桥接」能命中",
                  isinstance(hit.get("key"), list) and "桥接" in hit.get("key"), hit.get("key"))
        check("原条目未被改动（零污染）", set((page.evaluate("Object.keys(window.__hostWI)") or [])) >= {"0", "1"})
        check("HTTP 保存接口未被调用（没有走只写文件的老路）", len(wi_edits) == 0, wi_edits)
        # 写入后下一轮：正文 AI 仍拿得到协议（在世界书里），且不会双份注入；插件 AI 不读它
        page.evaluate("window.chat.push({name:'Tester', is_user:false, mesid:3, mes:'<p>巷道深处传来滴水声。</p>'})")
        push_user(page, "我举起火折照亮巷道。", 4)
        api_calls.clear()
        page.evaluate("window.woaGenerateInterceptor(window.__req, 13, function(){}, 'normal')")
        page.wait_for_timeout(2500)
        d2 = [c for c in api_calls if c["task"] == "daily"]
        check("世界书模式下基础任务照常执行", len(d2) == 1, [c["task"] for c in api_calls])
        if d2:
            check("桥接条目虽已入世界书，但不发给插件 AI", "矿洞守则" not in d2[0]["user"] and BRIDGE_MARK not in (d2[0]["sys"] + d2[0]["user"]))
            hist = d2[0]["user"].split("<前文剧情>")[1].split("</前文剧情>")[0]
            check("聊天上下文剥掉了写进用户消息的旧注入块", INJECT_MARK not in hist and "{方向}" not in hist, hist[:600])
            check("聊天上下文里玩家原话仍在", "我往东走，进主运矿巷道。" in hist and "我举起火折照亮巷道。" in d2[0]["user"])
        check("世界书模式下扩展提示位被清空（无双份注入）", page.evaluate("(window.__prompts.WOA_BRIDGE||{}).value || ''") == "")
        # 宿主没有 saveWorldInfo（老版本）时：回落 HTTP 写文件，不崩、不丢条目
        page.evaluate("window.__hostHasSave = false")
        page.click('[data-wx-act="reinject"]')
        page.wait_for_timeout(1500)
        check("宿主无缓存刷新接口时回落 HTTP 写入", len(wi_edits) == 1, len(wi_edits))
        if wi_edits:
            e0 = wi_edits[0].get("data", {}).get("entries", {})
            check("回落路径仍完整写入桥接条目", any(v.get("comment") == BRIDGE_NAME and v.get("constant") is True for v in e0.values()))
        check("回落路径后模式仍为世界书", page.evaluate("WOA.diag().bridgeMode") == "worldbook")
        page.evaluate("window.__hostHasSave = true")
        page.screenshot(path=str(SHOTS / "11_bridge_worldbook.png"), full_page=False)

        print("\n[10] 离开封闭场景 → 存档 → 回到区域地图")
        MOCK["daily"] = LEAVE_RAW
        page.evaluate("window.chat.push({name:'Tester', is_user:false, mesid:5, mes:'<p>你循着来路走出矿洞。</p>'})")
        push_user(page, "我沿着来路走出矿洞。", 6)
        page.click('[data-wx-tab="map"]')
        page.wait_for_timeout(300)
        api_calls.clear()
        page.evaluate("window.woaGenerateInterceptor(window.__req, 14, function(){}, 'normal')")
        page.wait_for_function("WOA.getState().then(s=>s.scene_mode === 'OPEN')", timeout=15000)
        page.wait_for_timeout(800)
        check("离开后自动回到区域地图", page.is_visible("#wx-region-view") and not page.is_visible("#wx-nav-view"), page.evaluate("JSON.stringify({o: document.querySelector('#wx-region-view').hidden, c: document.querySelector('#wx-nav-view').hidden})"))
        page.click('#wx-ptabs [data-wx-page="nav"]')
        page.wait_for_timeout(300)
        check("离开后导航地图又只剩一句话", "自由探索吧" in page.inner_text("#wx-nav-view") and not page.is_visible("#wx-closed-head") and not page.is_visible("#wx-leave"))
        page.click('#wx-ptabs [data-wx-page="region"]')
        page.wait_for_timeout(300)
        known = page.evaluate("WOA.getState().then(s=>JSON.stringify(s))")
        check("封闭地图已收录（登记清单保留）", "knownFacilities" in known and "灰岩矿洞" in known, known[:300])
        inj3 = last_user_mes(page)
        check("离开那一轮的注入是 <场景信息>", "<场景信息>" in inj3 and "<地图节点信息>" not in inj3, inj3[-300:])
        check("区域地图：刚走出的矿洞在附近地点里（已建档）", "灰岩矿洞" in page.inner_text("#wx-places") and "当前所在" in page.inner_text("#wx-markers"), page.inner_text("#wx-places")[:300])
        page.screenshot(path=str(SHOTS / "12_back_open.png"))

        print("\n[11] 断链修复：本地无地图而叙事说在封闭场所 → 不改状态、提示补发信号 → 中途补建")
        before = page.evaluate("WOA.getState().then(s=>JSON.stringify(s))")
        MOCK["daily"] = BOOTSTRAP_RAW
        page.evaluate("window.chat.push({name:'Tester', is_user:false, mesid:7, mes:'<p>你不知怎么已经站在一间低矮的石室里。</p>'})")
        push_user(page, "我环顾四周。", 8)
        api_calls.clear()
        page.evaluate("window.woaGenerateInterceptor(window.__req, 15, function(){}, 'normal')")
        page.wait_for_timeout(2500)
        inj4 = last_user_mes(page)
        check("断链轮注入 <场景提示>（固定文案）", "<场景提示>" in inj4 and BOOT_NOTICE in inj4, inj4[-300:])
        after = page.evaluate("WOA.getState().then(s=>JSON.stringify(s))")
        check("断链轮不改任何场景状态（只记 bootstrap_pending）", '"scene_mode":"OPEN"' in after and '"bootstrap_pending":true' in after and json.loads(before)["full_coordinate"] == json.loads(after)["full_coordinate"], after[:300])
        check("断链轮没有把模型给的封闭补丁写进状态", '"current_node_id":null' in after)
        api_calls.clear()
        page.evaluate("window.chat.push({name:'Tester', is_user:false, mesid:9, mes:%s})" % json.dumps("<p>你在石室里站稳脚跟。</p>\n<!-- MAP_SIGNAL: " + LOCATION_KEY + "-守墓人旧居 -->"))
        page.wait_for_timeout(200)
        page.evaluate("window.eventSource.emit('message_received', 9)")
        page.wait_for_function("WOA.getState().then(s=>s.scene_mode === 'CLOSED')", timeout=15000)
        page.wait_for_timeout(600)
        mc = [c for c in api_calls if c["task"] == "map"]
        check("补发的信号触发地图任务（新场所，本地无存档）", len(mc) == 1, [c["task"] for c in api_calls])
        if mc:
            check("建图输入带「中途补建」标记", "BOOTSTRAP: MID_SESSION" in mc[0]["user"], mc[0]["user"][-300:])
        check("补建后进入封闭场所，待补建标记清零", page.evaluate("WOA.getState().then(s=>s.bootstrap_pending)") is False)
        page.wait_for_timeout(600)
        check("地图页切到导航地图", page.locator('#wx-ptabs [data-wx-page="nav"].on').count() == 1 and page.locator("#wx-starmap .wx-node").count() == 3)
        page.screenshot(path=str(SHOTS / "13_bootstrap_rebuilt.png"))

        print("\n[12] 收发全文 + 日志（真实记录，不再黑箱）")
        page.click('[data-wx-tab="settings"]')
        page.wait_for_timeout(400)
        cards = page.inner_text("#wx-taskcards")
        check("三张任务卡常驻（无需切换）", "世界助手基础任务" in cards and "地图与空间探索任务" in cards and "世界助手分析筛选任务" in cards)
        page.locator('[data-wx-act="viewTx:map:send"]').click()
        page.wait_for_timeout(300)
        tx = page.inner_text(".wx-modal .wx-tx-wrap")
        check("可查看地图任务发送全文（可读化）", "Plugin_Closed_Map_Generator_Tool" in tx, tx[:160])
        check("发送全文按消息分块（不是一坨 JSON）",
              page.locator(".wx-modal .wx-tx-msg").count() >= 2
              and page.locator(".wx-modal .wx-tx-sec").count() >= 1,
              (page.locator(".wx-modal .wx-tx-msg").count(), page.locator(".wx-modal .wx-tx-sec").count()))
        check("发送全文有标签分段（背景设定 / 地点数据）",
              "背景设定" in page.inner_text(".wx-modal .wx-tx-sum") or page.locator(".wx-modal .wx-tx-st").count() >= 1)
        page.screenshot(path=str(SHOTS / "14a_transcript_fmt.png"))
        page.locator(".wx-modal-foot .wx-btn").last.click()
        page.locator('[data-wx-act="viewTx:map:recv"]').click()
        page.wait_for_timeout(300)
        check("可查看地图任务接收全文", "灰岩矿洞" in page.inner_text(".wx-modal .wx-tx-wrap"))
        page.screenshot(path=str(SHOTS / "14_transcript.png"))
        page.locator(".wx-modal-foot .wx-btn").last.click()
        page.evaluate("document.querySelector('#grpData').open = true")
        page.click('[data-wx-act="showFullMap"]')
        page.wait_for_timeout(300)
        check("完整结构只在设置页「数据与诊断」可看（含未开启物件真实内容）", "铜币 12 枚" in page.inner_text(".wx-modal .wx-code") and "守墓人密室" in page.inner_text(".wx-modal .wx-code"))
        page.locator(".wx-modal-foot .wx-btn").last.click()

        # 运行状态：真机上玩家自查的那一屏，必须真的渲染出来（不能只是 try/catch 吞掉）
        page.evaluate("document.querySelectorAll('#grpData details').forEach(function(d){ d.open = true; })")
        page.wait_for_timeout(300)
        diag = page.inner_text("#wx-diag")
        check("运行状态：拦截器已注册", "拦截器" in diag and "已注册" in diag, diag[:300])
        check("运行状态：最近一次有结果与通道", "最近一次" in diag and ("通道" in diag or "拦截器" in diag), diag[:600])
        inj_line = next((l for l in diag.split("\n") if "注入长度" in l), "")
        inj_num = int(_re.search(r":\s*(\d+)", inj_line).group(1)) if _re.search(r":\s*(\d+)", inj_line) else 0
        check("运行状态：注入长度不为 0", inj_num > 0, inj_line)
        check("运行状态：桥接写在哪本世界书", "桥接生效" in diag and "smoke-world" in diag, [l for l in diag.split("\n") if "桥接" in l])
        hr = page.evaluate("(window.__extSettings.regex||[]).filter(function(x){return x.id==='woa-hide-injection'})[0] || null")
        check("隐藏注入块：已注册到宿主正则扩展", bool(hr), hr)
        check("隐藏注入块：只作用于显示（markdownOnly）且不碰发送",
              bool(hr) and hr.get("markdownOnly") is True and hr.get("promptOnly") is False
              and hr.get("replaceString") == "" and 1 in (hr.get("placement") or []), hr)
        check("隐藏规则是幂等的（只一条）",
              page.evaluate("(window.__extSettings.regex||[]).filter(function(x){return x.id==='woa-hide-injection'}).length") == 1)
        page.screenshot(path=str(SHOTS / "14b_diag.png"))

        print("\n[13] 刷新：引导不再弹，世界书模式恢复")
        page.evaluate("window.eventSource.emit('app_ready')")
        page.reload()
        page.wait_for_function("window.WOA && window.WOA.version === '2.15.0'", timeout=20000)
        page.wait_for_timeout(600)
        check("刷新后引导页不再弹出（只弹一次）", not page.is_visible(".wx-guide.show"))
        check("桥接模式从设置恢复", page.evaluate("WOA.diag().bridgeMode") == "worldbook")
        check("面板默认收起，入口仍在", page.is_visible(".wx-entry") and not page.evaluate("document.querySelector('.wx-panel').classList.contains('open')"))
        check("预设在刷新后仍在", len(page.evaluate("WOA.diag().settings.apiPresets")) == 1)
        check("地点档案在刷新后仍在", "灰桦岭" in page.evaluate("WOA.getState().then(s=>JSON.stringify(s))"))
        page.screenshot(path=str(SHOTS / "15_after_reload.png"))

        print("\n[13b] 快速模式：发送不调前置，正文落楼（MESSAGE_RECEIVED）触发维护")
        page.evaluate("document.querySelector('#wx-mode-fast').click()")
        page.wait_for_timeout(600)
        check("叙事节奏已切回快速", page.evaluate("WOA.diag().settings.narrativeMode") == "fast")

        MOCK["daily"] = OPEN_RAW
        api_calls.clear()
        page.evaluate("document.querySelector('#send_textarea').value = '我在镇上转了一圈。'")
        page.evaluate("window.eventSource.emit('GENERATION_AFTER_COMMANDS', 'normal', {}, false)")
        page.wait_for_timeout(600)
        ac = [c for c in api_calls if c["task"] == "daily"]
        check("快速模式：点发送不调前置插件 AI", len(ac) == 0, [c["task"] for c in api_calls])

        # 真实宿主顺序：message_received(messageId, type) → generation_ended。
        # v1.5.0 只挂了后者，TT 上不触发 → 地图永远不更新；v1.5.2 以前者为主触发。
        mid = page.evaluate("window.chat.length")
        page.evaluate("window.chat.push({name:'AI', is_user:false, mesid:%d, mes:'你转了一圈，街上没什么人。'})" % mid)
        page.evaluate("window.eventSource.emit('message_received', %d, 'normal')" % mid)
        page.wait_for_function("window.WOA.diag().pipeline.maintenance.lastOk !== null", timeout=15000)
        page.wait_for_timeout(300)
        print("    diag13b:", json.dumps(page.evaluate("WOA.diag().pipeline"), ensure_ascii=False)[:400])
        ac2 = [c for c in api_calls if c["task"] == "daily"]
        check("快速模式：MESSAGE_RECEIVED 触发维护 1 次", len(ac2) == 1, [c["task"] for c in api_calls])
        if ac2:
            u2 = ac2[0]["user"]
            check("维护任务带 <本轮正文>（叙事是维护的事实来源）",
                  "<本轮正文>" in u2 and "街上没什么人" in u2.split("<本轮正文>")[1].split("</本轮正文>")[0], u2[-200:])
            check("维护任务插槽是快速版（<封闭地图完整数据>）", "<封闭地图完整数据>" in ac2[0]["sys"])
        diag13b = page.evaluate("WOA.diag().pipeline")
        check("诊断：模式与最近一次维护结果", diag13b.get("mode") == "fast" and diag13b.get("maintenance", {}).get("lastOk") is True,
              json.dumps(diag13b, ensure_ascii=False)[:300])
        check("诊断：维护耗时已记录", isinstance(diag13b.get("maintenance", {}).get("lastDurationMs"), (int, float))
              and diag13b["maintenance"]["lastDurationMs"] >= 0)
        check("诊断：状态块每轮强制重写（已写 ≥ 2 次）",
              diag13b.get("stage", {}).get("writes", 0) >= 2, diag13b.get("stage"))

        # 兜底事件不得把同一段正文再维护一遍
        page.evaluate("window.eventSource.emit('generation_ended')")
        page.wait_for_timeout(700)
        ac3 = [c for c in api_calls if c["task"] == "daily"]
        check("GENERATION_ENDED 兜底不重复维护", len(ac3) == 1, [c["task"] for c in api_calls])
        check("诊断：暴露宿主内状态块（stage.hostSlot）",
              "hostSlot" in page.evaluate("JSON.stringify(WOA.diag().pipeline.stage)"))

        print("\n[13c] 手动维护 / 手动校准 / 状态块预览（当前仍在封闭场所内）")
        api_calls.clear()
        MOCK["daily"] = CLOSED_RAW
        mm = page.evaluate("WOA.maintain()")
        check("手动维护：封闭场景成功", mm.get("ok") is True, json.dumps(mm, ensure_ascii=False))
        check("手动维护：真的调了一次基础任务",
              len([c for c in api_calls if c["task"] == "daily"]) == 1, [c["task"] for c in api_calls])
        check("手动维护：诊断记录了最近一次结果",
              page.evaluate("WOA.diag().pipeline.maintenance.lastOk") is True)
        st = page.evaluate("WOA.stage()")
        check("状态块预览：封闭场景有内容",
              st.get("ok") is True and "<空间状态参考>" in (st.get("text") or ""), (st.get("message") or "")[:120])
        check("状态块预览：宿主内提示位真的存在",
              isinstance(st.get("hostSlot"), dict) and st["hostSlot"].get("length", 0) > 0,
              json.dumps(st.get("hostSlot"), ensure_ascii=False))
        check("状态块预览：落点是 IN_CHAT + depth 1",
              isinstance(st.get("hostSlot"), dict) and st["hostSlot"].get("position") == 1
              and st["hostSlot"].get("depth") == 1, json.dumps(st.get("hostSlot"), ensure_ascii=False))
        c = page.evaluate("WOA.calibrate()")
        check("手动校准：封闭场景给出正确提示",
              c.get("ok") is False and "封闭" in (c.get("message") or ""), json.dumps(c, ensure_ascii=False))
        page.evaluate("document.querySelectorAll('.wx-panel details').forEach(function(d){ d.open = true; })")
        page.wait_for_timeout(200)
        check("设置页有「手动校准 / 手动维护」入口",
              page.locator('[data-wx-act="calibrate"]').count() == 1
              and page.locator('[data-wx-act="maintain"]').count() == 1)
        check("设置页有「预览 / 重写状态块」入口",
              page.locator('[data-wx-act="viewStage"]').count() == 1
              and page.locator('[data-wx-act="rewriteStage"]').count() == 1)

        print("\n[14] teardown 清理")
        page.evaluate("WOA.teardown()")
        page.wait_for_timeout(300)
        check("入口按钮已移除", page.locator(".wx-entry").count() == 0)
        check("面板与遮罩已移除", page.locator(".wx-panel, .wx-panel-backdrop").count() == 0)
        check("全局拦截器已撤销", page.evaluate("typeof window.woaGenerateInterceptor") == "undefined")

        browser.close()
    srv.shutdown()

    real_errors = [e for e in console_errors if "404" not in e and "Failed to load resource" not in e]
    for l in console_errors:
        print("    console:", l[:240])
    check("无未捕获异常 / console.error", len(real_errors) == 0, real_errors[:3])

    failed = [r for r in results if not r[1]]
    print("\n" + "=" * 60)
    print(f"烟测 {len(results) - len(failed)}/{len(results)} 通过" + ("  ✓" if not failed else "  ✗"))
    for name, _, detail in failed:
        print("  -", name, "—", detail)
    (SHOTS / "report.json").write_text(json.dumps({"pass": len(results) - len(failed), "total": len(results),
                                                    "failed": [f[0] for f in failed], "results": results}, ensure_ascii=False, indent=2), encoding="utf-8")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
