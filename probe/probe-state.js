// 探针：当前局面快照 —— 剩余牌数、槽位内容、可点节点数
(function(){
  var scene = cc.director.getScene();
  var stack=[scene], board=null, guard=0;
  while(stack.length && guard++<30000){
    var n=stack.pop(); var cs=n._components||[];
    for(var i=0;i<cs.length;i++){var c=cs[i]; if(c&&c.nowLevelData&&c.nowLevelBlockObj!==undefined){board=c;break;}}
    if(board) break;
    var k=n.children||[]; for(var j=0;j<k.length;j++) stack.push(k[j]);
  }
  if(!board) return {error:'no board'};
  var pc = board.parentComp;

  var layerCount = {}, nodes = 0;
  for (var L in board.nowLevelBlockObj){
    var rows = board.nowLevelBlockObj[L]||{};
    var c0 = 0;
    for (var r in rows){ c0 += Object.keys(rows[r]||{}).length; }
    layerCount[L] = c0; nodes += c0;
  }

  var out = {
    totalBlock: board._totalBlock,
    nodeCount: nodes,
    layerCount: layerCount,
    restCount: pc.restCount,
    totalCount: pc.totalCount,
    crushed: pc._crushedBlockCount,
    playLevelNum: pc.playLevelNum,
    curGameType: pc._curGameType,
  };

  // 可点节点
  try {
    var mv = board.getMovableBlockNodes();
    out.movableCount = mv ? mv.length : null;
    out.movableSample = (mv||[]).slice(0,5).map(function(n){
      var wp = n.convertToWorldSpaceAR(cc.v2(0,0));
      return {name:n.name, wx:Math.round(wp.x*100)/100, wy:Math.round(wp.y*100)/100, active:n.active};
    });
  } catch(e) { out.movableErr = String(e).slice(0,120); }

  // 槽位：crushArea 下的子节点
  var ca = board.crushAreaNode || pc.crushArea;
  if (ca) {
    out.crushArea = {name: ca.name, children: ca.children.length,
      kids: ca.children.slice(0,10).map(function(n){ return n.name + (n.active?'':'(off)'); })};
  }
  // 通过 parentComp 的槽位字段猜测
  var sl = [];
  for (var k in pc){
    if (/crush|slot|select|choose/i.test(k)){
      var v = pc[k];
      sl.push(k + ':' + (Array.isArray(v) ? 'array['+v.length+']' : (v && v.name) ? 'node:'+v.name : typeof v));
    }
  }
  out.slotLikeFields = sl;
  return out;
})()
