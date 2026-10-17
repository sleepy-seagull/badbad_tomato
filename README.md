# badbad_tomato 🍅

> 为「波峰状态切换体质」设计的自适应番茄钟桌面应用 —— 工作如波峰般汹涌时，别让僵硬的计时器拦住你。

badbad_tomato 是一款运行于 Windows 桌面的番茄钟。它不强迫你在固定 25 分钟处停下，而是顺着你的状态节律流动：状态好就多干一会儿，多干的时间会自动折算成休息储备；状态断了，桌面上的邪番茄会替你记住。

## 核心机制

| 机制 | 说明 |
|------|------|
| **时间累计制** | 超出基准时长的工作按 `1 : 0.3` 折算入休息储备池（上限 30 分钟），完成周期时自由支配，24 小时未用过期清零 |
| **爆炸惩罚** | 暂停后须在宽限期内（15/30/60 秒可配置）回到工作，否则番茄爆炸：降级 + 桌面繁衍一只「邪番茄」（上限 8 只）；每完成一个完整周期驱散一只 |
| **番茄进化** | L1 种子 → L2 幼苗 → L3 成长 → L4 绽放 → L5 传说，按连续完成周期数升级（2/3/5 连续，L5 需单日 8 个且无爆炸），爆炸降 1 级 |
| **波峰节律学习** | 统计近 7 天各整点「继续工作」频率，≥ 日均 1.5 倍判定为波峰；连续使用 7 天后，会在波峰前 15 分钟轻推你一句"状态要来了" |

## 快速开始

```bash
cd desktop
npm install    # 国内镜像已配置在 .npmrc
npm start      # 启动应用
```

## 测试与打包

```bash
npm test       # 引擎单元测试（45 项：累计结算/爆炸繁衍/进化/波峰计算/状态恢复）
npm dist       # electron-builder 打包 Windows 便携版 exe
```

打包产物位于 `desktop/dist/`，单文件绿色便携，无需安装。

## 技术架构

```
Electron 主进程（权威引擎）
├── main/engine.js   纯 JS 状态机（UMD，可注入假时钟做单元测试）
├── main/store.js    JSON 持久化（userData 目录，防抖写入）
├── main/main.js     窗口管理 / 托盘 / 原生通知 / IPC 路由
└── preload/bridge.js  contextBridge 安全桥（不暴露 ipcRenderer）

渲染进程（4 个窗口，均通过 window.badbad 桥接）
├── renderer/timer    悬浮计时窗（拖动 / 计时环 / 选择面板）
├── renderer/mini     迷你窗（116×128）
├── renderer/overlay  邪番茄桌面覆盖层（全屏透明 + 点击穿透）
└── renderer/panel    数据面板（统计 / 图鉴 / 波峰图 / 设置）
```

- **单一事实源**：所有状态由主进程引擎计算，经 `badbad:state` 广播给各窗口，渲染层零业务逻辑
- **可测试性**：引擎支持注入假时钟、可在浏览器 Mock 桥接下独立运行（`renderer/common/mock.js`）
- **渲染层为原生 JS**：为直接复用已验证的 Web 原型逻辑（PRD 中的 React 技术栈迁移评估见飞书待办项池）

## 目录结构

```
├── product-manual.html      产品手册（PRD v0.1）
├── ui-style-guide.html      UI 风格指南（设计令牌 / 卡通线条风格）
├── prototype.html           可交互 Web 原型（单文件，浏览器直接打开）
└── desktop/                 Electron 桌面应用
    ├── main/                主进程（引擎 / 存储 / 窗口管理）
    ├── preload/             contextBridge 安全桥
    ├── renderer/            4 个窗口页面 + 公共资源（令牌 / 角色 SVG / 音效 / Mock）
    ├── test/                引擎单元测试 + 静态开发服务器
    ├── build/               应用图标
    └── tools/               图标生成脚本
```

## 数据说明

所有使用数据仅存储在本地（`%APPDATA%/badbad-tomato/`），不上传任何服务器。

## 版本

v0.1.0 —— 桌面首个可用版本：计时核心 / 储备池 / 爆炸惩罚 / 进化 / 波峰提醒 / 托盘与通知 / 数据面板。

## License

MIT
