import { connect, findGameContext, snapshot, partition, newChallenge } from '../game.mjs';
const { rpc, close } = await connect();
const ctx = await findGameContext(rpc, { timeoutMs: 6000, attMs: 600 });
try {
  const ni = await newChallenge(rpc, ctx, { dx: 0, dy: 0 }, (m) => console.log('  ' + m));
  console.log('newChallenge ok:', ni);
} catch (e) {
  console.log('newChallenge 失败:', e.message);
}
await new Promise((r) => setTimeout(r, 1500));
const s = await snapshot(rpc, ctx).catch(() => null);
if (s) {
  const p = partition(s);
  console.log(`after: level=${s.levelKey} isGameOver=${s.isGameOver} win=${s.gameIsWin} 棋盘=${p.onBoard.length} 卡槽=${p.inSlot.length}`);
}
close();
