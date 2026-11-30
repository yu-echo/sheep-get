/**
 * 事件链诊断：装探针 -> 派发触摸 -> 读回游戏侧到底收到了什么事件。
 */
import { connect, findGameContext, evalIn, sleep } from './game.mjs';

const { rpc, close } = await connect();
const ctx = await findGameContext(rpc);
console.log(`ctx=${ctx}`);

// 1. 装监听器
const installed = await evalIn(rpc, ctx, `(function(){
  window.__ev = [];
  var targets = [];
  var cvs = document.querySelector('canvas');
  if (cvs) targets.push(['canvas', cvs]);
  targets.push(['window', window]);
  if (document) targets.push(['document', document]);
  targets.forEach(function(pair){
    var nm = pair[0], t = pair[1];
    ['touchstart','touchmove','touchend','mousedown','mouseup','mousemove','pointerdown','pointerup'].forEach(function(type){
      try {
        t.addEventListener(type, function(e){
          var p = (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]) || e;
          window.__ev.push(nm + ':' + type + ' x=' + Math.round(p.clientX) + ' y=' + Math.round(p.clientY));
          if (window.__ev.length > 40) window.__ev.shift();
        }, true);
      } catch(err) {}
    });
  });
  // Cocos 侧：谁在监听 canvas
  var info = {targets: targets.map(function(p){return p[0];})};
  try {
    info.cocosInputMgr = !!cc.input;
    info.canvasListeners = cc.game.canvas === cvs ? 'same canvas' : 'differs';
  } catch(e) { info.err = String(e); }
  return info;
})()`);
console.log('装好:', JSON.stringify(installed));

// 2. 派发触摸（用上次算出的坐标）
const X = Number(process.argv[2] || 204), Y = Number(process.argv[3] || 209);
console.log(`派发触摸 (${X}, ${Y})`);
await rpc('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: X, y: Y, radiusX: 2, radiusY: 2, force: 1, id: 1 }] });
await sleep(60);
await rpc('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
await sleep(300);

const ev1 = await evalIn(rpc, ctx, `window.__ev.slice()`);
console.log('touchEnd(空点):');
ev1.forEach((e) => console.log('  ' + e));

// 3. 换一种：touchEnd 带上点
await evalIn(rpc, ctx, `window.__ev = []; 1`);
await rpc('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: X, y: Y, radiusX: 2, radiusY: 2, force: 1, id: 2 }] });
await sleep(60);
await rpc('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x: X, y: Y, radiusX: 2, radiusY: 2, force: 1, id: 2 }] });
await sleep(300);
console.log('touchEnd(带点):');
(await evalIn(rpc, ctx, `window.__ev.slice()`)).forEach((e) => console.log('  ' + e));

// 4. 鼠标事件
await evalIn(rpc, ctx, `window.__ev = []; 1`);
await rpc('Input.dispatchMouseEvent', { type: 'mousePressed', x: X, y: Y, button: 'left', buttons: 1, clickCount: 1 });
await sleep(50);
await rpc('Input.dispatchMouseEvent', { type: 'mouseReleased', x: X, y: Y, button: 'left', buttons: 0, clickCount: 1 });
await sleep(300);
console.log('鼠标按压:');
(await evalIn(rpc, ctx, `window.__ev.slice()`)).forEach((e) => console.log('  ' + e));

close();
