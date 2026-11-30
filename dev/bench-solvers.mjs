/**
 * 求解器横向对比：同一副牌、同样的时间预算，比 fast.mjs / solver.mjs / 原生 exe。
 *
 *   node dev/bench-solvers.mjs [牌局.json] [秒]
 *
 * 目的：判断「把 fast.mjs 换成上游 solver.mjs」到底有没有用。
 * 三个都是 DFS 家族（后两个一个带 Zobrist 记忆表、一个带字符串键记忆表），
 * 原生 exe 是 beam search —— 比的是范式，不是实现细节。
 */
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBoard } from '../pkg/payload/sheepscope/src/board.mjs';
import { verify } from '../pkg/payload/sheepscope/src/verify.mjs';
import { solve } from '../pkg/payload/sheepscope/src/solver.mjs';
import { solveExhaustive } from '../pkg/payload/sheepscope/src/fast.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const file = resolve(HERE, args[0] && !args[0].startsWith('--') ? args[0] : 'board-live.json');
const secs = Number((args.find((a) => a.startsWith('--sec=')) || '--sec=20').split('=')[1]);
const budget = secs * 1000;

const raw = JSON.parse(readFileSync(file, 'utf8'));
const levelData = raw.levelData || raw;
let total = 0;
for (const k in levelData) total += levelData[k].length;
const bb = buildBoard(levelData);
const idxOf = new Map(bb.cards.map((c, i) => [c.id, i]));

console.log(`牌面 ${file.split(/[\\/]/).pop()} · ${total} 张 · ${Object.keys(levelData).length} 层 · 预算 ${secs}s\n`);

/** 用独立校验器复核，避免「求解器自己说自己对」 */
function check(picks, slotLimit) {
  const acts = picks.map((p) => (typeof p === 'number' ? p : p));
  const v = verify(bb, acts, { slotLimit });
  return v;
}

for (const slot of [8, 7]) {
  console.log(`── ${slot} 槽 ─────────────────────────────`);

  // 1) fast.mjs：Zobrist 增量哈希 + 12M 状态上限
  {
    const t0 = Date.now();
    const r = solveExhaustive(levelData, { slotLimit: slot, timeLimitMs: budget });
    const ms = Date.now() - t0;
    const v = r.ok ? check(r.ids.map((id) => idxOf.get(id)), slot) : null;
    console.log(`  fast.mjs    ${r.ok ? '解出' : '未解出'}  ${r.progress}/${r.total} · ${r.nodes} 节点 · ${(ms / 1000).toFixed(1)}s · stopped=${r.stopped}${r.proved ? ' · 已穷尽' : ''}${v ? ' · 复核' + (v.ok ? '✓' : '✗') : ''}`);
  }

  // 2) 上游 solver.mjs：字符串键 + 多策略重启 + 可带道具
  {
    const t0 = Date.now();
    const r = solve(bb, { slotLimit: slot, timeLimitMs: budget });
    const ms = Date.now() - t0;
    const v = r.ok ? verify(bb, r.picks, { slotLimit: slot }) : null;
    const best = (r.tried || []).reduce((a, b) => (b.progress > (a?.progress ?? -1) ? b : a), null);
    console.log(`  solver.mjs  ${r.ok ? `解出 ${r.picks.length} 步` : '未解出'}  ${best ? best.progress : '?'}/${total} · ${r.nodes} 节点 · ${(ms / 1000).toFixed(1)}s · ${(r.tried || []).length} 轮${v ? ' · 复核' + (v.ok ? '✓' : '✗') : ''}`);
  }
  console.log('');
}

console.log('原生 exe 的对照数据（trayLimit = 槽数-1，同一副牌）：');
console.log('  8 槽 → 0.3s 解出 267 步 / 118,087 节点 / 复核 ✓');
