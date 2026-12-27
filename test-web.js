// 网页版端到端测试（需先启动 server.js 和桌面版已完成首次同步）
// 用法: npx electron test-web.js http://localhost:8787/?token=<token>
// 原理: 无 preload 的隐藏窗口加载网页版 -> window.notes 不存在 -> web.js 适配层激活
//       验证: 渲染同步数据 / 添加条目并推送 / Electron 专属按钮在网页版隐藏
'use strict';
const { app, BrowserWindow } = require('electron');
const URL_TO_TEST = process.argv[2] || 'http://localhost:8787';

app.setPath('userData', app.getPath('temp') + '/desktop-notes-webtest-profile'); // 独立 profile，不碰正式数据
const logs = [];

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false, width: 420, height: 700, // 手机尺寸
    webPreferences: { contextIsolation: true, nodeIntegration: false }, // 无 preload：模拟浏览器
  });
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 2) logs.push(msg); });

  await win.loadURL(URL_TO_TEST);
  await new Promise((r) => setTimeout(r, 3000)); // 等 init + 启动同步拉取服务器数据

  const step1 = await win.webContents.executeJavaScript(`JSON.stringify({
    webMode: document.body.classList.contains('web-mode'),
    items: [...document.querySelectorAll('.item-text')].map((e) => e.textContent.trim()),
    btnPinHidden: getComputedStyle(document.getElementById('btn-pin')).display === 'none',
    btnCloseHidden: getComputedStyle(document.getElementById('btn-close')).display === 'none',
    resizeHandleHidden: getComputedStyle(document.getElementById('resize-handle')).display === 'none',
    stats: document.getElementById('stats') ? document.getElementById('stats').textContent.trim() : '',
  })`);
  console.log('STEP1(加载+同步后):', step1);

  // 模拟手机端添加条目：点 + 号 -> 弹窗填内容 -> 提交
  await win.webContents.executeJavaScript(`(async () => {
    document.querySelector('.add-btn[data-type="today"]').click();
    const ta = document.querySelector('#modal textarea');
    ta.value = '手机端测试条目';
    const form = ta.closest('form');
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  })()`);
  await new Promise((r) => setTimeout(r, 3500)); // 防抖 1.5s + 网络推送 + re-render

  const step2 = await win.webContents.executeJavaScript(`JSON.stringify({
    items: [...document.querySelectorAll('.item-text')].map((e) => e.textContent.trim()),
    modalOpen: !document.getElementById('modal-mask').hidden,
  })`);
  console.log('STEP2(添加后):', step2);
  console.log('JS错误:', logs.length ? logs.join(' | ') : '无');
  app.exit(0);
}).catch((e) => { console.error('TEST-FAIL:', e.message); app.exit(1); });
