// 探针：块组件（minified 类 w）的全部自有属性 + 槽位里那张牌的身份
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

  function dumpComp(c){
    if (!c) return null;
    var o = {cls: c.constructor && c.constructor.name, props: []};
    var names = [];
    var p = c, d=0;
    while (p && d++<3){ names = names.concat(Object.getOwnPropertyNames(p)); p = Object.getPrototypeOf(p); }
    var seen={};
    for (var i=0;i<names.length;i++){
      var nm = names[i];
      if (seen[nm]) continue; seen[nm]=1;
      var v = c[nm], t = typeof v;
      if (t === 'function') continue;
      var desc;
      if (v && t === 'object') {
        if (Array.isArray(v)) {
          var flat = v.length && v.every(function(x){ return x===null || typeof x!=='object'; });
          desc = 'array['+v.length+']' + (flat && v.length<8 ? '='+JSON.stringify(v).slice(0,60) : '');
        }
        else if (v.name) desc = 'node:'+v.name;
        else if (v.data) desc = 'obj{data..}';
        else desc = 'obj{'+Object.keys(v).slice(0,5).join(',')+'}';
      } else if (t === 'string') desc = JSON.stringify(v.slice(0,24));
      else desc = String(v);
      o.props.push(nm + '=' + desc);
    }
    return o;
  }

  var out = {};
  // 棋盘上第一张牌
  var L0 = Object.keys(board.nowLevelBlockObj)[0];
  var r0 = Object.keys(board.nowLevelBlockObj[L0])[0];
  var c0 = Object.keys(board.nowLevelBlockObj[L0][r0])[0];
  var nd = board.nowLevelBlockObj[L0][r0][c0];
  out.boardCard = {key: L0+'/'+r0+'/'+c0, comps: (nd._components||[]).map(dumpComp)};

  // 槽位里的牌
  var ca = pc.crushArea;
  out.crushAreaComps = {};
  if (ca) {
    out.crushAreaChildren = ca.children.map(function(ch){
      return {name: ch.name, pos: {x: Math.round(ch.x*10)/10, y: Math.round(ch.y*10)/10},
              comps: (ch._components||[]).map(dumpComp)};
    });
  }
  return out;
})()
