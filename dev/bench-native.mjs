/**
 * 原生求解器（SheepSolver）的时间/节点预算基准。
 * 它是三档里唯一能铺到 240+ 的，所以单独测：给足预算会不会真解出来，
 * 以及它给出的序列在「卡槽 6 张」这条真规则下站不站得住。
 *
 * 跑法：cd dev && node bench-native.mjs board-100023.json [秒] [节点] [种子]
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';

const HERE = dirname(fileURLToPath(import.meta.url));
const EXE = resolve(HERE, '../pkg/payload/SheepSolver/StaticFastSolver.exe');
const WORK = resolve(HERE, 'work');
mkdirSync(WORK, { recursive: true });

const file = process.argv[2] || 'board-100023.json';
const secs = Number(process.argv[3] || 90);
const maxNodes = Number(process.argv[4] || 30000000);
const seed = Number(process.argv[5] || 1997);
const { levelData } = JSON.parse(readFileSync(file, 'utf8'));

const mapPath = resolve(WORK, 'bench-map.json');
writeFileSync(mapPath, JSON.stringify({ levelData, map_seed: [0, 0, 0, 0], blockTypeData: {} }), 'utf8');
const digest = createHash('sha256').update(readFileSync(mapPath)).digest('hex');
const prefixPath = resolve(WORK, 'bench-prefix.json');
writeFileSync(prefixPath, JSON.stringify({ sequence: [], map_sha256: digest }), 'utf8');

// 全部牌 id -> type，用来复核序列
const typeOf = new Map();
let total = 0;
for (const k of Object.keys(levelData)) for (const c of levelData[k]) { typeOf.set(c.id, Number(c.type)); total++; }

const out = resolve(WORK, `bench-ans-${seed}.json`);
const prog = resolve(WORK, `bench-ans-${seed}.progress.json`);

console.log(`牌局 ${file}：${total} 张；预算 ${secs}s / ${maxNodes} 节点 / seed ${seed} / 8 线程`);

const cli = [mapPath, out, 'tight-top', '0.8', String(secs), String(seed),
  String(maxNodes), prog, prefixPath, '1024', '8'];
const t0 = Date.now();
const child = spawn(EXE, cli, { cwd: resolve(HERE, '../pkg/payload/SheepSolver'), windowsHide: true });
let tail = '';
child.stdout.on('data', (d) => { tail = String(d).trim(); });
child.stderr.on('data', (d) => { tail += String(d).trim(); });
const timer = setInterval(() => {
  try {
    const j = JSON.parse(readFileSync(prog, 'utf8'));
    if (j && j.total) process.stdout.write(`\r  ${((Date.now() - t0) / 1000).toFixed(0)}s 已铺 ${j.deepest}/${j.total}   `);
  } catch { }
}, 1000);

const code = await new Promise((r) => child.on('close', r));
clearInterval(timer);
const ms = Date.now() - t0;

let deepest = '-';
try { deepest = JSON.parse(readFileSync(prog, 'utf8')).deepest; } catch { }

let seq = [];
try { seq = JSON.parse(readFileSync(out, 'utf8')).sequence || []; } catch { }

console.log(`\n退出码 ${code}，用时 ${(ms / 1000).toFixed(1)}s，最深 ${deepest}/${total}，序列 ${seq.length} 步`);
if (tail) console.log('程序输出：', tail.slice(0, 300));

if (seq.length) {
  // 按游戏真规则复核：卡槽最多放 6 张（第 7 张判负）
  const tray = new Map();
  let size = 0, ok = true, at = -1;
  for (let i = 0; i < seq.length; i++) {
    const t = typeOf.get(seq[i]);
    if (t === undefined) { ok = false; at = i; break; }
    const c = (tray.get(t) || 0) + 1;
    if (c === 3) { tray.set(t, 0); size -= 2; }
    else { tray.set(t, c); size++; }
    if (size > 6) { ok = false; at = i; break; }
  }
  console.log(ok && seq.length === total
    ? '→ 序列在「卡槽 6 张」规则下完全合法 ✓'
    : `→ 序列不合法：第 ${at + 1} 步卡槽超 6 张（或 id 对不上）`);
}
process.exit(0);
