/**
 * 独立 DFS 求解器（带失败状态记忆表），用来验证「这局在 7 格卡槽下到底有没有解」。
 *
 *   node dfs-solve.mjs [board.json] [--slot=7] [--ms=60000]
 *
 * 和 sheepscope 的求解器不同，这里的卡槽上限可以改，好做对照实验。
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
const SLOT = opt('slot', 7);
const MS = opt('ms', 60000);
const SIZE = 8;

const raw = JSON.parse(readFileSync(file, 'utf8'));
const cards = raw.cards;
const N = cards.length;

// 遮挡关系（与 board.mjs 一致）
const blockedBy = cards.map((c, i) => {
  const out = [];
  for (let j = 0; j < N; j++) {
    if (j === i) continue;
    const o = cards[j];
    if (o.layer > c.layer
      && Math.abs(o.rolNum - c.rolNum) < SIZE
      && Math.abs(o.rowNum - c.rowNum) < SIZE) out.push(j);
  }
  return out;
});
const blocks = cards.map(() => []);
blockedBy.forEach((arr, i) => arr.forEach((u) => blocks[u].push(i)));

const typeOf = cards.map((c) => c.type);
const types = [...new Set(typeOf)];
const tIdx = new Map(types.map((t, i) => [t, i]));
const ti = typeOf.map((t) => tIdx.get(t));
const T = types.length;

const removed = new Uint8Array(N);
const blockCnt = Int16Array.from(blockedBy.map((a) => a.length));
const tray = new Int8Array(T);
let traySize = 0, done = 0, best = 0;
const picks = [];
const failed = new Set();
const deadline = Date.now() + MS;
let nodes = 0, timedOut = false;

// 状态键：用「已移除」位图（卡槽内容由它唯一确定）
const WORDS = Math.ceil(N / 32);
const wordBuf = new Uint32Array(WORDS);
const keyOf = () => {
  wordBuf.fill(0);
  for (let i = 0; i < N; i++) if (removed[i]) wordBuf[i >> 5] |= (1 << (i & 31));
  return wordBuf.join(',');
};

function push(i) {
  removed[i] = 1; done++;
  const t = ti[i];
  tray[t]++;
  traySize++;
  if (tray[t] === 3) { tray[t] = 0; traySize -= 3; }
  for (const u of blocks[i]) {
    blockCnt[u]--;
    if (blockCnt[u] === 0) freeBits[u] = 1;
  }
  freeBits[i] = 0;
}
function pop(i) {
  removed[i] = 0; done--;
  const t = ti[i];
  if (tray[t] === 0) { tray[t] = 2; traySize += 3; } else { tray[t]--; traySize--; }
  for (const u of blocks[i]) blockCnt[u]++;
  freeBits[i] = 1;
  for (const u of blocks[i]) freeBits[u] = 0;
}

const freeBits = new Uint8Array(N);
for (let i = 0; i < N; i++) freeBits[i] = blockCnt[i] === 0 ? 1 : 0;

function candidates() {
  const out = [];
  for (let i = 0; i < N; i++) {
    if (!freeBits[i] || removed[i]) continue;
    const t = ti[i];
    if (traySize >= SLOT - 1 && tray[t] !== 2) continue;   // 放下去就满 7 张且消不掉 → 死
    // 排序分：能凑成三消的最高，其次凑对，再看同类可点的张数
    let s = 0;
    if (tray[t] === 2) s = 3000;
    else if (tray[t] === 1) s = 2000;
    if (s) s += 100 - traySize;
    out.push([s, i]);
  }
  out.sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  return out.map((x) => x[1]);
}

function dfs() {
  if (done === N) return true;
  if (++nodes % 200000 === 0 && Date.now() > deadline) { timedOut = true; return false; }
  if (nodes > 40000000) { timedOut = true; return false; }
  if (done > best) best = done;

  const key = keyOf();
  if (failed.has(key)) return false;

  const cand = candidates();
  for (const i of cand) {
    picks.push(cards[i].id);
    push(i);
    if (dfs()) return true;
    pop(i);
    picks.pop();
    if (timedOut) return false;
  }
  failed.add(key);
  return false;
}

const t0 = Date.now();
const ok = dfs();
const els = ((Date.now() - t0) / 1000).toFixed(1);
console.log(`卡槽 ${SLOT} 格｜${ok ? '解出 ✓' : '解不出'}｜进度 ${best}/${N}｜搜索 ${nodes} 个节点 / ${els}s｜记忆表 ${failed.size} 条${timedOut ? '（超时）' : ''}`);
if (ok) {
  const out = resolve(HERE, 'work', `dfs-${SLOT}.json`);
  const { writeFileSync } = await import('node:fs');
  writeFileSync(out, JSON.stringify({ sequence: picks }), 'utf8');
  console.log('解已保存 →', out);
}
