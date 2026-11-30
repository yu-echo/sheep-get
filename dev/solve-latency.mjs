/**
 * 量化：在真实 267 张布局上，**有解**的牌局需要多久解出来？
 *
 * 用途：给自动流程定预算。如果所有有解局都在 1 秒内出解，
 * 那么「6 秒还没解出来 → 换牌」就是安全的，不会误杀能赢的局。
 *
 *   node dev/solve-latency.mjs [样本数]
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { solveExhaustive } from '../pkg/payload/sheepscope/src/fast.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const N = Number(process.argv[2] || 30);
const SLOT = 7;
const CARD_SIZE = 8;

const raw = JSON.parse(readFileSync(resolve(HERE, '../work/map.json'), 'utf8'));
const cards = [];
for (const key of Object.keys(raw.levelData).sort((a, b) => Number(a) - Number(b))) {
  for (const c of raw.levelData[key]) {
    cards.push({
      id: c.id, type: Number(c.type),
      x: Number(c.rolNum), y: Number(c.rowNum),
      layer: c.layerNum !== undefined ? Number(c.layerNum) : Number(key),
    });
  }
}
const M = cards.length;

const blockedBy = cards.map(() => []);
for (let a = 0; a < M; a++) {
  for (let b = 0; b < M; b++) {
    if (a === b) continue;
    if (cards[a].layer > cards[b].layer
      && Math.abs(cards[a].x - cards[b].x) < CARD_SIZE
      && Math.abs(cards[a].y - cards[b].y) < CARD_SIZE) blockedBy[b].push(a);
  }
}

function rngFrom(seed) {
  let s = seed >>> 0;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

/** 构造保证有解的牌面：随机拓扑序 + 连续三张同类型。 */
function solvable(seed) {
  const rnd = rngFrom(seed);
  const removed = new Uint8Array(M);
  const order = [];
  for (let step = 0; step < M; step++) {
    const free = [];
    for (let i = 0; i < M; i++) {
      if (removed[i]) continue;
      let b = false;
      for (const u of blockedBy[i]) if (!removed[u]) { b = true; break; }
      if (!b) free.push(i);
    }
    const pick = free[Math.floor(rnd() * free.length)];
    removed[pick] = 1;
    order.push(pick);
  }
  const typeOf = new Array(M).fill(0);
  let next = 1;
  for (let i = 0; i < M; i += 3) {
    const t = next++;
    for (let k = 0; k < 3 && i + k < M; k++) typeOf[order[i + k]] = t;
  }
  const levelData = {};
  cards.forEach((c, i) => {
    const k = String(c.layer);
    (levelData[k] ||= []).push({
      id: c.id, type: typeOf[i], rolNum: c.x, rowNum: c.y, layerNum: c.layer,
    });
  });
  return levelData;
}

const times = [];
let solved = 0;
for (let k = 1; k <= N; k++) {
  const bd = solvable(k * 8675309);
  const t0 = Date.now();
  const r = solveExhaustive(bd, { timeLimitMs: 30000 });
  const ms = Date.now() - t0;
  if (r.ok) { solved++; times.push(ms); }
  console.log(`  #${String(k).padStart(2)} ${r.ok ? '解出' : `未解出（${r.progress}/${r.total}）`}  ${ms}ms  ${r.nodes} 节点`);
}

times.sort((a, b) => a - b);
const q = (p) => times[Math.min(times.length - 1, Math.floor(times.length * p))];
console.log('');
console.log(`有解局 ${solved}/${N} 副，出解耗时：中位 ${q(0.5)}ms，p90 ${q(0.9)}ms，最慢 ${times[times.length - 1]}ms`);
const slowerThan3s = times.filter((x) => x > 3000).length;
console.log(`超过 3 秒才出解的：${slowerThan3s} 副`);
console.log(slowerThan3s === 0
  ? '结论：6 秒预算足够 —— 有解局几乎都是瞬时出解，超时就换牌不会误杀。'
  : '结论：有解局可能很慢，预算不能压到 6 秒，否则会误杀能赢的局。');
