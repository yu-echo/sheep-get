/**
 * 「移出」按钮到底干什么？
 *
 * 前提认知：这关 267 张、25 层、15 种类型，7 格卡槽。离线实测 7/8/9/10 格在
 * 十几个 M 节点内都搜不到解，12 格 82ms 就解出 —— 说明纯点击基本没戏，
 * 真人过这关必然是靠道具。所以先把「移出」的真实行为搞清楚，
 * 别照着想象中的规则写执行逻辑。
 *
 * 要确认四件事：
 *   1. 点下去卡槽掉几张？掉哪几张（最旧 3 张？）
 *   2. 掉出来的牌去哪儿了（回到棋盘？还是彻底消失？）
 *   3. 剩余次数在哪读、还能不能再用
 *   4. 有没有弹广告 / 弹钻石购买的弹窗
 *
 *   cd pkg/payload/app && node try-remove.mjs
 */
import {
  connect, findGameContext, snapshot, partition, calibrate, clickCard, clickNode, sleep, evalIn,
} from './game.mjs';

const { rpc, close } = await connect();
const ctx = await findGameContext(rpc, { timeoutMs: 20000, attMs: 800 });
const offset = await calibrate(rpc, ctx);
console.log(`ctx=${ctx} 偏移=${offset.dy.toFixed(0)}`);

const st = async () => {
  const s = await snapshot(rpc, ctx);
  const p = partition(s);
  return { s, p };
};

/** 读 removeBtn 上的剩余次数（图标下角通常有个数字 label） */
const removeInfo = () => evalIn(rpc, ctx, `(function(){
  function find(nm){
    var st=[cc.director.getScene()];
    while(st.length){ var x=st.pop(); if(!x) continue;
      if(x.name===nm) return x;
      var c=x.children||[]; for(var i=0;i<c.length;i++) st.push(c[i]); }
    return null;
  }
  var n=find('removeBtn');
  if(!n) return {found:false};
  var texts=[], kids=[];
  function walk(x, d){
    if(!x || d>3) return;
    var cs=x._components||[];
    for(var i=0;i<cs.length;i++){
      if(cs[i] && typeof cs[i].string==='string' && cs[i].string.length) texts.push(cs[i].string);
    }
    kids.push(x.name + (x.activeInHierarchy?'':'(隐)'));
    var c=x.children||[];
    for(var j=0;j<c.length;j++) walk(c[j], d+1);
  }
  walk(n, 0);
  return {found:true, actH:n.activeInHierarchy, listener:!!n._touchListener, texts:texts, kids:kids};
})()`, 6000);

/** 屏幕上还挂着哪些弹窗 */
const pops = () => evalIn(rpc, ctx, `(function(){
  function find(nm){
    var st=[cc.director.getScene()];
    while(st.length){ var x=st.pop(); if(!x) continue;
      if(x.name===nm) return x;
      var c=x.children||[]; for(var i=0;i<c.length;i++) st.push(c[i]); }
    return null;
  }
  var hits=[];
  ['getPropPop','failPop','sharePop','buyPop','adPop'].forEach(function(nm){
    var n=find(nm); if(n && n.activeInHierarchy) hits.push(nm);
  });
  return hits;
})()`, 6000);

console.log('\n移出按钮结构：', JSON.stringify(await removeInfo()));

// 先点 3 张不同类型的牌，让卡槽有货
let { s, p } = await st();
console.log(`\n起始：棋盘 ${p.onBoard.length} 张，卡槽 ${p.inSlot.length} 张`);

const picked = [];
for (let i = 0; i < 3; i++) {
  const inTray = new Set(p.inSlot.map((c) => c.type));
  const light = p.onBoard.filter((c) => c.light && !inTray.has(c.type));
  const pick = light[0] || p.onBoard.filter((c) => c.light)[0];
  if (!pick) { console.log('没有可点的牌'); break; }
  picked.push({ id: pick.id, type: pick.type });
  await clickCard(rpc, s, pick, offset);
  await sleep(600);
  ({ s, p } = await st());
  console.log(`  点掉 id=${pick.id} type=${pick.type} → 棋盘 ${p.onBoard.length} 张，卡槽 ${p.inSlot.length} 张`);
}

console.log(`\n卡槽里现在：${p.inSlot.map((c) => `id${c.id}/t${c.type}`).join(' ') || '空'}`);

const before = {
  board: p.onBoard.length,
  slot: p.inSlot.length,
  slotIds: p.inSlot.map((c) => c.id),
  onBoardIds: new Set(p.onBoard.map((c) => c.id)),
};

console.log('\n--- 点「移出」 ---');
const hit = await clickNode(rpc, ctx, offset, { node: 'removeBtn' }, { settleMs: 1600 });
console.log('  点击结果：', hit ? `命中 ${hit.name}` : '没点到');
await sleep(1200);
console.log('  弹窗：', JSON.stringify(await pops()));

({ s, p } = await st());
console.log(`  之后：棋盘 ${p.onBoard.length} 张，卡槽 ${p.inSlot.length} 张`);
console.log(`  卡槽内容：${p.inSlot.map((c) => `id${c.id}/t${c.type}`).join(' ') || '空'}`);

const afterIds = new Set(p.onBoard.map((c) => c.id));
const backToBoard = before.slotIds.filter((id) => afterIds.has(id));
console.log(`\n从卡槽回到棋盘的牌：${backToBoard.join(', ') || '无'}`);
console.log(`棋盘张数变化：${before.board} → ${p.onBoard.length}（+${p.onBoard.length - before.board}）`);
console.log(`卡槽张数变化：${before.slot} → ${p.inSlot.length}`);

close();
