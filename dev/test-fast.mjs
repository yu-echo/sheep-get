/**
 * 校验 fast.mjs（isProven 穷尽求解器）的判定是否可信。
 *
 * 动机：它给出的「无解」会直接让程序放弃这一局。判错 = 白扔一副本来能赢的牌。
 * 所以这里不谈性能，只验两件事：
 *
 *   1. 完备性（会不会漏解）：每一副**保证有解**的牌，它必须解出来。
 *      构造法：随便生成一个合法的清盘顺序，给顺序里连续三张同一类型。
 *      这样按该顺序打，卡槽最多只占 2 格，数学上必然有解。
 *   2. 正确性（会不会谎报无解）：小牌局上拿一个**不带任何记忆表和剪枝**的
 *      朴素 DFS 做参照，两边结论必须一致。
 *   3. 自洽性：它给出的每一条序列都按游戏真实规则独立复核（遮挡 + 卡槽不满 7）。
 *
 *   node dev/test-fast.mjs
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { solveExhaustive } from '../pkg/payload/sheepscope/src/fast.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SLOT = 7;
const CARD_SIZE = 8;

// ---------------------------------------------------------------- 公共工具

/** 和 fast.mjs 完全一致的展平顺序，保证两边的牌序能对上。 */
function flatten(levelData) {
  const out = [];
  for (const key of Object.keys(levelData).sort((a, b) => Number(a) - Number(b))) {
    for (const raw of levelData[key]) {
      out.push({
        id: raw.id,
        type: Number(raw.type),
        x: Number(raw.rolNum),
        y: Number(raw.rowNum),
        layer: raw.layerNum !== undefined ? Number(raw.layerNum) : Number(key),
      });
    }
  }
  return out;
}

/** 遮挡关系：层号更高且牌面矩形相交。返回 {blocks, blockedBy}。 */
function occlusion(cards) {
  const n = cards.length;
  const blocks = Array.from({ length: n }, () => []);
  const blockedBy = Array.from({ length: n }, () => []);
  for (let a = 0; a < n; a++) {
    for (let b = 0; b < n; b++) {
      if (a === b) continue;
      const hi = cards[a], lo = cards[b];
      if (hi.layer > lo.layer
        && Math.abs(hi.x - lo.x) < CARD_SIZE
        && Math.abs(hi.y - lo.y) < CARD_SIZE) {
        blocks[a].push(b);
        blockedBy[b].push(a);
      }
    }
  }
  return { blocks, blockedBy };
}

/** 朴素参照 DFS：无记忆表、无候选排序、无进度。唯一作用是给出可信结论。 */
function refSolve(levelData, slotLimit, maxNodes = 4_000_000) {
  const cards = flatten(levelData);
  const n = cards.length;
  const { blocks, blockedBy } = occlusion(cards);
  const types = [...new Set(cards.map((c) => c.type))];
  const ti = new Map(types.map((t, i) => [t, i]));
  const idx = cards.map((c) => ti.get(c.type));

  const removed = new Uint8Array(n);
  const bc = Int32Array.from(blockedBy.map((a) => a.length));
  const cnt = new Int32Array(types.length);
  let traySize = 0, done = 0, nodes = 0, capped = false;

  const take = (i) => {
    removed[i] = 1; done++;
    const t = idx[i];
    cnt[t]++;
    traySize++;
    if (cnt[t] === 3) { cnt[t] = 0; traySize -= 3; }
    for (const u of blocks[i]) bc[u]--;
  };
  const untake = (i) => {
    removed[i] = 0; done--;
    const t = idx[i];
    if (cnt[t] === 0) { cnt[t] = 2; traySize += 2; } else { cnt[t]--; traySize--; }
    for (const u of blocks[i]) bc[u]++;
  };

  let found = false;
  function rec() {
    if (done === n) { found = true; return; }
    if (++nodes > maxNodes) { capped = true; return; }
    for (let i = 0; i < n; i++) {
      if (removed[i] || bc[i] > 0) continue;
      const c = cnt[idx[i]];
      // 放下去若正好是第 slotLimit 张且消不掉，就是判负，这条不用走
      if (traySize + 1 - (c === 2 ? 3 : 0) >= slotLimit) continue;
      take(i);
      rec();
      untake(i);
      if (found || capped) return;
    }
  }
  rec();
  return { ok: found, exact: !capped, nodes, n };
}

/**
 * 按游戏真实规则独立复核一条序列。
 * 不复用求解器的任何状态机，故意重写一遍，这样它才能起到复核作用。
 */
function verifySeq(levelData, ids, slotLimit) {
  const cards = flatten(levelData);
  const n = cards.length;
  const idx = new Map(cards.map((c, i) => [c.id, i]));
  const { blockedBy } = occlusion(cards);
  const removed = new Uint8Array(n);
  const tray = new Map();
  let size = 0, peak = 0;

  if (ids.length !== n) return { ok: false, why: `步数 ${ids.length} != 牌数 ${n}` };
  for (const id of ids) {
    const i = idx.get(id);
    if (i === undefined) return { ok: false, why: `序列里有牌面上不存在的 id ${id}` };
    if (removed[i]) return { ok: false, why: `id ${id} 被点了两次` };
    for (const u of blockedBy[i]) {
      if (!removed[u]) return { ok: false, why: `id ${id} 上面还压着 ${cards[u].id}` };
    }
    removed[i] = 1;
    const t = cards[i].type;
    const c = (tray.get(t) || 0) + 1;
    if (c === 3) { tray.delete(t); size -= 2; } else { tray.set(t, c); size += 1; }
    if (size > peak) peak = size;
    if (size >= slotLimit) return { ok: false, why: `第 ${ids.indexOf(id) + 1} 步卡槽满 ${slotLimit} 张（判负）` };
  }
  if (!removed.every((x) => x === 1)) return { ok: false, why: '还有牌没清掉' };
  if (size !== 0) return { ok: false, why: `清完还剩 ${size} 张在卡槽里` };
  return { ok: true, peak };
}

// ---------------------------------------------------------------- 牌局生成

/** 可复现的伪随机（不想引入依赖，也不想每次跑出不同结果就说不清）。 */
function rngFrom(seed) {
  let s = seed >>> 0;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

function shuffle(arr, rnd) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * 随机布局 + 随机洗牌的类型。可能无解，正好用来和参照求解器对照。
 * 同层内坐标按 CARD_SIZE 的整数倍错开（同层不重叠），层与层之间错开 2，
 * 这样上层会压住下层的一部分，遮挡关系才有内容。
 */
function randomBoard(seed, { layers = 2, w = 3, h = 3, density = 0.8, palette = 3 } = {}) {
  const rnd = rngFrom(seed);
  const cards = [];
  for (let L = 0; L < layers; L++) {
    for (let cx = 0; cx < w; cx++) {
      for (let cy = 0; cy < h; cy++) {
        if (rnd() > density) continue;
        cards.push({
          id: `${L}-${cx}-${cy}`,
          x: cx * CARD_SIZE + L * 2,
          y: cy * CARD_SIZE + L * 2,
          layer: L + 1,
          type: 0,
        });
      }
    }
  }
  // 类型必须三个一组，多出来的牌直接砍掉
  while (cards.length % 3 !== 0) cards.pop();
  shuffle(cards, rnd);
  for (let i = 0; i < cards.length; i += 3) {
    const t = 1 + Math.floor(rnd() * palette);
    cards[i].type = cards[i + 1].type = cards[i + 2].type = t;
  }
  const levelData = {};
  for (const c of cards) {
    const k = String(c.layer);
    (levelData[k] ||= []).push({
      id: c.id, type: c.type, rolNum: c.x, rowNum: c.y, layerNum: c.layer,
    });
  }
  return levelData;
}

/**
 * **保证有解**的牌局：先随机生成一个合法的清盘顺序（每步只从当前可点的牌里挑），
 * 再给顺序里连续的三张塞同一类型。
 * 按这个顺序打，卡槽占用量永远 ≤2，不可能爆，所以有解是构造出来的、不需要求解证明。
 */
function solvableBoard(seed, layout, { palette = 0 } = {}) {
  const rnd = rngFrom(seed);
  const cards = flatten(layout);
  const n = cards.length;
  const { blockedBy } = occlusion(cards);

  // 随机拓扑序：每次从「没被压着且没取过」的牌里随机挑一张
  const removed = new Uint8Array(n);
  const order = [];
  for (let step = 0; step < n; step++) {
    const free = [];
    for (let i = 0; i < n; i++) {
      if (removed[i]) continue;
      let blocked = false;
      for (const u of blockedBy[i]) if (!removed[u]) { blocked = true; break; }
      if (!blocked) free.push(i);
    }
    if (!free.length) throw new Error('布局本身不合法：出现死锁');
    const pick = free[Math.floor(rnd() * free.length)];
    removed[pick] = 1;
    order.push(pick);
  }

  // 按顺序切成三条一组，同组同类型
  const typeOf = new Array(n).fill(0);
  let next = 1;
  const types = [];
  for (let i = 0; i < n; i += 3) {
    const t = palette > 0 ? 1 + Math.floor(rnd() * palette) : next++;
    types.push(t);
    for (let k = 0; k < 3 && i + k < n; k++) typeOf[order[i + k]] = t;
  }

  const byLayer = new Map();
  cards.forEach((c, i) => {
    const k = String(c.layer);
    if (!byLayer.has(k)) byLayer.set(k, []);
    byLayer.get(k).push({ ...c, type: typeOf[i] });
  });
  const levelData = {};
  for (const [k, list] of byLayer) {
    levelData[k] = list.map((c) => ({
      id: c.id, type: c.type, rolNum: c.x, rowNum: c.y, layerNum: c.layer,
    }));
  }
  return { levelData, expectIds: order.map((i) => cards[i].id), typeCount: types.length };
}

// ---------------------------------------------------------------- 跑测试

let pass = 0, fail = 0;
const fails = [];
function check(name, cond, detail = '') {
  if (cond) { pass++; return; }
  fail++;
  fails.push(`${name}${detail ? ' :: ' + detail : ''}`);
}

console.log('=== 1. 真实牌面（work/map.json，第 2 关 267 张）===');
const real = JSON.parse(readFileSync(resolve(HERE, '../work/map.json'), 'utf8'));
const realBoard = real.levelData;
{
  const t0 = Date.now();
  const r = solveExhaustive(realBoard, { timeLimitMs: 60000 });
  const ms = Date.now() - t0;
  console.log(`  ok=${r.ok} proved=${r.proved} stopped=${r.stopped || '-'} 节点=${r.nodes} ${ms}ms 最深=${r.progress}/${r.total}`);
  // 大牌局的正确契约不是「必须给出答案」，而是「不许谎报」：
  // 要么解出，要么真穷尽了说无解，要么老实承认没搜完（stopped 非空）。
  check('不许在没搜完的情况下声称无解', r.ok || r.proved || !!r.stopped, `stopped 为空却没解出也没证明`);
  if (r.ok) {
    const v = verifySeq(realBoard, r.ids, SLOT);
    check('真实牌面的解按真实规则合法', v.ok, v.why || `峰值卡槽 ${v.peak} 张`);
    console.log(`  序列复核：${v.ok ? '合法，峰值卡槽 ' + v.peak + ' 张' : '不合法 —— ' + v.why}`);
  } else if (r.proved) {
    console.log('  结论：穷尽了全部走法，确认无解');
    // 参照求解器独立跑一遍，它不需要穷尽，只要能搜到解就一定推翻了「无解」
    const ref = refSolve(realBoard, SLOT, 6_000_000);
    console.log(`  参照 DFS：ok=${ref.ok} 完全穷尽=${ref.exact} 节点=${ref.nodes}`);
    check('参照求解器也没找到解', !ref.ok || !ref.exact, '参照求解器解出来了 → fast.mjs 漏解');
  } else {
    console.log(`  结论：没搜完（${r.stopped}），最多铺到 ${r.progress}/${r.total} —— 不能算「无解」`);
  }
}

console.log('\n=== 2. 放松卡槽上限应当变得有解（单调性）===');
{
  const limits = [8, 9, 10, 12, 20];
  let prev = false;
  for (const lim of limits) {
    const r = solveExhaustive(realBoard, { slotLimit: lim, timeLimitMs: 30000 });
    console.log(`  卡槽上限 ${lim}：ok=${r.ok} proved=${r.proved} 节点=${r.nodes} ${r.ms}ms`);
    if (r.ok) {
      const v = verifySeq(realBoard, r.ids, lim);
      check(`卡槽上限 ${lim} 的解合法`, v.ok, v.why);
      prev = true;
    } else if (prev) {
      check(`卡槽上限 ${lim} 比更小的上限还难，不合逻辑`, false);
    }
  }
  check('放松到 20 格时应当有解', solveExhaustive(realBoard, { slotLimit: 20, timeLimitMs: 30000 }).ok);
}

console.log('\n=== 3. 穷尽搜寻 vs 朴素 DFS（小牌局，60 副随机局）===');
{
  let agree = 0, exactCnt = 0, mismatch = [];
  for (let s = 1; s <= 60; s++) {
    const bd = randomBoard(s * 7919, {
      layers: 2 + (s % 2), w: 3, h: 3, density: 0.75, palette: 3,
    });
    if (!flatten(bd).length) continue;
    const mine = solveExhaustive(bd, { timeLimitMs: 15000 });
    const ref = refSolve(bd, SLOT, 2_000_000);
    if (!ref.exact) continue;              // 参照都没搜完，没法比
    exactCnt++;
    if (mine.ok === ref.ok) { agree++; continue; }
    // 唯一可接受的偏差：fast 说无解、参照说有解 → 漏解（严重）；反之参照漏了
    mismatch.push(`seed=${s * 7919} fast(ok=${mine.ok},proved=${mine.proved}) ref(ok=${ref.ok})`);
    if (ref.ok) {
      const v = verifySeq(bd, mine.ids, SLOT);
      mismatch.push(`   fast 序列是否合法：${v.ok}`);
    }
  }
  console.log(`  可比对 ${exactCnt} 副，结论一致 ${agree} 副`);
  check('fast.mjs 的判定与朴素 DFS 一致', mismatch.length === 0, mismatch.slice(0, 6).join(' | '));
}

console.log('\n=== 4. 保证有解的大牌局（真实布局 267 张，40 副）===');
{
  let solved = 0, total = 0, bad = [];
  for (let s = 1; s <= 40; s++) {
    const { levelData, expectIds } = solvableBoard(s * 104729, realBoard);
    total++;
    const r = solveExhaustive(levelData, { timeLimitMs: 20000 });
    if (!r.ok) {
      bad.push(`seed=${s * 104729} 判成无解（proved=${r.proved} stopped=${r.stopped || '-'} 最深=${r.progress}/${r.total} 节点=${r.nodes}）`);
      continue;
    }
    const v = verifySeq(levelData, r.ids, SLOT);
    if (!v.ok) { bad.push(`seed=${s * 104729} 给了非法序列：${v.why}`); continue; }
    // 构造出来的顺序也必须能打通（证明这副牌确实有解）
    const v2 = verifySeq(levelData, expectIds, SLOT);
    if (!v2.ok) { bad.push(`seed=${s * 104729} 构造顺序本身非法：${v2.why}`); continue; }
    solved++;
  }
  console.log(`  ${solved}/${total} 副有解局都能解出且序列合法`);
  check('有解局不能被判无解', bad.length === 0, bad.slice(0, 3).join(' | '));
}

console.log('\n=== 5. 保证有解的局 → 换成更小卡槽也该有解（不改牌面）===');
{
  let ok = 0, bad = [];
  for (let s = 1; s <= 15; s++) {
    const { levelData } = solvableBoard(s * 31337, realBoard);
    for (const lim of [7, 8, 9]) {
      const r = solveExhaustive(levelData, { slotLimit: lim, timeLimitMs: 15000 });
      if (!r.ok) { bad.push(`seed=${s * 31337} 上限${lim} 判无解`); continue; }
      const v = verifySeq(levelData, r.ids, lim);
      if (!v.ok) { bad.push(`seed=${s * 31337} 上限${lim} 序列非法：${v.why}`); continue; }
      ok++;
    }
  }
  console.log(`  ${ok}/45 组（15 副 × 3 个上限）通过`);
  check('放宽卡槽上限不会把有解变成无解', bad.length === 0, bad.slice(0, 3).join(' | '));
}

console.log('\n=== 6. 空局 / 单组牌 边界 ===');
{
  const e = solveExhaustive({}, {});
  check('空局当作已解完', e.ok === true && e.ids.length === 0);
  const one = { 1: [
    { id: 'a', type: 1, rolNum: 0, rowNum: 0, layerNum: 1 },
    { id: 'b', type: 1, rolNum: 8, rowNum: 0, layerNum: 1 },
    { id: 'c', type: 1, rolNum: 16, rowNum: 0, layerNum: 1 },
  ] };
  const r = solveExhaustive(one, {});
  check('三张同类可解', r.ok && verifySeq(one, r.ids, SLOT).ok);
  const dead = { 1: [
    { id: 'a', type: 1, rolNum: 0, rowNum: 0, layerNum: 1 },
    { id: 'b', type: 2, rolNum: 8, rowNum: 0, layerNum: 1 },
    { id: 'c', type: 3, rolNum: 16, rowNum: 0, layerNum: 1 },
  ] };
  const d = solveExhaustive(dead, {});
  check('三张不同类判无解', !d.ok && d.proved === true);
}

console.log(`\n===== 结果：通过 ${pass} 项，失败 ${fail} 项 =====`);
if (fail) {
  console.log('失败明细：');
  for (const f of fails) console.log('  - ' + f);
  process.exit(1);
}
