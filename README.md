# sheep-get

[![release](https://img.shields.io/github/v/release/yu-echo/sheep-get?label=release)](https://github.com/yu-echo/sheep-get/releases)
[![platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-0078d4)](#)
[![node](https://img.shields.io/badge/Node-22%20built--in-339933)](https://nodejs.org/)

从微信 PC 版小游戏取出《羊了个羊》当前牌局 → 求解 → **自动点击通关**，或只给可点顺序做 3D/平面回放。

不抓包、不装证书、不改系统代理、不写进程内存。

![界面](docs/gui.png)

## 下载

去 [Releases](https://github.com/yu-echo/sheep-get/releases) 下 `sheep-get-v1.0.0.exe` —— 单文件 100MB，双击即用，
内嵌全部运行时（Node 22 + 调试器 + 求解器 + 脚本），**不需要本机装 Node.js**，也不需要额外下载任何组件。

> 文件名是英文的，下下来随便改成什么都行（比如「羊羊一键过关」）—— GitHub 附件名不认中文。
> 校验：`sha256 = d46a2d58 20a67ca9 5a9b4121 81a7ee99 8d6a474f eee51e8d 77e4c2d0 7f914ad8`

第一次启动解包到 **exe 同级的 `sheep-get\<版本号>\`**（约 240MB，只做一次）。**不需要本机装 Node.js**。
如果 exe 放在只读目录（Program Files 等），会自动改放 `%LOCALAPPDATA%\sheep-get\<版本号>\`，日志里会写一行。

| 按钮 | 作用 |
|---|---|
| 开始过关 | 一直过关：一关打完自动进下一关，没有轮数上限，点「停止」才停 |
| 停止 | 中断 |

点「开始」之后不用再管：出现点不动 / 掉出牌局 / 脚本异常，它会自己把小程序关掉重开接着打。

**通关收尾**：结算屏上先找「开心收下 / 领取」点掉，再关胜利弹窗、分享、返回地图 —— 不会把奖励弹窗连点糊过去。
每次通关顺手把整屏节点存档到 `sheep-get\<版本号>\app\work\win\`（exe 同级），日志里打一行「结算屏：…」。

**大世界是连闯的**：清完一副牌游戏会直接摆下一副（实测 18 张 → 318 张），中途没有任何结算屏。
所以「牌面变了」不算通关，只有出现「返回地图 / 分享」才算 —— 否则日志报「小关通过 → 直接进下一关」，接着打。

**卡关自动降级**：小牌局先跑快速搜索，大牌局直接上 SheepSolver 原生（3 组种子分波试，共 9 个随机搜索）→ 都不行才「放弃挑战」换一副新牌。
大世界每重开一次就重新洗牌，所以「这一局无解」不等于没救。

**顺序不能反**：先开本程序（起调试器），再进小游戏。Frida 注入只在小程序启动那一刻生效。

## 命令行怎么用

**顺序不能反**（Frida 注入只在小程序启动那一刻生效）：

1. 双击 `start-debugger.bat`，窗口别关
2. 再打开《羊了个羊》，进到关卡画面（大厅不算）
3. 双击 `auto.bat` → 自动求解并逐张点完

只想看思路不自动打，就双击 `run.bat`，然后在回放页里点「平面」单步走。

## 自动点击

- 走 CDP `Input.dispatchTouchEvent`，**不需要窗口在前台**，不抢鼠标，切出去干别的照样点
- 每点一张都回读游戏状态确认牌真的进了卡槽，没进就退避重试（最多 6 次）
- 卡槽出现三张同型时等消除动画播完再点下一张，不会误判塞满
- 实测：每日关 237 张 / 23 层，**237 次点击全中，69 秒通关**，`gameIsWin=true`

常用参数：

| 参数 | 作用 |
|---|---|
| `--reset` | 先重开本关拿干净局面（走本地缓存，不耗次数） |
| `--dry` | 只求解打印计划，不点击 |
| `--max=20` | 最多点 20 张 |
| `--props=remove:1` | 允许求解器用「移出」道具（目前只在求解层生效） |

## 出牌局但解不出？

游戏发牌不校验有解性 —— 318 张 / 7 槽这类大关，相当一部分发牌本身走不通。
程序会先在同一副牌上换 3 组种子重搜，还不行才换一副新牌（整轮从第 1 关重开）。

判据与现场见 `docs/诊断-点击卡死.md`（为什么不能信 `isGameOver` / `restCount`）。
通关了却没拿到大世界的奖励，见 `docs/诊断-通关无奖励.md`。

## 文件

| 文件 | 作用 |
|---|---|
| `start-debugger.bat` | 起 WMPFDebugger（Frida 注入 + CDP 代理 16200） |
| `auto.bat` | 一键全自动通关 |
| `run.bat` | 一键：取牌局 → 求解 → 开回放页（不自动点） |
| `start-server.bat` | 起本地回放服务（127.0.0.1:8099） |
| `autoclick.mjs` | 自动点击主程序 |
| `game.mjs` | 游戏桥：CDP 连接、局面快照、坐标换算、触摸、重开本关 |
| `ui-click.mjs` | 点游戏里的任意按钮：`--node=<节点名>` 或 `--text=<文字> --exact` |
| `click-test.mjs` | 单点校准工具：点一张牌验证坐标是否正确 |
| `cdp-grab.mjs` | 取牌局，写 `../sheepscope/web/data/live.json` |
| `solve-live.mjs` | 调求解器，结果写回同一个 json 供回放页播 |
| `probe/` | 一轮定位用的探针（坐标系、组件字段、事件链诊断） |
| `legacy/` | 早期内存扫描路线（微信 4.1.12 上失效，留作诊断） |

## 坐标怎么来的

游戏是 Cocos Creator 2.x，世界坐标原点在左下、y 向上，视口 750×1335.78、画布 408×727、dpr 1.5。换算：

```
cssX = wx * _scaleX / dpr
cssY = (winH - wy) * _scaleY / dpr
```

WMPF 的 webview 顶部有 44px 宿主区域，CDP 的 Input 坐标是宿主窗口坐标，比页面的 `clientY` 多这一截 —— 所以 `game.mjs` 每次开跑先打一枪 `touchStart + touchCancel` 在左上角空域读回显，把偏移算出来，不写死。

## 依赖

求解器、回放页来自 [`sheepscope`](https://github.com/linguo2625469/sheepscope)（克隆到 `../sheepscope`）。
调试器是 [`evi0s/WMPFDebugger`](https://github.com/evi0s/WMPFDebugger)（GPLv2，克隆到 `../WMPFDebugger`）。
方案与限制见 `docs/方案.md`。

## 自己打一个

```bash
# 1. 准备依赖（两个第三方仓放同级目录）
git clone https://github.com/linguo2625469/sheepscope   ../sheepscope
git clone https://github.com/evi0s/WMPFDebugger         ../WMPFDebugger
cd ../WMPFDebugger && npm i

# 2. 组装 payload（含自己要塞进去的 node.exe）
cp /path/to/node.exe pkg/payload/node/node.exe
node pkg/build-payload.mjs

# 3. 打 zip → 编译单文件
cd pkg && go run ./mkzip
cd gui && go build -tags embed -ldflags "-s -w -H windowsgui" -o ../release/羊羊一键过关.exe .

# 4. 校验（内嵌 zip 逐字节 + 脚本 sha256 + 关键断言）
node dev/verify-exe.mjs
```

## 许可

本仓库自有代码见 [LICENSE](LICENSE)（MIT）。

打出来的 exe 里内嵌了这些第三方组件，**分发 exe 等于一并分发它们**：

| 组件 | 许可 | 说明 |
|---|---|---|
| [WMPFDebugger](https://github.com/evi0s/WMPFDebugger) | GPLv2 | 未修改，源码见上方链接 |
| [sheepscope](https://github.com/linguo2625469/sheepscope) | 见上游 | 求解器与回放页 |
| Node.js | MIT | 官方 Windows 构建，未修改 |

仅供学习交流。游戏规则与数据归《羊了个羊》运营方所有，本项目不修改游戏客户端、不伪造请求。

