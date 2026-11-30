/** 摸清 CDP 到底连上没有：先不带 contextId，再宽范围扫 id */
import { connect } from './game.mjs';

const { rpc, close } = await connect();
const EXPR = 'typeof cc !== "undefined" && !!cc.director';

console.log('— 不带 contextId —');
try {
  const r = await rpc('Runtime.evaluate', { expression: EXPR, returnByValue: true }, 4000);
  console.log('  ok', JSON.stringify(r.result));
} catch (e) { console.log('  失败', e.message); }

console.log('— 扫 contextId 1..40 —');
const hits = [];
for (let id = 1; id <= 40; id++) {
  try {
    const r = await rpc('Runtime.evaluate', { expression: EXPR, returnByValue: true, contextId: id }, 700);
    hits.push([id, r.result && r.result.value]);
  } catch { /* 不存在 */ }
}
console.log('  有响应的 id:', JSON.stringify(hits));
close();
