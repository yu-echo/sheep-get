/**
 * 全自动通关：读局面 -> 求最优解 -> 按解逐张点击 -> 每步回读校验。
 *
 *   node autoclick.mjs                 # 从当前局面开始自动打
 *   node autoclick.mjs --reset         # 先重开本关拿干净局面（不消耗次数，走本地缓存）
 *   node autoclick.mjs --dry           # 只出解，不点
 *   node autoclick.mjs --max=30        # 只打前 30 步
 *   node autoclick.mjs --time=60000    # 求解时限
 *   node autoclick.mjs --props=remove:1 # 允许用「移出」道具（求解层，暂不自动点道具）
 */
import { buildBoard } from '../sheepscope/src/board.mjs';
import { solve } from '../sheepscope/src/solver.mjs';
import { verify } from '../sheepscope/src/verify.mjs';
import {
  connect, findGameContext, snapshot, partition,
  clickCard, calibrate, resetLevel, sleep,
} from './game.mjs';

const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=').slice(1).join('=') : dflt;
};
const flag = (name) => args.includes(`--${name}`);
const timeLimitMs = Number(opt('time', 60000));
const maxClicks = Number(opt('max', 0)) || Infinity;
const dry = flag('dry');
const props = { remove: Number(opt('props', 'remove:0').split(':')[1] || 0) };

const log = (...a) => console.log(...a);
const pad = (s, n) => String(s).padEnd(n);

/* ---------- 局面 -> 关卡数据 ---------- */

function toLevelData(onBoard) {
  const levelData = {};
  for (const c of onBoard) {
    const k = String(c.layer);
    (levelData[k] ||= []).push({
      id: c.id, type: c.type, rolNum: c.rolNum, rowNum: c.rowNum, layerNum: c.layer,
    });
  }
  return levelData;
}

/* ---------- 主流程 ---------- */

/**
 * 卡槽里出现三张同型 = 三连正在播消除动画，此时卡槽会短暂显示 7 张。
 * 必须等它消完再点下一张，否则会误判为「塞满判负」，而且动画期间游戏锁输入。
 */
async function waitSlotSettled(rpc, ctx, s0) {
  let s = s0;
  for (let i = 0; i < 14; i++) {
    const slot = partition(s).inSlot;
    const cnt = {};
    for (const c of slot) cnt[c.type] = (cnt[c.type] || 0) + 1;
    const triple = Object.values(cnt).some((n) => n >= 3);
    if (!triple && slot.length < 7) return s;
    await sleep(110);
    s = await snapshot(rpc, ctx);
  }
  return s;
}

const { rpc, close } = await connect();
const ctx = await findGameContext(rpc);

const offset = await calibrate(rpc, ctx);
log(`调试通道就绪  ctx=${ctx}  坐标偏移 dy=${offset.dy.toFixed(0)}`);

if (flag('reset')) {
  const inSlot = partition(await snapshot(rpc, ctx)).inSlot.length;
  if (inSlot) log(`卡槽里还有 ${inSlot} 张，重开本关…`);
  else log('重开本关…');
  await resetLevel(rpc, ctx);
  await sleep(600);
}

let snap = await snapshot(rpc, ctx);
let p = partition(snap);
log(`局面: 棋盘 ${p.onBoard.length} 张 · 卡槽 ${p.inSlot.length} 张 · 共 ${snap.totalCount} 张（rest ${snap.restCount}）`);
if (p.inSlot.length) log(`⚠ 卡槽非空: ${p.inSlot.map((c) => `type${c.type}`).join(',')}（求解按空槽算，可能偏乐观）`);

/* --- 求解 --- */
const levelData = toLevelData(p.onBoard);
const board = buildBoard(levelData);
log(`建模: ${board.cards.length} 张 / ${new Set(board.cards.map((c) => c.layer)).size} 层 / ${board.typeCount.size} 种`);

const t0 = Date.now();
const result = solve(board, { timeLimitMs, props, propFirstShare: 0.5 });
const solveMs = Date.now() - t0;
const check = verify(board, result.picks);
log(`求解: ${result.ok ? '找到通关解' : '未找到完整解'}  用时 ${(solveMs / 1000).toFixed(2)}s  节点 ${result.nodes}`);
log(`校验: ${check.ok ? '通过' : '失败 -> ' + check.problems.join(' | ')}  卡槽峰值 ${check.peakSlot}`);

if (!result.ok) {
  log(`\n这局解不完（进度 ${board.cards.length - check.remaining}/${board.cards.length}）。`);
  if (!props.remove) log('可加 --props=remove:1 让求解器带「移出」再试。');
  close();
  process.exit(2);
}

const plan = result.picks.map((x, i) =>
  typeof x === 'number'
    ? { step: i + 1, kind: 'pick', id: board.cards[x].id, type: board.cards[x].type, layer: board.cards[x].layer }
    : { step: i + 1, kind: 'remove', ids: x.remove.map((j) => board.cards[j].id) });

const picks = plan.filter((x) => x.kind === 'pick');
log(`\n计划: ${picks.length} 次点击${plan.length !== picks.length ? ` + ${plan.length - picks.length} 次「移出」` : ''}`);
if (dry) {
  picks.slice(0, 20).forEach((x) => log(`  #${x.step} ${x.id} 层${x.layer} type${x.type}`));
  close();
  process.exit(0);
}

/* --- 逐步点击 + 校验 --- */

let clicked = 0, failed = 0, retried = 0;
const started = Date.now();
let mismatch = null;

for (let i = 0; i < picks.length; i++) {
  const step = picks[i];
  if (clicked >= maxClicks) { log(`\n到达 --max=${maxClicks} 上限，停手`); break; }

  const card = snap.cards.find((c) => c.id === step.id);
  if (!card) { log(`  #${step.step} ${step.id} 快照里没有这张牌，跳过`); failed++; continue; }
  if (card.parent !== 'chessboard') { log(`  #${step.step} ${step.id} 已不在棋盘（${card.parent}），跳过`); continue; }

  // 游戏自己用 isShowLight 判断这张牌亮不亮（亮=可点）。不亮就先等它亮。
  if (!card.light) {
    for (let w = 0; w < 8 && !card.light; w++) {
      await sleep(180);
      const s = await snapshot(rpc, ctx);
      const c2 = s.cards.find((x) => x.id === step.id);
      if (c2) { card.light = c2.light; card.wx = c2.wx; card.wy = c2.wy; snap = s; }
    }
  }

  const before = partition(snap);
  const slotBefore = before.inSlot.length;
  let ok = false;

  for (let attempt = 0; attempt < 6 && !ok; attempt++) {
    const jitter = attempt === 0 ? { dx: 0, dy: 0 } : { dx: (attempt % 2 ? 6 : -6), dy: (attempt > 3 ? -6 : 2) };
    await clickCard(rpc, snap, card, { dx: offset.dx + jitter.dx, dy: offset.dy + jitter.dy });
    await sleep(100);
    let s2 = await snapshot(rpc, ctx);
    const after = s2.cards.find((c) => c.id === step.id);
    if (!after || after.parent !== 'chessboard') {
      ok = true;
      snap = await waitSlotSettled(rpc, ctx, s2);
      if (attempt > 0) retried++;
    } else if (attempt < 5) {
      // 消除动画、加锁提示、开局动画期间游戏会吞掉触摸，退避久一点再试
      await sleep([250, 500, 900, 1400, 2000][attempt]);
    }
  }

  if (!ok) {
    failed++;
    mismatch = { step, snapshot: await snapshot(rpc, ctx) };
    log(`  #${step.step} ${step.id} ✗ 点了 3 次没反应，停手重算`);
    break;
  }

  clicked++;
  const nowP = partition(snap);
  const slotNow = nowP.inSlot.map((c) => c.type);
  const mark = slotNow.length < slotBefore ? '  三连消除' : '';
  if (clicked <= 12 || clicked % 20 === 0 || slotNow.length >= 5) {
    log(`  #${String(step.step).padStart(3)} ${pad(step.id, 10)} 层${pad(step.layer, 3)} type${pad(step.type, 3)} 棋盘${pad(nowP.onBoard.length, 4)} 槽[${slotNow.join(',')}]${mark}`);
  }
  if (slotNow.length >= 7) {
    log('  ✗ 卡槽塞满 7 张，游戏已判负');
    break;
  }
}

/* --- 收尾 --- */
const final = await snapshot(rpc, ctx);
const fp = partition(final);
const secs = ((Date.now() - started) / 1000).toFixed(1);
log(`\n点击 ${clicked} 次 · 重试 ${retried} · 失败 ${failed} · 用时 ${secs}s`);
log(`最终: 棋盘 ${fp.onBoard.length} 张 · 卡槽 ${fp.inSlot.length} 张 · rest ${final.restCount}/${final.totalCount}`);
log(`游戏状态: gameIsWin=${final.gameIsWin} isGameOver=${final.isGameOver}`);

const done = fp.onBoard.length === 0;
log(done ? '\n✓ 通关，棋盘已清空' : `\n✗ 还剩 ${fp.onBoard.length} 张没打完`);
if (mismatch) log(`  卡住的位置: #${mismatch.step.step} ${mismatch.step.id}`);

close();
process.exit(done ? 0 : 4);
