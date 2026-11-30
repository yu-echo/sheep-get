/**
 * 用「正确的方法」关 getPropPop，并验证关掉之后设置面板能不能点开。
 *
 * 源码给的答案：
 *   noBlockBtnFunc() = this.close() + handleCloseAction(resolveNoBlockAction(popType))
 *      —— 这就是用户点「暂不需要」时走的那条路，最贴近真人操作。
 *   close() 是基类方法，直接调也能关，但没有后续动作。
 *
 *   cd pkg/payload/app && node pop-close2.mjs
 */
import { connect, findGameContext, evalIn, clickNode, sleep } from './game.mjs';

const OFFSET = { dx: 0, dy: 0 };

const { rpc, close } = await connect();
const ctx = await findGameContext(rpc);
console.log('ctx =', ctx);

const STATE = `(function(){
  function find(nm){
    var st=[cc.director.getScene()];
    while(st.length){ var x=st.pop(); if(!x) continue;
      if(x.name===nm) return x;
      var c=x.children||[]; for(var i=0;i<c.length;i++) st.push(c[i]); }
    return null;
  }
  var o={};
  ['getPropPop','failPop','setUpBtn','setPop','settingPop'].forEach(function(nm){
    var n=find(nm);
    o[nm] = n ? (n.activeInHierarchy ? 'ACTIVE' : 'hidden') : 'missing';
  });
  return o;
})()`;

async function state(tag) {
  const s = await evalIn(rpc, ctx, STATE, 6000);
  console.log(`  ${tag}: ${JSON.stringify(s)}`);
  return s;
}

async function callComp(nodeName, method) {
  const js = `(function(){
    function find(nm){
      var st=[cc.director.getScene()];
      while(st.length){ var x=st.pop(); if(!x) continue;
        if(x.name===nm) return x;
        var c=x.children||[]; for(var i=0;i<c.length;i++) st.push(c[i]); }
      return null;
    }
    var n=find(${JSON.stringify(nodeName)});
    if(!n) return {ok:false, why:'没有节点'};
    var cs=n._components||[];
    for(var i=0;i<cs.length;i++){
      var c=cs[i];
      if(c && typeof c[${JSON.stringify(method)}]==='function'){
        try { c[${JSON.stringify(method)}](); return {ok:true}; }
        catch(e){ return {ok:false, why:'抛错: '+e.message}; }
      }
    }
    return {ok:false, why:'组件上没有这个方法'};
  })()`;
  const r = await evalIn(rpc, ctx, js, 8000);
  console.log(`  ${nodeName}.${method}() -> ${JSON.stringify(r)}`);
  return r;
}

await state('初始');

console.log('\n--- 1) getPropPop.noBlockBtnFunc() ---');
await callComp('getPropPop', 'noBlockBtnFunc');
await sleep(1400);
let s = await state('之后');

if (s.getPropPop === 'ACTIVE') {
  console.log('\n--- 2) 退回 getPropPop.close() ---');
  await callComp('getPropPop', 'close');
  await sleep(1400);
  s = await state('之后');
}

console.log('\n--- 3) 试着点开设置面板 ---');
const opened = await clickNode(rpc, ctx, OFFSET, { node: 'setUpBtn' }, { settleMs: 1400 }).catch((e) => ({ err: e.message }));
console.log('  点 setUpBtn:', JSON.stringify(opened));
await sleep(800);
await state('点完之后');

close();
