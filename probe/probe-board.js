// 探针：摸清 chessboard 组件的字段，尤其是槽位/可点击状态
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

  var out = {fields: [], methods: [], slots: null};
  for (var k in board){
    var v = board[k];
    var t = typeof v;
    if (t === 'function') {
      out.methods.push(k);
      continue;
    }
    var desc = t;
    if (v && t === 'object') {
      if (Array.isArray(v)) desc = 'array[' + v.length + ']';
      else {
        var ks = Object.keys(v);
        desc = 'obj{' + ks.slice(0,6).join(',') + (ks.length>6?'...':'') + '} n=' + ks.length;
      }
    } else if (t === 'string') desc = JSON.stringify(String(v).slice(0,30));
    else if (t === 'number' || t === 'boolean') desc = String(v);
    out.fields.push(k + ' : ' + desc);
  }

  // 槽位：找名字里带 slot 的字段，或者是一个装着节点的数组
  out.slotCandidates = [];
  for (var k2 in board){
    if (/slot/i.test(k2)) {
      var v2 = board[k2];
      var info = {name: k2, type: typeof v2};
      if (Array.isArray(v2)) { info.len = v2.length; info.items = v2.slice(0,8).map(function(x){ return x && x.name ? x.name : String(x).slice(0,20); }); }
      else if (v2 && typeof v2 === 'object') { info.keys = Object.keys(v2).slice(0,10); }
      out.slotCandidates.push(info);
    }
  }
  return out;
})()
