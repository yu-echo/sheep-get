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

  var lk = Object.keys(board.nowLevelBlockObj);
  var rows = board.nowLevelBlockObj[lk[0]] || {};
  var r0 = Object.keys(rows)[0];
  var cols = rows[r0] || {};
  var c0 = Object.keys(cols)[0];
  var node = cols[c0];

  var out = {ref: lk[0]+'/'+r0+'/'+c0, nodeName: node.name};
  out.nodeSize = {w: node.width, h: node.height};
  out.components = [];
  var comps = node._components || [];
  for (var i=0;i<comps.length;i++){
    var c = comps[i];
    var cc2 = c.constructor && (c.constructor.name || 'anon');
    var keys = [];
    for (var k in c){
      if (k.charAt(0) === '_') continue;
      var v = c[k];
      if (typeof v === 'object' && v !== null) continue;
      keys.push(k + '=' + (typeof v === 'string' ? v.slice(0,24) : v));
      if (keys.length >= 14) break;
    }
    var objKeys = [];
    for (var k2 in c){
      if (k2.charAt(0) === '_') continue;
      var v2 = c[k2];
      if (typeof v2 === 'object' && v2 !== null && !Array.isArray(v2)) {
        var ks = Object.keys(v2).slice(0,8);
        objKeys.push(k2 + '{' + ks.join(',') + '}');
        if (objKeys.length >= 6) break;
      }
    }
    out.components.push({name: cc2, prim: keys, objs: objKeys});
  }

  // 同一层不同位置的 node，看它们的 world 坐标差是否等于 rolNum/rowNum 差 × 常数
  var sample = [];
  for (var r in rows){
    var cs3 = rows[r] || {};
    for (var c3 in cs3){
      var nd = cs3[c3];
      var wp = nd.convertToWorldSpaceAR(cc.v2(0,0));
      sample.push({key: r+'/'+c3, wx: Math.round(wp.x*10)/10, wy: Math.round(wp.y*10)/10});
      if (sample.length >= 8) break;
    }
    if (sample.length >= 8) break;
  }
  out.sampleNodes = sample;

  // 对应层的 levelData 原始数据
  var lv1 = (board.nowLevelData.levelData || {})[lk[0]] || [];
  out.levelCardsOfLayer = lv1.slice(0, 8).map(function(c){
    return {id: c.id, rolNum: c.rolNum, rowNum: c.rowNum, type: c.type};
  });
  out.widthNum = board.nowLevelData.widthNum;
  out.heightNum = board.nowLevelData.heightNum;
  out.blockMaxWidth = board.blockMaxWidth;
  out.scaleRate = board.scaleRate;
  out.nodeWidth = board.node.width;
  return out;
})()
