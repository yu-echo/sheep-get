(function(){
  var out={};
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
  var pc=board.parentComp;
  out.scene=String(scene.name||'');
  out.levelKey=(board.nowLevelData&&board.nowLevelData.levelKey)||null;
  out.flags={
    gameIsStop:pc?pc.gameIsStop:'?', gameIsOver:pc?pc.gameIsOver:'?',
    isGameOver:pc?pc.isGameOver:'?', gameIsWin:pc?pc.gameIsWin:'?',
    restCount:pc?pc.restCount:'?', totalCount:pc?pc.totalCount:'?',
    isClick:pc?pc.isClick:'?', isPlay:pc?pc.isPlay:'?'
  };

  var cards=[], st2=[scene], g2=0;
  while(st2.length&&g2++<80000){
    var nd=st2.pop(), cs2=nd._components||[];
    for(var i2=0;i2<cs2.length;i2++){
      var cc2=cs2[i2];
      if(!cc2||!cc2.cardDataObj||cc2.currentParent===undefined)continue;
      cards.push({p:String(cc2.currentParent), t:cc2.cardDataObj.type});
    }
    var ch=nd.children||[]; for(var j2=0;j2<ch.length;j2++)st2.push(ch[j2]);
  }
  out.counts={};
  cards.forEach(function(c){ out.counts[c.p]=(out.counts[c.p]||0)+1; });

  var pops=[], st3=[scene], g3=0;
  while(st3.length&&g3++<80000){
    var nd3=st3.pop();
    var nm=String(nd3.name||'');
    if(nd3.activeInHierarchy&&/pop|fail|relive|reborn|dialog|msg|tip|mask/i.test(nm)){
      pops.push(String(nm));
    }
    var ch3=nd3.children||[]; for(var j3=0;j3<ch3.length;j3++)st3.push(ch3[j3]);
  }
  out.activePops=pops.slice(0,25);

  var crush=[], st4=[scene], g4=0;
  while(st4.length&&g4++<80000){
    var nd4=st4.pop();
    var nm4=String(nd4.name||'');
    if(/crush|slot|tray/i.test(nm4)){
      var kk=nd4.children||[];
      crush.push({
        name:nm4, active:!!nd4.activeInHierarchy, n:kk.length,
        kids:kk.slice(0,12).map(function(x){return String(x.name||'')+(x.active?'':'(off)');})
      });
    }
    var ch4=nd4.children||[]; for(var j4=0;j4<ch4.length;j4++)st4.push(ch4[j4]);
  }
  out.crush=crush.slice(0,10);
  return out;
})()
