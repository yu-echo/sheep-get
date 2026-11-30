// 探针：拿 board 和 parentComp 的原型方法名（含祖先链），以及 parentComp 的字段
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

  function chainMethods(o){
    var out=[], seen={}, p=o;
    var depth=0;
    while(p && depth++<6){
      var names = Object.getOwnPropertyNames(p);
      for (var i=0;i<names.length;i++){
        var nm = names[i];
        if (seen[nm]) continue;
        seen[nm]=1;
        var d = Object.getOwnPropertyDescriptor(p, nm);
        if (d && typeof d.value === 'function') out.push(nm);
      }
      p = Object.getPrototypeOf(p);
    }
    return out;
  }

  var out = {};
  out.boardClass = board.constructor && board.constructor.name;
  out.boardProtoMethods = chainMethods(board);

  var pc = board.parentComp;
  if (pc) {
    out.pcClass = pc.constructor && pc.constructor.name;
    out.pcProtoMethods = chainMethods(pc);
    out.pcFields = [];
    for (var k in pc){
      var v = pc[k], t = typeof v;
      if (t === 'function') continue;
      var desc = t;
      if (v && t === 'object') {
        if (Array.isArray(v)) desc = 'array[' + v.length + ']';
        else { var ks = Object.keys(v); desc = 'obj{' + ks.slice(0,6).join(',') + '} n=' + ks.length; }
      } else if (t === 'number' || t === 'boolean') desc = String(v);
      else if (t === 'string') desc = JSON.stringify(String(v).slice(0,30));
      out.pcFields.push(k + ' : ' + desc);
    }
  }
  return out;
})()
