/**
 * 备用求解器：把当前局面写成 SheepSolver 的 map JSON，喂给它的原生 exe。
 *
 *   node solver-b.mjs --time=60
 *
 * 说明：SheepSolver 的 exe 只认 levelData（每张牌的 type/rolNum/rowNum），
 * 不依赖种子，所以直接从 CDP 读出的牌面就能用。
 */
import { writeFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { connect, findGameContext, snapshot, partition, sleep } from './game.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SHEEP = resolve(HERE, '../SheepSolver');
const EXE = resolve(SHEEP, 'StaticFastSolver.exe');

const args = process.argv.slice(2);
const opt = (n, d) => {
  const hit = args.find((a) => a.startsWith(`--${n}=`));
  return hit ? hit.split('=').slice(1).join('=') : d;
};
const seconds = Number(opt('time', 60));

/* ---------- 取局面 ---------- */
const { rpc, close } = await connect();
const ctx = await findGameContext(rpc);
const snap = await snapshot(rpc, ctx);
const { onBoard } = partition(snap);
close();

if (!onBoard.length) { console.log('棋盘是空的'); process.exit(1); }

const levelData = {};
for (const c of onBoard) {
  const k = String(c.layer);
  (levelData[k] ||= []).push({
    id: c.id, type: c.type, rolNum: c.rolNum, rowNum: c.rowNum,
    layer: c.layer, metaType: 0, metaData: 0,
  });
}

const work = resolve(HERE, 'work');
mkdirSync(work, { recursive: true });
const mapPath = resolve(work, 'map.json');
writeFileSync(mapPath, JSON.stringify({ levelData, map_seed: [0, 0, 0, 0], blockTypeData: {} }), 'utf8');

const digest = createHash('sha256').update(readFileSync(mapPath)).digest('hex');
console.log(`局面: ${onBoard.length} 张 / ${Object.keys(levelData).length} 层`);
console.log(`map -> ${mapPath}`);
console.log(`exe -> ${EXE}  存在=${existsSync(EXE)}`);

if (!existsSync(EXE)) { console.log('找不到 StaticFastSolver.exe'); process.exit(2); }

/* ---------- 调原生求解器 ---------- */
const out = resolve(work, 'answer.json');
const progress = resolve(work, 'answer.progress.json');
const prefixPath = resolve(work, 'prefix.json');
writeFileSync(prefixPath, JSON.stringify({ sequence: [], map_sha256: digest }), 'utf8');

const cli = [mapPath, out, 'tight-top', '0.8', String(seconds), '1997', '2000000', progress, prefixPath, '512'];
console.log(`跑: StaticFastSolver.exe ${cli.join(' ')}`);

const t0 = Date.now();
const child = spawn(EXE, cli, { cwd: SHEEP, windowsHide: true });
child.stdout.on('data', (d) => process.stdout.write('[exe] ' + d));
child.stderr.on('data', (d) => process.stdout.write('[exe!] ' + d));
const code = await new Promise((r) => child.on('close', r));
console.log(`退出码 ${code}  用时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);

if (!existsSync(out)) { console.log('没有产出 answer.json'); process.exit(3); }
const ans = JSON.parse(readFileSync(out, 'utf8'));
const seq = ans.sequence || [];
console.log(`序列长度 ${seq.length} / 棋盘 ${onBoard.length}`);
console.log(JSON.stringify(seq.slice(0, 12)));

const ids = new Set(onBoard.map((c) => c.id));
const missing = seq.filter((x) => !ids.has(x));
console.log(`序列里不在棋盘上的条目: ${missing.length}${missing.length ? ' 例: ' + missing.slice(0, 5) : ''}`);
