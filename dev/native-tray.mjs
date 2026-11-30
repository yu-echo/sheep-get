/**
 * 原生求解器的 trayLimit 参数扫描。
 *
 * 起因：FastOriginalSolver.cs 里 `args[10]` 是 trayLimit（卡槽容量，合法 5..12，
 * 默认 6，并且 pruneLimit = max(6, trayLimit)）；args[9] 才是 beamWidth。
 * 我们之前把 args[10] 当「线程数」传了 8 —— 等于告诉求解器「卡槽能放 8 张」，
 * 于是它 0.1 秒 290 个节点就吐出 267 步的「解」，按真规则第 7 步就爆。
 *
 * 这里对 6 / 7 / 8 各跑一次，用「遮挡 + 卡槽」双重复核，看哪个配置才真合规。
 *
 * 跑法：cd dev && node native-tray.mjs [board.json] [秒] [trayLimit...]
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { CARD_SIZE, SLOT_LIMIT } from '../../sheepscope/src/board.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SOLVER_DIR = resolve(HERE, '../pkg/payload/SheepSolver');
const EXE = resolve(SOLVER_DIR, 'StaticFastSolver.exe');
const WORK = resolve(HERE, 'work');
mkdirSync(WORK, { recursive: true });

const file = process.argv[2] || 'board-live.json';
const secs = Number(process.argv[3] || 30);
const trays = process.argv.slice(4).map(Number);
const limits = trays.length ? trays : [6, 7, 8];
const { levelData } = JSON.parse(readFileSync(file, 'utf8'));

const cards = [];
for (const k of Object.keys(levelData).sort((a, b) => Number(a) - Number(b))) {
  for (const raw of levelData[k]) {
    cards.push({ id: raw.id, type: Number(raw.type), x: Number(raw.rolNum), y: Number(raw.rowNum), layer: Number(raw.layerNum ?? k) });
  }
}
const N = cards.length;

/** 独立复核：遮挡 + 卡槽，任何一条不合规就报第几步、为什么。 */
function check(seq) {
  const idx = new Map(cards.map((c, i) => [String(c.id), i]));
  const gone = new Uint8Array(N);
  const tray = new Map();
  let size = 0;
  for (let step = 0; step < seq.length; step++) {
    const i = idx.get(String(seq[step]));
    if (i === undefined) return { ok: false, why: `第 ${step + 1} 步引用了牌面上没有的 id ${seq[step]}` };
    if (gone[i]) return { ok: false, why: `第 ${step + 1} 步重复点了已消除的牌` };
    for (let j = 0; j < N; j++) {
      if (j === i || gone[j]) continue;
      const o = cards[j];
      const c = cards[i];
      if (o.layer > c.layer && Math.abs(o.x - c.x) < CARD_SIZE && Math.abs(o.y - c.y) < CARD_SIZE) {
        return { ok: false, why: `第 ${step + 1} 步的牌被 ${o.id} 压住` };
      }
    }
    gone[i] = 1;
    const t = cards[i].type;
    const n = (tray.get(t) || 0) + 1;
    if (n === 3) { tray.delete(t); size -= 2; } else { tray.set(t, n); size += 1; }
    if (size >= SLOT_LIMIT) return { ok: false, why: `第 ${step + 1} 步后卡槽 ${size} 张（上限 ${SLOT_LIMIT - 1}），应判负` };
  }
  const left = gone.reduce((a, v) => a + (v ? 0 : 1), 0);
  if (left) return { ok: false, why: `序列走完还剩 ${left} 张` };
  return { ok: true, why: '遮挡与卡槽全部合规，通关' };
}

const mapPath = resolve(WORK, 'tray-map.json');
writeFileSync(mapPath, JSON.stringify({ levelData, map_seed: [0, 0, 0, 0], blockTypeData: {} }), 'utf8');
const digest = createHash('sha256').update(readFileSync(mapPath)).digest('hex');
const prefixPath = resolve(WORK, 'tray-prefix.json');
writeFileSync(prefixPath, JSON.stringify({ sequence: [], map_sha256: digest }), 'utf8');

console.log(`牌局 ${file}：${N} 张 · 预算 ${secs}s · 依次试 trayLimit = ${limits.join(' / ')}\n`);

async function run(tray) {
  const out = resolve(WORK, `tray-${tray}.json`);
  const prog = resolve(WORK, `tray-${tray}.progress.json`);
  const cli = [mapPath, out, 'tight-top', '0.8', String(secs), '1997',
    '30000000', prog, prefixPath, '1024', String(tray)];
  const t0 = Date.now();
  const child = spawn(EXE, cli, { cwd: SOLVER_DIR, windowsHide: true });
  let tail = '';
  child.stdout.on('data', (d) => { tail = String(d).trim(); });
  child.stderr.on('data', (d) => { tail += ' ' + String(d).trim(); });
  const code = await new Promise((r) => child.on('close', r));
  const ms = Date.now() - t0;
  let seq = [];
  try { seq = JSON.parse(readFileSync(out, 'utf8')).sequence || []; } catch { }
  let deepest = '-';
  try { deepest = JSON.parse(readFileSync(prog, 'utf8')).deepest; } catch { }
  const v = seq.length ? check(seq) : { ok: false, why: '没出解' };
  console.log(`trayLimit=${tray}  退出码 ${code}  ${(ms / 1000).toFixed(1)}s  最深 ${deepest}/${N}  序列 ${seq.length} 步`);
  console.log(`   → ${v.ok ? '✓ ' : '✗ '}${v.why}${tail ? '   [' + tail.slice(0, 80) + ']' : ''}\n`);
  return v.ok;
}

for (const tray of limits) await run(tray);
process.exit(0);
