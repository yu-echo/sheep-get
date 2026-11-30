/**
 * 正确 trayLimit 下，多随机种子/参数并行长跑原生求解器。
 *
 * FastOriginalSolver.cs 的 CLI：
 *   args[2] mode   args[3] first   args[4] limit(秒)   args[5] seed
 *   args[6] stateLimit(节点)  args[7] progressPath  args[8] prefixPath
 *   args[9] beamWidth  args[10] trayLimit（卡槽能放几张，默认 6）
 *
 * 跑法：cd dev && node native-seeds.mjs [board.json] [秒] [tray] [seed:first ...]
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
const secs = Number(process.argv[3] || 180);
const tray = Number(process.argv[4] || 6);
const pairs = process.argv.slice(5).length ? process.argv.slice(5) : ['1997:0.8', '7:0', '11:0.8', '13:0'];
const { levelData } = JSON.parse(readFileSync(file, 'utf8'));

const cards = [];
for (const k of Object.keys(levelData).sort((a, b) => Number(a) - Number(b))) {
  for (const raw of levelData[k]) {
    cards.push({ id: raw.id, type: Number(raw.type), x: Number(raw.rolNum), y: Number(raw.rowNum), layer: Number(raw.layerNum ?? k) });
  }
}
const N = cards.length;

function check(seq) {
  const idx = new Map(cards.map((c, i) => [String(c.id), i]));
  const gone = new Uint8Array(N);
  const trayMap = new Map();
  let size = 0;
  for (let step = 0; step < seq.length; step++) {
    const i = idx.get(String(seq[step]));
    if (i === undefined) return { ok: false, why: `第 ${step + 1} 步 id 不在牌面上` };
    if (gone[i]) return { ok: false, why: `第 ${step + 1} 步重复点了已消除的牌` };
    for (let j = 0; j < N; j++) {
      if (j === i || gone[j]) continue;
      const o = cards[j]; const c = cards[i];
      if (o.layer > c.layer && Math.abs(o.x - c.x) < CARD_SIZE && Math.abs(o.y - c.y) < CARD_SIZE) {
        return { ok: false, why: `第 ${step + 1} 步的牌被 ${o.id} 压住` };
      }
    }
    gone[i] = 1;
    const t = cards[i].type;
    const n = (trayMap.get(t) || 0) + 1;
    if (n === 3) { trayMap.delete(t); size -= 2; } else { trayMap.set(t, n); size += 1; }
    if (size >= SLOT_LIMIT) return { ok: false, why: `第 ${step + 1} 步后卡槽 ${size} 张，应判负` };
  }
  const left = gone.reduce((a, v) => a + (v ? 0 : 1), 0);
  return left ? { ok: false, why: `还剩 ${left} 张` } : { ok: true, why: '遮挡与卡槽全部合规，通关' };
}

const mapPath = resolve(WORK, `seeds-map-${tray}.json`);
writeFileSync(mapPath, JSON.stringify({ levelData, map_seed: [0, 0, 0, 0], blockTypeData: {} }), 'utf8');
const digest = createHash('sha256').update(readFileSync(mapPath)).digest('hex');
const prefixPath = resolve(WORK, `seeds-prefix-${tray}.json`);
writeFileSync(prefixPath, JSON.stringify({ sequence: [], map_sha256: digest }), 'utf8');

console.log(`牌局 ${file}：${N} 张 · trayLimit=${tray} · ${secs}s · ${pairs.length} 个种子并行\n`);

const runs = pairs.map(async (pair) => {
  const [seed, first] = pair.split(':');
  const out = resolve(WORK, `seeds-ans-${tray}-${seed}.json`);
  const prog = resolve(WORK, `seeds-ans-${tray}-${seed}.progress.json`);
  const cli = [mapPath, out, 'tight-top', first || '0.8', String(secs), seed,
    '60000000', prog, prefixPath, '1024', String(tray)];
  const t0 = Date.now();
  const child = spawn(EXE, cli, { cwd: SOLVER_DIR, windowsHide: true });
  let tail = '';
  child.stdout.on('data', (d) => { tail = String(d).trim(); });
  const code = await new Promise((r) => child.on('close', r));
  const ms = Date.now() - t0;
  let seq = [];
  try { seq = JSON.parse(readFileSync(out, 'utf8')).sequence || []; } catch { }
  let deepest = '-';
  try { deepest = JSON.parse(readFileSync(prog, 'utf8')).deepest; } catch { }
  const v = seq.length ? check(seq) : { ok: false, why: '没出解' };
  console.log(`seed ${String(seed).padStart(5)} first ${first || '0.8'}  退出码 ${code}  ${(ms / 1000).toFixed(0)}s  最深 ${deepest}/${N}  ${seq.length} 步  → ${v.ok ? '✓' : '✗'} ${v.why}`);
  if (tail) console.log(`        ${tail.slice(0, 120)}`);
  return { seed, ok: v.ok, seq };
});

const results = await Promise.all(runs);
const win = results.find((r) => r.ok);
if (win) {
  const p = resolve(WORK, `WIN-${win.seed}.json`);
  writeFileSync(p, JSON.stringify({ sequence: win.seq }, null, 0), 'utf8');
  console.log(`\n✓ 解出：seed ${win.seed}，已存 ${p}`);
} else {
  console.log('\n✗ 全部没解出（每个都过大预算，说明这批种子都不行）');
}
process.exit(0);
