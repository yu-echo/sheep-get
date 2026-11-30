// 测试 CDP Input 域是否可用（只移动鼠标，不点击）
const CDP_URL = process.env.CDP_URL || 'ws://127.0.0.1:16200';
let seq = 0;
function rpc(ws, method, params, timeoutMs = 6000) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${method} 超时`)), timeoutMs);
    const onMsg = (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m.id !== id) return;
      clearTimeout(t);
      ws.removeEventListener('message', onMsg);
      if (m.error) reject(new Error(m.error.message || JSON.stringify(m.error)));
      else resolve(m.result);
    };
    ws.addEventListener('message', onMsg);
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
}
const ws = new WebSocket(CDP_URL);
await new Promise((res, rej) => {
  ws.addEventListener('open', res, { once: true });
  ws.addEventListener('error', () => rej(new Error('连不上')), { once: true });
  setTimeout(() => rej(new Error('连接超时')), 8000);
});

const ctx = (process.argv[2] || '').trim();
async function ev(expression) {
  const r = await rpc(ws, 'Runtime.evaluate', { expression, returnByValue: true, contextId: ctx ? Number(ctx) : 3 });
  if (r.exceptionDetails) return { __err: r.exceptionDetails.exception && r.exceptionDetails.exception.description };
  return r.result && r.result.value;
}

for (const [name, params] of [
  ['Input.dispatchMouseEvent/mouseMoved', { type: 'mouseMoved', x: 200, y: 300, button: 'none', clickCount: 0 }],
  ['Input.dispatchTouchEvent/touchStart', { type: 'touchStart', touchPoints: [{ x: 200, y: 300 }] }],
  ['Input.dispatchTouchEvent/touchEnd', { type: 'touchEnd', touchPoints: [] }],
]) {
  const [domain, method] = name.split('/');
  try {
    const r = await rpc(ws, domain, { type: params.type, ...params });
    console.log(`✓ ${name} ->`, JSON.stringify(r));
  } catch (e) {
    console.log(`✗ ${name} -> ${e.message}`);
  }
}

console.log('--- 环境检查');
console.log(JSON.stringify(await ev(`(function(){
  return {
    ua: navigator.userAgent.slice(0,60),
    hasTouch: 'ontouchstart' in window,
    maxTouchPoints: navigator.maxTouchPoints,
    canvasRect: (function(){var c=document.querySelector('canvas'); if(!c) return null; var r=c.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height,attrW:c.width,attrH:c.height};})(),
    innerW: window.innerWidth, innerH: window.innerHeight,
    dpr: window.devicePixelRatio,
    canvasCount: document.querySelectorAll('canvas').length
  };
})()`), null, 1));

ws.close();
