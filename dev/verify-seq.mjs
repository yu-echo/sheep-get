/** 拿求解器给的 id 序列，按游戏真实规则走一遍，看是不是合法通关 */
import { readFileSync } from 'node:fs';
const board = JSON.parse(readFileSync(new URL('./work/board.json', import.meta.url), 'utf8'));
const seq = JSON.parse(readFileSync(new URL(`./work/${process.argv[2] || 'b1'}.json`, import.meta.url), 'utf8')).sequence;
const byId = new Map(board.cards.map((c) => [c.id, c]));
const idx = new Map(board.cards.map((c, i) => [c.id, i]));
const cards = board.cards;
const blockedBy = cards.map((c, i) => {
  const out = [];
  cards.forEach((o, j) => {
    if (j !== i && o.layer > c.layer
      && Math.abs(o.rolNum - c.rolNum) < 8 && Math.abs(o.rowNum - c.rowNum) < 8) out.push(j);
  });
  return out;
});
const removed = new Array(cards.length).fill(false);
const tray = new Map();
let maxTray = 0, bad = 0;
seq.forEach((id, step) => {
  const i = idx.get(id);
  if (i === undefined) { console.log(`第 ${step} 步：id ${id} 不在牌面上 ✗`); bad++; return; }
  const blocked = blockedBy[i].filter((u) => !removed[u]);
  if (blocked.length) { if (bad++ < 5) console.log(`第 ${step} 步：${id} 还被 ${blocked.length} 张压着就点了 ✗`); }
  removed[i] = true;
  const t = cards[i].type;
  const n = (tray.get(t) || 0) + 1;
  if (n === 3) tray.delete(t); else tray.set(t, n);
  const size = [...tray.values()].reduce((a, b) => a + b, 0);
  if (size > maxTray) maxTray = size;
  if (size > 7) { if (bad++ < 5) console.log(`第 ${step} 步：卡槽 ${size} 张，爆了 ✗`); }
});
const left = removed.filter((x) => !x).length;
console.log(`序列 ${seq.length} 步｜剩 ${left} 张｜卡槽峰值 ${maxTray}/7｜违规 ${bad} 处｜${left === 0 && bad === 0 && maxTray <= 7 ? '合法通关 ✓' : '不合法 ✗'}`);
