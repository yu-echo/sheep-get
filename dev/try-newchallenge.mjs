/**
 * 实跑 newChallenge：清弹窗 → 设置 → 放弃挑战 → 再次挑战。
 *
 *   cd pkg/payload/app && node try-newchallenge.mjs
 */
import { connect, findGameContext, calibrate, newChallenge, snapshot, partition } from './game.mjs';

const { rpc, close } = await connect();
const ctx = await findGameContext(rpc, { timeoutMs: 20000, attMs: 800 });
const offset = await calibrate(rpc, ctx);
console.log(`ctx=${ctx} 偏移=${offset.dy.toFixed(0)}`);

const s0 = await snapshot(rpc, ctx);
const p0 = partition(s0);
console.log(`进去之前：第 ${s0.levelKey || '?'} 关，棋盘 ${p0.onBoard.length} 张，卡槽 ${p0.inSlot.length} 张`);

const t0 = Date.now();
try {
  const r = await newChallenge(rpc, ctx, offset, (m) => console.log('   ' + m));
  console.log(`\n换局成功（${((Date.now() - t0) / 1000).toFixed(1)}s）：第 ${r.levelKey} 关，摆出 ${r.blocks} 张`);
} catch (e) {
  console.log(`\n换局失败（${((Date.now() - t0) / 1000).toFixed(1)}s）: ${e.message}`);
}

close();
