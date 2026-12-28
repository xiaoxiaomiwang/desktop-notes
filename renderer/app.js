// 桌面记事本 - 渲染进程逻辑
// 安全基线：用户文本一律通过 textContent 渲染，不拼接 innerHTML
'use strict';

const API = window.notes || window.WebAPI; // Electron 走 preload 桥；浏览器走 web.js 适配层
let DB = null;
let pinned = true;
let currentDay = '';

/* ---------------- 工具 ---------------- */
const $ = (s) => document.querySelector(s);

function el(tag, attrs, ...children) {
  const n = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v;
      else if (k === 'dataset') Object.assign(n.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
      else if (v !== null && v !== undefined) n.setAttribute(k, v);
    }
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    n.append(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return n;
}

function localDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
const todayStr = () => localDate(new Date());
const clockTime = (iso) => new Date(iso).toTimeString().slice(0, 8);

function completionStamp(iso, showDate = false) {
  const date = localDate(new Date(iso));
  const full = `${date} ${clockTime(iso)}`;
  return el('time', { datetime: iso, title: `完成于 ${full}` },
    showDate || date !== todayStr() ? `${fmtMD(date)} ${clockTime(iso)}` : clockTime(iso));
}

function daysBetween(a, b) { // b - a，按自然日
  const ta = new Date(a + 'T00:00:00').getTime();
  const tb = new Date(b + 'T00:00:00').getTime();
  return Math.round((tb - ta) / 86400000);
}

function uuid() {
  return (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10));
}

const fmtMD = (d) => d ? d.slice(5) : '';
const fmtFull = (d) => d ? `${d.slice(0, 4)}年${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日` : '';
const WEEK_CN = ['日', '一', '二', '三', '四', '五', '六'];
const weekdayCN = (d) => '周' + WEEK_CN[new Date(d + 'T00:00:00').getDay()];

function touch(it) { if (it) it.updatedAt = new Date().toISOString(); } // 同步用：条目最后修改时间，合并时新者胜

async function save() { await API.saveData(DB); scheduleSync(); }

function findItem(id) { return DB.items.find((i) => i.id === id) || null; }

/* ---------------- 首次运行示例数据 ---------------- */
function seedDemo(items) {
  const t = todayStr();
  const mk = (text, type, createDate, dueDate, done, deferCount, retro, sort, extra) => ({
    id: uuid(), text, type, createDate, dueDate: dueDate || null,
    done: !!done, doneDate: done ? (dueDate && dueDate < t ? dueDate : createDate) : null,
    deferCount: deferCount || 0, retro: !!retro, recurring: null, log: [],
    remindedAt: null, deletedAt: null, sort, updatedAt: new Date().toISOString(), ...(extra || {}),
  });
  const ago = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return localDate(d); };
  items.push(
    mk('完成毕业论文第三章', 'longterm', t, '2026-12-31', false, 0, false, 0),
    mk('每天背 50 个单词', 'longterm', t, null, false, 0, false, 1, { recurring: 'daily', log: [ago(2), ago(1)] }),
    mk('回复导师邮件', 'today', t, null, true, 0, false, 0),
    mk('准备组会 slides', 'today', t, '2026-12-26', false, 0, false, 1),
    mk('跑 5 公里', 'today', '2026-12-23', null, false, 2, false, 2),
    mk('给家里打电话', 'today', '2026-12-23', null, true, 0, false, 3),
  );
}

/* ---------------- 可见性与排序 ---------------- */
function visibleItems(type) {
  const t = todayStr();
  const list = DB.items
    // 打卡型习惯：完成后仍常驻显示（次日重置勾选）；普通条目：完成当天可见、隔天归档
    .filter((i) => i.type === type && !i.deletedAt && (i.recurring === 'daily' || (!i.done || i.doneDate === t)))
    .sort((a, b) => a.sort - b.sort);
  // 排序方式：auto（默认）=按结束时间升序，无结束时间的排后面按手动序；
  //           manual = 纯手动序（拖动条目后自动切换到此模式，设置里可切回）
  if ((DB.settings.sortMode || 'auto') !== 'manual') {
    list.sort((a, b) => {
      const ea = endKeyOf(a), eb = endKeyOf(b);
      if (!ea && !eb) return 0; // 都无结束时间：保持手动序（排序稳定性）
      if (!ea) return 1;
      if (!eb) return -1;
      return ea < eb ? -1 : ea > eb ? 1 : 0;
    });
  }
  return list;
}

// 只选日期的计划在当天最后截止。提醒时间与截止时间取较早者。
function deadlineOf(it) {
  return it.dueDate ? it.dueDate + 'T' + (it.dueTime || '23:59:59') : null;
}

function endKeyOf(it) {
  const due = deadlineOf(it);
  const reminder = it.remindAt && it.remindAt + ':00';
  return reminder && (!due || reminder < due) ? reminder : due;
}

function nextSort(type) {
  const list = DB.items.filter((i) => i.type === type && !i.deletedAt);
  return list.length ? Math.max(...list.map((i) => i.sort)) + 1 : 0;
}

function normalizeSort(type) {
  visibleItems(type).forEach((it, idx) => {
    if (it.sort !== idx) { it.sort = idx; touch(it); } // 排序变化也参与同步
  });
}

/* ---------------- DDL 徽章 ---------------- */
function ddlInfo(item) {
  if (!item.dueDate) return null;
  const d = daysBetween(todayStr(), item.dueDate);
  if (item.dueTime) {
    const late = Date.now() >= new Date(deadlineOf(item)).getTime() + 1000;
    const when = d === 0 ? '今天' : d === 1 ? '明天' : fmtMD(item.dueDate);
    return {
      label: `${when} ${item.dueTime} ${late ? '已逾期' : '截止'}`,
      cls: late ? 'ddl-overdue' : d === 0 ? 'ddl-today' : d <= 3 ? 'ddl-soon' : 'ddl-far',
    };
  }
  if (d < 0) return { label: `已逾期 ${-d} 天`, cls: 'ddl-overdue' };
  if (d === 0) return { label: '今天截止', cls: 'ddl-today' };
  if (d <= 3) return { label: `剩 ${d} 天`, cls: 'ddl-soon' };
  return { label: `${fmtMD(item.dueDate)} 截止`, cls: 'ddl-far' };
}

/* ---------------- 渲染 ---------------- */
function renderChrome() {
  const t = todayStr();
  $('#today-label').textContent = `${t} ${weekdayCN(t)}`;
  $('#btn-pin').classList.toggle('active', pinned);
}

function renderBannerAndTheme() {
  const r = applyThemeVars(DB.settings, todayStr());
  $('#app-emoji').textContent = r.theme.emoji;
  const banner = $('#banner');
  if (r.bannerName) {
    banner.hidden = false;
    banner.replaceChildren(`${r.theme.emoji} 今天是${r.bannerName}${r.theme.greeting ? ' · ' + r.theme.greeting : ''}`);
  } else {
    banner.hidden = true;
  }
}

function renderItem(item) {
  const li = el('li', {
    class: 'item' + (item.done ? ' done-row' : ''),
    dataset: { id: item.id },
  });

  const cb = el('button', { type: 'button', role: 'checkbox', 'aria-checked': String(item.done),
    class: 'checkbox' + (item.done ? ' checked' : ''), title: item.done ? '点击取消完成' : '点击标记完成' });
  cb.addEventListener('click', () => toggleDone(item.id));

  const textDiv = el('div', { class: 'item-text' + (item.done ? ' done' : ''), title: `记于 ${item.createDate}` });
  // @CfSecAICode 遵循消费金融安全编码 FE-XSS-001: 用户文本经 textContent 渲染，禁止 innerHTML
  textDiv.textContent = item.text;

  const meta = el('div', { class: 'item-meta' });
  if (item.recurring === 'daily') {
    if (item.done) {
      meta.append(el('span', { class: 'badge habit-done', title: '今天已完成，明天自动重新出现' }, '今日已打卡'));
    } else {
      meta.append(el('span', { class: 'badge habit', title: '每日打卡型：完成后次日自动重现' }, '每日打卡'));
    }
    const st = habitStreak(item);
    if (st > 0) meta.append(el('span', { class: 'badge habit-streak', title: '连续坚持天数' }, `🔥 已坚持 ${st} 天`));
  }
  if (item.done && item.doneDate) {
    meta.append(el('button', { type: 'button', class: 'badge finished', title: '调整实际完成时间',
      onclick: () => openItemModal({ item, focusTime: true }) }, '完成于 ',
      item.completedAt ? completionStamp(item.completedAt) : item.doneDate));
  } else if (!item.dueDate && !item.remindAt) {
    meta.append(el('span', { class: 'badge date' }, `记于 ${item.createDate}`));
  }
  if (item.remindAt && !item.done) {
    const past = new Date(item.remindAt) < new Date();
    meta.append(el('span', {
      class: 'badge ' + (past && !item.done ? 'remind-overdue' : 'remind'),
      title: past ? '提醒时间已过' : `提醒时间 ${item.remindAt}`,
    }, `🔔 ${item.remindAt.slice(5, 10).replace('-', '/')} ${item.remindAt.slice(11, 16)}`));
  }
  if (item.retro) meta.append(el('span', { class: 'badge retro', title: '补写的历史计划' }, '补记'));
  const ddl = ddlInfo(item);
  if (ddl && !item.done) meta.append(el('button', {
    type: 'button', class: 'badge ' + ddl.cls, title: `调整截止时间 · ${deadlineOf(item).replace('T', ' ')}`,
    onclick: () => openItemModal({ item, focusTime: true }),
  }, ddl.label));
  if (item.type === 'today' && !item.done && item.deferCount > 0 && item.recurring !== 'daily') {
    meta.append(el('span', { class: 'badge defer', title: '未完成自动顺延' }, `🔁 已顺延 ${item.deferCount} 天`));
  }

  const main = el('div', { class: 'item-main' }, textDiv, meta);
  appendSteps(item, main, meta);

  const ops = el('div', { class: 'item-ops' });
  const swapBtn = el('button', { class: 'op-swap', title: item.type === 'today' ? '转为长期计划' : '拉到今天执行' }, item.type === 'today' ? '⬆' : '⬇');
  swapBtn.addEventListener('click', () => swapType(item.id));
  const editBtn = el('button', { class: 'op-edit', title: '编辑（双击条目也可）' }, '✎');
  editBtn.addEventListener('click', () => openItemModal({ item }));
  const delBtn = el('button', { class: 'op-del', title: '删除（进回收站）' }, '🗑');
  delBtn.addEventListener('click', () => removeItem(item.id));
  ops.append(swapBtn, editBtn, delBtn);

  li.append(cb, main, ops);
  li.addEventListener('dblclick', (e) => {
    if (!e.target.closest('button, .steps')) openItemModal({ item });
  });
  return li;
}

function renderLists() {
  const long = visibleItems('longterm');
  const today = visibleItems('today');
  $('#today-count').textContent = today.length ? `完成 ${today.filter((i) => i.done).length}/${today.length}` : '';
  $('#long-count').textContent = long.length ? `${long.length} 项` : '';

  const fill = (ulSel, list, emptyTip) => {
    const ul = $(ulSel);
    ul.replaceChildren();
    if (!list.length) {
      ul.append(el('div', { class: 'empty-tip' }, emptyTip));
      return;
    }
    for (const it of list) ul.append(renderItem(it));
  };
  fill('#list-long', long, '暂无长期计划，点 ＋ 添加');
  fill('#list-today', today, '今日还没有计划，点 ＋ 添加');
}

// 某个打卡习惯的连续坚持天数（今天没打则从昨天往前数）
function habitStreak(it) {
  const log = Array.isArray(it.log) ? [...new Set(it.log)].sort() : [];
  const d = new Date();
  if (!log.includes(localDate(d))) d.setDate(d.getDate() - 1);
  let s = 0;
  while (log.includes(localDate(d))) { s++; d.setDate(d.getDate() - 1); }
  return s;
}

function streakDays() {
  const set = new Set();
  for (const i of DB.items) {
    if (i.deletedAt) continue;
    if (i.type === 'today' && i.done && i.doneDate) set.add(i.doneDate);
    if (i.recurring === 'daily' && Array.isArray(i.log)) i.log.forEach((d) => set.add(d)); // 习惯打卡也算打卡日
  }
  const d = new Date();
  if (!set.has(localDate(d))) d.setDate(d.getDate() - 1); // 今天还没完成则从昨天起算
  let s = 0;
  while (set.has(localDate(d))) { s++; d.setDate(d.getDate() - 1); }
  return s;
}

function renderStats() {
  const s = streakDays();
  const total = DB.items.filter((i) => !i.deletedAt).length;
  $('#stats').replaceChildren(
    el('span', { class: 'streak' }, s > 0 ? `🔥 连续打卡 ${s} 天` : '🔥 今天完成一件小事开始打卡'),
    el('span', {}, `${total} 条`),
  );
}

function render() {
  renderChrome();
  renderBannerAndTheme();
  renderLists();
  renderStats();
  scheduleDeadlineUpdate();
}

/* ---------------- 操作 ---------------- */
function recordHabit(it) {
  if (it.recurring !== 'daily' || !it.done || !it.doneDate) return;
  if (!it.log.includes(it.doneDate)) it.log.push(it.doneDate);
  it.log.sort();
  it.completionLog ||= {};
  if (it.completedAt) it.completionLog[it.doneDate] = it.completedAt;
}

function setDone(it, done, now = new Date()) {
  if (it.done === done) return;
  const previousDate = it.doneDate;
  it.done = done;
  it.doneDate = done ? localDate(now) : null;
  it.completedAt = done ? now.toISOString() : null;
  if (done) recordHabit(it);
  else if (it.recurring === 'daily') {
    it.log = it.log.filter(d => d !== previousDate);
    if (it.completionLog) delete it.completionLog[previousDate];
  }
}

async function toggleDone(id) {
  const it = findItem(id);
  if (!it) return;
  const pending = (it.subtasks || []).filter(s => !s.done);
  if (!it.done && pending.length) {
    if (!await confirmUI(`还有 ${pending.length} 个子计划未完成，要一起标记为完成吗？`)) return;
    if (findItem(id) !== it) return;
  }
  const now = new Date();
  if (!it.done) for (const step of pending) setStepDone(step, true, now);
  setDone(it, !it.done, now);
  touch(it);
  await save();
  render();
}

async function swapType(id) {
  const it = findItem(id);
  if (!it) return;
  it.type = it.type === 'today' ? 'longterm' : 'today';
  it.sort = nextSort(it.type);
  touch(it);
  await save();
  render();
}

async function removeItem(id) {
  const it = findItem(id);
  if (!it) return;
  it.deletedAt = todayStr();
  touch(it);
  await save();
  render();
}

async function restoreItem(id) {
  const it = findItem(id);
  if (!it) return;
  it.deletedAt = null;
  touch(it);
  await save();
  render();
  openTrashModal();
}

// @CfSecAICode 遵循消费金融安全编码 SEC-DATA-001: 彻底删除用墓碑标记而非物理删除，避免条目经同步服务在其他设备复活
async function purgeItem(id) {
  const it = findItem(id);
  if (it) { it.purged = true; it.deletedAt = it.deletedAt || todayStr(); touch(it); }
  await save();
  render();
  openTrashModal();
}

/* ---------------- 拖拽排序 ---------------- */
/* 拖拽排序公共落位：把 id 移到 targetId 前/后（同区内），sort 重排后保存 */
async function reorderItem(id, type, targetId, before) {
  const src = findItem(id);
  const target = findItem(targetId);
  if (!src || !target || src.id === target.id || src.type !== type || target.type !== type) return false;
  const prev = visibleItems(type).map((i) => i.id).join(); // 松手前的顺序
  const list = visibleItems(type).filter((i) => i.id !== id);
  const idx = list.indexOf(target);
  if (idx < 0) return false;
  list.splice(before ? idx : idx + 1, 0, src);
  if (list.map((i) => i.id).join() === prev) return true; // 落位 = 原位：不动、不切手动模式
  list.forEach((it, i) => { it.sort = i; });
  DB.settings.sortMode = 'manual'; // 一拖自动切换：以当前所见顺序固化为手动序
  normalizeSort(type);
  await save();
  return true;
}

/* 统一指针拖拽排序（鼠标 + 触屏同一套）
   不用 HTML5 DnD 的原因：触摸设备上不触发；桌面从可选中文本区按下时被文本选择拦截，dragstart 根本不发生
   文本选择改由 CSS 关闭（.item-text user-select:none，见 style.css），pointerdown 不 preventDefault，
   click / dblclick 完全走浏览器原生管线，双击编辑不受拖拽改造影响
   交互：鼠标 = 按住移动 5px 即拖；触屏 = 长按 350ms 激活后拖（长按前滑动视为列表滚动）
   落点按「中点」判定：某条上半 = 插它前面、下半 = 插它后面，间隙 / 边缘 / 原地松手都有确定落点
   跨区：拖到另一分区松手 → 弹确认互转 */
let ptrCtx = null; // { id, li, ul, type, pointerType, startX/Y, lastX/Y, active, timer, targetId, before, cross }
let swallowClickUntil = 0;

function clearDropHints() {
  document.querySelectorAll('.item.drop-above, .item.drop-below').forEach((n) => n.classList.remove('drop-above', 'drop-below'));
  document.querySelectorAll('.item-list.drag-over').forEach((n) => n.classList.remove('drag-over'));
}

function releasePtr(canceled) {
  const c = ptrCtx; ptrCtx = null;
  if (!c) return;
  clearTimeout(c.timer);
  clearDropHints();
  c.li.classList.remove('drag-ghost');
  if (canceled && c.active) swallowClickUntil = Date.now() + 100; // 取消但已激活：吞掉后续 click
}

// 根据指针位置计算落点：另一分区（高亮整区）/ 本区某条前或后 / 拖出列表（松手不挪）
// 中点判定：指针在某条中点上方 = 插它前面，否则插它后面；间隙、边缘、原地松手都有确定落点，
// 原地松手自然算回原位（reorderItem 判定无变化），不会误跳区尾、不会误切手动排序
function updateDropHint(x, y) {
  clearDropHints();
  const otherUl = ptrCtx.type === 'today' ? $('#list-long') : $('#list-today');
  const otherRect = otherUl.getBoundingClientRect();
  if (y >= otherRect.top && y <= otherRect.bottom) {
    ptrCtx.cross = otherUl.dataset.type;
    otherUl.classList.add('drag-over');
    return;
  }
  ptrCtx.cross = null;
  const ownRect = ptrCtx.ul.getBoundingClientRect();
  if (y < ownRect.top || y > ownRect.bottom) { ptrCtx.targetId = null; return; } // 拖出列表范围：不挪
  const others = [...ptrCtx.ul.querySelectorAll('.item')].filter((n) => n !== ptrCtx.li);
  for (const n of others) {
    const r = n.getBoundingClientRect();
    if (y < r.top + r.height / 2) {
      n.classList.add('drop-above');
      ptrCtx.targetId = n.dataset.id;
      ptrCtx.before = true;
      return;
    }
  }
  const last = others[others.length - 1];
  if (last) {
    last.classList.add('drop-below');
    ptrCtx.targetId = last.dataset.id;
    ptrCtx.before = false;
  } else {
    ptrCtx.targetId = null; // 分区里没有其他条目：原地
  }
}

async function finishPtr() {
  const c = ptrCtx; ptrCtx = null;
  if (!c) return;
  clearTimeout(c.timer);
  clearDropHints();
  c.li.classList.remove('drag-ghost');
  if (!c.active) return; // 未激活：click 正常派发（勾选/编辑不受影响）
  swallowClickUntil = Date.now() + 200; // 拖拽后吞掉落位点 click，避免误勾选
  try {
    if (c.cross) { // 跨区互转
      const src = findItem(c.id);
      if (!src) return;
      const ok = await confirmUI(`将「${src.text}」${c.cross === 'longterm' ? '转为长期计划' : '拉到今天执行'}？`);
      if (!ok) return;
      src.type = c.cross;
      src.sort = nextSort(c.cross);
      DB.settings.sortMode = 'manual';
      touch(src);
      await save();
    } else if (c.targetId) {
      await reorderItem(c.id, c.type, c.targetId, c.before);
    }
    // 其余（原地松手 / 拖出列表 / 空分区）：位置不变，也不切手动排序
  } finally { render(); }
}

function bindPointerSort(ulSel) {
  const ul = $(ulSel);
  ul.addEventListener('pointerdown', (e) => {
    if (ptrCtx) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.closest('button, .item-ops, .steps')) return; // 操作子计划不拖动父计划
    const li = e.target.closest('.item');
    if (!li) return;
    const it = findItem(li.dataset.id);
    if (!it) return;
    ptrCtx = {
      id: li.dataset.id, li, ul, type: ul.dataset.type, pointerType: e.pointerType,
      startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY,
      active: false, timer: 0, targetId: null, before: false, cross: null,
    };
    try { li.setPointerCapture(e.pointerId); } catch { /* 合成事件无真实指针，忽略 */ }
    // 文本选择已由 CSS（.item-text user-select:none）阻止，这里不 preventDefault，
    // click / dblclick 完全走原生管线，双击编辑不受影响
    if (e.pointerType !== 'mouse') {
      ptrCtx.timer = setTimeout(() => { // 触屏 / 笔：长按 350ms 激活（鼠标按住移动即拖，见 pointermove）
        if (!ptrCtx || ptrCtx.pointerType !== 'touch') return;
        ptrCtx.active = true;
        ptrCtx.li.classList.add('drag-ghost');
        if (navigator.vibrate) navigator.vibrate(15);
      }, 350);
    }
  });

  ul.addEventListener('pointermove', (e) => {
    if (!ptrCtx || ptrCtx.ul !== ul) return;
    ptrCtx.lastX = e.clientX; ptrCtx.lastY = e.clientY;
    const dist = Math.hypot(e.clientX - ptrCtx.startX, e.clientY - ptrCtx.startY);
    if (!ptrCtx.active) {
      if (e.pointerType === 'mouse') {
        if ((e.buttons & 1) && dist > 5) { // 鼠标：按住移动即拖
          ptrCtx.active = true;
          ptrCtx.li.classList.add('drag-ghost');
        } else return;
      } else {
        if (dist > 10) { clearTimeout(ptrCtx.timer); releasePtr(false); } // 触屏长按前滑动 = 列表滚动
        return;
      }
    }
    if (e.pointerType !== 'mouse') e.preventDefault(); // 触屏激活后接管，阻止滚动
    updateDropHint(e.clientX, e.clientY);
  });

  ul.addEventListener('pointerup', finishPtr);
  ul.addEventListener('pointercancel', () => releasePtr(true));
  ul.addEventListener('lostpointercapture', () => { if (ptrCtx) releasePtr(false); });
}

// 全局吞掉拖拽后的落位 click（时间窗内），防止误勾选 checkbox / 误开编辑
document.addEventListener('click', (e) => {
  if (Date.now() < swallowClickUntil) { e.stopPropagation(); e.preventDefault(); }
}, true);
// 触屏拖拽激活时阻止页面滚动；长按松手不派发 click
document.addEventListener('touchmove', (e) => {
  if (ptrCtx && ptrCtx.active && ptrCtx.pointerType === 'touch') e.preventDefault();
}, { passive: false });
document.addEventListener('touchend', (e) => {
  if (ptrCtx && ptrCtx.active && ptrCtx.pointerType === 'touch') e.preventDefault();
}, { passive: false });

/* ---------------- 添加 / 编辑 / 补写 ---------------- */
function openItemModal(opts) {
  const isNew = !opts.item;
  const src = opts.item || { text: '', type: opts.type || 'today', createDate: opts.date || todayStr(), dueDate: null };
  const isRetroBase = isNew && opts.retro;

  const textArea = el('textarea', { placeholder: '要记点什么…', maxlength: '500' });
  textArea.value = src.text || '';

  const typeSel = el('select', {},
    el('option', { value: 'today' }, '今日计划'),
    el('option', { value: 'longterm' }, '长期计划'),
  );
  typeSel.value = src.type;

  const stepEditor = createStepEditor(src);
  const dateInput = el('input', { type: 'date', id: 'record-date' });
  dateInput.value = src.createDate || todayStr();
  const dueInput = el('input', { type: 'date', id: 'due-date' });
  dueInput.value = src.dueDate || '';
  const dueTimeInput = el('input', { type: 'time', step: '1', id: 'due-time' });
  dueTimeInput.value = src.dueTime || '';
  dueInput.onchange = () => {
    if (!dueInput.value) dueTimeInput.value = '';
    dueInput.setCustomValidity('');
  };
  dueTimeInput.oninput = () => dueInput.setCustomValidity('');
  const completed = el('input', { type: 'time', step: '1', id: 'completed-time' });
  if (src.completedAt) completed.value = clockTime(src.completedAt);
  const oldTime = completed.value;
  completed.required = !!oldTime;

  const recurCb = el('input', { type: 'checkbox' });
  recurCb.checked = src.recurring === 'daily';
  const recurLabel = el('label', { class: 'check-row' }, recurCb, '每日打卡');
  const remindInput = el('input', { type: 'datetime-local', id: 'remind-at' });
  remindInput.value = src.remindAt || '';
  const field = (label, input) => el('div', { class: 'field' }, el('label', { for: input.id }, label), input);
  const error = el('div', { role: 'alert', class: 'edit-error' });
  typeSel.setAttribute('aria-label', '计划分区');
  textArea.setAttribute('aria-label', '计划内容');
  textArea.rows = 2;
  const form = el('form', { class: 'plan-form' },
    el('div', { class: 'plan-fields' },
      el('div', { class: 'field' }, textArea),
      el('div', { class: 'field plan-options' }, typeSel, recurLabel),
      stepEditor.box,
      el('div', { class: 'field-row2' },
        field('截止日期 DDL', dueInput), field('截止时间（可选）', dueTimeInput)),
      field('提醒时间', remindInput),
      el('div', { class: 'field-row2' }, field('记录日期', dateInput),
        src.done && src.doneDate ? field('实际完成时间', completed) : null),
    ),
    error,
    el('div', { class: 'btn-row' },
      el('span', { class: 'plan-hint' }, src.done ? '已完成' : '勾选时记录完成时间'),
      el('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: closeModal }, '取消'),
      el('button', { class: 'btn btn-sm', type: 'submit' }, isNew ? '添加' : '保存'),
    ),
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = textArea.value.trim();
    if (!text) { textArea.focus(); return; }
    if (!isNew && findItem(src.id) !== src) {
      error.textContent = '此计划已在其他设备更新，请复制改动后重新打开。';
      return;
    }
    const subtasks = stepEditor.collect();
    if (!subtasks) return;
    const createDate = dateInput.value || todayStr();
    const dueDate = dueInput.value || null;
    if (!dueDate && dueTimeInput.value) {
      dueInput.setCustomValidity('设置截止时间时，请同时选择截止日期');
      dueInput.reportValidity();
      return;
    }
    const time = dueTimeInput.value;
    const dueTime = time.length === 5 ? time + ':00' : time || null;
    const recurring = recurCb.checked ? 'daily' : null;
    const remindAt = remindInput.value || null;
    if (isNew) {
      const retro = !!isRetroBase || createDate < todayStr();
      Object.assign(src, {
        id: uuid(), done: false, doneDate: null, completedAt: null, retro,
        deferCount: retro && typeSel.value === 'today' ? Math.max(0, daysBetween(createDate, todayStr()) - 1) : 0,
        log: [], completionLog: {}, deletedAt: null, sort: nextSort(typeSel.value),
      });
      DB.items.push(src);
    }
    if (src.dueDate !== dueDate || src.dueTime !== dueTime) src.remindedAt = null;
    if (src.remindAt !== remindAt) src.firedAt = null;
    const prev = src.subtasks || [];
    const added = subtasks.some(s => !prev.some(old => old.id === s.id));
    const wasAllDone = prev.length > 0 && prev.every(s => s.done);
    Object.assign(src, { text, type: typeSel.value, createDate, dueDate, dueTime, recurring, remindAt, subtasks });
    if (added || !subtasks.length) setFolded(src.id, false);
    if (subtasks.length && !subtasks.every(s => s.done)) setDone(src, false);
    else if (subtasks.length && !wasAllDone) setDone(src, true);

    if (src.done && src.doneDate && completed.value && completed.value !== oldTime) {
      src.completedAt = new Date(src.doneDate + 'T' + completed.value).toISOString();
    }
    recordHabit(src); // 转为每日打卡或修改完成时间时更新当天记录
    touch(src);
    await save();
    render();
    closeModal();
  });

  openModal(el('div', { class: 'plan-editor' },
    el('h3', {}, isNew ? (isRetroBase ? `补写计划 · ${fmtFull(src.createDate)}` : '添加计划') : '编辑计划', el('button', { class: 'm-close', onclick: closeModal }, '✕')),
    form,
  ));
  if (opts.focusTime) {
    const field = src.done ? completed : dueTimeInput;
    field.focus();
    field.scrollIntoView({ block: 'center' });
  } else if (opts.focusSteps) stepEditor.input.focus();
  else textArea.focus();
}

/* ---------------- 历史面板（日历 + 搜索 + 补写） ---------------- */
function dayItems(dateStr) {
  return DB.items.filter((i) => !i.deletedAt && (
    i.createDate === dateStr ||
    (i.done && i.doneDate === dateStr) ||
    (i.subtasks || []).some(s => s.completedAt && localDate(new Date(s.completedAt)) === dateStr) ||
    (i.recurring === 'daily' && Array.isArray(i.log) && i.log.includes(dateStr))
  ));
}

// 某条目在指定日期是否处于完成状态（打卡型看日志，普通条目看完成日）
function doneOnDate(i, ds) {
  if (i.recurring === 'daily') return Array.isArray(i.log) && i.log.includes(ds);
  return !!(i.done && i.doneDate === ds);
}

function historyDetails(item, date, keyword = '') {
  const at = date ? item.completionLog?.[date] || (item.doneDate === date && item.completedAt) : item.completedAt;
  const details = el('div', { class: 'history-detail' });
  if (at) details.append(el('div', { class: 'history-time' }, '完成于 ', completionStamp(at, !date)));
  for (const step of item.subtasks || []) {
    if (date && (!step.completedAt || localDate(new Date(step.completedAt)) !== date)) continue;
    if (keyword && !step.text.toLowerCase().includes(keyword)) continue;
    details.append(el('div', { class: 'history-step' },
      el('span', {}, (step.done ? '✓ ' : '○ ') + step.text),
      step.completedAt ? completionStamp(step.completedAt, !date) : null));
  }
  return details;
}

function openHistoryModal() {
  const now = new Date();
  let cy = now.getFullYear(), cm = now.getMonth();
  let sel = todayStr();
  const grid = el('div', { class: 'cal-grid' });
  const dayList = el('div', { class: 'day-list' });
  const title = el('span', { class: 'cal-title' });

  function renderCal() {
    title.textContent = `${cy}年${cm + 1}月`;
    grid.replaceChildren();
    for (const w of WEEK_CN) grid.append(el('div', { class: 'cal-dow' }, w));
    const first = new Date(cy, cm, 1);
    const days = new Date(cy, cm + 1, 0).getDate();
    for (let i = 0; i < first.getDay(); i++) grid.append(el('div', {}));
    for (let d = 1; d <= days; d++) {
      const ds = `${cy}-${String(cm + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const its = dayItems(ds);
      const unfinished = its.some((i) => !doneOnDate(i, ds));
      const hasDone = its.some((i) => doneOnDate(i, ds));
      const cell = el('div', {
        class: 'cal-cell' + (ds === todayStr() ? ' today' : '') + (ds === sel ? ' selected' : ''),
        dataset: { date: ds },
      }, String(d));
      if (its.length) {
        cell.append(el('span', { class: 'cal-dot ' + (unfinished && hasDone ? 'mixed' : unfinished ? 'has-unfinished' : 'has-done'), title: `${its.length} 条计划` }));
      }
      cell.addEventListener('click', () => { sel = ds; renderCal(); renderDayList(); });
      grid.append(cell);
    }
  }

  function renderDayList() {
    dayList.replaceChildren();
    const its = dayItems(sel);
    const retroBtn = el('button', { class: 'btn btn-ghost btn-sm', onclick: () => openItemModal({ type: 'today', date: sel, retro: true }) }, `＋ 补写到 ${fmtMD(sel)}`);
    dayList.append(el('h4', {}, `${fmtFull(sel)} ${weekdayCN(sel)} · ${its.length} 条`, retroBtn));
    if (!its.length) {
      dayList.append(el('div', { class: 'empty-tip' }, '当天没有计划记录，可以补写'));
      return;
    }
    for (const it of its) {
      const done = doneOnDate(it, sel);
      const row = el('div', { class: 'day-item' },
        el('span', { class: 'mini-cb' + (done ? ' checked' : '') }),
        el('span', { class: 'dtext' + (done ? ' done' : '') }, it.text),
        el('span', { class: 'dtype' }, it.type === 'today' ? '今日' : '长期'),
      );
      if (it.recurring === 'daily') row.append(el('span', { class: 'badge habit' }, done ? '已打卡' : '未打卡'));
      if (it.retro) row.append(el('span', { class: 'badge retro' }, '补记'));
      dayList.append(row, historyDetails(it, sel));
    }
  }

  const searchInput = el('input', { type: 'search', placeholder: '搜索所有计划（含归档）…' });
  const searchResults = el('div', { class: 'search-results' });
  searchInput.addEventListener('input', () => {
    const kw = searchInput.value.trim().toLowerCase();
    searchResults.replaceChildren();
    if (!kw) return;
    const hits = DB.items.filter((i) => !i.deletedAt && (i.text.toLowerCase().includes(kw) ||
      i.subtasks?.some(s => s.text.toLowerCase().includes(kw))))
      .sort((a, b) => (b.createDate || '').localeCompare(a.createDate || ''))
      .slice(0, 50);
    if (!hits.length) { searchResults.append(el('div', { class: 'empty-tip' }, '没有匹配的计划')); return; }
    for (const it of hits) {
      searchResults.append(el('div', { class: 'day-item' },
        el('span', { class: 'mini-cb' + (it.done ? ' checked' : '') }),
        el('span', { class: 'dtext' + (it.done ? ' done' : '') }, it.text),
        el('span', { class: 'dtype' }, `${it.createDate} ${it.type === 'today' ? '今' : '长'}`),
      ), historyDetails(it, null, kw));
    }
  });

  openModal(el('div', {},
    el('h3', {}, '📅 历史计划', el('button', { class: 'm-close', onclick: closeModal }, '✕')),
    el('div', { class: 'cal-nav' },
      el('button', { onclick: () => { cm--; if (cm < 0) { cm = 11; cy--; } renderCal(); } }, '‹'),
      title,
      el('button', { onclick: () => { cm++; if (cm > 11) { cm = 0; cy++; } renderCal(); } }, '›'),
    ),
    grid,
    dayList,
    el('div', { class: 'search-row' }, el('div', { class: 'field' }, searchInput), searchResults),
    el('div', { class: 'hint' }, '● 绿点=当天计划全部完成　● 橙点=有未完成　双色=部分完成'),
  ));
  renderCal();
  renderDayList();
}

/* ---------------- 回收站 ---------------- */
function openTrashModal() {
  const trashed = DB.items.filter((i) => i.deletedAt && !i.purged); // purged 墓碑不再进回收站（不可恢复已生效）
  const box = el('div', {});
  const h3 = el('h3', {}, `🗑️ 回收站（${trashed.length}）`);
  if (trashed.length) {
    h3.append(el('button', {
      class: 'btn btn-danger btn-sm', style: 'margin-left:auto',
      onclick: async () => {
        if (await confirmUI('清空回收站？此操作不可恢复')) {
          for (const i of DB.items) if (i.deletedAt && !i.purged) { i.purged = true; touch(i); } // 墓碑化，跨设备生效
          await save(); render(); openTrashModal();
        }
      },
    }, '清空'));
  }
  h3.append(el('button', { class: 'm-close', onclick: closeModal }, '✕'));
  box.append(h3);
  if (!trashed.length) {
    box.append(el('div', { class: 'trash-empty' }, '回收站是空的'));
  } else {
    for (const it of trashed) {
      box.append(el('div', { class: 'trash-item' },
        el('span', { class: 't-text' }, it.text),
        el('span', { class: 't-date' }, `${it.type === 'today' ? '今日' : '长期'} · 删于 ${it.deletedAt}`),
        el('button', { class: 'btn btn-ghost btn-sm', onclick: () => restoreItem(it.id) }, '恢复'),
        el('button', {
          class: 'btn btn-danger btn-sm',
          onclick: async () => { if (await confirmUI('彻底删除？不可恢复')) purgeItem(it.id); },
        }, '彻底删除'),
      ));
    }
  }
  openModal(box);
}

/* ---------------- 设置 ---------------- */
const BG_SWATCHES = ['', '#ffffff', '#fffdf5', '#f0f4ff', '#f0f7f0', '#fff2f6', '#eef2fa'];

function openSettingsModal() {
  const s = DB.settings;

  const themeSel = el('select', {}, el('option', { value: 'auto' }, '跟随节日自动'));
  for (const [id, t] of Object.entries(THEMES)) {
    if (id === 'default') continue;
    themeSel.append(el('option', { value: id }, `${t.emoji} ${t.name}`));
  }
  themeSel.value = s.themeMode || 'auto';

  async function persist() { await save(); renderBannerAndTheme(); }

  themeSel.addEventListener('change', () => { s.themeMode = themeSel.value; persist(); });

  const swatchBox = el('div', { class: 'swatches' });
  BG_SWATCHES.forEach((c) => {
    const sw = c === ''
      ? el('div', { class: 'swatch-auto', title: '跟随主题' }, '自')
      : el('div', { class: 'swatch', title: c });
    if (c !== '') sw.style.background = c;
    if ((s.bgColor || '') === c) sw.classList.add('selected');
    sw.addEventListener('click', () => {
      s.bgColor = c;
      swatchBox.querySelectorAll('.selected').forEach((n) => n.classList.remove('selected'));
      sw.classList.add('selected');
      persist();
    });
    swatchBox.append(sw);
  });
  const customColor = el('input', { type: 'color', title: '自定义背景色', value: s.bgColor || '#fffdf5' });
  customColor.addEventListener('input', () => {
    s.bgColor = customColor.value;
    swatchBox.querySelectorAll('.selected').forEach((n) => n.classList.remove('selected'));
    persist();
  });

  const opRange = el('input', { type: 'range', min: '30', max: '100', value: String(Math.round((s.opacity || 1) * 100)) });
  const opVal = el('span', { class: 'range-val' }, `${Math.round((s.opacity || 1) * 100)}%`);
  opRange.addEventListener('input', async () => {
    s.opacity = Number(opRange.value) / 100;
    opVal.textContent = `${opRange.value}%`;
    await API.setOpacity(s.opacity);
  });
  opRange.addEventListener('change', persist);

  const fsRange = el('input', { type: 'range', min: '12', max: '22', value: String(s.fontSize || 14) });
  const fsVal = el('span', { class: 'range-val' }, `${s.fontSize || 14}px`);
  fsRange.addEventListener('input', () => {
    s.fontSize = Number(fsRange.value);
    fsVal.textContent = `${fsRange.value}px`;
    document.documentElement.style.setProperty('--fs', `${s.fontSize}px`);
  });
  fsRange.addEventListener('change', persist);

  const remindCb = el('input', { type: 'checkbox' });
  remindCb.checked = !!s.remindEnabled;
  const remindSel = el('select', {},
    el('option', { value: 'day1_9am' }, 'DDL 前一天 09:00'),
    el('option', { value: 'day0_9am' }, 'DDL 当天 09:00'),
    el('option', { value: 'hour2' }, 'DDL 前 2 小时'),
  );
  remindSel.value = s.remindPreset || 'day1_9am';
  remindCb.addEventListener('change', () => { s.remindEnabled = remindCb.checked; persist(); });
  remindSel.addEventListener('change', () => { s.remindPreset = remindSel.value; persist(); });

  // 同步服务器配置（server.js 部署在常开 Mac 上；网页版自动用当前站点，无需手填）
  const syncUrlInput = el('input', { type: 'text', placeholder: 'http://192.168.x.x:8787' });
  syncUrlInput.value = s.syncUrl || '';
  const syncTokenInput = el('input', { type: 'text', placeholder: '服务端启动时打印的 Token' });
  syncTokenInput.value = s.syncToken || '';
  const syncStatus = el('div', { class: 'hint' },
    lastSyncOk === null ? '未同步过' : lastSyncOk ? `✅ 已同步 ${new Date(lastSyncAt).toLocaleTimeString()}` : '❌ 同步失败：检查地址 / Token / 服务器是否在线');
  const syncSaveBtn = el('button', { class: 'btn btn-ghost btn-sm', style: 'margin-top:6px' }, '保存并立即同步');
  syncSaveBtn.addEventListener('click', async () => {
    s.syncUrl = syncUrlInput.value.trim();
    s.syncToken = syncTokenInput.value.trim();
    await save();
    await syncNow();
    openSettingsModal(); // 重开刷新状态显示
  });

  // 排序方式：auto=按结束时间（默认，拖动某条后自动变 manual）
  const isAuto = (s.sortMode || 'auto') !== 'manual';
  const sortHint = el('div', { class: 'hint', style: 'margin-top:12px' }, isAuto
    ? '排序：按结束时间（截止日期 / 提醒时间，早的在前）'
    : '排序：手动拖动');
  const sortBtn = el('button', { class: 'btn btn-ghost btn-sm', style: 'margin-top:6px' }, isAuto ? '切换为手动排序' : '恢复按结束时间排序');
  sortBtn.addEventListener('click', async () => {
    s.sortMode = isAuto ? 'manual' : 'auto';
    await save(); render(); openSettingsModal();
  });

  const btnExport = el('button', { class: 'btn btn-ghost btn-sm' }, '📤 导出备份 JSON');
  btnExport.addEventListener('click', async () => {
    const r = await API.exportData(JSON.stringify(DB, null, 2));
    btnExport.textContent = r.ok ? `✅ 已导出` : '❌ 已取消';
  });
  const btnQuit = el('button', { class: 'btn btn-danger btn-sm web-hide', title: '完全退出记事本（停止后台提醒）' }, '退出应用');
  btnQuit.addEventListener('click', async () => { await save(); API.quitApp(); });
  const btnImport = el('button', { class: 'btn btn-ghost btn-sm' }, '📥 导入备份');
  btnImport.addEventListener('click', async () => {
    const r = await API.importData();
    if (!r.ok) { btnImport.textContent = r.error ? '❌ 文件解析失败' : '已取消'; return; }
    try {
      const data = JSON.parse(r.data);
      if (!Array.isArray(data.items)) throw new Error('bad format');
      const ids = new Set(DB.items.map((i) => i.id));
      let added = 0;
      // @CfSecAICode 遵循消费金融安全编码 SEC-INPUT-001: 导入数据逐字段白名单校验、按 id 去重，异常字段回退默认值
      for (const raw of data.items) {
        if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || ids.has(raw.id)) continue; // 按 id 去重合并
        ids.add(raw.id);
        DB.items.push({
          id: raw.id, text: String(raw.text || '').slice(0, 500),
          type: raw.type === 'longterm' ? 'longterm' : 'today',
          createDate: /^\d{4}-\d{2}-\d{2}$/.test(raw.createDate) ? raw.createDate : todayStr(),
          dueDate: /^\d{4}-\d{2}-\d{2}$/.test(raw.dueDate) ? raw.dueDate : null,
          done: !!raw.done, doneDate: /^\d{4}-\d{2}-\d{2}$/.test(raw.doneDate) ? raw.doneDate : null,
          deferCount: Number(raw.deferCount) >= 0 ? Math.round(Number(raw.deferCount)) : 0,
          retro: !!raw.retro, remindedAt: null,
          remindAt: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw.remindAt) ? raw.remindAt : null,
          firedAt: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw.firedAt) ? raw.firedAt : null,
          recurring: raw.recurring === 'daily' ? 'daily' : null,
          ...sanitizePlanFields(raw),
          deletedAt: /^\d{4}-\d{2}-\d{2}$/.test(raw.deletedAt) ? raw.deletedAt : null,
          purged: !!raw.purged,
          updatedAt: new Date().toISOString(),
          sort: Number.isFinite(Number(raw.sort)) ? Number(raw.sort) : nextSort(raw.type === 'longterm' ? 'longterm' : 'today'),
        });
        added++;
      }
      resetRecurringForNewDay();
      await save();
      render();
      btnImport.textContent = `✅ 导入 ${added} 条`;
    } catch { btnImport.textContent = '❌ 格式错误'; }
  });

  openModal(el('div', {},
    el('h3', {}, '⚙️ 设置', el('button', { class: 'm-close', onclick: closeModal }, '✕')),
    el('div', { class: 'field' }, el('label', {}, '主题'), themeSel, el('div', { class: 'hint' }, '自动模式按节日切换配色，手动选择则固定主题')),
    el('div', { class: 'field' }, el('label', {}, '背景色（默认跟随主题）'), swatchBox),
    el('div', { class: 'field' }, el('label', {}, '窗口透明度'), el('div', { class: 'range-row' }, opRange, opVal)),
    el('div', { class: 'field' }, el('label', {}, '正文字号'), el('div', { class: 'range-row' }, fsRange, fsVal)),
    el('div', { class: 'field' }, el('label', {}, 'DDL 提醒（系统通知）'), el('div', { class: 'check-row' }, remindCb, remindSel)),
    el('div', { class: 'field' }, el('label', {}, '同步服务器（多台电脑 / 手机网页版）'),
      syncUrlInput, syncTokenInput, syncSaveBtn, syncStatus),
    el('div', { class: 'field' }, el('label', {}, '排序方式'), sortHint, sortBtn),
    el('div', { class: 'btn-row' }, btnImport, btnExport, btnQuit),
    el('div', { class: 'hint' }, '点 ✕ 隐藏到托盘；完全退出用「退出应用」。窗口位置大小自动记忆。'),
  ));
}

/* ---------------- Modal 基础设施 ---------------- */
function openModal(contentNode) {
  $('#modal').replaceChildren(contentNode);
  $('#modal-mask').hidden = false;
}
function closeModal() { $('#modal-mask').hidden = true; }

// 自绘确认弹窗：Electron 渲染进程中原生 confirm() 有窗口假死风险，统一用此替代
function confirmUI(message) {
  return new Promise((resolve) => {
    const done = (v) => { closeModal(); resolve(v); };
    openModal(el('div', {},
      el('h3', {}, '请确认', el('button', { class: 'm-close', onclick: () => done(false) }, '✕')),
      el('div', { style: 'font-size:13px; line-height:1.7; margin:4px 0 2px;' }, message),
      el('div', { class: 'btn-row' },
        el('button', { class: 'btn btn-ghost btn-sm', onclick: () => done(false) }, '取消'),
        el('button', { class: 'btn btn-danger btn-sm', onclick: () => done(true) }, '确定'),
      ),
    ));
  });
}

/* ---------------- 提醒扫描 ---------------- */
function remindTimeOf(item) {
  const p = DB.settings.remindPreset;
  const deadline = new Date(deadlineOf(item));
  if (p === 'hour2') return new Date(deadline.getTime() - 2 * 3600 * 1000);
  const nine = new Date(item.dueDate + 'T09:00:00');
  if (p !== 'day0_9am') nine.setDate(nine.getDate() - 1);
  return nine > deadline ? deadline : nine;
}

// 每分钟仍会日切和同步，只在下一次刷新前有精确截止或提醒时额外唤醒。
let deadlineTimer;
function scheduleDeadlineUpdate() {
  clearTimeout(deadlineTimer);
  const now = Date.now();
  let next = Infinity;
  for (const it of DB.items) {
    if (it.deletedAt || it.done || !it.dueDate || !it.dueTime) continue;
    const lateAt = new Date(deadlineOf(it)).getTime() + 1000;
    const remindAt = remindTimeOf(it).getTime();
    if (lateAt > now) next = Math.min(next, lateAt);
    if (DB.settings.remindEnabled && remindAt > now) next = Math.min(next, remindAt);
  }
  if (next - now <= 61000) {
    deadlineTimer = setTimeout(() => { scanReminders(); render(); }, next - now);
  }
}

async function scanReminders() {
  if (!DB.settings.remindEnabled) return;
  const now = new Date();
  const t = todayStr();
  let changed = false;
  for (const it of DB.items) {
    if (it.deletedAt) continue;
    // ① 每条备忘录的自定义提醒：到点发系统通知（已完成/今日已打卡则跳过）
    if (it.remindAt && it.firedAt !== it.remindAt && now >= new Date(it.remindAt)) {
      const doneToday = it.recurring === 'daily'
        ? (Array.isArray(it.log) && it.log.includes(t))
        : it.done;
      if (!doneToday) {
        it.firedAt = it.remindAt;
        touch(it); // 触发状态随 updatedAt 传播，避免其他设备合并回旧值后重复提醒
        changed = true;
        API.notify('⏰ 时间到了', `「${it.text}」${it.remindAt.slice(5, 10).replace('-', '/')} ${it.remindAt.slice(11, 16)} 的提醒`);
      }
    }
    // ② DDL 提醒
    if (!it.dueDate || it.done) continue;
    const rt = remindTimeOf(it);
    if (now < rt) continue;                                  // 还没到提醒时间
    if (now > new Date(deadlineOf(it)).getTime() + 999) continue;
    const rday = localDate(rt);
    if (it.remindedAt === rday) continue;                     // 当轮已提醒过，去重
    it.remindedAt = rday;
    touch(it); // 同上：触发状态需传播
    changed = true;
    const rel = (it.dueDate === todayStr() ? '今天' : fmtFull(it.dueDate)) + (it.dueTime ? ' ' + it.dueTime : '');
    API.notify('⏰ DDL 提醒', `「${it.text}」${rel}截止，抓紧完成！`);
  }
  if (changed) await save();
}

/* ---------------- 多设备同步（server.js） ---------------- */
// 条目级合并：按 id 对齐，updatedAt 新者胜；缺的补；永不物理删除（删除走 deletedAt 墓碑）
// 注：日切自动重置（打卡勾选重置/顺延计数）不打时间戳，避免后台自动变更覆盖其他设备的手动操作
function mergeRemote(remote) {
  const map = new Map(DB.items.map((i) => [i.id, i]));
  let changed = false;
  for (const r of remote) {
    if (!r || typeof r.id !== 'string') continue;
    const l = map.get(r.id);
    if (!l || (r.updatedAt || '') > (l.updatedAt || '')) {
      map.set(r.id, { ...r, ...sanitizePlanFields(r, l) });
      changed = true;
    }
  }
  if (changed) {
    DB.items = [...map.values()];
    resetRecurringForNewDay();
  }
  return changed;
}

let syncBusy = false;
let lastSyncOk = null;
let lastSyncAt = 0;

async function syncNow() {
  const url = (DB.settings.syncUrl || '').trim();
  if (!url || syncBusy) return;
  syncBusy = true;
  try {
    // @CfSecAICode 遵循消费金融安全编码 SEC-AUTH-001: 请求携带服务端签发的 token 鉴权，不信任其他客户端身份
    const token = DB.settings.syncToken || '';
    const r = await fetch(`${url.replace(/\/+$/, '')}/api/notes?token=${encodeURIComponent(token)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: DB.items }),
    });
    if (r.status === 401) throw new Error('token 无效');
    if (!r.ok) throw new Error('server ' + r.status);
    const data = await r.json();
    if (Array.isArray(data.items) && mergeRemote(data.items)) {
      await save();
      render();
    }
    lastSyncOk = true;
    lastSyncAt = Date.now();
  } catch {
    lastSyncOk = false;
  } finally {
    syncBusy = false;
  }
}

// 保存后防抖推送：连点操作合并成一次网络请求
let syncTimer = null;
function scheduleSync() {
  if (!DB.settings.syncUrl) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, 1500);
}
window.addEventListener('notes-dirty', scheduleSync); // web.js saveData 后触发（Electron 端 save() 直接触发）

/* ---------------- 日切：跨天驻留/顺延 + 打卡重置 ---------------- */
// 打卡型习惯：把"以前完成过"的勾选重置为未完成（log 保留，条目照常驻留显示）
function resetRecurringForNewDay() {
  const t = todayStr();
  let changed = false;
  for (const it of DB.items) {
    if (it.recurring !== 'daily') continue;
    const previousDay = it.done && it.doneDate && it.doneDate < t;
    if (previousDay) {
      it.done = false;
      it.doneDate = null;
      it.completedAt = null;
      changed = true;
    }
    for (const step of it.subtasks || []) {
      if (step.done && (previousDay || (step.completedAt && localDate(new Date(step.completedAt)) < t))) {
        setStepDone(step, false);
        changed = true;
      }
    }
  }
  return changed;
}

async function tick() {
  const t = todayStr();
  if (t !== currentDay) {
    currentDay = t;
    let changed = resetRecurringForNewDay();
    for (const it of DB.items) {
      if (it.type === 'today' && !it.done && !it.deletedAt && it.recurring !== 'daily') { it.deferCount = (it.deferCount || 0) + 1; changed = true; }
    }
    if (changed) await save();
  }
  render();
  scanReminders();
  syncNow();
}

/* ---------------- 窗口控制 ---------------- */
function bindWindowControls() {
  $('#btn-pin').addEventListener('click', async () => {
    pinned = !pinned;
    await API.setPinned(pinned);
    renderChrome();
  });
  $('#btn-history').addEventListener('click', openHistoryModal);
  $('#btn-trash').addEventListener('click', openTrashModal);
  $('#btn-settings').addEventListener('click', openSettingsModal);
  $('#btn-min').addEventListener('click', () => API.minimizeWindow());
  $('#btn-close').addEventListener('click', () => API.hideWindow());

  document.querySelectorAll('.add-btn').forEach((b) => {
    b.addEventListener('click', () => openItemModal({ type: b.dataset.type }));
  });

  // 右下角手柄调窗口大小
  const handle = $('#resize-handle');
  let resizing = false;
  let lastSent = 0;
  handle.addEventListener('mousedown', (e) => { resizing = true; e.preventDefault(); });
  window.addEventListener('mousemove', (e) => {
    if (!resizing) return;
    const now = Date.now();
    if (now - lastSent < 40) return; // 节流
    lastSent = now;
    if (e.movementX || e.movementY) API.resizeBy(e.movementX, e.movementY);
  });
  window.addEventListener('mouseup', () => { resizing = false; });

  // Modal 通用关闭
  $('#modal-mask').addEventListener('click', (e) => { if (e.target === $('#modal-mask')) closeModal(); });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });
}

/* ---------------- 启动 ---------------- */
(async function init() {
  DB = await API.loadData();
  if (!DB.settings) DB.settings = { themeMode: 'auto', bgColor: '', opacity: 1, fontSize: 14, remindEnabled: true, remindPreset: 'day1_9am' };
  if (!Array.isArray(DB.items)) DB.items = [];
  // 同步迁移：老条目补 updatedAt（按创建日期兜底），否则无法参与合并
  for (const it of DB.items) {
    Object.assign(it, sanitizePlanFields(it));
    if (!it.updatedAt) it.updatedAt = (it.createDate || todayStr()) + 'T00:00:00.000';
  }
  pinned = await API.getPinned();
  currentDay = todayStr();
  document.documentElement.style.setProperty('--fs', `${DB.settings.fontSize || 14}px`);
  if (resetRecurringForNewDay()) await save(); // 应用几天没开时，把过期的打卡勾选重置
  await syncNow(); // 启动即同步：多设备开机自动对齐；服务器有数据（第二台设备）则不再种示例
  // 有历史数据即视为已完成初始化，防止"删光所有条目后重启时示例数据复活"
  if (DB.items.length > 0) DB.settings.demoSeeded = true;
  if (DB.items.length === 0 && !DB.settings.demoSeeded) {
    seedDemo(DB.items); // 首次打开预置示例，便于了解各功能徽章
    DB.settings.demoSeeded = true;
    await save();
  }

  bindWindowControls();
  bindPointerSort('#list-long');
  bindPointerSort('#list-today');

  render();
  scanReminders();
  setInterval(tick, 60000); // 每分钟：跨天检测 + 刷新 + 提醒扫描
})();
