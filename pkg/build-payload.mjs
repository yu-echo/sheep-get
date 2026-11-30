/**
 * 组装打包用的 payload 目录。
 *   node pkg/build-payload.mjs
 *
 * 只拷运行时真正用到的文件，别把整个 node_modules 拖进去。
 */
import { cpSync, mkdirSync, existsSync, statSync, readdirSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const OUT = resolve(HERE, 'payload');

function dirSize(p) {
  let total = 0;
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const f = join(d, e.name);
      if (e.isDirectory()) walk(f);
      else total += statSync(f).size;
    }
  };
  if (existsSync(p)) walk(p);
  return total;
}

// 不整目录删除：沙箱的 safe-delete 拦截 rmSync 会失败，改成覆盖写
mkdirSync(OUT, { recursive: true });

/* --only-app：只更新自己写的脚本和求解器，不碰 WMPFDebugger 的 src 与 node_modules。
 *
 * 为什么要这个开关：调试器开着的时侯，它加载的 frida 原生模块（node_modules/frida/build）
 * 是被占用的，cpSync 会 EPIPE 整个打包中断。而这个目录从来不需要重拷 ——
 * 调试器版本没变，只改了自己的 .mjs，就该有办法只更新那一部分。
 * 用法：node pkg/build-payload.mjs --only-app
 */
const ONLY_APP = process.argv.includes('--only-app');

const copies = [
  // 我的脚本
  ['autoclick.mjs', 'app/autoclick.mjs'],
  ['autoflow.mjs', 'app/autoflow.mjs'],
  ['game.mjs', 'app/game.mjs'],
  ['ui-click.mjs', 'app/ui-click.mjs'],
  ['cdp-eval.mjs', 'app/cdp-eval.mjs'],
  ['click-test.mjs', 'app/click-test.mjs'],
  // 求解器
  ['../sheepscope/src/board.mjs', 'sheepscope/src/board.mjs'],
  ['../sheepscope/src/solver.mjs', 'sheepscope/src/solver.mjs'],
  ['../sheepscope/src/verify.mjs', 'sheepscope/src/verify.mjs'],
  ['../sheepscope/src/fast.mjs', 'sheepscope/src/fast.mjs'],
  // SheepSolver 原生求解器
  ['../SheepSolver/StaticFastSolver.exe', 'SheepSolver/StaticFastSolver.exe'],
  // WMPFDebugger
  ['../WMPFDebugger/package.json', 'WMPFDebugger/package.json'],
  ['../WMPFDebugger/frida/hook.js', 'WMPFDebugger/frida/hook.js'],
];

const dirCopies = [
  ['../WMPFDebugger/src', 'WMPFDebugger/src'],
  ['../WMPFDebugger/frida/config', 'WMPFDebugger/frida/config'],
  ['../WMPFDebugger/frida/autodetect', 'WMPFDebugger/frida/autodetect'],
];

// WMPFDebugger 相关的条目在 --only-app 下一律跳过（见上面 ONLY_APP 的说明）
const isWmpf = (src) => src.includes('WMPFDebugger');

// node_modules 整个搬，只排除纯开发用的（typescript 编译器、类型声明）
const NM_DENY = new Set(['typescript', '@types', '.bin', '.cache', '.package-lock.json']);

let ok = 0, skip = [];
for (const [src, dst] of copies) {
  if (ONLY_APP && isWmpf(src)) continue;
  const s = resolve(ROOT, src);
  if (!existsSync(s)) { skip.push(src); continue; }
  const d = resolve(OUT, dst);
  mkdirSync(dirname(d), { recursive: true });
  cpSync(s, d);
  ok++;
}
for (const [src, dst] of dirCopies) {
  if (ONLY_APP) continue;
  const s = resolve(ROOT, src);
  if (!existsSync(s)) { skip.push(src); continue; }
  const d = resolve(OUT, dst);
  mkdirSync(dirname(d), { recursive: true });
  cpSync(s, d, { recursive: true });
  ok++;
}

if (!ONLY_APP) {
  // WMPFDebugger/node_modules
  const nmSrc = resolve(ROOT, '../WMPFDebugger/node_modules');
  const nmDst = resolve(OUT, 'WMPFDebugger/node_modules');
  mkdirSync(nmDst, { recursive: true });
  for (const e of readdirSync(nmSrc, { withFileTypes: true })) {
    if (NM_DENY.has(e.name)) continue;
    cpSync(join(nmSrc, e.name), join(nmDst, e.name), { recursive: true });
    ok++;
  }
}

console.log(`拷入 ${ok} 项${ONLY_APP ? '（--only-app：跳过 WMPFDebugger）' : ''}`);
if (skip.length) console.log(`缺失（跳过）: ${skip.join(', ')}`);

/* 内嵌的 node 不在这张拷贝表里 —— 它 87MB，留在 payload\node\node.exe 原地不动，
 * 每次重拷既慢又费盘。但少了它 exe 就不自带运行时了，所以这儿必须查一次。 */
const nodeExe = resolve(OUT, 'node', 'node.exe');
if (existsSync(nodeExe)) {
  const mb = (statSync(nodeExe).size / 1024 / 1024).toFixed(0);
  console.log(`内嵌 node: node/node.exe（${mb} MB）`);
} else {
  console.log('⚠ 没有 node/node.exe —— 打出来的 exe 会要求本机装 Node.js 22+');
  console.log('  补一份：copy "<某个 node 22 目录>\\node.exe" pkg\\payload\\node\\node.exe');
}

console.log(`payload 体积: ${(dirSize(OUT) / 1024 / 1024).toFixed(1)} MB`);
console.log(`输出: ${OUT}`);
