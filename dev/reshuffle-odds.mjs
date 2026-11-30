/**
 * 实验：同一套 267 张布局，只换「类型分配」，有多少比例在 7 格下能赢？
 *
 * 这决定了「打不过就换牌」到底是不是有效策略：
 *   比例高 → 换牌有用，多换几次总能撞到能赢的
 *   比例极低 → 换牌是白换，得换思路（用道具 / 换关卡）
 *
 *   node dev/reshuffle-odds.mjs [每种时限秒] [样本数]
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { solveExhaustive } from '../pkg/payload/sheepscope/src/fast.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SECS = Number(process.argv[2] || 2);
const SAMPLES = Number(process.argv[3] || 40);
const SLOT = 7;

const raw = JSON.parse(readFileSync(resolve(HERE, '../work/map.json'), 'utf8'));

// 原样取出全部槽位（位置 + 层号），类型待会重排
const slots = [];
for (const key of Object.keys(raw.levelData).sort((a, b) => Number(a) - Number(b))) {
  for (const c of raw.levelData[key]) {
    slots.push({
      id: c.id,
      type: Number(c.type),
      rolNum: Number(c.rolNum),
      rowNum: Number(c.rowNum),
      layerNum: c.layerNum !== undefined ? Number(c.layerNum) : Number(key),
    });
  }
}
const N = slots.length;

/** 把现有类型整体重排（保持每种类型仍出现 3 的倍数次，总和不变）。 */
function reshuffle(seed) {
  let s = seed >>> 0;
  const rnd = () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
  const types = slots.map((c) => c.type);
  for (let i = types.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [types[i], types[j]] = [types[j], types[i]];
  }
  const levelData = {};
  slots.forEach((c, i) => {
    const k = String(c.layerNum);
    (levelData[k] ||= []).push({ ...c, type: types[i] });
  });
  return levelData;
}

console.log(`布局固定 ${N} 张，只重排类型；卡槽上限 ${SLOT}，每种时限 ${SECS}s，样本 ${SAMPLES}\n`);

let win = 0, deepSum = 0, deepMax = 0;
const rows = [];
for (let k = 1; k <= SAMPLES; k++) {
  const bd = reshuffle(k * 2654435761);
  const t0 = Date.now();
  const r = solveExhaustive(bd, { timeLimitMs: SECS * 1000, maxNodes: 40_000_000 });
  const ms = Date.now() - t0;
  if (r.ok) win++;
  deepSum += r.progress;
  if (r.progress > deepMax) deepMax = r.progress;
  rows.push(`  #${String(k).padStart(2)} ${r.ok ? '解出 ✓' : `最深 ${r.progress}/${N}`}  ${r.nodes} 节点  ${ms}ms`);
  if (k <= 12 || r.ok) console.log(rows[rows.length - 1]);
}

console.log('');
console.log(`可解比例：${win}/${SAMPLES} = ${((win / SAMPLES) * 100).toFixed(0)}%`);
console.log(`平均最深：${(deepSum / SAMPLES).toFixed(0)}/${N}，最好 ${deepMax}/${N}`);
console.log('');
if (win / SAMPLES >= 0.3) {
  console.log('结论：换牌是有效策略 —— 平均换几次就能撞到能赢的牌。');
} else if (win > 0) {
  console.log('结论：换牌有用但概率偏低，需要较多次尝试；建议每次快速判定，别死磕一副。');
} else {
  console.log('结论：这套布局配随机类型几乎都赢不了 —— 换牌意义有限，得考虑用道具或换关卡。');
}
