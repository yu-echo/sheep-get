/**
 * 逐个尝试关弹窗的方法，看哪个真的生效。
 *
 * 已经确认的事实：
 *   getPropPop 节点上挂的组件方法有 handleCloseAction / maskBtnFunc / noBlockBtnFunc …
 *   而它内部的 close-btn 此刻 activeInHierarchy=false —— findNodes 只枚举 active 节点，
 *   所以模拟点击永远点不到。failPop 上有 close()。
 * 这里不猜，一个一个调，每步看完状态再下一步。
 *
 *   cd pkg/payload/app && node pop-close-test.mjs
 */
import { connect, findGameContext, evalIn } from './game.mjs';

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
  ['getPropPop','failPop'].forEach(function(nm){
    var n=find(nm);
    o[nm] = n ? (n.activeInHierarchy ? 'ACTIVE' : (n.active?'on-hidden':'off')) : 'missing';
  });
  return o;
})()`;

async function state(tag) {
  const s = await evalIn(rpc, ctx, STATE, 6000);
  console.log(`  ${tag}: ${JSON.stringify(s)}`);
  return s;
}

/** 调组件方法。argLiteral 为空表示无参调用；'EVENT' 会塞一个伪触摸事件 */
async function callComp(nodeName, method, argLiteral = '') {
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
        try {
          var ret = c[${JSON.stringify(method)}](${argLiteral});
          return {ok:true, ret: ret===undefined ? 'undefined' : String(ret)};
        } catch(e){ return {ok:false, why:'抛错: '+e.message}; }
      }
    }
    return {ok:false, why:'组件上没有这个方法'};
  })()`;
  const r = await evalIn(rpc, ctx, js, 8000);
  console.log(`  ${nodeName}.${method}(${argLiteral ? '…' : ''}) -> ${JSON.stringify(r)}`);
  return r;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await state('初始');

console.log('\n--- 1) getPropPop.handleCloseAction 无参 ---');
await callComp('getPropPop', 'handleCloseAction');
await sleep(1200);
let s = await state('之后');
if (s.getPropPop === 'ACTIVE') {
  console.log('\n--- 2) getPropPop.handleCloseAction(伪事件) ---');
  await callComp('getPropPop', 'handleCloseAction',
    '{type:"touchend",target:{name:"close-btn"},stopPropagation:function(){},preventSwallow:function(){},stopImmediatePropagation:function(){},getCurrentTarget:function(){return null}}');
  await sleep(1200);
  s = await state('之后');
}
if (s.getPropPop === 'ACTIVE') {
  console.log('\n--- 3) getPropPop.maskBtnFunc 无参 ---');
  await callComp('getPropPop', 'maskBtnFunc');
  await sleep(1200);
  s = await state('之后');
}
if (s.getPropPop === 'ACTIVE') {
  console.log('\n--- 4) getPropPop.maskBtnFunc(伪事件) ---');
  await callComp('getPropPop', 'maskBtnFunc',
    '{type:"touchend",target:{name:"mask"},stopPropagation:function(){},preventSwallow:function(){},stopImmediatePropagation:function(){},getCurrentTarget:function(){return null}}');
  await sleep(1200);
  s = await state('之后');
}

console.log('\n--- 5) failPop.giveUpReliveCb ---');
await callComp('failPop', 'giveUpReliveCb');
await sleep(1200);
s = await state('之后');
if (s.failPop === 'ACTIVE') {
  console.log('\n--- 6) failPop.close ---');
  await callComp('failPop', 'close');
  await sleep(1200);
  s = await state('之后');
}

console.log('\n最终：', JSON.stringify(await state('final')));
close();
