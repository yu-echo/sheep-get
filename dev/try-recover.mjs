/* 试探恢复：直接调 parentComp.resetLevel，看能不能把卡死的局面救回可玩。
 * 只动游戏自身的「重开本关」，不发触摸。用法：node dev/try-recover.mjs
 */
import { connect, findGameContext, evalIn, snapshot, partition, sleep } from '../game.mjs';

const { rpc, close } = await connect();
const ctx = await findGameContext(rpc, { timeoutMs: 5000, attMs: 400 });

const before = await snapshot(rpc, ctx);
const pb = partition(before);
console.log('before:', JSON.stringify({
  levelKey: before.levelKey, isGameOver: before.isGameOver, gameIsWin: before.gameIsWin,
  restCount: before.restCount, totalCount: before.totalCount,
  board: pb.onBoard.length, slot: pb.inSlot.length,
}));

const r = await evalIn(rpc, ctx, `(function(){
  var scene=cc.director.getScene(), stack=[scene], board=null, guard=0;
  while(stack.length && guard++<40000){
    var n=stack.pop(), cs=n._components||[];
    for(var i=0;i<cs.length;i++){var c=cs[i]; if(c&&c.nowLevelData&&c.nowLevelBlockObj!==undefined){board=c;break;}}
    if(board) break;
    var k=n.children||[]; for(var j=0;j<k.length;j++) stack.push(k[j]);
  }
  if(!board) return {error:'no board'};
  var pc=board.parentComp;
  var info={playLevelNum:pc.playLevelNum, typeofReset:typeof pc.resetLevel,
            hasPlayLevel:typeof pc.playLevel, levelKey:board.nowLevelData.levelKey};
  try { pc.resetLevel(pc.playLevelNum); info.called='resetLevel('+pc.playLevelNum+')'; }
  catch(e){ info.err=String(e.message||e); }
  return info;
})()`, 15000);
console.log('call:', JSON.stringify(r));

await sleep(3000);
const after = await snapshot(rpc, ctx).catch((e) => ({ error: e.message }));
if (after.error) { console.log('after error:', after.error); }
else {
  const pa = partition(after);
  console.log('after:', JSON.stringify({
    levelKey: after.levelKey, isGameOver: after.isGameOver, gameIsWin: after.gameIsWin,
    restCount: after.restCount, totalCount: after.totalCount,
    board: pa.onBoard.length, slot: pa.inSlot.length,
    light: pa.onBoard.filter((c) => c.light).length,
  }));
}
close();
