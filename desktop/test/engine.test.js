/* ============================================================
 * 引擎逻辑冒烟测试：node test/engine.test.js
 * 使用注入假时钟验证 PRD 核心规则：
 *  储备 1:0.3 入池 / 选择面板 / 宽限与爆炸 / 邪番茄繁衍与驱散
 *  进化升降级 / 暂停超时 / 储备过期与上限 / 波峰判定与 7 天门槛
 * ============================================================ */
'use strict';
const Engine = require('../main/engine');

let passed = 0, failed = 0;
function ok(cond, msg) {
  if (cond) { passed++; }
  else { failed++; console.error('  ✗ FAIL: ' + msg); }
}
function section(name) { console.log('■ ' + name); }

function makeEngine(demo) {
  const store = {
    _d: null,
    load() { return Engine && { config: { work: 25, break: 10, grace: 30, sound: true, theme: 'dark', demo: !!demo, dnd: false }, stats: { level: 1, consecutive: 0, reservePool: 0, reserveExpireAt: 0, evilCount: 0, evilSlots: [] }, daily: { date: '2026-10-15', completed: 0, exploded: 0 }, history: [], continueEvents: [], recentTasks: [] }; },
    save() {}, clear() {}
  };
  let t = 1000000000000;
  const eng = new Engine(store, () => t);
  eng._advance = ms => { t += ms; eng.tick(t); };
  eng._now = () => t;
  return eng;
}

/* ---------- 基础计时流 ---------- */
section('基础：开始专注 → 完成 → 选择面板');
{
  const e = makeEngine(false);
  e.setTask('写方案');
  e.startWork();
  ok(e.snapshot().phase === 'work', '进入工作态');
  e._advance(10 * 60000);
  ok(e.snapshot().phase === 'work' && e.snapshot().remainingMs === 15 * 60000, '10 分钟后剩 15 分钟');
  e._advance(15 * 60000 + 10);
  const s = e.snapshot();
  ok(s.phase === 'choice', '工作结束进入选择面板');
  ok(s.dailyCompleted === 1 && s.consecutive === 1, '完成数与连续数 +1');
  ok(e.data.recentTasks.includes('写方案'), '任务标签入最近列表');
  ok(e.data.continueEvents.length === 0, '尚未选择继续，无节律事件');
}

section('选择「继续」→ 二轮完成 → 储备 1:0.3 入池');
{
  const e = makeEngine(false);
  e.startWork();
  e._advance(25 * 60000 + 10);           // 第一轮
  e.continueWork();                       // 继续一轮
  ok(e.snapshot().phase === 'work', '继续后回到工作态');
  e._advance(25 * 60000 + 10);           // 第二轮完成
  const s = e.snapshot();
  ok(s.phase === 'choice', '第二轮完成仍在选择面板');
  ok(s.reservePool === 7.5, '两轮共 50 分钟 → (50-25)×0.3=7.5 分钟储备，实际 ' + s.reservePool);
  ok(e.data.continueEvents.length === 1 && e.data.continueEvents[0].task === '', '节律事件记录 1 次继续');
}

section('休息：基准 + 储备合并');
{
  const e = makeEngine(false);
  e.startWork();
  e._advance(25 * 60000 + 10);
  e.continueWork();
  e._advance(25 * 60000 + 10);
  e.beginBreak();                         // 应休 10 + 7.5 = 17.5 分钟
  const s = e.snapshot();
  ok(s.phase === 'break', '进入休息');
  ok(Math.abs(s.totalMs - 17.5 * 60000) < 5, '休息时长 17.5 分钟（10 基准 + 7.5 储备）');
  ok(s.reservePool === 0, '储备已随休息消耗清零');
}

section('宽限期与爆炸');
{
  const e = makeEngine(false);
  e.startWork();
  e._advance(25 * 60000 + 10);
  e.beginBreak();
  e._advance(10 * 60000 + 10);           // 休息结束 → 宽限 30s
  let s = e.snapshot();
  ok(s.phase === 'grace', '休息结束进入宽限期');
  e._advance(30 * 1000 + 10);
  s = e.snapshot();
  ok(s.phase === 'exploded', '宽限超时爆炸');
  ok(s.evilCount === 1 && s.evilSlots.length === 1, '爆炸即繁衍第一只邪番茄');
  ok(s.dailyExploded === 1, '今日爆炸 +1');
  ok(s.consecutive === 0, '爆炸清空连续完成');
  // 30 秒后再繁衍一只，直到上限 8
  e._advance(31 * 1000);
  ok(e.snapshot().evilCount === 2, '30 秒后第二只');
  for (let i = 0; i < 10; i++) e._advance(31 * 1000);
  ok(e.snapshot().evilCount === 8, '繁衍上限 8 只');
}

section('完成周期驱散邪番茄');
{
  const e = makeEngine(false);
  e.startWork();
  e._advance(25 * 60000 + 10);
  e.beginBreak();
  e._advance(10 * 60000 + 10);
  e._advance(30 * 1000 + 10);            // 爆炸
  e._advance(31 * 1000);                 // 第二只
  ok(e.snapshot().evilCount === 2, '两只邪番茄');
  e.startWork();
  ok(e.snapshot().evilCount === 2, '开工不驱散');
  e._advance(25 * 60000 + 10);
  ok(e.snapshot().evilCount === 1, '完成一轮驱散一只');
}

section('进化：2→L2 3→L3 5→L4 单日8周期→L5，爆炸降级');
{
  const e = makeEngine(false);
  e.data.stats.level = 1;
  for (let i = 0; i < 8; i++) {
    e.startWork();
    e._advance(25 * 60000 + 10);
    e.beginBreak();
    e.skipBreak();                        // 直接宽限
    e.startWork();                        // 宽限内开工，避免爆炸打断连续
    if (i === 1) ok(e.snapshot().level === 2, '连续 2 → L2 幼苗');
    if (i === 2) ok(e.snapshot().level === 3, '连续 3 → L3 成熟');
    if (i === 4) ok(e.snapshot().level === 4, '连续 5 → L4 发光体');
    if (i === 7) ok(e.snapshot().level === 5, '单日 8 周期且无爆炸 → L5 传说体');
  }
  // 引爆一次降级
  e._advance(25 * 60000 + 10);            // 第 9 轮完成
  e.beginBreak();
  e._advance(10 * 60000 + 10);
  e._advance(30 * 1000 + 10);
  ok(e.snapshot().level === 4, 'L5 爆炸降为 L4');
  ok(e.snapshot().phase === 'exploded', '爆炸态');
}

section('手动结束：第二轮 15 分钟处手动结束 → 按比例入池');
{
  const e = makeEngine(false);
  e.startWork();
  e._advance(25 * 60000 + 10);           // 第一轮完成
  e.continueWork();
  e._advance(15 * 60000);                // 第二轮进行到 15 分钟
  e.endRound();
  const s = e.snapshot();
  ok(s.phase === 'choice', '手动结束进入选择面板');
  ok(s.reservePool === 4.5, '(25+15-25)×0.3=4.5 分钟入池，实际 ' + s.reservePool);
  ok(s.dailyCompleted === 1, '手动结束轮不计完成数');
}

section('暂停超时：自动失效进休息');
{
  const e = makeEngine(false);
  e.startWork();
  e._advance(5 * 60000);
  e.pauseWork();
  ok(e.snapshot().phase === 'paused', '暂停态');
  e._advance(121 * 1000);                // 超过 2 分钟
  const s = e.snapshot();
  ok(s.phase === 'break', '暂停超时进入休息');
  ok(s.reservePool === 0, '未满基准不产生储备');
}

section('储备池上限 30 分钟');
{
  const e = makeEngine(false);
  e.rt.sessionWorkMs = (25 + 100) * 60000;  // 模拟会话 125 分钟
  e._bankSessionGain();
  ok(e.data.stats.reservePool === 30, '入池封顶 30 分钟，实际 ' + e.data.stats.reservePool);
}

section('储备过期：24 小时整池清零');
{
  const e = makeEngine(false);
  e.rt.sessionWorkMs = 50 * 60000;
  e._bankSessionGain();
  ok(e.data.stats.reservePool === 7.5, '先入池 7.5');
  e._advance(24 * 3600000 + 1000);
  ok(e.data.stats.reservePool === 0, '24 小时后过期清零');
}

section('日切：今日计数重置，连续保留');
{
  const e = makeEngine(false);
  e.startWork();
  e._advance(25 * 60000 + 10);
  e.data.daily.date = '2026-10-14';       // 模拟昨天
  e._advance(1000);
  const s = e.snapshot();
  ok(s.dailyCompleted === 0 && s.consecutive === 1, '日切清今日计数、保留连续');
}

section('波峰判定与 7 天门槛');
{
  const e = makeEngine(false);
  // 用真实本地时间构造：每天 10 点 4 次「继续」，14 点仅 1 天 1 次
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

section('演示加速：1 秒 = 1 分钟');
{
  const e = makeEngine(true);
  e.startWork();
  e._advance(10 * 1000);                  // 真实 10 秒
  const rem = e.snapshot().remainingMs;
  ok(Math.abs(rem - 15 * 60000) < 60000, '10 秒虚拟 10 分钟，剩约 15 分钟，实际 ' + rem);
  e._advance(16 * 1000);
  ok(e.snapshot().phase === 'choice', '26 秒（虚拟 26 分钟）完成一轮');
}

/* ---------- 汇总 ---------- */
console.log('\n========================================');
console.log('  通过 ' + passed + ' 项' + (failed ? '，失败 ' + failed + ' 项' : '，全部通过 ✔'));
console.log('========================================');
process.exit(failed ? 1 : 0);
