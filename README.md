# 世界优化助手 · 单文件安装版 v1.0.1

这是「世界优化助手 · World Optimizer Assistant」的**运行时打包版**：全部逻辑（含 5 份提示词、宿主适配层、校验器、状态机、管线与 UI）已由 esbuild 内联进单个 `index.js`。仓库根目录**只需要 3 个文件**。

## 为什么提供这个版本

GitHub 网页端「解压 zip 后拖拽上传」很容易只带上解压目录里的**散文件**，而漏掉 `core/`、`ui/`、`prompts/` 三个子目录。此时扩展入口 `index.js` 的 8 条静态 `import './core/...'` / `'./ui/...'` 全部 404，TauriTavern 就会报：

```
TypeError: Failed to fetch dynamically imported module:
http://tauri.localhost/scripts/extensions/third-party/you/index.js
```

单文件版从根上消除这个风险：**没有任何相对静态 import**，怎么上传都不会漏依赖。

## 文件清单

| 文件 | 作用 |
| --- | --- |
| `manifest.json` | 扩展声明，`js: index.js`、`css: style.css`、版本 `1.0.1` |
| `index.js` | 完整运行时（约 164 KiB，已内联全部模块与提示词） |
| `style.css` | 尾框、小地图、设置面板样式 |

> 仓库里保留原有的 `LICENSE` / `README.md` / `CHANGELOG.md` 即可，不需要删除。

## 上传 / 更新步骤

1. 把上面 **3 个文件**上传（覆盖）到 Git 仓库**根目录**，即与 `manifest.json` 同级，**不要放进任何子文件夹**。
2. 提交并 `git push`。
3. **在 TT 里对该扩展执行「更新」，或删除后重新用仓库 URL 安装** —— 已安装扩展是安装那一刻的本地快照，只改 GitHub 不会自动生效。
4. 重启 TT，启用扩展，配置独立 API 后点「测试连接」。

> 仓库名决定扩展目录名，所以 URL 里的 `you` 是正常的，不用改。

## 验证是否生效

| 检查项 | 期望结果 |
| --- | --- |
| 扩展管理里的版本号 | `1.0.1` |
| 启动日志 | 不再出现 `Failed to fetch dynamically imported module` |
| 控制台执行 `WOA.diag()` | 返回宿主能力、存储后端、当前 scope |
| 设置面板 | 能打开、能保存设置、测试连接能给出明确失败分类 |

若仍报错，先在 TT 里**删除并重装**一次（清掉旧快照），并确认仓库根目录里 `index.js` 的大小约为 **164 KiB**（若只有 ~5 KiB，说明上传的是旧的多文件入口）。

## 与源码版的关系

多模块源码仍在 `world-optimizer-assistant/`：`core/`、`ui/`、`prompts/source/*.txt` 与 5 份编译产物、`tools/`（编译 / 自检 / 逻辑自测）、`docs/`。本目录是下列命令的产物，**逻辑与源码版完全一致**：

```bash
esbuild index.js --bundle --format=esm --target=es2019 --charset=utf8 --outfile=index.js
```

需要改提示词时，请修改源码版的 `prompts/source/*.txt`，依次运行 `python3 tools/patch_v21.py`、`python3 tools/build_prompts.py`，再重新打包。

## 兼容性

与源码版相同：官方 SillyTavern 1.18+/1.19+、TauriTavern 2.5.x（含 Android）。打包目标 `es2019` 已降级可选链 / 空值合并等语法；全程不使用 `@layer`、`:scope`、`CSS.escape`、`Array.at`、`Object.hasOwn`、`structuredClone` 等旧 WebView 受限 API。宿主能力仍由运行时探测 + 三级降级，无静态宿主 import。

## 许可

AGPL-3.0，与 SillyTavern / TauriTavern 同系列。修改并分发（含以网络服务形式提供）须遵守源码开放义务。
