/**
 * 验证「换一局」真能换到新牌：比换局前后的牌面指纹。
 *
 *   node probe/test-newchallenge.mjs
 */
import { createHash } from 'node:crypto';
import {
  connect, findGameContext, snapshot, partition, calibrate, newChallenge, sleep,
} from '../game.mjs';

const fp = (snap) => {
  const onBoard = partition(snap).onBoard;
  const sig = onBoard.slice()
    .sort((a, b) => a.layer - b.layer || a.rolNum - b.rolNum || a.rowNum - b.rowNum)
    .map((c) => `${c.layer}:${c.rolNum}:${c.rowNum}:${c.type}`)
    .join(',');
  return { hash: createHash('sha256').update(sig).digest('hex').slice(0, 12), n: onBoard.length };
};

const { rpc, close } = await connect();
const ctx = await findGameContext(rpc);
const offset = await calibrate(rpc, ctx);

let before = { n: 0, hash: '-' };
try { before = fp(await snapshot(rpc, ctx)); } catch { console.log('换局前：不在牌局里'); }
if (before.n) console.log(`换局前：${before.n} 张，指纹 ${before.hash}`);

const t0 = Date.now();
const info = await newChallenge(rpc, ctx, offset, (m) => console.log('  · ' + m));
console.log(`换局完成，用时 ${((Date.now() - t0) / 1000).toFixed(1)}s → levelKey=${info.levelKey} 摆出 ${info.blocks} 张`);

await sleep(1500);
const after = fp(await snapshot(rpc, ctx));
console.log(`换局后：${after.n} 张，指纹 ${after.hash}`);
console.log(before.hash === after.hash ? '❌ 牌面一模一样，换局没生效' : '✅ 牌面不同，是真换了一局');

close();
