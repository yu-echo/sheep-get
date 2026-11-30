/**
 * 严格规则下的随机重启搜索：卡槽最多 6 张，第 7 张必须凑成三消。
 *
 * 为什么单独写一个：fast.mjs 带失败记忆表，267 张的局在 1000 万节点就把表塞满
 * （MEMO_LIMIT），于是「最深 156」这个数字其实是记忆表到顶，不是牌面的极限。
 * 这里不带记忆表，改成「每次给一小段节点预算 + 换一种走法顺序」反复重启 ——
 * 就是原生求解器（SheepSolver）那种打法，它在宽松卡槽下 925 个节点就解出了这同一副牌。
 *
 * 跑法：cd dev && node strict-random.mjs board-100023.json [秒]
 */
import { readFileSync } from 'node:fs';
import { buildBoard } from '../../sheepscope/src/board.mjs';

const file = process.argv[2] || 'board-100023.json';
const budgetSec = Number(process.argv[3] || 60);
const { levelData } = JSON.parse(readFileSync(file, 'utf8'));
const board = buildBoard(levelData);
const N = board.cards.length;
const SLOTS = 6;                       // 能同时压几张不消的牌
const typeOf = board.cards.map((c) => c.type);
const blocks = board.blocks;           // i 压住谁
const blockedBy = board.blockedBy;     // 谁压住 i

let seed = 0x9e3779b9;
const rnd = () => {
  seed ^= seed << 13; seed >>>= 0;
  seed ^= seed >>> 17;
  seed ^= seed << 5; seed >>>= 0;
  return seed / 4294967296;
};

const removed = new Uint8Array(N);
const free = new Uint8Array(N);
const blockCnt = new Int16Array(N);
const tray = new Int8Array(64);
const picks = [];
let done = 0, traySize = 0, nodes = 0, best = 0;

function reset() {
  removed.fill(0); blockCnt.fill(0); tray.fill(0);
  for (let i = 0; i < N; i++) blockCnt[i] = blockedBy[i].length;
  for (let i = 0; i < N; i++) free[i] = blockCnt[i] === 0 ? 1 : 0;
  done = 0; traySize = 0; nodes = 0; picks.length = 0;
}

const take = (i) => {
  removed[i] = 1; done++; free[i] = 0;
  const t = typeOf[i];
  tray[t]++;
  traySize++;
  if (tray[t] === 3) { tray[t] = 0; traySize -= 3; }
  for (const u of blocks[i]) { blockCnt[u]--; if (blockCnt[u] === 0) free[u] = 1; }
};
const untake = (i) => {
  removed[i] = 0; done--;
  const t = typeOf[i];
  if (tray[t] === 0) { tray[t] = 2; traySize += 2; }
  else { tray[t]--; traySize--; }
  for (const u of blocks[i]) { blockCnt[u]++; if (blockCnt[u] > 0) free[u] = 0; }
  free[i] = 1;
};

function order() {
  const cand = [];
  for (let i = 0; i < N; i++) {
    if (!free[i] || removed[i]) continue;
    const t = typeOf[i];
    // 第 7 张放下去消不掉 = 判负，不用试
    if (traySize >= SLOTS && tray[t] !== 2) continue;
    // 凑三消最优先；其次凑对；同档里带随机，让每次重启走不同的路
    const tier = tray[t] === 2 ? 3 : tray[t] === 1 ? 2 : 1;
    cand.push([tier + rnd() * 0.9, i]);
  }
  cand.sort((a, b) => b[0] - a[0]);
  return cand.map((x) => x[1]);
}

function dfs(budget) {
  if (done === N) return traySize === 0;
  if (++nodes > budget) return false;
  if (done > best) best = done;
  const cand = order();
  for (let k = 0; k < cand.length; k++) {
    const i = cand[k];
    picks.push(i); take(i);
    if (dfs(budget)) return true;
    untake(i); picks.pop();
    if (nodes > budget) return false;
  }
  return false;
}

const t0 = Date.now();
let run = 0, solved = false;
let budget = 200_000;
while (Date.now() - t0 < budgetSec * 1000) {
  run++;
  reset();
  if (dfs(budget)) { solved = true; break; }
  // 连续几轮都跑满预算还没进展 → 把单轮预算放大，让搜索走得更深
  if (run % 4 === 0) budget = Math.min(budget * 2, 4_000_000);
  if (run % 5 === 0) process.stdout.write(`\r  第 ${run} 轮 · 最深 ${best}/${N} · ${((Date.now() - t0) / 1000).toFixed(0)}s   `);
}

console.log('');
if (solved) {
  console.log(`✓ 解出来了：${picks.length} 步，第 ${run} 轮重启，用时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  // 复核
  const tr = new Map(); let size = 0, ok = true, at = -1;
  for (let i = 0; i < picks.length; i++) {
    const t = typeOf[picks[i]];
    const c = (tr.get(t) || 0) + 1;
    if (c === 3) { tr.set(t, 0); size -= 2; } else { tr.set(t, c); size++; }
    if (size > SLOTS) { ok = false; at = i; break; }
  }
  console.log(ok && picks.length === N ? '  复核：卡槽从未超过 6 张，合法 ✓' : `  复核失败：第 ${at + 1} 步超限`);
  const ids = picks.map((i) => board.cards[i].id);
  console.log('  前 10 步 id：', ids.slice(0, 10).join(','));
} else {
  console.log(`✗ 没解出来：${run} 轮重启，最深 ${best}/${N}，共 ${budgetSec}s`);
}
process.exit(solved ? 0 : 1);
