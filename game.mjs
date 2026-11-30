/**
 * 游戏桥：CDP 连接、局面快照、坐标换算、点击、重开本关。
 *
 * 只依赖 Node 内置 WebSocket（Node 22+）。供 click-test.mjs / autoclick.mjs 复用。
 */

export const CDP_URL = process.env.CDP_URL || 'ws://127.0.0.1:16200';

/** 牌面边长（关卡数据坐标）。rolNum/rowNum 的最小间隔是 4，同层相邻牌间距 8。
 *  这个值和 sheepscope/board.mjs 的 CARD_SIZE 必须一致 —— 本文件是独立拷贝进 payload 的，
 *  没法 import，所以在这儿写一份常量。 */
export const CARD_SIZE = 8;

/* ---------- CDP 基础 ---------- */

export async function connect(url = CDP_URL) {
  const ws = new WebSocket(url);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', () => rej(new Error(`连不上调试端口 ${url}（先双击 start-debugger.bat，并重启小游戏）`)), { once: true });
    setTimeout(() => rej(new Error('CDP 连接超时')), 8000);
  });

  let seq = 0;
  const rpc = (method, params = {}, timeoutMs = 15000) => {
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const onMsg = (ev) => {
        let m;
        try { m = JSON.parse(ev.data); } catch { return; }
        if (m.id !== id) return;
        clearTimeout(t);
        ws.removeEventListener('message', onMsg);
        if (m.error) reject(new Error(m.error.message || JSON.stringify(m.error)));
        else resolve(m.result);
      };
      // 超时也必须把监听摘掉，否则每超时一次就漏一个 listener，
      // 跑久了会刷 MaxListenersExceededWarning
      const t = setTimeout(() => {
        ws.removeEventListener('message', onMsg);
        reject(new Error(`${method} 超时`));
      }, timeoutMs);
      ws.addEventListener('message', onMsg);
      ws.send(JSON.stringify({ id, method, params }));
    });
  };

  return { ws, rpc, close: () => ws.close() };
}

/** 找到有 cc 的那个 executionContext（每次重启游戏 id 会变，就暴力试）
 *
 * 小游戏不一定马上连上：调试器起来了、但游戏还没打开时，这里会一直等着。
 * 所以带个可选的等待上限和进度回调，别让界面干等 50 秒一句话不说。
 */
export async function findGameContext(rpc, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 150000;
  const attMs = opts.attMs ?? 1500; // 单次探测的超时：没上下文时每个 id 都要等满，探头要快
  const say = opts.say ?? (() => {});
  const t0 = Date.now();
  let lastTell = 0;

  const probe = async () => {
    for (let id = 1; id <= 12; id++) {
      try {
        const r = await rpc('Runtime.evaluate', {
          expression: 'typeof cc !== "undefined" && cc.director && !!cc.director.getScene()',
          returnByValue: true,
          contextId: id,
        }, attMs);
        if (r.result && r.result.value === true) return id;
      } catch { /* 这个 id 不存在，继续 */ }
    }
    return 0;
  };

  for (;;) {
    const id = await probe();
    if (id) return id;
    const el = Date.now() - t0;
    if (el >= timeoutMs) {
      throw new Error('小游戏没连上调试器：把《羊了个羊》完全关掉，再从微信重新打开' +
        '（调试器只在它启动的那一刻注入，已经在跑的要重开才生效）');
    }
    if (el - lastTell >= 5000) {
      lastTell = el;
      say(`等待小游戏连接… ${Math.round(el / 1000)}s（现在去微信里打开《羊了个羊》）`);
    }
    await new Promise((r) => setTimeout(r, 800));
  }
}

/** 在游戏上下文里求值，返回 JS 值 */
export async function evalIn(rpc, ctxId, expression) {
  const r = await rpc('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
    contextId: ctxId,
  }, 20000);
  if (r.exceptionDetails) {
    const d = r.exceptionDetails.exception && r.exceptionDetails.exception.description;
    throw new Error(String(d || r.exceptionDetails.text).split('\n')[0]);
  }
  return r.result && r.result.value;
}

/* ---------- 局面快照 ---------- */

const SNAPSHOT_JS = `(function(){
  if (typeof cc === 'undefined' || !cc.director || !cc.director.getScene()) return {error:'no cc'};
  var scene = cc.director.getScene();
  var stack=[scene], board=null, guard=0;
  while(stack.length && guard++<40000){
    var n=stack.pop(); var cs=n._components||[];
    for(var i=0;i<cs.length;i++){var c=cs[i]; if(c&&c.nowLevelData&&c.nowLevelBlockObj!==undefined){board=c;break;}}
    if(board) break;
    var k=n.children||[]; for(var j=0;j<k.length;j++) stack.push(k[j]);
  }
  if(!board) return {error:'no board'};

  var cards=[], st2=[scene], g2=0, slotNodes=[];
  while(st2.length && g2++<80000){
    var nd=st2.pop(), cs2=nd._components||[];
    for(var i2=0;i2<cs2.length;i2++){
      var cc2=cs2[i2];
      if(!cc2 || !cc2.cardDataObj || cc2.currentParent===undefined) continue;
      var d=cc2.cardDataObj;
      var wp=nd.convertToWorldSpaceAR(cc.v2(0,0));
      cards.push({id:d.id, type:d.type, layer:d.layerNum, rolNum:d.rolNum, rowNum:d.rowNum,
                  parent:cc2.currentParent, light:!!cc2.isShowLight,
                  wx:Math.round(wp.x*100)/100, wy:Math.round(wp.y*100)/100});
    }
    /* 顺手把「卡槽容器」的结构带回去。
     * 格数最硬的线索是结构而不是字段名：卡槽是一排固定数量的格位节点，
     * 名字通常是 slot0..slotN / item0..itemN。数这个比猜 slotNum 靠谱。
     * 只收名字像卡槽的节点，最多 12 个，免得整个场景树搬回来。 */
    var nm=String(nd.name||'');
    if(slotNodes.length<12 && /crush|slot|tray|卡槽/i.test(nm)){
      var kk=nd.children||[], kn=[];
      for(var q=0;q<kk.length&&q<16;q++) kn.push(String(kk[q].name||''));
      slotNodes.push({name:nm, n:kk.length, kids:kn});
    }
    var ch=nd.children||[];
    for(var j2=0;j2<ch.length;j2++) st2.push(ch[j2]);
  }

  var pc=board.parentComp;
  var cvs=document.querySelector('canvas');
  var rect=cvs?cvs.getBoundingClientRect():null;
  var rx=0, ry=0, rw=0, rh=0;
  if(rect){
    rx = (rect.left!==undefined?rect.left:(rect.x!==undefined?rect.x:0)) || 0;
    ry = (rect.top!==undefined?rect.top:(rect.y!==undefined?rect.y:0)) || 0;
    rw = rect.width||0; rh = rect.height||0;
  }
  // 把 parentComp 和 nowLevelData 上所有「看起来像槽位容量」的数值字段都带出来。
  // 不在这儿猜哪个是真的 —— 不同关卡（每天第一把 8 槽、后续 7 槽）字段名可能不同，
  // 全带回去让 autoflow 用 detectSlotCount() 挑。下面 keysOnly 只摘数值/短字符串，
  // 免得把整个组件 dump 回来（又会带上循环引用，JSON.stringify 直接炸）。
  function dumpScalarFields(obj) {
    var out = {};
    if (!obj) return out;
    for (var k in obj) {
      if (k.charAt(0) === '_') continue;
      try {
        var v = obj[k];
        if (typeof v === 'number' || typeof v === 'boolean') out[k] = v;
        else if (typeof v === 'string' && v.length < 30) out[k] = v;
      } catch(e) {}
    }
    return out;
  }
  var pcFields = pc ? dumpScalarFields(pc) : {};
  var lvFields = board.nowLevelData ? dumpScalarFields(board.nowLevelData) : {};
  return {
    view:{winW:cc.winSize.width, winH:cc.winSize.height,
          scaleX:cc.view._scaleX, scaleY:cc.view._scaleY, dpr:cc.view._devicePixelRatio,
          rectX:rx, rectY:ry, rectW:rw, rectH:rh,
          frameW:cc.view.getFrameSize().width, frameH:cc.view.getFrameSize().height},
    levelKey:(board.nowLevelData&&board.nowLevelData.levelKey)||null,
    cards:cards,
    restCount:pc?pc.restCount:null,
    totalCount:pc?pc.totalCount:null,
    gameIsWin:pc?pc.gameIsWin:null,
    gameIsStop:pc?pc.gameIsStop:null,
    isGameOver:pc?pc.isGameOver:null,
    pcFields:pcFields,
    lvFields:lvFields,
    slotNodes:slotNodes
  };
})()`;

export async function snapshot(rpc, ctxId) {
  const s = await evalIn(rpc, ctxId, SNAPSHOT_JS);
  if (!s || s.error) throw new Error('快照失败: ' + (s && s.error));
  return s;
}

/** 局面里还在棋盘上的牌 / 在卡槽里的牌 */
export function partition(snap) {
  const onBoard = snap.cards.filter((c) => c.parent === 'chessboard');
  const inSlot = snap.cards.filter((c) => c.parent === 'crushArea');
  const inMoveOut = snap.cards.filter((c) => c.parent === 'moveOutArea');
  return { onBoard, inSlot, inMoveOut };
}

/**
 * 从快照里读出这一关的卡槽格数，并说明依据。
 *
 * 用户实测（2026-11-24）：每天第一把是 8 槽，后续关卡都是 7 槽。
 *
 * 这里有个容易搞混的地方，值得写下来：
 *   「7 槽能解开的，8 槽一定也能解开」—— 可解集合随格数单调变大，S(7) ⊆ S(8)。
 *   所以**按小格数去搜**永远是安全的：解出来的走法在更宽的槽里一定合法，
 *   代价只是「8 槽能解、7 槽解不开」的那部分局会被漏掉。
 *   但**按小格数去执行/判爆**就是致命的：8 槽关里合法的第 7 张会被当成爆槽，
 *   求解器刚算出来的合规解被自己蹬掉。这两件事必须分开。
 *
 * 所以本函数只服务「求解预算」和日志，执行层不拿它当唯一判停依据
 * （执行层看游戏自己的 gameIsStop/isGameOver，见 playIds）。
 *
 * 取值策略：多个来源给出不同结果时取**最小**的那个（保守求解），
 * 并把所有来源一起报出来，真跑的时候一眼能看出哪个信号是坏的。
 *
 * @returns {{count:number, from:string, all:Array<{from:string, n:number}>}}
 */
export function detectSlotInfo(snap) {
  const all = [];
  const push = (from, n) => {
    if (typeof n === 'number' && n >= 5 && n <= 12) all.push({ from, n });
  };

  /* 1) 字段名精确匹配。名字对得上最可信 */
  const named = [
    'slotNum', 'slotCount', 'slotLimit', 'slotMaxNum',
    'maxSlot', 'maxSlotNum', 'crushSlotNum', 'crushSlotCount',
    'chessSlotNum', 'trayLimit', 'slotSize',
  ];
  const fields = [snap.lvFields || {}, snap.pcFields || {}];
  for (const [fi, f] of fields.entries()) {
    for (const k of named) push(`${fi ? 'pc' : 'lv'}.${k}`, f[k]);
  }

  /* 2) 结构：卡槽容器下面那排格位节点。
   *    判据是「子节点名字有统一的 slot/item/pos + 编号」，长度就是格数。
   *    只数名字长得像格位的子节点 —— 直接取 children.length 会把
   *    「已经放进槽的牌」也算进去，那个数随时在变，不能当容量。 */
  for (const node of snap.slotNodes || []) {
    const kids = node.kids || [];
    const seq = kids.filter((k) => /^(slot|item|pos|grid|cell)[-_]?\d+$/i.test(String(k).trim()));
    if (seq.length >= 5 && seq.length <= 12) push(`node ${node.name} 的 ${seq.length} 个格位`, seq.length);
  }

  /* 3) 运行时证据（这条最硬，优先于任何字段名）。
   *    卡槽里已经有 7 张、游戏还没判负 → 这一关只可能是 8 格；
   *    7 格关卡放到第 7 张当场就输了，活不到这一眼。
   *    反过来「7 张 + 已判负」就是 7 格，也不会误判。 */
  const inSlot = (snap.cards || []).filter((c) => c.parent === 'crushArea').length;
  const over = snap.gameIsStop || snap.gameIsOver;
  if (inSlot >= 7 && !over) push(`运行时：卡槽 ${inSlot} 张仍未判负`, 8);

  /* 注意：这里**没有**「扫所有数值字段里恰好等于 7 或 8」的兜底。
   * 曾经有，结果 `lv.widthNum=8`（画面宽度参数）被当成槽位格数，
   * 7 格关卡按 8 格去解 —— 解出来的每一步都超一格，点下去第 7 步就爆，
   * 日志里表现为「点了 0~1 步，卡槽将满」，整局报废。
   * 字段名对不上、结构看不出来、也没抓到运行时证据时，宁可回落 7：
   * 7 格是常态，猜错成 8 的代价（解全废）比猜错成 7（8 格关漏解一轮）大得多。 */

  if (!all.length) return { count: 7, from: '兜底 7（无可靠信号）', all };

  // 取最小：保守求解，宁可漏解也不给出会被判负的走法
  const count = Math.min(...all.map((a) => a.n));
  const src = all.filter((a) => a.n === count).map((a) => `${a.from}=${a.n}`);
  const conflict = all.some((a) => a.n !== count)
    ? `（另有 ${all.filter((a) => a.n !== count).map((a) => `${a.from}=${a.n}`).join('、')}，取小）`
    : '';
  return { count, from: src.join(' / ') + conflict, all };
}

/** 只要数值。求解器/日志里大量用到，保留这个薄包装。 */
export function detectSlotCount(snap) {
  return detectSlotInfo(snap).count;
}

/* ---------- 坐标换算 ---------- */

/**
 * 世界坐标 -> 视口 CSS 像素。
 * Cocos 世界坐标原点在左下、y 向上；画布按 _scaleX/_scaleY 缩放后以 dpr 作为后备存储比。
 */
export function worldToCss(wx, wy, view) {
  const k = view.dpr || 1;
  return {
    x: view.rectX + (wx * view.scaleX) / k,
    y: view.rectY + ((view.winH - wy) * view.scaleY) / k,
  };
}

/**
 * 校准 CDP Input 坐标系 -> 页面 clientX/clientY 的偏移。
 * WMPF 的 webview 顶部有 44px 的宿主区域，Input 坐标是宿主窗口坐标，比 clientY 多出这个偏移。
 * 用一次 touchStart + touchCancel 在左上角空域打一枪读回显，不触发任何游戏逻辑。
 */
export async function calibrate(rpc, ctxId) {
  await evalIn(rpc, ctxId, `(function(){
    if (window.__calHooked) return 1;
    window.__calHooked = 1;
    window.__cal = null;
    var t = document.querySelector('canvas') || window;
    t.addEventListener('touchstart', function(e){
      var p = (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]);
      if (p) window.__cal = { x: p.clientX, y: p.clientY };
    }, true);
    return 1;
  })()`);

  const IX = 9, IY = 41;
  await rpc('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: IX, y: IY, radiusX: 1, radiusY: 1, force: 1, id: 99 }] }, 6000);
  await rpc('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }, 6000);
  await sleep(150);
  const got = await evalIn(rpc, ctxId, 'window.__cal');
  if (!got || got.x == null) throw new Error('坐标校准失败：派发的触摸没有回显');
  return { dx: IX - got.x, dy: IY - got.y };
}

/* ---------- 点击 ---------- */

/** 在（视口 CSS）坐标处模拟一次触摸，offset 由 calibrate() 给出 */
export async function tap(rpc, x, y, offset = { dx: 0, dy: 0 }) {
  const p = { x: x + offset.dx, y: y + offset.dy, radiusX: 2, radiusY: 2, force: 1, id: 1 };
  await rpc('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] }, 6000);
  await sleep(30);
  await rpc('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, 6000);
}

/** 点一张牌：按 id 找到当前节点，换算坐标后触摸 */
export async function clickCard(rpc, snap, card, offset) {
  const p = worldToCss(card.wx, card.wy, snap.view);
  await tap(rpc, p.x, p.y, offset);
  return p;
}

/* ---------- 找按钮 / 点按钮 ---------- */

const VIEW_JS = `(function(){
  var cvs = document.querySelector('canvas');
  var rect = cvs ? cvs.getBoundingClientRect() : null;
  var rx=0, ry=0, rw=0, rh=0;
  if(rect){
    rx = (rect.left!==undefined?rect.left:(rect.x!==undefined?rect.x:0)) || 0;
    ry = (rect.top!==undefined?rect.top:(rect.y!==undefined?rect.y:0)) || 0;
    rw = rect.width||0; rh = rect.height||0;
  }
  return {winW:cc.winSize.width, winH:cc.winSize.height,
          scaleX:cc.view._scaleX, scaleY:cc.view._scaleY, dpr:cc.view._devicePixelRatio,
          rectX:rx, rectY:ry, rectW:rw, rectH:rh,
          frameW:cc.view.getFrameSize().width, frameH:cc.view.getFrameSize().height};
})()`;

/** 只读视图参数（不依赖棋盘，主界面/弹窗里也能用） */
export async function getView(rpc, ctxId) {
  return await evalIn(rpc, ctxId, VIEW_JS);
}

const FIND_NODES_JS = (nodeName, wantText, exact) => `(function(){
  var target = ${JSON.stringify(nodeName || '')};
  var wantText = ${JSON.stringify(wantText || '')};
  var exact = ${exact ? 'true' : 'false'};
  var scene = cc.director.getScene(), st=[scene], g=0, hits=[];
  while(st.length && g++<80000){
    var n=st.pop();
    if(!n.activeInHierarchy) continue;
    var matchedText=null, cs=n._components||[];
    for(var i=0;i<cs.length;i++){
      var c=cs[i];
      if(c && c.node===n && typeof c.string==='string' && c.string.length){
        if(wantText && (exact ? c.string===wantText : c.string.indexOf(wantText)>=0)){ matchedText=c.string; break; }
      }
    }
    if((target && n.name===target) || (wantText && matchedText!==null)){
      // 目标节点自己没监听时，往父级找最近的可点节点（文字标签常挂在按钮下面的子节点上）
      var cn=n, guard2=0;
      while(cn && !cn._touchListener && guard2++<6) cn=cn.parent;
      var clickable = !!(cn && cn._touchListener);
      var host = clickable ? cn : n;
      // 按钮上的文字常常挂在子节点里，顺手收集一份，用来区分「已加入羊群」和「再次挑战」
      var labels=[], st2=[n], g3=0;
      while(st2.length && g3++<12){
        var x=st2.pop(), xs=x._components||[];
        for(var q=0;q<xs.length;q++){
          var xc=xs[q];
          if(xc && xc.node===x && typeof xc.string==='string' && xc.string.length && labels.length<4) labels.push(xc.string);
        }
        var xch=x.children||[]; for(var w=0;w<xch.length;w++) st2.push(xch[w]);
      }
      var wp = host.convertToWorldSpaceAR(cc.v2(0,0));
      /* convertToWorldSpaceAR(0,0) 给的是**锚点**的世界坐标，不是节点中心。
       * 「- 点击跳过 -」那块遮罩锚点在底边（anchorY=0），锚点落在屏幕最下面
       * 十来个像素里，照着它点就点到屏幕边缘外了 —— 点了没反应，看着像卡死。
       * 所以把「节点中心」一起带回去，点击一律用中心。 */
      var wc = host.convertToWorldSpaceAR(
        cc.v2((0.5-(host.anchorX===undefined?0.5:host.anchorX))*host.width,
              (0.5-(host.anchorY===undefined?0.5:host.anchorY))*host.height));
      hits.push({name:host.name, matched:n.name, text:matchedText, label:labels.join(' '),
                 wx:wp.x, wy:wp.y, cx:wc.x, cy:wc.y, w:host.width, h:host.height, listener:clickable});
    }
    var ch=n.children||[];
    for(var j=0;j<ch.length;j++) st.push(ch[j]);
  }
  return hits;
})()`;

/** 按节点名或文字找节点，返回 [{name,wx,wy,w,h,listener,...}] */
export async function findNodes(rpc, ctxId, { node = '', text = '', exact = false } = {}) {
  return (await evalIn(rpc, ctxId, FIND_NODES_JS(node, text, exact))) || [];
}

/**
 * 把 findNodes 给出的节点换算成「该点的 CSS 坐标」。
 * 优先用节点中心；中心如果落在画布外（全屏遮罩锚点贴边那种），夹回画布内。
 */
export function nodePoint(t, view) {
  const wx = t.cx !== undefined ? t.cx : t.wx;
  const wy = t.cy !== undefined ? t.cy : t.wy;
  const p = worldToCss(wx, wy, view);
  if (view.rectW > 0 && view.rectH > 0) {
    const pad = 8;
    p.x = Math.min(Math.max(p.x, view.rectX + pad), view.rectX + view.rectW - pad);
    p.y = Math.min(Math.max(p.y, view.rectY + pad), view.rectY + view.rectH - pad);
  }
  return p;
}

/**
 * 点一个按钮。找不到 / 没有触摸监听就返回 null，不抛错。
 * spec: {node:'setUpBtn'} 或 {text:'放弃挑战', exact:true}
 */
export async function clickNode(rpc, ctxId, offset, spec, { index = 0, settleMs = 500 } = {}) {
  const hits = (await findNodes(rpc, ctxId, spec)).filter((h) => h.listener);
  const t = hits[index];
  if (!t) return null;
  const view = await getView(rpc, ctxId);
  const p = nodePoint(t, view);
  await tap(rpc, p.x, p.y, offset);
  await sleep(settleMs);
  return t;
}

/** 依次试几个候选，命中第一个能点的就点，返回点到的那个；都不行返回 null */
export async function clickAny(rpc, ctxId, offset, specs, opts = {}) {
  for (const spec of specs) {
    const t = await clickNode(rpc, ctxId, offset, spec, opts);
    if (t) return t;
  }
  return null;
}

/** 当前是否在牌局里（场景里有棋盘组件） */
export async function hasBoard(rpc, ctxId) {
  return !!(await boardStatus(rpc, ctxId));
}

/**
 * 从任何界面走回牌局。
 *
 * 实测路径：主界面（一堆 planet-btn/world-btn）→ 点 world-btn（大世界）
 *          → 大世界入口 begin-btn「再次挑战」→ 牌局。
 * 已经在对局里就直接返回，不动界面。
 */
export async function ensureInChallenge(rpc, ctxId, offset, log = () => {}) {
  if (await inPlay(rpc, ctxId)) return { ok: true, where: '已在牌局' };

  const tried = new Set();
  let idle = 0;
  for (let round = 0; round < 20; round++) {
    if (await inPlay(rpc, ctxId)) return { ok: true, where: '已进入牌局' };

    // 先清掉挡路的弹窗（分享 / 胜利），否则下面的入口按钮根本点不到
    if (await closeBlockers(rpc, ctxId, offset, log)) { idle = 0; continue; }

    /* 停在「复活吗 / 槽位已满」弹窗上：直接放弃复活 → 重新挑战，一步进新牌局。
     * 别去一个个试界面按钮 —— 之前试过点「放弃恢复」，点完落在一个既没进牌局、
     * 又找不到入口的中间态，最后报「进不去牌局」。 */
    const relive = await callNodeMethod(rpc, ctxId, 'failPop', 'giveUpReliveCb');
    if (relive.ok) {
      log('放弃复活');
      await sleep(1000);
      const rs = await callNodeMethod(rpc, ctxId, 'failPop', 'restartNodeFunc');
      if (rs.ok) { await sleep(2600); idle = 0; continue; }
    }

    const begin = (await findNodes(rpc, ctxId, { node: 'begin-btn' })).filter((h) => h.listener)[0];
    const sure = (await findNodes(rpc, ctxId, { node: 'sureBtn' })).filter((h) => h.listener)[0];
    const world = (await findNodes(rpc, ctxId, { node: 'world-btn' })).filter((h) => h.listener)[0];
    const giveup = (await findNodes(rpc, ctxId, { node: 'giveupBtn' })).filter((h) => h.listener)[0];

    // 候选按优先级排：能直接开局的按钮最优先，其次是大世界入口，最后才是放弃挑战。
    // 注意**不要**盲目点那个通用 begin-btn —— 它的 label 可能是「我的省份排名」，
    // 点下去会弹一个全屏排行榜，把后面的 world-btn 全挡住（实测就是这么卡住的）。
    const picks = [];
    if (begin && /再次挑战|开始挑战|开始游戏|继续挑战/.test(begin.label || '')) picks.push(['begin-btn', begin]);
    if (sure) picks.push(['sureBtn', sure]);
    if (world) picks.push(['world-btn', world]);
    if (giveup) picks.push(['giveupBtn', giveup]);

    const next = picks.find(([k]) => !tried.has(k));
    if (!next) {
      // 界面还在过场（gameLoading）里，按钮没挂出来，等一会儿再看
      // 大世界地图进关卡要播一段动画，3 秒可能还没挂出「再次挑战」，多等一会儿再放弃
      if (idle++ >= 16) break;
      await sleep(1200);
      continue;
    }
    idle = 0;
    const [key, t] = next;
    tried.add(key);
    log(`点「${(t.label || t.name).trim()}」`);
    const view = await getView(rpc, ctxId);
    const p = nodePoint(t, view);
    await tap(rpc, p.x, p.y, offset);
    await sleep(2200);
  }

  if (await inPlay(rpc, ctxId)) return { ok: true, where: '已进入牌局' };
  return { ok: false, where: '找不到进关入口' };
}

/* ---------- 棋盘概况 ---------- */

const INFO_JS = `(function(){
  var scene=cc.director.getScene(), st=[scene], board=null, g=0, hasSetUp=false;
  var onBoard=0, light=0;
  while(st.length && g++<40000){
    var n=st.pop(), cs=n._components||[];
    if(n.name==='setUpBtn' && n.activeInHierarchy) hasSetUp=true;
    for(var i=0;i<cs.length;i++){
      var c=cs[i];
      if(c && c.nowLevelData && c.nowLevelBlockObj!==undefined) board=c;
      if(c && c.cardDataObj && c.currentParent==='chessboard'){
        onBoard++;
        if(c.isShowLight) light++;
      }
    }
    var k=n.children||[]; for(var j=0;j<k.length;j++) st.push(k[j]);
  }
  if(!board) return {err:'no board'};
  var pc=board.parentComp, cnt=0;
  for(var L in board.nowLevelBlockObj){ var ln=board.nowLevelBlockObj[L]; if(!ln) continue;
    for(var r in ln){ var cell=ln[r]; if(cell) cnt += Object.keys(cell).length; } }
  var ld=board.nowLevelData||{};
  return {levelKey: ld.levelKey, blocks:cnt, layers:Object.keys(board.nowLevelBlockObj||{}).length,
          hasSetUp:hasSetUp, onBoard:onBoard, light:light,
          isGameOver: pc.isGameOver, gameIsWin: pc.gameIsWin,
          gameIsStop: pc.gameIsStop,
          rest: pc.restCount, total: pc.totalCount, countdown: pc.countdown};
})()`;

/** 轻量概况（比 snapshot 快很多，用于轮询界面状态）；不在牌局里返回 null */
export async function boardStatus(rpc, ctxId) {
  try {
    const r = await evalIn(rpc, ctxId, INFO_JS);
    return r && !r.err ? r : null;
  } catch { return null; }
}

/**
 * 是不是「正在打牌」。
 * 三个条件缺一不可：棋盘上摆着牌、界面上有对局内的设置按钮、至少有一张能点的亮牌。
 *
 * 不能用 isGameOver 判断——实测有牌可打的时候它也可能是 true（进关初期就会残留）。
 * setUpBtn 只有真正打牌时才挂出来，是最可靠的「在对局里」信号；
 * 亮牌数则把「放弃挑战后棋盘被清空、正在等过渡」的残骸排掉。
 */
export async function inPlay(rpc, ctxId) {
  const i = await boardStatus(rpc, ctxId);
  return !!(i && i.blocks > 0 && i.hasSetUp && i.light > 0);
}

/**
 * 等棋盘真的能点：牌摆好了、张数稳定、亮牌数连续两次一致。
 *
 * 换局 / 过关进新关之后，游戏会先播入场动画（一开始所有牌都是亮的，然后才暗下去），
 * 这段时间还容易把渲染线程占满导致 Runtime.evaluate 超时，所以要带重试地探。
 */
export async function waitBoardReady(rpc, ctxId, { timeoutMs = 30000, log = () => {} } = {}) {
  const t0 = Date.now();
  let prevN = -1, prevLight = -1, lastErr = '';
  while (Date.now() - t0 < timeoutMs) {
    let snap;
    try {
      snap = await snapshot(rpc, ctxId);
    } catch (e) {
      lastErr = String(e.message || e);
      await sleep(700);
      continue;
    }
    const p = partition(snap);
    const n = p.onBoard.length;
    const light = p.onBoard.filter((c) => c.light).length;
    if (n > 0 && light > 0 && n === prevN && light === prevLight) return snap;
    prevN = n; prevLight = light;
    await sleep(450);
  }
  log(`等棋盘就绪超时（最后错误：${lastErr || '无'}）`);
  return null;
}

/**
 * 换一局：放弃挑战 → 回到羊群地图 → 再次挑战。
 *
 * resetLevel 只是把同一局原样重摆，牌面一模一样；只有走过 UI 的「放弃挑战」再「再次挑战」
 * 才会重新洗牌。代价是整轮大世界从起点重开（本轮的关卡顺序会重走一遍）。
 *
 * 返回换局后的 boardInfo；中途任何一步找不到按钮都抛错，由调用方决定降级策略。
 */
/**
 * 清掉挡路的弹窗（「复活吗 / 获取道具」「槽位已满」这类）。
 *
 * 为什么要专门做：卡槽满了之后游戏会挂一个「复活吗 → 观看视频广告获得道具」的弹窗，
 * 它盖在界面上，连「设置」都点不开 —— 于是「放弃挑战」也失败，最后只能让人手动点。
 * 这些弹窗上都有一个 close-btn，点掉就行；「槽位已满」那个要先点「放弃复活」，
 * 里面的按钮才会激活。
 *
 * @returns {Promise<boolean>} 是否已经清干净
 */
export async function clearPopups(rpc, ctxId, offset, log = () => {}) {
  const activePops = () => getPops(rpc, ctxId);

  for (let round = 0; round < 4; round++) {
    const pops = await activePops();
    if (!pops.length) return true;
    log('清弹窗：' + pops.join(' / '));

    /* 关弹窗不要去点按钮 —— 这些弹窗上的按钮这会儿 activeInHierarchy=false，
     * 而 findNodes 只枚举 active 节点，模拟点击根本找不到它（实测点 close-btn / mask
     * 全部无效）。直接按「副作用从小到大」调组件方法最稳：
     *   close()          最干净，只关自己
     *   noBlockBtnFunc() 等价于 close() + handleCloseAction()，顺带处理关闭后的流程
     *   giveUpReliveCb() 「槽位已满」上放掉复活，里面的按钮才会激活
     * handleCloseAction 本身不关弹窗（实测 4 个方法都返回 ok 但界面纹丝不动），别单独调。 */
    const KILL = {
      getPropPop: ['noBlockBtnFunc', 'close', 'maskBtnFunc'],
      failPop: ['giveUpReliveCb', 'close'],
    };
    for (const name of pops) {
      const cands = KILL[name] || [];
      for (const m of cands) {
        const r = await callNodeMethod(rpc, ctxId, name, m);
        if (!r.ok) continue;
        await sleep(800);
        const still = await activePops();
        if (!still.includes(name)) { log(`   ${name} 已关闭（${m}）`); break; }
      }
    }
    await sleep(400);
  }

  const left = await activePops();
  if (left.length) log('还剩弹窗没关掉：' + left.join(' / '));
  return left.length === 0;
}

/**
 * 当前挂着的弹窗名（getPropPop / failPop）。
 *
 * 这是判断「卡槽爆了」唯一可靠的信号 —— 别用 isGameOver：实测这一关
 * isGameOver 一直是 true、restCount 一直是 0，而棋盘上 17 张牌张张能点。
 * 状态位在这游戏里是脏的，弹窗和牌本身才是真的。
 */
export async function getPops(rpc, ctxId) {
  return (await evalIn(rpc, ctxId, `(function(){
    function find(nm){
      var st=[cc.director.getScene()];
      while(st.length){ var x=st.pop(); if(!x) continue;
        if(x.name===nm) return x;
        var c=x.children||[]; for(var i=0;i<c.length;i++) st.push(c[i]); }
      return null;
    }
    var hits=[];
    ['getPropPop','failPop'].forEach(function(nm){
      var n=find(nm); if(n && n.activeInHierarchy) hits.push(nm);
    });
    return hits;
  })()`, 6000)) || [];
}

/** 界面上有没有这段文字（active 的节点才算） */
export async function hasText(rpc, ctxId, text) {
  try { return (await findNodes(rpc, ctxId, { text })).length > 0; } catch { return false; }
}

/**
 * 屏幕上是不是真的出现了「通关结算」。
 *
 * 为什么需要单独判：大世界是**连闯**的 —— 清完一副牌，游戏一句话不说就摆好
 * 下一副（实测 18 张清完直接变 318 张）。如果拿「牌面指纹变了」当通关，
 * 就会在只过了第一小关的时候报「通关 ✓」然后停下 —— 玩家那边就是
 * 「明明通关了却没奖励」：大世界的挑战根本没打完。
 *
 * 真结算才有这几样：胜利弹窗的「返回地图」(back-btn)、分享弹窗 (exit-btn)。
 * 连闯换关时这几样一个都不存在。
 */
export async function isSettled(rpc, ctxId) {
  try {
    if ((await findNodes(rpc, ctxId, { node: 'back-btn' })).length) return true;
    if ((await findNodes(rpc, ctxId, { node: 'exit-btn' })).length) return true;
    if (await hasText(rpc, ctxId, '返回地图')) return true;
    if (await hasText(rpc, ctxId, '恭喜')) return true;
  } catch { /* 读不到就当没结算 */ }
  return false;
}

/* ---------- 屏幕取证 ---------- */

/**
 * 把当前这一屏里**所有 active 节点**的名字 / 文字 / 是否按钮倒出来，
 * 顺便把名字里带 reward / gift / state 这类字眼的组件字段也抄一份。
 *
 * 为什么要这个：通关那一刻到底弹了什么，光靠「点了几个像素」永远说不清。
 * 实测「通关了但大世界的礼物还在、点进去也不能领」，猜了三种原因都不是定论 ——
 * 得看现场。这个函数就是留现场用的：打一局通关，把它存成 json，一眼就明白
 * 奖励弹窗叫什么、按钮文案是什么、有没有「领取」。
 *
 * 只返回 active 的节点（inactive 的是僵尸，没意义），总数封顶 6000，
 * 输出条目封顶 500，免得一次搬几十兆回来把 CDP 卡死。
 */
const DUMP_SCREEN_JS = `(function(){
  if (typeof cc === 'undefined' || !cc.director || !cc.director.getScene()) return {error:'no cc'};
  var scene = cc.director.getScene();
  var HOT = /reward|gift|award|prize|libao|lingqu|claim|hook|state|status|flag/i;
  function prim(v){
    var t = typeof v;
    if (t === 'string') return v.length > 48 ? v.slice(0,48) : v;
    if (t === 'number' || t === 'boolean') return v;
    return undefined;
  }
  function labelOf(c){
    var arr = [c.string, c._string, c.text];
    for (var i = 0; i < arr.length; i++) {
      if (typeof arr[i] === 'string' && arr[i].trim()) return arr[i].trim();
    }
    return '';
  }
  var out = [], total = 0, guard = 0;
  var stack = [{n:scene, p:''}];
  while (stack.length && guard++ < 6000) {
    var it = stack.pop(), n = it.n;
    if (!n || n.activeInHierarchy === false) continue;
    total++;
    var p = it.p ? it.p + '/' + n.name : n.name;
    var cs = n._components || [], text = '', btn = 0, fields = {};
    for (var i = 0; i < cs.length; i++) {
      var c = cs[i]; if (!c) continue;
      var s = labelOf(c);
      if (s) text = text ? text + ' | ' + s : s;
      if (!btn) { try { if (cc.Button && c instanceof cc.Button) btn = 1; } catch (e) {} }
      var cn = (c.constructor && c.constructor.name) || '';
      if (!HOT.test(n.name) && !HOT.test(cn)) continue;
      for (var k in c) {
        if (!Object.prototype.hasOwnProperty.call(c, k)) continue;
        if (k.charAt(0) === '_' || k === 'name' || k === 'node' || k === 'uuid') continue;
        if (!HOT.test(k)) continue;
        var v = prim(c[k]);
        if (v !== undefined && Object.keys(fields).length < 8) fields[k] = v;
      }
    }
    if (text || btn || Object.keys(fields).length) {
      if (out.length < 500) out.push({name:n.name, path:p, text:text, btn:btn, fields:fields});
    }
    var ch = n.children || [];
    for (var j = ch.length - 1; j >= 0; j--) stack.push({n:ch[j], p:p});
  }
  return {scene: scene.name, total: total, shown: out.length, nodes: out};
})()`;

/** 当前这一屏的结构快照（见 DUMP_SCREEN_JS 的说明） */
export async function dumpScreen(rpc, ctxId) {
  return (await evalIn(rpc, ctxId, DUMP_SCREEN_JS)) || { nodes: [] };
}

/**
 * 点掉「领取奖励」。
 *
 * 起因：有玩家反馈「通关了，大世界的礼物还在、点进去不能领」。翻遍收尾流程，
 * closeBlockers 只认「返回地图 / 放弃 / 重新开始 / close-btn」这几个 —— 如果
 * 结算屏上挂的是一个「领取 / 开心收下」按钮，我们一次都没点过它，直接靠
 * 连点「点击跳过」把整屏糊过去。奖励要么没入账，要么用户根本没看见。
 *
 * 所以收尾前先专门找这一组文案点一遍，「开心收下」是羊了个羊最常用的那个。
 * 只点「领取」类词，别加「确定」——那个到处都有，误点风险太大。
 */
const CLAIM_TEXTS = ['开心收下', '立即领取', '一键领取', '领取奖励', '确认领取', '点击领取', '领取'];

/**
 * @param {Set<string>} [skip] 已经点过的文案，收尾循环里反复调时用，免得对着
 *   一个点不掉的「领取」空转十几次。
 */
export async function claimReward(rpc, ctxId, offset, log = () => {}, skip = new Set()) {
  let n = 0;
  for (const text of CLAIM_TEXTS) {
    if (skip.has(text)) continue;
    let t = null;
    try { t = await clickNode(rpc, ctxId, offset, { text }, { settleMs: 900 }); } catch { t = null; }
    if (!t) continue;
    skip.add(text);
    n++;
    log(`点了「${text}」（领奖）`);
    await sleep(600);
  }
  return n;
}

/**
 * 通关后的收尾：把「皮肤动画 / 分享 / 胜利」这几屏全部点掉，直到界面上
 * 既没有「- 点击跳过 -」也没有弹窗为止。
 *
 * 为什么要循环：这些遮罩是**一屏接一屏**出现的（皮肤动画完了才是胜利弹窗，
 * 胜利弹窗完了才是分享），而且第一屏往往还在播入场动画，点早了会被吞掉。
 * 只点一次的实现（dismissWin）实测就卡在「皮肤动画」那屏上：
 * 日志里报了「跳过皮肤动画」，遮罩其实还在，于是后面找进关入口全部落空，
 * 整轮战绩打完却「进不去下一局」，直接停在那儿 —— 无限过关就断在这儿。
 */
export async function clearAfterWin(rpc, ctxId, offset, log = () => {}) {
  const claimed = new Set();
  for (let i = 0; i < 12; i++) {
    // 1) 复活 / 获取道具这类弹窗（组件方法关最稳）
    if ((await getPops(rpc, ctxId)).length) {
      await clearPopups(rpc, ctxId, offset, log);
      await sleep(500);
      continue;
    }
    /* 1.5) 结算屏上如果挂着「开心收下 / 领取」→ 先领，别糊过去。
     *      这一步原来根本不存在：收尾只认「返回地图 / 点击跳过」，
     *      奖励弹窗被连点顺手带走，玩家那边就成了「通关了但没奖励」。 */
    if (await claimReward(rpc, ctxId, offset, log, claimed)) {
      await sleep(700);
      continue;
    }
    // 2) 有按钮可点的：胜利弹窗「返回地图」、分享「不,谢谢」、右上角 X
    if (await closeBlockers(rpc, ctxId, offset, log) > 0) {
      await sleep(700);
      continue;
    }
    /* 3) 一个按钮都找不到，但还没回到牌局 —— 屏幕上多半是「- 点击跳过 -」过场遮罩。
     *    这块遮罩在对局中是**一直挂着**的，不能拿它判断「界面脏」；而且皮肤解锁那段
     *    动画要连点好几下才跳得完（实测 7 下才把胜利弹窗唤出来），所以允许多点几次，
     *    只是总轮数封顶，别在这儿打转。
     *    也因为它一直挂着，「点了没反应」没法当失败判据 —— 这一支就按「尽力」处理，
     *    不报错，交给后面的 ensureInChallenge 去判断到底进不进得去。 */
    if (!(await inPlay(rpc, ctxId))) {
      const t = await clickNode(rpc, ctxId, offset, { text: '点击跳过' }, { settleMs: 800 });
      if (t) { log('跳过过场遮罩'); await sleep(400); continue; }
    }
    return { ok: true, rounds: i };
  }
  return { ok: true, rounds: 12 };
}

/**
 * 跳过结算过场。
 *
 * 一关结束（不论通关还是判负）游戏会播一段过场，屏幕上挂着「- 点击跳过 -」，
 * 等玩家点一下才继续。
 *
 * 注意「- 点击跳过 -」是 skin-btn 的子标签，而 skin-btn 这块遮罩的锚点在**底边**
 * （anchorY=0），锚点世界坐标是 (375, 10) —— 照锚点点就是点在屏幕最底下十几个
 * 像素里，早出画布了，于是「点了没反应」，看着像卡死。所以这里三路都试：
 *   1) 标签节点的中心（正常情况）
 *   2) 那块遮罩自己的中心（锚点贴边时靠这个）
 *   3) 屏幕中心（全屏遮罩一般整屏收触摸）
 */
export async function skipTransition(rpc, ctxId, offset, log = () => {}) {
  const view = await getView(rpc, ctxId);
  const cands = [];
  const push = (wx, wy, why) => {
    if (typeof wx !== 'number' || typeof wy !== 'number') return;
    const p = worldToCss(wx, wy, view);
    if (view.rectW > 0 && view.rectH > 0) {
      p.x = Math.min(Math.max(p.x, view.rectX + 6), view.rectX + view.rectW - 6);
      p.y = Math.min(Math.max(p.y, view.rectY + 6), view.rectY + view.rectH - 6);
    }
    cands.push({ ...p, why });
  };

  let label = null;
  try { label = (await findNodes(rpc, ctxId, { text: '点击跳过' }))[0] || null; } catch { /* 读不到就点别处 */ }
  if (label) push(label.cx, label.cy, '「点击跳过」标签中心');
  try { const sk = (await findNodes(rpc, ctxId, { node: 'skin-btn' }))[0]; if (sk) push(sk.cx, sk.cy, 'skin-btn 遮罩中心'); } catch { }
  push((view.winW || 375) / 2, (view.winH || 667) / 2, '屏幕中心');
  if (view.rectW > 0) push(view.rectX + view.rectW / 2, view.rectY + view.rectH / 2, '画布中心');

  for (const c of cands) {
    await tap(rpc, c.x, c.y, offset);
    log(`点${c.why} @${Math.round(c.x)},${Math.round(c.y)}`);
    await sleep(700);
    // 过场真的跳掉了就收手，别在多处乱点把游戏点进别的界面
    const pops = await getPops(rpc, ctxId).catch(() => []);
    const bs = await boardStatus(rpc, ctxId).catch(() => null);
    if (bs && bs.light > 0 && !pops.length) return true;
  }
  return false;
}

/**
 * 把游戏从「点不动」的状态救回可打，由轻到重一级一级试。
 *
 * 起因：实机出现过 isGameOver=true、restCount=0、棋盘 17 张牌张张点得动，
 * 上层被那两个字段挡住，于是「点了 0 步」空转 89 轮。状态位在这游戏里是脏的，
 * 判「能不能打」只认一件事：棋盘上有没有亮牌、有没有失败弹窗盖着。
 *
 * 每一级之后都验一次；验不过才升级。最重一级是「放弃挑战换局」——
 * 那会把整轮从第 1 关重开，所以放最后。
 */
export async function recoverGame(rpc, ctxId, offset, log = () => {}) {
  const playable = async () => {
    const bs = await boardStatus(rpc, ctxId).catch(() => null);
    const pops = await getPops(rpc, ctxId).catch(() => []);
    return !!(bs && bs.light > 0 && !pops.length);
  };
  if (await playable()) return { ok: true, how: '局面本来就能打' };

  const steps = [
    ['关掉弹窗', async () => { await clearPopups(rpc, ctxId, offset, log); }],
    ['跳过结算过场', async () => { await skipTransition(rpc, ctxId, offset, log); }],
    ['点掉通关收尾', async () => {
      const r = await clearAfterWin(rpc, ctxId, offset, log);
      if (!r.ok) throw new Error('收尾屏没清干净');
    }],
    ['重摆本关', async () => { await resetLevel(rpc, ctxId); }],
    ['判负重开', async () => {
      const r = await suicideRound(rpc, ctxId, offset, log);
      if (!r.ok) throw new Error(r.why);
    }],
    ['放弃挑战换局', async () => { await newChallenge(rpc, ctxId, offset, log); }],
  ];
  for (const [how, fn] of steps) {
    try { await fn(); } catch (e) { log(`${how}失败：${e.message}`); continue; }
    await sleep(900);
    if (await playable()) return { ok: true, how };
  }
  return { ok: false, how: '确认过弹窗 / 过场 / 重摆 / 判负 / 换局，都没能让棋盘重新可点' };
}

export async function newChallenge(rpc, ctxId, offset, log = () => {}) {
  // 0) 先把挡路的弹窗清掉。卡片满了之后会挂「复活吗 / 获取道具」这类弹窗，
  //    它们盖在界面上，「设置」根本点不开 —— 于是「放弃挑战」也跟着失败，
  //    最后只能让人手动点掉。这一步就是把这个死结解开。
  await clearPopups(rpc, ctxId, offset, log);

  // 1) 如果人还在对局里，先走 设置 → 放弃挑战 → 二次确认
  if (await inPlay(rpc, ctxId)) {
    log('打开设置 → 放弃挑战');
    if (!(await clickNode(rpc, ctxId, offset, { node: 'setUpBtn' }, { settleMs: 700 }))) {
      throw new Error('没找到设置按钮 setUpBtn');
    }
    // 设置面板里的「放弃挑战」
    if (!(await clickNode(rpc, ctxId, offset, { node: 'returnMainBtn' }, { settleMs: 900 }))) {
      throw new Error('设置面板里没找到「放弃挑战」');
    }
    // 二次确认面板（同时有「再试试」和「放弃挑战」，务必点后者）
    const conf = await clickAny(rpc, ctxId, offset, [{ node: 'giveupBtn' }, { text: '放弃挑战', exact: true }], { settleMs: 1500 });
    if (!conf) throw new Error('确认弹窗里没找到「放弃挑战」按钮');
    log('已确认放弃');

    // 等对局真的结束（过渡期棋盘组件还在，只是被清空了，不能当成还在打）
    for (let i = 0; i < 30; i++) {
      if (!(await inPlay(rpc, ctxId))) break;
      await sleep(400);
    }
  }

  // 2) 回到大世界入口点「再次挑战」
  //    放弃挑战后会先挂一个 gameLoading 过场，按钮要等加载完才出来，先等入口按钮现身
  for (let i = 0; i < 40; i++) {
    const ready = await findNodes(rpc, ctxId, { node: 'begin-btn' })
      .then((h) => h.some((x) => x.listener))
      .catch(() => false);
    if (ready) break;
    await sleep(500);
  }
  let nav = { ok: false };
  for (let i = 0; i < 6 && !nav.ok; i++) {
    nav = await ensureInChallenge(rpc, ctxId, offset, log);
    if (!nav.ok) await sleep(1200);
  }
  if (!nav.ok) throw new Error('回不到牌局：' + nav.where);
  log(nav.where);

  // 3) 等棋盘真的能点（入场动画一开始所有牌都是亮的，稳定下来才能点）
  const ready = await waitBoardReady(rpc, ctxId, { timeoutMs: 30000, log });
  if (!ready) {
    const info = await boardStatus(rpc, ctxId);
    if (!info || !info.blocks) throw new Error('换局后棋盘没起来');
    log('棋盘已就绪但暂时没有亮牌，交给后续流程处理');
    return info;
  }
  return { levelKey: ready.levelKey, blocks: partition(ready).onBoard.length, snap: ready };
}

/* ---------- 通关收尾 ---------- */

/**
 * 关掉挡路的对话框（分享 / 胜利 / 通用弹窗 / 重启后的「继续上次对局」）。
 * 返回关掉了几个，0 表示没有。
 * 同一种弹窗每次调用最多点一次，避免在一直挂着的遮罩上空转。
 */
export async function closeBlockers(rpc, ctxId, offset, log = () => {}) {
  let n = 0;
  const steps = [
    [{ node: 'exit-btn' }, '关掉分享弹窗'],
    [{ text: '返回地图' }, '关掉胜利弹窗'],
    // 小游戏重启后常停在「继续上次对局」上，得点放弃才能回到地图重新开局。
    // 只在不在对局里的时候才会走到这儿，所以点「放弃」不会误伤正在打的牌。
    [{ text: '放弃', exact: true }, '放弃上一局'],
    [{ text: '放弃对局', exact: true }, '放弃上一局'],
    [{ text: '重新开始', exact: true }, '重新开始'],
    [{ node: 'close-btn' }, '关掉弹窗'],
  ];
  // 弹窗刚挂出来时那一两下点击会被入场动画吞掉，所以同一步允许重复点几次，
  // 但要有上限，免得对着一直挂着的按钮空转。
  const MAX_PER_STEP = 3;
  const tries = new Map();
  for (let i = 0; i < 14; i++) {
    if (await inPlay(rpc, ctxId)) break;
    let hit = false;
    for (const [spec, what] of steps) {
      const used = tries.get(what) || 0;
      if (used >= MAX_PER_STEP) continue;
      const t = await clickNode(rpc, ctxId, offset, spec, { settleMs: 900 });
      if (t) { tries.set(what, used + 1); log(what); n++; hit = true; break; }
    }
    if (!hit) break;
    await sleep(400);
  }
  return n;
}

/**
 * 直接结束这一局：把卡槽故意塞满，判负，然后在失败弹窗上点「重新开始」。
 *
 * 解不开的牌局没必要求解，也没必要走「设置 → 放弃挑战 → 二次确认」那一串
 * （实测那串按钮经常点不开）。这里用游戏自己的失败流程，几秒就换到一副新牌。
 */
/**
 * 直接调某个节点上组件的方法，绕开模拟点击。
 *
 * 为什么需要：有些弹窗（「槽位已满」就是）先播一段动画，期间里面的按钮全是
 * inactive 的，而 findNodes 只枚举 activeInHierarchy 的节点 —— 所以模拟点击
 * 既点不到按钮，也点不掉遮罩（实测连点屏幕中央 5 次毫无反应）。
 * 但组件上的回调是现成的，按方法名直接 call 最稳。
 *
 * 场景里同名节点不止一个（实测 cancelBtn 有 2 个：一个在 matchRootNode 下
 * 永远 inactive 且没有 callBack，另一个在 gameLayer 下才是真的）。所以这里
 * 枚举**所有**同名节点，优先挑 active 且带这个方法的那个 —— 只找第一个会
 * 撞到僵尸节点上，报「组件上没有 xxx」。
 *
 * @returns {{ok:boolean, why?:string}}
 */
export async function callNodeMethod(rpc, ctxId, nodeName, method) {
  const js = `(function(){
    function findAll(nm){
      var st=[cc.director.getScene()], out=[];
      while(st.length){ var x=st.pop(); if(!x) continue;
        if(x.name===nm) out.push(x);
        var c=x.children||[]; for(var i=0;i<c.length;i++) st.push(c[i]); }
      return out;
    }
    var all = findAll(${JSON.stringify(nodeName)});
    if(!all.length) return {ok:false, why:'没有节点 '+${JSON.stringify(nodeName)}};
    // active 的排前面：僵尸节点上同名方法往往是个空壳或根本不存在
    all.sort(function(a,b){ return (b.activeInHierarchy?1:0)-(a.activeInHierarchy?1:0); });
    var tried=0;
    for(var q=0;q<all.length;q++){
      var n=all[q], cs=n._components||[];
      for(var i=0;i<cs.length;i++){
        var c=cs[i];
        if(c && typeof c[${JSON.stringify(method)}]==='function'){
          tried++;
          try { c[${JSON.stringify(method)}](); return {ok:true, active:n.activeInHierarchy}; }
          catch(e){ if(tried>=3) return {ok:false, why:'调用抛错: '+e.message}; }
        }
      }
    }
    return {ok:false, why:'组件上没有 '+${JSON.stringify(method)}};
  })()`;
  return (await evalIn(rpc, ctxId, js, 8000)) || { ok: false, why: '无返回' };
}

/**
 * 一张牌现在能不能点：没有任何「层号更高、矩形相交」的牌还留在棋盘上。
 *
 * 不依赖游戏给的 isShowLight：那个标记在 267 张的大盘上经常长期是空的
 * （实测 suicideRound 里 filter(light) 一张都筛不出来，14 轮全是空转，
 *  卡槽一张没进，于是 failPop 根本不存在，最后报「判负也没走通」）。
 * 遮挡关系用几何算，跟求解器、planOk 用的是同一套判据，不会两处打架。
 */
export function freeOnBoard(onBoard) {
  const out = [];
  for (const c of onBoard) {
    let blocked = false;
    for (const o of onBoard) {
      if (o === c || o.id === c.id) continue;
      if (Number(o.layer) > Number(c.layer)
        && Math.abs(Number(o.rolNum) - Number(c.rolNum)) < CARD_SIZE
        && Math.abs(Number(o.rowNum) - Number(c.rowNum)) < CARD_SIZE) { blocked = true; break; }
    }
    if (!blocked) out.push(c);
  }
  return out;
}

/**
 * 一副牌读出来是不是「真的一副牌」。
 *
 * 为什么必须查：重开/换局那一瞬间两份棋盘会同时挂在场景树上，快照会把它们一起读进来
 * （实测读到过 531 张 = 267 + 264，两个盘的牌混在一起）。这种假局面喂给求解器只会
 * 白算一趟 —— 原生求解器直接 exit 1，我们自己的求解器则给出毫无意义的走法。
 *
 * 判据：
 *  1. 牌 id 不能重复。两盘叠加必然出现重复 id，这是最硬的信号。
 *  2. 每种类型「棋盘 + 卡槽」的张数合计必须是 3 的倍数。
 *     注意不能只看棋盘：发牌时每种类型都是三张一组，但打到一半时，卡槽里正压着
 *     1~2 张没凑满的同类型，这时棋盘上该类型就不是 3 的倍数了
 *     （实测 23:47 那轮就是拿「只看棋盘」当判据，把一个好好的残局连拒了 6 次）。
 *     棋盘 + 卡槽合计才恒为 3 的倍数：多出去的不是消掉的就是在槽里。
 */
export function boardSane(onBoard, inSlot = []) {
  if (!onBoard || !onBoard.length) return { ok: false, why: '棋盘是空的' };
  const ids = new Set();
  for (const c of onBoard) {
    if (ids.has(c.id)) return { ok: false, why: `牌 id 重复（${c.id}），读到的是两盘叠在一起` };
    ids.add(c.id);
  }
  const byType = new Map();
  for (const c of onBoard) byType.set(c.type, (byType.get(c.type) || 0) + 1);
  for (const c of inSlot) byType.set(c.type, (byType.get(c.type) || 0) + 1);
  for (const [t, n] of byType) {
    if (n % 3 !== 0) return { ok: false, why: `类型 ${t} 棋盘+卡槽共 ${n} 张，不是 3 的倍数` };
  }
  return { ok: true };
}

/**
 * 读一副可信的牌局：读到不合法就等一会儿重读。
 * 场景树在换局/重开后会有一段时间同时挂着新旧两盘，等它收干净就好。
 */
export async function snapshotBoard(rpc, ctxId, { tries = 6, gapMs = 700, log = () => {} } = {}) {
  let last = null;
  for (let i = 0; i < tries; i++) {
    const snap = await snapshot(rpc, ctxId);
    const p = partition(snap);
    const chk = boardSane(p.onBoard, p.inSlot);
    if (chk.ok) return { snap, ...p };
    last = chk.why;
    if (i === 0) log(`牌局读得不干净（${chk.why}），等场景收干净再读`);
    await sleep(gapMs);
  }
  throw new Error(`连续 ${tries} 次都读到不合法的牌局：${last}`);
}

export async function suicideRound(rpc, ctxId, offset, log = () => {}) {
  /* 先把棋盘等到「摆好了」。刚进关时还在播入场动画，这期间点牌会全部石沉大海 */
  try { await waitBoardReady(rpc, ctxId, { timeoutMs: 20000 }); } catch { }
  let told = false;
  for (let i = 0; i < 16; i++) {
    let snap;
    try { snap = await snapshot(rpc, ctxId); } catch { await sleep(400); continue; }
    const p = partition(snap);
    if (!p.onBoard.length) return { ok: true, why: '棋盘已空' };
    /* 判负之后就点不动了，再点也不会有反应，别空转。
     * 但**不能看 isGameOver** —— 实测这游戏在正常可打的关里 isGameOver 也常年是
     * true、restCount 恒为 0（点得动的牌就在盘上）。判停只认卡槽里的张数。 */
    if (p.inSlot.length >= detectSlotCount(snap)) break;
    if (!told) { log(`把卡槽塞满（现在 ${p.inSlot.length} 张）`); told = true; }

    const free = freeOnBoard(p.onBoard);
    if (!free.length) { await sleep(400); continue; }

    /* 手里每类几张，挑「放下去不会凑成三消」的：
     * 0 张最安全（放下去变 1 张），1 张也行（变 2 张），2 张绝对不碰 —— 那是三消。
     * 这样 7 槽关 7 步、8 槽关 8 步就能稳稳把卡槽压满，而不是靠运气 */
    const cnt = new Map();
    for (const c of p.inSlot) cnt.set(c.type, (cnt.get(c.type) || 0) + 1);
    const pick = free.find((c) => (cnt.get(c.type) || 0) === 0)
      || free.find((c) => (cnt.get(c.type) || 0) === 1)
      || free[0];
    // 参数别写错：clickCard 是 (rpc, snap, card, offset)，**没有 ctxId**。
    // 多传一个 ctxId 会让整组参数错位，于是每一轮都在点一个不存在的对象，静默失效。
    try { await clickCard(rpc, snap, pick, offset); } catch { /* 点空了下一轮再试 */ }
    await sleep(320);
  }

  /* 「槽位已满」弹窗分两段：
   *   第一段是「点击任意区域跳过」的动画，里面所有按钮都是 inactive 的；
   *   第二段才出来「重新挑战 / 返回地图」。
   * 跳过动画这一步模拟点击点不动，得直接调弹窗组件上的「放弃复活」回调
   * （giveUpReliveCb），调完按钮才激活。
   * 注意别错调 rebornGameCallBack —— 那是「用道具复活」，会把 3 张牌移出卡槽
   * 并弹「获取道具」，等于又回到对局里了。 */
  await sleep(400);
  const given = await callNodeMethod(rpc, ctxId, 'failPop', 'giveUpReliveCb');
  if (given.ok) log('放弃复活，放出「重新挑战」按钮');
  await sleep(1200);

  /* 也别去点「重新挑战」那个按钮本身 —— 它上面还盖着 failPop 自己的
   * 「点击任意区域跳过」层，触摸会被这层吞掉，点了完全没反应（实测卡槽一张不进、
   * inPlay 一直是 false）。直接调组件上的 restartNodeFunc 才是真正重开的。 */
  const rs = await callNodeMethod(rpc, ctxId, 'failPop', 'restartNodeFunc');
  if (rs.ok) {
    await sleep(2800);
    if (await inPlay(rpc, ctxId)) {
      log('点「重新挑战」重开本关');
      return { ok: true, why: '重新挑战' };
    }
  }
  const bk = await callNodeMethod(rpc, ctxId, 'failPop', 'backNodeFunc');
  if (bk.ok) {
    await sleep(2800);
    log('调「返回地图」退出对局');
    return { ok: true, why: '返回地图' };
  }
  return { ok: false, why: '放弃复活也调了，重新挑战/返回地图都没生效' };
}

/**
 * 通关后的一串收尾：皮肤解锁全屏动画（skin-btn「点击跳过」）→ 胜利弹窗「返回地图」
 * → 分享弹窗「不,谢谢」。
 *
 * 注意 skin-btn 这块遮罩在对局中也是一直挂着的（还把道具栏挡住了），
 * 所以它点一次就够，不能拿它当「有通关弹窗」的判据。
 */
export async function dismissWin(rpc, ctxId, offset, log = () => {}) {
  let n = 0;
  if (!(await inPlay(rpc, ctxId))) {
    const t = await clickNode(rpc, ctxId, offset, { node: 'skin-btn' }, { settleMs: 900 });
    if (t) {
      log('跳过皮肤动画');
      n++;
      await sleep(1500);   // 胜利弹窗要等动画结束才挂出来
    }
  }
  n += await closeBlockers(rpc, ctxId, offset, log);
  return n;
}

/* ---------- 重开本关 ---------- */

export async function resetLevel(rpc, ctxId, settleMs = 2500) {
  /* 重摆前后各数一次牌。
   * 只信「resetLevel 没抛错」是不够的 —— 实测 pc.resetLevel(playLevelNum) 在
   * 老关卡号已经失效时是个空操作：不抛错、也不重摆，棋盘一张不动，
   * 上层于是「重开成功」→ 下一轮还是残局 → 空转到额度用光。 */
  const countJs = `(function(){
    var scene=cc.director.getScene(), stack=[scene], board=null, guard=0;
    while(stack.length && guard++<40000){
      var n=stack.pop(), cs=n._components||[];
      for(var i=0;i<cs.length;i++){var c=cs[i]; if(c&&c.nowLevelData&&c.nowLevelBlockObj!==undefined){board=c;break;}}
      if(board) break;
      var k=n.children||[]; for(var j=0;j<k.length;j++) stack.push(k[j]);
    }
    if(!board) return {error:'no board'};
    var n2=0, obj=board.nowLevelBlockObj||{};
    for(var L in obj){
      var line=obj[L]; if(!line) continue;
      for(var r2 in line){ var cell=line[r2]; if(cell) n2 += Object.keys(cell).length; }
    }
    return {blocks:n2, levelKey:board.nowLevelData&&board.nowLevelData.levelKey,
            playLevelNum:board.parentComp.playLevelNum, isGameOver:board.parentComp.isGameOver,
            restCount:board.parentComp.restCount};
  })()`;

  const before = await evalIn(rpc, ctxId, countJs).catch(() => null);
  const r = await evalIn(rpc, ctxId, `(function(){
    var scene=cc.director.getScene(), stack=[scene], board=null, guard=0;
    while(stack.length && guard++<40000){
      var n=stack.pop(), cs=n._components||[];
      for(var i=0;i<cs.length;i++){var c=cs[i]; if(c&&c.nowLevelData&&c.nowLevelBlockObj!==undefined){board=c;break;}}
      if(board) break;
      var k=n.children||[]; for(var j=0;j<k.length;j++) stack.push(k[j]);
    }
    if(!board) return {error:'no board'};
    var pc=board.parentComp;
    var lv=pc.playLevelNum;
    pc.resetLevel(lv);
    return {ok:true, level:lv};
  })()`);
  if (!r || r.error) throw new Error('重开关卡失败: ' + (r && r.error));
  await sleep(settleMs);
  // resetLevel 不会重置 restCount 这个显示计数字段，补一下，免得界面上剩余张数错位
  const after = await evalIn(rpc, ctxId, `(function(){
    var scene=cc.director.getScene(), stack=[scene], board=null, guard=0;
    while(stack.length && guard++<40000){
      var n=stack.pop(), cs=n._components||[];
      for(var i=0;i<cs.length;i++){var c=cs[i]; if(c&&c.nowLevelData&&c.nowLevelBlockObj!==undefined){board=c;break;}}
      if(board) break;
      var k=n.children||[]; for(var j=0;j<k.length;j++) stack.push(k[j]);
    }
    if(!board) return {blocks:0};
    var n2=0, obj=board.nowLevelBlockObj||{};
    for(var L in obj){
      var line=obj[L]; if(!line) continue;
      for(var r2 in line){ var cell=line[r2]; if(cell) n2 += Object.keys(cell).length; }
    }
    board.parentComp.restCount = n2;
    board.parentComp.gameIsWin = false;
    return {blocks:n2, restCount:board.parentComp.restCount};
  })()`).catch(() => null);

  const b0 = before && typeof before.blocks === 'number' ? before.blocks : -1;
  const b1 = after && typeof after.blocks === 'number' ? after.blocks : -1;
  if (b1 >= 0 && b0 >= 0 && b1 <= b0) {
    throw new Error(`重摆没生效（重摆前 ${b0} 张，重摆后 ${b1} 张）`);
  }
  return { ok: true, level: r.level, blocks: b1, prevBlocks: b0 };
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
