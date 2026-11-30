/**
 * 单点验证：点一张牌，看它是否真的进了卡槽。用来校准 世界坐标 -> 屏幕像素 的换算。
 *
 *   node click-test.mjs          点最高层那张（一定可点）
 *   node click-test.mjs --id=1-0-8
 */
import { connect, findGameContext, snapshot, partition, worldToCss, clickCard, sleep, evalIn, calibrate } from './game.mjs';

const args = process.argv.slice(2);
const wantId = (args.find((a) => a.startsWith('--id=')) || '').split('=')[1];

const { rpc, close } = await connect();
const ctx = await findGameContext(rpc);
console.log(`上下文 ctx=${ctx}`);

const offset = await calibrate(rpc, ctx);
console.log(`坐标校准: Input -> client 偏移 dx=${offset.dx} dy=${offset.dy}`);

const snap0 = await snapshot(rpc, ctx);
const p0 = partition(snap0);
console.log(`棋盘 ${p0.onBoard.length} 张 · 卡槽 ${p0.inSlot.length} 张 · 移出区 ${p0.inMoveOut.length} 张`);
console.log(`视口 win ${snap0.view.winW.toFixed(1)}x${snap0.view.winH.toFixed(1)} · scale ${snap0.view.scaleX}/${snap0.view.scaleY} · dpr ${snap0.view.dpr} · canvas ${snap0.view.rectW}x${snap0.view.rectH} @(${snap0.view.rectX},${snap0.view.rectY})`);

// 选目标：指定 id，否则取层号最大的那张（上面没有东西压着，必然可点）
let target;
if (wantId) {
  target = p0.onBoard.find((c) => c.id === wantId);
  if (!target) { console.error(`棋盘上找不到 ${wantId}`); close(); process.exit(1); }
} else {
  target = p0.onBoard.slice().sort((a, b) => b.layer - a.layer)[0];
}
const css = worldToCss(target.wx, target.wy, snap0.view);
console.log(`\n目标 ${target.id}  type=${target.type}  layer=${target.layer}  rolNum=${target.rolNum}  rowNum=${target.rowNum}`);
console.log(`世界坐标 (${target.wx}, ${target.wy})  ->  屏幕 CSS (${css.x.toFixed(2)}, ${css.y.toFixed(2)})`);

// 视口/画布一致性检查（WMPF 的 document 是精简 shim，没有 elementFromPoint，只能比对尺寸）
const frame = await evalIn(rpc, ctx, `({fw: cc.view.getFrameSize().width, fh: cc.view.getFrameSize().height, iw: innerWidth, ih: innerHeight, hasCanvas: !!document.querySelector('canvas')})`);
console.log(`画布框架 ${frame.fw}x${frame.fh} · 视口 ${frame.iw}x${frame.ih} · canvas 存在=${frame.hasCanvas}`);
if (Math.abs(frame.fw - frame.iw) > 1 || Math.abs(frame.fh - frame.ih) > 1) {
  console.log('⚠ 画布与视口尺寸不一致，坐标需要加偏移');
}

const idBefore = target.id;
const restBefore = snap0.restCount;
console.log('\n点击…');
await clickCard(rpc, snap0, target, offset);
await sleep(420);

const snap1 = await snapshot(rpc, ctx);
const p1 = partition(snap1);
const after = snap1.cards.find((c) => c.id === idBefore);
console.log(`棋盘 ${p1.onBoard.length} 张（${p0.onBoard.length} -> ${p1.onBoard.length}）· 卡槽 ${p1.inSlot.length} 张 · rest ${restBefore} -> ${snap1.restCount}`);
console.log(`目标牌现在: ${after ? 'parent=' + after.parent + ' type=' + after.type : '已消失（三连消除或销毁）'}`);
if (p1.inSlot.length) console.log(`卡槽内容: ${p1.inSlot.map((c) => `type${c.type}(${c.id})`).join(', ')}`);

const clicked = !after || after.parent !== 'chessboard' || p1.onBoard.length < p0.onBoard.length;
console.log(`\n判定: ${clicked ? '✓ 点击生效' : '✗ 点击没生效（坐标或事件链有问题）'}`);
close();
process.exit(clicked ? 0 : 3);
