/* ============================================================
 * badbad_tomato 核心引擎（纯逻辑，无 Electron 依赖）
 * 经典番茄钟 + 邪恶机制（2026-10 规则重构）：
 *  - 番茄时间固定 25 分钟 → 选择：延长（赚储备）/ 收工休息
 *  - 短休息 5 分钟；每连续 4 个番茄后长休息（15~30 分钟，默认 30）
 *  - 用户设定的「总时长」= 连续使用番茄工作法的计划时长（含休息），
 *    如 90 分钟 = (25 工作 + 5 休息) × 3；收尾不足一轮的番茄自动截断
 *  - 延长奖励：25 分钟结束后主动「延长」，延长为不限时正计时（每 30 分钟系统提醒），
 *    手动结束时按实际时长 1:1 计入休息储备（当天）；隔天使用折半（1:0.5）；
 *    自最后一笔积累起 24h 过期（演示 2 分钟）。储备不自动消耗：休息中可追加、
 *    休息结束后的宽限中可续休，用多少由用户选择
 *  - 选择面板超时未操作（60 秒，演示 10 秒）自动收工休息
 *  - 提前结束休息：时段有余量时直接开启下一轮番茄（不进宽限警戒，省一次点击）
 *  - 连续完成跨天累计；波峰判定 >= 日均 1.5 倍（24 桶均值）
 * phase: idle | work | paused | choice | break | grace | exploded
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Engine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const LEVEL_NAMES = ['', '种子', '幼苗', '成熟', '发光体', '传说体'];
  const EXTEND_REMIND_MIN = 30;    // 延长正计时：每 N 分钟系统提醒
  const LONG_EVERY = 4;            // 每连续 N 个番茄 → 长休息
  const RESERVE_CAP = 30;          // 储备池上限（分钟）
  const STALE_RATIO = 0.5;        // 隔天储备折算比例 1:0.5
  const EVIL_MAX = 8;             // 邪恶番茄繁衍上限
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
      this._normalizeData();
      this._listeners = {};
      // 运行时状态（不持久化）
      this.rt = {
        phase: 'idle',
        remainingMs: this.data.config.sessionTotal * 60000,
        totalMs: this.data.config.sessionTotal * 60000,
        sessionRemainingMs: 0,    // 本次时段剩余毫秒（虚拟时间）
        sessionPomodoros: 0,      // 本次时段已完成番茄数
        sessionWorkMs: 0,         // 本次时段累计工作毫秒
        segmentKind: 'pomodoro',  // 当前工作段：pomodoro | extension
        extElapsedMs: 0,          // 延长段已专注毫秒（正计时）
        extNextRemindMs: 0,       // 下一次延长提醒的累计毫秒阈值
        breakKind: 'short',       // 当前休息类型：short | long
        breakIntendedMs: 0,       // 本次休息计划消耗时段的毫秒数
        choiceDeadline: 0,        // 选择面板自动收工时刻（真实时间戳）
        taskLabel: '',
        lastTick: this.now(),
        pauseDeadline: 0,
        nextSpawnAt: 0,
        rev: 0,
        notifiedChoice: false
      };
      this._rolloverIfNeeded();
    }

    /* 兼容旧数据 / 补全新配置（番茄时长固定 25 分钟） */
    _normalizeData() {
      const c = this.data.config;
      c.work = 25;
      if (typeof c.break !== 'number') c.break = 5;
      if (typeof c.longBreak !== 'number') c.longBreak = 30;
      if (typeof c.sessionTotal !== 'number' || c.sessionTotal < 15) c.sessionTotal = 90;
      if (typeof c.grace !== 'number') c.grace = 30;
      const st = this.data.stats;
      if (!Array.isArray(st.reserveEntries)) {
        st.reserveEntries = [];
        if (typeof st.reservePool === 'number' && st.reservePool > 0) {
          st.reserveEntries.push({ min: st.reservePool, ts: this.now() });
        }
      }
      st.reservePool = 0; // 旧标量退役，现按条目动态折算
      if (!Array.isArray(st.trashSlots)) st.trashSlots = []; // 垃圾桶封锁：[{slot, releaseAt}]（releaseAt=0 表示封锁至下个休息周期）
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
      const st = this.rt;
      return {
        phase: st.phase,
        remainingMs: Math.max(0, Math.round(st.remainingMs)),
        totalMs: st.totalMs,
        sessionWorkMin: r1(st.sessionWorkMs / 60000),
        sessionRemainingMin: r1(st.sessionRemainingMs / 60000),
        sessionRemainingMs: Math.max(0, Math.round(this._liveSessionRemainingMs())),
        sessionPomodoros: st.sessionPomodoros,
        nextBreakLong: st.sessionPomodoros > 0 && st.sessionPomodoros % LONG_EVERY === 0,
        inExtension: st.phase === 'work' && st.segmentKind === 'extension',
        extElapsedMs: st.segmentKind === 'extension' ? Math.round(st.extElapsedMs) : 0,
        breakKind: st.breakKind,
        taskLabel: st.taskLabel,
        level: this.data.stats.level,
        levelName: LEVEL_NAMES[this.data.stats.level],
        consecutive: this.data.stats.consecutive,
        evilCount: this.data.stats.evilCount,
        evilSlots: this.data.stats.evilSlots.slice(),
        trashCount: (this.data.stats.trashSlots || []).length,
        trashSlots: (this.data.stats.trashSlots || []).map(t => ({ slot: t.slot, releaseAt: t.releaseAt })),
        reservePool: this._effectiveReserve(),
        reserveExpireAt: this.data.stats.reserveExpireAt,
        dailyCompleted: this.data.daily.completed,
        dailyExploded: this.data.daily.exploded,
        config: Object.assign({}, this.data.config),
        recentTasks: this.data.recentTasks.slice(),
        rev: this.rt.rev,
        version: 2
      };
    }

    /* 实时剩余专注毫秒：时段预算 − 已消耗段 − 当前段进行中耗时
       （延长段正计时同步扣减，即用户主动延长的时间实时占用轮次余量） */
    _liveSessionRemainingMs() {
      const st = this.rt;
      let v = st.sessionRemainingMs;
      if (st.phase === 'work' || st.phase === 'paused') {
        v -= st.segmentKind === 'extension'
          ? st.extElapsedMs
          : Math.max(0, st.totalMs - Math.max(0, st.remainingMs));
      } else if (st.phase === 'break') {
        v -= Math.min(st.breakIntendedMs, st.sessionRemainingMs); // 本轮休息计划消耗的份额
      }
      return v;
    }

    getPanelData() {
      const stats = Object.assign({}, this.data.stats);
      stats.reservePool = this._effectiveReserve();
      return {
        history: this.data.history.slice(-200),
        continueEvents: this.data.continueEvents.slice(-EVENTS_CAP),
        recentTasks: this.data.recentTasks.slice(),
        stats: stats,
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

      if (st.phase === 'work' && st.segmentKind === 'extension') {
        // 延长段：不限时正计时（环按半小时一圈滚动），每 30 分钟系统提醒
        st.extElapsedMs += dt * scale;
        const cyc = EXTEND_REMIND_MIN * 60000;
        st.remainingMs = Math.max(0, st.totalMs - (st.extElapsedMs % cyc));
        if (st.extElapsedMs >= st.extNextRemindMs) {
          st.extNextRemindMs += cyc;
          const min = Math.floor(st.extElapsedMs / 60000);
          this._ui('toast', { msg: '已延长专注 ' + min + ' 分钟 · 结束时 1:1 入储备', kind: 'good' });
          this._ui('sound', { name: 'reserveGain' });
          this._notify('已延长专注 ' + min + ' 分钟', '状态很好！继续专注，或手动结束后进入休息。');
        }
        this._state();
      } else if (st.phase === 'work' || st.phase === 'break') {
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

      // 选择面板超时：自动收工休息（真实时间 60 秒 / 演示 10 秒）
      if (st.phase === 'choice' && st.choiceDeadline && now >= st.choiceDeadline) {
        this._ui('toast', { msg: '超时未选择 · 自动收工休息', kind: 'warn' });
        this._beginBreakInternal(true);
      }

      // 邪恶番茄繁衍（真实间隔 30s，演示 0.5s）
      if (st.phase === 'exploded' && now >= st.nextSpawnAt && !this.data.config.dnd) {
        this._spawnEvil();
      }
      // 垃圾桶封锁到期释放（手动拖入的 5 分钟封锁）
      const trash = this.data.stats.trashSlots;
      if (trash.length) {
        let released = 0;
        for (let i = trash.length - 1; i >= 0; i--) {
          if (trash[i].releaseAt && now >= trash[i].releaseAt) { trash.splice(i, 1); released++; }
        }
        if (released) {
          this._ui('toast', { msg: '封锁结束 · 邪恶番茄回来了', kind: 'warn' });
          this._ui('sound', { name: 'evilFree' });
          this._bump(); this._state(); this._save();
        }
      }
      // 储备过期
      if (this.data.stats.reserveEntries.length > 0 && this.data.stats.reserveExpireAt && now >= this.data.stats.reserveExpireAt) {
        this.data.stats.reserveEntries = [];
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

    /* 开始工作：idle/exploded 开启新时段；grace 内续接当前时段（下一番茄） */
    startWork(totalMin) {
      const st = this.rt;
      if (!['idle', 'grace', 'exploded'].includes(st.phase)) return;
      this._rolloverIfNeeded();
      if (st.taskLabel && !this.data.recentTasks.includes(st.taskLabel)) {
        this.data.recentTasks.unshift(st.taskLabel);
        this.data.recentTasks = this.data.recentTasks.slice(0, 6);
        this._bump();
      }
      if (st.phase !== 'grace' || st.sessionRemainingMs <= 0) {
        // 新时段：总时长 = 本轮手动指定（钳制 15~480），缺省回落面板默认时长
        const total = (totalMin != null)
          ? Math.min(480, Math.max(15, Number(totalMin) || this.data.config.sessionTotal))
          : this.data.config.sessionTotal;
        st.sessionRemainingMs = total * 60000;
        st.sessionPomodoros = 0;
        st.sessionWorkMs = 0;
      }
      st.phase = 'work';
      st.segmentKind = 'pomodoro';
      st.totalMs = Math.min(this.data.config.work * 60000, st.sessionRemainingMs);
      st.remainingMs = st.totalMs;
      st.notifiedChoice = false;
      this._ui('sound', { name: 'start' });
      this._collectAllEvils(); // 专注开始：桌面邪番茄自动收进垃圾桶，封锁至下个休息周期
      this._state(); this._save();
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

    /* 休息中提前结束 → 时段有余量直接开启下一轮番茄（不进宽限警戒，省一次点击） */
    skipBreak() {
      if (this.rt.phase !== 'break') return;
      this._finishBreak(true);
    }

    /* 选择面板：延长专注（不限时正计时，手动结束时 1:1 入储备，每 30 分钟提醒） */
    extendWork() {
      const st = this.rt;
      if (st.phase !== 'choice') return;
      st.phase = 'work';
      st.segmentKind = 'extension';
      st.extElapsedMs = 0;
      st.extNextRemindMs = EXTEND_REMIND_MIN * 60000;
      st.totalMs = EXTEND_REMIND_MIN * 60000; // 计时环：每 30 分钟一圈滚动
      st.remainingMs = st.totalMs;
      st.notifiedChoice = false;
      this._bump();
      this._ui('sound', { name: 'start' });
      this._state(); this._save();
    }

    /* 选择面板：收工休息（短休息 / 每 4 番茄长休息；储备保留，由用户手动选用） */
    beginBreak() {
      if (this.rt.phase !== 'choice') return;
      this._beginBreakInternal(true);
    }

    setConfig(key, val) {
      const allowed = ['work', 'break', 'longBreak', 'grace', 'sessionTotal', 'sound', 'theme', 'demo', 'dnd'];
      if (!allowed.includes(key)) return;
      if (key === 'work') val = 25; // 番茄时间固定
      if (key === 'break') val = Math.min(15, Math.max(5, Number(val) || 5));
      if (key === 'longBreak') val = Math.min(30, Math.max(15, Number(val) || 30));
      if (key === 'sessionTotal') val = Math.min(480, Math.max(15, Number(val) || 90));
      if (key === 'grace') val = Math.min(300, Math.max(5, Math.round(Number(val) || 30)));
      this.data.config[key] = val;
      if (key === 'dnd' && val) this.rt.nextSpawnAt = 0; // 免打扰：停止繁衍（超时仍记录）
      if (key === 'demo') this.rt.lastTick = this.now(); // 防止切速瞬跳
      if (key === 'sessionTotal' && this.rt.phase === 'idle') {
        this.rt.totalMs = this.rt.remainingMs = val * 60000; // 待机预览
      }
      if (['break', 'longBreak', 'grace', 'sessionTotal'].includes(key)) this._bump();
      this._state(); this._save();
    }

    clearData() {
      this.data = {
        config: { work: 25, break: 5, longBreak: 30, grace: 30, sessionTotal: 90, sound: true, theme: 'dark', demo: false, dnd: false },
        stats: { level: 1, consecutive: 0, reserveEntries: [], reserveExpireAt: 0, evilCount: 0, evilSlots: [], trashSlots: [] },
        daily: { date: todayStr(), completed: 0, exploded: 0 },
        history: [], continueEvents: [], recentTasks: []
      };
      this.store.clear();
      const st = this.rt;
      st.phase = 'idle';
      st.sessionRemainingMs = 0; st.sessionPomodoros = 0; st.sessionWorkMs = 0;
      st.totalMs = 90 * 60000; st.remainingMs = st.totalMs; st.taskLabel = '';
      st.nextSpawnAt = 0; st.choiceDeadline = 0; st.segmentKind = 'pomodoro';
      this._bump(); this._state();
    }

    /* 演示数据：模拟 7 天典型节律（上午 9-11、下午 15-17 高频）；全部打 demo 标记，
       与真实使用数据隔离，不污染波峰节律统计与提醒 */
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
                this.data.continueEvents.push({ ts, minutes: 25, task_label: '演示', evil_count: 0, demo: true });
              }
            }
          }
        });
      }
      this.data.continueEvents = this.data.continueEvents.slice(-EVENTS_CAP);
      this._bump();
      this._schedulePeakReminder();
      this._ui('toast', { msg: '已载入 7 天演示数据 · 查看波峰分布（不计入真实统计）', kind: 'good' });
      this._state(); this._save();
    }

    evilClicked() { this._ui('sound', { name: 'evilSpawn' }); }

    /* 手动清除（托盘入口）：彻底消灭所有邪番茄（含桶内），不影响当前计时 */
    clearEvils() {
      const stats = this.data.stats;
      if (stats.evilCount <= 0) return;
      const n = stats.evilCount;
      stats.evilSlots = [];
      stats.trashSlots = [];
      stats.evilCount = 0;
      this.rt.nextSpawnAt = 0;
      this._ui('toast', { msg: '已清除 ' + n + ' 只邪恶番茄', kind: 'good' });
      this._ui('sound', { name: 'evilFree' });
      this._bump(); this._state(); this._save();
    }

    /* ---------- 垃圾桶封锁 ----------
       专注开始自动收集（封锁至下个休息周期）；非专注时可拖入封锁 5 分钟 */
    _collectAllEvils() {
      const stats = this.data.stats;
      // 大条件：只要进入专注，所有邪番茄一律封锁至下个休息周期——
      // 休息期手动封锁的 5 分钟限时记录也要升级（否则 5 分钟一到会在专注中逃逸）
      let upgraded = 0;
      stats.trashSlots.forEach(t => {
        if (t.releaseAt) { t.releaseAt = 0; upgraded++; }
      });
      const free = stats.evilSlots.filter(slot => !stats.trashSlots.some(t => t.slot === slot));
      if (upgraded) {
        this._ui('toast', { msg: '专注开始 · 桶内邪恶番茄转为封锁至休息', kind: 'good' });
      }
      if (!free.length) {
        if (upgraded) { this._ui('sound', { name: 'evilTrash' }); this._bump(); }
        return;
      }
      free.forEach(slot => stats.trashSlots.push({ slot, releaseAt: 0 })); // 0 = 封锁至下个休息周期
      this._ui('toast', { msg: free.length + ' 只邪恶番茄被收进垃圾桶 · 休息时放出', kind: 'good' });
      this._ui('sound', { name: 'evilTrash' });
      this._bump();
    }

    /* 手动拖入垃圾桶：封锁 5 分钟（演示 5 秒） */
    trashEvil(slot) {
      const stats = this.data.stats;
      slot = Number(slot);
      if (!stats.evilSlots.includes(slot)) return false;
      if (stats.trashSlots.some(t => t.slot === slot)) return false;
      stats.trashSlots.push({ slot, releaseAt: this.now() + 5 * 60000 / (this.data.config.demo ? 60 : 1) });
      this._ui('toast', { msg: '邪恶番茄已封锁 5 分钟', kind: 'good' });
      this._ui('sound', { name: 'evilTrash' });
      this._bump(); this._state(); this._save();
      return true;
    }

    _releaseAllTrashed(msg) {
      const trash = this.data.stats.trashSlots;
      if (!trash.length) return;
      trash.length = 0;
      if (msg) this._ui('toast', { msg, kind: 'good' });
      this._ui('sound', { name: 'evilFree' });
      this._bump();
    }

    /* ---------- 核心流程（内部） ---------- */
    _onWorkSegmentEnd(auto) {
      const st = this.rt;
      const elapsed = st.segmentKind === 'extension'
        ? st.extElapsedMs
        : Math.max(0, st.totalMs - Math.max(0, st.remainingMs));
      st.sessionWorkMs += elapsed;
      st.sessionRemainingMs = Math.max(0, st.sessionRemainingMs - elapsed);
      const wasPomodoro = st.segmentKind === 'pomodoro';

      if (wasPomodoro && auto) {
        // 一个番茄完成（含收尾截断的番茄）
        this._rolloverIfNeeded();
        st.sessionPomodoros++;
        this.data.daily.completed++;
        this.data.stats.consecutive++;
        const evilBefore = this.data.stats.evilCount; // 归因：本轮番茄是在几只邪恶番茄压力下完成的
        if (evilBefore > 0) this._clearOneEvil();
        this._checkLevelUp();
        const segMin = Math.max(1, Math.round(st.totalMs / 60000));
        this.data.history.push({
          type: 'complete', ts: this.now(),
          minutes: segMin, task: st.taskLabel, level: this.data.stats.level
        });
        this.data.history = this.data.history.slice(-HISTORY_CAP);
        // 波峰节律数据源：番茄完成时刻（演示周期打 demo 标记，不计入真实波峰统计）
        const evt = {
          ts: this.now(),
          minutes: segMin,
          task_label: st.taskLabel || '',
          evil_count: evilBefore
        };
        if (this.data.config.demo) evt.demo = true;
        this.data.continueEvents.push(evt);
        this.data.continueEvents = this.data.continueEvents.slice(-EVENTS_CAP);
        this._bump();
        this._schedulePeakReminder();
        this._ui('sound', { name: 'workDone' });
        this._ui('shake');
      } else if (!wasPomodoro) {
        // 延长段结束：延长时间 1:1 入储备（手动结束按实际时长）
        this._bankExtendGain(elapsed / 60000);
        if (auto) this._ui('sound', { name: 'workDone' });
      } else if (!auto) {
        this._ui('toast', { msg: '本轮手动结束 · 未满 25 分钟不计入完成', kind: '' });
      }

      if (st.sessionRemainingMs <= 0) this._sessionComplete();
      else this._enterChoice(wasPomodoro && auto);
      this._save();
    }

    _failPaused() {
      const st = this.rt;
      const elapsed = st.segmentKind === 'extension'
        ? st.extElapsedMs
        : Math.max(0, st.totalMs - Math.max(0, st.remainingMs));
      st.sessionWorkMs += elapsed;
      st.sessionRemainingMs = Math.max(0, st.sessionRemainingMs - elapsed);
      if (st.segmentKind === 'extension') this._bankExtendGain(elapsed / 60000);
      this._ui('toast', { msg: '暂停超时，本轮自动失效，进入休息', kind: 'warn' });
      st.phase = 'choice';
      this._beginBreakInternal(true);
    }

    _enterChoice(notify) {
      const st = this.rt;
      st.phase = 'choice';
      st.remainingMs = 0;
      st.choiceDeadline = this.now() + (this.data.config.demo ? 10000 : 60000);
      this._state();
      if (notify && !st.notifiedChoice) {
        st.notifiedChoice = true;
        this._notify('25 分钟到了！', '状态好可以延长（延长 = 赚休息），或收工休息');
      }
    }

    _beginBreakInternal(withToast) {
      const st = this.rt;
      const isLong = st.sessionPomodoros > 0 && st.sessionPomodoros % LONG_EVERY === 0;
      const intended = isLong ? this.data.config.longBreak : this.data.config.break;
      st.breakKind = isLong ? 'long' : 'short';
      st.breakIntendedMs = intended * 60000;
      st.sessionWorkMs = 0;
      st.phase = 'break';
      st.totalMs = intended * 60000; // 基准时长：储备不再自动合并，由用户在休息中/宽限中手动选用
      st.remainingMs = st.totalMs;
      st.choiceDeadline = 0;
      const eff = this._effectiveReserve();
      this._releaseAllTrashed('休息时间 · 垃圾桶里的邪恶番茄被放出来了'); // 封锁至下个休息周期 → 释放
      this._bump();
      this._state(); this._save();
      if (withToast) {
        this._ui('toast', {
          msg: (isLong ? '长休息 ' : '休息 ') + intended + ' 分钟' + (eff > 0 ? ' · 储备 ' + eff + ' 分钟可随时追加' : ''),
          kind: 'good'
        });
      }
    }

    _onBreakComplete() {
      this._ui('sound', { name: 'breakDone' });
      this._finishBreak();
    }

    /* 休息结束/跳过：消耗计划休息份额，判定时段收工；
       自然结束 → 宽限警戒；手动提前结束 → 直接开启下一轮 */
    _finishBreak(fromSkip) {
      const st = this.rt;
      st.sessionRemainingMs = Math.max(0, st.sessionRemainingMs - Math.min(st.breakIntendedMs, st.sessionRemainingMs));
      if (st.sessionRemainingMs <= 0) this._sessionComplete();
      else if (fromSkip) this._beginNextPomodoro();
      else this._enterGrace();
    }

    /* 提前结束休息：时段还有余量时无缝开启下一轮番茄 */
    _beginNextPomodoro() {
      const st = this.rt;
      st.phase = 'work';
      st.segmentKind = 'pomodoro';
      st.totalMs = Math.min(this.data.config.work * 60000, st.sessionRemainingMs);
      st.remainingMs = st.totalMs;
      st.notifiedChoice = false;
      this._ui('sound', { name: 'start' });
      this._collectAllEvils(); // 与正常开工一致：桌面邪番茄收进桶，封锁至下个休息周期
      this._ui('toast', { msg: '提前开工 · 下一轮专注 ' + Math.max(1, Math.round(st.totalMs / 60000)) + ' 分钟', kind: 'good' });
      this._bump(); this._state(); this._save();
    }

    _sessionComplete() {
      const st = this.rt;
      st.phase = 'idle';
      st.sessionRemainingMs = 0;
      st.sessionPomodoros = 0;
      st.sessionWorkMs = 0;
      st.notifiedChoice = false;
      st.choiceDeadline = 0;
      st.totalMs = this.data.config.sessionTotal * 60000;
      st.remainingMs = st.totalMs;
      this._bump();
      this._ui('toast', { msg: '计划时长用完 · 本次番茄工作法完成！', kind: 'good' });
      this._notify('本次番茄工作法完成！', '计划时长已用完，番茄安全收工，随时可以开始下一段。');
      this._state(); this._save();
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
      st.sessionRemainingMs = 0;
      st.sessionPomodoros = 0;
      st.notifiedChoice = false;
      st.choiceDeadline = 0;
      this._bump();
      this._ui('sound', { name: 'explode' });
      this._ui('shake');
      this._spawnEvil(); // 爆炸即繁衍第一只
      if (!this.data.config.dnd) {
        st.nextSpawnAt = this.now() + 30000 / (this.data.config.demo ? 60 : 1);
      }
      this._notify('番茄爆炸了！', '邪恶番茄开始繁衍，完成工作周期才能驱散它们。');
      this._state(); this._save();
    }

    /* ---------- 储备使用（手动） ----------
       休息中：追加到当前休息剩余时长；
       宽限中：动用储备续休一段（不消耗时段份额） */
    useReserve(min) {
      const st = this.rt;
      if (st.phase !== 'break' && st.phase !== 'grace') return;
      min = r1(Number(min));
      if (!(min > 0)) return;
      const eff = this._effectiveReserve();
      if (eff <= 0) {
        this._ui('toast', { msg: '储备池是空的 · 先延长专注赚一些吧', kind: 'warn' });
        return;
      }
      const use = r1(Math.min(min, eff));
      this._consumeReserve(use);
      if (st.phase === 'break') {
        st.totalMs += use * 60000;
        st.remainingMs += use * 60000;
        this._ui('toast', { msg: '动用储备 · 休息追加 ' + use + ' 分钟', kind: 'good' });
      } else {
        st.phase = 'break';
        st.breakIntendedMs = 0; // 续休段为储备额外时间，不消耗时段份额
        st.totalMs = use * 60000;
        st.remainingMs = st.totalMs;
        this._ui('toast', { msg: '动用储备 · 续休 ' + use + ' 分钟', kind: 'good' });
      }
      this._ui('sound', { name: 'reserveGain' });
      this._bump(); this._state(); this._save();
    }

    /* 按有效值扣减储备条目（旧条目优先，支持部分扣减） */
    _consumeReserve(useMin) {
      let remain = useMin;
      const entries = this.data.stats.reserveEntries;
      const t = todayStr(new Date(this.now()));
      while (remain > 0.01 && entries.length) {
        const e = entries[0];
        const eff = todayStr(new Date(e.ts)) === t ? e.min : e.min * STALE_RATIO;
        if (eff <= remain + 0.001) {
          entries.shift();
          remain = r1(remain - eff);
        } else {
          e.min = r1(e.min * (eff - remain) / eff);
          remain = 0;
        }
      }
      if (entries.length === 0) this.data.stats.reserveExpireAt = 0;
    }

    /* 延长奖励（1:1 当天累计 / 隔天折半） */
    _bankExtendGain(min) {
      min = r1(min);
      if (min <= 0) return;
      const room = r1(RESERVE_CAP - this._effectiveReserve());
      const gain = r1(Math.min(min, room));
      if (gain <= 0) {
        this._ui('toast', { msg: '储备池已满（' + RESERVE_CAP + ' 分钟）', kind: 'warn' });
        return;
      }
      this.data.stats.reserveEntries.push({ min: gain, ts: this.now() });
      this.data.stats.reserveExpireAt = this.now() + (this.data.config.demo ? 120000 : 24 * 3600000);
      this._ui('float', { text: '+' + gain + ' 分钟储备' });
      this._ui('sound', { name: 'reserveGain' });
      if (this._effectiveReserve() >= RESERVE_CAP) {
        this._ui('toast', { msg: '储备池已满（' + RESERVE_CAP + ' 分钟）', kind: 'warn' });
      }
    }

    /* 储备有效值：当天条目 1:1，隔天条目折半 */
    _effectiveReserve(now) {
      now = now || this.now();
      const t = todayStr(new Date(now));
      let sum = 0;
      this.data.stats.reserveEntries.forEach(e => {
        sum += todayStr(new Date(e.ts)) === t ? e.min : e.min * STALE_RATIO;
      });
      return r1(sum);
    }

    /* ---------- 邪恶番茄 ---------- */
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
      const slot = stats.evilSlots.pop();
      stats.evilCount--;
      const ti = stats.trashSlots.findIndex(t => t.slot === slot); // 桶内驱散：同步清理封锁记录
      if (ti >= 0) stats.trashSlots.splice(ti, 1);
      if (stats.evilCount === 0) {
        this.rt.nextSpawnAt = 0;
        this._ui('toast', { msg: '邪恶番茄已全部驱散！', kind: 'good' });
      } else {
        this._ui('toast', { msg: '驱散一只邪恶番茄，还剩 ' + stats.evilCount + ' 只', kind: 'good' });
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

    /* ---------- 波峰节律（仅统计真实使用数据，演示/测试周期不计入） ---------- */
    computePeaks(nowMs) {
      const now = nowMs || this.now();
      const evts = this.data.continueEvents.filter(e => !e.demo && now - e.ts < 7 * 864e5);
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
      st.totalMs = this.data.config.sessionTotal * 60000;
      st.remainingMs = st.totalMs;
      st.sessionRemainingMs = 0; st.sessionPomodoros = 0; st.sessionWorkMs = 0;
      st.choiceDeadline = 0;
      // 恢复上次爆炸现场：邪恶番茄仍在，必须完成周期驱散
      if (this.data.stats.evilCount > 0 && this.data.stats.evilSlots.length > 0) {
        st.phase = 'exploded';
        if (!this.data.config.dnd) {
          st.nextSpawnAt = this.now() + 30000 / (this.data.config.demo ? 60 : 1);
        }
        this._ui('toast', { msg: '上次爆炸的 ' + this.data.stats.evilCount + ' 只邪恶番茄还在！完成周期驱散它们', kind: 'evil', dur: 4000 });
      }
      // 恢复未过期的储备
      if (this.data.stats.reserveEntries.length > 0 && this.data.stats.reserveExpireAt && this.data.stats.reserveExpireAt <= this.now()) {
        this.data.stats.reserveEntries = [];
        this.data.stats.reserveExpireAt = 0;
      }
      // 清理已到期的手动封锁（无限期封锁保留，等下个休息周期放出）
      const trash = this.data.stats.trashSlots;
      if (trash.length) {
        const nowTs = this.now();
        const kept = trash.filter(t => !(t.releaseAt && t.releaseAt <= nowTs));
        if (kept.length !== trash.length) this.data.stats.trashSlots = kept;
      }
      this._schedulePeakReminder();
      this._state();
    }
  }

  Engine.LEVEL_NAMES = LEVEL_NAMES;
  Engine.RESERVE_CAP = RESERVE_CAP;
  Engine.EXTEND_REMIND_MIN = EXTEND_REMIND_MIN;
  Engine.LONG_EVERY = LONG_EVERY;
  return Engine;
});
