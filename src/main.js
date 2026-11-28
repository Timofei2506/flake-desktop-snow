'use strict';
// Flake — main process. Transparent, click-through snow that settles on real window edges.
const { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');

const IS_MAC = process.platform === 'darwin';

const DEFAULTS = {
  enabled: true,
  density: 150,
  snowfall: 2,          // 1 лёгкий, 2 ровный, 3 метель
  wind: 0,              // -1..1
  windAuto: true,       // ветер сам меняется порывами
  size: 1,
  glow: 0.55,
  floorAccum: 0.65,     // толщина сугроба на подоконниках
  edgeAccum: 0.55,      // снег на кромках окон
  melt: false,          // таяние (весенний режим)
  stick: true,          // липнет к окнам
  frost: 0.25,          // иней по краям экрана
  blur: 0.35,           // размытие фона под слоем снега (эффект глубины)
  timeScale: 1,
  gravity: 1,
  wobble: 1,            // покачивание снежинок
  cursorBlow: true,     // курсор раздувает снег
  lanterns: false,      // гирлянда по краю экрана
  lanternColor: '#FFD166',
  plow: true,           // снегоуборщик при большом сугробе
  plowStyle: 'tractor',
  snowman: true,        // снежки и снеговик
  cursor: 'MITTEN',     // MITTEN | SHOVEL | SNOWBALL | OFF
  hotkeys: { toggle: 'Alt+Shift+S', pause: 'Alt+Shift+P', settings: 'Alt+Shift+C', clear: 'Alt+Shift+X', snowball: 'Alt+Shift+B' },
  trayHint: true,
  autostart: false,
  pauseFullscreen: true,
  energySaver: true,
  monitorMode: 'all',
  toolScale: 1,
  sound: false,
  theme: 'classic',
};

const CONFIG_DIR = app.getPath('userData');
const CONFIG_PATH = path.join(CONFIG_DIR, 'settings.json');

function loadSettings() {
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    return Object.assign({}, DEFAULTS, raw, { hotkeys: Object.assign({}, DEFAULTS.hotkeys, raw.hotkeys || {}) });
  } catch (e) {
    return JSON.parse(JSON.stringify(DEFAULTS));
  }
}

let settings = loadSettings();
let windows = [];        // overlay windows, one per display
let panel = null;        // settings window
let tray = null;
let paused = false;
let tool = null;         // transient tool from shortcuts (snowball etc.)

function saveSettings() {
  try { fs.mkdirSync(CONFIG_DIR, { recursive: true }); fs.writeFileSync(CONFIG_PATH, JSON.stringify(settings, null, 2)); } catch (e) {}
  broadcast('flake:settings', settings);
}

function broadcast(channel, payload) {
  for (const w of windows) { if (!w.isDestroyed()) w.webContents.send(channel, payload); }
  if (panel && !panel.isDestroyed()) panel.webContents.send(channel, payload);
}

function displayFor(mode) {
  const all = screen.getAllDisplays();
  if (mode === 'primary') return [screen.getPrimaryDisplay()];
  if (mode === 'cursor') {
    const p = screen.getCursorScreenPoint();
    const d = screen.getDisplayNearestPoint(p);
    return [d];
  }
  return all;
}

function createOverlays() {
  for (const w of windows) { if (!w.isDestroyed()) w.destroy(); }
  windows = [];
  for (const d of displayFor(settings.monitorMode)) {
    const win = new BrowserWindow({
      x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height,
      transparent: true, frame: false, resizable: false, movable: false, minimizable: false,
      maximizable: false, fullscreenable: false, skipTaskbar: true, hasShadow: false,
      focusable: false, show: false, backgroundColor: '#00000000',
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
      },
    });
    win.setAlwaysOnTop(true, IS_MAC ? 'screen-saver' : 'normal');
    if (IS_MAC && win.setVisibleOnAllWorkspaces) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.setIgnoreMouseEvents(true, { forward: true });
    win.loadFile(path.join(__dirname, 'snow.html'));
    win.once('ready-to-show', () => {
      win.showInactive();
      win.setIgnoreMouseEvents(true, { forward: true });
      win.webContents.send('flake:settings', settings);
      if (paused) win.webContents.send('flake:paused', true);
    });
    win.on('closed', () => { windows = windows.filter((x) => x !== win); });
    windows.push(win);
  }
}

function createPanel() {
  if (panel && !panel.isDestroyed()) { panel.show(); panel.focus(); return; }
  panel = new BrowserWindow({
    width: 980, height: 720, minWidth: 760, minHeight: 560,
    title: 'Flake — настройки',
    backgroundColor: '#0B1220',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  panel.setMenuBarVisibility(false);
  panel.loadFile(path.join(__dirname, 'settings.html'));
  panel.on('closed', () => { panel = null; });
}

function trayIcon() {
  const p = path.join(__dirname, '..', 'assets', IS_MAC ? 'trayTemplate.png' : 'tray.png');
  let img = nativeImage.createFromPath(p);
  if (img.isEmpty()) img = nativeImage.createEmpty();
  if (IS_MAC) img.setTemplateImage(true);
  return img;
}

function buildTray() {
  if (!tray) {
    tray = new Tray(trayIcon());
    tray.on('click', () => togglePause());
  }
  const t = (k) => settings.hotkeys[k].replace(/CommandOrControl/g, IS_MAC ? 'Cmd' : 'Ctrl');
  tray.setToolTip(paused ? 'Flake — на паузе' : 'Flake — снег идёт');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: paused ? '▶ Продолжить снег' : '❄ Пауза', click: () => togglePause() },
    { label: '⚙ Настройки…', accelerator: t('settings'), click: () => createPanel() },
    { type: 'separator' },
    { label: 'Снегопад', submenu: ['Лёгкий', 'Ровный', 'Метель'].map((lbl, i) => ({
      label: lbl, type: 'radio', checked: settings.snowfall === i + 1,
      click: () => { settings.snowfall = i + 1; saveSettings(); },
    })) },
    { label: 'Инструмент', submenu: ['MITTEN', 'SHOVEL', 'SNOWBALL', 'OFF'].map((c) => ({
      label: { MITTEN: 'Варежка', SHOVEL: 'Лопата', SNOWBALL: 'Снежок', OFF: 'Выкл' }[c],
      type: 'radio', checked: settings.cursor === c,
      click: () => { settings.cursor = c; saveSettings(); },
    })) },
    { label: 'Смести весь снег', accelerator: t('clear'), click: () => broadcast('flake:clear') },
    { type: 'separator' },
    { label: 'Запускать при входе', type: 'checkbox', checked: settings.autostart, click: (i) => setAutostart(i.checked) },
    { label: 'Открыть папку настроек', click: () => shell.openPath(CONFIG_DIR) },
    { label: 'О программе', click: () => dialog.showMessageBox({ message: 'Flake', detail: 'Бесплатный снег на рабочем столе.\nФизика снежинок, сугробы на кромках окон, снежки и снеговики.\nMIT License.' }) },
    { type: 'separator' },
    { label: 'Выход', click: () => { app.isQuitting = true; app.quit(); } },
  ]));
}

function togglePause() {
  paused = !paused;
  for (const w of windows) if (!w.isDestroyed()) w.webContents.send('flake:paused', paused);
  buildTray();
}

function setAutostart(on) {
  settings.autostart = on;
  saveSettings();
  app.setLoginItemSettings({ openAtLogin: on, openAsHidden: true, args: ['--hidden'] });
}

// --- IPC -------------------------------------------------------------------
ipcMain.handle('flake:getSettings', () => settings);
ipcMain.on('flake:set', (_e, patch) => {
  const prevMode = settings.monitorMode;
  settings = Object.assign({}, settings, patch, patch.hotkeys ? { hotkeys: Object.assign({}, settings.hotkeys, patch.hotkeys) } : {});
  saveSettings();
  if (patch.monitorMode && patch.monitorMode !== prevMode) createOverlays();
  if (patch.autostart !== undefined) setAutostart(!!patch.autostart);
  if (patch.enabled !== undefined) {
    for (const w of windows) if (!w.isDestroyed()) w[settings.enabled ? 'showInactive' : 'hide']();
  }
  buildTray();
});
ipcMain.on('flake:reset', () => { settings = JSON.parse(JSON.stringify(DEFAULTS)); saveSettings(); createOverlays(); buildTray(); });
ipcMain.on('flake:tool', (_e, t) => { tool = t; });
ipcMain.on('flake:openPanel', () => createPanel());
ipcMain.on('flake:quit', () => { app.isQuitting = true; app.quit(); });
ipcMain.handle('flake:panelBounds', () => (panel && !panel.isDestroyed()) ? panel.getBounds() : null);
ipcMain.handle('flake:displays', () => screen.getAllDisplays().map((d) => ({ id: d.id, bounds: d.bounds, scale: d.scaleFactor, primary: d.id === screen.getPrimaryDisplay().id })));
ipcMain.on('flake:dragging', (_e, dragging, offset) => {
  // пока тянем снеговика — окно должно ловить мышь
  for (const w of windows) if (!w.isDestroyed()) w.setIgnoreMouseEvents(!dragging, { forward: true });
  if (dragging && offset) { tool = 'drag'; }
});


// --- dev: снимки окон для проверки сборки (FLAKE_SHOT=1) ---------------------
async function devShots() {
  const fsx = require('fs');
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await wait(2500);
  try {
    if (panel && !panel.isDestroyed()) {
      const img = await panel.webContents.capturePage();
      fsx.writeFileSync('/tmp/shot_panel.png', img.toPNG());
      for (const tab of ['look', 'wind', 'settle', 'tools', 'fun', 'app']) {
        await panel.webContents.executeJavaScript(`document.querySelector('nav button[data-tab="${tab}"]').click()`);
        await wait(350);
        const im2 = await panel.webContents.capturePage();
        fsx.writeFileSync('/tmp/shot_tab_' + tab + '.png', im2.toPNG());
      }
    }
    for (let i = 0; i < windows.length; i++) {
      const w = windows[i];
      await wait(4000);
      const info = await w.webContents.executeJavaScript('window.__flakeDebug ? window.__flakeDebug() : null').catch((e) => String(e));
      await w.webContents.executeJavaScript('window.__flakeBurst && window.__flakeBurst(14)').catch(() => {});
      await wait(1200);
      await w.webContents.insertCSS('html,body{background:#0a1a2e !important}');
      await wait(500);
      const img = await w.webContents.capturePage({ x: 0, y: 0, width: w.getBounds().width, height: w.getBounds().height });
      fsx.writeFileSync('/tmp/shot_snow_' + i + '.png', img.toPNG());
      fsx.writeFileSync('/tmp/shot_snowinfo_' + i + '.json', JSON.stringify(info));
    }
    const errs = await Promise.all(windows.map((w) => w.webContents.executeJavaScript('window.__flakeErrors || []')));
    fsx.writeFileSync('/tmp/shot_errors.json', JSON.stringify(errs));
  } catch (e) { fsx.writeFileSync('/tmp/shot_errors.json', JSON.stringify([String(e)])); }
  app.isQuitting = true;
  app.quit();
}

// --- lifecycle -------------------------------------------------------------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) { app.quit(); } else {
  app.on('second-instance', () => createPanel());
  app.whenReady().then(() => {
    if (IS_MAC && app.dock) app.dock.hide();
    createOverlays();
    buildTray();
    const hidden = process.argv.includes('--hidden');
    if (!hidden) createPanel();
    if (process.env.FLAKE_SHOT) devShots();
    if (settings.autostart) app.setLoginItemSettings({ openAtLogin: true, openAsHidden: true, args: ['--hidden'] });
    screen.on('display-added', createOverlays);
    screen.on('display-removed', createOverlays);
    screen.on('display-metrics-changed', createOverlays);
  });
  app.on('window-all-closed', (e) => { e.preventDefault && e.preventDefault(); });
  app.on('before-quit', () => { app.isQuitting = true; for (const w of windows) if (!w.isDestroyed()) w.destroy(); });
}
