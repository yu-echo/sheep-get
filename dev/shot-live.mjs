/* 截一张小程序当前的画面（只读），存 dev/_shot.png */
import { writeFileSync } from 'node:fs';
import { connect } from '../game.mjs';

const { rpc, close } = await connect();
let ok = false;
try { await rpc('Page.enable', {}, 6000); ok = true; } catch (e) { console.log('Page.enable:', e.message); }
const r = await rpc('Page.captureScreenshot', { format: 'png' }, 15000);
if (r && r.data) {
  writeFileSync('dev/_shot.png', Buffer.from(r.data, 'base64'));
  console.log('saved dev/_shot.png', Buffer.from(r.data, 'base64').length, 'bytes');
} else {
  console.log('no data', JSON.stringify(r).slice(0, 300));
}
close();
