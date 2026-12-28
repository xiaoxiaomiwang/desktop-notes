// npx electron test-subtasks.js。用正式窗口和本地存储，所有数据隔离在临时目录。
'use strict';
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dn-subtasks-'));
app.setPath('userData', profile);
app.setPath('sessionData', profile);
const file = path.join(profile, 'notes.json');
fs.writeFileSync(file, JSON.stringify({
  settings: { demoSeeded: true, remindEnabled: false, window: { alwaysOnTop: false, width: 410, height: 443 } },
  items: [],
}));
const readPlan = () => JSON.parse(fs.readFileSync(file, 'utf8')).items[0];
require('./main.js');

app.whenReady().then(async () => {
  const wc = BrowserWindow.getAllWindows()[0].webContents;
  const run = fn => wc.executeJavaScript(`(${fn})()`);
  async function until(fn, label) {
    for (let i = 0; i < 100; i++) {
      if (await run(fn)) return;
      await delay(50);
    }
    throw new Error('等待超时：' + label);
  }
  await until(() => !!document.querySelector('#list-long .empty-tip'), '初始化');
  await run(() => {
    document.querySelector('#sec-long .add-btn').click();
    document.querySelector('#modal textarea').value = '准备演讲';
    for (const text of ['写提纲', '排练']) {
      const input = document.querySelector('.step-new');
      input.value = text;
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    }
    for (const [id, value] of [['due-date', '2035-09-10'], ['due-time', '16:37:42']]) {
      const field = document.getElementById(id);
      field.value = value;
      for (const type of ['input', 'change']) field.dispatchEvent(new Event(type, { bubbles: true }));
    }
  });
  assert.ok(await run(() => {
    return ['#modal', '.plan-fields'].every(sel => {
      const box = document.querySelector(sel);
      return box.scrollWidth <= box.clientWidth + 1;
    });
  }), '小窗口表单横向溢出');
  await run(() => document.querySelector('#modal form').requestSubmit());
  const expanded = () => document.querySelectorAll('.item .step-check').length === 2 &&
    document.querySelector('.item .step-check').getClientRects().length > 0;
  await until(expanded, '保存并展开子计划');
  const initial = readPlan();
  assert.deepEqual(initial.subtasks.map(s => s.text), ['写提纲', '排练']);
  assert.equal(initial.dueDate, '2035-09-10');
  assert.equal(initial.dueTime, '16:37:42');
  await run(() => document.querySelector('.step-summary').click());
  assert.ok(!await run(expanded), '折叠后子计划仍可见');
  await run(() => document.querySelector('.step-summary').click());
  await until(expanded, '展开');

  await run(() => document.querySelector('.item .step-check').click());
  await until(() => !!document.querySelector('.step-check[aria-checked=true]'), '完成首项');
  const partial = readPlan();
  assert.equal(partial.done, false);
  assert.ok(Number.isFinite(Date.parse(partial.subtasks[0].completedAt)));
  await run(() => document.querySelectorAll('.item .step-check')[1].click());
  await until(() => !!document.querySelector('.item.done-row'), '全部勾选自动完成主计划');
  const done = readPlan();
  assert.ok(done.done && done.subtasks.every(s => s.done));
  assert.ok(Number.isFinite(Date.parse(done.completedAt)));
  assert.ok(Number.isFinite(Date.parse(done.subtasks[1].completedAt)));
  assert.equal(done.subtasks[0].completedAt, partial.subtasks[0].completedAt);
  await run(() => {
    document.querySelector('.item .finished').click();
    const time = document.querySelector('#completed-time');
    if (document.activeElement !== time) throw new Error('未定位到实际完成时间');
    time.value = '00:01:02';
    document.querySelector('#modal form').requestSubmit();
  });
  await until(() => document.querySelector('.item .finished').textContent.includes('00:01:02'), '校正完成时间');
  await run(() => document.getElementById('btn-history').click());
  assert.ok(await run(() => document.querySelector('.day-list').textContent.includes('00:01:02')), '历史记录应显示实际完成时间');
  await run(() => document.querySelector('#modal .m-close').click());

  await run(() => document.querySelectorAll('.item .step-check')[1].click());
  await until(() => !!document.querySelector('.item:not(.done-row) .step-check[aria-checked=false]'), '取消完成');
  const reopened = readPlan();
  assert.equal(reopened.completedAt, null);
  assert.equal(reopened.subtasks[1].completedAt, null);
  await run(() => {
    document.querySelector('.item .op-edit').click();
    document.querySelector('.step-remove').click();
    document.querySelector('#modal .m-close').click();
  });
  assert.deepEqual(readPlan(), reopened, '取消编辑后数据不应改变');
  await wc.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  await until(() => !!document.querySelector('.item .step-summary'), '重载后恢复子计划');
  assert.deepEqual(await run(() => [...document.querySelectorAll('.item .step-check')].map(b => b.getAttribute('aria-checked'))), ['true', 'false']);
  assert.ok(await run(() => document.querySelector('.item').textContent.includes('16:37:42')), '重载后应显示完整截止时间');
  await run(() => {
    document.querySelector('.item .checkbox').click();
    document.querySelector('#modal .btn-ghost').click();
  });
  assert.deepEqual(readPlan(), reopened, '取消批量完成应保留原进度');
  await run(() => {
    document.querySelector('.item .checkbox').click();
    document.querySelector('#modal .btn-danger').click();
  });
  await until(() => !!document.querySelector('.item.done-row'), '确认批量完成');
  assert.ok(readPlan().subtasks.every(s => s.done && s.completedAt));
  assert.equal(readPlan().subtasks[0].completedAt, partial.subtasks[0].completedAt);
  // 用昨日完成和昨日部分完成两组数据验证跨天重置，旧打卡仍可回看。
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const day = yesterday.toLocaleDateString('sv');
  const at = yesterday.toISOString();
  const finished = { ...readPlan(), recurring: 'daily', doneDate: day, completedAt: at,
    log: [day], completionLog: { [day]: at }, subtasks: done.subtasks.map(s => ({ ...s, completedAt: at })) };
  const partialHabit = { ...reopened, id: 'habit2', recurring: 'daily',
    subtasks: [{ ...partial.subtasks[0], completedAt: at }, partial.subtasks[1]] };
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...data, items: [finished, partialHabit] }));
  await wc.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  await until(() => document.querySelectorAll('.item .step-check').length === 4, '跨天重置');
  const after = JSON.parse(fs.readFileSync(file, 'utf8')).items;
  assert.ok(after.every(it => !it.done && !it.completedAt && it.subtasks.every(s => !s.done && !s.completedAt)));
  assert.equal(after[0].completionLog[day], at);
  console.log('PASS 子计划收展、完成和撤销、历史时间、取消编辑、重载以及打卡日切');
  app.exit(0);
}).catch(error => {
  console.error(error);
  app.exit(1);
});
