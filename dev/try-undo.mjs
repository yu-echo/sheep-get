/* 把刚才测试点进卡槽的那一张撤回来（点「撤回」道具），让棋盘回到空槽状态。 */
import { connect, findGameContext, snapshot, partition, callNodeMethod, sleep } from '../game.mjs';

const { rpc, close } = await connect();
const ctx = await findGameContext(rpc, { timeoutMs: 5000, attMs: 400 });

const before = await snapshot(rpc, ctx);
const pb = partition(before);
console.log('撤回前:', JSON.stringify({ board: pb.onBoard.length, slot: pb.inSlot.length }));

for (const [node, m] of [['cancelBtn', 'callBack'], ['propBtn', 'callBack']]) {
  const r = await callNodeMethod(rpc, ctx, node, m);
  console.log(node + '.' + m + ' ->', JSON.stringify(r));
  await sleep(900);
  const s = await snapshot(rpc, ctx);
  const p = partition(s);
  console.log('  现在:', JSON.stringify({ board: p.onBoard.length, slot: p.inSlot.length }));
  if (!p.inSlot.length) break;
}
close();
