// 探针：把当前场景里所有可见文字（cc.Label）连同它所在节点的世界坐标列出来
(function(){
  var scene = cc.director.getScene();
  if (!scene) return {error:'no scene'};
  var out = [], st=[scene], g=0;
  while(st.length && g++<80000){
    var n = st.pop();
    var cs = n._components || [];
    for (var i=0;i<cs.length;i++){
      var c = cs[i];
      // cc.Label 的实例有 string 字段且构造函数叫 Label
      if (c && typeof c.string === 'string' && c.string.length && c.node === n){
        var wp = n.convertToWorldSpaceAR(cc.v2(0,0));
        out.push({
          text: c.string.slice(0, 24),
          node: n.name,
          wx: Math.round(wp.x*100)/100,
          wy: Math.round(wp.y*100)/100,
          active: n.activeInHierarchy,
          w: Math.round(n.width), h: Math.round(n.height)
        });
      }
    }
    var ch = n.children || [];
    for (var j=0;j<ch.length;j++) st.push(ch[j]);
  }
  return {count: out.length, labels: out.filter(function(x){return x.active;})};
})()
