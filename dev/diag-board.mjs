/**
 * 一次性诊断：把当前牌局抓下来，验证「我们以为的遮挡关系」和「游戏实际认为哪些牌能点」是否一致。
 *
 * 用法：node diag-board.mjs [输出文件]
 *
 * 输出：
 *   - 牌数 / 各类型张数（是否为 3 的倍数）
 *   - 同层坐标重复（会导致互相遮挡的死锁）
 *   - 不同 CARD_SIZE 下「模型算出的可点集合」与「游戏 isShowLight」的重合度
 *   - 贪心清盘能清掉多少，剩下的卡在哪
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect, findGameContext, snapshot, partition } from './game.mjs';
import { buildBoard } from '../sheepscope/src/board.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = process.argv[2] || resolve(HERE, 'work', 'board.json');

// 抓牌时顺手把节点的真实尺寸也带回来，用来反推 CARD_SIZE
const SIZE_JS = `(function(){
  var scene = cc.director.getScene(), st=[scene], out={}, g=0;
  while(st.length && g++<80000){
    var n=st.pop(), cs=n._components||[];
    for(var i=0;i<cs.length;i++){
      var c=cs[i];
      if(c && c.cardDataObj && c.currentParent!==undefined){
        var d=c.cardDataObj;
        out[d.id] = {w:n.width, h:n.height,
                     cw:(n.getContentSize?n.getContentSize().width:0),
                     ch:(n.getContentSize?n.getContentSize().height:0)};
      }
    }
    var k=n.children||[]; for(var j=0;j<k.length;j++) st.push(k[j]);
  }
  return out;
})()`;

async function evalIn(rpc, ctx, expr) {
  const r = await rpc('Runtime.evaluate', {
    expression: expr, returnByValue: true, awaitPromise: true, contextId: ctx,
  }, 20000);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
  return r.result && r.result.value;
}

/** 给定 CARD_SIZE，算「按模型可点」的集合 */
function freeSet(cards, size) {
  const up = cards.filter((c) => c.layer !== undefined);
  return cards.filter((c) => {
    for (const o of up) {
      if (o === c) continue;
      if (o.layer <= c.layer) continue;
      if (Math.abs(o.rolNum - c.rolNum) < size && Math.abs(o.rowNum - c.rowNum) < size) return false;
    }
    return true;
  }).map((c) => c.id);
}

const { rpc, close } = await connect();
const ctx = await findGameContext(rpc, { timeoutMs: 5000, attMs: 400 });
const snap = await snapshot(rpc, ctx);
const sizes = await evalIn(rpc, ctx, SIZE_JS);
const p = partition(snap);
const cards = p.onBoard;

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({
  levelKey: snap.levelKey, view: snap.view, cards,
  inSlot: p.inSlot.map((c) => c.id), sizes,
}, null, 1), 'utf8');

console.log(`关卡 ${snap.levelKey}｜棋盘 ${cards.length} 张｜卡槽 ${p.inSlot.length} 张`);
console.log(`输出 ${OUT}`);

/* ---- 类型分布 ---- */
const byType = {};
for (const c of cards) byType[c.type] = (byType[c.type] || 0) + 1;
const bad = Object.entries(byType).filter(([, n]) => n % 3 !== 0);
console.log(`类型 ${Object.keys(byType).length} 种｜张数 ${JSON.stringify(byType)}`);
console.log(bad.length ? `⚠ 这些类型不是 3 的倍数：${JSON.stringify(bad)}` : '类型张数都是 3 的倍数 ✓');

/* ---- 同层坐标重复 ---- */
const key = (c) => `${c.layer}:${c.rolNum}:${c.rowNum}`;
const dup = {};
for (const c of cards) dup[key(c)] = (dup[key(c)] || 0) + 1;
const dups = Object.entries(dup).filter(([, n]) => n > 1);
console.log(dups.length ? `⚠ 同层坐标重复 ${dups.length} 处：${JSON.stringify(dups.slice(0, 8))}` : '同层坐标无重复 ✓');

/* ---- 尺寸 ---- */
const sz = Object.values(sizes).slice(0, 6);
console.log(`节点尺寸样例：${JSON.stringify(sz)}`);
const layers = [...new Set(cards.map((c) => c.layer))].sort((a, b) => a - b);
console.log(`层：${layers.join(',')}｜每层张数 ${layers.map((L) => cards.filter((c) => c.layer === L).length).join(',')}`);

/* ---- 坐标步长 ---- */
const xs = [...new Set(cards.map((c) => c.rolNum))].sort((a, b) => a - b);
const ys = [...new Set(cards.map((c) => c.rowNum))].sort((a, b) => a - b);
const gaps = (arr) => [...new Set(arr.slice(1).map((v, i) => v - arr[i]))].sort((a, b) => a - b);
console.log(`rolNum 取值 ${xs.length} 个，步长 ${JSON.stringify(gaps(xs))}`);
console.log(`rowNum 取值 ${ys.length} 个，步长 ${JSON.stringify(gaps(ys))}`);
console.log(`亮牌 ${cards.filter((c) => c.light).length} 张`);

/* ---- 遮挡模型自检：不同 CARD_SIZE 下和 isShowLight 的重合度 ---- */
const lightIds = new Set(cards.filter((c) => c.light).map((c) => c.id));
console.log('\nCARD_SIZE  模型可点  实际亮牌  交集  多判  漏判');
for (const size of [4, 5, 6, 7, 8, 9, 10, 12, 16]) {
  const f = new Set(freeSet(cards, size));
  let inter = 0, extra = 0, miss = 0;
  for (const id of f) inter += lightIds.has(id) ? 1 : 0;
  extra = f.size - inter;
  miss = lightIds.size - inter;
  console.log(`${String(size).padStart(6)}  ${String(f.size).padStart(8)}  ${String(lightIds.size).padStart(8)}  ${String(inter).padStart(4)}  ${String(extra).padStart(4)}  ${String(miss).padStart(4)}`);
}

/* ---- 贪心清盘：不计卡槽，看有没有解不开的死锁核 ---- */
function greedyCore(size) {
  const blockedBy = cards.map((c) => {
    const out = [];
    cards.forEach((o, j) => {
      if (o.layer > c.layer
        && Math.abs(o.rolNum - c.rolNum) < size
        && Math.abs(o.rowNum - c.rowNum) < size) out.push(j);
    });
    return out;
  });
  const removed = new Array(cards.length).fill(false);
  let n = 0;
  for (;;) {
    let hit = false;
    for (let i = 0; i < cards.length; i++) {
      if (removed[i]) continue;
      if (blockedBy[i].every((u) => removed[u])) { removed[i] = true; n++; hit = true; }
    }
    if (!hit) break;
  }
  return { total: cards.length, removed: n, left: cards.length - n };
}
console.log('\n不计卡槽的贪心清盘（只看遮挡关系，能不能清空）：');
for (const size of [6, 8, 10]) {
  const r = greedyCore(size);
  console.log(`  CARD_SIZE=${size}: 清掉 ${r.removed}/${r.total}，剩 ${r.left}`);
}

close();
