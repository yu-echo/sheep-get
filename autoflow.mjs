/**
 * 全流程编排：取局 → 求解（多方案降级）→ 点击执行（自校验）→ 卡关判负重开 → 连打多局。
 *
 *   node autoflow.mjs                     # 打一局就停（默认 rounds=1）
 *   node autoflow.mjs --rounds=5          # 连续通关 5 局
 *   node autoflow.mjs --reset             # 先重开本关
 *   node autoflow.mjs --retry=8           # 卡关时最多判负重开 8 次
 *   node autoflow.mjs --json              # 每行输出 @@P {...} 供 GUI 解析
 *
 * 求解降级链：
 *   1. sheepscope 带记忆表的深度优先（小牌局能给出确定结论）
 *   2. sheepscope 回溯  ┐ 两者并行
 *   3. SheepSolver 原生 ┘
 *   4. 都不行 → 塞满卡槽判负 →（放弃复活）→ 重新挑战，直接重开本关
 *
 * 为什么「解不出来」优先换一副牌而不是加时间：
 *   7 槽关同一副牌本身可能就无解（实测同关 6 次洗牌解出 2 次，约 1/3）。
 *   对无解的牌多等 240 秒是白等，换一副反而几十秒见效。
 *   「放弃挑战 → 再次挑战」会不会重新洗牌有过反复：flow-test5 里连换 3 次拿到
 *   三种不同进度、第 4 副解出 267 步，说明能换；但也有三次同指纹的记录。
 *   所以换了没换由 deadBoards 的牌面指纹判定 —— 换不动的话第二次拿到同一副
 *   会直接跳过求解，不会把时间耗在重复计算上。
 */
import { existsSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { buildBoard, CARD_SIZE, SLOT_LIMIT } from '../sheepscope/src/board.mjs';
import { solve } from '../sheepscope/src/solver.mjs';
import { verify } from '../sheepscope/src/verify.mjs';
import { solveMulti } from '../sheepscope/src/fast.mjs';
import {
  connect, findGameContext, snapshot, partition, clickCard, calibrate, resetLevel, newChallenge,
  boardStatus, inPlay, ensureInChallenge, waitBoardReady, clickNode, suicideRound, sleep,
  boardSane, snapshotBoard, detectSlotCount, detectSlotInfo, clearPopups,
  recoverGame, getPops, clearAfterWin, dumpScreen, claimReward, isSettled,
} from './game.mjs';

/** 渲染线程偶尔被动画占满，读快照会超时；带几次重试再放弃 */
async function snapRetry(rpc, ctx, tries = 4) {
  let last;
  for (let i = 0; i < tries; i++) {
    try { return await snapshot(rpc, ctx); } catch (e) {
      last = e;
      if (i < tries - 1) await sleep(900);
    }
  }
  throw last;
}

/**
 * 通关那一瞬间把屏幕结构存档（node 名 + 文字 + 是否按钮）。
 *
 * 起因：「通关了但大世界礼物还在、点进去不能领」。到底结算屏上弹的是什么，
 * 只能看现场 —— 存成 work/win/win-NNN-时间.json，事后一眼能翻。
 * 顺带把带「奖励 / 领取 / 获得」字样的节点摘要打到日志里，不用翻文件也能看见。
 */
async function saveWinScene(rpc, ctx, n, round) {
  const d = await dumpScreen(rpc, ctx);
  const dir = resolve(WORK, 'win');
  mkdirSync(dir, { recursive: true });
  const f = resolve(dir, `win-${String(n).padStart(3, '0')}-r${round}-${Date.now()}.json`);
  writeFileSync(f, JSON.stringify(d, null, 2));
  const KEY = /reward|gift|award|prize|领取|收下|奖励|获得|通关/i;
  const hits = (d.nodes || []).filter((x) => KEY.test((x.text || '') + ' ' + (x.name || '')));
  /* 结算那一瞬间经常是「加载中，请稍候…」，真正的胜利/分享弹窗要等它加载完才有。
   * 所以把 popManager 下面挂着的节点名一起打出来，方便对照是哪一屏。 */
  const pops = [...new Set((d.nodes || [])
    .filter((x) => (x.path || '').includes('popManager'))
    .map((x) => x.name))];
  const tail = pops.length ? ` · 弹窗：${pops.slice(0, 4).join('/')}` : '';
  if (hits.length) {
    const brief = hits.slice(0, 8).map((x) => `${x.name}「${(x.text || '').slice(0, 14)}」`);
    say('   结算屏：' + brief.join(' · ') + tail);
  } else {
    say(`   结算屏没识别出奖励类节点（${d.shown}/${d.total} 个节点已存档）${tail}`, 'warn');
  }
  return f;
}

const HERE = dirname(fileURLToPath(import.meta.url));
const SHEEP = resolve(HERE, '../SheepSolver');
const EXE = resolve(SHEEP, 'StaticFastSolver.exe');
const WORK = resolve(HERE, 'work');

const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n, d) => {
  const hit = args.find((a) => a.startsWith(`--${n}=`));
  return hit ? hit.split('=').slice(1).join('=') : d;
};
const asJson = flag('json');
const quick = flag('quick');

function say(msg, level = 'info') {
  if (asJson) console.log(`@@P ${JSON.stringify({ t: 'log', level, msg })}`);
  else console.log(msg);
}
function progress(p) {
  if (asJson) console.log(`@@P ${JSON.stringify({ t: 'progress', ...p })}`);
}
function finish(p) {
  if (asJson) console.log(`@@P ${JSON.stringify({ t: 'done', ...p })}`);
}
/** 单行原地刷新的进度：求解、等待连接这类会持续几十秒的阶段用它，
 *  数字变了就改写同一行，不要一条条往日志里刷 */
function tick(msg) {
  if (asJson) console.log(`@@P ${JSON.stringify({ t: 'tick', msg })}`);
  else process.stdout.write(`\r${msg}\u001b[K`);
}

/* ---------------- 局面 -> 关卡数据 ---------------- */

function toLevelData(onBoard) {
  const levelData = {};
  for (const c of onBoard) {
    const k = String(c.layer);
    (levelData[k] ||= []).push({ id: c.id, type: c.type, rolNum: c.rolNum, rowNum: c.rowNum, layerNum: c.layer });
  }
  return levelData;
}

/* ---------------- 方案 1/2：sheepscope 回溯 ---------------- */

function solveLocal(levelData, seconds, props = { remove: 0 }, tag = '回溯', slotLimit = SLOT_LIMIT) {
  const board = buildBoard(levelData);
  const t0 = Date.now();
  let lastTick = 0;
  const res = solve(board, {
    timeLimitMs: seconds * 1000,
    props,
    slotLimit,
    propFirstShare: 0.5,
    // 求解是同步跑满的，中途只有这个回调能报进度；
    // 不报的话界面上就是几十秒一句话没有，看着像卡死
    onProgress: (p) => {
      const now = Date.now();
      if (now - lastTick < 700) return;
      lastTick = now;
      tick(`方案计算中 ${((now - t0) / 1000).toFixed(0)}s / ${seconds}s · 已找出 ${p.progress}/${p.total}`);
    },
  });
  const ms = Date.now() - t0;
  const chk = verify(board, res.picks);
  return {
    ok: !!(res.ok && chk.ok),
    source: `${tag} ${seconds}s`,
    ms,
    nodes: res.nodes,
    progress: board.cards.length - chk.remaining,
    total: board.cards.length,
    // picks 里的下标是 board.cards 的序（按层重排过），映射回游戏 id
    ids: res.picks.filter((p) => typeof p === 'number').map((p) => board.cards[p].id),
    board,
  };
}

/**
 * 按游戏的真实规则校验一条走法：卡槽放满第 slotLimit 张就判负，所以每一步之后必须 <= slotLimit-1。
 *
 * 这一步不能省。原生求解器（SheepSolver）的卡槽上限跟游戏对不上（实测它按 8 格搜），
 * 它给出的「解」在真实规则下会直接输，之前就是没校验才白点一场。
 *
 * slotLimit 必须是「这一关探测到的真实格数」，不能拿传给求解器的 trayLimit 反推 ——
 * 那样等于拿同一个值自证：求解器算错、复核也跟着错，两边一起放行。
 */
function planOk(onBoard, ids, slotLimit = SLOT_LIMIT) {
  const N = onBoard.length;
  const idx = new Map(onBoard.map((c, i) => [c.id, i]));
  const blockedBy = onBoard.map((c, i) => {
    const out = [];
    for (let j = 0; j < N; j++) {
      if (j === i) continue;
      const o = onBoard[j];
      if (o.layer > c.layer
        && Math.abs(o.rolNum - c.rolNum) < CARD_SIZE
        && Math.abs(o.rowNum - c.rowNum) < CARD_SIZE) out.push(j);
    }
    return out;
  });
  const gone = new Uint8Array(N);
  const tray = new Map();
  let size = 0;
  for (const id of ids) {
    const i = idx.get(id);
    if (i === undefined || gone[i]) return false;
    for (const u of blockedBy[i]) if (!gone[u]) return false;
    gone[i] = 1;
    const t = onBoard[i].type;
    const n = (tray.get(t) || 0) + 1;
    if (n === 3) { tray.delete(t); size -= 2; } else { tray.set(t, n); size += 1; }
    // 放满第 slotLimit 张没消掉就判负，所以每步之后最多 slotLimit-1 张。
    // 7 槽关卡 → 6；8 槽关卡（每天第一把）→ 7。调用方传进来，别再用常量。
    if (size >= slotLimit) return false;
  }
  return gone.every((x) => x === 1);
}

/* ---------------- 方案 3：SheepSolver 原生 exe ---------------- */

function solveNative(onBoard, seconds, seeds, maxNodes = 8_000_000, slotCount = SLOT_LIMIT) {
  if (!existsSync(EXE)) return Promise.resolve({ ok: false, source: '原生求解器缺失' });
  mkdirSync(WORK, { recursive: true });

  // 每一轮用独立的答案文件名，免得上一轮留下的 ans-*.json 被当成本轮结果读走
  const runTag = `${Date.now().toString(36)}`;

  const levelData = toLevelData(onBoard);
  const mapPath = resolve(WORK, 'map.json');
  writeFileSync(mapPath, JSON.stringify({ levelData, map_seed: [0, 0, 0, 0], blockTypeData: {} }), 'utf8');
  const digest = createHash('sha256').update(readFileSync(mapPath)).digest('hex');
  const prefixPath = resolve(WORK, 'prefix.json');
  writeFileSync(prefixPath, JSON.stringify({ sequence: [], map_sha256: digest }), 'utf8');

  const ids = new Set(onBoard.map((c) => c.id));

  async function oneRun(seed, first, tag) {
    const out = resolve(WORK, `ans-${tag}.json`);
    const prog = resolve(WORK, `ans-${tag}.progress.json`);
    /* 最后两个参数是 beamWidth 和 trayLimit，**不是**内存/线程数。
     *
     * FastOriginalSolver.cs 里：args[9]=beamWidth（只对 beam 那几种模式有用），
     * args[10]=trayLimit（卡槽能放几张，合法 5~12，默认 6，pruneLimit=max(6,trayLimit)）。
     *
     * 之前这里传的是 '1024','8'，把 trayLimit 当成了线程数 —— 等于告诉求解器
     * 「卡槽能放 8 张」。于是它 0.2 秒、370 个节点就吐出 267 步的「解」，
     * 按真规则第 7 步就爆，planOk 每次都蹬掉，日志里那句「解不合规（卡槽会爆）」
     * 全是这么来的。同一副牌改成 trayLimit=6：30 秒 9.6M 节点、最深 229/267，
     * 一个假解都不吐了。
     *
     * trayLimit 语义是「每步之后最多几张」，所以 = 槽位格数 - 1：
     * 7 槽关（大世界常规）→ 6；8 槽关（每天第一把）→ 7。
     *
     * 参数进的是「格数」不是「上限」，由这里统一换算：换算和 planOk 复核
     * 因此用的是同一个来源（detectSlotCount 的结果），传错一处不会两边一起错。 */
    const trayLimit = Math.max(5, Math.min(12, slotCount - 1));
    const cli = [mapPath, out, 'tight-top', String(first), String(seconds), String(seed),
      String(maxNodes), prog, prefixPath, '1024', String(trayLimit)];
    const child = spawn(EXE, cli, { cwd: SHEEP, windowsHide: true });
    let tail = '';
    child.stdout.on('data', (d) => { tail = String(d).trim(); });
    child.stderr.on('data', () => {});

    // 它是独立进程、几十秒才出结果，中间靠 progress 文件报进度
    const t0 = Date.now();
    const timer = setInterval(() => {
      try {
        const j = JSON.parse(readFileSync(prog, 'utf8'));
        if (j && j.total) {
          tick(`方案计算中 ${((Date.now() - t0) / 1000).toFixed(0)}s / ${seconds}s · 已铺 ${j.deepest}/${j.total}`);
        }
      } catch { /* 文件还没写全，下一轮再读 */ }
    }, 900);

    const code = await new Promise((r) => child.on('close', r));
    clearInterval(timer);
    if (code === 0 && existsSync(out)) {
      try {
        const seq = JSON.parse(readFileSync(out, 'utf8')).sequence || [];
        if (seq.length && seq.every((x) => ids.has(x))) {
          // 光看 id 都在牌面上没用，还得符合卡槽规则，否则点下去就是输
          if (planOk(onBoard, seq, slotCount)) return { ok: true, ids: seq, source: `原生 seed${seed}` };
          return { ok: false, detail: '解不合规（卡槽会爆）' };
        }
      } catch { /* 读不出来当失败 */ }
    }
    return { ok: false, detail: tail || `exit ${code}` };
  }

  return Promise.all(seeds.map(([seed, first], i) => oneRun(seed, first, `${runTag}_s${seed}_${i}`)))
    .then((results) => {
      const win = results.find((r) => r.ok);
      if (win) return win;
      return { ok: false, source: '原生求解器', detail: results.map((r) => r.detail).filter(Boolean).join(' | ') };
    });
}

/* ---------------- 点击执行 ---------------- */

async function waitSlotSettled(rpc, ctx, s0, slotCount = SLOT_LIMIT) {
  let s = s0;
  for (let i = 0; i < 14; i++) {
    const slot = partition(s).inSlot;
    const cnt = {};
    for (const c of slot) cnt[c.type] = (cnt[c.type] || 0) + 1;
    const triple = Object.values(cnt).some((n) => n >= 3);
    /* 落定 = 槽里没有待消的三连，且没顶到格数上限。
     * 门槛按探测到的格数算：8 槽关合法到 7 张，写死 7 的话这 7 张会被当成
     * 「还没落定」，白转满 14 轮（约 1.5 秒）才返回 —— 不致命但每步都拖。 */
    if (!triple && slot.length < slotCount) return s;
    await sleep(110);
    try { s = await snapshot(rpc, ctx); } catch { /* 渲染忙，下一轮再读 */ }
  }
  return s;
}

async function playIds(rpc, ctx, offset, ids, snap0, slotCount = SLOT_LIMIT) {
  // 先把棋盘等到「有亮牌且张数稳定」，否则第一张点下去会石沉大海。
  // 等不到也不能炸 —— 大牌局求解要跑几分钟，这期间小游戏可能被系统回收
  // （实测 8 个求解进程把 16GB 内存顶满，小程序真的被杀过一次），
  // 这里抛出去的话整个流程直接退出了，改成拿旧快照往下走、让点击自己失败。
  const ready = await waitBoardReady(rpc, ctx, { timeoutMs: 25000 }).catch(() => null);
  let snap = ready || snap0;

  /* 进点击前先确认没有被弹窗盖住。
   *
   * 卡槽满之后游戏会挂「槽位已满 → 复活吗」弹窗，它盖住整个棋盘 ——
   * 这时候点哪都是点在弹窗上，日志里就是「点了 0 步，剩 N 张」然后无限重读局面。
   *
   * 判据只用「弹窗挂没挂」，**不用 isGameOver**：实测第 80002 关 isGameOver 恒为
   * true、restCount 恒为 0，而棋盘上 17 张牌张张点得动 —— 拿它当闸门就是空转。
   */
  let pops = [];
  try { pops = await getPops(rpc, ctx); } catch { /* 读不到就当没有 */ }
  if (pops.length) {
    say('棋盘被弹窗盖住了（' + pops.join(' / ') + '），先关掉…', 'warn');
    await clearPopups(rpc, ctx, offset, (m) => say('   ' + m)).catch(() => false);
    snap = await snapRetry(rpc, ctx, 3).catch(() => snap);
    let still = [];
    try { still = await getPops(rpc, ctx); } catch { }
    if (still.length) {
      return { ok: false, clicked: 0, failed: 1, retried: 0, missing: 0, snap, left: snap.cards.filter((c) => c.parent === 'chessboard').length };
    }
  }

  const total = ids.length;
  let clicked = 0, failed = 0, retried = 0, missing = 0;
  const t0 = Date.now();

  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    const card = snap.cards.find((c) => c.id === id);
    // 解里的 id 在快照里找不到，通常是牌面在这轮点击途中被换掉了（重开/判负）
    if (!card) { missing++; continue; }
    if (card.parent !== 'chessboard') { continue; }

    if (!card.light) {
      for (let w = 0; w < 8 && !card.light; w++) {
        await sleep(180);
        let s;
        try { s = await snapshot(rpc, ctx); } catch { continue; }
        const c2 = s.cards.find((x) => x.id === id);
        if (c2) { card.light = c2.light; card.wx = c2.wx; card.wy = c2.wy; snap = s; }
      }
    }

    let ok = false;
    for (let attempt = 0; attempt < 6 && !ok; attempt++) {
      const jitter = attempt === 0 ? { dx: 0, dy: 0 } : { dx: (attempt % 2 ? 6 : -6), dy: (attempt > 3 ? -6 : 2) };
      await clickCard(rpc, snap, card, { dx: offset.dx + jitter.dx, dy: offset.dy + jitter.dy });
      await sleep(100);
      let s2;
      try { s2 = await snapRetry(rpc, ctx, 3); } catch { continue; }
      const after = s2.cards.find((c) => c.id === id);
      if (!after || after.parent !== 'chessboard') {
        ok = true;
        snap = await waitSlotSettled(rpc, ctx, s2, slotCount);
        if (attempt > 0) retried++;
      } else if (attempt < 5) {
        await sleep([250, 500, 900, 1400, 2000][attempt]);
      }
    }
    if (!ok) {
      failed++;
      // 点不动第一张，多半是弹窗挡着或者坐标偏了 —— 打出来，别静默重试一整轮
      say(`   第 ${clicked + 1} 步点不动（${id}，亮=${card.light ? '是' : '否'}），本轮中止`, 'warn');
      break;
    }
    clicked++;

    const p = partition(snap);
    /* 卡槽真的爆了（比格数还多）就停手交给上层；**不看 isGameOver**。
     *
     * 上一版这里是「isGameOver 就当判负，除非解已经点完」。实测这游戏在完全
     * 正常的一关里 isGameOver 也一直是 true，于是每一步都被当成判负、直接 break，
     * 表现就是「点了 0 步」然后整轮空转。真正能说明问题的只有卡槽张数和
     * 点击有没有反应。 */
    if (p.inSlot.length > slotCount) { failed++; break; }
    progress({
      clicked, total, board: p.onBoard.length, slot: p.inSlot.length,
      secs: Number(((Date.now() - t0) / 1000).toFixed(1)),
    });
  }

  // 结尾这次快照也可能失败（游戏正好在这时被回收），失败就当没打完，
  // 交给主循环重新读局面 —— 那边会自己判断牌局还在不在、要不要重解
  let snap2;
  try {
    snap2 = await snapRetry(rpc, ctx, 3);
  } catch {
    return { ok: false, clicked, failed: failed || 1, retried, missing, snap, left: -1 };
  }
  const p2 = partition(snap2);
  if (missing) say(`   有 ${missing} 步的牌在快照里找不到（牌面中途被换掉了？）`, 'warn');
  /* 通关判定不能只看「结尾快照棋盘空」。
   * 打完最后一关时游戏会自己跳到下一关，等我们读快照时下关的牌已经摆上来了
   * （日志里「点了 18 步，剩 318 张」就是这个：18 张那关通了，读到的却是下一关）。
   * 所以真正的判据是「这一轮计划的每一步都点成功了」。 */
  const allClicked = failed === 0 && missing === 0 && clicked === ids.length;
  return { ok: allClicked || p2.onBoard.length === 0, clicked, failed, retried, missing, snap: snap2, left: p2.onBoard.length };
}

/* ---------------- 主流程 ---------------- */

async function main() {
  const { rpc, close } = await connect();

  // 探一下当前游戏能不能直接用。GUI 在开跑前调这个，
  // 探不到就先让用户/程序处理“小程序是在注入之前打开的”这件事
  if (flag('probe')) {
    let ok = false, ctx = 0;
    try { ctx = await findGameContext(rpc, { timeoutMs: 3000, attMs: 400 }); ok = true; } catch { /* 探不到就算了 */ }
    if (asJson) console.log(`@@P ${JSON.stringify({ t: 'probe', ok, ctx })}`);
    else console.log(ok ? `ok ctx=${ctx}` : 'no-context');
    close();
    return 0;
  }

  say('调试通道已连上，正在等小游戏…');
  // 等待期每 5 秒报一次，用 tick 原地刷新，别一行行长成一大片
  const ctx = await findGameContext(rpc, { say: (m) => tick(m) });
  const offset = await calibrate(rpc, ctx);
  say(`调试通道就绪（ctx=${ctx}，坐标偏移 ${offset.dy.toFixed(0)}）`);

  if (flag('reset')) {
    say('重开本关…');
    try {
      await resetLevel(rpc, ctx);
    } catch (e) {
      say('重开本关没生效：' + e.message + '（继续按现状打）', 'warn');
    }
    await sleep(600);
  }

  /* 解不出来时换几副牌再来。
   *
   * 默认从 0 提到 4：7 槽关（大世界常规）同一关约有 1/3 的洗牌是可解的，
   * 换 4 副整体成功率能到八九成。给求解器加时间没用 —— 解不出来往往是
   * 这副牌本身无解，多等 240 秒也是白等，换牌反而几十秒就见效。
   * GUI 自己会传（界面上默认 8），这里的默认值只影响直接跑 CLI。 */
  const maxRetry = Number(opt('retry', 4));      // 解不出来时判负重开的次数
  const roundsWanted = Math.max(0, Number(opt('rounds', 0)));   // 通关局数上限，0 = 一直过下去
  let cleared = 0;              // 已经完整通关的局数
  let retries = 0;              // 「算不出来 → 判负重开」用掉几次
  let slotFixes = 0;            // 「卡槽有残留 → 重开本关」用掉几次（跟上面分开算）
  const MAX_SLOT_FIX = 3;
  let round = 0;
  let lastBoard = -1;
  let lastKey = null;
  // 死牌记忆：指纹 -> 已经遇到几次。
  // 判负重开如果重新洗牌，指纹就会变；连续拿到同一个指纹说明游戏根本没洗，
  // 那就没必要陪它重开 8 次（一次一分钟），早点停。
  const deadBoards = new Map();
  /* 通关判定用的两个标记：
   *   justCleared 上一轮把计划里的每一步都点成功了
   *   clearedSig  那时候的牌面指纹（下一轮一变就说明换关了）
   * 另有一个 noProgress：连续几轮「一步都没点出去」，用来触发恢复流程。
   * 以前这里是 pendingSkips / countedLevel（跳过场次数 / 计过关卡号）——
   * 那两个都是围着 isGameOver、restCount 转的，而这两个字段是脏的，全删了。 */
  let justCleared = false;
  let clearedSig = '';
  let clearedRound = 0;
  let noProgress = 0;
  /* 大世界是连闯的：清完一副牌，游戏会直接摆下一副，不弹任何结算。
   * 那种情况只算「过了这一小关」，不能算通关 —— 否则只过了 18 张的第一小关
   * 就报「通关 ✓」，玩家回头发现大世界的礼物根本没到手。 */
  let subClears = 0;
  const NO_PROGRESS_LIMIT = 3;

  // 先保证人在牌局里：主界面 / 大世界入口都能自己走进去
  const nav = await ensureInChallenge(rpc, ctx, offset, say);
  if (!nav.ok) {
    say(`进不去牌局（${nav.where}）：请先在手机上打开一局再点一键过关`, 'error');
    finish({ ok: false, reason: 'not-in-game', detail: nav.where });
    close();
    return 2;
  }
  say(nav.where);
  say(`目标：${roundsWanted ? `连续通关 ${roundsWanted} 局` : '一直过下去（点停止才停）'}，算不出来最多换 ${maxRetry} 副牌`);

  /* 主循环上限给得很大：点「开始」就是要一直过下去，不能因为轮数到顶自己停。
   * 真正的退出条件只有三个 —— 通关数达标、用户点停止、或者出现走不动的死结。 */
  while (round++ < 100000) {
    let snap = await snapRetry(rpc, ctx);
    let p = partition(snap);

    /* 换局/重开的那一瞬间，场景树上会同时挂着新旧两盘，快照会把它们一起读进来
     * （实测读到过 531 张 = 267 + 264）。这种假局面喂给求解器只会白算一趟：
     * 原生求解器直接 exit 1，我们自己的求解器则给出一串毫无意义的走法。
     * 所以先验一遍再算。 */
    if (p.onBoard.length) {
      const chk = boardSane(p.onBoard, p.inSlot);
      if (!chk.ok) {
        say(`牌局读得不干净（${chk.why}），等场景收干净重读`, 'warn');
        try {
          const r2 = await snapshotBoard(rpc, ctx, { log: (m) => say('   ' + m) });
          snap = r2.snap;
          p = { onBoard: r2.onBoard, inSlot: r2.inSlot };
        } catch (e) {
          say(`重读也没拿到干净牌局（${e.message}），下一轮再试`, 'warn');
          await sleep(1200);
          continue;
        }
      }
    }

    /* 这里原来横着两道闸门，都是错的，删掉留个记录：
     *
     * ① `if (snap.isGameOver && p.onBoard.length && !p.inSlot.length) → 跳过场`
     *    isGameOver 在这游戏里是脏的：第 80002 关它一直是 true、restCount 一直是 0，
     *    而棋盘上 17 张牌张张点得动（现场实测点一下就进卡槽）。这道闸门于是每轮
     *    都把局面当成「结算过场」拍回去，一次没打，空转 89 轮 —— 用户看到的就是
     *    「点击卡住」。
     *
     * ② `if (snap.restCount === 0 && levelKey 变了) → 计通关`
     *    同理，restCount 也常年是 0，于是每轮都计一次「通关」，把真实局面盖掉。
     *
     * 现在只认牌面：牌还在、点得动 → 就打；打完了 → 棋盘空或换关。
     * 「点不动」由 playIds 的点击次数统一下沉判断，连续几轮 0 步才升级成恢复流程。 */

    // 牌面指纹：id + 类型。判断「这一关是不是换掉了」「重开到底有没有重新洗牌」都靠它
    const sig = createHash('sha1')
      .update(p.onBoard.map((c) => `${c.id}:${c.type}`).sort().join(','))
      .digest('hex').slice(0, 8);

    /* 通关判定：上一轮计划里的每一步都点成功了，这一轮读到的牌面换了（或者读成空）。
     *
     * 为什么不能看 restCount / isGameOver：这两个字段在这一关里恒为 0 / true，
     * 拿它们判就是每轮都计一次通关（实机日志里就是这么刷的）。
     * 为什么也不能只看「棋盘读成空」：通关瞬间游戏往往已经把下一关的牌摆好了，
     * 一次都读不到 0 张。
     *
     * 但**牌面变了 ≠ 通关**：大世界是连闯的，清完一副牌游戏只字不提就摆下一副
     * （实测 18 张清完直接变 318 张，中间没有任何结算屏）。这时候如果计通关，
     * 就会在只过了第一小关时报「通关 ✓」然后收工 —— 玩家的感受正是
     * 「我都通关了怎么没奖励」。所以先看有没有真结算屏（返回地图 / 分享）。 */
    if (justCleared && (sig !== clearedSig || !p.onBoard.length)) {
      const settled = await isSettled(rpc, ctx).catch(() => false);
      if (p.onBoard.length && !settled) {
        subClears++;
        justCleared = false;
        clearedRound = round;
        lastBoard = -1;
        lastKey = null;
        retries = 0;
        slotFixes = 0;
        noProgress = 0;
        say(`小关通过 → 直接进下一关：${p.onBoard.length} 张（本轮累计 ${subClears} 小关，尚未结算）`, 'info');
        continue;
      }

      cleared++;
      justCleared = false;
      say(`第 ${cleared}/${roundsWanted > 0 ? roundsWanted : '∞'} 局完成（第 ${snap.levelKey || '?'} 关已清空，共 ${subClears + 1} 小关）`, 'info');
      subClears = 0;
      retries = 0;
      slotFixes = 0;
      noProgress = 0;
      lastBoard = -1;
      // 通关后的收尾屏是一屏接一屏的（皮肤动画 → 胜利弹窗 → 分享 → 返回地图），
      // 只点一次会停在中间那一屏上，后面找进关入口就全落空
      await saveWinScene(rpc, ctx, cleared, round).catch((e) => say(`   结算屏存档失败：${e.message}`, 'warn'));
      const cw = await clearAfterWin(rpc, ctx, offset, (m) => say('   ' + m)).catch(() => ({ ok: false }));
      if (!cw.ok) say('   通关收尾屏没清干净，继续试着进下一局', 'warn');

      if (roundsWanted > 0 && cleared >= roundsWanted) {
        say(`通关 ✓ 共 ${cleared} 局，已按设置停止`);
        finish({ ok: true, board: 0, rounds: round, cleared });
        close();
        return 0;
      }

      if (!p.onBoard.length) {
        // 等一会儿看有没有新关卡自动接上
        await sleep(2000);
        try {
          snap = await snapRetry(rpc, ctx, 3);
          p = partition(snap);
        } catch { /* 读不到就下一轮再读 */ }
      }
      if (p.onBoard.length) {
        say(`进入新关卡：${p.onBoard.length} 张`);
        continue;
      }

      // 没有自动接下一关 → 这一整轮打完了，回大世界入口再开一局
      const nav3 = await ensureInChallenge(rpc, ctx, offset, say);
      if (!nav3.ok) {
        say(`第 ${cleared} 局已完成，但进不去下一局（${nav3.where}），停止`, 'warn');
        finish({ ok: true, board: 0, rounds: round, cleared, reason: 'cannot-continue' });
        close();
        return 0;
      }
      lastBoard = -1;
      continue;
    }
    // 计划点完了但局面纹丝不动：可能游戏还在播过场，给它几轮，别一直挂着这个标记
    if (justCleared && round - clearedRound > 3) justCleared = false;

    if (!p.onBoard.length) {
      // 一张牌都没有：可能刚清完一关在过渡，也可能掉回地图了
      await sleep(2500);
      snap = await snapRetry(rpc, ctx).catch(() => null);
      p = snap ? partition(snap) : { onBoard: [], inSlot: [] };

      if (p.onBoard.length) {
        say(`进入新关卡：${p.onBoard.length} 张`);
        retries = 0;              // 新关卡有自己的重试额度
        slotFixes = 0;
        lastBoard = -1;
      } else {
        // 一开始就不在牌局，或者中途掉回地图了
        say('没有可打的牌局，尝试进入…', 'warn');
        const nav2 = await ensureInChallenge(rpc, ctx, offset, say);
        if (!nav2.ok) {
          say(`进不去牌局（${nav2.where}），停止`, 'error');
          finish({ ok: false, reason: 'not-in-game', detail: nav2.where });
          close();
          return 2;
        }
        retries = 0;
        slotFixes = 0;
        lastBoard = -1;
      }
      continue;
    }

    if (snap.levelKey && snap.levelKey !== lastKey) {
      lastKey = snap.levelKey;
      lastBoard = -1;
    }
    /* 槽位格数：每天第一把是 8 槽、后续 7 槽，求解器和校验器都得按实际格数走。
     *
     * 「7 槽能解的 8 槽一定能解」是对的（可解集合随格数单调变大），
     * 所以这个值只用来定**求解预算**：取小是安全的，最坏情况是漏解、换一副牌重来。
     * 点击阶段不拿它当判停依据 —— 那边看游戏自己的 gameIsStop，见 playIds。 */
    const slotInfo = detectSlotInfo(snap);
    const slotCount = slotInfo.count;
    if (lastBoard !== p.onBoard.length) {
      lastBoard = p.onBoard.length;
      say(`局面：第 ${snap.levelKey || '?'} 关 · 棋盘 ${p.onBoard.length} 张 · 卡槽 ${p.inSlot.length} 张 · ${slotCount} 槽${slotCount === 8 ? '（每天第一把）' : ''}`);
      say(`   格数依据：${slotInfo.from}`);
    }

    if (p.inSlot.length) {
      /* 卡槽里有残留：先原地重摆，不行就判负重开。
       * 这条路的额度跟「算不出来 → 判负重开」分开算（slotFixes 上限 3），
       * 否则残局会把重开次数吃光，真正该重开的时候反而没额度了。 */
      if (slotFixes < MAX_SLOT_FIX) {
        slotFixes++;
        say(`卡槽里有 ${p.inSlot.length} 张残留 → 重开本关（第 ${slotFixes}/${MAX_SLOT_FIX} 次）`, 'warn');
        let fixed = false;
        try {
          await resetLevel(rpc, ctx);
          fixed = true;
        } catch (e) {
          // 游戏自己的 resetLevel 在残局/弹窗状态下会抛错（实测 TypeError），
          // 这时候原地重摆是做不到的，只能老实走一遍「判负 → 重新挑战」。
          say('   原地重摆没成功（' + e.message + '），改用判负重开', 'warn');
          try {
            const r = await suicideRound(rpc, ctx, offset, (m) => say('   ' + m));
            if (r.ok) { say(`   已重开（${r.why}）`); fixed = true; }
            else say(`   判负没走通（${r.why}）`, 'warn');
          } catch (e2) {
            say('   判负也失败（' + e2.message + '）', 'error');
          }
        }
        if (!fixed) {
          try {
            const ni = await newChallenge(rpc, ctx, offset, (m) => say('   ' + m));
            say(`   放弃挑战成功：第 ${ni.levelKey} 关，摆出 ${ni.blocks} 张`);
            lastKey = null;
          } catch (e3) {
            say('   放弃挑战也没成（' + e3.message + '）', 'error');
          }
        }
        lastBoard = -1;
        await sleep(600);
        continue;
      }
      say(`卡槽非空（${p.inSlot.length} 张），残局求解不可靠。`, 'error');
      finish({ ok: false, reason: 'dirty-slot', board: p.onBoard.length });
      close();
      return 3;
    }

    const levelData = toLevelData(p.onBoard);
    /* 排查用：设了 SHEEP_DUMP_BOARD 就把这一副牌落盘。
     * 有了它才能在离线环境里反复拿同一副牌试不同时间预算，
     * 不用每次都去读屏幕（读屏幕要重新注入，还得重开一次小程序）。 */
    if (process.env.SHEEP_DUMP_BOARD) {
      try {
        writeFileSync(process.env.SHEEP_DUMP_BOARD, JSON.stringify({ levelKey: snap.levelKey, levelData }));
        say(`[排查] 牌局已存到 ${process.env.SHEEP_DUMP_BOARD}`);
      } catch (e) { say('[排查] 存牌局失败: ' + e.message, 'warn'); }
    }
    const big = p.onBoard.length > 120;

    /* 这副牌之前是不是已经判过「打不过」了。
     * 是 → 别再算一遍（一次要五十几秒），直接判负重开；
     * 连着三次拿到同一副打不过的牌，说明游戏重开根本没重新洗牌，该停下来了。 */
    const deadSeen = deadBoards.get(sig) || 0;
    if (deadSeen >= 2) {
      say(`第 ${deadSeen + 1} 次拿到同一副打不过的牌（第 ${snap.levelKey || '?'} 关，${p.onBoard.length} 张）`, 'error');
      say('换了两次牌都回到同一副 —— 这时候再换也没用，先停下来。', 'warn');
      say('这类 267 张、25 层的关卡，卡槽只有 7 格（实际只能放 6 张），确实有一部分牌局是无解的。', 'warn');
      finish({ ok: false, reason: 'same-dead-board', board: p.onBoard.length, retries });
      close();
      return 5;
    }

    /* 预算：小牌局给快速搜索（毫秒出解，还能给出「确实无解」的结论），
     * 大牌局直接上原生求解器。
     *
     * 大牌局为什么砍掉快速搜索和回溯：拿旧版日志数过 —— 267 张的局上，
     * 回溯跑了 4 次（进度 163 / 175 / 187 / 184）、快速搜索每次 6 秒，
     * 一次都没解出过；真正解出 267 步的只有原生 SheepSolver。
     * 留着它们只是每轮白等 26 秒（而那 26 秒还会让下次重开变慢）。
     */
    const fastBudget = 8000;
    const backSec = quick ? 45 : 60;                       // 只在「小牌局」用
    /* 大牌局的时间/节点预算（2026-11-23 重测，11-24 调过一次）。
     *
     * 之前看着像「原生也解不出大牌局」，其实是 trayLimit 传错成 8 导致的假象：
     * 修成 6 之后同一副 267 张的牌，seed1997 用 126s / 3220 万节点给出完整的
     * 267 步，遮挡和卡槽双重复核全部合规。其余种子在 150s 内铺到 214~229。
     * 所以大牌局要给到 240s，别再用 40~60s —— 那不是「够不够快」，
     * 是「还没搜到就已经被砍了」。
     *
     * 节点数从 4500 万降到 2000 万：4500 万 × 6 进程的失败表要吃掉十几 GB，
     * 16GB 机器直接顶满（实测两个进程 exit 1、小游戏本体被系统回收）。
     * 大牌局真正的瓶颈是卡槽深度不是节点数 —— 2000 万够 seed1997 走到 267 步，
     * 多出来的内存只会让并行的另外两个进程被 OOM 干掉。 */
    const nativeSec = big ? 240 : (quick ? 60 : 110);
    const nativeNodes = big ? 20_000_000 : 8_000_000;

    let plan = null;

    if (deadSeen >= 1) {
      say('这副牌刚才已经判过打不过了，不再重算，直接换', 'warn');
    } else if (big) {
      /* 大牌局：只用原生求解器，多个随机种子并行。
       *
       * 这是随机化搜索，换种子就是换一整条下潜路径 —— 同一副牌有的种子 30 秒解出、
       * 有的在 2000 万节点就铺到 250/318 卡住。
       *
       * 关键是**失败之后先在同一副牌上换几组种子**，别急着换牌：
       * 「换一副新牌」要放弃挑战 → 从第 1 关重来，代价是几分钟；
       * 而三个种子都没搜到，往往只是运气问题（实测 318 张那关 seed7 32 秒给出
       * 完整 318 步，换一组种子全部卡在 250）。9 个独立随机搜索打完再认输，
       * 总耗时也就一分半，比换牌便宜得多。
       *
       * 每组都只有 3 个进程：6 个的时候实测两个进程 exit 1（16GB 内存顶满，
       * 小游戏本体还被系统回收过一次 —— 点击阶段「快照失败: no board」就是这么来的）。 */
      const waves = [
        [[1997, 0.8], [11, 0.8], [7, 0]],
        [[31, 0.8], [97, 0.5], [3, 0]],
        [[1234, 0.9], [555, 0.7], [2024, 0.4]],
      ];
      for (let wi = 0; wi < waves.length && !plan; wi++) {
        say(`[求解] 大牌局 → 原生求解器第 ${wi + 1}/${waves.length} 组种子（trayLimit=${Math.max(5, slotCount - 1)}）…`);
        const native = await solveNative(p.onBoard, nativeSec, waves[wi], nativeNodes, slotCount);
        if (native.ok) {
          plan = { ok: true, ids: native.ids, source: native.source };
          say(`[求解] ${native.source}：解出 ${native.ids.length} 步`);
        } else {
          say(`[求解] 第 ${wi + 1} 组没解出（${native.detail || '无输出'}）`, 'warn');
        }
      }
    } else {
      /* 方案 0：带记忆表的深度优先。
       *
       * 用 solveMulti 而不是 solveExhaustive —— 这是 2026-11-24 实测出来的差别：
       * 同一副 267 张的牌、同样 20 秒，单策略一路下潜只铺到 178，
       * 多策略重启（记忆表跨轮共享）铺到 217。差 39 张，而且后者花的节点更少。
       *
       * 单轮给 1.6 秒：DFS 走进死胡同后不会自己回头，靠换排序策略 + 换随机种子
       * 重开一轮比在同一条分支上耗到底有效。solveMulti 内部第 6 轮起自动切成
       * 30 万节点的快速下潜，正好是「多试几条路」。
       *
       * proved（穷尽后确认无解）的能力没丢：某一轮没被任何上限打断，
       * 就说明整个解空间真的走完了，这个结论对小牌局仍然成立。 */
      const tFast = Date.now();
      const fast = solveMulti(levelData, {
        timeLimitMs: fastBudget,
        slotLimit: slotCount,
        passTimeMs: 1600,
        onProgress: (q) => tick(`方案计算中 ${((Date.now() - tFast) / 1000).toFixed(1)}s · 已找出 ${q.progress}/${q.total}`),
      });
      const fastSecs = ((Date.now() - tFast) / 1000).toFixed(1);
      if (fast.ok) {
        plan = { ok: true, ids: fast.ids, source: '快速搜索' };
        say(`[求解] 快速搜索：解出 ${fast.ids.length} 步（${fast.nodes} 节点 / ${fastSecs}s）`);
      } else if (fast.proved) {
        say(`[求解] 已穷尽全部走法：这局在 ${slotCount} 格卡槽下确实无解（${fast.nodes} 节点 / ${fastSecs}s）`, 'warn');
      } else {
        say(`[求解] 快速搜索没走完（${fast.nodes} 节点 / ${fastSecs}s，最多铺到 ${fast.progress}/${fast.total}），交给回溯和原生`);
      }

      /* 方案 1/2：回溯。只有方案 0 没给出结论时才值得跑 */
      if (!plan && !fast.proved) {
        /* 原生求解器慢在「跑满时间」上，先拉起来跟回溯并行，省掉一倍等待 */
        const nativeP = existsSync(EXE)
          ? solveNative(p.onBoard, nativeSec, [[1997, 0.8], [7, 0]], nativeNodes, slotCount)
          : null;

        let back = solveLocal(levelData, backSec, { remove: 0 }, '回溯', slotCount);
        say(`[方案1] ${back.source}：${back.ok ? '解出' : `未解出（进度 ${back.progress}/${back.total}）`}  用时 ${(back.ms / 1000).toFixed(1)}s`);

        // 小牌局再加一档更长的回溯
        if (!back.ok && !quick && retries === 0) {
          back = solveLocal(levelData, 90, { remove: 0 }, '回溯', slotCount);
          say(`[方案2] ${back.source}：${back.ok ? '解出' : `未解出（进度 ${back.progress}/${back.total}）`}  用时 ${(back.ms / 1000).toFixed(1)}s`);
        }

        if (back.ok) {
          plan = { ok: true, ids: back.ids, source: back.source };
        } else {
          say(`[方案3] SheepSolver 原生求解器${nativeP ? '（已在并行跑）' : '（多随机种子并行）'}…`);
          const native = nativeP
            ? await nativeP
            : await solveNative(p.onBoard, nativeSec, [[1997, 0.8], [7, 0]], nativeNodes, slotCount);
          if (native.ok) {
            plan = { ok: true, ids: native.ids, source: native.source };
            say(`[方案3] ${native.source}：解出 ${native.ids.length} 步`);
          } else {
            say(`[方案3] 未解出（${native.detail || '无输出'}）`);
          }
        }
      }
    }

    if (!plan) {
      /* 算不出来 → 换一副新牌再来。
       *
       * 这条路是拿旧版日志验证过的：flow-test5 里 267 张的局连换 3 次牌
       * （回溯进度 163 / 175 / 187 / 184，每次都不一样 = 每次都换了新牌），
       * 第 4 副原生求解器解出 267 步，点满通关。
       * 结论：「放弃挑战 → 再次挑战」确实会重新洗牌，不是重摆同一副。
       *
       * 兜底顺序：换局 → 判负重开（换局链断了才用）。
       * 判负那条链能保证在同一关重开，但牌面不变，对「这一副解不出」没用；
       * 所以只当换局失败时的保命动作。 */
      if (retries < maxRetry) {
        retries++;
        say(`这一副算不出来 → 换一副新牌（第 ${retries}/${maxRetry} 次）`, 'warn');
        // 记下这副死牌：下次再拿到它就不用重算了
        deadBoards.set(sig, deadSeen + 1);
        let swapped = false;
        try {
          const ni = await newChallenge(rpc, ctx, offset, (m) => say('   ' + m));
          say(`   换局成功：第 ${ni.levelKey} 关，摆出 ${ni.blocks} 张`);
          swapped = true;
          // 换局后关卡号会变（整轮从第 1 关重开），但额度不能跟着重置
        } catch (e) {
          say(`   放弃挑战没走通（${e.message}），改用判负重开`, 'warn');
        }
        if (!swapped) {
          try {
            const r = await suicideRound(rpc, ctx, offset, (m) => say('   ' + m));
            if (r.ok) { say(`   已判负重开（${r.why}）`); swapped = true; }
            else say(`   判负也没走通（${r.why}）`, 'warn');
          } catch (e2) {
            say(`   判负失败（${e2.message}）`, 'warn');
          }
        }
        justCleared = false;
        lastBoard = -1;
        lastKey = null;
        await sleep(900);
        continue;
      }
      say('换牌次数用完了 → 本关放弃。', 'error');
      say('这一副在「卡槽最多放 6 张」下解不出来；把「卡关重开」调大就是多换几副牌试试。', 'warn');
      finish({ ok: false, reason: 'unsolvable', board: p.onBoard.length, retries });
      close();
      return 4;
    }

    /* 求解可能跑了 4 分钟，这期间游戏可能被重启/被系统回收（8 个求解进程
     * 顶满 16GB 内存时真发生过）。点击前先校验牌局还是刚才那副 ——
     * 指纹变了说明这份解已经过期（牌都换过了），拿着旧解点新牌只会点输，
     * 直接作废、回主循环重读重算。 */
    try {
      const sNow = await snapRetry(rpc, ctx, 3);
      const pNow = partition(sNow);
      const sigNow = createHash('sha1')
        .update(pNow.onBoard.map((c) => `${c.id}:${c.type}`).sort().join(','))
        .digest('hex').slice(0, 8);
      if (sigNow !== sig) {
        say('求解期间牌局变了（游戏重启或被切走），这副解作废，重新读局面', 'warn');
        justCleared = false;
        lastBoard = -1;
        lastKey = null;
        await sleep(900);
        continue;
      }
    } catch (e) {
      say(`点击前读不到牌局（${e.message}），重新读局面`, 'warn');
      await sleep(1200);
      continue;
    }

    say(`开始点击，共 ${plan.ids.length} 步…`);
    let res;
    try {
      res = await playIds(rpc, ctx, offset, plan.ids, snap, slotCount);
    } catch (e) {
      say(`点击中断（${e.message}），重新读局面再来一轮`, 'warn');
      await sleep(1000);
      continue;
    }
    say(`本轮：点了 ${res.clicked} 步，剩 ${res.left} 张${res.ok ? '，棋盘已清空' : ''}`);

    if (res.ok) {
      /* 计划里的每一步都点出去了 —— 这一关的牌已经清空。
       * 下一轮读到「牌面变了 / 棋盘空了」就计通关（见循环开头的通关判定）。 */
      justCleared = true;
      clearedSig = sig;
      clearedRound = round;
      retries = 0;
      slotFixes = 0;
      noProgress = 0;
      continue;
    }

    /* 一步都没点出去 = 游戏没在收触摸：可能被弹窗盖着、可能停在结算过场、
     * 也可能状态位脏了但牌其实还能打。连续几轮都这样才升级成恢复流程，
     * 免得一次手抖就把好好的对局重开掉。 */
    if (res.clicked === 0) {
      noProgress++;
      say(`点击没反应（连续 ${noProgress}/${NO_PROGRESS_LIMIT} 轮）`, 'warn');
      if (noProgress >= NO_PROGRESS_LIMIT) {
        say('局面点不动了，开始恢复…', 'warn');
        const rv = await recoverGame(rpc, ctx, offset, (m) => say('   ' + m)).catch((e) => ({ ok: false, how: e.message }));
        if (rv.ok) {
          say(`   已恢复：${rv.how}`);
          noProgress = 0;
          justCleared = false;
          lastBoard = -1;
          lastKey = null;
          await sleep(1000);
          continue;
        }
        say(`   恢复失败：${rv.how}`, 'error');
        say('需要重开小程序才能继续 —— 停在这里，重新点「开始」会自动重开', 'warn');
        finish({ ok: false, reason: 'needRestart', board: res.left });
        close();
        return 7;
      }
      await sleep(800);
      continue;
    }
    noProgress = 0;

    if (res.failed) {
      say('点击被卡住 / 卡槽将满，重新读局面再来一轮', 'warn');
      await sleep(800);
      continue;
    }
    say('计划走完仍有剩牌，重新读局面再来一轮', 'warn');
    await sleep(800);
  }

  const last = partition(await snapRetry(rpc, ctx));
  say(`结束：棋盘还剩 ${last.onBoard.length} 张，已通关 ${cleared}/${roundsWanted || '∞'} 局`, last.onBoard.length ? 'warn' : 'info');
  finish({ ok: last.onBoard.length === 0, board: last.onBoard.length, cleared });
  close();
  return last.onBoard.length === 0 ? 0 : 5;
}

main().catch((e) => {
  say(String(e.message || e), 'error');
  finish({ ok: false, reason: 'exception', detail: String(e.message || e) });
  process.exit(1);
});
