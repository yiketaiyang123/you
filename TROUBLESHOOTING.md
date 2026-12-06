# 加载失败排障：`Failed to fetch dynamically imported module`

> ⚠ **本文记录的是 v1.0.1 那次加载失败（历史事件）**：文中的版本号 `1.0.1`、单文件版「约 164 KiB」、自检「8 项 / 15 项」均为当时的史实，保留不改。当前交付为 **v1.4.0**（提示词 v6.0）：单文件 `index.js` 约 **317 KiB**，自检 `verify.py` 全部通过 + `selftest.mjs` 66 项 + 无头浏览器烟测双模式（官方 ST 133 项 / TauriTavern 134 项）全绿。**排障结论与 A/B 操作方案仍然有效**；最新版本信息见 `world-optimizer-assistant_交付说明.md` 与 `woa-singlefile/README.md`。

> 报错：`TypeError: Failed to fetch dynamically imported module: http://tauri.localhost/scripts/extensions/third-party/you/index.js`
> 仓库：https://github.com/yiketaiyang123/you

## 结论

**是你上传操作的问题，不是代码层面的缺陷。**

代码本身没有被改动、也没有语法或逻辑错误；本地仓库的自检（8 项）与端到端逻辑自测（15 项）全部通过，打包后的运行时在模拟浏览器环境里能完整启动。问题出在：**解压后上传到 GitHub 时，只带上了根目录的散文件，`core/`、`ui/`、`prompts/` 三个子目录没有进仓库。**

## 证据

我拉取了仓库 `main` 分支的递归文件树，根目录只有 7 个文件：

| 仓库里实际有的 | 仓库里缺失的（必须存在） |
| --- | --- |
| `.gitignore` | `core/` — 7 个模块（宿主适配、存储、API 客户端、校验器、状态机、管线、世界书） |
| `CHANGELOG.md` | `ui/` — 2 个模块（设置面板、尾框与小地图） |
| `LICENSE` | `prompts/` — 5 个编译产物 + `index.js` + `source/*.txt` |
| `README.md` | 合计约 **20 个文件 / 3 个子目录** |
| `index.js` | |
| `manifest.json` | |
| `style.css` | |

而 `index.js` 开头有 8 条静态 ESM 导入：

```js
import { ... } from './core/st_adapter.js';
import * as storage from './core/storage_manager.js';
import { ... } from './ui/tail_and_minimap.js';
import { mountSettingsPanel } from './ui/settings_panel.js';
// ...共 8 条，最终展开成 36 条相对导入
```

`manifest.json` 的 `js: "index.js"` 是对的，TT 也确实拼出了正确 URL 并尝试加载；但模块图里第一个 `./core/st_adapter.js` 就返回 404，整个入口自然加载失败。

**为什么报错指向 `index.js` 而不是缺失的子模块？** 这是最容易误判的地方：Chromium 在动态 `import()` 的模块图里，任一子资源 404 都会把 Promise 的 reject 归因到**入口 specifier**，所以显示的是 `you/index.js`，看起来像「入口文件坏了」，实际是它的依赖没上传。TT 官方文档也确认 `/scripts/extensions/third-party/*` 支持 ESM 相对导入、未命中返回真正的 404（不回退 HTML）——所以这不是 TT 的兼容性问题。

> 顺带说明：URL 里的 `you` 是你的仓库名，TT 从 Git URL 安装时用它作为扩展目录名，属正常，不需要改名。

## 修复方案（推荐 A）

### A. 用单文件版覆盖上传（最省事，推荐）

已生成 `/workspace/woa-singlefile/`，只有 3 个文件：`manifest.json`、`index.js`（全部逻辑已内联，约 164 KiB）、`style.css`。

1. 把这 3 个文件覆盖上传到仓库**根目录**（与 `manifest.json` 同级，不要套子文件夹）。
2. 提交并 push。
3. **在 TT 里执行扩展「更新」或删除后重新安装** —— 已安装扩展是安装时的本地快照，只改 GitHub 不会自动生效。
4. 重启 → 启用 → 配置 API → 测试连接。

单文件版**没有任何相对静态 import**，以后无论网页拖拽、只传部分文件还是换用其他托管，都不会再触发这个错误。

### B. 保留多模块源码版（想看源码 / 改提示词时选这个）

需要把 `core/`、`ui/`、`prompts/` 三个子目录**连同目录结构**一起传上去。最稳的是用命令行而不是网页拖拽：

```bash
git clone https://github.com/yiketaiyang123/you.git
cd you
# 把解压出的 world-optimizer-assistant 里的「全部内容」复制到仓库根（注意 /. 会把隐藏文件也带上）
cp -r /path/to/world-optimizer-assistant/. .
git add -A
git commit -m "fix: 补齐扩展子目录"
git push
```

上传后在 GitHub 仓库页面确认根目录能看到 `core/`、`ui/`、`prompts/` 三个文件夹，再回 TT 更新扩展。

> GitHub 网页端上传时若只选中了解压目录里的文件、没有把子文件夹一起拖进去，子目录就不会进仓库 —— 这次就是这么漏的。

## 修复后验证清单

| 检查项 | 期望 |
| --- | --- |
| GitHub 仓库根目录 | 方案 A：`index.js` ≈ 164 KiB；方案 B：能看到 `core/`、`ui/`、`prompts/` |
| TT 扩展管理版本号 | `1.0.1` |
| 启动日志 | 无 `Failed to fetch dynamically imported module` |
| 控制台 `WOA.diag()` | 输出宿主类型、能力探测结果、存储后端、当前聊天 scope |

## 本次顺带做的两处加固

1. **版本号升到 `1.0.1`**：方便你在 TT 里一眼确认新版已生效（旧快照是 1.0.0）。
2. **设置面板表单读写加了空值保护**：冒烟测试暴露出「任一 DOM 节点缺失会让整个 `boot()` 中断」，现改为逐字段容错，单个节点不存在不再影响插件启动。这只提升健壮性，不改变功能。

所有验证已复跑通过：仓库自检 8/8、逻辑自测 15/15、bundle 语法检查、模拟 DOM 下 `boot()` 完整启动（`WOA.diag()` 与 `woaGenerateInterceptor` 均就绪）。
