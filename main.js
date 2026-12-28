// 桌面钉住记事本 - 主进程
// 职责：无边框置顶窗口、托盘、系统通知、窗口尺寸调节、notes.json 原子读写
const { app, BrowserWindow, Tray, Menu, Notification, ipcMain, dialog, screen } = require('electron');
const path = require('path');
const fs = require('fs');

const DATA_FILE = () => path.join(app.getPath('userData'), 'notes.json');
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const MIN_W = 300, MIN_H = 420, MAX_W = 1200, MAX_H = 2000;
// macOS 的 screen-saver 层会盖住 Chromium 的日期和时间选择器。floating 仍置顶于普通窗口。
const PINNED_LEVEL = process.platform === 'darwin' ? 'floating' : 'screen-saver';

const DEFAULT_SETTINGS = {
  themeMode: 'auto',
  bgColor: '',
  opacity: 1,
  fontSize: 14,
  remindEnabled: true,
  remindPreset: 'day1_9am',
  window: { x: 120, y: 120, width: 380, height: 680, alwaysOnTop: true },
};

function localDateStr(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function defaultData() {
  return { version: 1, settings: JSON.parse(JSON.stringify(DEFAULT_SETTINGS)), items: [] };
}

// @CfSecAICode 遵循消费金融安全编码 SEC-INPUT-001: 落盘前按白名单字段净化外部输入数据，类型不匹配一律回退默认值
function sanitizeData(raw) {
  const out = defaultData();
  if (!raw || typeof raw !== 'object') return out;
  const s = raw.settings || {};
  if (typeof s.themeMode === 'string' && s.themeMode.length <= 20) out.settings.themeMode = s.themeMode;
  if (['auto', 'manual'].includes(s.sortMode)) out.settings.sortMode = s.sortMode; // 排序方式：auto=按结束时间，manual=手动拖动
  if (typeof s.bgColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(s.bgColor)) out.settings.bgColor = s.bgColor;
  if (typeof s.opacity === 'number' && s.opacity >= 0.3 && s.opacity <= 1) out.settings.opacity = s.opacity;
  if (typeof s.fontSize === 'number' && s.fontSize >= 12 && s.fontSize <= 22) out.settings.fontSize = s.fontSize;
  if (typeof s.remindEnabled === 'boolean') out.settings.remindEnabled = s.remindEnabled;
  if (['day1_9am', 'day0_9am', 'hour2'].includes(s.remindPreset)) out.settings.remindPreset = s.remindPreset;
  if (typeof s.demoSeeded === 'boolean') out.settings.demoSeeded = s.demoSeeded;
  if (typeof s.syncUrl === 'string' && /^https?:\/\/[\w.\-:]+\/?$/.test(s.syncUrl)) out.settings.syncUrl = s.syncUrl.replace(/\/+$/, '');
  if (typeof s.syncToken === 'string' && /^[a-zA-Z0-9]{16,128}$/.test(s.syncToken)) out.settings.syncToken = s.syncToken;
  if (s.window && typeof s.window === 'object') {
    for (const k of ['x', 'y', 'width', 'height']) {
      if (typeof s.window[k] === 'number' && Number.isFinite(s.window[k])) {
        out.settings.window[k] = Math.round(s.window[k]);
      }
    }
    if (typeof s.window.alwaysOnTop === 'boolean') out.settings.window.alwaysOnTop = s.window.alwaysOnTop;
  }
  if (Array.isArray(raw.items)) {
    raw.items.forEach((it, i) => {
      if (!it || typeof it !== 'object' || typeof it.id !== 'string' || !it.id || it.id.length > 64) return;
      out.items.push({
        id: it.id,
        text: typeof it.text === 'string' ? it.text.slice(0, 500) : '',
        type: it.type === 'longterm' ? 'longterm' : 'today',
        createDate: typeof it.createDate === 'string' && DATE_RE.test(it.createDate) ? it.createDate : localDateStr(new Date()),
        dueDate: typeof it.dueDate === 'string' && DATE_RE.test(it.dueDate) ? it.dueDate : null,
        done: !!it.done,
        doneDate: typeof it.doneDate === 'string' && DATE_RE.test(it.doneDate) ? it.doneDate : null,
        deferCount: typeof it.deferCount === 'number' && it.deferCount >= 0 ? Math.min(Math.round(it.deferCount), 9999) : 0,
        retro: !!it.retro,
        recurring: it.recurring === 'daily' ? 'daily' : null, // 每日打卡型习惯
        log: Array.isArray(it.log)
          ? Array.from(new Set(it.log.filter((d) => typeof d === 'string' && DATE_RE.test(d)))).sort().slice(-999)
          : [],
        remindedAt: typeof it.remindedAt === 'string' && DATE_RE.test(it.remindedAt) ? it.remindedAt : null,
        remindAt: typeof it.remindAt === 'string' && DATETIME_RE.test(it.remindAt) ? it.remindAt : null, // 每条备忘录的自定义提醒时间
        firedAt: typeof it.firedAt === 'string' && DATETIME_RE.test(it.firedAt) ? it.firedAt : null,
        updatedAt: typeof it.updatedAt === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(it.updatedAt) ? it.updatedAt : null, // 多设备同步：条目最后修改时间
        deletedAt: typeof it.deletedAt === 'string' && DATE_RE.test(it.deletedAt) ? it.deletedAt : null,
        purged: !!it.purged, // 彻底删除墓碑：随同步传播，各端隐藏
        sort: typeof it.sort === 'number' && Number.isFinite(it.sort) ? it.sort : i,
      });
    });
  }
  return out;
}

function loadFromDisk() {
  try {
    const raw = JSON.parse(fs.readFileSync(DATA_FILE(), 'utf8'));
    return sanitizeData(raw);
  } catch {
    return defaultData();
  }
}

// 原子写：先写临时文件再 rename，避免断电/崩溃产生半截文件
function saveToDisk(data) {
  const file = DATA_FILE();
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

let win = null;
let tray = null;
let isQuitting = false;

function saveWindowState() {
  try {
    const data = loadFromDisk();
    const b = win.getBounds();
    if (Number.isFinite(b.x) && Number.isFinite(b.y)) {
      data.settings.window = { x: b.x, y: b.y, width: b.width, height: b.height, alwaysOnTop: win.isAlwaysOnTop() };
    }
    saveToDisk(data);
  } catch { /* 忽略状态保存失败 */ }
}

function createWindow() {
  const data = loadFromDisk();
  const w = data.settings.window;
  const workArea = screen.getPrimaryDisplay().workArea;

  win = new BrowserWindow({
    width: Math.min(Math.max(w.width || 380, MIN_W), MAX_W),
    height: Math.min(Math.max(w.height || 680, MIN_H), MAX_H),
    x: Number.isFinite(w.x) ? w.x : workArea.x + 80,
    y: Number.isFinite(w.y) ? w.y : workArea.y + 80,
    frame: false,
    transparent: true,
    resizable: true, // 允许系统原生边缘/四角拖拽调整窗口大小
    maximizable: false,
    fullscreenable: false,
    show: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.setAlwaysOnTop(!!w.alwaysOnTop, PINNED_LEVEL);
  win.setMinimumSize(MIN_W, MIN_H);
  win.setMaximumSize(MAX_W, MAX_H);
  win.setOpacity(typeof data.settings.opacity === 'number' ? data.settings.opacity : 1);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  // 渲染进程控制台/报错转发到主进程日志，便于诊断"窗口卡死"类问题
  win.webContents.on('console-message', (e) => {
    if (e.level >= 2) console.log('[renderer]', e.message);
  });
  win.on('render-process-gone', (_e, details) => console.log('[renderer-gone]', details.reason));
  win.on('unresponsive', () => console.log('[window-unresponsive] 渲染进程无响应'));
  win.on('close', (e) => {
    saveWindowState();
    if (!isQuitting) { e.preventDefault(); win.hide(); } // 点 X = 隐藏到托盘保活
  });
}

function createTray() {
  tray = new Tray(path.join(__dirname, 'icon.png'));
  tray.setToolTip('桌面记事本');
  tray.on('click', () => { win.isVisible() ? win.hide() : win.show(); });
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '显示/隐藏记事本', click: () => { win.isVisible() ? win.hide() : win.show(); } },
    { type: 'separator' },
    { label: '退出', click: () => { isQuitting = true; app.quit(); } },
  ]));
}

// ---------- IPC ----------
ipcMain.handle('notes:load', () => loadFromDisk());

ipcMain.handle('notes:save', (_e, data) => {
  const clean = sanitizeData(data);
  // window 状态由主进程管理，防止渲染端旧数据覆盖最新窗口位置
  const disk = loadFromDisk();
  clean.settings.window = disk.settings.window;
  saveToDisk(clean);
  return { ok: true };
});

ipcMain.handle('notes:notify', (_e, title, body) => {
  if (typeof title !== 'string' || typeof body !== 'string') return { ok: false };
  const n = new Notification({ title: title.slice(0, 120), body: body.slice(0, 300) });
  n.on('click', () => win && win.show());
  n.show();
  return { ok: true };
});

ipcMain.handle('notes:get-pinned', () => (win ? win.isAlwaysOnTop() : false));

ipcMain.handle('notes:set-pinned', (_e, v) => {
  win.setAlwaysOnTop(!!v, PINNED_LEVEL);
  return { ok: true, pinned: !!v };
});

ipcMain.handle('notes:set-opacity', (_e, v) => {
  const o = typeof v === 'number' && v >= 0.3 && v <= 1 ? v : 1;
  win.setOpacity(o);
  return { ok: true };
});

ipcMain.handle('notes:resize-by', (_e, dx, dy) => {
  const b = win.getBounds();
  const nb = {
    x: b.x, y: b.y,
    width: Math.min(Math.max(Math.round(b.width + (Number(dx) || 0)), MIN_W), MAX_W),
    height: Math.min(Math.max(Math.round(b.height + (Number(dy) || 0)), MIN_H), MAX_H),
  };
  win.setBounds(nb);
  return { ok: true };
});

ipcMain.handle('notes:export', async (_e, json) => {
  const r = await dialog.showSaveDialog(win, {
    defaultPath: `desktop-notes-backup-${localDateStr(new Date()).replace(/-/g, '')}.json`,
    filters: [{ name: 'JSON', extensions: ['json'] }],
  });
  if (r.canceled || !r.filePath) return { ok: false };
  fs.writeFileSync(r.filePath, String(json), 'utf8');
  return { ok: true, path: r.filePath };
});

ipcMain.handle('notes:import', async () => {
  const r = await dialog.showOpenDialog(win, {
    filters: [{ name: 'JSON', extensions: ['json'] }],
    properties: ['openFile'],
  });
  if (r.canceled || !r.filePaths || !r.filePaths[0]) return { ok: false };
  try {
    const content = fs.readFileSync(r.filePaths[0], 'utf8');
    JSON.parse(content); // 校验是合法 JSON，失败抛错
    return { ok: true, data: content };
  } catch (err) {
    return { ok: false, error: String(err && err.message) };
  }
});

ipcMain.on('notes:hide', () => win && win.hide());
ipcMain.on('notes:minimize', () => win && win.minimize());
ipcMain.on('notes:quit', () => { isQuitting = true; app.quit(); });

// ---------- 生命周期 ----------
app.whenReady().then(() => {
  Menu.setApplicationMenu(null); // 去掉默认菜单栏
  createWindow();
  createTray();
  app.on('activate', () => { if (win) win.show(); });
});

app.on('before-quit', () => { isQuitting = true; if (win) saveWindowState(); });
app.on('window-all-closed', () => { /* 托盘保活，不退出 */ });
