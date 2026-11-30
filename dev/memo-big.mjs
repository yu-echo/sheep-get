/**
 * 严格规则下，把记忆表开大试试能不能越过 156 那道墙。
 *
 * 背景：fast.mjs 默认 MEMO_LIMIT=3M，267 张的局 10 秒就撑满，之后全是「已试过」的剪枝，
 * 所以「最深 156」很可能是表撑满的产物而不是牌面的极限。
 * 这里把表放到 2000 万条（内存吃 ~1GB），时间给 3 分钟，看还停在 156 不。
 *
 * 跑法：cd dev && node memo-big.mjs board-live.json [条数] [秒]
 */
import { readFileSync } from 'node:fs';
import { solveExhaustive } from '../../sheepscope/src/fast.mjs';

const file = process.argv[2] || 'board-live.json';
const memo = Number(process.argv[3] || 20_000_000);
const secs = Number(process.argv[4] || 180);
const maxNodes = Number(process.argv[5] || 300_000_000);
const { levelData } = JSON.parse(readFileSync(file, 'utf8'));

let n = 0;
for (const k of Object.keys(levelData)) n += levelData[k].length;
const before = process.memoryUsage().rss / 1048576;
const t0 = Date.now();
const r = solveExhaustive(levelData, {
  timeLimitMs: secs * 1000,
  memoLimit: memo,
  maxNodes,
  onProgress: (q) => process.stdout.write(`\r  ${((Date.now() - t0) / 1000).toFixed(0)}s 最深 ${q.progress}/${n}   `),
});
const after = process.memoryUsage().rss / 1048576;
console.log('');
console.log(`牌局 ${file}（${n} 张）· 记忆表上限 ${memo} · 时间上限 ${secs}s · 节点上限 ${maxNodes}`);
console.log(`结果：${r.ok ? '✓ 解出 ' + r.ids.length + ' 步' : (r.proved ? '已穷尽：无解' : '没走完，最深 ' + r.progress)}`);
console.log(`节点 ${r.nodes} · 用时 ${(r.ms / 1000).toFixed(1)}s · stopped=${r.stopped || 'proved'} · 内存 ${before.toFixed(0)}→${after.toFixed(0)} MB`);
