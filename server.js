// 桌面记事本 - 同步服务器（零依赖，node server.js 即可运行）
// 职责：
//   1. 网页版静态文件（renderer/ 目录）：手机/其他电脑浏览器访问
//   2. 同步 API：GET 全量 / PUT 条目级合并（按 updatedAt 新者胜，删除走 deletedAt 墓碑）
//   3. Token 鉴权：首次启动自动生成，手机端把它放进 URL（?token=xxx）
// 用法：node server.js   （默认端口 8787，可用 PORT=xxx 覆盖）
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 8787;
// STORE_FILE 可用环境变量覆盖（e2e 测试用隔离存储，不动真实数据）；不设时默认不变
const STORE_FILE = process.env.STORE_FILE ? path.resolve(process.env.STORE_FILE) : path.join(__dirname, 'server-store.json');
const RENDERER_DIR = path.join(__dirname, 'renderer');
const MAX_BODY = 5 * 1024 * 1024; // 请求体上限 5MB，防滥用

// ---------- Token：唯一访问凭证，首次启动生成并落盘 ----------
// @CfSecAICode 遵循消费金融安全编码 SEC-AUTH-001: 访问凭证由服务端生成保管，客户端仅凭 token 鉴权，不接受客户端自定义身份
function loadToken() {
  try {
    const cfg = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
    if (typeof cfg.token === 'string' && /^[a-f0-9]{64}$/.test(cfg.token)) return cfg.token;
  } catch { /* 首次启动无文件 */ }
  const token = crypto.randomBytes(32).toString('hex');
  saveStore({ token, items: [] });
  return token;
}
let TOKEN = loadToken();
// @CfSecAICode 遵循消费金融安全编码 SEC-INPUT-001: 请求体 JSON 解析失败/超限时拒绝，不尝试纠正
function authorized(req, url) {
  const t = url.searchParams.get('token') || req.headers['x-token'] || '';
  return typeof t === 'string' && t.length === TOKEN.length &&
    crypto.timingSafeEqual(Buffer.from(t), Buffer.from(TOKEN));
}

// ---------- 存储：服务端权威全量（含 deletedAt 墓碑，条目永不物理删除） ----------
function loadStore() {
  try {
    const s = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
    if (Array.isArray(s.items) && typeof s.token === 'string') return s;
  } catch { /* ignore */ }
  return { token: TOKEN, items: [] };
}
function saveStore(s) {
  const tmp = STORE_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(s, null, 2), 'utf8'); // 原子写防半截文件
  fs.renameSync(tmp, STORE_FILE);
}

// 条目级合并：按 id 对齐，updatedAt（ISO 字符串，字典序即时间序）新者胜；缺的补；永不删除
// @CfSecAICode 遵循消费金融安全编码 SEC-INPUT-001: 收到的条目逐字段白名单净化后才入库
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
function sanitizeItem(it, fallbackSort) {
  if (!it || typeof it !== 'object' || typeof it.id !== 'string' || it.id.length > 64) return null;
  return {
    id: it.id,
    text: typeof it.text === 'string' ? it.text.slice(0, 500) : '',
    type: it.type === 'longterm' ? 'longterm' : 'today',
    createDate: typeof it.createDate === 'string' && DATE_RE.test(it.createDate) ? it.createDate : null,
    dueDate: typeof it.dueDate === 'string' && DATE_RE.test(it.dueDate) ? it.dueDate : null,
    done: !!it.done,
    doneDate: typeof it.doneDate === 'string' && DATE_RE.test(it.doneDate) ? it.doneDate : null,
    deferCount: typeof it.deferCount === 'number' && it.deferCount >= 0 ? Math.min(Math.round(it.deferCount), 9999) : 0,
    retro: !!it.retro,
    recurring: it.recurring === 'daily' ? 'daily' : null,
    log: Array.isArray(it.log) ? Array.from(new Set(it.log.filter((d) => typeof d === 'string' && DATE_RE.test(d)))).sort().slice(-999) : [],
    remindedAt: typeof it.remindedAt === 'string' && DATE_RE.test(it.remindedAt) ? it.remindedAt : null,
    remindAt: typeof it.remindAt === 'string' && DATETIME_RE.test(it.remindAt) ? it.remindAt : null,
    firedAt: typeof it.firedAt === 'string' && DATETIME_RE.test(it.firedAt) ? it.firedAt : null,
    deletedAt: typeof it.deletedAt === 'string' && DATE_RE.test(it.deletedAt) ? it.deletedAt : null,
    purged: !!it.purged, // 彻底删除墓碑：随 updatedAt 传播后各端隐藏，条目不再复活
    sort: typeof it.sort === 'number' && Number.isFinite(it.sort) ? it.sort : fallbackSort,
    updatedAt: typeof it.updatedAt === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(it.updatedAt) ? it.updatedAt : '1970-01-01T00:00:00.000Z',
  };
}
function mergeInto(store, incoming) {
  const map = new Map(store.items.map((i) => [i.id, i]));
  let i = 0;
  for (const raw of incoming) {
    const it = sanitizeItem(raw, i++);
    if (!it) continue;
    const old = map.get(it.id);
    if (!old || it.updatedAt > old.updatedAt) map.set(it.id, it); // 新者胜；本地缺的只增不删（删除须墓碑）
  }
  store.items = [...map.values()];
}

// ---------- 静态文件（网页版） ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' };
function serveStatic(res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.slice(1);
  const file = path.join(RENDERER_DIR, rel);
  // @CfSecAICode 遵循消费金融安全编码 SEC-INPUT-001: 路径归一化后必须仍落在 renderer 目录内，防路径穿越
  if (!path.resolve(file).startsWith(RENDERER_DIR + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

// ---------- HTTP ----------
const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  // CORS：手机网页版同源无需；Electron 桌面端跨源需要。鉴权仍靠 token。
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,PUT,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,X-Token');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  if (url.pathname.startsWith('/api/')) {
    // @CfSecAICode 遵循消费金融安全编码 SEC-AUTH-001: 所有 /api 请求先校验 token，未通过一律 401
    if (!authorized(req, url)) { res.writeHead(401, { 'Content-Type': 'application/json' }); return res.end('{"error":"unauthorized"}'); }
    const store = loadStore();
    if (req.method === 'GET' && url.pathname === '/api/notes') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ items: store.items, serverTime: new Date().toISOString() }));
    }
    if (req.method === 'PUT' && url.pathname === '/api/notes') {
      let body = [];
      let size = 0;
      req.on('data', (c) => {
        size += c.length;
        if (size > MAX_BODY) { req.destroy(); return; }
        body.push(c);
      });
      req.on('end', () => {
        try {
          const data = JSON.parse(Buffer.concat(body).toString('utf8'));
          if (!Array.isArray(data.items)) throw new Error('bad format');
          mergeInto(store, data.items);
          saveStore(store);
          // 返回合并后的服务端权威全量，客户端据此再对齐（一次往返完成双向同步）
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ items: store.items, serverTime: new Date().toISOString() }));
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'bad request' }));
        }
      });
      return;
    }
    res.writeHead(404); return res.end();
  }
  serveStatic(res, url.pathname);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('桌面记事本同步服务已启动');
  console.log(`  本机访问:   http://localhost:${PORT}/`);
  console.log(`  局域网访问: http://<本机IP>:${PORT}/`);
  console.log(`  同步 Token: ${TOKEN}`);
  console.log('  手机浏览器打开 http://<本机IP>:' + PORT + '/?token=' + TOKEN.slice(0, 8) + '… （完整地址见上方 Token 拼接）');
  console.log('  手机上把该地址添加到主屏幕，即可像 App 一样使用');
});
