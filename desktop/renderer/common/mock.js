/* ============================================================
 * 浏览器 Mock 桥接：让各渲染页面脱离 Electron 也能完整运行（UI 自测用）
 * 完整复用 main/engine.js（真实引擎）+ localStorage 持久化，
 * window.badbad 接口与 preload/bridge.js 完全一致。
 * 窗口管理类 action（最小化/打开面板等）在浏览器下为 no-op。
 * ============================================================ */
(function (root) {
  'use strict';
  if (root.badbad) return; // Electron 环境下直接使用真桥接

  const stateCbs = [], uiCbs = [];
  const store = new root.Store.LocalStore();
  const engine = new root.Engine(store);

  engine.on('state', s => stateCbs.forEach(cb => { try { cb(s); } catch (e) { console.error(e); } }));
  engine.on('ui', u => uiCbs.forEach(cb => { try { cb(u); } catch (e) { console.error(e); } }));
  engine.on('notify', n => console.log('[notify]', n.title, '-', n.body));

  function routeAction(name, payload) {
    switch (name) {
      case 'start-work': return engine.startWork(payload && payload.totalMin);
      case 'pause-work': return engine.pauseWork();
      case 'resume-work': return engine.resumeWork();
      case 'end-round': return engine.endRound();
      case 'skip-break': return engine.skipBreak();
      case 'extend-work': return engine.extendWork();
      case 'use-reserve': return engine.useReserve(payload && payload.min);
      case 'begin-break': return engine.beginBreak();
      case 'set-task': return engine.setTask(payload);
      case 'set-config': return engine.setConfig(payload.key, payload.value);
      case 'clear-data': return engine.clearData();
      case 'demo-rhythm': return engine.loadDemoRhythm();
      case 'evil-clicked': return engine.evilClicked();
      case 'trash-evil': return engine.trashEvil(payload && payload.slot);
      case 'clear-evils': return engine.clearEvils();
      case 'export-json': console.log('[export-json]', JSON.stringify(engine.getPanelData(), null, 2)); return;
      case 'export-csv': console.log('[export-csv] history rows:', engine.getPanelData().history.length); return;
      default: return; // 窗口管理类 action 在浏览器下 no-op
    }
  }

  root.badbad = {
    platform: 'mock',
    onState(cb) { stateCbs.push(cb); },
    onUI(cb) { uiCbs.push(cb); },
    action(name, payload) { routeAction(name, payload); },
    getPanelData() { return Promise.resolve(engine.getPanelData()); }
  };

  engine.restore();
  // 心跳 + 固定补推快照：Electron 下主进程会在 did-finish-load 后补推首帧，
  // 浏览器 mock 没有这一步，idle 相位引擎又不主动广播，页面会拿不到 S 而无法交互
  setInterval(() => {
    engine.tick();
    const snap = engine.snapshot();
    stateCbs.forEach(cb => { try { cb(snap); } catch (e) { console.error(e); } });
  }, 250);

  // 暴露到控制台便于测试：badbadDebug.engine.startWork() 等
  root.badbadDebug = { engine };
})(typeof self !== 'undefined' ? self : this);
