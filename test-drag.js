// 拖拽排序端到端测试（Pointer Events：鼠标按住移动即拖 / 触屏长按拖 / 跨区互转）
// 自包含：临时存储 + 独立端口起 server.js，不碰真实数据
// 鼠标路径用 webContents.sendInputEvent 注入真实输入（走 Chromium 完整事件管线：
//   真实 pointer 事件 / 指针捕获 / click / dblclick 生成——合成 dispatchEvent 会绕过
//   浏览器判定造成假通过，上轮教训）
// 触屏路径用合成 PointerEvent(pointerType:'touch')：触屏逻辑全在应用层，无浏览器内部依赖
// 用法: npx electron test-drag.js
'use strict';
const { app, BrowserWindow } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = 8790;
const TOKEN = 'a'.repeat(64);
const BASE = `http://localhost:${PORT}`;
const PAGE = `${BASE}/?token=${TOKEN}`;
const today = new Date().toLocaleDateString('sv');

// ---------- 隔离服务器：临时存储 + 种子数据 ----------
const storeFile = path.join(os.tmpdir(), `dn-dragtest-${Date.now()}.json`);
const mk = (id, text, type, sort) => ({
  id, text, type, createDate: today, dueDate: null, done: false, doneDate: null,
  deferCount: 0, retro: false, recurring: null, log: [], remindedAt: null,
  remindAt: null, firedAt: null, deletedAt: null, purged: false, sort,
  updatedAt: new Date().toISOString(),
});
const SEED = [
  mk('t1', 'T1 晨跑', 'today', 0),
  mk('t2', 'T2 写周报', 'today', 1),
  mk('t3', 'T3 采购食材', 'today', 2),
  mk('t4', 'T4 复习英语', 'today', 3),
  mk('l1', 'L1 年度体检', 'longterm', 0),
  mk('l2', 'L2 学吉他', 'longterm', 1),
];
fs.writeFileSync(storeFile, JSON.stringify({ token: TOKEN, items: SEED }, null, 2));
const server = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', PORT: String(PORT), STORE_FILE: storeFile },
  stdio: 'ignore',
});

app.setPath('userData', path.join(os.tmpdir(), `dn-dragtest-profile-${Date.now()}`));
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
  await sleep(2000); // 等 init 同步拉种子数据
  const run = (js) => win.webContents.executeJavaScript(js);

  // 真实鼠标输入用 CDP Input.dispatchMouseEvent（走 Chromium 完整输入管线、显式携带按住状态）。
  // 不用 webContents.sendInputEvent：其 mouseMove 不带 buttons 按住状态（=0）且延迟派发，驱动不了按住拖动
  win.showInactive(); win.setOpacity(0); // 透明显示不扰民
  const dbg = win.webContents.debugger;
  if (!dbg.isAttached()) dbg.attach('1.3');
  const mPress = async (x, y, clickCount = 1) => { await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', x: Math.round(x), y: Math.round(y), button: 'left', buttons: 1, clickCount }); await sleep(70); };
  const mMove = async (x, y) => { await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(x), y: Math.round(y), button: 'left', buttons: 1 }); await sleep(70); };
  const mRelease = async (x, y, clickCount = 1) => { await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', x: Math.round(x), y: Math.round(y), button: 'left', buttons: 0, clickCount }); await sleep(70); };
  const mClick = async (x, y, clickCount = 1) => { await mPress(x, y, clickCount); await mRelease(x, y, clickCount); };

  // ---------- 通用断言/取值 ----------
  const rectOf = async (sel) => JSON.parse(await run(`(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return JSON.stringify({ x: r.left, y: r.top, w: r.width, h: r.height }); })()`));
  const orderToday = async () => JSON.parse(await run(`JSON.stringify([...document.querySelectorAll('#list-today .item-text')].map(e => e.textContent.trim()))`));
  const orderLong = async () => JSON.parse(await run(`JSON.stringify([...document.querySelectorAll('#list-long .item-text')].map(e => e.textContent.trim()))`));
  const lsSortMode = async () => run(`(JSON.parse(localStorage.getItem('dnWebDB') || '{}').settings || {}).sortMode`);
  const lsDone = async (id) => run(`(JSON.parse(localStorage.getItem('dnWebDB') || '{}').items.find(i => i.id === '${id}') || {}).done`);
  const GHOST = '#list-today .item.drag-ghost, #list-long .item.drag-ghost';
  const T1 = 'T1 晨跑', T2 = 'T2 写周报', T3 = 'T3 采购食材', T4 = 'T4 复习英语';
  const L1 = 'L1 年度体检', L2 = 'L2 学吉他';
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  // ---------- P：前置 ----------
  assert('P0 真实输入注入可用（pointerdown 到达页面）', await (async () => {
    await run(`window.__pd = 0; document.addEventListener('pointerdown', () => window.__pd++, true);`);
    await mClick(10, 10);
    let n = await run('window.__pd');
    if (n === 0) { win.setOpacity(1); await sleep(300); await mClick(10, 10); n = await run('window.__pd'); }
    return n > 0;
  })());
  assert('P1 种子数据渲染（今日 4 条）', eq(await orderToday(), [T1, T2, T3, T4]));
  assert('P2 种子数据渲染（长期 2 条）', eq(await orderLong(), [L1, L2]));
  const modeP = await lsSortMode();
  assert('P3 排序模式默认 auto', modeP === undefined || modeP === 'auto', String(modeP));

  // ---------- 合成触屏事件工具 ----------
  const touchDown = async (sel) => {
    const r = await rectOf(sel);
    const x = Math.round(r.x + r.w / 2), y = Math.round(r.y + Math.min(12, r.h * 0.3));
    await run(`document.querySelector('${sel}').dispatchEvent(new PointerEvent('pointerdown', { pointerId: 7, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, clientX: ${x}, clientY: ${y}, button: 0, buttons: 1 }))`);
    return { x, y };
  };
  const touchMove = async (sel, frac) => {
    const r = await rectOf(sel);
    const x = Math.round(r.x + r.w / 2), y = Math.round(r.y + r.h * frac);
    await run(`document.querySelector('${GHOST}').dispatchEvent(new PointerEvent('pointermove', { pointerId: 7, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, clientX: ${x}, clientY: ${y}, button: 0, buttons: 1 }))`);
    return { x, y };
  };
  const touchUp = async (x, y) => {
    await run(`document.querySelector('${GHOST}').dispatchEvent(new PointerEvent('pointerup', { pointerId: 7, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, clientX: ${x}, clientY: ${y}, button: 0, buttons: 0 }))`);
  };

  // ---------- E：触屏长按后挪回原位松手 → 无变化、不切手动 ----------
  const press = await touchDown('#list-today .item:nth-child(1)');
  await sleep(450);
  assert('E1 触屏长按 350ms 出现 drag-ghost', await run(`!!document.querySelector('${GHOST}')`) === true);
  const rE = await rectOf('#list-today .item:nth-child(1)');
  await run(`document.querySelector('${GHOST}').dispatchEvent(new PointerEvent('pointermove', { pointerId: 7, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, clientX: ${press.x}, clientY: ${Math.round(rE.y + rE.h * 0.9)}, button: 0, buttons: 1 }))`);
  await run(`document.querySelector('${GHOST}').dispatchEvent(new PointerEvent('pointermove', { pointerId: 7, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, clientX: ${press.x}, clientY: ${press.y}, button: 0, buttons: 1 }))`);
  await touchUp(press.x, press.y);
  await sleep(400);
  assert('E2 原地松手顺序不变', eq(await orderToday(), [T1, T2, T3, T4]));
  const modeE = await lsSortMode();
  assert('E3 原地松手不误切手动排序', modeE === undefined || modeE === 'auto', String(modeE));

  // ---------- D：触屏长按前滑动（列表滚动）→ 拖拽取消 ----------
  const d0 = await touchDown('#list-today .item:nth-child(1)');
  const dBelow = await rectOf('#list-today .item:nth-child(2)');
  const dy = Math.round(dBelow.y + dBelow.h * 0.5);
  await run(`document.querySelector('#list-today .item:nth-child(1)').dispatchEvent(new PointerEvent('pointermove', { pointerId: 7, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, clientX: ${d0.x}, clientY: ${dy}, button: 0, buttons: 1 }))`);
  assert('D1 长按前滑动：拖拽不激活（无 ghost）', await run(`!document.querySelector('${GHOST}')`) === true);
  await run(`document.querySelector('#list-today .item:nth-child(1)').dispatchEvent(new PointerEvent('pointerup', { pointerId: 7, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, clientX: ${d0.x}, clientY: ${dy}, button: 0, buttons: 0 }))`);
  await sleep(300);
  assert('D2 滑动取消后顺序不变', eq(await orderToday(), [T1, T2, T3, T4]));

  // ---------- B：触屏长按拖拽（第1条 → 第3条前）+ 落位 click 被吞 ----------
  await touchDown('#list-today .item:nth-child(1)');
  await sleep(450);
  assert('B1 触屏长按出现 drag-ghost', await run(`!!document.querySelector('${GHOST}')`) === true);
  const bEnd = await touchMove('#list-today .item:nth-child(3)', 0.1);
  assert('B2 落点指示线 drop-above', await run(`!!document.querySelector('#list-today .item:nth-child(3).drop-above')`) === true);
  await run(`(() => {
    document.querySelector('${GHOST}').dispatchEvent(new PointerEvent('pointerup', { pointerId: 7, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, clientX: ${bEnd.x}, clientY: ${bEnd.y}, button: 0, buttons: 0 }));
    // 模拟浏览器在触屏松手后派发的落位 click（正落在第3条 checkbox 上），应被吞掉
    document.querySelector('#list-today .item:nth-child(3) .checkbox').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  })()`);
  await sleep(400);
  assert('B3 触屏拖拽排序生效（T1 插到 T3 前）', eq(await orderToday(), [T2, T1, T3, T4]));
  assert('B4 落位 click 被吞（T3 勾选状态不变）', (await lsDone('t3')) === false);

  // ---------- C：触屏拖到末条下半 → 移到末尾 ----------
  await touchDown('#list-today .item:nth-child(1)');
  await sleep(450);
  const cEnd = await touchMove('#list-today .item:nth-child(4)', 0.9);
  assert('C1 末条 drop-below 指示线', await run(`!!document.querySelector('#list-today .item:nth-child(4).drop-below')`) === true);
  await touchUp(cEnd.x, cEnd.y);
  await sleep(400);
  assert('C2 触屏拖到末尾生效', eq(await orderToday(), [T1, T3, T4, T2]));

  // ---------- A：真实鼠标拖拽（Chromium 完整管线）----------
  const realDrag = async (fromSel, toSel, toFrac) => {
    const a = await rectOf(fromSel);
    const b = await rectOf(toSel);
    const x1 = a.x + a.w / 2, y1 = a.y + Math.min(12, a.h * 0.3);
    const x2 = b.x + b.w / 2, y2 = b.y + b.h * toFrac;
    await mPress(x1, y1);
    await mMove(x2, y2);
    return { x2, y2 };
  };
  const a1 = await realDrag('#list-today .item:nth-child(1)', '#list-today .item:nth-child(3)', 0.8);
  // 落在 T4 下半 = 插到 T4 之后，插入线画在下一条（T2）上方
  assert('A1 真实鼠标拖拽激活（ghost + 落点指示线）',
    await run(`!!document.querySelector('#list-today .item:nth-child(1).drag-ghost') && !!document.querySelector('#list-today .item:nth-child(4).drop-above')`) === true);
  await mRelease(a1.x2, a1.y2);
  await sleep(400);
  assert('A2 真实鼠标拖拽排序生效（T1 移到 T4 后）', eq(await orderToday(), [T3, T4, T1, T2]));

  // ---------- A3：真实鼠标移动 3px 不激活 ----------
  const a3r = await rectOf('#list-today .item:nth-child(1)');
  const ax = Math.round(a3r.x + a3r.w / 2), ay = Math.round(a3r.y + Math.min(12, a3r.h * 0.3));
  await mPress(ax, ay);
  await mMove(ax + 3, ay + 2);
  assert('A3 移动 3px 不足阈值不激活', await run(`!document.querySelector('${GHOST}')`) === true);
  await mRelease(ax + 3, ay + 2);
  await sleep(300);
  assert('A4 未激活松手顺序不变', eq(await orderToday(), [T3, T4, T1, T2]));

  // ---------- R：真实双击编辑 / 真实点击勾选（拖拽改造不得破坏）----------
  const r1r = await rectOf('#list-today .item:nth-child(1)');
  const rx = Math.round(r1r.x + r1r.w / 2), ry = Math.round(r1r.y + Math.min(12, r1r.h * 0.3));
  await mClick(rx, ry, 1);
  await mClick(rx, ry, 2);
  await sleep(300);
  assert('R1 真实双击打开编辑弹窗（dblclick 未被拖拽改造破坏）',
    await run(`!document.getElementById('modal-mask').hidden && !!document.querySelector('#modal textarea')`) === true);
  await run(`document.querySelector('#modal .m-close').click()`);
  await sleep(200);
  assert('R2 关闭编辑弹窗', await run(`document.getElementById('modal-mask').hidden`) === true);

  const cb1 = await rectOf('#list-today .item:nth-child(1) .checkbox');
  await mClick(cb1.x + cb1.w / 2, cb1.y + cb1.h / 2);
  await sleep(400);
  assert('R3 真实点击 checkbox 勾选生效', (await lsDone('t3')) === true);
  const cb2 = await rectOf('#list-today .item:nth-child(1) .checkbox');
  await mClick(cb2.x + cb2.w / 2, cb2.y + cb2.h / 2);
  await sleep(400);
  assert('R4 再点取消勾选', (await lsDone('t3')) === false);

  // ---------- F：真实拖到另一分区 → 确认互转（先取消再确认）----------
  const f1 = await realDrag('#list-today .item:nth-child(1)', '#list-long', 0.5);
  assert('F1 拖到长期区整区高亮 drag-over', await run(`document.getElementById('list-long').classList.contains('drag-over')`) === true);
  await mRelease(f1.x2, f1.y2);
  await sleep(350); // 等吞 click 时间窗过去
  assert('F2 跨区松手弹出确认弹窗', await run(`!document.getElementById('modal-mask').hidden`) === true);
  assert('F3 弹窗文案正确（转为长期计划）', await run(`document.getElementById('modal').textContent.includes('转为长期计划')`) === true);
  await run(`[...document.querySelectorAll('#modal button')].find(b => b.textContent.trim() === '取消').click()`);
  await sleep(300);
  assert('F4 取消互转：今日区不变', eq(await orderToday(), [T3, T4, T1, T2]));

  const f2 = await realDrag('#list-today .item:nth-child(1)', '#list-long', 0.5);
  await mRelease(f2.x2, f2.y2);
  await sleep(350);
  await run(`[...document.querySelectorAll('#modal button')].find(b => b.textContent.trim() === '确定').click()`);
  await sleep(500);
  assert('F5 确认互转：今日区少一条', eq(await orderToday(), [T4, T1, T2]));
  assert('F6 条目出现在长期区末尾', eq(await orderLong(), [L1, L2, T3]));

  // ---------- Z：清理态 + 同步推送 ----------
  assert('Z1 拖拽状态全部清理', await run(`document.querySelectorAll('.drag-ghost, .drop-above, .drop-below, .drag-over').length === 0`) === true);
  await sleep(2200); // 等 1.5s 防抖推送
  const srv = await (await fetch(`${BASE}/api/notes?token=${TOKEN}`)).json();
  const t3srv = srv.items.find((i) => i.id === 't3');
  assert('Z2 互转结果已推送服务器（t3 → longterm）', !!t3srv && t3srv.type === 'longterm');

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
