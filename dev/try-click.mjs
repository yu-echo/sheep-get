/* 决定性测试：当前这个「isGameOver=true、restCount=0」的局面，点一张亮牌还收不收？
 * 收 → 说明卡死的只是状态位，棋盘还能打；不收 → 至少把「点了没反应」坐实。
 * 用法：node dev/try-click.mjs
 */
import { connect, findGameContext, snapshot, partition, clickCard, calibrate, sleep } from '../game.mjs';

const { rpc, close } = await connect();
const ctx = await findGameContext(rpc, { timeoutMs: 5000, attMs: 400 });
const offset = await calibrate(rpc, ctx);

const s0 = await snapshot(rpc, ctx);
const p0 = partition(s0);
const light = p0.onBoard.filter((c) => c.light);
console.log('点之前:', JSON.stringify({
  board: p0.onBoard.length, slot: p0.inSlot.length, light: light.length,
  isGameOver: s0.isGameOver, restCount: s0.restCount,
}));
if (!light.length) { console.log('没有亮牌，没法测'); close(); process.exit(0); }

const card = light[0];
console.log('点这张:', JSON.stringify({ id: card.id, type: card.type, layer: card.layer, wx: card.wx, wy: card.wy }));
await clickCard(rpc, s0, card, offset);
await sleep(900);

const s1 = await snapshot(rpc, ctx);
const p1 = partition(s1);
const after = s1.cards.find((c) => c.id === card.id);
console.log('点之后:', JSON.stringify({
  board: p1.onBoard.length, slot: p1.inSlot.length,
  isGameOver: s1.isGameOver, restCount: s1.restCount,
  cardParent: after ? after.parent : '(不存在了)',
}));
console.log(after && after.parent === 'crushArea' ? '✓ 点击有效，棋盘还能打' : '✗ 点击无效');
close();
