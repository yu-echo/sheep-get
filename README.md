# sheep-get

[![release](https://img.shields.io/github/v/release/yu-echo/sheep-get?label=release)](https://github.com/yu-echo/sheep-get/releases)
[![platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-0078d4)](#)
[![license](https://img.shields.io/badge/license-MIT-green)](LICENSE)

《羊了个羊》PC 版自动过关。点一下「开始」，剩下的它自己打。

不抓包、不装证书、不改系统代理、不写进程内存。

![界面](docs/gui.png)

## 下载

到 [Releases](https://github.com/yu-echo/sheep-get/releases) 下 `sheep-get-v1.0.0.exe`。单文件 100MB，**不用装 Node.js，不用装别的**。

```
sha256  d46a2d5820a67ca95a9b412181a7ee998d6a474feee51e8d77e4c2d07f914ad8
```

## 三步

1. 放到**可写**目录（别放 Program Files），双击
2. 首次会在旁边建 `sheep-get\<版本号>\` 解包约 240MB，十几秒；等状态栏显示「调试器就绪」
3. 打开微信里的《羊了个羊》→ 点「开始过关」

> **顺序不能反**：先开本程序，再进小游戏。注入只在启动那一刻生效。

## 管什么

- **无限连打** —— 一关打完自动进下一关，点「停止」才停
- **不抢鼠标** —— 走 CDP 触摸事件，窗口不用在前台，你干别的它照打
- **每步回读** —— 点完确认牌真进了卡槽，没进就退避重试，不会瞎点把槽塞爆
- **卡关换牌** —— 求解不通就判负重开，大世界每次重开都重新洗牌
- **自己收拾残局** —— 点不动 / 掉出牌局 / 脚本崩了，自动关掉小程序重开接着打

## 文档

| 想知道什么 | 看哪 |
|---|---|
| 实现细节、命令行参数、文件说明、自己构建 | [docs/细节.md](docs/细节.md) |
| 为什么不能信 `isGameOver` / `restCount` | [docs/诊断-点击卡死.md](docs/诊断-点击卡死.md) |
| 为什么通关了没奖励 | [docs/诊断-通关无奖励.md](docs/诊断-通关无奖励.md) |
| 整体方案与限制 | [docs/方案.md](docs/方案.md) |

## 许可

自有代码 MIT。exe 内嵌 [WMPFDebugger](https://github.com/evi0s/WMPFDebugger)（GPLv2，未修改）、
[sheepscope](https://github.com/linguo2625469/sheepscope) 求解器、Node.js 官方 Windows 构建。

仅供学习交流。
