/* ============================================================
 * badbad_tomato 核心引擎（纯逻辑，无 Electron 依赖）
 * 移植自 prototype.html 已验证的状态机，按 PRD 审查结论统一规则：
 *  - 手动结束 / 暂停超时：已完成的「继续」轮次超额按 1:0.3 入池
 *  - 储备过期：自最后一笔积累起 24h（演示模式 2 分钟），整池清零
 *  - 连续完成跨天累计；波峰判定 >= 日均 1.5 倍（24 桶均值）
 * phase: idle | work | paused | choice | break | grace | exploded
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Engine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const LEVEL_NAMES = ['', '种子', '幼苗', '成熟', '发光体', '传说体'];
  const RESERVE_CAP = 30;          // 储备池上限（分钟）
  const RESERVE_RATIO = 0.3;       // 1:0.3 累计比例
  const EVIL_MAX = 8;              // 邪番茄繁衍上限
  const HISTORY_CAP = 2000;
  const EVENTS_CAP = 500;

  function todayStr(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  const r1 = x => Math.round(x * 10) / 10; // 保留 1 位小数

  class Engine {
    /* store: {load()->data, save(data), clear()}；now(): 毫秒时间戳（可注入假时钟） */
    constructor(store, now) {
      this.now = now || (() => Date.now());
      this.store = store;
      this.data = store.load();
      this._listeners = {};
      // 运行时状态（不持久化）
      this.rt = {
        phase: 'idle',
        remainingMs: (this.data.config.work || 25) * 60000,
        totalMs: (this.data.config.work || 25) * 60000,
        sessionWorkMs: 0,     // 本次会话累计工作毫秒（跨「继续」）
        sessionBanked: 0,     // 已入池的储备（分钟）
        taskLabel: '',
        lastTick: this.now(),
        pauseDeadline: 0,
        nextSpawnAt: 0,
        rev: 0,
        notifiedChoice: false
      };
      this._rolloverIfNeeded();
    }

    /* ---------- 事件系统 ---------- */
    on(ev, fn) { (this._listeners[ev] = this._listeners[ev] || []).push(fn); return this; }
    emit(ev, arg) { (this._listeners[ev] || []).forEach(fn => fn(arg)); }
    _bump() { this.rt.rev++; }
    _state() { this.emit('state', this.snapshot()); }
    _ui(type, extra) { this.emit('ui', Object.assign({ type }, extra || {})); }
    _notify(title, body) { this.emit('notify', { title, body }); }
    _save() { this.store.save(this.data); }

    /* ---------- 快照（渲染层唯一数据源） ---------- */
    snapshot() {
      return {
        phase: this.rt.phase,
        remainingMs: Math.max(0, Math.round(this.rt.remainingMs)),
        totalMs: this.rt.totalMs,
        sessionWorkMin: r1(this.rt.sessionWorkMs / 60000),
        taskLabel: this.rt.taskLabel,
        level: this.data.stats.level,
        levelName: LEVEL_NAMES[this.data.stats.level],
        consecutive: this.data.stats.consecutive,
        evilCount: this.data.stats.evilCount,
        evilSlots: this.data.stats.evilSlots.slice(),
        reservePool: this.data.stats.reservePool,
        reserveExpireAt: this.data.stats.reserveExpireAt,
        dailyCompleted: this.data.daily.completed,
        dailyExploded: this.data.daily.exploded,
        config: Object.assign({}, this.data.config),
        recentTasks: this.data.recentTasks.slice(),
        rev: this.rt.rev,
        version: 1
      };
    }

    getPanelData() {
      return {
        history: this.data.history.slice(-200),
        continueEvents: this.data.continueEvents.slice(-EVENTS_CAP),
        recentTasks: this.data.recentTasks.slice(),
        stats: Object.assign({}, this.data.stats),
        daily: Object.assign({}, this.data.daily),
        config: Object.assign({}, this.data.config),
        rev: this.rt.rev
      };
    }

    /* ---------- 心跳（主进程 250ms 调一次；now 可为注入时钟） ---------- */
    tick(now) {
      now = now || this.now();
      const dt = Math.max(0, now - this.rt.lastTick);
      this.rt.lastTick = now;
      const scale = this.data.config.demo ? 60 : 1;
      const st = this.rt;

      if (st.phase === 'work' || st.phase === 'break') {
        st.remainingMs -= dt * scale;
        this._state();
        if (st.remainingMs <= 0) {
          st.remainingMs = 0;
          if (st.phase === 'work') this._onWorkSegmentEnd(true);
          else this._onBreakComplete();
        }
      } else if (st.phase === 'grace') {
        st.remainingMs -= dt * scale;
        this._state();
        if (st.remainingMs <= 0) this._triggerExplosion();
      } else if (st.phase === 'paused') {
        if (now >= st.pauseDeadline) this._failPaused();
      }

      // 邪番茄繁衍（真实间隔 30s，演示 0.5s）
      if (st.phase === 'exploded' && now >= st.nextSpawnAt && !this.data.config.dnd) {
        this._spawnEvil();
      }
      // 储备过期
      if (this.data.stats.reservePool > 0 && this.data.stats.reserveExpireAt && now >= this.data.stats.reserveExpireAt) {
        this.data.stats.reservePool = 0;
        this.data.stats.reserveExpireAt = 0;
        this._ui('toast', { msg: '休息储备已过期（鼓励当日积累当日使用）', kind: 'warn' });
        this._state(); this._save();
      }
      // 波峰提醒
      if (st.nextPeakReminderAt && now >= st.nextPeakReminderAt) {
        st.nextPeakReminderAt = 0;
        const ranges = this.computePeaks().ranges;
        if (ranges.length) {
          this._notify('你的高产时段快到了', ranges.map(r => r[0] + ':00-' + r[1] + ':00').join('、') + ' 是你的波峰时段，准备好进入冲刺了吗？');
        }
      }
      this._rolloverIfNeeded();
    }

    /* ---------- 日切 ---------- */
    _rolloverIfNeeded() {
      const t = todayStr();
      if (this.data.daily.date !== t) {
        this.data.daily = { date: t, completed: 0, exploded: 0 };
        this._bump(); this._state(); this._save();
      }
    }

    /* ---------- 用户动作 ---------- */
    setTask(label) {
      this.rt.taskLabel = String(label || '').trim().slice(0, 12);
    }

    startWork() {
      const st = this.rt;
      if (!['idle', 'grace', 'exploded'].includes(st.phase)) return;
      this._rolloverIfNeeded();
      if (st.taskLabel && !this.data.recentTasks.includes(st.taskLabel)) {
        this.data.recentTasks.unshift(st.taskLabel);
        this.data.recentTasks = this.data.recentTasks.slice(0, 6);
        this._bump();
      }
      st.phase = 'work';
      st.totalMs = this.data.config.work * 60000;
      st.remainingMs = st.totalMs;
      if (st.sessionWorkMs === 0) st.sessionBanked = 0;
      st.notifiedChoice = false;
      this._ui('sound', { name: 'start' });
      this._state(); this._save();
      if (this.data.stats.evilCount > 0) {
        this._ui('toast', { msg: '带着 ' + this.data.stats.evilCount + ' 只邪番茄作战，完成周期可驱散一只', kind: 'warn', dur: 3600 });
      }
    }

    pauseWork() {
      const st = this.rt;
      if (st.phase !== 'work') return;
      st.phase = 'paused';
      st.pauseDeadline = this.now() + (this.data.config.demo ? 20000 : 120000);
      this._ui('toast', { msg: '已暂停 · ' + (this.data.config.demo ? '20 秒' : '2 分钟') + '内未继续将自动失效', kind: 'warn' });
      this._state();
    }

    resumeWork() {
      if (this.rt.phase !== 'paused') return;
      this.rt.phase = 'work';
      this._state();
    }

    /* 手动结束本轮（工作中/暂停中） */
    endRound() {
      const st = this.rt;
      if (st.phase === 'paused') st.phase = 'work'; // 统一按工作中手动结束处理
      if (st.phase !== 'work') return;
      this._onWorkSegmentEnd(false);
    }

    /* 休息中提前结束 → 直接进入宽限期 */
    skipBreak() {
      if (this.rt.phase !== 'break') return;
      this._enterGrace();
    }

    continueWork() {
      const st = this.rt;
      if (st.phase !== 'choice') return;
      // 波峰节律数据源：记录实际会话分钟与任务标签（PRD 数据表口径）
      this.data.continueEvents.push({
        ts: this.now(),
        minutes: Math.max(1, Math.round(st.sessionWorkMs / 60000)),
        task: st.taskLabel || ''
      });
      this.data.continueEvents = this.data.continueEvents.slice(-EVENTS_CAP);
      st.phase = 'work';
      st.totalMs = this.data.config.work * 60000;
      st.remainingMs = st.totalMs;
      this._bump();
      this._schedulePeakReminder();
      this._ui('sound', { name: 'start' });
      this._state(); this._save();
    }

    beginBreak() {
      const st = this.rt;
      if (st.phase !== 'choice') return;
      this._beginBreak(true);
    }

    setConfig(key, val) {
      const allowed = ['work', 'break', 'grace', 'sound', 'theme', 'demo', 'dnd'];
      if (!allowed.includes(key)) return;
      this.data.config[key] = val;
      if (key === 'dnd' && val) this.rt.nextSpawnAt = 0; // 免打扰：停止繁衍（超时仍记录）
      if (key === 'demo') this.rt.lastTick = this.now(); // 防止切速瞬跳
      if (['work', 'break', 'grace'].includes(key)) this._bump();
      this._state(); this._save();
    }

    clearData() {
      this.data = {
        config: { work: 25, break: 10, grace: 30, sound: true, theme: 'dark', demo: false, dnd: false },
        stats: { level: 1, consecutive: 0, reservePool: 0, reserveExpireAt: 0, evilCount: 0, evilSlots: [] },
        daily: { date: todayStr(), completed: 0, exploded: 0 },
        history: [], continueEvents: [], recentTasks: []
      };
      this.store.clear();
      const st = this.rt;
      st.phase = 'idle'; st.sessionWorkMs = 0; st.sessionBanked = 0;
      st.totalMs = 25 * 60000; st.remainingMs = st.totalMs; st.taskLabel = '';
      st.nextSpawnAt = 0;
      this._bump(); this._state();
    }

    /* 演示数据：模拟 7 天典型节律（上午 9-11、下午 15-17 高频） */
    loadDemoRhythm() {
      const weights = { 8: 1, 9: 3, 10: 4, 11: 3, 13: 1, 14: 2, 15: 4, 16: 3, 17: 1, 19: 1, 20: 2, 21: 2, 22: 1 };
      const now = this.now();
      for (let day = 6; day >= 0; day--) {
        Object.keys(weights).forEach(hs => {
          const h = Number(hs);
          for (let n = 0; n < weights[h]; n++) {
            if (Math.random() < 0.6) {
              const ts = now - day * 864e5 - (h - new Date(now).getHours()) * 3600000 + (Math.random() - 0.5) * 1800000;
              if (ts < now && ts > now - 7 * 864e5) {
                this.data.continueEvents.push({ ts, minutes: 25, task: '演示' });
              }
            }
          }
        });
      }
      this.data.continueEvents = this.data.continueEvents.slice(-EVENTS_CAP);
      this._bump();
      this._schedulePeakReminder();
      this._ui('toast', { msg: '已载入 7 天演示数据 · 查看波峰分布', kind: 'good' });
      this._state(); this._save();
    }

    evilClicked() { this._ui('sound', { name: 'evilSpawn' }); }

    /* ---------- 核心流程（内部） ---------- */
    _onWorkSegmentEnd(auto) {
      const st = this.rt;
      st.sessionWorkMs += Math.max(0, st.totalMs - Math.max(0, st.remainingMs));

      if (auto) {
        this._rolloverIfNeeded();
        this.data.daily.completed++;
        this.data.stats.consecutive++;
        if (this.data.stats.evilCount > 0) this._clearOneEvil();
        this._checkLevelUp();
        this.data.history.push({
          type: 'complete', ts: this.now(),
          minutes: Math.round(this.data.config.work), task: st.taskLabel, level: this.data.stats.level
        });
        this.data.history = this.data.history.slice(-HISTORY_CAP);
        this._bump();
        this._ui('sound', { name: 'workDone' });
        this._ui('shake');
      } else {
        this._ui('toast', { msg: '本轮手动结束 · 本轮未满基准不计入完成', kind: '' });
      }
      this._bankSessionGain();
      this._enterChoice();
      this._save();
    }

    _failPaused() {
      const st = this.rt;
      st.sessionWorkMs += Math.max(0, st.totalMs - Math.max(0, st.remainingMs));
      this._bankSessionGain();
      this._ui('toast', { msg: '暂停超时，本轮自动失效，进入休息', kind: 'warn' });
      st.phase = 'choice';
      this._beginBreak(true);
    }

    _enterChoice() {
      const st = this.rt;
      st.phase = 'choice';
      st.remainingMs = 0;
      this._state();
      if (!st.notifiedChoice) {
        st.notifiedChoice = true;
        this._notify('本轮番茄完成！', '已连续工作 ' + r1(st.sessionWorkMs / 60000) + ' 分钟，回来做个选择：继续工作还是休息？');
      }
    }

    _beginBreak(withToast) {
      const st = this.rt;
      const pool = this.data.stats.reservePool;
      const breakMin = this.data.config.break + pool;
      this.data.stats.reservePool = 0;
      this.data.stats.reserveExpireAt = 0;
      st.sessionWorkMs = 0;
      st.sessionBanked = 0;
      st.phase = 'break';
      st.totalMs = breakMin * 60000;
      st.remainingMs = st.totalMs;
      this._bump();
      this._state(); this._save();
      if (withToast) this._ui('toast', { msg: '休息 ' + breakMin + ' 分钟（含储备 ' + r1(pool) + ' 分钟）', kind: 'good' });
    }

    _onBreakComplete() {
      this._ui('sound', { name: 'breakDone' });
      this._enterGrace();
    }

    _enterGrace() {
      const st = this.rt;
      st.phase = 'grace';
      st.totalMs = this.data.config.grace * 1000;
      st.remainingMs = st.totalMs;
      this._ui('shake');
      this._ui('toast', { msg: '休息结束！' + this.data.config.grace + ' 秒内开启下一轮，否则番茄将爆炸', kind: 'warn', dur: 4000 });
      this._notify('休息结束', this.data.config.grace + ' 秒内开启下一轮工作，否则番茄将爆炸！');
      this._state(); this._save();
    }

    _triggerExplosion() {
      const st = this.rt;
      st.phase = 'exploded';
      this.data.stats.level = Math.max(1, this.data.stats.level - 1);
      this.data.stats.consecutive = 0;
      this._rolloverIfNeeded();
      this.data.daily.exploded++;
      this.data.history.push({ type: 'explode', ts: this.now(), minutes: 0, task: st.taskLabel, level: this.data.stats.level });
      this.data.history = this.data.history.slice(-HISTORY_CAP);
      st.sessionWorkMs = 0;
      st.sessionBanked = 0;
      st.notifiedChoice = false;
      this._bump();
      this._ui('sound', { name: 'explode' });
      this._ui('shake');
      this._spawnEvil(); // 爆炸即繁衍第一只
      if (!this.data.config.dnd) {
        st.nextSpawnAt = this.now() + 30000 / (this.data.config.demo ? 60 : 1);
      }
      this._notify('番茄爆炸了！', '邪番茄开始繁衍，完成工作周期才能驱散它们。');
      this._state(); this._save();
    }

    /* ---------- 储备累计（时间累计制核心） ---------- */
    _bankSessionGain() {
      const st = this.rt;
      const sessionMin = st.sessionWorkMs / 60000;
      const eligible = Math.max(0, sessionMin - this.data.config.work);
      const target = r1(eligible * RESERVE_RATIO);
      const newGain = r1(target - st.sessionBanked);
      if (newGain <= 0) return;
      const before = this.data.stats.reservePool;
      this.data.stats.reservePool = r1(Math.min(RESERVE_CAP, before + newGain));
      st.sessionBanked = target;
      const actual = r1(this.data.stats.reservePool - before);
      if (actual > 0) {
        this._ui('float', { text: '+' + actual + ' 分钟储备' });
        this._ui('sound', { name: 'reserveGain' });
        this.data.stats.reserveExpireAt = this.now() + (this.data.config.demo ? 120000 : 24 * 3600000);
      }
      if (this.data.stats.reservePool >= RESERVE_CAP) {
        this._ui('toast', { msg: '储备池已满（' + RESERVE_CAP + ' 分钟）', kind: 'warn' });
      }
    }

    /* ---------- 邪番茄 ---------- */
    _spawnEvil() {
      const stats = this.data.stats;
      if (stats.evilCount >= EVIL_MAX) { this.rt.nextSpawnAt = 0; return; }
      const used = stats.evilSlots;
      const free = [];
      for (let i = 0; i < 12; i++) if (!used.includes(i)) free.push(i);
      const slot = free.length ? free[Math.floor(Math.random() * free.length)] : Math.floor(Math.random() * 12);
      used.push(slot);
      stats.evilCount++;
      this.rt.nextSpawnAt = this.now() + 30000 / (this.data.config.demo ? 60 : 1);
      this._ui('sound', { name: 'evilSpawn' });
      this._state(); this._save();
    }

    _clearOneEvil() {
      const stats = this.data.stats;
      if (stats.evilCount <= 0) return;
      stats.evilSlots.pop();
      stats.evilCount--;
      if (stats.evilCount === 0) {
        this.rt.nextSpawnAt = 0;
        this._ui('toast', { msg: '邪番茄已全部驱散！', kind: 'good' });
      } else {
        this._ui('toast', { msg: '驱散一只邪番茄，还剩 ' + stats.evilCount + ' 只', kind: 'good' });
      }
      this._bump();
    }

    /* ---------- 进化 ---------- */
    _checkLevelUp() {
      const c = this.data.stats.consecutive;
      let target = 1;
      if (c >= 2) target = 2;
      if (c >= 3) target = 3;
      if (c >= 5) target = 4;
      if (this.data.daily.completed >= 8 && this.data.daily.exploded === 0) target = 5;
      if (target > this.data.stats.level) {
        this.data.stats.level = target;
        this._ui('sound', { name: 'levelUp' });
        this._ui('float', { text: '升级！L' + target + ' ' + LEVEL_NAMES[target] });
        this._ui('toast', { msg: '番茄进化为「' + LEVEL_NAMES[target] + '」！', kind: 'good' });
        this._notify('番茄进化！', '你的番茄成长为「' + LEVEL_NAMES[target] + '」（L' + target + '）');
      }
    }

    /* ---------- 波峰节律 ---------- */
    computePeaks(nowMs) {
      const now = nowMs || this.now();
      const evts = this.data.continueEvents.filter(e => now - e.ts < 7 * 864e5);
      const buckets = new Array(24).fill(0);
      const daySet = {};
      evts.forEach(e => {
        const d = new Date(e.ts);
        buckets[d.getHours()]++;
        daySet[todayStr(d)] = 1;
      });
      const mean = evts.length / 24;
      const peakHours = [];
      buckets.forEach((v, h) => { if (v > 0 && v >= mean * 1.5) peakHours.push(h); });
      // 合并相邻小时为区间
      const ranges = [];
      let start = null, prev = null;
      peakHours.forEach(h => {
        if (start === null) start = h;
        else if (h !== prev + 1) { ranges.push([start, prev + 1]); start = h; }
        prev = h;
      });
      if (start !== null) ranges.push([start, prev + 1]);
      return {
        buckets, peakHours, ranges, count: evts.length,
        distinctDays: Object.keys(daySet).length,
        ready: Object.keys(daySet).length >= 7 // PRD：连续使用 7 天后识别
      };
    }

    _schedulePeakReminder() {
      const p = this.computePeaks();
      this.rt.peakRanges = p.ranges;
      if (!p.ready || !p.ranges.length) { this.rt.nextPeakReminderAt = 0; return; }
      const now = new Date(this.now());
      // 下一个波峰开始前 15 分钟（真实时钟）
      let nextAt = 0;
      for (const r of p.ranges) {
        const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), r[0], 0, 0).getTime();
        const remindAt = start - 15 * 60000;
        if (remindAt > this.now()) { nextAt = remindAt; break; }
        const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, r[0], 0, 0).getTime();
        const remindTomorrow = tomorrow - 15 * 60000;
        if (!nextAt || remindTomorrow < nextAt) nextAt = remindTomorrow;
      }
      this.rt.nextPeakReminderAt = nextAt;
    }

    /* ---------- 启动恢复 ---------- */
    restore() {
      const st = this.rt;
      st.phase = 'idle';
      st.totalMs = this.data.config.work * 60000;
      st.remainingMs = st.totalMs;
      st.sessionWorkMs = 0; st.sessionBanked = 0;
      // 恢复上次爆炸现场：邪番茄仍在，必须完成周期驱散
      if (this.data.stats.evilCount > 0 && this.data.stats.evilSlots.length > 0) {
        st.phase = 'exploded';
        if (!this.data.config.dnd) {
          st.nextSpawnAt = this.now() + 30000 / (this.data.config.demo ? 60 : 1);
        }
        this._ui('toast', { msg: '上次爆炸的 ' + this.data.stats.evilCount + ' 只邪番茄还在！完成周期驱散它们', kind: 'evil', dur: 4000 });
      }
      // 恢复未过期的储备
      if (this.data.stats.reservePool > 0 && this.data.stats.reserveExpireAt && this.data.stats.reserveExpireAt <= this.now()) {
        this.data.stats.reservePool = 0;
        this.data.stats.reserveExpireAt = 0;
      }
      this._schedulePeakReminder();
      this._state();
    }
  }

  Engine.LEVEL_NAMES = LEVEL_NAMES;
  Engine.RESERVE_CAP = RESERVE_CAP;
  return Engine;
});
