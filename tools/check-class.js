#!/usr/bin/env node
/* check-class.js: 严格解析 .class，验证能否刚好读到文件末尾；用于校验 strip-methodparams 输出 */
'use strict';
const fs = require('fs');
const path = require('path');

function check(file) {
  const buf = fs.readFileSync(file);
  let p = 0;
  const u1 = () => buf[p++];
  const u2 = () => { const v = buf.readUInt16BE(p); p += 2; return v; };
  const u4 = () => { const v = buf.readUInt32BE(p); p += 4; return v; };
  const skip = (n) => { p += n; };
  const notes = [];

  if (u4() !== 0xCAFEBABE) throw new Error('magic');
  skip(4);
  const cpCount = u2();
  const utf8 = new Map();
  for (let i = 1; i < cpCount; i++) {
    const tag = u1();
    if (tag === 1) { const len = u2(); utf8.set(i, buf.toString('utf8', p, p + len)); skip(len); }
    else if (tag === 3 || tag === 4) skip(4);
    else if (tag === 5 || tag === 6) { skip(8); i++; }
    else if (tag === 7 || tag === 8 || tag === 16 || tag === 19 || tag === 20) skip(2);
    else if (tag >= 9 && tag <= 12 || tag === 17 || tag === 18) skip(4);
    else if (tag === 15) skip(3);
    else throw new Error('tag ' + tag + ' at cp#' + i);
  }
  skip(6);
  const ic = u2();
  skip(ic * 2);

  function attrs(where) {
    const n = u2();
    for (let i = 0; i < n; i++) {
      const ni = u2(); const len = u4();
      if (!utf8.has(ni)) notes.push(`bad attr name idx ${ni} in ${where}`);
      skip(len);
    }
    return n;
  }

  const fc = u2();
  for (let i = 0; i < fc; i++) { skip(6); attrs('field' + i); }
  const mc = u2();
  for (let i = 0; i < mc; i++) { skip(6); attrs('method' + i); }
  const cc = attrs('class');

  return { file, len: buf.length, p, ok: p === buf.length, fields: fc, methods: mc, classAttrs: cc, notes };
}

let bad = 0;
for (const t of process.argv.slice(2)) {
  const files = [];
  (function walk(x) {
    if (fs.statSync(x).isDirectory()) fs.readdirSync(x).forEach((e) => walk(path.join(x, e)));
    else if (x.endsWith('.class')) files.push(x);
  })(t);
  for (const f of files) {
    const r = check(f);
    if (!r.ok || r.notes.length) { bad++; console.log(JSON.stringify(r)); }
  }
}
console.log(`checked, bad=${bad}`);
