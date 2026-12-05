'use strict';
/**
 * 网易云控制小工具（排查 / 手动操作都方便）
 *
 *   node tools/nc.js status          查看是否可用、当前模式、进度
 *   node tools/nc.js mode            只读取当前模式
 *   node tools/nc.js mode loop       切换模式（heartbeat/loop/singleloop/shuffle/order）
 *   node tools/nc.js seek 0.5        跳到 50% 位置
 *   node tools/nc.js activate        用调试端口重启网易云，让模式/进度可用
 */
const ne = require('../server/netease.js');

const args = process.argv.slice(2);
const cmd = args[0] || 'status';

async function main() {
  if (cmd === 'status') {
    const available = await ne.isAvailable();
    if (!available) return { available, hint: '用 node tools/nc.js activate 重启网易云' };
    return { available, mode: await ne.getMode(), progress: await ne.getProgress() };
  }
  if (cmd === 'mode') {
    return args[1] ? ne.setMode(args[1]) : ne.getMode();
  }
  if (cmd === 'modes') {
    return ne.MODES;
  }
  if (cmd === 'seek') {
    const f = Number(args[1]);
    if (!Number.isFinite(f) || f < 0 || f > 1) throw new Error('seek 需要一个 0..1 的小数');
    return ne.seek(f);
  }
  if (cmd === 'activate') {
    return ne.restartWithCdp();
  }
  throw new Error('未知命令：' + cmd + '（可用：status / mode [key] / seek <0..1> / activate / modes）');
}

main()
  .then((out) => {
    console.log(JSON.stringify(out, null, 2));
    process.exit(0);
  })
  .catch((err) => {
    console.error('error: ' + (err && err.message ? err.message : err));
    process.exit(1);
  });
