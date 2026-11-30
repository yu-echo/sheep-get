(function(){
  if(typeof cc==='undefined'||!cc.director||!cc.director.getScene()) return {error:'no cc'};
  var scene=cc.director.getScene();
  var buttons=[], labels=[];
  var st=[scene], g=0;
  while(st.length&&g++<80000){
    var nd=st.pop();
    if(nd.activeInHierarchy){
      var cs=nd._components||[];
      for(var i=0;i<cs.length;i++){
        var c=cs[i];
        if(!c) continue;
        var cn=(c.__classname__||(c.constructor&&c.constructor.name)||'');
        if(cn.indexOf('Button')>=0) buttons.push(String(nd.name||'')+' <'+cn+'>');
        if(cn.indexOf('Label')>=0){
          var t=c.string!==undefined?c.string:c._string;
          if(t!==undefined&&t!==null&&String(t).trim()) labels.push(String(t).trim().slice(0,24));
        }
      }
    }
    var ch=nd.children||[];
    for(var j=0;j<ch.length;j++) st.push(ch[j]);
  }
  function uniq(a){ var s={},o=[]; for(var i=0;i<a.length;i++){ if(!s[a[i]]){s[a[i]]=1;o.push(a[i]);} } return o; }
  return { buttons: uniq(buttons).slice(0,30), labels: uniq(labels).slice(0,30) };
})()
