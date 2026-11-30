/**
 * 「是不是时间给太短」——离线基准。
 *
 * 拿同一副牌（board-*.json），把三档求解器的预算成倍放大，看「最多铺到第几张」涨不涨。
 * 涨 = 时间是瓶颈，值得加预算；不涨/几乎不涨 = 瓶颈在卡槽格数，加时间白搭。
 *
 * 跑法：cd dev && node bench-budget.mjs board-100023.json
 */
import { readFileSync } from 'node:fs';
import { buildBoard, SLOT_LIMIT } from '../../sheepscope/src/board.mjs';
import { solve } from '../../sheepscope/src/solver.mjs';
import { verify } from '../../sheepscope/src/verify.mjs';
import { solveExhaustive } from '../../sheepscope/src/fast.mjs';

const file = process.argv[2] || 'board-100023.json';
const { levelData } = JSON.parse(readFileSync(file, 'utf8'));
const board = buildBoard(levelData);
const N = board.cards.length;
console.log(`牌局：${file}  ${N} 张  ${Object.keys(levelData).length} 层  卡槽上限 ${SLOT_LIMIT}（实际能放 ${SLOT_LIMIT - 1} 张）\n`);

const rows = [];

/* ---------- 1) 带记忆表的深度优先 ---------- */
for (const sec of [6, 30, 120]) {
  const r = solveExhaustive(levelData, {
    timeLimitMs: sec * 1000,
    onProgress: () => {},
  });
  rows.push({
    求解器: '快速搜索',
    预算: `${sec}s`,
    结果: r.ok ? `解出 ${r.ids.length} 步` : (r.proved ? '已穷尽：无解' : '没走完'),
    最深: r.progress,
    节点: r.nodes,
    收工原因: r.stopped || (r.proved ? 'proved' : '-'),
    用时: (r.ms / 1000).toFixed(1) + 's',
  });
  console.log(`快速搜索 ${sec}s → 最深 ${r.progress}/${N}，${r.nodes} 节点，stopped=${r.stopped || 'proved'}`);
}

/* ---------- 2) 回溯 ---------- */
for (const sec of [20, 60, 180]) {
  const t0 = Date.now();
  const r = solve(board, { timeLimitMs: sec * 1000, props: { remove: 0 }, propFirstShare: 0.5, onProgress: () => {} });
  const chk = verify(board, r.picks);
  const deepest = board.cards.length - chk.remaining;
  rows.push({
    求解器: '回溯',
    预算: `${sec}s`,
    结果: r.ok ? `解出 ${r.picks.length} 步（校验${chk.ok ? '通过' : '不通过'}）` : '未解出',
    最深: deepest,
    节点: r.nodes,
    收工原因: '-',
    用时: ((Date.now() - t0) / 1000).toFixed(1) + 's',
  });
  console.log(`回溯 ${sec}s → 最深 ${deepest}/${N}，${r.nodes} 节点`);
}

console.log('\n| ' + Object.keys(rows[0]).join(' | ') + ' |');
console.log('|' + Object.keys(rows[0]).map(() => '---').join('|') + '|');
for (const r of rows) console.log('| ' + Object.values(r).join(' | ') + ' |');
