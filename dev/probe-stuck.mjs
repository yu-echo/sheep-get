/* 只读探针：把当前卡死状态的现场扒出来（不发任何触摸，只做 evaluate）。
 * 用法：node dev/probe-stuck.mjs
 */
import { connect, findGameContext, evalIn, snapshot, partition } from '../game.mjs';

const { rpc, close } = await connect();
const ctx = await findGameContext(rpc, { timeoutMs: 5000, attMs: 400 });

const st = await evalIn(rpc, ctx, `(function(){
  var scene=cc.director.getScene(), stack=[scene], board=null, guard=0;
  while(stack.length && guard++<40000){
    var n=stack.pop(), cs=n._components||[];
    for(var i=0;i<cs.length;i++){var c=cs[i]; if(c&&c.nowLevelData&&c.nowLevelBlockObj!==undefined){board=c;break;}}
    if(board) break;
    var k=n.children||[]; for(var j=0;j<k.length;j++) stack.push(k[j]);
  }
  if(!board) return {err:'no board'};
  var pc=board.parentComp;
  var keys={};
  for(var k in pc){ if(k.charAt(0)==='_') continue;
    var v=pc[k]; var t=typeof v;
    if(t==='number'||t==='boolean'||t==='string'){ if(String(v).length<40) keys[k]=v; }
  }
  var lv={};
  for(var k2 in board.nowLevelData){ var v2=board.nowLevelData[k2]; var t2=typeof v2;
    if(t2==='number'||t2==='boolean'||t2==='string'){ if(String(v2).length<40) lv[k2]=v2; } }
  return {levelKey: board.nowLevelData.levelKey, pcFields:keys, lvFields:lv,
          playLevelNum: pc.playLevelNum, curLevel: pc.curLevel,
          countdown: pc.countdown, restCount: pc.restCount, totalCount: pc.totalCount};
})()`, 8000);

const snap = await snapshot(rpc, ctx);
const p = partition(snap);

/* 枚举场景里所有 active 的节点 + 组件方法名，专挑弹窗/按钮类的 */
const nodes = await evalIn(rpc, ctx, `(function(){
  var scene=cc.director.getScene(), st=[scene], out=[], g=0;
  while(st.length && g++<60000){
    var n=st.pop();
    var nm=String(n.name||'');
    var cs=n._components||[], methods=[], texts=[];
    for(var i=0;i<cs.length;i++){
      var c=cs[i]; if(!c) continue;
      if(typeof c.string==='string' && c.string.length) texts.push(c.string.slice(0,20));
      if(c.node===n){
        for(var k in c){ try{ if(typeof c[k]==='function') methods.push(k); }catch(e){} }
      }
    }
    if(n.activeInHierarchy && (methods.length||texts.length) && out.length<400){
      var wp=n.convertToWorldSpaceAR(cc.v2(0,0));
      out.push({name:nm, active:n.activeInHierarchy, w:n.width, h:n.height,
                wx:Math.round(wp.x), wy:Math.round(wp.y),
                txt:texts.join('|').slice(0,40),
                m:methods.filter(function(x){return /cb|Call|Func|close|Close|click|Click|skip|Skip|back|Back|next|Next|restart|Restart|give|Give|no|No|mask|Mask|handle|Handle/.test(x);}).slice(0,10)});
    }
    var ch=n.children||[]; for(var j=0;j<ch.length;j++) st.push(ch[j]);
  }
  return out;
})()`, 15000);

const dump = {
  state: st,
  counts: { onBoard: p.onBoard.length, inSlot: p.inSlot.length, inMoveOut: p.inMoveOut.length },
  flags: { isGameOver: snap.isGameOver, gameIsWin: snap.gameIsWin, gameIsStop: snap.gameIsStop,
           restCount: snap.restCount, totalCount: snap.totalCount, levelKey: snap.levelKey },
  nodes: nodes,
};
console.log(JSON.stringify(dump, null, 1));
close();
