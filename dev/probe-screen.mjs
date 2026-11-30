/* 只读探针：把「当前这一屏」的结构全扒出来（不点任何东西，只做 evaluate）。
 *
 * 用法：
 *   node dev/probe-screen.mjs            # 打印摘要 + 存 work/screen-<时间>.json
 *   node dev/probe-screen.mjs --all      # 连没有文字、不是按钮的节点也打
 *   node dev/probe-screen.mjs --grep=奖  # 只看名字/文字里带某个词的
 *
 * 用途：大世界「通关后获得」那种事，光截图看不出节点叫什么、按钮叫什么。
 * 站到那一屏上跑一下，就知道这块礼物在代码里是哪个节点、带哪些字段。
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect, findGameContext, dumpScreen, boardStatus } from '../game.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const ALL = args.includes('--all');
const GREP = (args.find((a) => a.startsWith('--grep=')) || '').split('=').slice(1).join('=');

let rpc = null, close = () => {};
let ctx;
try {
  const c = await connect();
  rpc = c.rpc;
  close = c.close;
  ctx = await findGameContext(rpc, { timeoutMs: 8000, attMs: 500 });
} catch (e) {
  console.error('❌ ' + e.message);
  process.exit(1);
}

const d = await dumpScreen(rpc, ctx);
const dir = resolve(HERE, 'work');
mkdirSync(dir, { recursive: true });
const f = resolve(dir, `screen-${Date.now()}.json`);
writeFileSync(f, JSON.stringify(d, null, 2));

const bs = await boardStatus(rpc, ctx).catch(() => null);

console.log(`场景：${d.scene}    active 节点 ${d.total} 个，有内容 ${d.shown} 个`);
console.log(`牌局：${bs ? `在局内（亮牌 ${bs.light}/${bs.blocks}）` : '不在牌局（地图或主界面）'}`);
console.log(`存档：${f}\n`);

let rows = d.nodes || [];
if (GREP) rows = rows.filter((x) => (x.name + ' ' + x.text).includes(GREP));
if (!ALL) rows = rows.filter((x) => x.text || x.btn || Object.keys(x.fields || {}).length);

const byName = new Map();
for (const x of rows) {
  const k = x.name;
  if (!byName.has(k)) byName.set(k, []);
  byName.get(k).push(x);
}

for (const [name, list] of byName) {
  console.log(`── ${name}  ×${list.length}`);
  for (const x of list.slice(0, 4)) {
    const tag = x.btn ? ' [按钮]' : '';
    const t = x.text ? `「${x.text}」` : '';
    const fl = Object.keys(x.fields || {}).length ? '  ' + JSON.stringify(x.fields) : '';
    console.log(`   ${x.path}${tag}${t}${fl}`);
  }
  if (list.length > 4) console.log(`   …还有 ${list.length - 4} 个`);
}

close();
