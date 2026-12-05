#!/usr/bin/env node
'use strict';

/**
 * 电脑音乐遥控器 - PC 端服务
 *
 * 通过 Windows 系统媒体会话 (SMTC) 读取当前播放的歌曲并下发控制指令，
 * 同时把手机可用的网页遥控器暴露在局域网中。
 *
 * 无第三方依赖，仅使用 Node.js 内置模块。
 */

const http = require('http');
const fs = require('fs');
const os = require('os');
const net = require('net');
const dgram = require('dgram');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = __dirname;
const netease = require('./netease.js');
const PUBLIC_DIR = path.join(ROOT, 'public');
const AGENT_SCRIPT = path.join(ROOT, 'agent.ps1');
const VERSION = '1.0.0';
const EXPLICIT_PORT = process.env.MR_PORT || process.argv[2] || 0;
const START_PORT = Number(EXPLICIT_PORT || 8080);
const DISCOVERY_PORT = Number(process.env.MR_DISCOVERY_PORT || 8099);
const POWERSHELL = path.join(
  process.env.SystemRoot || 'C:\\Windows',
  'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'
);

/* ------------------------------------------------------------------ */
/* 日志                                                                */
/* ------------------------------------------------------------------ */

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function log(msg) {
  console.log(`[${stamp()}] ${msg}`);
}

function warn(msg) {
  console.log(`[${stamp()}] ! ${msg}`);
}

/* ------------------------------------------------------------------ */
/* 应用名称映射                                                        */
/* ------------------------------------------------------------------ */

const APP_NAMES = [
  [/cloudmusic/i, '网易云音乐'],
  [/qqmusic/i, 'QQ音乐'],
  [/kugou/i, '酷狗音乐'],
  [/kuwo/i, '酷我音乐'],
  [/spotify/i, 'Spotify'],
  [/zunemusic|music\.ui|mediaplayer|wmp|wmplayer/i, 'Windows 媒体播放器'],
  [/potplayer|mpc-hc|vlc|kmplayer/i, '本地播放器'],
  [/msedge/i, 'Edge 浏览器'],
  [/chrome/i, 'Chrome 浏览器'],
  [/firefox/i, 'Firefox 浏览器'],
  [/bilibili|哔哩哔哩/i, '哔哩哔哩'],
  [/qqlive|tencentvideo|iqiyi|youku/i, '视频客户端'],
  [/foobar|winamp|aimp/i, '本地播放器'],
  [/soda|汽水/i, '汽水音乐'],
  [/lx-music|lxmusic/i, 'LX Music'],
];

function friendlyApp(aumid) {
  if (!aumid) return '未知应用';
  for (const [re, name] of APP_NAMES) {
    if (re.test(aumid)) return name;
  }
  const base = String(aumid).split('!')[0].replace(/\.exe$/i, '');
  const clean = base.split(/[._]/)[0];
  return clean || '未知应用';
}

/* ------------------------------------------------------------------ */
/* 媒体代理（PowerShell 常驻进程 + 本地 TCP 控制通道）                  */
/* ------------------------------------------------------------------ */

const agent = {
  proc: null,
  socket: null,
  controlPort: 0,
  seq: 0,
  pending: new Map(),
  connected: false,
  restartTimer: null,
  lastStart: 0,
};

function handleAgentLine(line) {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (!msg || !msg.id) return;
  const entry = agent.pending.get(String(msg.id));
  if (!entry) return;
  agent.pending.delete(String(msg.id));
  clearTimeout(entry.timer);
  entry.resolve(msg);
}

function rejectAllPending(code) {
  for (const [, entry] of agent.pending) {
    clearTimeout(entry.timer);
    entry.reject(Object.assign(new Error(code), { code }));
  }
  agent.pending.clear();
}

function startControlServer() {
  const server = net.createServer((socket) => {
    if (agent.socket && agent.socket !== socket) {
      try { agent.socket.destroy(); } catch { /* ignore */ }
    }
    agent.socket = socket;
    agent.connected = true;
    startHeartbeat();

    let buffer = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk) => {
      buffer += chunk;
      let index = buffer.indexOf('\n');
      while (index >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (line) handleAgentLine(line);
        index = buffer.indexOf('\n');
      }
    });
    socket.on('error', () => { /* 交给 close 处理 */ });
    socket.on('close', () => {
      if (agent.socket === socket) {
        agent.connected = false;
        agent.socket = null;
      }
      stopHeartbeat();
      rejectAllPending('AGENT_OFFLINE');
    });
  });

  server.on('error', (err) => {
    warn(`控制通道启动失败：${err.message}`);
  });

  server.listen(0, '127.0.0.1', () => {
    agent.controlPort = server.address().port;
    spawnAgent();
  });
}

function spawnAgent() {
  if (agent.proc) return;
  if (Date.now() - agent.lastStart < 800) {
    setTimeout(spawnAgent, 900);
    return;
  }
  agent.lastStart = Date.now();

  if (!fs.existsSync(AGENT_SCRIPT)) {
    warn(`找不到媒体代理脚本：${AGENT_SCRIPT}`);
    return;
  }

  const args = [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', AGENT_SCRIPT, '-Port', String(agent.controlPort),
  ];

  log('正在启动 Windows 媒体代理…');
  let proc;
  try {
    proc = spawn(POWERSHELL, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    warn(`无法启动 PowerShell：${err.message}`);
    return;
  }
  agent.proc = proc;

  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (chunk) => {
    const text = String(chunk).trim();
    if (text) log(`媒体代理：${text}`);
  });
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', (chunk) => {
    const text = String(chunk).trim();
    if (text) log(`媒体代理：${text}`);
  });

  const restart = (why) => {
    if (agent.proc !== proc) return;
    agent.proc = null;
    if (agent.socket) {
      try { agent.socket.destroy(); } catch { /* ignore */ }
    }
    agent.connected = false;
    rejectAllPending('AGENT_OFFLINE');
    if (agent.restartTimer) clearTimeout(agent.restartTimer);
    agent.restartTimer = setTimeout(() => {
      agent.restartTimer = null;
      spawnAgent();
    }, 2000);
    if (why) log(`媒体代理退出（${why}），2 秒后重启`);
  };

  proc.on('error', (err) => restart(err.message));
  proc.on('exit', (code) => restart(`exit ${code}`));
}

let controlStarted = false;
function ensureControl() {
  if (!controlStarted) {
    controlStarted = true;
    startControlServer();
  }
}

function agentRequest(payload, timeoutMs = 6000) {
  return new Promise((resolve, reject) => {
    if (!agent.connected || !agent.socket) {
      reject(Object.assign(new Error('agent offline'), { code: 'AGENT_OFFLINE' }));
      return;
    }
    const id = String(++agent.seq);
    const timer = setTimeout(() => {
      agent.pending.delete(id);
      reject(Object.assign(new Error('agent timeout'), { code: 'AGENT_TIMEOUT' }));
    }, timeoutMs);
    agent.pending.set(id, { resolve, timer });
    try {
      agent.socket.write(JSON.stringify(Object.assign({ id }, payload)) + '\n');
    } catch (err) {
      agent.pending.delete(id);
      clearTimeout(timer);
      reject(Object.assign(new Error('agent write failed'), { code: 'AGENT_OFFLINE' }));
    }
  });
}

/* 心跳：让 agent.ps1 在服务被强杀（关黑窗口 / kill -9）后能自行超时退出，不留孤儿进程 */
let heartbeatTimer = null;

function stopHeartbeat() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

function startHeartbeat() {
  stopHeartbeat();
  heartbeatTimer = setInterval(() => {
    if (!agent.connected) {
      stopHeartbeat();
      return;
    }
    agentRequest({ cmd: 'ping' }, 4000).catch(() => {});
  }, 25000);
  if (heartbeatTimer.unref) heartbeatTimer.unref();
}

/* ------------------------------------------------------------------ */
/* 状态                                                                 */
/* ------------------------------------------------------------------ */

let statusCache = { key: '', data: null, at: 0 };
let statusInflight = null;

function normalizeStatus(raw) {
  const data = Object.assign({}, raw);
  delete data.id;
  data.appName = friendlyApp(raw.sessionId);
  data.pcName = os.hostname();
  data.receivedAt = Date.now();
  if (Array.isArray(data.sessions)) {
    data.sessions = data.sessions.map((s) => ({
      id: s.id,
      status: s.status,
      appName: friendlyApp(s.id),
      title: s.title || '',
      artist: s.artist || '',
    }));
  }
  return data;
}

async function getStatus(force, sessionId) {
  const key = sessionId || '';
  const now = Date.now();
  if (!force && statusCache.data && statusCache.key === key && now - statusCache.at < 500) {
    return statusCache.data;
  }
  if (statusInflight && statusInflight.key === key) return statusInflight.promise;

  const promise = (async () => {
    const payload = { cmd: 'status' };
    if (key) payload.sessionId = key;
    const res = await agentRequest(payload);
    if (!res.ok) {
      throw Object.assign(new Error(res.code || 'STATUS_FAILED'), { code: res.code || 'STATUS_FAILED' });
    }
    const data = normalizeStatus(res);
    await attachNetease(data);
    statusCache = { key, data, at: Date.now() };
    if (data.hasSession && data.artKey) ensureArt(data);
    return data;
  })();

  statusInflight = { key, promise };
  try {
    return await promise;
  } finally {
    if (statusInflight && statusInflight.promise === promise) statusInflight = null;
  }
}

/* ------------------------------------------------------------------ */
/* 网易云附加信息（播放模式 / 进度）：通过 CEF 调试端口直接操作渲染进程   */
/* ------------------------------------------------------------------ */

let neAvailCache = { at: 0, value: false };
let neGood = { at: 0, mode: '', modeTitle: '' };

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms).unref?.()),
  ]);
}

async function neteaseAvailable() {
  if (Date.now() - neAvailCache.at < 4000) return neAvailCache.value;
  let value = await netease.isAvailable();
  /* 客户端忙的时候 /json/list 偶尔会慢一拍，再确认一次免得界面按钮闪没 */
  if (!value) {
    await new Promise((r) => setTimeout(r, 260));
    value = await netease.isAvailable();
  }
  neAvailCache = { at: Date.now(), value };
  return value;
}

function isNeteaseSession(data) {
  const sid = String(data.sessionId || '').toLowerCase();
  const app = String(data.appName || '');
  return sid.includes('cloudmusic') || sid.includes('netease') || app.includes('网易云');
}

async function attachNetease(data) {
  if (!data || !data.hasSession) return data;
  if (!isNeteaseSession(data)) {
    data.netease = { supported: false, available: false, reason: 'APP_NOT_NETEASE' };
    return data;
  }
  if (!(await neteaseAvailable())) {
    data.netease = { supported: true, available: false, reason: 'CDP_OFF', modes: netease.MODES };
    return data;
  }
  try {
    const [mode, progress] = await withTimeout(
      Promise.all([netease.getMode(), netease.getProgress()]),
      4000
    );
    const ne = {
      supported: true,
      available: true,
      mode: mode.mode,
      modeTitle: mode.title,
      modes: netease.MODES,
    };
    if (progress && progress.durationMs > 0) {
      ne.positionMs = progress.positionMs;
      ne.durationMs = progress.durationMs;
      /* 网易云不上报 SMTC 时间轴，用界面上的进度补上（并顺带打通 seek） */
      if ((Number(data.durationMs) || 0) <= 0) {
        data.durationMs = progress.durationMs;
        data.positionMs = progress.positionMs;
        data.canSeek = true;
        data.seekSource = 'netease';
      }
    }
    if (mode.mode) neGood = { at: Date.now(), mode: mode.mode, modeTitle: mode.title || '' };
    data.netease = ne;
  } catch (err) {
    /* 刚成功读到过就当成瞬时抖动：保留按钮和上次的模式，别让界面「没有切换按键」 */
    if (neGood.mode && Date.now() - neGood.at < 60000) {
      data.netease = {
        supported: true,
        available: true,
        transient: true,
        reason: 'CDP_BUSY',
        mode: neGood.mode,
        modeTitle: neGood.modeTitle,
        modes: netease.MODES,
      };
    } else {
      netease.dropChannel();
      neteaseAvailableReset();
      data.netease = { supported: true, available: false, reason: 'CDP_ERROR', modes: netease.MODES };
    }
  }
  return data;
}

function neteaseAvailableReset() {
  neAvailCache = { at: 0, value: false };
}

/* ------------------------------------------------------------------ */
/* 封面图                                                              */
/* ------------------------------------------------------------------ */

const ART_LIMIT = 12;
const artCache = new Map();
const artPromises = new Map();

function sniffMime(buf) {
  if (!buf || buf.length < 4) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'image/png';
  if (buf[0] === 0x47 && buf[1] === 0x49) return 'image/gif';
  if (buf[0] === 0x52 && buf[1] === 0x49) return 'image/webp';
  return 'image/jpeg';
}

/* 取封面：同一 key 只会向 agent 请求一次，返回最终存入缓存的 key（取不到时返回 null） */
function fetchArt(key, sessionId) {
  if (artCache.has(key)) return Promise.resolve(key);
  if (artPromises.has(key)) return artPromises.get(key);

  const promise = agentRequest({ cmd: 'art', sessionId: sessionId || '' }, 10000)
    .then((res) => {
      if (!res || !res.ok || !res.data) return null;
      const storeKey = res.artKey || key;
      const buf = Buffer.from(res.data, 'base64');
      if (!buf.length) return null;
      artCache.set(storeKey, { mime: sniffMime(buf), buf, at: Date.now() });
      if (artCache.size > ART_LIMIT) {
        const oldest = [...artCache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
        if (oldest) artCache.delete(oldest[0]);
      }
      return storeKey;
    })
    .catch(() => null)
    .finally(() => artPromises.delete(key));

  artPromises.set(key, promise);
  return promise;
}

function ensureArt(status) {
  if (!status || !status.artKey) return;
  if (artCache.has(status.artKey)) return;
  fetchArt(status.artKey, status.sessionId);
}

/* ------------------------------------------------------------------ */
/* HTTP                                                                */
/* ------------------------------------------------------------------ */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  let rel;
  try {
    rel = decodeURIComponent(pathname);
  } catch (e) {
    res.writeHead(400);
    res.end('bad request');
    return;
  }
  if (rel === '/' || rel === '') rel = '/index.html';
  const filePath = path.join(PUBLIC_DIR, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  const inside = path.relative(PUBLIC_DIR, filePath);
  if (inside.startsWith('..') || path.isAbsolute(inside)) {
    res.writeHead(403);
    res.end('forbidden');
    return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const isHtml = ext === '.html';
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': data.length,
      'Cache-Control': isHtml ? 'no-store' : 'public, max-age=3600',
    });
    res.end(data);
  });
}

const ACTIONS = new Set([
  'toggle', 'play', 'pause', 'next', 'prev', 'stop', 'seek',
  'volume', 'volumeUp', 'volumeDown', 'mute', 'shuffle', 'repeat',
]);

async function handleAction(req, res) {
  let body;
  try {
    body = JSON.parse(await readBody(req) || '{}');
  } catch {
    sendJson(res, 400, { ok: false, code: 'BAD_REQUEST' });
    return;
  }
  const action = String(body.action || '');
  if (!ACTIONS.has(action)) {
    sendJson(res, 400, { ok: false, code: 'UNKNOWN_ACTION', action });
    return;
  }

  const payload = { cmd: 'action', action };
  if (body.sessionId) payload.sessionId = body.sessionId;
  if (body.value !== undefined) payload.value = body.value;
  if (body.target) payload.target = body.target;

  try {
    const result = await agentRequest(payload, 8000);
    statusCache = { key: '', data: null, at: 0 };
    const sid = body.sessionId || '';
    const refresh = { cmd: 'status' };
    if (sid) refresh.sessionId = sid;
    agentRequest(refresh).then((s) => {
      if (s && s.ok) statusCache = { key: sid, data: normalizeStatus(s), at: Date.now() };
    }).catch(() => {});
    sendJson(res, 200, { ok: true, data: result });
  } catch (err) {
    const code = err.code || 'AGENT_ERROR';
    const statusCode = code === 'AGENT_OFFLINE' ? 503 : 500;
    sendJson(res, statusCode, { ok: false, code });
  }
}

async function handleStatus(req, res, url) {
  const force = url.searchParams.get('force') === '1';
  const sessionId = url.searchParams.get('session') || '';
  try {
    const data = await getStatus(force, sessionId);
    sendJson(res, 200, { ok: true, data });
  } catch (err) {
    const code = err.code || 'AGENT_ERROR';
    const statusCode = code === 'AGENT_OFFLINE' || code === 'AGENT_TIMEOUT' ? 503 : 500;
    sendJson(res, statusCode, { ok: false, code });
  }
}

async function handleArt(res, url) {
  const key = url.searchParams.get('key') || '';
  let entry = key ? artCache.get(key) : null;

  /* 手机可能比预取更早来要封面：这里等预取完成，而不是直接 404 让页面退回占位图 */
  if (!entry && key) {
    const cached = statusCache.data && statusCache.data.artKey === key ? statusCache.data.sessionId : '';
    const sessionId = url.searchParams.get('session') || cached || '';
    const storedKey = await fetchArt(key, sessionId);
    entry = artCache.get(storedKey || key) || artCache.get(key);
  }

  if (!entry) {
    res.writeHead(404, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
    res.end('no art');
    return;
  }
  res.writeHead(200, {
    'Content-Type': entry.mime,
    'Content-Length': entry.buf.length,
    'Cache-Control': 'public, max-age=86400, immutable',
  });
  res.end(entry.buf);
}

/* ------------------------------------------------------------------ */
/* 网易云播放模式 / 进度接口                                            */
/* ------------------------------------------------------------------ */

async function handleNeteaseMode(req, res) {
  if (req.method === 'GET') {
    try {
      const mode = await netease.getMode();
      return sendJson(res, 200, { ok: true, data: { mode: mode.mode, modeTitle: mode.title, modes: netease.MODES } });
    } catch (err) {
      netease.dropChannel();
      return sendJson(res, 503, { ok: false, code: 'NETEASE_UNAVAILABLE', error: err.message });
    }
  }
  let body;
  try {
    body = JSON.parse((await readBody(req)) || '{}');
  } catch {
    return sendJson(res, 400, { ok: false, code: 'BAD_REQUEST' });
  }
  const wanted = String(body.mode || '');
  if (!netease.MODES[wanted]) {
    return sendJson(res, 400, { ok: false, code: 'UNKNOWN_MODE', mode: wanted });
  }
  try {
    const result = await netease.setMode(wanted);
    statusCache = { key: '', data: null, at: 0 };
    sendJson(res, 200, { ok: result.ok, data: result, modes: netease.MODES });
  } catch (err) {
    netease.dropChannel();
    neteaseAvailableReset();
    sendJson(res, 503, { ok: false, code: 'NETEASE_UNAVAILABLE', error: err.message });
  }
}

async function handleNeteaseActivation(req, res) {
  try {
    const result = await netease.restartWithCdp();
    if (result.ok) netease.dropChannel();
    neteaseAvailableReset();
    statusCache = { key: '', data: null, at: 0 };
    sendJson(res, result.ok ? 200 : 500, { ok: result.ok, data: result });
  } catch (err) {
    sendJson(res, 500, { ok: false, code: 'ACTIVATION_FAILED', error: err.message });
  }
}

async function handleNeteaseSeek(req, res) {
  let body;
  try {
    body = JSON.parse((await readBody(req)) || '{}');
  } catch {
    return sendJson(res, 400, { ok: false, code: 'BAD_REQUEST' });
  }
  const fraction = Number(body.fraction);
  if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) {
    return sendJson(res, 400, { ok: false, code: 'BAD_FRACTION' });
  }
  try {
    const progress = await netease.seek(fraction);
    statusCache = { key: '', data: null, at: 0 };
    sendJson(res, 200, { ok: true, data: progress });
  } catch (err) {
    netease.dropChannel();
    neteaseAvailableReset();
    sendJson(res, 503, { ok: false, code: 'NETEASE_UNAVAILABLE', error: err.message });
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const pathname = url.pathname;

  if (pathname.startsWith('/api/')) {
    if (pathname === '/api/status' && req.method === 'GET') return handleStatus(req, res, url);
    if (pathname === '/api/action' && req.method === 'POST') return handleAction(req, res);
    if (pathname === '/api/art' && req.method === 'GET') return handleArt(res, url);
    if (pathname === '/api/netease/mode') return handleNeteaseMode(req, res);
    if (pathname === '/api/netease/activation' && req.method === 'POST') return handleNeteaseActivation(req, res);
    if (pathname === '/api/netease/seek' && req.method === 'POST') return handleNeteaseSeek(req, res);
    if (pathname === '/api/info' && req.method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        version: VERSION,
        name: os.hostname(),
        port: actualPort,
        agent: agent.connected,
        netease: { port: netease.CDP_PORT, available: await neteaseAvailable() },
        urls: lanUrls(actualPort),
      });
    }
    if (pathname === '/api/health' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, agent: agent.connected, version: VERSION });
    }
    sendJson(res, 404, { ok: false, code: 'NOT_FOUND' });
    return;
  }

  serveStatic(req, res, pathname);
});

/* ------------------------------------------------------------------ */
/* 局域网发现                                                          */
/* ------------------------------------------------------------------ */

let discoverySocket = null;

function startDiscovery(port) {
  try {
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    sock.on('message', (msg, rinfo) => {
      const text = msg.toString('utf8').trim();
      if (text !== 'MUSIC_REMOTE_DISCOVER') return;
      const reply = JSON.stringify({
        service: 'music-remote',
        name: os.hostname(),
        port,
        version: VERSION,
      });
      sock.send(reply, rinfo.port, rinfo.address, () => {});
    });
    sock.on('error', (err) => {
      warn(`局域网发现不可用（端口 ${DISCOVERY_PORT}）：${err.message}`);
      try { sock.close(); } catch { /* ignore */ }
    });
    sock.bind(DISCOVERY_PORT, () => {
      try { sock.setBroadcast(true); } catch { /* ignore */ }
      log(`局域网发现已开启（UDP ${DISCOVERY_PORT}）`);
    });
    discoverySocket = sock;
  } catch (err) {
    warn(`局域网发现启动失败：${err.message}`);
  }
}

/* ------------------------------------------------------------------ */
/* 网络信息                                                            */
/* ------------------------------------------------------------------ */

function lanUrls(port) {
  const result = [];
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const info of ifaces[name] || []) {
      if (info.family !== 'IPv4' || info.internal) continue;
      if (info.address.startsWith('169.254.')) continue;
      result.push({ iface: name, address: info.address, url: `http://${info.address}:${port}` });
    }
  }
  const rank = (ip) => {
    if (ip.startsWith('192.168.')) return 0;
    if (ip.startsWith('10.')) return 1;
    if (ip.startsWith('172.')) return 2;
    return 3;
  };
  result.sort((a, b) => rank(a.address) - rank(b.address));
  return result;
}

/* ------------------------------------------------------------------ */
/* 启动                                                                */
/* ------------------------------------------------------------------ */

let actualPort = START_PORT;

/**
 * 端口是否真的能给我们用。
 * 只监听 0.0.0.0 时，Windows 允许与「仅绑定 127.0.0.1」的其它程序共存，
 * 于是本机回环地址会被别的程序抢先响应（例如 Steam 占用 127.0.0.1:8080），
 * 所以这里先主动连一下回环地址，能连上就说明端口已被占用。
 */
function probePortFree(port) {
  return new Promise((resolve) => {
    const sock = net.connect({ port, host: '127.0.0.1' });
    let settled = false;
    const done = (free) => {
      if (settled) return;
      settled = true;
      try { sock.destroy(); } catch { /* ignore */ }
      resolve(free);
    };
    sock.setTimeout(500);
    sock.once('connect', () => done(false));
    sock.once('timeout', () => done(true));
    sock.once('error', () => done(true));
  });
}

/* 记住上次成功使用的端口，避免每次启动都往后顺延、地址变来变去。 */
const PORT_FILE = path.join(ROOT, '.port');

function readSavedPort() {
  try {
    const value = Number(String(fs.readFileSync(PORT_FILE, 'utf8')).trim());
    if (Number.isInteger(value) && value > 1024 && value < 65536) return value;
  } catch { /* 首次运行没有这个文件 */ }
  return 0;
}

function savePort(port) {
  try { fs.writeFileSync(PORT_FILE, String(port)); } catch { /* 只读目录时忽略 */ }
}

const savedPort = readSavedPort();
const candidatePorts = [];
/* 用户显式指定端口时（start.bat 9000 或 MR_PORT=9000），不要用上次记住的端口覆盖它 */
if (savedPort && !EXPLICIT_PORT) candidatePorts.push(savedPort);
for (let i = 0; i < 12; i += 1) {
  const p = START_PORT + i;
  if (p !== savedPort) candidatePorts.push(p);
}

async function listen(index = 0) {
  const port = candidatePorts[index];
  if (port === undefined) {
    console.error(`没有可用端口：${START_PORT} 起的 12 个端口都被占用了。`);
    process.exit(1);
  }
  if (!(await probePortFree(port))) {
    warn(`端口 ${port} 已被占用，尝试下一个`);
    return listen(index + 1);
  }
  server.removeAllListeners('error');
  server.once('error', (err) => {
    if (err.code === 'EADDRINUSE' && index + 1 < candidatePorts.length) {
      warn(`端口 ${port} 已被占用，尝试下一个`);
      listen(index + 1);
    } else {
      console.error(`无法监听端口：${err.message}`);
      process.exit(1);
    }
  });
  server.listen(port, '0.0.0.0', () => {
    actualPort = port;
    savePort(port);
    startDiscovery(port);
    ensureControl();
    banner(port);
  });
}

function banner(port) {
  const urls = lanUrls(port);
  console.log('');
  console.log('────────────────────────────────────────────────');
  console.log(`  电脑音乐遥控器  v${VERSION}`);
  console.log('────────────────────────────────────────────────');
  console.log('');
  if (urls.length) {
    console.log('  手机与电脑连上同一个 Wi-Fi 后，用手机浏览器打开：');
    urls.forEach((u, i) => {
      console.log(`    ${i === 0 ? '★' : ' '} ${u.url}   （${u.iface}）`);
    });
    console.log('');
    console.log('  也可以直接打开安卓 App，它会自动发现这台电脑。');
  } else {
    warn('没有检测到局域网 IPv4 地址，请检查网络连接。');
  }
  console.log('');
  console.log('  提示：如果手机一直连不上，请允许 Node.js / 本程序通过 Windows 防火墙。');
  console.log('  按 Ctrl+C 退出。');
  console.log('');
}

process.on('SIGINT', () => {
  console.log('\n正在退出…');
  try { if (agent.proc) agent.proc.kill(); } catch { /* ignore */ }
  try { if (discoverySocket) discoverySocket.close(); } catch { /* ignore */ }
  process.exit(0);
});

process.on('uncaughtException', (err) => {
  warn(`未捕获异常：${err && err.stack ? err.stack : err}`);
});

listen(0);
