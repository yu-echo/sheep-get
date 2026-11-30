/**
 * 把 scan.py 抓到的最新牌局求解，并把结果写回同一个 json（回放页可直接播）。
 *
 * 用法:
 *   node solve-live.mjs [live.json] [--time=60000] [--props=remove:1] [--print=steps]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBoard } from '../sheepscope/src/board.mjs';
import { solve } from '../sheepscope/src/solver.mjs';
import { verify } from '../sheepscope/src/verify.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const file = resolve(HERE, '../sheepscope/web/data/live.json');
const opt = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=').slice(1).join('=') : fallback;
};

const timeLimitMs = Number(opt('time', 60000));
const propSpec = opt('props', '');
const props = { remove: 0 };
for (const part of String(propSpec).split(',')) {
  const [k, v] = part.split(':');
  if (k === 'remove') props.remove = Number(v ?? 1);
}

const raw = JSON.parse(readFileSync(file, 'utf8'));
const levelData = raw.levelData || raw;
const board = buildBoard(levelData);
const cards = board.cards;

console.log(`牌数 ${cards.length}  层数 ${new Set(cards.map((c) => c.layer)).size}  类型 ${board.typeCount.size}  移出 x${props.remove}`);

const t0 = Date.now();
const result = solve(board, { timeLimitMs, props, propFirstShare: 0.5 });
const ms = Date.now() - t0;
const check = verify(board, result.picks);

const ops = result.picks.map((p) =>
  typeof p === 'number'
    ? { a: 'pick', id: cards[p].id, index: p, type: cards[p].type }
    : { a: 'remove', ids: p.remove.map((i) => cards[i].id), indexes: p.remove },
);

console.log(`结果: ${result.ok ? '找到通关解' : '未找到完整解'}  用时 ${(ms / 1000).toFixed(1)}s  节点 ${result.nodes}`);
console.log(`校验: ${check.ok ? '通过（逐步重放合法，卡槽全程未满）' : '失败 -> ' + check.problems.join(' | ')}`);
if (!result.ok) {
  const done = cards.length - check.remaining;
  console.log(`进度 ${done}/${cards.length}（消除 ${check.clears}/${cards.length / 3} 组），卡槽峰值 ${check.peakSlot}`);
  console.log('这局多半本身无解 —— 回游戏重开一局，再跑一次本工具。');
}

raw.operations = ops;
raw.solveStats = { ms, nodes: result.nodes, steps: ops.length, ok: !!result.ok, verified: check.ok, propsUsed: result.propsUsed ?? props.remove };
raw.solvedAt = new Date().toISOString();
// 页面展示用的元信息（viewer 只吃 levelData + operations，这些是给顶栏数字用的）
raw.layers = Object.keys(levelData).sort((a, b) => Number(a) - Number(b));
raw.cardCount = cards.length;
raw.levelKey = raw.levelKey ?? 'live';
raw.title = raw.title || `本机内存读取 · ${cards.length} 张 / ${raw.layers.length} 层`;
writeFileSync(file, JSON.stringify(raw, null, 1), 'utf8');
console.log(`已写回 ${file}`);

if (result.ok && opt('print', '') === 'steps') {
  console.log('');
  let slot = [];
  let step = 0;
  for (const p of result.picks) {
    step++;
    if (typeof p === 'object') {
      console.log(`#${String(step).padStart(3)}  ★ 使用「移出」：${p.remove.map((i) => cards[i].id).join(', ')}`);
      for (const idx of p.remove) {
        const k = slot.indexOf(idx);
        if (k >= 0) slot.splice(k, 1);
      }
      continue;
    }
    const c = cards[p];
    slot.push(p);
    let note = '';
    if (slot.filter((s) => cards[s].type === c.type).length === 3) {
      note = '  <- 三连消除';
      for (let k = slot.length - 1; k >= 0; k--) {
        if (cards[slot[k]].type === c.type) slot.splice(k, 1);
      }
    }
    console.log(`#${String(step).padStart(3)}  点 ${c.id.padEnd(14)} 层${String(c.layer).padStart(3)}  卡槽[${slot.map((s) => cards[s].type).join(',')}]${note}`);
  }
}
process.exit(result.ok && check.ok ? 0 : 2);
