// 展开状态只影响本机的视图，不随笔记同步。
'use strict';

const foldedPlans = new Set();
try {
  const ids = JSON.parse(localStorage.getItem('foldedPlans') || '[]');
  if (Array.isArray(ids)) ids.forEach(id => foldedPlans.add(id));
} catch { /* 隐私模式下仍可在当前窗口收展 */ }

function setFolded(id, folded) {
  if (folded) foldedPlans.add(id);
  else foldedPlans.delete(id);
  try { localStorage.setItem('foldedPlans', JSON.stringify([...foldedPlans])); } catch { /* 忽略 */ }
}

function setStepDone(step, done, now = new Date()) {
  step.done = done;
  step.completedAt = done ? now.toISOString() : null;
}

async function toggleStep(item, step) {
  const now = new Date();
  setStepDone(step, !step.done, now);
  setDone(item, item.subtasks.every(s => s.done), now);
  touch(item);
  await save();
  render();
}

function appendSteps(item, main, meta) {
  const steps = item.subtasks || [];
  const add = el('button', {
    type: 'button', class: 'step-add', title: '添加子计划',
    onclick: () => openItemModal({ item, focusSteps: true }),
  }, steps.length ? '＋ 添加' : '＋ 子计划');
  if (!steps.length) {
    meta.append(add);
    return;
  }
  const done = steps.filter(s => s.done).length;
  const list = el('ul', { class: 'step-list' });
  for (const step of steps) {
    const button = el('button', {
      class: 'step-check', type: 'button', role: 'checkbox', 'aria-checked': String(step.done),
      onclick: () => toggleStep(item, step),
    }, el('span', { class: 'step-box', 'aria-hidden': 'true' }),
    el('span', { class: 'step-name' }, step.text));
    if (step.completedAt) button.append(completionStamp(step.completedAt));
    list.append(el('li', {}, button));
  }
  const bar = el('progress', { max: steps.length, value: done, 'aria-hidden': 'true' });
  const summary = el('button', { type: 'button', class: 'step-summary' },
    el('span', { class: 'chevron', 'aria-hidden': 'true' }),
    '子计划', el('span', { class: 'step-count' }, `${done}/${steps.length}`), bar);
  function expand(open) {
    list.hidden = !open;
    summary.setAttribute('aria-expanded', String(open));
    summary.title = open ? '收起子计划' : '展开子计划';
  }
  expand(!foldedPlans.has(item.id));
  summary.onclick = () => {
    setFolded(item.id, !list.hidden);
    expand(list.hidden);
  };
  main.append(el('div', { class: 'steps' }, el('div', { class: 'step-head' }, summary, add), list));
}

// 编辑框只操作副本，按取消或 Esc 时原计划保持不变。
function createStepEditor(item) {
  const draft = (item.subtasks || []).map(s => ({ ...s }));
  const rows = el('div', { class: 'step-inputs' });
  const input = el('input', { type: 'text', class: 'step-new', maxlength: MAX_SUBTASK_TEXT,
    placeholder: '写下子计划，回车继续添加', 'aria-label': '新子计划' });
  const add = el('button', { class: 'step-insert', type: 'button', title: '添加子计划', onclick: insert }, '＋');
  const count = el('span', { class: 'draft-count' });
  const box = el('div', { class: 'field step-editor' },
    el('div', { class: 'step-label' }, '子计划', count), rows,
    el('div', { class: 'editor-line' }, input, add));
  function updateCount() {
    count.textContent = draft.length ? `${draft.filter(s => s.done).length}/${draft.length}` : '可选';
    input.disabled = add.disabled = draft.length >= MAX_SUBTASKS;
    input.placeholder = input.disabled ? `最多 ${MAX_SUBTASKS} 个子计划` : '写下子计划，回车继续添加';
  }
  function appendRow(step) {
    const cb = el('input', { type: 'checkbox', 'aria-label': '完成子计划' });
    cb.checked = step.done;
    cb.onchange = () => { setStepDone(step, cb.checked); updateCount(); };
    const text = el('input', { type: 'text', maxlength: MAX_SUBTASK_TEXT, 'aria-label': '子计划内容' });
    text.value = step.text;
    text.oninput = () => { step.text = text.value; text.setCustomValidity(''); };
    text.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); input.focus(); }
    };
    const remove = el('button', { class: 'step-remove', type: 'button', title: '移除子计划' }, '×');
    const row = el('div', { class: 'editor-line' }, cb, text, remove);
    remove.onclick = () => {
      draft.splice(draft.indexOf(step), 1);
      row.remove();
      updateCount();
    };
    rows.append(row);
  }
  function insert() {
    if (input.value.trim() && draft.length < MAX_SUBTASKS) {
      const step = { id: uuid(), text: input.value.trim(), done: false, completedAt: null };
      draft.push(step);
      appendRow(step);
      input.value = '';
      updateCount();
    }
    input.focus();
    input.scrollIntoView({ block: 'nearest' });
  }
  input.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); insert(); }
  };
  draft.forEach(appendRow);
  updateCount();
  return {
    box, input,
    collect() {
      if (input.value.trim()) insert(); // 直接点保存时带上尚未回车的末行
      for (const field of rows.querySelectorAll('input[type=text]')) {
        if (!field.value.trim()) {
          field.setCustomValidity('请输入子计划内容，或点右侧 × 移除');
          field.reportValidity();
          return null;
        }
      }
      return sanitizeSubtasks(draft);
    },
  };
}
