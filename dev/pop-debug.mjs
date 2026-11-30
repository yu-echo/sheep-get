/**
 * 深挖弹窗为什么关不掉。
 *
 * 背景：failPop 已经能用 giveUpReliveCb() 放出按钮了，但 getPropPop 上
 * 点 close-btn / mask 全都石沉大海。要么它也在动画里，要么它有一套自己的关闭方法。
 * 这里把两层弹窗整棵树 + 每个组件上的方法名都倒出来，别猜。
 *
 *   cd pkg/payload/app && node pop-debug.mjs
 */
import { connect, findGameContext, evalIn } from './game.mjs';

const { rpc, close } = await connect();
const ctx = await findGameContext(rpc);
console.log('ctx =', ctx);

const JS = `(function(){
  function find(nm){
    var st=[cc.director.getScene()];
    while(st.length){ var x=st.pop(); if(!x) continue;
      if(x.name===nm) return x;
      var c=x.children||[]; for(var i=0;i<c.length;i++) st.push(c[i]); }
    return null;
  }
  function cname(c){
    // Cocos 组件在开发构建里带 __classname__，正式包可能没有，退回构造器名
    return c.__classname__ || (c.constructor && c.constructor.name) || '?';
  }
  function methods(c){
    var out=[], p=c;
    while(p && p!==Object.prototype){
      Object.getOwnPropertyNames(p).forEach(function(k){
        try { if(typeof c[k]==='function' && out.indexOf(k)<0 && k!=='constructor') out.push(k); } catch(e){}
      });
      p=Object.getPrototypeOf(p);
      if(!p || p===cc.Component.prototype) break;
    }
    return out;
  }
  function dump(root, depth, lines, path){
    if(!root || depth>7) return;
    var cs=root._components||[], comps=[];
    for(var i=0;i<cs.length;i++){
      var c=cs[i];
      if(!c) continue;
      comps.push({cls:cname(c), ms:methods(c)});
    }
    var op=null;
    for(var i=0;i<cs.length;i++){ if(cs[i] && cs[i].__classname__==='cc.UIOpacity') op=cs[i].opacity; }
    if(op===null) for(var i=0;i<cs.length;i++){ if(cs[i] && typeof cs[i].opacity==='number' && cs[i].node===root) op=cs[i].opacity; }
    var wp=root.convertToWorldSpaceAR(cc.v2(0,0));
    lines.push({
      d:depth, path:path, name:root.name,
      act:root.active, actH:root.activeInHierarchy,
      w:root.width, h:root.height, op:op,
      sc:root.scaleX===undefined?null:Math.round(root.scaleX*100)/100,
      wx:Math.round(wp.x), wy:Math.round(wp.y),
      listener:!!root._touchListener,
      comps:comps
    });
    var ch=root.children||[];
    for(var j=0;j<ch.length;j++) dump(ch[j], depth+1, lines, path+'/'+ch[j].name);
  }
  var out={};
  ['getPropPop','failPop'].forEach(function(nm){
    var n=find(nm);
    if(!n){ out[nm]={found:false}; return; }
    var lines=[];
    dump(n, 0, lines, nm);
    out[nm]={found:true, lines:lines};
  });
  // 顺便看看弹窗管理器上有什么
  var names=['PopManager','UIManager','popLayer','PopLayer','Tips','Canvas'];
  out.layers={};
  names.forEach(function(nm){ var n=find(nm); if(n) out.layers[nm]={act:n.active, actH:n.activeInHierarchy, kids:(n.children||[]).length}; });
  return out;
})()`;

const r = await evalIn(rpc, ctx, JS, 15000);
if (!r) { console.log('没有返回'); close(); process.exit(1); }

for (const nm of ['getPropPop', 'failPop']) {
  const blk = r[nm];
  console.log(`\n===== ${nm} =====`);
  if (!blk || !blk.found) { console.log('  找不到这个节点'); continue; }
  for (const l of blk.lines) {
    const ind = '  '.repeat(l.d);
    const flag = l.actH ? ' ' : '✗';
    const op = l.op === null ? '' : ` op=${l.op}`;
    const sc = l.sc === null ? '' : ` sc=${l.sc}`;
    console.log(`${flag}${ind}${l.name}  ${l.w}x${l.h} @(${l.wx},${l.wy})${op}${sc}${l.listener ? ' [可点]' : ''}`);
    for (const c of l.comps) {
      const ms = c.ms.filter((m) => !/^(get|set|_|onLoad|start|update|lateUpdate|onEnable|onDisable|onDestroy)$/.test(m));
      console.log(`${flag}${ind}   · ${c.cls}${ms.length ? ' :: ' + ms.slice(0, 14).join(', ') : ''}`);
    }
  }
}
console.log('\n===== 目录层 =====');
console.log(JSON.stringify(r.layers, null, 1));

close();
