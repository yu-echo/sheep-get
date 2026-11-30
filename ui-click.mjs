/**
 * 通用 UI 点击：按节点名或文字找到游戏里的按钮，点它的中心。
 *
 *   node ui-click.mjs --node=choose-skin-item --index=1
 *   node ui-click.mjs --text=下一关
 *   node ui-click.mjs --node=refresh-button --dry
 *
 * 只点「有触摸监听」的节点，避免点到纯装饰。
 */
import { connect, findGameContext, calibrate, evalIn, worldToCss, tap, sleep, getView } from './game.mjs';

const args = process.argv.slice(2);
const opt = (n, d) => {
  const hit = args.find((a) => a.startsWith(`--${n}=`));
  return hit ? hit.split('=').slice(1).join('=') : d;
};
const nodeName = opt('node', '');
const labelText = opt('text', '');
const index = Number(opt('index', 0));
const dry = args.includes('--dry');
const exact = args.includes('--exact');

if (!nodeName && !labelText) {
  console.error('用法: --node=<节点名> 或 --text=<可见文字> [--index=0] [--dry]');
  process.exit(1);
}

const { rpc, close } = await connect();
const ctx = await findGameContext(rpc);
const offset = await calibrate(rpc, ctx);

const findJs = `(function(){
  var target = ${JSON.stringify(nodeName)};
  var wantText = ${JSON.stringify(labelText)};
  var exact = ${exact ? 'true' : 'false'};
  var scene = cc.director.getScene();
  var st=[scene], g=0, hits=[];
  while(st.length && g++<80000){
    var n=st.pop();
    if(!n.activeInHierarchy){ continue; }
    var matchedText = null;
    var cs=n._components||[];
    for(var i=0;i<cs.length;i++){
      var c=cs[i];
      if(c && c.node===n && typeof c.string==='string' && c.string.length){
        if(wantText && (exact ? c.string===wantText : c.string.indexOf(wantText)>=0)){ matchedText=c.string; break; }
      }
    }
    var ok = (target && n.name===target) || (wantText && matchedText!==null);
    if(ok){
      // 文字/子节点本身可能没有触摸监听，往父级找最近的可点节点
      var cn=n, guard2=0;
      while(cn && !cn._touchListener && guard2++<6) cn=cn.parent;
      var clickable = !!(cn && cn._touchListener);
      var host = clickable ? cn : n;
      var wp=host.convertToWorldSpaceAR(cc.v2(0,0));
      hits.push({name:host.name, matched:n.name, text:matchedText,
                 wx:wp.x, wy:wp.y, w:host.width, h:host.height, listener:clickable});
    }
    var ch=n.children||[];
    for(var j=0;j<ch.length;j++) st.push(ch[j]);
  }
  return hits;
})()`;

const hits = await evalIn(rpc, ctx, findJs);
if (!hits || !hits.length) { console.log('没找到匹配的节点'); close(); process.exit(2); }

console.log(`匹配到 ${hits.length} 个:`);
hits.forEach((h, i) => console.log(`  [${i}] ${h.name}${h.text ? ' "' + h.text + '"' : ''} @(${h.wx.toFixed(1)}, ${h.wy.toFixed(1)}) ${h.w}x${h.h} ${h.listener ? '可点' : '无监听'}`));

const t = hits[index];
if (!t) { console.log(`索引 ${index} 越界`); close(); process.exit(2); }
if (!t.listener) { console.log('这个节点没有触摸监听，点了也不会响应'); close(); process.exit(3); }

const view = await getView(rpc, ctx);
const css = worldToCss(t.wx, t.wy, view);
console.log(`\n点击 [${index}] ${t.name}  世界(${t.wx.toFixed(1)}, ${t.wy.toFixed(1)}) -> CSS(${css.x.toFixed(1)}, ${css.y.toFixed(1)})`);
if (dry) { close(); process.exit(0); }

await tap(rpc, css.x, css.y, offset);
await sleep(500);
console.log('已点击');
close();
