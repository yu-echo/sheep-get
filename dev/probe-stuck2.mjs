/* 只读探针 2：把 popManager / skin-btn 的完整子树和方法名列出来（不发触摸）。 */
import { connect, findGameContext, evalIn } from '../game.mjs';

const { rpc, close } = await connect();
const ctx = await findGameContext(rpc, { timeoutMs: 5000, attMs: 400 });

const out = await evalIn(rpc, ctx, `(function(){
  function find(nm){
    var st=[cc.director.getScene()];
    while(st.length){ var x=st.pop(); if(!x) continue;
      if(x.name===nm) return x;
      var c=x.children||[]; for(var i=0;i<c.length;i++) st.push(c[i]); }
    return null;
  }
  function desc(n, depth){
    var cs=n._components||[], o={name:n.name, act:n.activeInHierarchy, w:Math.round(n.width), h:Math.round(n.height),
      ax:n.anchorX, ay:n.anchorY, x:Math.round(n.x), y:Math.round(n.y),
      touch:!!n._touchListener, kids:[], methods:[], texts:[]};
    for(var i=0;i<cs.length;i++){ var c=cs[i]; if(!c) continue;
      if(typeof c.string==='string'&&c.string.length) o.texts.push(c.string);
      if(c.node===n){ o.comp=c.constructor&&c.constructor.name;
        for(var k in c){ try{ if(typeof c[k]==='function') o.methods.push(k); }catch(e){} } }
    }
    if(depth<5){ var ch=n.children||[]; for(var j=0;j<ch.length;j++) o.kids.push(desc(ch[j], depth+1)); }
    return o;
  }
  var pm=find('popManager'), sk=find('skin-btn');
  return {pop: pm?desc(pm,0):null, skin: sk?desc(sk,0):null};
})()`, 15000);

const strip = (o) => {
  if (!o) return o;
  return { name: o.name, act: o.act, size: o.w + 'x' + o.h, anchor: [o.ax, o.ay], pos: [o.x, o.y],
           touch: o.touch, comp: o.comp, texts: o.texts,
           methods: (o.methods || []).filter((m) => !/^_|schedule|unschedule|BlendFunc|nodeSizeChanged|nodeColorChanged|on3DNodeChanged/.test(m)),
           kids: (o.kids || []).map(strip) };
};
console.log(JSON.stringify({ pop: strip(out.pop), skin: strip(out.skin) }, null, 1));
close();
