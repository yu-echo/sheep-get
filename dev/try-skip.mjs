/** 就地验证 skipTransition：点一下过场，看 isGameOver 会不会清掉。用完即弃。 */
import { connect, findGameContext, snapshot, partition, skipTransition } from '../game.mjs';

const { rpc, close } = await connect();
const ctx = await findGameContext(rpc, { timeoutMs: 6000, attMs: 600 });
console.log('context =', ctx);

const before = await snapshot(rpc, ctx);
const pb = partition(before);
console.log(`before: isGameOver=${before.isGameOver} gameIsStop=${before.gameIsStop} 棋盘=${pb.onBoard.length} 卡槽=${pb.inSlot.length}`);

await skipTransition(rpc, ctx, { dx: 0, dy: 0 }, (m) => console.log('  ' + m));
await new Promise((r) => setTimeout(r, 1500));

const after = await snapshot(rpc, ctx);
const pa = partition(after);
console.log(`after : isGameOver=${after.isGameOver} gameIsStop=${after.gameIsStop} 棋盘=${pa.onBoard.length} 卡槽=${pa.inSlot.length}`);
close();
