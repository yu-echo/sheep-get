import { connect, findGameContext, snapshot, partition, skipTransition, clearPopups } from '../game.mjs';
const { rpc, close } = await connect();
const ctx = await findGameContext(rpc, { timeoutMs: 6000, attMs: 600 });
for (let i = 1; i <= 6; i++) {
  const s = await snapshot(rpc, ctx).catch(() => null);
  if (!s) { console.log(`#${i} 快照失败`); continue; }
  const p = partition(s);
  console.log(`#${i} level=${s.levelKey} over=${s.isGameOver} win=${s.gameIsWin} stop=${s.gameIsStop} 棋盘=${p.onBoard.length} 卡槽=${p.inSlot.length}`);
  if (!s.isGameOver && p.onBoard.length) { console.log('→ 已恢复正常对局，不需要再点'); break; }
  await skipTransition(rpc, ctx, { dx: 0, dy: 0 }, (m) => console.log('    ' + m));
  await clearPopups(rpc, ctx, { dx: 0, dy: 0 }, (m) => console.log('    ' + m));
  await new Promise((r) => setTimeout(r, 900));
}
close();
