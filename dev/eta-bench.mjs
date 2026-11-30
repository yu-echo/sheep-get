/**
 * 新排序（ETA + 策略轮换）实测：跑完一定用 verify.mjs 独立复核，
 * 不复核的「解出」不算数 —— 求解器自己说合规和自己证明自己合规是两件事。
 *
 * 跑法：
 *   cd dev && node eta-bench.mjs [board.json] [秒] [模式]
 *   模式：multi（默认，策略轮换多轮重启）| single（单轮穷尽）
 */
import { readFileSync } from 'node:fs';
import { solveExhaustive, solveMulti } from '../../sheepscope/src/fast.mjs';
import { buildBoard } from '../../sheepscope/src/board.mjs';
import { verify } from '../../sheepscope/src/verify.mjs';

const file = process.argv[2] || 'board-live.json';
const secs = Number(process.argv[3] || 60);
const mode = process.argv[4] || 'multi';
const { levelData } = JSON.parse(readFileSync(file, 'utf8'));

const board = buildBoard(levelData);
const n = board.cards.length;
const byId = new Map(board.cards.map((c) => [c.id, c.index]));

console.log(`牌局 ${file}：${n} 张 · ${new Set(board.cards.map((c) => c.type)).size} 种类型 · 层数 ${new Set(board.cards.map((c) => c.layer)).size}`);
console.log(`模式 ${mode} · 预算 ${secs}s\n`);

let last = 0;
const onProgress = (q) => {
  if (q.progress !== last) {
    last = q.progress;
    process.stdout.write(`\r  最深 ${q.progress}/${n}  `);
  }
};

const t0 = Date.now();
const r = mode === 'single'
  ? solveExhaustive(levelData, { timeLimitMs: secs * 1000, maxNodes: 400_000_000, memoLimit: 12_000_000, onProgress })
  : solveMulti(levelData, { timeLimitMs: secs * 1000, onProgress });
const wall = (Date.now() - t0) / 1000;
process.stdout.write('\r');

console.log(`结果：${r.ok ? `✓ 解出 ${r.ids.length} 步` : r.proved ? '已穷尽 → 无解' : `✗ 没走完，最深 ${r.progress}/${n}`}`);
console.log(`节点 ${r.nodes} · 用时 ${wall.toFixed(1)}s · 记忆表 ${r.tried ? r.tried.at(-1).states : r.states ?? '-'} · stopped=${r.stopped || 'proved'}`);
if (r.tried) {
  for (const p of r.tried) {
    console.log(`  第 ${p.pass} 轮 ${p.strategy.padEnd(14)} 节点 ${String(p.nodes).padStart(9)}  最深 ${p.progress}/${n}  表 ${p.states}`);
  }
}

if (r.ok) {
  // ids → buildBoard 的下标，再过独立校验器
  const actions = r.ids.map((id) => byId.get(id));
  if (actions.some((a) => a === undefined)) {
    console.log('\n⚠ 解里有牌 id 对不上 buildBoard，无法复核');
  } else {
    const v = verify(board, actions);
    console.log(`\n独立校验：${v.ok ? '✓ 合法通关' : '✗ 不合规'} · 步数 ${v.steps} · 消除 ${v.clears} 组 · 卡槽峰值 ${v.peakSlot}/7 · 剩 ${v.remaining} 张`);
    for (const p of v.problems.slice(0, 5)) console.log('  ' + p);
  }
}
