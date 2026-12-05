'use strict';
/**
 * NetEase Cloud Music (网易云音乐) control through the Chrome DevTools Protocol.
 *
 * The desktop client is a CEF app: when it is started with
 *   --remote-debugging-port=9222
 * it exposes its renderer, which lets us drive the player bar precisely
 * (play mode, progress, seek) instead of guessing pixel positions.
 */
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { listTargets, connectPage } = require('../tools/cdp.js');

const CDP_PORT = Number(process.env.MR_CDP_PORT || 9222);
const MODES = {
  heartbeat: '心动模式',
  loop: '列表循环',
  singleloop: '单曲循环',
  shuffle: '随机播放',
  order: '顺序播放',
};
const MODE_ORDER = ['heartbeat', 'loop', 'singleloop', 'shuffle', 'order'];

let channel = null;
let channelAt = 0;

function delay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function getChannel() {
  if (channel && !channel.closed && Date.now() - channelAt < 30000) return channel;
  if (channel) {
    try { channel.close(); } catch {}
    channel = null;
  }
  const { channel: ch } = await connectPage(CDP_PORT);
  channel = ch;
  channelAt = Date.now();
  return channel;
}

function dropChannel() {
  if (channel) {
    try { channel.close(); } catch {}
  }
  channel = null;
}

const READ_MODE = `(() => {
  const footer = document.querySelector('footer');
  if (!footer) return { error: 'no-footer' };
  const known = ['heartbeat', 'loop', 'singleloop', 'shuffle', 'order'];
  let el = null;
  for (const k of known) {
    el = footer.querySelector('.cmd-icon-' + k);
    if (el) break;
  }
  if (!el) {
    el = [...footer.querySelectorAll('span[class*="cmd-icon"]')].find((e) =>
      /心动模式|列表循环|单曲循环|随机播放|顺序播放/.test(e.getAttribute('title') || ''));
  }
  if (!el) return { error: 'no-mode-button' };
  const r = el.getBoundingClientRect();
  const cls = String(el.className);
  const m = cls.match(/cmd-icon-([a-z]+)/);
  return {
    mode: m ? m[1] : '',
    title: el.getAttribute('title') || '',
    rect: { x: r.x, y: r.y, w: r.width, h: r.height },
  };
})()`;

const READ_PROGRESS = `(() => {
  const footer = document.querySelector('footer');
  if (!footer) return null;
  const bar = footer.querySelector('[aria-label="播放进度调节"], .slider-default');
  if (!bar) return null;
  const r = bar.getBoundingClientRect();
  const text = (bar.textContent || '').trim();
  const m = text.match(/(\\d+):(\\d+)\\s*\\/\\s*(\\d+):(\\d+)/);
  const toMs = (a, b) => (Number(a) * 60 + Number(b)) * 1000;
  return {
    text,
    positionMs: m ? toMs(m[1], m[2]) : null,
    durationMs: m ? toMs(m[3], m[4]) : null,
    rect: { x: r.x, y: r.y, w: r.width, h: r.height },
  };
})()`;

async function clickAt(ch, x, y) {
  const seq = [
    { type: 'mouseMoved', x, y, button: 'none', clickCount: 0 },
    { type: 'mousePressed', x, y, button: 'left', clickCount: 1 },
    { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 },
  ];
  for (const ev of seq) {
    await ch.send('Input.dispatchMouseEvent', ev);
    if (ev.type === 'mousePressed') await delay(40);
  }
}

/** True when the renderer is reachable (client started with the debug port). */
async function isAvailable() {
  try {
    const targets = await listTargets(CDP_PORT);
    return targets.some((t) => t.type === 'page' && /orpheus|网易云/.test((t.url || '') + (t.title || '')));
  } catch {
    return false;
  }
}

async function getMode() {
  const ch = await getChannel();
  const st = await ch.evaluate(READ_MODE);
  if (st && st.error) throw new Error(st.error);
  return { mode: st.mode, title: st.title || MODES[st.mode] || '' };
}

/**
 * Click the mode button until the requested mode is active.
 * NetEase cycles: heartbeat -> loop -> singleloop -> shuffle -> order -> heartbeat.
 */
async function setMode(target) {
  const want = String(target || '').trim();
  const key = MODES[want] ? want : Object.keys(MODES).find((k) => MODES[k] === want);
  if (!key) throw new Error('unknown mode: ' + target);
  const ch = await getChannel();
  let st = await ch.evaluate(READ_MODE);
  if (!st || st.error) throw new Error(st && st.error ? st.error : 'mode button unavailable');
  const guard = MODE_ORDER.length + 1;
  let clicks = 0;
  while (st.mode !== key && clicks < guard) {
    if (!st.rect || st.rect.w <= 0) throw new Error('mode button is not laid out');
    await clickAt(ch, st.rect.x + st.rect.w / 2, st.rect.y + st.rect.h / 2);
    await delay(620);
    st = await ch.evaluate(READ_MODE);
    if (!st || st.error) throw new Error(st && st.error ? st.error : 'mode button lost');
    clicks++;
  }
  return { mode: st.mode, title: st.title, clicks, ok: st.mode === key };
}

async function getProgress() {
  const ch = await getChannel();
  const p = await ch.evaluate(READ_PROGRESS);
  if (!p) return null;
  delete p.rect;
  return p;
}

/** Click at a fraction (0..1) of the progress bar. */
async function seek(fraction) {
  const f = Math.max(0, Math.min(1, Number(fraction) || 0));
  const ch = await getChannel();
  const p = await ch.evaluate(READ_PROGRESS);
  if (!p || !p.rect || p.rect.w <= 0) throw new Error('progress bar unavailable');
  const x = p.rect.x + p.rect.w * f;
  const y = p.rect.y + p.rect.h / 2;
  await clickAt(ch, x, y);
  await delay(350);
  return getProgress();
}

function findClientExe() {
  const candidates = [
    process.env.MR_NETEASE_EXE,
    'D:\\CloudMusic\\cloudmusic.exe',
    'C:\\Program Files\\NetEase\\CloudMusic\\cloudmusic.exe',
    'C:\\Program Files (x86)\\NetEase\\CloudMusic\\cloudmusic.exe',
  ].filter(Boolean);
  for (const p of candidates) {
    try { if (fs.existsSync(p)) return p; } catch {}
  }
  return null;
}

/** 正在运行的网易云可执行文件路径（装在哪都能找到），拿不到返回 null。 */
async function findRunningExe() {
  try {
    const { stdout } = await runPowerShell(
      'Get-Process cloudmusic -ErrorAction SilentlyContinue | ForEach-Object { $_.Path } | Select-Object -First 1',
      8000
    );
    const line = String(stdout || '').split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (line && /\.exe$/i.test(line) && fs.existsSync(line)) return line;
  } catch {}
  return null;
}

/** 先问系统里正在跑的进程，再回落到常见安装路径。 */
async function resolveClientExe() {
  return (await findRunningExe()) || findClientExe();
}

function runPowerShell(script) {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout: 20000 },
      (err, stdout) => resolve({ err, stdout: String(stdout || '').trim() })
    );
  });
}

/**
 * Restart the desktop client with the debugging port enabled.
 * Only called from an explicit user action.
 */
async function restartWithCdp() {
  if (await isAvailable()) return { ok: true, already: true };
  const exe = await resolveClientExe();
  if (!exe) return { ok: false, error: 'CLIENT_NOT_FOUND' };
  const kill = `Get-Process cloudmusic -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq '${exe.replace(/'/g, "''")}' } | Stop-Process -Force`;
  await runPowerShell(kill);
  await delay(1200);
  try {
    const { spawn } = require('child_process');
    const child = spawn(exe, ['--remote-debugging-port=' + CDP_PORT], {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.unref();
  } catch (e) {
    return { ok: false, error: 'SPAWN_FAILED: ' + e.message };
  }
  for (let i = 0; i < 20; i++) {
    await delay(700);
    if (await isAvailable()) return { ok: true, launched: true, exe };
  }
  return { ok: false, error: 'CDP_NOT_READY' };
}

module.exports = {
  CDP_PORT,
  MODES,
  MODE_ORDER,
  isAvailable,
  getMode,
  setMode,
  getProgress,
  seek,
  restartWithCdp,
  findClientExe,
  resolveClientExe,
  dropChannel,
};
