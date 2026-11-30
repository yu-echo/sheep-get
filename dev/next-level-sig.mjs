/**
 * 解掉当前这一关，然后把下一关的牌面指纹打出来。
 *
 * 用来回答一个卡住很久的问题：**重启小程序 + 放弃恢复，第 2 关会不会重新洗牌？**
 * 如果指纹变了，那「换牌」就有解了 —— 不必再跟「放弃挑战」这种只重开整轮、
 * 第二关永远是同一副的操作纠缠。
 *
 *   cd pkg/payload/app && node next-level-sig.mjs
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import {
  connect, findGameContext, snapshot, partition, calibrate, clickCard, sleep, waitBoardReady,
} from './game.mjs';
import { solveExhaustive } from '../sheepscope/src/fast.mjs';

const { rpc, close } = await connect();
const ctx = await findGameContext(rpc, { timeoutMs: 25000, attMs: 800 });
const offset = await calibrate(rpc, ctx);

const st = async () => {
  const s = await snapshot(rpc, ctx);
  return { s, p: partition(s) };
};

let { s, p } = await st();
console.log(`当前：第 ${s.levelKey} 关，棋盘 ${p.onBoard.length} 张，卡槽 ${p.inSlot.length} 张`);

/** 把棋盘上的牌组建成 solveExhaustive 要的 levelData */
function toLevelData(onBoard) {
  const out = {};
  for (const c of onBoard) {
    (out[c.layer] ||= []).push({ id: c.id, type: c.type, rolNum: c.rolNum, rowNum: c.rowNum, layerNum: c.layer });
  }
  return out;
}

if (p.inSlot.length === 0 && p.onBoard.length) {
  const plan = solveExhaustive(toLevelData(p.onBoard), { timeLimitMs: 15000 });
  console.log(`求解：${plan.ok ? `解出 ${plan.ids.length} 步` : '未解出'}`);
  if (plan.ok) {
    await waitBoardReady(rpc, ctx, { timeoutMs: 15000 });
    for (const id of plan.ids) {
      const card = s.cards.find((c) => c.id === id);
      if (!card) continue;
      try { await clickCard(rpc, s, card, offset); } catch { }
      await sleep(260);
      try { s = await snapshot(rpc, ctx); } catch { }
    }
    await sleep(1500);
  }
}

({ s, p } = await st());
console.log(`\n之后：第 ${s.levelKey} 关，棋盘 ${p.onBoard.length} 张，卡槽 ${p.inSlot.length} 张`);

if (p.onBoard.length) {
  const sig = createHash('sha1')
    .update(p.onBoard.map((c) => `${c.id}:${c.type}`).sort().join(','))
    .digest('hex').slice(0, 8);
  console.log(`指纹：${sig}`);
  let prev = '';
  try { prev = readFileSync('work/sig-before-restart.txt', 'utf8').trim(); } catch { }
  console.log(`重启前：${prev || '(没记录)'}`);
  if (prev) console.log(`→ ${prev.split(' ')[0] === sig ? '没变（同一副牌）' : '变了（换牌成功）'}`);
  writeFileSync('work/sig-after-restart.txt', `${sig} ${s.levelKey} ${p.onBoard.length}`);
}

close();
