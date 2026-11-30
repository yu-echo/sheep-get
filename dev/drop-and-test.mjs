/**
 * 「重启换牌」到底有没有用 —— 连换 N 次，每次都验一下第 2 关能不能解。
 *
 * 已经确认的事实：
 *   · 「放弃挑战」只把整轮从第 1 关重开，第 2 关永远是同一副死牌（三次实测同指纹）
 *   · 重启小程序之后第 2 关的牌**完全不一样**（b3fea06b → 5023c0c4，只有 20/267 条目重合）
 *   · 不同牌的难度差得离谱：一副 7 格只铺到 138/267，另一副能到 177，还有一副 12 格 82ms 就解出
 *
 * 所以「卡关 → 重启换牌」值得做，前提是换几次真能换到能解的。这个脚本就是量它。
 *
 *   cd pkg/payload/app && node drop-and-test.mjs 5
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import {
  connect, findGameContext, snapshot, partition, calibrate, clickCard, clickNode, clickAny,
  sleep, waitBoardReady, ensureInChallenge, inPlay, dismissWin,
} from './game.mjs';
import { solveExhaustive } from '../sheepscope/src/fast.mjs';

const ROUNDS = Number(process.argv[2] || 5);
const WINAPP = process.env.WINAPP || 'dev/winapp.exe';
const SEC = Number(process.argv[3] || 20);

const sigOf = (board) => createHash('sha1')
  .update(board.map((c) => `${c.id}:${c.type}`).sort().join(','))
  .digest('hex').slice(0, 8);

function toLevelData(onBoard) {
  const out = {};
  for (const c of onBoard) {
    (out[c.layer] ||= []).push({ id: c.id, type: c.type, rolNum: c.rolNum, rowNum: c.rowNum, layerNum: c.layer });
  }
  return out;
}

/** 重启小程序：必须真的关窗口，钩子只在小程序「加载那一刻」生效 */
function restart() {
  if (!existsSync(WINAPP)) throw new Error('找不到 ' + WINAPP);
  try { execFileSync(WINAPP, ['-close'], { stdio: 'pipe' }); } catch { }
  execFileSync(WINAPP, ['-open'], { stdio: 'pipe' });
}

/** 连上调试通道；主界面/断线恢复弹窗都会让 findGameContext 卡住，所以先自己处理 */
async function attach(round) {
  for (let i = 0; i < 30; i++) {
    try {
      const { rpc, close } = await connect();
      // 断线恢复弹窗：「放弃恢复」= 真的重开，不要「恢复对局」否则拿回的是上一局
      const gave = await clickNode(rpc, 7, { dx: 0, dy: 44 }, { node: 'noGiveupBtn' }, { settleMs: 1800 });
      if (gave) console.log('  点了「放弃恢复」');
      close();
      return;
    } catch { }
    await sleep(1500);
  }
  throw new Error('第 ' + round + ' 轮连不上调试通道');
}

/** 过掉当前这一关（小牌局秒解），把下一关的牌面读出来 */
async function clearAndPeek(opts) {
  const { rpc, close } = await connect();
  const ctx = await findGameContext(rpc, { timeoutMs: 30000, attMs: 800 });
  const offset = await calibrate(rpc, ctx);

  if (!(await inPlay(rpc, ctx))) {
    const r = await ensureInChallenge(rpc, ctx, offset, (m) => console.log('   ' + m));
    if (!r.ok) { close(); throw new Error('进不去对局：' + r.where); }
  }

  let s = await snapshot(rpc, ctx);
  let p = partition(s);
  console.log(`  进局：第 ${s.levelKey} 关，棋盘 ${p.onBoard.length} 张`);

  // 只处理小牌局（第一关 18 张），大牌局直接读出来交给调用方判定
  if (p.onBoard.length && p.onBoard.length <= 60 && p.inSlot.length === 0) {
    const plan = solveExhaustive(toLevelData(p.onBoard), { timeLimitMs: 15000 });
    if (plan.ok) {
      await waitBoardReady(rpc, ctx, { timeoutMs: 15000 });
      for (const id of plan.ids) {
        const card = s.cards.find((c) => c.id === id);
        if (!card) continue;
        try { await clickCard(rpc, s, card, offset); } catch { }
        await sleep(240);
        try { s = await snapshot(rpc, ctx); } catch { }
      }
      await sleep(1400);
      /* 主点击循环每张只点一次、不做校验，偶尔会有一步没点中（渲染线程卡一下
       * 就吞掉触摸），于是「清完了」其实还剩一两张。这里补一道：
       * 只要还在小牌局里就继续点亮牌，直到棋盘空了或者卡槽快满。
       * autoflow 的 playIds 是靠每张 6 次重试防这个的，这里用补点更省事。 */
      for (let i = 0; i < 30; i++) {
        try { s = await snapshot(rpc, ctx); } catch { continue; }
        p = partition(s);
        if (!p.onBoard.length || p.onBoard.length > 60) break;
        if (p.inSlot.length >= 7) break;
        const light = p.onBoard.filter((c) => c.light);
        if (!light.length) { await sleep(400); continue; }
        try { await clickCard(rpc, s, light[0], offset); } catch { }
        await sleep(320);
      }
      // 通关过场会自己走完，别去点「点击跳过」——抢着点会把过场打断成死界面
      for (let i = 0; i < 12; i++) {
        await sleep(1200);
        try { s = await snapshot(rpc, ctx); } catch { continue; }
        p = partition(s);
        if (p.onBoard.length > 60) break;
      }
      console.log(`  清掉第一关 → 第 ${s.levelKey} 关，棋盘 ${p.onBoard.length} 张`);
    }
  }

  if (!p.onBoard.length) { close(); return null; }

  const sig = sigOf(p.onBoard);
  const ld = toLevelData(p.onBoard);
  const t0 = Date.now();
  const sol = solveExhaustive(ld, { slotLimit: 7, timeLimitMs: SEC * 1000, maxNodes: 60_000_000 });
  const ms = Date.now() - t0;

  close();
  return { sig, board: p.onBoard.length, ok: sol.ok, proved: sol.proved, stopped: sol.stopped, deepest: sol.progress, nodes: sol.nodes, ms };
}

const results = [];
for (let round = 1; round <= ROUNDS; round++) {
  console.log(`\n===== 第 ${round}/${ROUNDS} 轮 =====`);
  try {
    restart();
    console.log('  已重启小程序');
    await sleep(7000);
    await attach(round);
    await sleep(2000);
    const r = await clearAndPeek();
    if (!r) { console.log('  棋盘空了，跳过'); continue; }
    const verdict = r.ok ? '★ 能解' : (r.proved ? '已穷尽→无解' : '没算出');
    console.log(`  第 2 关：${r.board} 张  sig=${r.sig}  ${verdict}  最深 ${r.deepest}/${r.board}  ${(r.ms / 1000).toFixed(1)}s`);
    results.push({ round, ...r });
  } catch (e) {
    console.log('  这轮失败：' + e.message);
  }
}

console.log('\n===== 汇总 =====');
for (const r of results) {
  console.log(`  #${r.round} sig=${r.sig} ${String(r.board).padStart(3)} 张  `
    + `${r.ok ? '能解' : r.proved ? '无解' : '未定'}  最深 ${r.deepest}/${r.board}`);
}
const uniq = new Set(results.map((r) => r.sig));
console.log(`\n共 ${results.length} 副，去重后 ${uniq.size} 副 → ${uniq.size > 1 ? '重启确实在换牌' : '重启没换牌'}`);
console.log(`能解 ${results.filter((r) => r.ok).length}/${results.length}`);
writeFileSync('work/drop-results.json', JSON.stringify(results, null, 2));
