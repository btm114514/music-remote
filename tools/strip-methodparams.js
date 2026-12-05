#!/usr/bin/env node
/*
 * strip-methodparams.js
 *
 * 作用：删除 .class 文件中的 MethodParameters 属性。
 *
 * 背景：JDK 25 的 javac 为匿名内部类构造器的 mandated 捕获参数写出
 * MethodParameters 且 name_index = 0（无参数名）。Android build-tools 34 自带的
 * d8 (R8 8.2.2) 解析该属性时抛 NullPointerException：
 *   Cannot invoke "String.length()" because "<parameter1>" is null
 * 从而整个 dex 编译失败。MethodParameters 是可选属性，剥离后 d8 可正常处理。
 *
 * 用法：node strip-methodparams.js <目录或 .class 文件> [...]
 */
'use strict';
const fs = require('fs');
const path = require('path');

function parse(buf) {
  let p = 0;
  const u1 = () => buf[p++];
  const u2 = () => { const v = buf.readUInt16BE(p); p += 2; return v; };
  const u4 = () => { const v = buf.readUInt32BE(p); p += 4; return v; };
  const skip = (n) => { p += n; };

  if (u4() !== 0xCAFEBABE) throw new Error('not a class file');
  skip(4); // minor + major

  const cpCount = u2();
  const utf8 = new Map();
  for (let i = 1; i < cpCount; i++) {
    const tag = u1();
    switch (tag) {
      case 1: { // Utf8
        const len = u2();
        utf8.set(i, buf.toString('utf8', p, p + len));
        skip(len);
        break;
      }
      case 3: case 4: skip(4); break;                  // Integer / Float
      case 5: case 6: skip(8); i++; break;             // Long / Double 占两个槽位
      case 7: case 8: case 16: case 19: case 20: skip(2); break;
      case 9: case 10: case 11: case 12: case 17: case 18: skip(4); break;
      case 15: skip(3); break;                         // MethodHandle
      default: throw new Error('unknown constant pool tag ' + tag);
    }
  }

  skip(6); // access_flags, this_class, super_class
  skip(u2() * 2); // interfaces

  let removed = 0;

  // 读取一组 attribute，按名字过滤（filterName 为 null 表示全部保留）
  function readAttrs(filterName) {
    const count = u2();
    const parts = [];
    for (let i = 0; i < count; i++) {
      const nameIdx = u2();
      const len = u4();
      const start = p - 6;
      skip(len);
      if (filterName && utf8.get(nameIdx) === filterName) {
        removed++;
      } else {
        parts.push(buf.subarray(start, p));
      }
    }
    const head = Buffer.alloc(2);
    head.writeUInt16BE(parts.length, 0);
    return [head, ...parts];
  }

  const out = [buf.subarray(0, p)];

  const fieldCount = u2();
  const fieldCountBuf = Buffer.alloc(2);
  fieldCountBuf.writeUInt16BE(fieldCount, 0);
  out.push(fieldCountBuf);
  for (let i = 0; i < fieldCount; i++) {
    const pre = p;
    skip(6); // access, name, descriptor
    out.push(buf.subarray(pre, p));
    out.push(...readAttrs(null));
  }

  const methodCount = u2();
  const methodCountBuf = Buffer.alloc(2);
  methodCountBuf.writeUInt16BE(methodCount, 0);
  out.push(methodCountBuf);
  for (let i = 0; i < methodCount; i++) {
    const pre = p;
    skip(6);
    out.push(buf.subarray(pre, p));
    out.push(...readAttrs('MethodParameters'));
  }

  out.push(...readAttrs(null)); // 类级属性

  return { data: Buffer.concat(out), removed };
}

function collect(target, list) {
  if (fs.statSync(target).isDirectory()) {
    for (const entry of fs.readdirSync(target)) collect(path.join(target, entry), list);
  } else if (target.toLowerCase().endsWith('.class')) {
    list.push(target);
  }
}

const targets = process.argv.slice(2);
if (!targets.length) {
  console.error('usage: node strip-methodparams.js <dir|file.class> ...');
  process.exit(2);
}

const files = [];
for (const t of targets) collect(t, files);

let changed = 0;
let totalRemoved = 0;
for (const f of files) {
  const { data, removed } = parse(fs.readFileSync(f));
  totalRemoved += removed;
  if (removed > 0) {
    fs.writeFileSync(f, data);
    changed++;
  }
}
console.log(`strip-methodparams: ${files.length} class files, ${changed} rewritten, ${totalRemoved} attributes removed`);
