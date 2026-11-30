/**
 * 把 getPropPop 组件的 handleCloseAction 源码和字段值抠出来。
 *
 * 上一步的结论：failPop.close() 一发命中，getPropPop 的 handleCloseAction /
 * maskBtnFunc 都"调用成功"但节点纹丝不动 —— 说明函数内部有条件分支把关闭动作
 * 吞了。Cocos 正式包一般不打混淆，Function.prototype.toString 能拿到原始源码，
 * 直接读比猜快。
 *
 *   cd pkg/payload/app && node pop-src.mjs
 */
import { connect, findGameContext, evalIn } from './game.mjs';

const { rpc, close } = await connect();
const ctx = await findGameContext(rpc);

const JS = `(function(){
  function find(nm){
    var st=[cc.director.getScene()];
    while(st.length){ var x=st.pop(); if(!x) continue;
      if(x.name===nm) return x;
      var c=x.children||[]; for(var i=0;i<c.length;i++) st.push(c[i]); }
    return null;
  }
  var n=find('getPropPop');
  if(!n) return {err:'no node'};
  var comp=null, cs=n._components||[];
  for(var i=0;i<cs.length;i++){
    if(cs[i] && typeof cs[i].handleCloseAction==='function'){ comp=cs[i]; break; }
  }
  if(!comp) return {err:'no comp'};

  // 1) 源码
  var src={};
  ['handleCloseAction','maskBtnFunc','getPopType','noBlockBtnFunc','freePropBtnFunc','beginBtnFunc','tryHandleAdFreePay']
    .forEach(function(k){
      try { src[k] = comp[k] ? String(comp[k]) : '(不存在)'; } catch(e){ src[k]='(toString 失败)'; }
    });

  // 2) 组件自有字段（跳过函数和 node 引用）
  var fields={};
  for(var k in comp){
    if(k==='node'||k==='_node') continue;
    var v;
    try { v = comp[k]; } catch(e){ fields[k]='(读失败)'; continue; }
    var t = typeof v;
    if(t==='function') continue;
    if(v===null||t==='number'||t==='boolean'||t==='string'){ fields[k]=v; }
    else if(t==='object'){
      if(v && v.name) fields[k]='<node '+v.name+'>';
      else fields[k]='<obj>';
    }
  }

  // 3) 三个关键按钮的 active 状态
  var btn={};
  ['close-btn','begin-btn','no-block-btn','no-white-btn','free-btn','mask','pop'].forEach(function(nm){
    var f=find(nm);
    btn[nm] = f ? {act:f.active, actH:f.activeInHierarchy} : 'missing';
  });

  return {src:src, fields:fields, btn:btn};
})()`;

const r = await evalIn(rpc, ctx, JS, 12000);
if (!r || r.err) { console.log('取不到:', r && r.err); close(); process.exit(1); }

console.log('===== 字段 =====');
for (const [k, v] of Object.entries(r.fields)) console.log(`  ${k} = ${JSON.stringify(v)}`);

console.log('\n===== 按钮状态 =====');
for (const [k, v] of Object.entries(r.btn)) console.log(`  ${k}: ${JSON.stringify(v)}`);

console.log('\n===== 源码 =====');
for (const [k, v] of Object.entries(r.src)) {
  console.log(`\n--- ${k} ---`);
  console.log(v);
}

close();
