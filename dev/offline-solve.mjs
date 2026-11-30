/**
 * 离线求解实验：拿 diag-board.mjs 存下来的 board.json 反复试，不碰游戏。
 *
 * 目的：搞清楚 267 张的关卡到底是「真的没解」还是「现在的求解器不够强」。
 *
 *   node offline-solve.mjs [board.json] [--trials=2000] [--ms=60000]
 */
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (n, d) => {
  const hit = args.find((a) => a.startsWith(`--${n}=`));
  return hit ? Number(hit.split('=')[1]) : d;
};
const file = args.find((a) => !a.startsWith('--')) || resolve(HERE, 'work', 'board.json');
const TRIALS = opt('trials', 3000);
const MS = opt('ms', 60000);
const SLOT = opt('slot', 7);

const raw = JSON.parse(readFileSync(file, 'utf8'));
const cards = raw.cards;
const SIZE = 8;

// 遮挡关系：更高层且牌面相交
const blockedBy = cards.map((c, i) => {
  const out = [];
  cards.forEach((o, j) => {
    if (j !== i && o.layer > c.layer
      && Math.abs(o.rolNum - c.rolNum) < SIZE
      && Math.abs(o.rowNum - c.rowNum) < SIZE) out.push(j);
  });
  return out;
});
const N = cards.length;
const typeOf = cards.map((c) => c.type);

console.log(`牌 ${N} 张｜类型 ${new Set(typeOf).size} 种｜卡槽 ${SLOT} 格`);

/* ---------- 随机化贪心：一次下潜到底 ---------- */
function trial(rnd) {
  const removed = new Uint8Array(N);
  const blockCnt = blockedBy.map((a) => a.length);   // 还压着自己的张数
  // 反向索引：i 压住了谁
  const blocks = cards.map(() => []);
  blockedBy.forEach((arr, i) => arr.forEach((u) => blocks[u].push(i)));

  const free = new Set();
  for (let i = 0; i < N; i++) if (blockCnt[i] === 0) free.add(i);

  const tray = new Map();  // type -> 张数
  let trayN = 0, done = 0;

  const take = (i) => {
    free.delete(i);
    removed[i] = 1;
    done++;
    const t = typeOf[i];
    const n = (tray.get(t) || 0) + 1;
    if (n === 3) { tray.delete(t); trayN -= 2; } else { tray.set(t, n); trayN += 1; }
    for (const u of blocks[i]) {
      blockCnt[u]--;
      if (blockCnt[u] === 0) free.add(u);
    }
  };

  for (;;) {
    if (!free.size) break;
    if (trayN >= SLOT) break;          // 卡槽满了，失败

    const cand = [...free];
    // 打分：能凑成对的优先，其次同类可点多的，再次同类总数多的
    const clickableByType = new Map();
    for (const i of cand) {
      const t = typeOf[i];
      clickableByType.set(t, (clickableByType.get(t) || 0) + 1);
    }
    let best = [], bestScore = -1e9;
    for (const i of cand) {
      const t = typeOf[i];
      const inTray = tray.get(t) || 0;
      let s = 0;
      if (inTray === 2) s += 1000;                       // 立刻消掉
      else if (inTray === 1) s += 200;                   // 凑对
      s += (clickableByType.get(t) - 1) * 40;            // 同类可点多的，点完还能凑
      s += rnd() * 60;                                   // 扰动
      if (s > bestScore) { bestScore = s; best = [i]; }
      else if (s === bestScore) best.push(i);
    }
    take(best[Math.floor(rnd() * best.length)]);
  }
  return { done, left: N - done, win: done === N };
}

/* ---------- 跑 ---------- */
function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const t0 = Date.now();
let best = { done: 0 };
let wins = 0, tries = 0;
while (tries < TRIALS && Date.now() - t0 < MS) {
  const r = trial(mulberry(tries * 2654435761 + 1));
  tries++;
  if (r.win) { wins++; if (wins === 1) console.log(`第 ${tries} 次就解出来了 ✓`); }
  if (r.done > best.done) best = r;
  if (wins) break;
}
const els = ((Date.now() - t0) / 1000).toFixed(1);
console.log(`试了 ${tries} 次 / ${els}s｜成功 ${wins} 次｜最好成绩：清掉 ${best.done}/${N}，剩 ${best.left}`);
