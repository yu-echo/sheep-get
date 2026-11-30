(function(){
  if(typeof cc==='undefined'||!cc.director||!cc.director.getScene()) return {error:'no cc'};
  var scene=cc.director.getScene();
  var stack=[scene], board=null, guard=0;
  while(stack.length&&guard++<40000){
    var n=stack.pop(), cs=n._components||[];
    for(var i=0;i<cs.length;i++){var c=cs[i]; if(c&&c.nowLevelData&&c.nowLevelBlockObj!==undefined){board=c;break;}}
    if(board)break;
    var k=n.children||[]; for(var j=0;j<k.length;j++)stack.push(k[j]);
  }
  if(!board) return {error:'no board'};
  function dump(o){
    var out={};
    if(!o) return out;
    for(var k in o){
      if(k.charAt(0)==='_') continue;
      try{ var v=o[k];
        if(typeof v==='number'||typeof v==='boolean') out[k]=v;
        else if(typeof v==='string'&&v.length<40) out[k]=v;
      }catch(e){}
    }
    return out;
  }
  return { levelKey: board.nowLevelData && board.nowLevelData.levelKey, pc: dump(board.parentComp), board: dump(board) };
})()
