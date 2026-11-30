(function(){
  var out = {};
  var scene = cc.director.getScene();
  var stack=[scene], board=null, boardNode=null, guard=0;
  while(stack.length && guard++<30000){
    var n=stack.pop(); var cs=n._components||[];
    for(var i=0;i<cs.length;i++){var c=cs[i]; if(c&&c.nowLevelData&&c.nowLevelBlockObj!==undefined){board=c;boardNode=n;break;}}
    if(board) break;
    var k=n.children||[]; for(var j=0;j<k.length;j++) stack.push(k[j]);
  }
  if(!board) return {error:'no board'};

  // 取第一层第一张
  var lk = Object.keys(board.nowLevelBlockObj);
  var rows = board.nowLevelBlockObj[lk[0]] || {};
  var r0 = Object.keys(rows)[0];
  var cols = rows[r0] || {};
  var c0 = Object.keys(cols)[0];
  var node = cols[c0];
  out.ref = lk[0]+'/'+r0+'/'+c0;
  out.nodeSize = {w: node.width, h: node.height};
  out.nodeScale = {x: node.scaleX, y: node.scaleY};
  out.nodeAnchor = {x: node.anchorX, y: node.anchorY};

  var wp = node.convertToWorldSpaceAR(cc.v2(0,0));
  out.world = {x: wp.x, y: wp.y};

  // 相机候选
  var cams = [];
  var st2=[scene], g2=0;
  while(st2.length && g2++<30000){
    var n2=st2.pop();
    var comps = n2._components||[];
    for(var i2=0;i2<comps.length;i2++){
      if(comps[i2] && comps[i2].getWorldToScreen) cams.push({node:n2.name, cam:comps[i2]});
    }
    var k2=n2.children||[]; for(var j2=0;j2<k2.length;j2++) st2.push(k2[j2]);
  }
  out.cameraCount = cams.length;
  out.cameraNodes = cams.map(function(x){return x.node;});
  out.mainCam = !!cc.Camera.main;

  var results = [];
  var tryCam = function(label, cam){
    if(!cam) return;
    var r = {};
    try { var a = cam.getWorldToScreen(wp); r.noOut = a ? {x:a.x,y:a.y} : null; } catch(e){ r.noOutErr = String(e.message||e).slice(0,60); }
    try { var b = cam.getWorldToScreen(wp, cc.v3 ? cc.v3() : new cc.Vec3()); r.withOut = b ? {x:b.x,y:b.y} : null; } catch(e){ r.withOutErr = String(e.message||e).slice(0,60); }
    try { var c2 = cam.worldToScreen ? cam.worldToScreen(wp) : null; r.alt = c2 ? {x:c2.x,y:c2.y} : null; } catch(e){ r.altErr = String(e.message||e).slice(0,60); }
    results.push({label:label, r:r});
  };
  tryCam('main', cc.Camera.main);
  for (var ci=0; ci<cams.length && ci<3; ci++) tryCam('found:'+cams[ci].node, cams[ci].cam);
  out.results = results;

  out.winSize = {w: cc.winSize.width, h: cc.winSize.height};
  var cs2 = cc.view.getCanvasSize(); out.canvasSize = {w: cs2.width, h: cs2.height};
  var fs = cc.view.getFrameSize(); out.frameSize = {w: fs.width, h: fs.height};
  out.scale = {x: cc.view.getScaleX(), y: cc.view.getScaleY()};
  out.dpr = window.devicePixelRatio||1;
  var cv = document.querySelector('canvas');
  if(cv){
    var rect = cv.getBoundingClientRect();
    out.canvasCss = {left:Math.round(rect.left), top:Math.round(rect.top), w:Math.round(rect.width), h:Math.round(rect.height)};
    out.canvasAttr = {w:cv.width, h:cv.height};
  }
  out.innerSize = {w:window.innerWidth, h:window.innerHeight};
  out.canvasNodePos = (function(){
    var cn = cc.find('Canvas');
    return cn ? {x:cn.x, y:cn.y, w:cn.width, h:cn.height} : null;
  })();
  return out;
})()
