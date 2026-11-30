/**
 * 把当前场景里「可点」的节点全部列出来：名字、自身/子节点的文字、世界坐标。
 *
 *   node probe/ui-dump.mjs            # 只列有触摸监听的
 *   node probe/ui-dump.mjs --all      # 连无监听的也列（看层级用）
 */
import { connect, findGameContext, evalIn } from '../game.mjs';

const all = process.argv.includes('--all');

const { rpc, close } = await connect();
const ctx = await findGameContext(rpc);

const JS = `(function(){
  var all = ${all ? 'true' : 'false'};
  var scene = cc.director.getScene(), st=[scene], hits=[], g=0;
  while(st.length && g++<80000){
    var n=st.pop();
    if(!n.activeInHierarchy) continue;
    // 收集自己和直接子节点上的文字
    var texts=[], cs=n._components||[];
    for(var i=0;i<cs.length;i++){
      var c=cs[i];
      if(c && c.node===n && typeof c.string==='string' && c.string.length) texts.push(c.string);
    }
    var ch=n.children||[];
    for(var j=0;j<ch.length;j++){
      var ccs=ch[j]._components||[];
      for(var k=0;k<ccs.length;k++){
        var ck=ccs[k];
        if(ck && ck.node===ch[j] && typeof ck.string==='string' && ck.string.length) texts.push(ck.string);
      }
    }
    var listener = !!n._touchListener;
    if(listener || all){
      var wp=n.convertToWorldSpaceAR(cc.v2(0,0));
      hits.push({name:n.name, texts:texts.join(' | '), listener:listener,
                 wx:Math.round(wp.x*10)/10, wy:Math.round(wp.y*10)/10,
                 w:n.width, h:n.height, active:n.active});
    }
    for(var m=0;m<ch.length;m++) st.push(ch[m]);
  }
  return hits;
})()`;

const hits = await evalIn(rpc, ctx, JS);
console.log(`可点节点 ${hits.filter(h => h.listener).length} / 全部 ${hits.length}\n`);
for (const h of hits) {
  console.log(`${h.listener ? '●' : '○'} ${h.name.padEnd(24)} ${String(h.w).padStart(4)}x${String(h.h).padStart(4)} @(${String(h.wx).padStart(6)}, ${String(h.wy).padStart(7)}) ${h.texts ? '「' + h.texts + '」' : ''}`);
}
close();
