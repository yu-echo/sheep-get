/**
 * 用 sheepscope 自己的求解器（src/solver.mjs，未改动的算法）跑我们这副 267 张的牌。
 *
 * 三个对照，都是它自己的选项：
 *   1. 默认（卡槽 7 格 = 游戏真规则）
 *   2. 卡槽给到 8 格（能压 7 张）—— 验证「差的就是那一格」
 *   3. 默认 + 移出道具 1 次（它 README 里说已建模）
 *
 * 跑法：cd dev && node sheepscope-probe.mjs board-100023.json [秒]
 */
import { readFileSync } from 'node:fs';
import { buildBoard } from '../../sheepscope/src/board.mjs';
import { solve } from '../../sheepscope/src/solver.mjs';
import { verify } from '../../sheepscope/src/verify.mjs';

const file = process.argv[2] || 'board-100023.json';
const secs = Number(process.argv[3] || 60);
const { levelData } = JSON.parse(readFileSync(file, 'utf8'));

const cases = [
  { name: '默认（卡槽 7 格 = 游戏真规则）', opts: {} },
  { name: '卡槽 8 格（能压 7 张）', opts: { slotLimit: 8 } },
  { name: '默认 + 移出 1 次', opts: { props: { remove: 1 } } },
];

for (const c of cases) {
  const board = buildBoard(levelData);
  const t0 = Date.now();
  const r = solve(board, {
    timeLimitMs: secs * 1000,
    props: { remove: 0 },
    propFirstShare: 0.7,
    ...c.opts,
    onProgress: (p) => {
      if ((Date.now() - t0) % 3000 < 120) {
        process.stdout.write(`\r  ${c.name} ${((Date.now() - t0) / 1000).toFixed(0)}s 最深 ${p.progress}/${p.total}  `);
      }
    },
  });
  const chk = verify(board, r.picks);
  const deepest = board.cards.length - chk.remaining;
  const ms = Date.now() - t0;
  console.log('');
  console.log(`${c.name} → ${r.ok ? `✓ 解出 ${r.picks.length} 步（校验${chk.ok ? '通过' : '不通过'}）` : `✗ 未解出，最深 ${deepest}/${board.cards.length}`}`);
  console.log(`   ${(r.nodes / 1e6).toFixed(1)}M 节点 · 记忆表 ${r.states ?? '-'} 条 · ${(ms / 1000).toFixed(1)}s · ${r.tried ? r.tried.length : 0} 轮策略轮换`);
}
