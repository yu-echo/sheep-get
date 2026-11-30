// 探针：列出当前场景里所有「可点」节点（带触摸监听、可见、有一定尺寸）
(function(){
  var scene = cc.director.getScene();
  var st=[scene], g=0, out=[];
  while(st.length && g++<80000){
    var n=st.pop();
    var ch=n.children||[];
    for(var j=0;j<ch.length;j++) st.push(ch[j]);
    if(!n.activeInHierarchy) continue;
    if(!n._touchListener) continue;
    var wp=n.convertToWorldSpaceAR(cc.v2(0,0));
    if(n.width<20 || n.height<20) continue;
    // 被裁剪到屏幕外的丢掉
    if(wp.x<-50 || wp.x>800 || wp.y<-50 || wp.y>1390) continue;
    out.push({name:n.name,
              wx:Math.round(wp.x*10)/10, wy:Math.round(wp.y*10)/10,
              w:Math.round(n.width), h:Math.round(n.height)});
  }
  out.sort(function(a,b){ return b.wy - a.wy || a.wx - b.wx; });
  return {count: out.length, nodes: out};
})()
