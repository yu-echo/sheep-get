/* 校验打出来的 exe：
 *  1) 里面内嵌的 zip 与 pkg/gui/payload.zip 逐字节一致
 *  2) 从内嵌 zip 里解出 autoflow.mjs / game.mjs，sha256 与工作区源码一致
 *  3) 关键代码片段确实在里面（防止拷贝漏了）
 *
 * 用法：node dev/verify-exe.mjs
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const EXE = 'pkg/release/羊羊一键过关.exe';
const ZIP = 'pkg/gui/payload.zip';

const exe = readFileSync(EXE);
const zip = readFileSync(ZIP);
const sha = (b) => createHash('sha256').update(b).digest('hex');

/* ---- 1. 找 EOCD ----
 * go:embed 把 zip 塞在 .rodata 里，后面还有别的节，所以不能只看文件尾部 64KB。
 * 全文件倒着找 EOCD 签名，并且要求：注释长度为 0、反推出来的起点确实是 "PK\x03\x04"。
 */
const EOCD = 0x06054b50;
const PK_LOCAL = 0x04034b50;
let eocd = -1, zipStart = -1, cdSize = 0, cdOffset = 0;
for (let i = exe.length - 22; i >= 0; i--) {
  if (exe.readUInt32LE(i) !== EOCD) continue;
  if (exe.readUInt16LE(i + 20) !== 0) continue;         // 有注释就不是我们那个
  const cs = exe.readUInt32LE(i + 12);
  const co = exe.readUInt32LE(i + 16);
  const start = i - cs - co;
  if (start < 0) continue;
  if (exe.readUInt32LE(start) !== PK_LOCAL) continue;
  eocd = i; zipStart = start; cdSize = cs; cdOffset = co;
  break;
}
if (eocd < 0) { console.log('✗ 没找到 ZIP EOCD 签名'); process.exit(1); }
const zipLen = cdSize + cdOffset + 22;
const embedded = exe.subarray(zipStart, zipStart + zipLen);
console.log(`内嵌 zip: 起点 ${zipStart}，长度 ${embedded.length}（zip 文件 ${zip.length}）`);
console.log(embedded.equals(zip) ? '✓ 内嵌 zip 与 payload.zip 逐字节一致' : '✗ 内嵌 zip 与 payload.zip 不一致');
if (!embedded.equals(zip) && embedded.length === zip.length) {
  let diff = 0;
  while (diff < zip.length && embedded[diff] === zip[diff]) diff++;
  console.log(`  首个差异在 ${diff} 字节`);
}

/* ---- 2. 解出来比 sha256 ---- */
const dir = mkdtempSync(join(tmpdir(), 'sheepverify-'));
const tmpZip = join(dir, 'p.zip');
writeFileSync(tmpZip, embedded);
let bad = 0;
for (const f of ['autoflow.mjs', 'game.mjs']) {
  const target = join(dir, f.replace('/', '_'));
  try {
    execFileSync('unzip', ['-o', '-q', tmpZip, `app/${f}`, '-d', dir], { stdio: 'pipe' });
  } catch (e) {
    console.log('✗ 解压失败', f, String(e.message).slice(0, 120));
    bad++;
    continue;
  }
  const got = sha(readFileSync(join(dir, 'app', f)));
  const want = sha(readFileSync(f));
  console.log(`${got === want ? '✓' : '✗'} app/${f}  sha256 ${got.slice(0, 16)} / 源码 ${want.slice(0, 16)}`);
  if (got !== want) bad++;
}

/* ---- 2.5 内嵌的 node 运行时 ----
 * 少了它 exe 就退化成「要求本机装 Node 22」，这条必须守住。 */
const NODE_SRC = 'pkg/payload/node/node.exe';
try {
  execFileSync('unzip', ['-o', '-q', tmpZip, 'node/node.exe', '-d', dir], { stdio: 'pipe' });
  const got = sha(readFileSync(join(dir, 'node', 'node.exe')));
  const want = sha(readFileSync(NODE_SRC));
  const mb = (readFileSync(NODE_SRC).length / 1024 / 1024).toFixed(0);
  console.log(`${got === want ? '✓' : '✗'} node/node.exe  sha256 ${got.slice(0, 16)} / 源 ${want.slice(0, 16)}（${mb} MB）`);
  if (got !== want) bad++;
} catch (e) {
  console.log('✗ 内嵌 zip 里没有 node/node.exe —— 打出来的 exe 又会要求本机装 Node', String(e.message).slice(0, 80));
  bad++;
}

/* ---- 3. 关键代码存在性 ---- */
const checks = [
  ['app/autoflow.mjs', 'recoverGame'],
  ['app/autoflow.mjs', 'NO_PROGRESS_LIMIT'],
  ['app/autoflow.mjs', '一直过下去'],
  ['app/autoflow.mjs', 'clearAfterWin'],
  ['app/autoflow.mjs', 'saveWinScene'],
  ['app/autoflow.mjs', 'dumpScreen'],
  ['app/autoflow.mjs', 'isSettled'],
  ['app/autoflow.mjs', '小关通过'],
  ['app/game.mjs', 'export async function recoverGame'],
  ['app/game.mjs', 'export async function clearAfterWin'],
  ['app/game.mjs', 'export async function getPops'],
  ['app/game.mjs', 'export async function dumpScreen'],
  ['app/game.mjs', 'export async function claimReward'],
  ['app/game.mjs', 'export async function isSettled'],
  ['app/game.mjs', '开心收下'],
  ['app/game.mjs', '重摆没生效'],
];
for (const [f, needle] of checks) {
  let txt = '';
  try { txt = readFileSync(join(dir, f), 'utf8'); } catch { }
  const ok = txt.includes(needle);
  console.log(`${ok ? '✓' : '✗'} ${f} 含 ${JSON.stringify(needle)}`);
  if (!ok) bad++;
}

// 反查：旧的两道闸门必须已经不在
const af = readFileSync(join(dir, 'app/autoflow.mjs'), 'utf8');
for (const gone of ['snap.restCount === 0 && snap.levelKey && countedLevel', 'pendingSkips++']) {
  const ok = !af.includes(gone);
  console.log(`${ok ? '✓' : '✗'} 旧闸门已移除：${JSON.stringify(gone.slice(0, 40))}`);
  if (!ok) bad++;
}

console.log(bad === 0 ? '\n全部通过 ✓' : `\n有 ${bad} 项不通过 ✗`);
process.exit(bad === 0 ? 0 : 1);
