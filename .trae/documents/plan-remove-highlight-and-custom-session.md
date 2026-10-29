# 计划：去除番茄脸高光 + 每轮自定义总时长 + 宽限时间任意值

## 概要

三项改动，全部在 desktop 应用内（均已按您前面的选择确定方向）：

1. **去除高光**：删除 tomato.js 中 3 处脸颊高光白圆（cx=38, cy=46；透明度 0.35×2 + 0.15×1）。爆炸态等其他装饰不动
2. **每轮自定义总时长**：计时窗口 idle 态显示 chips（30/60/90/120/150）+ 自定义输入框（15-480 分钟），默认选中面板默认时长；开始时随 `start-work` 传入本轮值。面板"专注总时长"改名"默认专注时长"
3. **宽限时间任意值**：面板宽限行在 chips 后追加数字输入框（秒），与 chips 联动互斥

## 改动清单

### 1. `desktop/renderer/common/tomato.js`
删除 3 行高光 `<circle>`（L16 / L85 / L95）。四端（timer/mini/overlay/panel 图鉴）共用，一处生效。

### 2. 每轮自定义总时长

**`desktop/main/engine.js`**
- `startWork(totalMin)` 可选参数，钳制 15~480，缺省回落 `config.sessionTotal`
- 仅新轮回分支使用（grace 续接分支不动）

**`desktop/main/main.js`** L258
- `start-work` 转发 `payload.totalMin`

**`desktop/renderer/timer/timer.html`**
- 任务输入行下加"时长选择行"：chips + number 输入框；`idle`/`exploded` 态显示，`grace` 续接时隐藏（轮回延续不可改）
- idle 文案"共 N 分钟"跟随所选值
- 三个开始触发点（任务回车 / 计时区点击 / chip 快捷开始）统一带 `{ totalMin }`

**`desktop/renderer/common/mock.js`**：`start-work` 分支兼容 payload（防浏览器直开报错）

**`desktop/renderer/panel/panel.html`** L220
- "专注总时长" → "默认专注时长"，说明改为"新轮回的预设值，开始时可在计时窗口临时调整"

### 3. 宽限时间任意值

**`desktop/renderer/panel/panel.html`**
- `opsGrace` 行追加数字输入框（单位秒，placeholder"自定义"）
- 点 chips：高亮该档、清空输入框；输入值提交（回车/失焦）：chips 取消高亮
- 提交走现有 `set-config` 通道

**`desktop/main/engine.js` setConfig**
- grace 增加钳制 `5~300 秒`（防误输 0 或超大值；宽限倒计时进行中的修改只影响下一轮）

## 验证步骤

1. `cd desktop && npm test`：77 项回归全绿，新增 2 项（`startWork(45)` 生效且不改默认值、`startWork(600)` 钳到 480）
2. `npm start` 手测：选 120 分钟开始 → 预算正确；grace 续接时长行消失且预算延续；面板改默认值 → 下轮回预填；宽限输 45 秒生效；四端番茄脸无白块
3. 勾选 TODO.md 对应项，提交推送

## 备注

- 自定义总时长为每轮临时值，不持久化、不回写面板默认
- grace 钳制范围 5~300 秒为默认决策，如需其他范围执行时告知即可
