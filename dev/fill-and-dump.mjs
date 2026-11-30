/**
 * 把卡槽故意塞满，看游戏到底弹什么。
 *
 * 背景：自杀换牌（塞满卡槽判负 → 在失败弹窗上点「重新开始」）在实机上失败了，
 * 日志说「失败弹窗上没找到按钮」。到底是卡槽没塞满、还是弹窗按钮不叫 restart-btn，
 * 只能实测 —— 塞满之后用 probe/ui-dump.mjs 把节点名倒出来。
 *
 *   cp dev/fill-and-dump.mjs pkg/payload/app/ && cd pkg/payload/app && node fill-and-dump.mjs
 *
 * 注意 import 用 './game.mjs'：ESM 不接受绝对路径，所以这个脚本必须和 game.mjs
 * 放在同一个目录里跑（dev/ 下放着只是留档）。
 */
import {
  connect, findGameContext, snapshot, partition, calibrate, clickCard, sleep,
} from './game.mjs';

const { rpc, close } = await connect();
const ctx = await findGameContext(rpc, { timeoutMs: 20000, attMs: 800 });
const offset = await calibrate(rpc, ctx);
console.log(`ctx=${ctx} 坐标偏移=${offset.dy.toFixed(0)}`);

const state = async () => {
  const s = await snapshot(rpc, ctx);
  return { snap: s, ...partition(s) };
};

let p = await state();
console.log(`起始：棋盘 ${p.onBoard.length} 张，卡槽 ${p.inSlot.length} 张`);

let lastSlot = -1;
for (let i = 1; i <= 16; i++) {
  if (!p.onBoard.length) { console.log('棋盘空了'); break; }
  const inTray = new Set(p.inSlot.map((c) => c.type));
  const light = p.onBoard.filter((c) => c.light);
  if (!light.length) { console.log(`第 ${i} 步：没有可点的牌`); break; }
  // 挑卡槽里没有的类型，别凑成三消把卡槽清空
  const pick = light.find((c) => !inTray.has(c.type)) || light[0];
  try { await clickCard(rpc, p.snap, pick, offset); } catch (e) { console.log('  点击异常: ' + e.message); }
  await sleep(450);
  const q = await state();
  console.log(`第 ${i} 步：点 type=${pick.type} → 卡槽 ${q.inSlot.length} 张，棋盘 ${q.onBoard.length} 张`
    + (q.inSlot.length === lastSlot ? '  ← 卡槽没变，这次点击可能没生效' : ''));
  lastSlot = q.inSlot.length;
  p = q;
  if (q.inSlot.length >= 6) console.log('   卡槽 6 张了，下一张就该判负');
}

await sleep(1200);
p = await state();
console.log(`\n结束：棋盘 ${p.onBoard.length} 张，卡槽 ${p.inSlot.length} 张`);
console.log(p.inSlot.length >= 7 ? '卡槽已满 → 应该弹失败弹窗了' : '卡槽没塞满 → 自杀这条路本身就点不动');

close();
