/* ============================================================
 * 引擎逻辑冒烟测试：node test/engine.test.js
 * 经典番茄钟规则（2026-10 重构）：
 *  番茄固定 25 分钟 / 总时长语义（25+5 循环）/ 延长 1:1 入储备、隔天折半
 *  每 4 番茄长休息 / 收尾截断 / 选择面板超时自动收工
 *  宽限与爆炸 / 邪番茄繁衍与驱散 / 垃圾桶封锁（专注收集/休息放出/手动 5 分钟）/ 进化升降级 / 储备过期与上限 / 波峰判定
 * ============================================================ */
'use strict';
const Engine = require('../main/engine');

let passed = 0, failed = 0;
function ok(cond, msg) {
  if (cond) { passed++; }
  else { failed++; console.error('  ✗ FAIL: ' + msg); }
}
function section(name) { console.log('■ ' + name); }

const MIN = 60000;
function realToday() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function makeEngine(demo, extraConfig) {
  const store = {
    _d: null,
    load() {
      return {
        config: Object.assign({ work: 25, break: 5, longBreak: 30, grace: 30, sessionTotal: 90, sound: true, theme: 'dark', demo: !!demo, dnd: false }, extraConfig || {}),
        stats: { level: 1, consecutive: 0, reserveEntries: [], reserveExpireAt: 0, evilCount: 0, evilSlots: [] },
        daily: { date: realToday(), completed: 0, exploded: 0 },
        history: [], continueEvents: [], recentTasks: []
      };
    },
    save() {}, clear() {}
  };
  let t = 1000000000000;
  const eng = new Engine(store, () => t);
  eng._advance = ms => { t += ms; eng.tick(t); };
  eng._now = () => t;
  return eng;
}

/* ---------- 基础计时流 ---------- */
section('基础：开始专注 → 25 分钟番茄完成 → 选择面板');
{
  const e = makeEngine(false);
  e.setTask('写方案');
  e.startWork();
  ok(e.snapshot().phase === 'work', '进入工作态');
  e._advance(10 * MIN);
  ok(e.snapshot().phase === 'work' && e.snapshot().remainingMs === 15 * MIN, '10 分钟后剩 15 分钟');
  e._advance(15 * MIN + 10);
  const s = e.snapshot();
  ok(s.phase === 'choice', '番茄结束进入选择面板');
  ok(s.dailyCompleted === 1 && s.consecutive === 1, '完成数与连续数 +1');
  ok(s.sessionPomodoros === 1, '时段番茄数 = 1');
  ok(s.sessionRemainingMin === 65, '总时长 90 - 25 = 还剩 65 分钟，实际 ' + s.sessionRemainingMin);
  ok(e.data.recentTasks.includes('写方案'), '任务标签入最近列表');
  ok(e.data.continueEvents.length === 1 && e.data.continueEvents[0].task_label === '写方案', '番茄完成即记录节律事件');
}

section('自定义轮次时长：startWork(45) 本轮生效且不改默认');
{
  const e = makeEngine(false);             // 默认 sessionTotal 90
  e.startWork(45);
  ok(e.snapshot().sessionRemainingMin === 45, '本轮总时长 = 45 分钟');
  ok(e.data.config.sessionTotal === 90, '不修改面板默认时长');
  e._advance(25 * MIN + 10);               // 第 1 个番茄
  e.beginBreak();
  e._advance(5 * MIN + 10);                // 短休结束 → 宽限
  e.startWork();                           // 宽限续接：不重置本轮预算
  ok(e.snapshot().totalMs === 15 * MIN, '宽限续接不重置，末段番茄截断为 15 分钟');
  e._advance(15 * MIN + 10);
  ok(e.snapshot().phase === 'idle', '45 分钟用完回待命');
  e.startWork();                           // 新轮回无参 → 回落面板默认
  ok(e.snapshot().sessionRemainingMin === 90, '新轮回回落面板默认 90 分钟');
}

section('自定义轮次时长钳制：15 ~ 480 分钟');
{
  const e = makeEngine(false);
  e.startWork(600);
  ok(e.snapshot().sessionRemainingMin === 480, '600 超上限 → 钳制 480');
  e._advance(25 * MIN + 10);
  e.beginBreak();
  e._advance(5 * MIN + 10);
  e._advance(30 * 1000 + 10);              // 宽限超时 → 爆炸
  ok(e.snapshot().phase === 'exploded', '宽限超时爆炸');
  e.startWork(5);
  ok(e.snapshot().sessionRemainingMin === 15, '爆炸后重开：5 低于下限 → 钳制 15 分钟');
}

section('延长：不限时正计时，手动结束时 1:1 入储备且不计番茄');
{
  const e = makeEngine(false);
  e.startWork();
  e._advance(25 * MIN + 10);
  e.extendWork();
  e._advance(5 * MIN);                 // 正计时 5 分钟（不会自动结束）
  ok(e.snapshot().inExtension === true, '延长段正计时进行中');
  e.endRound();                        // 手动结束
  let s = e.snapshot();
  ok(s.phase === 'choice', '手动结束延长段回到选择面板');
  ok(s.reservePool === 5, '延长 5 分钟 → 1:1 入储备 5 分钟，实际 ' + s.reservePool);
  ok(s.dailyCompleted === 1 && s.sessionPomodoros === 1, '延长不计入番茄完成数');
  ok(e.data.continueEvents.length === 1, '节律事件仍只有 1 次（番茄完成）');
  // 再延长 7 分钟 → 累计 12
  e.extendWork();
  e._advance(7 * MIN);
  e.endRound();
  ok(e.snapshot().reservePool === 12, '再次延长累计储备 12 分钟');
}

section('收工休息：基准 5 分钟，储备不自动合并，休息中可追加');
{
  const e = makeEngine(false);
  e.startWork();
  e._advance(25 * MIN + 10);
  e.extendWork();
  e._advance(5 * MIN);
  e.endRound();                        // 储备 +5
  e.beginBreak();
  let s = e.snapshot();
  ok(s.phase === 'break' && s.breakKind === 'short', '进入短休息');
  ok(Math.abs(s.totalMs - 5 * MIN) < 5, '休息 = 基准 5 分钟（储备不自动合并）');
  ok(s.reservePool === 5, '储备保留待手动选用');
  e.useReserve(3);                     // 休息中追加 3 分钟
  s = e.snapshot();
  ok(Math.abs(s.totalMs - 8 * MIN) < 5, '追加后本次休息共 8 分钟');
  ok(s.reservePool === 2, '储备扣减剩 2 分钟，实际 ' + s.reservePool);
}

section('长休息：每连续 4 个番茄后 30 分钟');
{
  const e = makeEngine(false, { sessionTotal: 150 });
  e.startWork();
  for (let i = 1; i <= 3; i++) {
    e._advance(25 * MIN + 10);            // 番茄 i
    e.beginBreak();
    e._advance(5 * MIN + 10);              // 短休息结束 → 宽限
    ok(e.snapshot().phase === 'grace', '短休息结束进入宽限期（第 ' + i + ' 轮）');
    e.startWork();                          // 宽限内续接时段
  }
  e._advance(25 * MIN + 10);               // 第 4 个番茄
  let s = e.snapshot();
  ok(s.sessionPomodoros === 4 && s.nextBreakLong === true, '第 4 个番茄后预示长休息');
  e.beginBreak();
  s = e.snapshot();
  ok(s.breakKind === 'long', '进入长休息');
  ok(Math.abs(s.totalMs - 30 * MIN) < 5, '长休息时长 = 配置 30 分钟');
}

section('总时长语义：90 分钟 = (25 工作 + 5 休息) × 3');
{
  const e = makeEngine(false);             // sessionTotal 90
  e.startWork();
  for (let i = 1; i <= 2; i++) {
    e._advance(25 * MIN + 10);
    e.beginBreak();
    e._advance(5 * MIN + 10);
    e.startWork();                          // 宽限内续接
  }
  e._advance(25 * MIN + 10);               // 第 3 个番茄，剩 5 分钟
  e.beginBreak();
  e._advance(5 * MIN + 10);               // 最后一段休息结束
  const s = e.snapshot();
  ok(s.phase === 'idle', '计划时长用完 → 时段完成回到待命');
  ok(s.dailyCompleted === 3, '共完成 3 个番茄');
  ok(s.sessionRemainingMin === 0, '时段剩余 0');
}

section('收尾截断：不足一轮的番茄按剩余时长截断');
{
  const e = makeEngine(false, { sessionTotal: 80 });
  e.startWork();
  e._advance(25 * MIN + 10); e.beginBreak(); e._advance(5 * MIN + 10); e.startWork();
  e._advance(25 * MIN + 10); e.beginBreak(); e._advance(5 * MIN + 10); e.startWork();
  ok(e.snapshot().totalMs === 20 * MIN, '最后一个番茄截断为 20 分钟');
  e._advance(20 * MIN + 10);
  const s = e.snapshot();
  ok(s.phase === 'idle', '截断番茄结束 → 时段完成（无选择面板）');
  ok(s.dailyCompleted === 3, '截断番茄计入完成数');
  ok(e.data.continueEvents[2].minutes === 20, '节律事件记录实际 20 分钟');
}

section('延长跨天折半：当天 1:1，隔天 1:0.5');
{
  const e = makeEngine(false);
  e.startWork();
  e._advance(25 * MIN + 10);
  e.extendWork();
  e._advance(5 * MIN);
  e.endRound();
  ok(e.snapshot().reservePool === 5, '当天入池 5 分钟');
  e.rt.choiceDeadline = e._now() + 48 * 3600000; // 冻结选择超时（测试跨天折算本身）
  // 推进到第二天（未过 24 小时过期线）
  const d = new Date(e._now());
  d.setDate(d.getDate() + 1); d.setHours(1, 0, 0, 0);
  e._advance(d.getTime() - e._now());
  ok(e.snapshot().reservePool === 2.5, '隔天折半 5 → 2.5，实际 ' + e.snapshot().reservePool);
  e.beginBreak();
  ok(Math.abs(e.snapshot().totalMs - 5 * MIN) < 5, '休息基准 5 分钟（不自动合并）');
  e.useReserve(5);                     // 动用全部（折半后有效 2.5）
  ok(Math.abs(e.snapshot().totalMs - 7.5 * MIN) < 5, '追加折半储备 2.5 → 共 7.5 分钟');
}

section('储备过期：24 小时整池清零');
{
  const e = makeEngine(false);
  e.startWork();
  e._advance(25 * MIN + 10);
  e.extendWork();
  e._advance(5 * MIN);
  e.endRound();
  ok(e.snapshot().reservePool === 5, '先入池 5');
  e._advance(24 * 3600000 + 1000);
  ok(e.snapshot().reservePool === 0, '24 小时后过期清零');
}

section('延长正计时：每 30 分钟系统提醒，且不自动结束');
{
  const e = makeEngine(false);
  e.startWork();
  e._advance(25 * MIN + 10);
  let notes = [];
  e.on('notify', n => notes.push(n));
  e.extendWork();
  e._advance(29 * MIN);
  ok(notes.length === 0, '29 分钟不提醒');
  e._advance(1 * MIN + 10);
  ok(notes.length === 1 && /30 分钟/.test(notes[0].title), '30 分钟整点提醒一次');
  e._advance(30 * MIN);
  ok(notes.length === 2, '再 30 分钟第二次提醒');
  ok(e.snapshot().inExtension === true, '延长段永不自动结束');
  ok(Math.floor(e.snapshot().extElapsedMs / MIN) === 60, '正计时累计 60 分钟');
}

section('储备续休：休息结束后的宽限中动用储备');
{
  const e = makeEngine(false);
  e.startWork();
  e._advance(25 * MIN + 10);
  e.extendWork();
  e._advance(5 * MIN);
  e.endRound();                        // 储备 +5
  e.beginBreak();
  e._advance(5 * MIN + 10);            // 基准休息结束 → 宽限
  ok(e.snapshot().phase === 'grace', '休息结束进入宽限期');
  ok(e.snapshot().reservePool === 5, '储备仍在（不随休息自动消耗）');
  e.useReserve(4);                     // 宽限中续休
  let s = e.snapshot();
  ok(s.phase === 'break' && Math.abs(s.totalMs - 4 * MIN) < 5, '回到休息态续休 4 分钟');
  ok(s.reservePool === 1, '储备剩 1 分钟');
  e._advance(4 * MIN + 10);            // 续休结束
  s = e.snapshot();
  ok(s.phase === 'grace', '续休结束再回宽限（储备续休不消耗时段份额）');
  ok(s.sessionRemainingMin === 55, '时段剩余不受续休影响，实际 ' + s.sessionRemainingMin);
}

section('选择面板超时：60 秒未选择自动收工休息');
{
  const e = makeEngine(false);
  e.startWork();
  e._advance(25 * MIN + 10);
  ok(e.snapshot().phase === 'choice', '进入选择面板');
  e._advance(61 * 1000);
  const s = e.snapshot();
  ok(s.phase === 'break', '60 秒未选择 → 自动进入休息');
  ok(Math.abs(s.totalMs - 5 * MIN) < 5, '自动收工为 5 分钟短休息');
}

section('宽限期与爆炸');
{
  const e = makeEngine(false);
  e.startWork();
  e._advance(25 * MIN + 10);
  e.beginBreak();
  e._advance(5 * MIN + 10);               // 休息结束 → 宽限 30s
  let s = e.snapshot();
  ok(s.phase === 'grace', '休息结束进入宽限期');
  e._advance(30 * 1000 + 10);
  s = e.snapshot();
  ok(s.phase === 'exploded', '宽限超时爆炸');
  ok(s.evilCount === 1 && s.evilSlots.length === 1, '爆炸即繁衍第一只邪番茄');
  ok(s.dailyExploded === 1, '今日爆炸 +1');
  ok(s.consecutive === 0, '爆炸清空连续完成');
  e._advance(31 * 1000);
  ok(e.snapshot().evilCount === 2, '30 秒后第二只');
  for (let i = 0; i < 10; i++) e._advance(31 * 1000);
  ok(e.snapshot().evilCount === 8, '繁衍上限 8 只');
}

section('完成番茄驱散邪番茄');
{
  const e = makeEngine(false);
  e.startWork();
  e._advance(25 * MIN + 10);
  e.beginBreak();
  e._advance(5 * MIN + 10);
  e._advance(30 * 1000 + 10);              // 爆炸
  e._advance(31 * 1000);                   // 第二只
  ok(e.snapshot().evilCount === 2, '两只邪番茄');
  e.startWork();
  ok(e.snapshot().evilCount === 2, '开工不驱散');
  e._advance(25 * MIN + 10);
  ok(e.snapshot().evilCount === 1, '完成一个番茄驱散一只');
}

/* ---------- 垃圾桶封锁 ---------- */
function makePersistentEngine(demo) {
  const store = {
    _d: null,
    load() {
      return this._d ? JSON.parse(JSON.stringify(this._d)) : {
        config: { work: 25, break: 5, longBreak: 30, grace: 30, sessionTotal: 90, sound: true, theme: 'dark', demo: !!demo, dnd: false },
        stats: { level: 1, consecutive: 0, reserveEntries: [], reserveExpireAt: 0, evilCount: 0, evilSlots: [], trashSlots: [] },
        daily: { date: realToday(), completed: 0, exploded: 0 },
        history: [], continueEvents: [], recentTasks: []
      };
    },
    save(d) { this._d = JSON.parse(JSON.stringify(d)); },
    clear() { this._d = null; }
  };
  let t = 1000000000000;
  const eng = new Engine(store, () => t);
  eng._advance = ms => { t += ms; eng.tick(t); };
  eng._now = () => t;
  eng._store = store;
  return eng;
}

section('垃圾桶：专注开始自动收集，休息周期放出，桶内驱散同步清理');
{
  const e = makeEngine(false);
  e.startWork();
  e._advance(25 * MIN + 10);
  e.beginBreak();
  e._advance(5 * MIN + 10);
  e._advance(30 * 1000 + 10);              // 爆炸 → 1 只
  e._advance(31 * 1000);                   // 2 只
  let s = e.snapshot();
  ok(s.evilCount === 2 && s.trashCount === 0, '桌面 2 只，桶内 0');
  e.startWork();                           // 专注开始：自动收集
  s = e.snapshot();
  ok(s.trashCount === 2 && s.evilSlots.length === 2, '开工自动收集 2 只进桶');
  ok(s.trashSlots.every(t => t.releaseAt === 0), '自动收集封锁至下个休息周期（releaseAt=0）');
  e._advance(25 * MIN + 10);               // 完成番茄：驱散一只（桶内）
  s = e.snapshot();
  ok(s.evilCount === 1 && s.trashCount === 1, '桶内驱散一只，封锁记录同步清理，实际 ' + s.evilCount + '/' + s.trashCount);
  e.beginBreak();                          // 进入休息周期 → 放出
  s = e.snapshot();
  ok(s.trashCount === 0 && s.evilSlots.length === 1, '休息开始，桶内邪番茄全部放出');
}

section('垃圾桶：非专注拖入封锁 5 分钟，到期自动释放');
{
  const e = makeEngine(false);
  e.startWork();
  e._advance(25 * MIN + 10);
  e.beginBreak();
  e._advance(5 * MIN + 10);
  e._advance(30 * 1000 + 10);              // 爆炸 → 1 只（桌面）
  const slot = e.snapshot().evilSlots[0];
  ok(e.trashEvil(slot) === true, '拖入垃圾桶成功');
  let s = e.snapshot();
  ok(s.trashCount === 1, '桶内 1 只');
  ok(s.trashSlots[0].releaseAt > e._now(), '释放时间戳已设定');
  ok(e.trashEvil(99) === false, '无效 slot 拒绝');
  ok(e.trashEvil(slot) === false, '已在桶内拒绝重复封锁');
  e._advance(4.9 * MIN);
  ok(e.snapshot().trashCount === 1, '4.9 分钟未到期');
  e._advance(0.2 * MIN);
  s = e.snapshot();
  ok(s.trashCount === 0 && s.evilSlots.includes(slot), '5 分钟到期自动释放回桌面');
}

section('垃圾桶：休息期手动封锁，进专注后升级为封锁至休息（不再 5 分钟逃逸）');
{
  const e = makeEngine(false);
  e.startWork();
  e._advance(25 * MIN + 10);               // 番茄完成 → 选择
  e._advance(60 * 1000 + 10);              // 选择超时 → 收工休息
  e._advance(5 * MIN + 10);                // 休息结束 → 宽限
  e._advance(30 * 1000 + 10);              // 宽限超时 → 爆炸繁衍第 1 只
  e._advance(30 * 1000 + 10);              // 繁衍第 2 只
  e._advance(30 * 1000 + 10);              // 繁衍第 3 只
  e.startWork();                           // 专注自动收集 3 只（无限期封锁）
  ok(e.snapshot().trashCount === 3, '自动收集 3 只进桶');
  e._advance(25 * MIN + 10);               // 完成番茄 → 驱散 1 只，剩 2 只在桶
  e.beginBreak();                          // 进入休息：桶内放出回桌面
  let s = e.snapshot();
  ok(s.trashCount === 0 && s.evilSlots.length === 2, '休息期 2 只邪番茄在桌面');
  e._advance(1 * MIN);                     // 休息 1 分钟时拖入封锁
  const desk = s.evilSlots.slice();
  ok(desk.every(sl => e.trashEvil(sl) === true), '休息期拖入封锁 5 分钟');
  e._advance(4 * MIN + 10 * 1000);         // 休息自然结束 → 宽限（距封锁约 4 分 10 秒）
  ok(e.snapshot().phase === 'grace', '进入宽限期');
  e._advance(15 * 1000);                   // 距封锁 4 分 25 秒，原 5 分钟期限未到
  e.startWork();                           // 回到专注：限时封锁应升级为封锁至休息
  ok(e.snapshot().phase === 'work', '回到专注');
  e._advance(1 * MIN);                     // 越过原 5 分钟释放点（距封锁 5 分 25 秒）
  s = e.snapshot();
  ok(s.trashCount === 2 && s.trashSlots.every(t2 => t2.releaseAt === 0), '专注中原 5 分钟封锁不逃逸，已升级为封锁至休息');
  e._advance(25 * MIN + 10);               // 完成本番茄 → 驱散 1 只 → 选择
  e.beginBreak();                          // 进入休息 → 桶内最后 1 只放出
  s = e.snapshot();
  ok(s.trashCount === 0 && s.evilSlots.length === 1, '下个休息周期放出');
}

section('垃圾桶：演示模式封锁缩放为 5 秒');
{
  const e = makeEngine(true);
  e.startWork();
  e._advance(25 * MIN + 10);
  e.beginBreak();
  e._advance(5 * MIN + 10);
  e._advance(30 * 1000 + 10);              // 爆炸
  const slot = e.snapshot().evilSlots[0];
  e.trashEvil(slot);
  const ra = e.snapshot().trashSlots[0].releaseAt;
  ok(ra - e._now() === 5000, '演示模式封锁 5 秒（5min / 60 倍速）');
  e._advance(5200);
  ok(e.snapshot().trashCount === 0, '演示 5 秒后释放');
}

section('清除邪番茄：托盘放生全部（含桶内），不影响计时');
{
  const e = makeEngine(false);
  e.startWork();
  e._advance(25 * MIN + 10);
  e.beginBreak();
  e._advance(5 * MIN + 10);
  e._advance(30 * 1000 + 10);              // 爆炸 → 1 只
  e._advance(31 * 1000);                   // 2 只
  e.startWork();                           // 自动收集进桶
  ok(e.snapshot().trashCount === 2, '2 只在桶内');
  e.clearEvils();
  let s = e.snapshot();
  ok(s.evilCount === 0 && s.evilSlots.length === 0 && s.trashCount === 0, '清除后桌面与桶全空');
  ok(s.phase === 'work', '清除不影响当前计时');
  e.clearEvils();                          // 空清除 no-op
  ok(e.snapshot().evilCount === 0 && e.snapshot().phase === 'work', '无番茄时清除为 no-op');
}

section('垃圾桶：重启恢复，无限期封锁保留，过期封锁清理');
{
  // 无限期封锁（专注自动收集）重启后保留
  const e = makePersistentEngine(false);
  e.startWork();
  e._advance(25 * MIN + 10);
  e.beginBreak();
  e._advance(5 * MIN + 10);
  e._advance(30 * 1000 + 10);
  e._advance(31 * 1000);                   // 2 只
  e.startWork();                           // 自动收集
  ok(e.snapshot().trashCount === 2, '收集 2 只进桶');
  const t2 = e._now() + 10 * 1000;
  const e2 = new Engine(e._store, () => t2);
  e2.restore();
  ok(e2.snapshot().trashCount === 2, '重启后无限期封锁保留（等下个休息周期）');
  ok(e2.snapshot().phase === 'exploded', '重启恢复爆炸现场');
  // 过期的手动封锁重启后被清理
  const e3 = makePersistentEngine(false);
  e3.startWork();
  e3._advance(25 * MIN + 10);
  e3.beginBreak();
  e3._advance(5 * MIN + 10);
  e3._advance(30 * 1000 + 10);             // 1 只
  const slot3 = e3.snapshot().evilSlots[0];
  e3.trashEvil(slot3);
  const t3 = e3._now() + 6 * MIN;
  const e4 = new Engine(e3._store, () => t3);
  e4.restore();
  ok(e4.snapshot().trashCount === 0 && e4.snapshot().evilSlots.includes(slot3), '重启清理已过期的手动封锁');
}

section('进化：2→L2 3→L3 5→L4 单日8番茄→L5，爆炸降级');
{
  const e = makeEngine(false, { sessionTotal: 480 });
  e.data.stats.level = 1;
  for (let i = 0; i < 8; i++) {
    e.startWork();                          // 待命/宽限内开启（时段用完自动开新时段）
    e._advance(25 * MIN + 10);
    e.beginBreak();
    e.skipBreak();                          // 跳过休息 → 宽限（或时段完成待命）
    if (i === 1) ok(e.snapshot().level === 2, '连续 2 → L2 幼苗');
    if (i === 2) ok(e.snapshot().level === 3, '连续 3 → L3 成熟');
    if (i === 4) ok(e.snapshot().level === 4, '连续 5 → L4 发光体');
    if (i === 7) ok(e.snapshot().level === 5, '单日 8 番茄且无爆炸 → L5 传说体');
  }
  // 引爆一次降级
  e.startWork();
  e._advance(25 * MIN + 10);
  e.beginBreak();
  e._advance(5 * MIN + 10);
  e._advance(30 * 1000 + 10);
  ok(e.snapshot().level === 4, 'L5 爆炸降为 L4');
  ok(e.snapshot().phase === 'exploded', '爆炸态');
}

section('手动结束：番茄未满不计完成；延长段按实际时长入池');
{
  const e = makeEngine(false);
  e.startWork();
  e._advance(15 * MIN);
  e.endRound();
  let s = e.snapshot();
  ok(s.phase === 'choice', '手动结束进入选择面板');
  ok(s.reservePool === 0, '番茄未满 25 分钟不产生储备');
  ok(s.dailyCompleted === 0, '手动结束不计完成数');

  const e2 = makeEngine(false);
  e2.startWork();
  e2._advance(25 * MIN + 10);
  e2.extendWork();
  e2._advance(2 * MIN);                   // 延长段进行到 2 分钟手动结束
  e2.endRound();
  s = e2.snapshot();
  ok(s.reservePool === 2, '手动结束延长段按实际 2 分钟 1:1 入池，实际 ' + s.reservePool);
}

section('暂停超时：自动失效进休息');
{
  const e = makeEngine(false);
  e.startWork();
  e._advance(5 * MIN);
  e.pauseWork();
  ok(e.snapshot().phase === 'paused', '暂停态');
  e._advance(121 * 1000);                 // 超过 2 分钟
  const s = e.snapshot();
  ok(s.phase === 'break', '暂停超时进入休息');
  ok(s.reservePool === 0, '未满番茄不产生储备');
}

section('储备池上限 30 分钟');
{
  const e = makeEngine(false, { sessionTotal: 480 });
  e.startWork();
  e._advance(25 * MIN + 10);
  for (let i = 0; i < 7; i++) {
    e.extendWork();
    e._advance(5 * MIN);
    e.endRound();                      // 正计时：每轮手动结束后入池
  }
  ok(e.snapshot().reservePool === 30, '延长 7 次封顶 30 分钟，实际 ' + e.snapshot().reservePool);
}

section('旧数据迁移：work 归一 / 补全新配置 / 储备标量转条目');
{
  const store = {
    load() {
      return {
        config: { work: 45, break: 10, grace: 30, sound: true, theme: 'dark', demo: false, dnd: false },
        stats: { level: 1, consecutive: 0, reservePool: 7.5, reserveExpireAt: 0, evilCount: 0, evilSlots: [] },
        daily: { date: realToday(), completed: 0, exploded: 0 },
        history: [], continueEvents: [], recentTasks: []
      };
    },
    save() {}, clear() {}
  };
  let t = 1000000000000;
  const e = new Engine(store, () => t);
  ok(e.data.config.work === 25, '旧 work 45 → 固定 25');
  ok(e.data.config.break === 10, '已存的短休息时长保留');
  ok(e.data.config.sessionTotal === 90 && e.data.config.longBreak === 30, '补全 sessionTotal=90 / longBreak=30');
  ok(e.data.stats.reserveEntries.length === 1 && e.data.stats.reserveEntries[0].min === 7.5, '旧储备标量迁移为条目');
  ok(e.snapshot().reservePool === 7.5, '迁移后当天有效值 1:1 = 7.5');
}

section('日切：今日计数重置，连续保留');
{
  const e = makeEngine(false);
  e.startWork();
  e._advance(25 * MIN + 10);
  const y = new Date();
  y.setDate(y.getDate() - 1);
  e.data.daily.date = y.getFullYear() + '-' + String(y.getMonth() + 1).padStart(2, '0') + '-' + String(y.getDate()).padStart(2, '0');
  e._advance(1000);
  const s = e.snapshot();
  ok(s.dailyCompleted === 0 && s.consecutive === 1, '日切清今日计数、保留连续');
}

section('波峰判定与 7 天门槛');
{
  const e = makeEngine(false);
  const mk = (daysAgo, hour) => {
    const d = new Date(e._now());
    d.setDate(d.getDate() - daysAgo);
    d.setHours(hour, 0, 0, 0);
    return d.getTime();
  };
  for (let day = 1; day <= 8; day++) {
    for (let n = 0; n < 4; n++) e.data.continueEvents.push({ ts: mk(day, 10), minutes: 25, task: '' });
  }
  e.data.continueEvents.push({ ts: mk(2, 14), minutes: 25, task: '' });
  const p = e.computePeaks();
  ok(p.ready === true, '覆盖 7 个以上日期 → 波峰功能就绪');
  ok(p.peakHours.includes(10), '10 点被识别为波峰（高频 ≥ 1.5× 日均）');
  ok(!p.peakHours.includes(14), '14 点（1 次）低于 1.5× 日均不算波峰');
  e.data.continueEvents = [];
  ok(e.computePeaks().ready === false, '数据不足 7 天不就绪');
}

section('演示加速：1 秒 = 1 分钟，选择超时 10 秒');
{
  const e = makeEngine(true);
  e.startWork();
  e._advance(10 * 1000);
  const rem = e.snapshot().remainingMs;
  ok(Math.abs(rem - 15 * MIN) < MIN, '10 秒虚拟 10 分钟，剩约 15 分钟，实际 ' + rem);
  e._advance(16 * 1000);
  ok(e.snapshot().phase === 'choice', '26 秒（虚拟 26 分钟）完成一个番茄');
  e._advance(11 * 1000);
  ok(e.snapshot().phase === 'break', '演示 10 秒未选择 → 自动收工休息');
  // 演示下的延长
  const e2 = makeEngine(true);
  e2.startWork();
  e2._advance(26 * 1000);
  e2.extendWork();
  e2._advance(5 * 1000);
  ok(e2.snapshot().inExtension === true, '演示延长 5 秒（虚拟 5 分钟）正计时中，不自动结束');
  e2.endRound();
  ok(e2.snapshot().phase === 'choice' && e2.snapshot().reservePool === 5, '手动结束 → 储备 5');
}

section('提前结束休息：直接开启下一轮番茄（不进宽限警戒）');
{
  const e = makeEngine(false);
  e.startWork(90);
  e._advance(25 * MIN + 10);   // 第 1 个番茄完成 → choice
  e.beginBreak();
  ok(e.snapshot().phase === 'break', '进入休息');
  e._advance(2 * MIN);         // 休息进行 2 分钟后手动跳过
  e.skipBreak();
  const s = e.snapshot();
  ok(s.phase === 'work', '跳过休息直接进入下一轮专注（不进宽限）');
  ok(s.totalMs === 25 * MIN && s.remainingMs === 25 * MIN, '新一轮番茄 25 分钟');
  ok(s.sessionRemainingMin === 60, '90 - 25 完成 - 5 休息份额 = 60，实际 ' + s.sessionRemainingMin);
  ok(s.segmentKind !== 'extension', '新段为普通番茄段');
}

section('提前结束休息：时段余量不足 25 分钟则截断 / 用完则收工');
{
  const e = makeEngine(false);
  e.startWork(60);
  e._advance(25 * MIN + 10);
  e.beginBreak();
  e.skipBreak();               // 60 - 25 - 5 = 30 → 25 分钟番茄
  ok(e.snapshot().totalMs === 25 * MIN, '余量 30 → 新一轮 25 分钟');
  e._advance(25 * MIN + 10);   // 第 2 个番茄完成 → choice（余 5）
  e.beginBreak();
  e.skipBreak();               // 5 - 5 = 0 → 收工
  ok(e.snapshot().phase === 'idle', '余量用完 → 收工待命');
}

section('自然休息结束仍走宽限警戒（仅手动跳过才直通开工）');
{
  const e = makeEngine(false);
  e.startWork(90);
  e._advance(25 * MIN + 10);
  e.beginBreak();
  e._advance(5 * MIN + 10);
  ok(e.snapshot().phase === 'grace', '自然结束 → 宽限警戒');
}

section('剩余专注实时显示：进行中段同步扣减，延长段也占用余量');
{
  const e = makeEngine(false);
  e.startWork(90);
  e._advance(10 * MIN);
  ok(e.snapshot().sessionRemainingMs === 80 * MIN, '番茄进行中扣当前段 10 分钟，实际 ' + e.snapshot().sessionRemainingMs);
  e._advance(15 * MIN + 10);   // 番茄完成 → choice（剩 65）
  ok(e.snapshot().sessionRemainingMs === 65 * MIN, '番茄完成后剩 65');
  e.extendWork();
  e._advance(20 * MIN);        // 延长 20 分钟（正计时中）
  ok(e.snapshot().sessionRemainingMs === 45 * MIN, '延长中实时扣减 65-20=45，实际 ' + e.snapshot().sessionRemainingMs);
  e.endRound();                // 手动结束延长 → choice
  ok(e.snapshot().phase === 'choice' && e.snapshot().sessionRemainingMin === 45, '延长 20 分钟计入消耗');
  ok(e.data.stats.reserveEntries.length === 1, '延长收益入储备');
  e.beginBreak();
  e._advance(1 * MIN);
  ok(e.snapshot().sessionRemainingMs === 40 * MIN, '休息中显示扣除休息份额后余量 45-5=40');
}

/* ---------- 汇总 ---------- */
console.log('\n========================================');
console.log('  通过 ' + passed + ' 项' + (failed ? '，失败 ' + failed + ' 项' : '，全部通过 ✔'));
console.log('========================================');
process.exit(failed ? 1 : 0);
