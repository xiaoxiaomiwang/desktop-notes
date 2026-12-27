// 排序模式端到端测试：默认按结束时间排（auto），拖动后固化为手动（manual），设置里可恢复
// 自包含：临时存储 + 独立端口起 server.js（不碰真实数据）；拖动走真实输入管线
// 用法: npx electron test-sort.js
'use strict';
const { app, BrowserWindow } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = 8791;
const TOKEN = 'b'.repeat(64);
const BASE = `http://localhost:${PORT}`;
const PAGE = `${BASE}/?token=${TOKEN}`;
const today = new Date().toLocaleDateString('sv');
const tomorrow = new Date(Date.now() + 86400000).toLocaleDateString('sv');

// ---------- 隔离服务器 + 种子（带结束时间，覆盖 auto 排序各分支）----------
const storeFile = path.join(os.tmpdir(), `dn-sorttest-${Date.now()}.json`);
const mk = (id, text, sort, extra) => ({
  id, text, type: 'today', createDate: today, dueDate: null, done: false, doneDate: null,
  deferCount: 0, retro: false, recurring: null, log: [], remindedAt: null,
  remindAt: null, firedAt: null, deletedAt: null, purged: false, sort,
  updatedAt: new Date().toISOString(), ...(extra || {}),
});
const SEED = [
  mk('a1', 'A 提醒今天', 10, { remindAt: `${today}T23:30` }),
  mk('b1', 'B 截止今天', 20, { dueDate: today }),
  mk('c1', 'C 截止明天', 30, { dueDate: tomorrow }),
  mk('d1', 'D 无期限', 40),
  mk('e1', 'E 无期限', 50),
];
fs.writeFileSync(storeFile, JSON.stringify({ token: TOKEN, items: SEED }, null, 2));
const server = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', PORT: String(PORT), STORE_FILE: storeFile },
  stdio: 'ignore',
});

app.setPath('userData', path.join(os.tmpdir(), `dn-sorttest-profile-${Date.now()}`));
const logs = [];
let failed = 0;
const assert = (name, cond, detail) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' | ' + detail : ''}`);
  if (!cond) failed++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  let ready = false;
  for (let i = 0; i < 50 && !ready; i++) {
    try { ready = (await fetch(`${BASE}/api/notes?token=${TOKEN}`)).ok; } catch { await sleep(100); }
  }
  if (!ready) throw new Error('隔离服务器未就绪');

  const win = new BrowserWindow({
    show: false, width: 420, height: 900, useContentSize: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  win.webContents.on('console-message', ({ level, message }) => { if (level >= 2) logs.push(message); });
  await win.loadURL(PAGE);
  await sleep(2000);
  const run = (js) => win.webContents.executeJavaScript(js);
  // 真实鼠标输入用 CDP（sendInputEvent 的 move 不带 buttons 按住状态，驱动不了按住拖动）
  win.showInactive(); win.setOpacity(0);
  const dbg = win.webContents.debugger;
  if (!dbg.isAttached()) dbg.attach('1.3');

  const AUTO = ['A 提醒今天', 'B 截止今天', 'C 截止明天', 'D 无期限', 'E 无期限'];
  const orderToday = async () => JSON.parse(await run(`JSON.stringify([...document.querySelectorAll('#list-today .item-text')].map(e => e.textContent.trim()))`));
  const lsSortMode = async () => run(`(JSON.parse(localStorage.getItem('dnWebDB') || '{}').settings || {}).sortMode`);
  const GHOST = '#list-today .item.drag-ghost';
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const rectOf = async (sel) => JSON.parse(await run(`(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return JSON.stringify({ x: r.left, y: r.top, w: r.width, h: r.height }); })()`));

  const realDrag = async (fromSel, toSel, toFrac) => {
    const a = await rectOf(fromSel);
    const b = await rectOf(toSel);
    const x1 = Math.round(a.x + a.w / 2), y1 = Math.round(a.y + Math.min(12, a.h * 0.3));
    const x2 = Math.round(b.x + b.w / 2), y2 = Math.round(b.y + b.h * toFrac);
    await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', buttons: 1, clickCount: 1 });
    await sleep(70);
    await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x2, y: y2, button: 'left', buttons: 1 });
    await sleep(70);
    await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(400);
  };

  // S1 默认 auto：按结束时间升序（提醒优先于截止、早的在前、无期限沉底）
  console.log('初始显示:', (await orderToday()).join(' > '));
  assert('S1 默认按结束时间排序', eq(await orderToday(), AUTO));

  // S2 真实拖 D 到 A 前 → 一拖自动切 manual
  await realDrag('#list-today .item:nth-child(4)', '#list-today .item:nth-child(1)', 0.2);
  console.log('拖后显示:', (await orderToday()).join(' > '), '| mode:', await lsSortMode());
  assert('S2 拖动后固化手动顺序（D 到最前）', eq(await orderToday(), ['D 无期限', 'A 提醒今天', 'B 截止今天', 'C 截止明天', 'E 无期限']));
  assert('S3 拖动后 sortMode 自动变为 manual', (await lsSortMode()) === 'manual');

  // S4 设置面板恢复按结束时间
  await run(`document.getElementById('btn-settings').click()`);
  const restored = await run(`(() => {
    const b = [...document.querySelectorAll('#modal button')].find(x => x.textContent.includes('恢复按结束时间排序'));
    if (!b) return 'NOT-FOUND';
    b.click();
    return 'CLICKED';
  })()`);
  await sleep(400);
  const modeR = await lsSortMode();
  assert('S4 设置面板找到恢复按钮并点击', restored === 'CLICKED', restored);
  assert('S5 恢复后回到按结束时间排序', eq(await orderToday(), AUTO) && (modeR === 'auto' || modeR === undefined));
  await run(`document.querySelector('#modal .m-close').click()`);
  await sleep(200);

  // S6 真实拖 A 到 E 后 → manual
  await realDrag('#list-today .item:nth-child(1)', '#list-today .item:nth-child(5)', 0.85);
  assert('S6 真实拖 A 到末尾固化手动', eq(await orderToday(), [...AUTO.slice(1), 'A 提醒今天']));
  assert('S7 sortMode 已是 manual', (await lsSortMode()) === 'manual');

  // S8 触屏长按拖（合成 touch）：第一条插到第三条前
  const r1 = await rectOf('#list-today .item:nth-child(1)');
  const tx = Math.round(r1.x + r1.w / 2), ty = Math.round(r1.y + Math.min(12, r1.h * 0.3));
  await run(`document.querySelector('#list-today .item:nth-child(1)').dispatchEvent(new PointerEvent('pointerdown', { pointerId: 7, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, clientX: ${tx}, clientY: ${ty}, button: 0, buttons: 1 }))`);
  await sleep(450);
  assert('S8 触屏长按出现 drag-ghost', await run(`!!document.querySelector('${GHOST}')`) === true);
  const r3 = await rectOf('#list-today .item:nth-child(3)');
  const ex = Math.round(r3.x + r3.w / 2), ey = Math.round(r3.y + r3.h * 0.1);
  await run(`document.querySelector('${GHOST}').dispatchEvent(new PointerEvent('pointermove', { pointerId: 7, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, clientX: ${ex}, clientY: ${ey}, button: 0, buttons: 1 }))`);
  await run(`document.querySelector('${GHOST}').dispatchEvent(new PointerEvent('pointerup', { pointerId: 7, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, clientX: ${ex}, clientY: ${ey}, button: 0, buttons: 0 }))`);
  await sleep(400);
  // S6 后顺序 [B,C,D,E,A]，把 B 插到 D 前 → [C,B,D,E,A]
  assert('S9 触屏拖拽生效（B 插到 D 前）', eq(await orderToday(), ['C 截止明天', 'B 截止今天', 'D 无期限', 'E 无期限', 'A 提醒今天']));

  // S10 再次从设置恢复 auto
  await run(`document.getElementById('btn-settings').click()`);
  await run(`[...document.querySelectorAll('#modal button')].find(x => x.textContent.includes('恢复按结束时间排序')).click()`);
  await sleep(400);
  assert('S10 恢复后回到按结束时间排序', eq(await orderToday(), AUTO));

  console.log('JS错误:', logs.length ? logs.join(' | ') : '无');
  console.log(failed === 0 ? '=== ALL PASS ===' : `=== ${failed} FAILED ===`);
  server.kill();
  try { fs.unlinkSync(storeFile); } catch { /* ignore */ }
  app.exit(failed === 0 ? 0 : 1);
}).catch((e) => {
  console.error('TEST-FAIL:', e.message);
  server.kill();
  try { fs.unlinkSync(storeFile); } catch { /* ignore */ }
  app.exit(1);
});
