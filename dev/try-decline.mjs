import { connect, findGameContext, snapshot, partition, skipTransition, clickAny, findNodes } from '../game.mjs';
const { rpc, close } = await connect();
const ctx = await findGameContext(rpc, { timeoutMs: 6000, attMs: 600 });

// 先让弹窗出来
await skipTransition(rpc, ctx, { dx: 0, dy: 0 }, (m) => console.log('  ' + m));
await new Promise((r) => setTimeout(r, 800));

const hits = await findNodes(rpc, ctx, { text: '不，谢谢' });
console.log('找到「不，谢谢」节点:', JSON.stringify(hits.map((h) => ({ n: h.name, listener: !!h.listener, wx: Math.round(h.wx), wy: Math.round(h.wy) }))));

const t = await clickAny(rpc, ctx, { dx: 0, dy: 0 }, [{ text: '不，谢谢' }, { text: '不,谢谢' }], { settleMs: 1600 });
console.log('点击结果:', t ? t.name : '没点到');

for (let i = 0; i < 5; i++) {
  const s = await snapshot(rpc, ctx).catch(() => null);
  if (!s) continue;
  const p = partition(s);
  console.log(`  #${i} level=${s.levelKey} over=${s.isGameOver} win=${s.gameIsWin} 棋盘=${p.onBoard.length} 卡槽=${p.inSlot.length}`);
  if (!s.isGameOver && p.onBoard.length) { console.log('→ 已恢复对局'); break; }
  await skipTransition(rpc, ctx, { dx: 0, dy: 0 }, () => {});
  await new Promise((r) => setTimeout(r, 900));
}
close();
