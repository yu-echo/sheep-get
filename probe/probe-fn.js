// 探针：看 resetLevel / restartNowLevel / playLevelfunc 的实现，判断能否安全重开本关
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
  var out = {};
  ['resetLevel','restartNowLevel','playLevelfunc','handleCardClick','isInChessboardArea'].forEach(function(nm){
    var f = pc[nm];
    out[nm] = (typeof f === 'function') ? String(f).slice(0, 700) : 'not a function: ' + typeof f;
  });
  out._levelDataLen = (pc.levelDataArray||[]).length;
  out.gameStateKeys = Object.keys(pc.gameState||{});
  return out;
})()
