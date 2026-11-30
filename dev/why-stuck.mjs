/**
 * 这关到底卡在哪儿：把贪心路线走一遍，看它停下的那一刻是什么状态。
 *
 * 为什么值得单独看：DFS 报的「最深 144/267」是个数，看不出病因。
 *   · 如果停下时卡槽是满的 7 张 → 是「路线选错」，换更好的搜索策略还有救
 *   · 如果卡槽没满但一张可点的牌都没有 → 是真的走死了，再怎么搜也没用
 * 这两种情况的应对完全不同，不能混着猜。
 *
 *   cd pkg/payload/sheep-get && node dev/why-stuck.mjs
 */
import { readFileSync } from 'node:fs';
import { buildBoard, CARD_SIZE, SLOT_LIMIT } from '../pkg/payload/sheepscope/src/board.mjs';

const raw = JSON.parse(readFileSync('pkg/payload/app/work/map.json', 'utf8'));
const board = buildBoard(raw.levelData || raw);
const cards = board.cards;
const N = cards.length;
console.log(`牌局：${N} 张，${new Set(cards.map((c) => c.type)).size} 种类型，卡槽上限 ${SLOT_LIMIT}`);

const removed = new Uint8Array(N);
const blockCnt = Int16Array.from(board.blockedBy.map((a) => a.length));
const free = new Uint8Array(N);
for (let i = 0; i < N; i++) free[i] = blockCnt[i] === 0 ? 1 : 0;
const tray = new Map();
let traySize = 0;
let done = 0;

function take(i) {
  removed[i] = 1; free[i] = 0; done++;
  const t = cards[i].type;
  const n = (tray.get(t) || 0) + 1;
  tray.set(t, n % 3);
  traySize += 1;
  if (n === 3) traySize -= 3;
  for (const u of board.blocks[i]) { blockCnt[u]--; if (blockCnt[u] === 0) free[u] = 1; }
}

/* 贪心：优先凑三消，其次凑对，最后选「解锁牌最多」的那张。
 * 比 fast.mjs 的候选排序多了一条「解锁数」，这样更贴近人会怎么打。 */
function best() {
  let bestI = -1, bestS = -1e9;
  for (let i = 0; i < N; i++) {
    if (!free[i] || removed[i]) continue;
    const t = cards[i].type;
    const have = tray.get(t) || 0;
    if (traySize >= SLOT_LIMIT - 1 && have !== 2) continue;   // 放下就判负
    let s = 0;
    if (have === 2) s += 10000;
    else if (have === 1) s += 5000;
    s += board.blocks[i].length * 40;
    s -= traySize * 10;
    if (s > bestS) { bestS = s; bestI = i; }
  }
  return bestI;
}

let step = 0;
for (; step < N; step++) {
  const i = best();
  if (i < 0) break;
  take(i);
}

const light = [];
for (let i = 0; i < N; i++) if (free[i] && !removed[i]) light.push(i);
const trayDetail = [...tray].filter(([, n]) => n > 0).map(([t, n]) => `t${t}×${n}`);

console.log(`\n贪心走到第 ${step} 步停下，还剩 ${N - done} 张`);
console.log(`卡槽：${traySize} 张（${trayDetail.join(' ') || '空'}）`);
console.log(`地图上可点的牌：${light.length} 张`);

if (!light.length) {
  console.log('\n→ 没有任何牌可点了。这是被上层压死，不是卡槽问题。');
} else if (traySize >= SLOT_LIMIT - 1) {
  console.log('\n→ 卡槽占满了，剩下的牌一放就判负。属于「路线走错」，换搜索策略还有救。');
  // 这些可点的牌分别是什么类型，看是不是都被卡槽占着
  const byType = new Map();
  for (const i of light) byType.set(cards[i].type, (byType.get(cards[i].type) || 0) + 1);
  console.log(`   可点牌的类型分布：${[...byType].map(([t, n]) => `t${t}×${n}`).join(' ')}`);
  const inTray = new Set([...tray].filter(([, n]) => n > 0).map(([t]) => t));
  const canFinish = [...byType].filter(([t]) => inTray.has(t));
  console.log(`   其中能凑成三消的：${canFinish.length ? canFinish.map(([t]) => 't' + t).join(' ') : '没有'}`);
}
