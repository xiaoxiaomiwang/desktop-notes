'use strict';

// 桌面存储、同步服务和浏览器导入共用同一套计划字段规则。
const MAX_SUBTASKS = 100;
const MAX_SUBTASK_TEXT = 500;
const PLAN_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PLAN_TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/;
const COMPLETED_AT_RE = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?Z$/;

function sanitizeCompletedAt(value) {
  if (typeof value !== 'string' || !COMPLETED_AT_RE.test(value)) return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return null;
  const iso = new Date(time).toISOString();
  // Date.parse 会把 2 月 30 日自动进位到 3 月，不接受这样的日期。
  return iso.slice(0, 10) === value.slice(0, 10) ? iso : null;
}

function sanitizeSubtasks(raw) {
  if (!Array.isArray(raw)) return [];
  const result = [];
  const seen = new Set();
  for (const step of raw) {
    if (typeof step?.id !== 'string' || typeof step.text !== 'string') continue;
    const id = step.id.trim();
    const text = step.text.trim().slice(0, MAX_SUBTASK_TEXT);
    if (!id || id.length > 64 || seen.has(id) || !text) continue;
    seen.add(id);
    const done = step.done === true;
    result.push({ id, text, done, completedAt: done ? sanitizeCompletedAt(step.completedAt) : null });
    if (result.length >= MAX_SUBTASKS) break;
  }
  return result;
}

function sanitizePlanFields(item, previous = null) {
  const log = Array.isArray(item.log)
    ? [...new Set(item.log.filter(d => typeof d === 'string' && PLAN_DATE_RE.test(d)))].sort().slice(-999)
    : [];
  // 旧客户端保存后可能不带新增字段。仅在字段缺失时沿用原值，显式清空应生效。
  const history = item.completionLog === undefined ? previous?.completionLog : item.completionLog;
  const completionLog = {};
  for (const day of log) {
    const at = sanitizeCompletedAt(history?.[day]);
    if (at) completionLog[day] = at;
  }
  const time = item.dueTime === undefined && previous?.dueDate === item.dueDate ? previous?.dueTime : item.dueTime;
  const hasTime = typeof item.dueDate === 'string' && PLAN_DATE_RE.test(item.dueDate)
    && typeof time === 'string' && PLAN_TIME_RE.test(time);
  const completedAt = item.completedAt === undefined && previous?.doneDate === item.doneDate
    ? previous?.completedAt : item.completedAt;
  return {
    subtasks: sanitizeSubtasks(item.subtasks === undefined ? previous?.subtasks : item.subtasks),
    dueTime: hasTime ? (time.length === 5 ? time + ':00' : time) : null,
    completedAt: item.done ? sanitizeCompletedAt(completedAt) : null,
    log,
    completionLog,
  };
}

if (typeof module !== 'undefined') {
  module.exports = { sanitizePlanFields, sanitizeSubtasks, MAX_SUBTASKS, MAX_SUBTASK_TEXT };
}
