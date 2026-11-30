/**
 * 按层级打印场景树（只看前几层，太多没意义）。
 *
 *   node probe/tree.mjs            # 默认 4 层
 *   node probe/tree.mjs 6          # 指定深度
 */
import { connect, findGameContext, evalIn } from '../game.mjs';

const depth = Number(process.argv[2] || 4);

const { rpc, close } = await connect();
const ctx = await findGameContext(rpc);

const JS = `(function(){
  var maxD = ${depth};
  function txt(n){
    var out=[], cs=n._components||[];
    for(var i=0;i<cs.length;i++){ var c=cs[i];
      if(c && c.node===n && typeof c.string==='string' && c.string.length) out.push(c.string); }
    return out.join('|');
  }
  var lines=[];
  function walk(n, d){
    if(d>maxD || !n.activeInHierarchy) return;
    var t=txt(n);
    var wp=n.convertToWorldSpaceAR(cc.v2(0,0));
    lines.push(new Array(d+1).join('  ') + n.name + (t?' 「'+t+'」':'')
      + ' ' + Math.round(n.width)+'x'+Math.round(n.height));
    var ch=n.children||[];
    for(var j=0;j<ch.length;j++) walk(ch[j], d+1);
  }
  walk(cc.director.getScene(), 0);
  return lines;
})()`;

const lines = await evalIn(rpc, ctx, JS);
console.log(lines.slice(0, 200).join('\n'));
if (lines.length > 200) console.log(`… 共 ${lines.length} 行`);
close();
