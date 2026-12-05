'use strict';
// Minimal CDP client over raw WebSocket (no external deps).
const http = require('http');
const crypto = require('crypto');

function httpGetJson(pathname, port = 9222, host = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    const req = http.get({ host, port, path: pathname, timeout: 3000 }, (res) => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (buf += c));
      res.on('end', () => {
        try { resolve(JSON.parse(buf)); } catch (e) { reject(new Error('bad json: ' + buf.slice(0, 200))); }
      });
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', reject);
  });
}

async function listTargets(port = 9222) {
  const list = await httpGetJson('/json/list', port);
  return Array.isArray(list) ? list : [];
}

function wsConnect(wsUrl) {
  return new Promise((resolve, reject) => {
    const u = new URL(wsUrl);
    const key = crypto.randomBytes(16).toString('base64');
    const req = http.request({
      host: u.hostname,
      port: u.port || 80,
      path: u.pathname + (u.search || ''),
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': key,
        'Sec-WebSocket-Version': '13',
      },
      timeout: 5000,
    });
    req.on('upgrade', (res, socket) => {
      socket.setNoDelay(true);
      resolve(new WsChannel(socket));
    });
    req.on('response', (res) => reject(new Error('upgrade refused: ' + res.statusCode)));
    req.on('timeout', () => { req.destroy(new Error('ws timeout')); });
    req.on('error', reject);
    req.end();
  });
}

class WsChannel {
  constructor(socket) {
    this.socket = socket;
    this.buf = Buffer.alloc(0);
    this.pending = new Map();
    this.nextId = 1;
    this.closed = false;
    socket.on('data', (d) => this._onData(d));
    socket.on('close', () => { this.closed = true; for (const [, p] of this.pending) p.reject(new Error('socket closed')); this.pending.clear(); });
    socket.on('error', (e) => { this.closed = true; for (const [, p] of this.pending) p.reject(e); this.pending.clear(); });
  }

  _onData(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    for (;;) {
      const frame = this._readFrame();
      if (!frame) return;
      if (frame.opcode === 8) { this.close(); return; }
      if (frame.opcode === 9) { this._writeFrame(10, frame.payload); continue; }
      if (frame.opcode === 1) this._onMessage(frame.payload.toString('utf8'));
    }
  }

  _readFrame() {
    const b = this.buf;
    if (b.length < 2) return null;
    const fin = (b[0] & 0x80) !== 0;
    const opcode = b[0] & 0x0f;
    const masked = (b[1] & 0x80) !== 0;
    let len = b[1] & 0x7f;
    let off = 2;
    if (len === 126) {
      if (b.length < off + 2) return null;
      len = b.readUInt16BE(off); off += 2;
    } else if (len === 127) {
      if (b.length < off + 8) return null;
      const big = b.readBigUInt64BE(off); off += 8;
      if (big > 16n * 1024n * 1024n) throw new Error('frame too large');
      len = Number(big);
    }
    let maskKey = null;
    if (masked) {
      if (b.length < off + 4) return null;
      maskKey = b.subarray(off, off + 4); off += 4;
    }
    if (b.length < off + len) return null;
    let payload = Buffer.from(b.subarray(off, off + len));
    if (maskKey) for (let i = 0; i < payload.length; i++) payload[i] ^= maskKey[i % 4];
    this.buf = b.subarray(off + len);
    if (!fin) throw new Error('fragmented frames not supported');
    return { opcode, payload };
  }

  _writeFrame(opcode, payload) {
    const mask = crypto.randomBytes(4);
    const data = Buffer.from(payload);
    const len = data.length;
    let header;
    if (len < 126) {
      header = Buffer.alloc(6);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | len;
      mask.copy(header, 2);
    } else if (len < 65536) {
      header = Buffer.alloc(8);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 126;
      header.writeUInt16BE(len, 2);
      mask.copy(header, 4);
    } else {
      header = Buffer.alloc(14);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(len), 2);
      mask.copy(header, 10);
    }
    const masked = Buffer.alloc(len);
    for (let i = 0; i < len; i++) masked[i] = data[i] ^ mask[i % 4];
    this.socket.write(Buffer.concat([header, masked]));
  }

  _onMessage(text) {
    let msg;
    try { msg = JSON.parse(text); } catch { return; }
    if (msg.id && this.pending.has(msg.id)) {
      const p = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else p.resolve(msg.result);
    }
  }

  send(method, params = {}) {
    if (this.closed) return Promise.reject(new Error('socket closed'));
    const id = this.nextId++;
    const payload = JSON.stringify({ id, method, params });
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this._writeFrame(1, Buffer.from(payload, 'utf8'));
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error('cdp timeout: ' + method));
        }
      }, 6000).unref?.();
    });
  }

  async evaluate(expression, { awaitPromise = true, returnByValue = true } = {}) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise,
      returnByValue,
      userGesture: true,
    });
    if (res.exceptionDetails) {
      const d = res.exceptionDetails;
      throw new Error('js error: ' + (d.exception?.description || d.text));
    }
    return res.result?.value;
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    try { this._writeFrame(8, Buffer.alloc(0)); } catch {}
    try { this.socket.destroy(); } catch {}
  }
}

async function connectPage(port = 9222, match = /orpheus|网易云/) {
  const targets = await listTargets(port);
  const page = targets.find((t) => t.type === 'page' && (match.test(t.url || '') || match.test(t.title || '')));
  if (!page) throw new Error('no matching page target (titles: ' + targets.map((t) => t.title).join(', ') + ')');
  const ch = await wsConnect(page.webSocketDebuggerUrl);
  await ch.send('Runtime.enable').catch(() => {});
  return { channel: ch, target: page };
}

module.exports = { listTargets, wsConnect, connectPage, httpGetJson };
