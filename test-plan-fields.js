// node --test test-plan-fields.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sanitizePlanFields, sanitizeSubtasks, MAX_SUBTASKS, MAX_SUBTASK_TEXT } = require('./renderer/plan-fields');

const day = '2028-02-29';
const at = '2028-02-29T05:06:07.123Z';
const step = { id: 's1', text: '整理参考文献', done: true, completedAt: at };

test('旧计划保留完成日期和打卡记录，不推测具体时刻', () => {
  const legacy = { done: true, doneDate: day, dueDate: day, log: [day, day, null] };
  assert.deepEqual(sanitizePlanFields(legacy), {
    subtasks: [], dueTime: null, completedAt: null, log: [day], completionLog: {},
  });
});

test('截止时间使用本地时分秒，空时间与零点可以区分', () => {
  const due = dueTime => sanitizePlanFields({ dueDate: day, dueTime }).dueTime;
  assert.equal(due('00:00'), '00:00:00');
  assert.equal(due('23:59:58'), '23:59:58');
  for (const bad of [null, '', '24:00', '23:60', '21:09:60', '9:30', 123]) assert.equal(due(bad), null);
  assert.equal(sanitizePlanFields({ dueTime: '15:30:25' }).dueTime, null);
});

test('只保存已完成的准确 UTC 时刻，撤销完成后清空', () => {
  const done = completedAt => sanitizePlanFields({ done: true, completedAt }).completedAt;
  assert.equal(done(at), at);
  assert.equal(done('2028-02-29T05:06:07Z'), '2028-02-29T05:06:07.000Z');
  for (const bad of ['2028-02-30T12:34:56Z', '2028-02-29T05:06:07', false, {}]) assert.equal(done(bad), null);
  assert.equal(sanitizePlanFields({ done: false, completedAt: at }).completedAt, null);
});

test('子计划按有效 ID 去重、限长并移除空白项及非白名单属性', () => {
  const input = [null, {}, { ...step, text: '  ' }, { ...step, id: 'x'.repeat(65) },
    { ...step, nested: [{}] }, { ...step, text: '重复' },
    { ...step, id: 's2', done: false, text: '  审阅  ' }];
  assert.deepEqual(sanitizeSubtasks(input), [step, { id: 's2', text: '审阅', done: false, completedAt: null }]);
  const many = Array.from({ length: MAX_SUBTASKS + 2 }, (_, i) => ({ id: String(i), text: 'A'.repeat(MAX_SUBTASK_TEXT + 1) }));
  const clean = sanitizeSubtasks(many);
  assert.equal(clean.length, MAX_SUBTASKS);
  assert.equal(clean[0].text.length, MAX_SUBTASK_TEXT);
});

test('打卡时间随记录保留，旧日期、无效时刻和撤销的打卡均移除', () => {
  const log = Array.from({ length: 1000 }, (_, i) => new Date(Date.UTC(2025, 0, i + 1)).toISOString().slice(0, 10));
  const completionLog = { [log[0]]: at, [log[1]]: 'invalid', [log[999]]: at, '2020-01-01': at };
  const saved = sanitizePlanFields({ log, completionLog, done: false });
  assert.deepEqual(saved.log, log.slice(1));
  assert.deepEqual(saved.completionLog, { [log[999]]: at });
});

test('旧客户端同步时保留新字段，显式清空或改日期则不继承旧时间', () => {
  const legacy = { done: true, doneDate: day, dueDate: day, log: [day] };
  const previous = { ...legacy, subtasks: [step], completedAt: at, dueTime: '12:34:56', completionLog: { [day]: at } };
  assert.deepEqual(sanitizePlanFields(legacy, previous), sanitizePlanFields(previous));
  const changed = sanitizePlanFields({ ...legacy, subtasks: [], dueDate: '2028-03-01', doneDate: '2028-03-01' }, previous);
  assert.deepEqual(changed.subtasks, []);
  assert.equal(changed.dueTime, null);
  assert.equal(changed.completedAt, null);
  assert.equal(sanitizePlanFields({ ...legacy, dueTime: null }, previous).dueTime, null);
});
