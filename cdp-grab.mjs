/**
 * 通过 WMPFDebugger 的 CDP 代理（默认 ws://127.0.0.1:62000）进到小游戏的 JS 上下文，
 * 把当前牌局读出来。
 *
 * 用法:
 *   node cdp-grab.mjs                # 探测：打印找到的棋盘组件与可用字段
 *   node cdp-grab.mjs --save         # 提取：写出 web/data/live.json
 */
const CDP_URL = process.env.CDP_URL || 'ws://127.0.0.1:16200';
const SAVE = process.argv.includes('--save');

const PROBE = `(function(){
  var out = {ccType: typeof cc, sceneType: 'none', boards: []};
  try {
    if (typeof cc === 'undefined') return {error: 'no cc global'};
    var scene = cc.director && cc.director.getScene();
    if (!scene) return {error: 'no scene'};
    out.sceneType = scene.name || 'unnamed';
    var stack = [scene], guard = 0;
    while (stack.length && guard++ < 20000) {
      var n = stack.pop();
      var comps = n._components || [];
      for (var i = 0; i < comps.length; i++) {
        var c = comps[i];
        if (!c) continue;
        if (c.nowLevelBlockObj !== undefined && c.nowLevelData !== undefined) {
          var nd = c.nowLevelData || {};
          var ld = nd.levelData || nd;
          var lvKeys = Object.keys(ld || {});
          var seed = null;
          try { seed = c.parentComp && c.parentComp.mapSeed; } catch (e) {}
          var playInfo = null;
          try {
            var p = c.parentComp && c.parentComp.serverMapPlayInfo;
            if (p) { playInfo = {}; for (var k in p) { if (typeof p[k] !== 'object') playInfo[k] = p[k]; } }
          } catch (e) {}
          out.boards.push({
            node: (c.node && c.node.name) || '?',
            dataKeys: Object.keys(nd),
            layerCount: lvKeys.length,
            cardCount: lvKeys.reduce(function(a, k){ return a + (ld[k] && ld[k].length || 0); }, 0),
            sampleCard: lvKeys.length ? JSON.stringify(ld[lvKeys[0]][0]) : null,
            blockTypeArrLen: Array.isArray(c.blockTypeArr) ? c.blockTypeArr.length : null,
            blockTypeSample: Array.isArray(c.blockTypeArr) ? c.blockTypeArr.slice(0, 12) : null,
            mapSeed: seed,
            playInfo: playInfo,
            blockedLayers: Object.keys(c.nowLevelBlockObj || {}).length
          });
        }
      }
      var kids = n.children || [];
      for (var j = 0; j < kids.length; j++) stack.push(kids[j]);
    }
  } catch (e) { out.error = String(e && e.message || e); }
  return out;
})()`;

const EXTRACT = `(function(){
  try {
    if (typeof cc === 'undefined') return {error: 'no cc global'};
    var scene = cc.director && cc.director.getScene();
    if (!scene) return {error: 'no scene'};
    var stack = [scene], guard = 0, best = null;
    while (stack.length && guard++ < 20000) {
      var n = stack.pop();
      var comps = n._components || [];
      for (var i = 0; i < comps.length; i++) {
        var c = comps[i];
        if (!c || c.nowLevelBlockObj === undefined || c.nowLevelData === undefined) continue;
        var nd = c.nowLevelData || {};
        var ld = nd.levelData || nd;
        var keys = Object.keys(ld || {});
        var total = keys.reduce(function(a, k){ return a + (ld[k] && ld[k].length || 0); }, 0);
        if (!best || total > best.total) best = {c: c, ld: ld, keys: keys, total: total};
      }
      var kids = n.children || [];
      for (var j = 0; j < kids.length; j++) stack.push(kids[j]);
    }
    if (!best) return {error: 'no board component'};

    var levelData = {}, unassigned = 0;
    for (var ki = 0; ki < best.keys.length; ki++) {
      var k = best.keys[ki];
      var arr = best.ld[k] || [];
      levelData[k] = [];
      for (var ai = 0; ai < arr.length; ai++) {
        var card = arr[ai];
        var t = Number(card.type);
        if (!t) unassigned++;
        levelData[k].push({
          id: String(card.id),
          type: t,
          rolNum: Number(card.rolNum),
          rowNum: Number(card.rowNum),
          layerNum: Number(card.layerNum !== undefined ? card.layerNum : k)
        });
      }
    }
    var seed = null;
    try { seed = best.c.parentComp && best.c.parentComp.mapSeed; } catch (e) {}
    return {levelData: levelData, total: best.total, unassigned: unassigned,
            mapSeed: seed, blockTypeArrLen: Array.isArray(best.c.blockTypeArr) ? best.c.blockTypeArr.length : null};
  } catch (e) { return {error: String(e && e.message || e)}; }
})()`;

function rpc(ws, method, params, timeoutMs = 8000) {
  const id = ++rpc.seq;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${method} 超时`)), timeoutMs);
    const onMsg = (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m.id !== id) return;
      clearTimeout(t);
      ws.removeEventListener('message', onMsg);
      if (m.error) reject(new Error(`${method}: ${m.error.message || JSON.stringify(m.error)}`));
      else resolve(m.result);
    };
    ws.addEventListener('message', onMsg);
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
}
rpc.seq = 0;

async function main() {
  const ws = new WebSocket(CDP_URL);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', () => rej(new Error(`连不上 ${CDP_URL}，WMPFDebugger 起来了吗？`)), { once: true });
    setTimeout(() => rej(new Error('连接超时')), 8000);
  });

  const contexts = [];
  ws.addEventListener('message', (ev) => {
    let m;
    try { m = JSON.parse(ev.data); } catch { return; }
    if (m.method === 'Runtime.executionContextCreated') contexts.push(m.params.context);
  });
  await rpc(ws, 'Runtime.enable').catch(() => {});
  await new Promise((r) => setTimeout(r, 1500));

  const expr = SAVE ? EXTRACT : PROBE;
  // 正常路径用 executionContextCreated 事件给出的 context；
  // 拿不到就暴力试 1..10 —— 小游戏通常就 2~4 个上下文，成本极低。
  const targets = contexts.length ? contexts.slice() : [];
  if (!targets.length) {
    console.log('未收到上下文事件，改为逐个探测 contextId');
    for (let i = 1; i <= 10; i++) targets.push({ id: i, name: 'probe' });
    targets.push({ id: undefined, name: 'default' });
  }
  let done = false;

  for (const ctx of targets) {
    const params = { expression: expr, returnByValue: true, awaitPromise: false };
    if (ctx.id !== undefined) params.contextId = ctx.id;
    try {
      const r = await rpc(ws, 'Runtime.evaluate', params);
      const v = r.result && r.result.value;
      if (!v || v.error) {
        const msg = v ? v.error : (r.result && r.result.description) || '空结果';
        console.log(`[ctx ${ctx.id} ${ctx.name || ''}] 跳过：${String(msg).slice(0, 90)}`);
        continue;
      }
      if (!SAVE) {
        console.log(`\n===== 上下文 ${ctx.id} (${ctx.name || ''}) =====`);
        console.log(JSON.stringify(v, null, 2).slice(0, 4000));
        done = true;
        break;
      }
      if (!v.levelData) { console.log(`[ctx ${ctx.id}] 无牌局`); continue; }
      console.log(`找到一个牌局：${v.total} 张，未分配类型 ${v.unassigned} 张，层 ${Object.keys(v.levelData).length}`);
      if (v.unassigned) console.log('⚠ 有 type=0 的牌，这份数据不完整');
      const out = {
        levelData: v.levelData,
        source: `WMPFDebugger CDP ctx=${ctx.id}`,
        mapSeed: v.mapSeed,
        quality: { cards: v.total, unassigned: v.unassigned },
        grabbedAt: new Date().toISOString(),
      };
      const fs = await import('node:fs');
      const path = 'C:/Users/Echo/Desktop/WorkBuddy/sheepscope/web/data/live.json';
      fs.writeFileSync(path, JSON.stringify(out, null, 1), 'utf8');
      console.log('已写出', path);
      done = true;
      break;
    } catch (e) {
      console.log(`[ctx ${ctx.id}] 失败：${e.message}`);
    }
  }

  ws.close();
  if (!done) {
    console.log('\n没取到。检查：①小程序是否已启动 ②启动顺序是否是「先工具后小程序」');
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error('出错:', e.message);
  process.exit(1);
});
