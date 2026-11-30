/**
 * 在游戏 JS 上下文里执行任意表达式，把结果打回来。
 *
 * 用法:
 *   node cdp-eval.mjs "cc.director.getScene().name"
 *   node cdp-eval.mjs --file probe.js
 *   node cdp-eval.mjs "..." --context=3
 */
import { readFileSync } from 'node:fs';

const CDP_URL = process.env.CDP_URL || 'ws://127.0.0.1:16200';
const args = process.argv.slice(2);
const fileIdx = args.indexOf('--file');
let expr;
if (fileIdx >= 0) expr = readFileSync(args[fileIdx + 1], 'utf8');
else expr = args.filter((a) => !a.startsWith('--') && !/^\d+$/.test(a))[0];
const ctxArg = args.find((a) => a.startsWith('--context='));
const pinned = ctxArg ? Number(ctxArg.split('=')[1]) : null;

if (!expr) {
  console.error('用法: node cdp-eval.mjs "<js 表达式>" 或 --file xxx.js');
  process.exit(1);
}

let seq = 0;
function rpc(ws, method, params, timeoutMs = 10000) {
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
  ws.addEventListener('error', () => rej(new Error(`连不上 ${CDP_URL}`)), { once: true });
  setTimeout(() => rej(new Error('连接超时')), 8000);
});

const contexts = [];
ws.addEventListener('message', (ev) => {
  let m;
  try { m = JSON.parse(ev.data); } catch { return; }
  if (m.method === 'Runtime.executionContextCreated') contexts.push(m.params.context);
});
await rpc(ws, 'Runtime.enable').catch(() => {});
await new Promise((r) => setTimeout(r, 1200));

const targets = pinned ? [{ id: pinned }] : (contexts.length ? contexts.slice() : []);
if (!targets.length) for (let i = 1; i <= 10; i++) targets.push({ id: i });

for (const ctx of targets) {
  try {
    const r = await rpc(ws, 'Runtime.evaluate', {
      expression: expr, returnByValue: true, awaitPromise: true, contextId: ctx.id,
    });
    if (r.exceptionDetails) {
      const d = r.exceptionDetails.exception && r.exceptionDetails.exception.description;
      console.log(`[ctx ${ctx.id}] 异常: ${String(d || r.exceptionDetails.text).split('\n')[0]}`);
      continue;
    }
    const v = r.result && r.result.value;
    if (v === undefined && r.result && r.result.description) {
      console.log(`[ctx ${ctx.id}] 非可序列化结果: ${r.result.description.slice(0, 120)}`);
      continue;
    }
    // 约定：返回对象里带 error 字段表示「这个上下文不对」，继续试下一个
    if (v && typeof v === 'object' && v.error) {
      console.log(`[ctx ${ctx.id}] ${v.error}`);
      continue;
    }
    console.log(`[ctx ${ctx.id}]`);
    console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 2));
    break;
  } catch (e) {
    console.log(`[ctx ${ctx.id}] 失败: ${e.message}`);
  }
}
ws.close();
