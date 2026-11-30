/**
 * 实验：真实牌面在 7 格卡槽下到底有没有解？
 *
 * fast.mjs 已经确认穷尽不了（状态空间太大）。那就换成「大量随机重启」去撞：
 * 每轮按启发式排序 + 随机扰动往下走，走死就整盘重来。撞到了就是有解（并且给出证据），
 * 撞不到只能说「没找到」，不能说无解。
 *
 *   node dev/try-win.mjs [秒数]
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SLOT = 7;
const CARD_SIZE = 8;
const SECONDS = Number(process.argv[2] || 30);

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
const N = cards.length;

const blocks = cards.map(() => []);
const blockedBy = cards.map(() => []);
for (let a = 0; a < N; a++) {
  for (let b = 0; b < N; b++) {
    if (a === b) continue;
    if (cards[a].layer > cards[b].layer
      && Math.abs(cards[a].x - cards[b].x) < CARD_SIZE
      && Math.abs(cards[a].y - cards[b].y) < CARD_SIZE) {
      blocks[a].push(b);
      blockedBy[b].push(a);
    }
  }
}
const freed = blocks.map((b) => b.length);   // 这张牌压着多少张：越大越值钱

const types = [...new Set(cards.map((c) => c.type))];
const ti = new Map(types.map((t, i) => [t, i]));
const idx = cards.map((c) => ti.get(c.type));
const T = types.length;

console.log(`牌面 ${N} 张 / ${T} 种 / 卡槽上限 ${SLOT}（最多能拿 ${SLOT - 1} 张）`);
const layerCnt = {};
for (const c of cards) layerCnt[c.layer] = (layerCnt[c.layer] || 0) + 1;
console.log('每层张数:', JSON.stringify(layerCnt));

let rndState = 12345;
const rnd = () => {
  rndState ^= rndState << 13; rndState >>>= 0;
  rndState ^= rndState >>> 17;
  rndState ^= rndState << 5; rndState >>>= 0;
  return rndState / 4294967296;
};

function attempt(noise) {
  const removed = new Uint8Array(N);
  const bc = Int32Array.from(blockedBy.map((a) => a.length));
  const tray = new Int32Array(T);
  let traySize = 0, done = 0;
  const picks = [];

  while (done < N) {
    // 收集可点且不会立刻判负的牌
    let best = -1, bestScore = -1e9;
    for (let i = 0; i < N; i++) {
      if (removed[i] || bc[i] > 0) continue;
      const t = idx[i];
      const c = tray[t];
      if (traySize + 1 - (c === 2 ? 3 : 0) >= SLOT) continue;
      // 打分：能三消 >>> 能凑对 >>> 其他；再奖励「压着的牌多」（拆得开）
      let s = c === 2 ? 1000 : c === 1 ? 400 : 0;
      s += freed[i] * 6;
      s += cards[i].layer * 1.5;             // 上层优先，先别动底层
      s -= traySize * 25;                    // 卡槽越挤越要保守
      s += (rnd() - 0.5) * noise;            // 随机扰动，制造不同的探索路径
      if (s > bestScore) { bestScore = s; best = i; }
    }
    if (best < 0) return { done, picks };    // 走死了

    const i = best;
    removed[i] = 1; done++; picks.push(i);
    const t = idx[i];
    tray[t]++;
    traySize++;
    if (tray[t] === 3) { tray[t] = 0; traySize -= 3; }
    for (const u of blocks[i]) bc[u]--;
  }
  return { done, picks };
}

const t0 = Date.now();
let best = 0, bestLen = 0, tries = 0;
const deadline = t0 + SECONDS * 1000;
let solved = null;

while (Date.now() < deadline) {
  // 噪声从 0 逐步放大：先纯贪心，再逐渐随机化
  const noise = tries < 200 ? 0 : Math.min(2000, 60 + (tries % 400) * 5);
  const r = attempt(noise);
  tries++;
  if (r.done > best) {
    best = r.done;
    bestLen = r.picks.length;
    console.log(`  #${tries} 最深 ${best}/${N}（${((Date.now() - t0) / 1000).toFixed(1)}s）`);
  }
  if (r.done === N) {
    // 全清完还要确认卡槽是空的：类型都是 3 的倍数时必然成立
    solved = r.picks;
    break;
  }
}

console.log(`\n${((Date.now() - t0) / 1000).toFixed(1)}s 内试了 ${tries} 轮，最深 ${best}/${N}`);

if (solved) {
  console.log('找到解了，按真实规则复核…');
  // 独立复核：遮挡 + 卡槽
  const rem = new Uint8Array(N);
  const tr = new Map();
  let size = 0, peak = 0, ok = true, why = '';
  for (const i of solved) {
    if (rem[i]) { ok = false; why = '重复点同一张'; break; }
    for (const u of blockedBy[i]) if (!rem[u]) { ok = false; why = `上面还压着 ${cards[u].id}`; break; }
    if (!ok) break;
    rem[i] = 1;
    const t = cards[i].type;
    const c = (tr.get(t) || 0) + 1;
    if (c === 3) { tr.delete(t); size -= 2; } else { tr.set(t, c); size += 1; }
    if (size > peak) peak = size;
    if (size >= SLOT) { ok = false; why = `卡槽满 ${SLOT} 张`; break; }
  }
  console.log(`  复核：${ok ? `合法，峰值卡槽 ${peak} 张` : '不合法 —— ' + why}`);
  if (ok) {
    const { writeFileSync } = await import('node:fs');
    writeFileSync(resolve(HERE, '../work/win-seq.json'),
      JSON.stringify({ ids: solved.map((i) => cards[i].id), peak, N }, null, 0));
    console.log(`  序列已存 work/win-seq.json（${solved.length} 步，峰值 ${peak} 张）`);
  }
} else {
  console.log('没撞到解 —— 不能据此说无解，只能说这套启发式在 7 格下打不通。');
}
