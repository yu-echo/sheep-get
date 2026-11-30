/**
 * 离线验证（不碰游戏）：2026-11-24 那批「8 槽能解、7 槽解不出 / 8 槽也过不去」的改动。
 *
 *   node dev/verify-fixes.mjs
 *
 * 验三件事，全部在本地算，不连 CDP、不点游戏：
 *   1. detectSlotInfo —— 多信号冲突时取小、结构信号能压过错误的字段、无信号回落 7
 *   2. 同一份原生解（work/map.json + work/ans-*.json）分别在 8 槽 / 7 槽下重放
 *      （用来反证「7 槽能解 ⇒ 8 槽能解」的逆命题不成立）
 *   3. planOk 的边界：7 槽不许同时握 7 张，8 槽允许
 */
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBoard } from '../pkg/payload/sheepscope/src/board.mjs';
import { verify } from '../pkg/payload/sheepscope/src/verify.mjs';
import { detectSlotInfo, detectSlotCount } from '../game.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

let fail = 0;
const ok = (cond, label, extra = '') => {
  console.log(`${cond ? '  ✓' : '  ✗'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail++;
};

/* ---------------- 1. detectSlotInfo ---------------- */

console.log('\n[1] detectSlotInfo 多信号');

const slots = (n) => Array.from({ length: n }, (_, i) => `slot${i}`);

const cases = [
  {
    label: '字段命中 slotNum=8',
    snap: { lvFields: { slotNum: 8 }, pcFields: {} },
    want: 8,
  },
  {
    label: '字段互斥 slotNum=8 / trayLimit=7 → 取小',
    snap: { lvFields: { slotNum: 8, trayLimit: 7 }, pcFields: {} },
    want: 7,
  },
  {
    label: '结构命中：crushArea 下 8 个 slotN 格位',
    snap: { lvFields: {}, pcFields: {}, slotNodes: [{ name: 'crushArea', n: 8, kids: slots(8) }] },
    want: 8,
  },
  {
    label: '结构 8 格 + 无关字段（someCount=7）→ 认结构，不被无关字段带偏',
    snap: { lvFields: { someCount: 7 }, pcFields: {}, slotNodes: [{ name: 'crushArea', n: 8, kids: slots(8) }] },
    want: 8,
  },
  /* ↓ 本次事故的回归用例。
   * 实机日志：`格数依据：lv.widthNum(模糊)=8`，于是 7 格关按 8 格解，
   * 解出来的每一步都超一格，点第 7 步就弹「槽位已满」。
   * widthNum 是画面宽度参数，永远不该被当成槽位格数。 */
  {
    label: '事故复现：widthNum=8 + 卡槽 7 张且已判负 → 必须回落 7',
    snap: {
      lvFields: { widthNum: 8 },
      pcFields: {},
      cards: Array.from({ length: 7 }, (_, i) => ({ id: `s${i}`, parent: 'crushArea' })),
      gameIsStop: true,
    },
    want: 7,
    fromIncludes: '兜底',
  },
  {
    label: '运行时证据：卡槽 7 张仍未判负 → 8（这是唯一的 8 槽硬证据）',
    snap: {
      lvFields: { widthNum: 8 },
      pcFields: {},
      cards: Array.from({ length: 7 }, (_, i) => ({ id: `s${i}`, parent: 'crushArea' })),
      gameIsStop: false,
    },
    want: 8,
    fromIncludes: '运行时',
  },
  {
    label: '运行时证据反向：卡槽 6 张未判负 → 不能因此认定 8',
    snap: {
      lvFields: {},
      pcFields: {},
      cards: Array.from({ length: 6 }, (_, i) => ({ id: `s${i}`, parent: 'crushArea' })),
      gameIsStop: false,
    },
    want: 7,
    fromIncludes: '兜底',
  },
  {
    label: '只有牌、没有格位命名 → 不把 children.length 当格数',
    snap: { lvFields: {}, pcFields: {}, slotNodes: [{ name: 'crushArea', n: 7, kids: ['card', 'card', 'card'] }] },
    want: 7,
    fromIncludes: '兜底',
  },
  {
    label: '什么信号都没有 → 兜底 7',
    snap: { lvFields: {}, pcFields: {} },
    want: 7,
    fromIncludes: '兜底',
  },
  {
    label: '超出合法区间（slotNum=99）不认',
    snap: { lvFields: { slotNum: 99 }, pcFields: {} },
    want: 7,
    fromIncludes: '兜底',
  },
];

for (const c of cases) {
  const r = detectSlotInfo(c.snap);
  const pass = r.count === c.want && (!c.fromIncludes || r.from.includes(c.fromIncludes));
  ok(pass, c.label, `→ ${r.count}  依据：${r.from}`);
  ok(detectSlotCount(c.snap) === r.count, `  detectSlotCount 与 detectSlotInfo 一致`);
}

/* ---------------- 3. planOk 边界 ---------------- */
/* 内联复刻 autoflow.mjs 的 planOk（它不是 export，脚本没法直接 import）。
 * 下面会拿 verify() 做交叉校验：两边对同一序列结论一致，才算这份复刻没写错。 */
function planOk(onBoard, ids, slotLimit = 7) {
  const N = onBoard.length;
  const idx = new Map(onBoard.map((c, i) => [c.id, i]));
  const blockedBy = onBoard.map((c, i) => {
    const out = [];
    for (let j = 0; j < N; j++) {
      if (j === i) continue;
      const o = onBoard[j];
      if (o.layer > c.layer
        && Math.abs(o.rolNum - c.rolNum) < 8
        && Math.abs(o.rowNum - c.rowNum) < 8) out.push(j);
    }
    return out;
  });
  const gone = new Uint8Array(N);
  const tray = new Map();
  let size = 0;
  for (const id of ids) {
    const i = idx.get(id);
    if (i === undefined || gone[i]) return false;
    for (const u of blockedBy[i]) if (!gone[u]) return false;
    gone[i] = 1;
    const t = onBoard[i].type;
    const n = (tray.get(t) || 0) + 1;
    if (n === 3) { tray.delete(t); size -= 2; } else { tray.set(t, n); size += 1; }
    if (size >= slotLimit) return false;
  }
  return gone.every((x) => x === 1);
}

console.log('\n[3] planOk 边界：7 槽 vs 8 槽');

/* 12 张、4 种类型各 3 张，同一层、间距 8 横排（互不遮挡）。
 *
 * 序列刻意做成「峰值正好 7 张」：
 *   t1×2, t2×2, t3×2 → 槽 6
 *   t4×1              → 槽 7   ← 此刻 7 张、无三消，7 槽关到这里就该判负
 *   t1×1 → 消 → 槽 5；t2×1 → 槽 3；t3×1 → 槽 1；t4×2 → 清空
 *
 * 这就是「7 槽关里必须同时握 7 张」的最小反例：
 * 7 槽下不合法、8 槽下合法，正好用来卡住两边语义。 */
const flat = [];
const groups = new Map();
let fid = 0;
for (let t = 1; t <= 4; t++) {
  groups.set(t, []);
  for (let k = 0; k < 3; k++) {
    const c = { id: `f${fid}`, type: t, rolNum: (fid % 12) * 8, rowNum: Math.floor(fid / 12) * 8, layerNum: 1 };
    flat.push(c);
    groups.get(t).push(c.id);
    fid++;
  }
}
const g = (t, i) => groups.get(t)[i];
const peak7 = [g(1, 0), g(1, 1), g(2, 0), g(2, 1), g(3, 0), g(3, 1), g(4, 0), g(1, 2), g(2, 2), g(3, 2), g(4, 1), g(4, 2)];

const flatBoard = buildBoard({ 1: flat });
const peak7Idx = peak7.map((id) => flat.findIndex((c) => c.id === id));
const vPeak8 = verify(flatBoard, peak7Idx, { slotLimit: 8 });
const vPeak7 = verify(flatBoard, peak7Idx, { slotLimit: 7 });

ok(planOk(flat, peak7, 7) === false, '7 槽：一路握到 7 张 → 判负（planOk=false）');
ok(planOk(flat, peak7, 8) === true, '8 槽：同样一路握到 7 张 → 合法（planOk=true）');
ok(vPeak7.ok === false && vPeak7.peakSlot === 7, '交叉校验：verify 在 7 槽下判不合法', `峰值 ${vPeak7.peakSlot}`);
/* 8 槽下瞬时峰值会是 8：第 8 张牌先入槽、再触发三消，验完才回落到 5。
 * 判负看的是「消完之后还满不满」，所以这里合法 —— 这也说明
 * peakSlot 记的是「含即将被消掉的那张」，不能拿它直接跟格数比。 */
ok(vPeak8.ok === true && vPeak8.peakSlot === 8, '交叉校验：verify 在 8 槽下判合法', `峰值 ${vPeak8.peakSlot}`);
ok(planOk(flat, peak7, 7) === vPeak7.ok && planOk(flat, peak7, 8) === vPeak8.ok,
  'planOk 与 verify 在 7/8 槽下结论一致（内联复刻没抄错）');

/* 全部 12 张按 type 成组点 → 槽位峰值 1，两个格数都该合法 */
const byType = [...flat].sort((a, b) => a.type - b.type).map((c) => c.id);
ok(planOk(flat, byType, 7) === true, '整盘按类型成组消 → 7 槽合法');
ok(verify(flatBoard, byType.map((id) => flat.findIndex((c) => c.id === id)), { slotLimit: 7 }).ok === true,
  '交叉校验：verify 也认为合法');

/* ---------------- 2. 真实牌局：原生解按 7/8 槽重放 ---------------- */

console.log('\n[2] 真实牌局重放（work/map.json + 一批原生解）');

const mapPath = resolve(HERE, '../work/map.json');
let map;
try {
  map = JSON.parse(readFileSync(mapPath, 'utf8'));
} catch (e) {
  console.log(`  ! 读不到 map.json（${e.message}），跳过第 2 项`);
  process.exit(fail ? 1 : 0);
}

const levelData = map.levelData;
let total = 0;
for (const k in levelData) total += levelData[k].length;
const bb = buildBoard(levelData);
const idxOf = new Map(bb.cards.map((c, i) => [c.id, i]));
console.log(`  牌面 ${total} 张 · ${Object.keys(levelData).length} 层`);

/* 扫 work/ 下所有完整解。之前只盯一份 ans-s1997_0.json 会踩坑 ——
 * 那是早期按 trayLimit=8 跑出来的假解，峰值到 8，连 8 槽都过不了。
 * 按「赛选一遍、看分布」的方式才靠得住。 */
const workDir = resolve(HERE, '../work');
const ansFiles = readdirSync(workDir)
  .filter((f) => /^ans-.+\.json$/.test(f) && !/progress|best|checkpoint|frontier/.test(f))
  .sort();

const both7 = [], only8 = [], dead = [];
let scanned = 0;
for (const f of ansFiles) {
  let seq;
  try { seq = JSON.parse(readFileSync(resolve(workDir, f), 'utf8')).sequence || []; } catch { continue; }
  if (!seq.length) continue;
  const acts = seq.map((id) => idxOf.get(String(id)));
  if (acts.some((x) => x === undefined)) continue;
  scanned++;
  const v8 = verify(bb, acts, { slotLimit: 8 });
  const v7 = verify(bb, acts, { slotLimit: 7 });
  const item = { f, steps: seq.length, peak: v8.peakSlot, v7 };
  if (!v8.ok) dead.push(item);
  else if (v7.ok) both7.push(item);
  else only8.push(item);
}

console.log(`  扫到 ${scanned} 份完整解：`);
console.log(`    8 槽也过不了（早期 trayLimit 传错时的假解）  ${dead.length} 份`);
console.log(`    8 槽合法但 7 槽爆                        ${only8.length} 份`);
console.log(`    7 槽也合法                               ${both7.length} 份`);

const sample = only8.sort((a, b) => b.peak - a.peak)[0];
if (sample) {
  console.log(`  取峰值最大的那份做逐项复核：${sample.f} · ${sample.steps} 步 · 峰值 ${sample.peak}/8`);
  ok(true, '存在「8 槽合法、7 槽爆」的解 —— 8 槽可解 ≠ 7 槽可解，逆命题不成立');
  ok(sample.peak === 8, '它的峰值确实是 8（必须握满 7 张才能继续，第 8 张会爆 7 槽）', `峰值 ${sample.peak}`);
  ok(sample.v7.problems.length > 0, '7 槽重放给出了明确的爆槽位置', sample.v7.problems[0] || '');

  // planOk 与 verify 对齐（把 board 的字段映射回 autoflow 的 onBoard 形状）
  const onBoard = bb.cards.map((c) => ({ id: c.id, type: c.type, layer: c.layer, rolNum: c.x, rowNum: c.y }));
  const seq = JSON.parse(readFileSync(resolve(workDir, sample.f), 'utf8')).sequence.map(String);
  ok(planOk(onBoard, seq, 8) === true, 'planOk(8) 认可这份解');
  ok(planOk(onBoard, seq, 7) === false, 'planOk(7) 拒绝这份解');
} else {
  console.log('  ! 这批解里没有「8 槽合法、7 槽爆」的样本，第 2 项的结论只能算部分验证');
}
if (dead.length) {
  console.log(`  提示：${dead.length} 份假解的峰值到 8，正是 trayLimit 写成 8 那段时间的产物 ——`);
  console.log('        它们能通过「id 都在牌面上」的初筛，只有卡槽复核才拦得住。');
}

/* ---------------- 汇总 ---------------- */

console.log(`\n${fail === 0 ? '全部通过 ✓' : `${fail} 项不符 ✗`}`);
process.exit(fail ? 1 : 0);
