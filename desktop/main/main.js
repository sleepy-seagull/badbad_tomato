/* ============================================================
 * badbad_tomato 主进程：窗口管理 / 托盘 / 系统通知 / IPC 路由
 * 窗口架构：
 *   - timer   计时悬浮窗（无边框、置顶、可拖动、动态高度）
 *   - mini    最小化小番茄窗（置顶小圆窗，点击恢复）
 *   - overlay 邪番茄覆盖层（透明全屏、点击穿透、悬停可交互）
 *   - panel   数据面板窗（无边框，今日/图鉴/波峰/设置）
 * 计时引擎跑在主进程，关窗/最小化不中断计时。
 * ============================================================ */
'use strict';
const { app, BrowserWindow, Tray, Menu, Notification, screen, dialog, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const { NodeStore } = require('./store');
const Engine = require('./engine');

const APP_ID = 'com.seagull.badbad-tomato';
const PRELOAD = path.join(__dirname, '..', 'preload', 'bridge.js');
const R = p => 'file://' + path.join(__dirname, '..', 'renderer', p).replace(/\\/g, '/');
const ICON = path.join(__dirname, '..', 'assets', 'icon.png'); // 窗口级红番茄图标（任务栏/Alt-Tab）

// 计时窗初始尺寸：宽 372；实际高度由渲染层按内容上报（resize-timer-window）
const TIMER_W = 372, TIMER_H = 470;

let store, engine, tray;
let timerWin, miniWin, overlayWin, panelWin;
let overlayShown = false;
let lastTooltip = '';
let lastDnd = null;

/* ---------- 窗口位置持久化（userData/window-state.json） ---------- */
const winStatePath = () => path.join(app.getPath('userData'), 'window-state.json');
let winState = {};
function loadWinState() { try { winState = JSON.parse(fs.readFileSync(winStatePath(), 'utf8')) || {}; } catch (e) { winState = {}; } }
function saveWinState() { try { fs.writeFileSync(winStatePath(), JSON.stringify(winState)); } catch (e) {} }
function clampToScreen(win) {
  try {
    const b = win.getBounds();
    const displays = screen.getAllDisplays();
    const visible = displays.some(d => {
      const a = d.workArea;
      return b.x >= a.x - 8 && b.y >= a.y - 8 && b.x + b.width <= a.x + a.width + 8 && b.y + b.height <= a.y + a.height + 8;
    });
    if (visible) return;
    const a = screen.getPrimaryDisplay().workArea;
    win.setPosition(a.x + 80, a.y + 80);
  } catch (e) {}
}

/* ---------- 状态广播 ---------- */
function broadcast(channel, payload) {
  [timerWin, miniWin, overlayWin, panelWin].forEach(w => {
    if (w && !w.isDestroyed()) w.webContents.send(channel, payload);
  });
}

const PHASE_LABEL = {
  idle: '待命', work: '专注中', paused: '已暂停', choice: '做个选择',
  break: '休息中', grace: '宽限期', exploded: '已爆炸'
};
function fmtClock(ms) {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  return String(Math.floor(sec / 60)).padStart(2, '0') + ':' + String(sec % 60).padStart(2, '0');
}

function onEngineState(s) {
  broadcast('badbad:state', s);

  // 邪番茄覆盖层显隐
  if (s.evilCount > 0) {
    if (!overlayWin) createOverlay();
    if (!overlayShown) { overlayShown = true; overlayWin.showInactive(); }
  } else if (overlayShown) {
    overlayShown = false;
    overlayWin.setIgnoreMouseEvents(true, { forward: true });
    overlayWin.hide();
  }

  // 托盘 tooltip（秒变化才更新）
  const tip = 'badbad_tomato · ' + (PHASE_LABEL[s.phase] || s.phase) + ' ' + fmtClock(s.remainingMs) +
    (s.evilCount > 0 ? ' · 邪番茄 ' + s.evilCount : '');
  if (tray && tip !== lastTooltip) { lastTooltip = tip; tray.setToolTip(tip); }

  // 托盘免打扰勾选态
  if (s.config.dnd !== lastDnd) { lastDnd = s.config.dnd; rebuildTrayMenu(s); }
}

function onEngineUI(u) {
  // toast / float / sound / shake 发给计时窗；音效同时给覆盖层（邪番茄出生音）
  if (timerWin && !timerWin.isDestroyed()) timerWin.webContents.send('badbad:ui', u);
  if (u.type === 'sound' && overlayWin && !overlayWin.isDestroyed()) overlayWin.webContents.send('badbad:ui', u);
}

function onEngineNotify(n) {
  if (!Notification.isSupported()) return;
  try {
    const no = new Notification({ title: n.title, body: n.body, silent: true });
    no.on('click', () => restoreTimer());
    no.show();
  } catch (e) { /* 通知失败不影响主流程 */ }
}

/* ---------- 窗口 ---------- */
function createTimerWindow() {
  const opts = {
    width: TIMER_W, height: TIMER_H,
    icon: ICON,
    frame: false, transparent: true, resizable: false,
    maximizable: false, fullscreenable: false, minimizable: false,
    alwaysOnTop: true, hasShadow: false,
    skipTaskbar: false, // 主界面运行状态由任务栏红番茄图标代表（此前 true 导致任务栏只在面板打开时才有项）
    webPreferences: { preload: PRELOAD, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  };
  if (winState.timer) { opts.x = winState.timer.x; opts.y = winState.timer.y; }
  timerWin = new BrowserWindow(opts);
  timerWin.loadURL(R('timer/timer.html'));
  // 页面加载完成晚于引擎初始广播，补推一次当前状态，避免初始渲染空白
  timerWin.webContents.on('did-finish-load', () => {
    if (engine) timerWin.webContents.send('badbad:state', engine.snapshot());
    try { timerWin.setIcon(ICON); } catch (e) {} // 任务栏图标偶发被 Windows 图标缓存吞掉，加载后重设一次
  });
  timerWin.on('moved', () => {
    if (timerWin.isMinimized()) return;
    const b = timerWin.getBounds();
    winState.timer = { x: b.x, y: b.y };
    saveWinState();
  });
  timerWin.on('close', e => {
    if (!app.isQuitting) { e.preventDefault(); minimizeTimer(); }
  });
  clampToScreen(timerWin);
}

function createMiniWindow() {
  // 尺寸比卡片本体大一圈：给 hover 放大（scale 1.05）与徽标外溢留边，避免图标被窗口边界切断
  const opts = {
    width: 132, height: 148,
    icon: ICON,
    frame: false, transparent: true, resizable: false,
    alwaysOnTop: true, skipTaskbar: true, hasShadow: false, show: false,
    webPreferences: { preload: PRELOAD, contextIsolation: true, nodeIntegration: false }
  };
  if (winState.mini) { opts.x = winState.mini.x; opts.y = winState.mini.y; }
  miniWin = new BrowserWindow(opts);
  miniWin.loadURL(R('mini/mini.html'));
  miniWin.setIgnoreMouseEvents(false);
  // 补推初始状态：idle 相位下引擎不会周期广播，mini 需拿到首帧才能显示番茄状态图标
  miniWin.webContents.on('did-finish-load', () => {
    if (engine) miniWin.webContents.send('badbad:state', engine.snapshot());
  });
  clampToScreen(miniWin);
}

function createOverlay() {
  const disp = screen.getPrimaryDisplay();
  const b = disp.bounds;
  overlayWin = new BrowserWindow({
    x: b.x, y: b.y, width: b.width, height: b.height,
    icon: ICON,
    frame: false, transparent: true, resizable: false, movable: false,
    alwaysOnTop: true, skipTaskbar: true, hasShadow: false, show: false,
    // overlay 永不聚焦（showInactive + 点击穿透），必须关掉后台节流，
    // 否则 rAF 被压到约 1fps：漂浮/碰撞/排斥全部近乎冻结
    webPreferences: { preload: PRELOAD, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  });
  overlayWin.loadURL(R('overlay/overlay.html'));
  overlayWin.setIgnoreMouseEvents(true, { forward: true });
  // screen-saver 级置顶：普通 alwaysOnTop 会被截图工具/全屏应用压沉到桌面层级
  overlayWin.setAlwaysOnTop(true, 'screen-saver');
  overlayWin.on('show', () => overlayWin.setAlwaysOnTop(true, 'screen-saver'));
  // 退出（isQuitting）时放行 close：否则 app.quit() 会被拦截，垃圾桶窗口遗留在桌面
  overlayWin.on('close', e => {
    if (!app.isQuitting) { e.preventDefault(); overlayWin.hide(); overlayShown = false; }
  });
  screen.on('display-metrics-changed', () => {
    if (!overlayWin || overlayWin.isDestroyed()) return;
    const nb = screen.getPrimaryDisplay().bounds;
    overlayWin.setBounds(nb);
  });
}

function createPanelWindow() {
  if (panelWin) { panelWin.show(); panelWin.focus(); return; }
  // 高度不超过工作区，避免窗口底端被屏幕/任务栏切掉
  const wa = screen.getPrimaryDisplay().workArea;
  const opts = {
    width: Math.min(440, wa.width - 40), height: Math.min(720, wa.height - 40),
    minWidth: 380, minHeight: 560,
    icon: ICON,
    frame: false, transparent: true, resizable: true,
    // 附属页面语义：挂到计时窗名下（Win32 所属窗口，层级依附主窗），
    // 且不占任务栏入口——任务栏只保留计时窗一个红番茄进程符
    parent: timerWin || undefined,
    skipTaskbar: true,
    webPreferences: { preload: PRELOAD, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  };
  if (winState.panel) { opts.x = winState.panel.x; opts.y = winState.panel.y; }
  panelWin = new BrowserWindow(opts);
  panelWin.loadURL(R('panel/panel.html'));
  panelWin.on('moved', () => {
    const b = panelWin.getBounds();
    winState.panel = { x: b.x, y: b.y };
    saveWinState();
  });
  panelWin.on('close', e => {
    if (!app.isQuitting) { e.preventDefault(); panelWin.hide(); }
  });
  clampToScreen(panelWin); // 修复历史保存的位置把窗口顶出屏幕导致内容被切
}

function minimizeTimer() {
  if (timerWin) timerWin.hide();
  if (miniWin) miniWin.showInactive();
}

function restoreTimer() {
  if (miniWin) miniWin.hide();
  if (timerWin) { timerWin.show(); timerWin.focus(); }
}

function openPanel() {
  createPanelWindow();
  if (panelWin) { clampToScreen(panelWin); panelWin.show(); panelWin.focus(); }
}

/* ---------- 托盘 ---------- */
function rebuildTrayMenu(state) {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '显示计时窗', click: restoreTimer },
    { label: '数据面板', click: openPanel },
    { type: 'separator' },
    { label: '清除邪番茄' + (state && state.evilCount > 0 ? '（' + state.evilCount + ' 只）' : ''), enabled: !!(state && state.evilCount > 0), click: () => engine.clearEvils() },
    { label: '免打扰模式（不繁衍邪番茄）', type: 'checkbox', checked: !!(state && state.config && state.config.dnd), click: mi => engine.setConfig('dnd', mi.checked) },
    { type: 'separator' },
    { label: '退出 badbad_tomato', click: () => app.quit() }
  ]));
}

function createTray() {
  const iconPath = path.join(__dirname, '..', 'assets', 'tray.png');
  tray = new Tray(iconPath);
  tray.setToolTip('badbad_tomato');
  rebuildTrayMenu(null);
  tray.on('click', restoreTimer);
  tray.on('double-click', openPanel);
}

/* ---------- 导出 ---------- */
function exportData(kind) {
  const data = engine.getPanelData();
  if (kind === 'json') {
    const full = { config: data.config, stats: data.stats, daily: data.daily, history: data.history, continueEvents: data.continueEvents, recentTasks: data.recentTasks };
    dialog.showSaveDialog(panelWin, {
      title: '导出 badbad_tomato 数据',
      defaultPath: 'badbad_tomato_data.json',
      filters: [{ name: 'JSON', extensions: ['json'] }]
    }).then(r => {
      if (r.canceled || !r.filePath) return;
      fs.writeFileSync(r.filePath, JSON.stringify(full, null, 2), 'utf8');
      if (panelWin) panelWin.webContents.send('badbad:ui', { type: 'toast', msg: '已导出 JSON', kind: 'good' });
    }).catch(() => {});
  } else {
    const rows = [['类型', '时间', '任务', '时长(分钟)', '等级']];
    data.history.forEach(h => rows.push([
      h.type === 'complete' ? '完成' : '爆炸',
      new Date(h.ts).toLocaleString('zh-CN'),
      h.task || '', h.minutes, 'L' + h.level
    ]));
    dialog.showSaveDialog(panelWin, {
      title: '导出番茄图鉴 CSV',
      defaultPath: 'badbad_tomato_history.csv',
      filters: [{ name: 'CSV', extensions: ['csv'] }]
    }).then(r => {
      if (r.canceled || !r.filePath) return;
      fs.writeFileSync(r.filePath, '\uFEFF' + rows.map(rw => rw.join(',')).join('\n'), 'utf8');
      if (panelWin) panelWin.webContents.send('badbad:ui', { type: 'toast', msg: '已导出 CSV', kind: 'good' });
    }).catch(() => {});
  }
}

/* ---------- IPC 路由 ---------- */
function setupIPC() {
  ipcMain.on('badbad:action', (e, name, payload) => {
    switch (name) {
      case 'start-work': engine.startWork(payload && payload.totalMin); break;
      case 'pause-work': engine.pauseWork(); break;
      case 'resume-work': engine.resumeWork(); break;
      case 'end-round': engine.endRound(); break;
      case 'skip-break': engine.skipBreak(); break;
      case 'extend-work': engine.extendWork(); break;
      case 'use-reserve': engine.useReserve(payload && payload.min); break;
      case 'begin-break': engine.beginBreak(); break;
      case 'set-task': engine.setTask(payload); break;
      case 'set-config': engine.setConfig(payload.key, payload.value); break;
      case 'clear-data': engine.clearData(); break;
      case 'demo-rhythm': engine.loadDemoRhythm(); break;
      case 'evil-clicked': engine.evilClicked(); break;
      case 'trash-evil': engine.trashEvil(payload && payload.slot); break;
      case 'clear-evils': engine.clearEvils(); break;
      case 'minimize-timer': minimizeTimer(); break;
      case 'restore-timer': restoreTimer(); break;
      case 'mini-drag-move':
        // 自实现拖动：渲染层传增量，主进程移动窗口（避免 app-region:drag 吞点击）
        if (miniWin && !miniWin.isDestroyed() && payload) {
          const b = miniWin.getBounds();
          miniWin.setPosition(Math.round(b.x + payload.dx), Math.round(b.y + payload.dy), false);
        }
        break;
      case 'mini-drag-end':
        if (miniWin && !miniWin.isDestroyed()) {
          const b = miniWin.getBounds();
          winState.mini = { x: b.x, y: b.y };
          saveWinState();
        }
        break;
      case 'open-panel': openPanel(); break;
      case 'export-json': exportData('json'); break;
      case 'export-csv': exportData('csv'); break;
      case 'panel-close': if (panelWin) panelWin.hide(); break;
      case 'panel-minimize': if (panelWin) panelWin.minimize(); break;
      case 'resize-timer-window':
        if (timerWin && payload && payload.h) {
          const b = timerWin.getBounds();
          const wantH = Math.max(400, Math.min(760, Math.round(payload.h)));
          if (Math.abs(b.height - wantH) > 1) timerWin.setBounds({ x: b.x, y: b.y, width: TIMER_W, height: wantH });
        }
        break;
      case 'overlay-interact':
        if (overlayWin) overlayWin.setIgnoreMouseEvents(!payload, { forward: !payload });
        break;
      case 'quit-app': app.quit(); break;
    }
  });

  ipcMain.handle('badbad:panel-data', () => engine.getPanelData());
}

/* ---------- 应用生命周期 ---------- */
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', restoreTimer);

  app.whenReady().then(() => {
    app.setAppUserModelId(APP_ID);
    loadWinState();
    store = new NodeStore(app.getPath('userData'));
    engine = new Engine(store);
    engine.on('state', onEngineState);
    engine.on('ui', onEngineUI);
    engine.on('notify', onEngineNotify);
    setupIPC();
    createTimerWindow();
    createMiniWindow();
    createTray();
    engine.restore();

    // 心跳：主进程权威计时
    setInterval(() => engine.tick(), 250);

    app.on('before-quit', () => {
      app.isQuitting = true;
      store.flush();
      saveWinState();
    });
  });

  app.on('window-all-closed', e => { /* 常驻托盘，不退出 */ });
}
