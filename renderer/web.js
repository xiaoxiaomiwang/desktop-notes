// 桌面记事本 - 网页版适配层
// 非 Electron 环境下（手机/其他电脑浏览器）用 HTTP + localStorage 模拟 window.notes 桥
// 加载顺序：themes.js → web.js → app.js（app.js 取 window.notes || window.WebAPI）
'use strict';

(function () {
  if (window.notes) return; // Electron 环境，走 preload 桥，不启用

  document.body.classList.add('web-mode');

  // Token 从 URL ?token= 捕获存 localStorage（用户会把带 token 的地址存书签/主屏）
  try {
    const t = new URLSearchParams(location.search).get('token');
    if (t && /^[a-zA-Z0-9]{8,}$/.test(t)) localStorage.setItem('dnToken', t);
  } catch { /* ignore */ }

  const storeKey = 'dnWebDB';

  function readDB() {
    try { return JSON.parse(localStorage.getItem(storeKey)); } catch { return null; }
  }

  function showToast(title, body) {
    // @CfSecAICode 遵循消费金融安全编码 FE-XSS-001: 通知内容用 textContent 渲染，禁止 innerHTML
    let box = document.querySelector('.web-toast');
    if (!box) {
      box = document.createElement('div');
      box.className = 'web-toast';
      document.body.append(box);
    }
    box.replaceChildren(
      Object.assign(document.createElement('div'), { className: 'wt-title' }),
      Object.assign(document.createElement('div'), { className: 'wt-body' }),
    );
    box.firstChild.textContent = String(title);
    box.lastChild.textContent = String(body);
    box.classList.add('show');
    setTimeout(() => box.classList.remove('show'), 4000);
  }

  // fetch 同步 API（服务端由 server.js 提供）；token 恒放 query，兼容浏览器直开
  async function syncFetch(method, items) {
    const token = localStorage.getItem('dnToken') || '';
    const r = await fetch(`api/notes?token=${encodeURIComponent(token)}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: method === 'PUT' ? JSON.stringify({ items }) : undefined,
    });
    if (r.status === 401) throw new Error('token 无效，请用带 ?token= 的地址打开');
    if (!r.ok) throw new Error('server ' + r.status);
    return r.json();
  }

  window.WebAPI = {
    // loadData：优先 localStorage（秒开）；预填 syncUrl=当前站点、syncToken=URL 里的 token，
    // 手机端无需任何配置，打开即同步（app.js 的 sync 模块直接可用）
    loadData: async () => {
      const db = readDB() || {
        version: 1,
        settings: { themeMode: 'auto', bgColor: '', opacity: 1, fontSize: 14, remindEnabled: true, remindPreset: 'day1_9am', demoSeeded: true },
        items: [],
      };
      db.settings = db.settings || {};
      db.settings.syncUrl = db.settings.syncUrl || location.origin;
      db.settings.syncToken = db.settings.syncToken || localStorage.getItem('dnToken') || '';
      return db;
    },
    saveData: async (data) => {
      try {
        localStorage.setItem(storeKey, JSON.stringify(data));
        window.dispatchEvent(new CustomEvent('notes-dirty')); // 通知同步模块：本地有新改动，择机推送
        return { ok: true };
      } catch { return { ok: false }; }
    },
    notify: async (title, body) => { showToast(title, body); return { ok: true }; },
    getPinned: async () => true,
    setPinned: async () => ({ ok: true, pinned: true }),
    setOpacity: async () => ({ ok: true }),
    resizeBy: async () => ({ ok: true }),
    hideWindow: () => {},
    minimizeWindow: () => {},
    quitApp: () => {},
    exportData: async (json) => {
      // 网页版导出 = 下载 JSON 文件（Blob + a[download]）
      const blob = new Blob([String(json)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `desktop-notes-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
      return { ok: true };
    },
    importData: async () => {
      // 网页版导入 = 文件选择框读文本
      return new Promise((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json,application/json';
        input.onchange = () => {
          const f = input.files && input.files[0];
          if (!f) return resolve({ ok: false });
          const fr = new FileReader();
          fr.onload = () => resolve({ ok: true, data: String(fr.result) });
          fr.onerror = () => resolve({ ok: false });
          fr.readAsText(f);
        };
        input.click();
      });
    },
    syncFetch, // 暴露给 app.js 的同步模块复用（Electron 端用原生 fetch）
  };
})();
