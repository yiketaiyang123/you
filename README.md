# 世界优化助手 · 单文件安装版 v1.2.0

这是「世界优化助手 · World Optimizer Assistant」的**运行时打包版**：全部逻辑（5 份提示词、宿主适配层、校验器、状态机、管线、楼层回滚、顶部提示、整套新界面）已由 esbuild 内联进单个 `index.js`。仓库根目录**只需要 3 个文件**。

> 对应源码版本 **v1.2.0**、提示词 **v4.0**；交付仓库 `https://github.com/yiketaiyang123/you`。

## 为什么提供这个版本

GitHub 网页端「解压 zip 后拖拽上传」很容易只带上解压目录里的**散文件**，而漏掉 `core/`、`ui/`、`prompts/` 子目录。此时扩展入口 `index.js` 的静态 `import './core/...'` 全部 404，TauriTavern 就会报：

```
TypeError: Failed to fetch dynamically imported module:
http://tauri.localhost/scripts/extensions/third-party/you/index.js
```

单文件版从根上消除这个风险：**没有任何相对静态 import**，怎么上传都不会漏依赖。

## 文件清单

| 文件 | 作用 |
| --- | --- |
| `manifest.json` | 扩展声明，`js: index.js`、`css: style.css`、版本 **1.2.0**、`generate_interceptor: woaGenerateInterceptor` |
| `index.js` | 完整运行时（约 **290 KiB**，已内联全部模块与 v4.0 提示词） |
| `style.css` | 新界面（入口 / 面板 / 引导 / 设置 / 地图）、尾框、顶部思考提示样式（约 47 KiB） |

## 上传 / 更新步骤

1. 把上面 **3 个文件**上传（覆盖）到 Git 仓库**根目录**，即与 `manifest.json` 同级，**不要放进任何子文件夹**。
2. 提交并 `git push`。
3. **在 TT 里对该扩展执行「更新」，或删除后重新用仓库 URL 安装** —— 已安装扩展是安装那一刻的本地快照，只改 GitHub 不会自动生效。
4. 重启 TT，启用扩展。聊天输入框旁会出现一枚**地图按钮**；安装后第一次点开（或加载完成时）会弹出**引导页**。

## v1.2.0 怎么用

1. 引导页：勾选「地图与空间探索」→ 选「自动初始化」（去配 API）或「手动初始化」（去挑世界书条目）。引导只出现这一次。
2. 设置 → 连接与模型 → 新增 API：填接口地址、密钥，点【拉取模型】选一个（或手填）→ 保存。只建一个预设时所有任务默认沿用它。
3. 功能与数据输入：世界书条目默认全勾；取消的条目不会再发给插件 AI（不影响正文 AI）。想用世界书条目方式承载桥接协议，点【重新注入】。
4. 聊天里走进封闭场所 → 主 AI 在入口停笔发信号 → 插件自动建图，面板打开并切到地图页；「玩家所见 / 完整结构」可切换查看。
5. 想看插件到底发了什么、收了什么：设置 → 数据与诊断，三张任务卡常驻。

## 验证是否生效

| 检查项 | 期望结果 |
| --- | --- |
| 扩展管理里的版本号 | `1.2.0` |
| 启动日志 | 出现 `[WOA] 启动完成（v1.2.0）` |
| 界面 | 输入框旁有地图按钮；点开是「地图 / 设置」两页抽屉，而不是旧的扁平表单 |
| 控制台 `WOA.diag()` | 含 `bridgeMode`、`ui: "wx-shell"`、`initialized`、宿主能力、存储后端 |
| 控制台 `WOA.teardown()` | 入口按钮、面板、引导页、拦截器全部移除 |
| 仓库根目录 `index.js` 大小 | 约 **290 KiB**（若只有 ~5 KiB，说明上传的是多文件版入口，会缺依赖） |

若仍报错，先在 TT 里**删除并重装**一次（清掉旧快照），再确认上述 3 个文件都在**根目录**。

## 与源码版的关系

多模块源码在 `world-optimizer-assistant/`。本目录是下列命令的产物，**逻辑与源码版完全一致**：

```bash
cd world-optimizer-assistant
esbuild index.js --bundle --format=esm --target=es2019 --charset=utf8 \
  --outfile=../woa-singlefile/index.js
cp style.css manifest.json ../woa-singlefile/
```
