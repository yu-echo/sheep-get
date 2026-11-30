// 探针：找到奖励弹窗根节点，把它下面带触摸监听的节点连同包围盒列出来
(function(){
  var scene = cc.director.getScene();
  var st=[scene], title=null, g=0;
  while(st.length && g++<80000){
    var n=st.pop(), cs=n._components||[];
    for(var i=0;i<cs.length;i++){
      var c=cs[i];
      if(c && c.node===n && typeof c.string==='string' && c.string==='选择你的奖励'){ title=n; break; }
    }
    if(title) break;
    var ch=n.children||[]; for(var j=0;j<ch.length;j++) st.push(ch[j]);
  }
  if(!title) return {error:'没找到奖励弹窗'};

  // 往上爬到弹窗根（再上就是全屏层了，取三层）
  var root = title;
  for (var k=0;k<3 && root.parent;k++) root = root.parent;
  var path=[]; var q=title; while(q){ path.push(q.name); q=q.parent; }

  function desc(n){
    var wp=n.convertToWorldSpaceAR(cc.v2(0,0));
    var comps=(n._components||[]).map(function(c){return c.constructor&&c.constructor.name;});
    return {
      name:n.name,
      active:n.activeInHierarchy,
      wx:Math.round(wp.x*10)/10, wy:Math.round(wp.y*10)/10,
      w:Math.round(n.width), h:Math.round(n.height),
      ax:n.anchorX, ay:n.anchorY,
      touch: (n._components||[]).some(function(c){ return c && c.__classname__==='button'; }),
      hasListener: !!n._touchListener
    };
  }

  var rows=[];
  (function walk(n, depth){
    if (depth>3) return;
    rows.push({depth:depth, ...desc(n)});
    var ch=n.children||[];
    for(var i=0;i<ch.length;i++) walk(ch[i], depth+1);
  })(root, 0);

  return {titlePath: path.join(' <- '), rootName: root.name, rows: rows.filter(function(r){return r.active;})};
})()
