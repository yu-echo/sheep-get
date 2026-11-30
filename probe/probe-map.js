// 探针：把「卡片数据 rolNum/rowNum」和「节点世界坐标」按 id 精确配对，反推坐标系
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

  var lv = board.nowLevelData.levelData || {};
  // 建索引：'层-rolNum-rowNum' -> 卡片
  var idx = {};
  for (var L in lv){
    var arr = lv[L] || [];
    for (var i2=0;i2<arr.length;i2++){
      var c2 = arr[i2];
      idx[L+'-'+c2.rolNum+'-'+c2.rowNum] = c2;
    }
  }

  var out = {ref: {}};
  var bnode = board.node;
  var bwp = bnode.convertToWorldSpaceAR(cc.v2(0,0));
  out.board = {
    name: bnode.name,
    worldX: Math.round(bwp.x*100)/100,
    worldY: Math.round(bwp.y*100)/100,
    w: bnode.width, h: bnode.height,
    ax: bnode.anchorX, ay: bnode.anchorY,
    scaleX: bnode.scaleX, scaleY: bnode.scaleY,
    rot: bnode.angle,
    parent: bnode.parent ? bnode.parent.name : null
  };

  // 收集节点
  var recs = [];
  for (var L2 in board.nowLevelBlockObj){
    var rows = board.nowLevelBlockObj[L2] || {};
    for (var r in rows){
      var cols = rows[r] || {};
      for (var cl in cols){
        var nd = cols[cl];
        if (!nd || !nd.convertToWorldSpaceAR) continue;
        var wp = nd.convertToWorldSpaceAR(cc.v2(0,0));
        var key = L2+'-'+r+'-'+cl;
        var card = idx[key];
        recs.push({
          key: key,
          layer: Number(L2),
          rolNum: Number(r),
          rowNum: Number(cl),
          wx: Math.round(wp.x*100)/100,
          wy: Math.round(wp.y*100)/100,
          hasCard: !!card,
          type: card ? card.type : null,
          nw: nd.width, nh: nd.height,
          sx: Math.round(nd.scaleX*1000)/1000,
          sy: Math.round(nd.scaleY*1000)/1000,
          zIndex: nd.zIndex !== undefined ? nd.zIndex : null,
          localX: Math.round(nd.x*100)/100,
          localY: Math.round(nd.y*100)/100,
          comps: (nd._components||[]).map(function(c){return c.constructor && c.constructor.name;})
        });
      }
    }
  }
  out.total = recs.length;
  out.totalCardsInData = Object.keys(idx).length;

  // 采样：每层取前 3 个
  var byLayer = {};
  for (var i3=0;i3<recs.length;i3++){
    var rc = recs[i3];
    var kk = String(rc.layer);
    byLayer[kk] = byLayer[kk] || [];
    if (byLayer[kk].length < 3) byLayer[kk].push(rc);
  }
  out.sample = byLayer;

  // 全量精简（供拟合）：只保留 layer/rolNum/rowNum/wx/wy
  out.flat = recs.map(function(r2){ return [r2.layer, r2.rolNum, r2.rowNum, r2.wx, r2.wy]; });

  // 视口信息
  out.view = {
    winW: cc.winSize.width, winH: cc.winSize.height,
    canvasW: cc.view.getCanvasSize().width, canvasH: cc.view.getCanvasSize().height,
    frameW: cc.view.getFrameSize().width, frameH: cc.view.getFrameSize().height,
    scaleX: cc.view._scaleX, scaleY: cc.view._scaleY,
    dpr: cc.view._devicePixelRatio,
    designW: cc.view._designResolutionSize ? cc.view._designResolutionSize.width : null,
    designH: cc.view._designResolutionSize ? cc.view._designResolutionSize.height : null
  };
  return out;
})()
