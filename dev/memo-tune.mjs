/**
 * memo 上限到底该给多少？还是干脆关掉？
 *
 * 改造后纯 DFS 快了 2.6 倍（55.7 万 → 144 万节点/秒），所以值得重新量一遍配比：
 * 记忆表省重复搜索，但吃内存、到上限就提前收工；
 * 关掉它会把子树重复走很多遍，但不会被上限打断，也就有机会真正穷尽。
 *
 * 只回答一个问题：**在给定预算内，哪种配置铺得最深 / 能不能解出**。
 *
 *   cd pkg/payload/sheep-get && node dev/memo-tune.mjs
 */
import { readFileSync } from 'node:fs';
import { solveExhaustive } from '../pkg/payload/sheepscope/src/fast.mjs';

const raw = JSON.parse(readFileSync('pkg/payload/app/work/map.json', 'utf8'));
const levelData = raw.levelData || raw;

const CONFIGS = [
  { tag: 'memo 3M（现状）', opts: { memoLimit: 3_000_000 } },
  { tag: 'memo 12M', opts: { memoLimit: 12_000_000 } },
  { tag: 'memo 30M', opts: { memoLimit: 30_000_000 } },
  { tag: '不用 memo', opts: { memo: false } },
];

const SEC = Number(process.argv[2] || 60);

for (const c of CONFIGS) {
  const heap0 = process.memoryUsage().heapUsed;
  const t0 = Date.now();
  let lastTick = 0;
  const r = solveExhaustive(levelData, {
    slotLimit: 7,
    timeLimitMs: SEC * 1000,
    maxNodes: 400_000_000,
    onProgress: (p) => {
      const now = Date.now();
      if (now - lastTick < 15000) return;
      lastTick = now;
      console.log(`    ${((now - t0) / 1000).toFixed(0)}s 最深 ${p.progress}/267 节点 ${(p.nodes / 1e6).toFixed(1)}M`);
    },
    ...c.opts,
  });
  const ms = Date.now() - t0;
  const heapMB = (process.memoryUsage().heapUsed - heap0) / 1048576;
  const verdict = r.ok ? '解出' : (r.proved ? '已穷尽→无解' : `没算完(${r.stopped})`);
  console.log(`${c.tag.padEnd(16)} ${verdict.padEnd(16)} 最深 ${String(r.progress).padStart(3)}/267  `
    + `${(r.nodes / 1e6).toFixed(1)}M 节点  ${(ms / 1000).toFixed(1)}s  `
    + `${(r.nodes / (ms / 1000) / 1e6).toFixed(2)}M/s  堆+${heapMB.toFixed(0)}MB`);
  if (r.ok) break;
}
