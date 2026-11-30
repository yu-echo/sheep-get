import { readFileSync } from 'node:fs';
import { solveExhaustive } from '../../sheepscope/src/fast.mjs';

const { levelData } = JSON.parse(readFileSync('board-100023.json', 'utf8'));
for (const L of [7, 8, 9]) {
  const t0 = Date.now();
  const r = solveExhaustive(levelData, { timeLimitMs: 25000, slotLimit: L });
  const w = r.ok ? `解出 ${r.ids.length} 步`
    : (r.proved ? '已穷尽：无解' : `没走完，最深 ${r.progress}`);
  console.log(`卡槽 ${L} 格（能放 ${L - 1} 张）→ ${w} · ${r.nodes} 节点 · ${((Date.now() - t0) / 1000).toFixed(1)}s · stopped=${r.stopped || 'proved'}`);
}
