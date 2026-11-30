"""从微信小游戏进程内存里只读取牌局。

不抓包、不装证书、不改代理、不注入、不写进程内存。
只做三件事：VirtualQueryEx 枚举可读区域 -> ReadProcessMemory 读块 -> 正则找 levelData 并解析。

用法:
    python scan.py                    # 扫描所有小游戏进程，输出最新牌局
    python scan.py --list             # 只列出进程，不扫描
    python scan.py --cap=400          # 每进程扫描上限 MB（默认 700）
    python scan.py --out=xxx.json     # 指定输出路径
"""
import argparse
import ctypes as C
import json
import re
import subprocess
import sys
import time
from ctypes import wintypes as W
from pathlib import Path

K = C.WinDLL('kernel32', use_last_error=True)
K.OpenProcess.argtypes = [W.DWORD, W.BOOL, W.DWORD]
K.OpenProcess.restype = W.HANDLE
K.CloseHandle.argtypes = [W.HANDLE]
K.ReadProcessMemory.argtypes = [W.HANDLE, C.c_void_p, C.c_void_p, C.c_size_t, C.POINTER(C.c_size_t)]
K.ReadProcessMemory.restype = W.BOOL


class MBI(C.Structure):
    _fields_ = [('base', C.c_void_p), ('allocation', C.c_void_p),
                ('allocation_protect', W.DWORD), ('size', C.c_size_t),
                ('state', W.DWORD), ('protect', W.DWORD), ('type', W.DWORD)]


K.VirtualQueryEx.argtypes = [W.HANDLE, C.c_void_p, C.POINTER(MBI), C.c_size_t]
K.VirtualQueryEx.restype = C.c_size_t

MARKERS = ['levelData', 'blockTypeData', 'map_seed', 'map_md5']
DECODER = json.JSONDecoder()
CHUNK = 2 * 1024 ** 2


def pids_by_name(name='WeChatAppEx.exe'):
    try:
        out = subprocess.run(['tasklist', '/FO', 'CSV', '/NH'], capture_output=True,
                             text=True, encoding='gbk', errors='ignore').stdout
    except OSError:
        return []
    pids = []
    for line in out.splitlines():
        parts = [p.strip('"') for p in line.split('","')]
        if len(parts) >= 2 and parts[0].lower() == name.lower():
            try:
                pids.append(int(parts[1]))
            except ValueError:
                continue
    return pids


def normalize(levels):
    """把游戏里的层字典规范化成求解器接受的形式，并做完整性检查。"""
    if not isinstance(levels, dict) or not levels:
        return None
    # 内存里可能是 {"levelData": {"1": [...]}} 这种外层包装，先脱一层
    if 'levelData' in levels and isinstance(levels['levelData'], dict):
        inner = levels['levelData']
        if inner and all(str(k).lstrip('-').isdigit() for k in inner):
            levels = inner
    if not levels:
        return None
    out = {}
    total = 0
    try:
        for key, cards in levels.items():
            if not str(key).lstrip('-').isdigit():
                return None
            if not isinstance(cards, list) or not cards:
                return None
            layer = int(key)
            bucket = []
            for c in cards:
                if not isinstance(c, dict):
                    return None
                if not isinstance(c.get('id'), str):
                    return None
                vals = [c.get(k) for k in ('type', 'rolNum', 'rowNum')]
                if not all(isinstance(v, (int, float)) for v in vals):
                    return None
                layer_num = c.get('layerNum', layer)
                if not isinstance(layer_num, (int, float)):
                    layer_num = layer
                bucket.append({
                    'id': c['id'],
                    'type': int(c['type']),
                    'rolNum': int(c['rolNum']),
                    'rowNum': int(c['rowNum']),
                    'layerNum': int(layer_num),
                })
            out[str(key)] = bucket
            total += len(bucket)
    except (TypeError, ValueError, KeyError):
        return None
    if total < 18 or total > 800:
        return None
    return out


def quality(levels):
    """完整性打分：牌数、类型已分配比例、类型数量是否都是 3 的倍数。"""
    cards = [c for b in levels.values() for c in b]
    n = len(cards)
    kinds = {}
    for c in cards:
        kinds[c['type']] = kinds.get(c['type'], 0) + 1
    zero = kinds.get(0, 0)
    bad = sum(1 for k, v in kinds.items() if k != 0 and v % 3)
    score = 0
    if n % 3 == 0:
        score += 2
    if zero == 0:
        score += 4
        if bad == 0:
            score += 2
    distinct = len(kinds)
    return {'cards': n, 'types': distinct, 'unassigned': zero,
            'bad_groups': bad, 'layers': len(levels), 'score': score}


def extract_json_after(text, idx):
    """从 marker 结尾处往后取一个 JSON 值。

    内存里三种形态都要认：
      1. 裸对象      "levelData":{"1":[...]}
      2. 外层包装    "levelData":{"levelData":{...}}   （交给 normalize 脱壳）
      3. 二次序列化  "levelData":"{\\"1\\":[...]}"       （字符串里再套一层 JSON）
    """
    limit = min(len(text), idx + 200)
    i = idx
    # marker 自带引号时（"levelData":），先吃掉闭合引号，否则会被当成值的开头
    if i < limit and text[i] == '"':
        i += 1
    while i < limit and text[i] in ' \t\r\n:=':
        i += 1
    if i >= limit:
        return None
    ch = text[i]
    if ch == '"':
        try:
            s, _ = DECODER.raw_decode(text[i:])
        except (ValueError, json.JSONDecodeError):
            return None
        if isinstance(s, str):
            t = s.strip()
            if t[:1] in ('{', '['):
                try:
                    return json.loads(t)
                except (ValueError, json.JSONDecodeError):
                    return None
        return None
    if ch in '{[':
        try:
            value, _ = DECODER.raw_decode(text[i:])
            return value
        except (ValueError, json.JSONDecodeError):
            return None
    return None


def scan_pid(pid, cap_mb, found):
    handle = K.OpenProcess(0x0400 | 0x0010, False, pid)
    if not handle:
        return {'pid': pid, 'error': '打不开进程 err=%d' % C.get_last_error()}
    total = 0
    address = 0
    started = time.monotonic()
    needles = [(s.encode(), 'utf-8') for s in MARKERS] + [(s.encode('utf-16-le'), 'utf-16-le') for s in MARKERS]
    try:
        while address < 0x7FFFFFFFFFFF and total < cap_mb * 1024 ** 2:
            mbi = MBI()
            if not K.VirtualQueryEx(handle, address, C.byref(mbi), C.sizeof(mbi)):
                break
            base, size = mbi.base or 0, mbi.size
            address = base + size
            if size == 0:
                break
            readable = mbi.state == 0x1000 and not (mbi.protect & (0x100 | 0x01)) and \
                       bool(mbi.protect & (0x02 | 0x04 | 0x08 | 0x20 | 0x40 | 0x80))
            if not readable:
                continue
            for offset in range(0, size, CHUNK):
                if total >= cap_mb * 1024 ** 2:
                    break
                length = min(size - offset, CHUNK + 65536)
                buffer = C.create_string_buffer(length)
                read = C.c_size_t()
                K.ReadProcessMemory(handle, base + offset, buffer, length, C.byref(read))
                if not read.value:
                    continue
                raw = buffer.raw[:read.value]
                total += read.value
                for needle, enc in needles:
                    pos = raw.find(needle)
                    while pos >= 0:
                        region = raw[max(0, pos - 4096):min(len(raw), pos + 400000)]
                        text = region.decode(enc, errors='ignore')
                        rel = pos - max(0, pos - 4096)
                        if needle == b'levelData':
                            value = extract_json_after(text, rel + len('levelData'))
                            norm = normalize(value) if isinstance(value, dict) else None
                            if norm:
                                q = quality(norm)
                                key = json.dumps(norm, sort_keys=True)
                                if key not in found['levels']:
                                    found['levels'][key] = {
                                        'levelData': norm, 'quality': q,
                                        'source': 'pid:%d@0x%x[%s]' % (pid, base + offset + pos, enc),
                                    }
                        else:
                            value = extract_json_after(text, rel + len(needle.decode()))
                            if isinstance(value, (list, dict, int, str)):
                                k = needle.decode() + ':' + json.dumps(value, sort_keys=True)[:400]
                                found.setdefault('meta', {})
                                if k not in found['meta']:
                                    found['meta'][k] = value
                        pos = raw.find(needle, pos + len(needle))
                del raw, buffer
    finally:
        K.CloseHandle(handle)
    return {'pid': pid, 'scanned_mb': round(total / 1024 ** 2, 1),
            'seconds': round(time.monotonic() - started, 2)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--cap', type=int, default=700, help='每个进程扫描上限 MB')
    ap.add_argument('--out', help='输出路径（默认写到 sheepscope/web/data/live.json）')
    ap.add_argument('--list', action='store_true', help='只列进程')
    ap.add_argument('--pid', type=int, action='append', help='指定进程号（可多次）')
    args = ap.parse_args()

    pids = args.pid or pids_by_name()
    if not pids:
        print('没有找到 WeChatAppEx.exe —— 微信没开，或者小游戏没在运行。')
        return 1
    print('小游戏进程:', pids)
    if args.list:
        return 0

    found = {'levels': {}, 'meta': {}}
    for pid in pids:
        st = scan_pid(pid, args.cap, found)
        print('  pid %-6d 扫了 %7s MB  %5ss  %s' % (
            st['pid'], st.get('scanned_mb', '-'), st.get('seconds', '-'),
            st.get('error', '')), flush=True)

    if not found['levels']:
        print('\n没有扫到牌局。确认：①游戏已进入关卡画面（不是大厅）②玩的是小游戏而不是小程序的网页壳。')
        return 2

    ranked = sorted(found['levels'].values(), key=lambda x: (x['quality']['score'], x['quality']['cards']), reverse=True)
    best = ranked[0]
    q = best['quality']
    print('\n找到 %d 份牌局副本，采用最优的一份：' % len(ranked))
    print('  牌数 %d，层数 %d，类型 %d，未分配(type=0) %d，坏组 %d，完整性得分 %d/8'
          % (q['cards'], q['layers'], q['types'], q['unassigned'], q['bad_groups'], q['score']))
    print('  来源', best['source'])
    if q['unassigned']:
        print('  ⚠ 有 type=0 的牌（还没洗牌），这份是骨架，不能解')
    if q['cards'] % 3:
        print('  ⚠ 牌数不是 3 的倍数，可能残缺')

    payload = {'levelData': best['levelData'], 'source': best['source'],
               'quality': q, 'scannedAt': time.strftime('%Y-%m-%d %H:%M:%S'),
               'meta': found['meta']}
    out = Path(args.out) if args.out else Path(__file__).resolve().parent.parent / 'sheepscope' / 'web' / 'data' / 'live.json'
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding='utf-8')
    print('\n已写出:', out)
    print('下一步: node src/solve-cli.mjs web/data/live.json --time=60000 --print=steps')
    return 0


if __name__ == '__main__':
    sys.exit(main())
