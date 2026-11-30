/**
 * 13 格解出的序列，卡槽峰值到底到几？
 *
 * 这决定了「用移出兜住」可不可行：
 *   - 峰值只到 8~9 → 差一点点，也许换个走法就能压到 7
 *   - 峰值到 13 → 纯点击差得远，必须靠道具
 * 顺便统计「超 7 的连续段」有多长，也就是需要几次移出才能兜住。
 *
 *   cd pkg/payload/sheep-get && node dev/slot-peak.mjs
 */
import { readFileSync } from 'node:fs';
import { solveExhaustive } from '../pkg/payload/sheepscope/src/fast.mjs';
import { buildBoard, CARD_SIZE } from '../pkg/payload/sheepscope/src/board.mjs';

const raw = JSON.parse(readFileSync('pkg/payload/app/work/map.json', 'utf8'));
const levelData = raw.levelData || raw;

const SOLVE_SLOT = Number(process.argv[2] || 13);
const r = solveExhaustive(levelData, { slotLimit: SOLVE_SLOT, timeLimitMs: 30000 });
if (!r.ok) { console.log(`卡槽 ${SOLVE_SLOT} 格也没解出`); process.exit(1); }
console.log(`卡槽 ${SOLVE_SLOT} 格解出：${r.ids.length} 步，${r.nodes} 节点，${r.ms}ms`);

// 按 id 重建牌表（fast.mjs 内部按层排序，id 是稳定标识）
const board = buildBoard(levelData);
const byId = new Map(board.cards.map((c) => [c.id, c]));
const cards = board.cards;
const N = cards.length;

const removed = new Uint8Array(N);
const blockCnt = Int16Array.from(cards.map((c) => c.blockedBy.length));
const free = new Uint8Array(N);
for (let i = 0; i < N; i++) free[i] = blockCnt[i] === 0 ? 1 : 0;

const tray = new Map();   // type -> 张数
let traySize = 0;
let peak = 0;
const curve = [];

for (const id of r.ids) {
  const c = byId.get(id);
  const i = c.index;
  if (!free[i]) { console.log(`✗ 第 ${curve.length + 1} 步 id=${id} 还没解禁，序列不合规`); break; }
  removed[i] = 1;
  free[i] = 0;
  tray.set(c.type, (tray.get(c.type) || 0) + 1);
  traySize++;
  if (tray.get(c.type) === 3) { tray.set(c.type, 0); traySize -= 3; }
  for (const u of cards[i].blocks) {
    blockCnt[u]--;
    if (blockCnt[u] === 0) free[u] = 1;
  }
  curve.push(traySize);
  if (traySize > peak) peak = traySize;
}

console.log(`\n卡槽峰值：${peak} 张`);
console.log(`超过 7 的步数：${curve.filter((x) => x > 7).length}/${curve.length}`);

// 把超过 7 的位置压成区间，看需要几次「移出」才能兜住
const over = [];
let start = -1;
for (let i = 0; i <= curve.length; i++) {
  const bad = i < curve.length && curve[i] > 7;
  if (bad && start < 0) start = i;
  if (!bad && start >= 0) { over.push([start + 1, i, Math.max(...curve.slice(start, i))]); start = -1; }
}
console.log(`\n超限区间（步号 1 起）：${over.length} 段`);
for (const [a, b, m] of over) console.log(`  第 ${a}~${b} 步（${b - a + 1} 步），峰值 ${m}`);

const need = over.reduce((s, [, , m]) => s + Math.ceil((m - 7) / 3), 0);
console.log(`\n按每段峰值估算，一共需要约 ${need} 次「移出」才能兜住`);
console.log(`峰值分布：${[...new Set(curve)].sort((a, b) => a - b).join(', ')}`);
