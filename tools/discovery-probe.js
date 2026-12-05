'use strict';
const dgram = require('dgram');

function probe(target, name) {
  return new Promise((resolve) => {
    const s = dgram.createSocket('udp4');
    let done = false;
    s.on('message', (msg, rinfo) => {
      done = true;
      console.log(`[${name}] reply from ${rinfo.address}:${rinfo.port} -> ${msg.toString('utf8')}`);
      try { s.close(); } catch {}
      resolve(true);
    });
    s.on('error', (e) => { console.log(`[${name}] socket error: ${e.message}`); resolve(false); });
    s.bind(() => {
      s.setBroadcast(true);
      const payload = Buffer.from('MUSIC_REMOTE_DISCOVER', 'utf8');
      s.send(payload, 0, payload.length, 8099, target, (err) => {
        if (err) console.log(`[${name}] send error: ${err.message}`);
      });
    });
    setTimeout(() => {
      if (!done) { console.log(`[${name}] no reply`); try { s.close(); } catch {} resolve(false); }
    }, 2500);
  });
}

(async () => {
  await probe('127.0.0.1', 'loopback');
  await probe('255.255.255.255', 'broadcast');
  await probe('192.168.0.255', 'subnet-bcast');
})();
