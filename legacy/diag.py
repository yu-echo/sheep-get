"""诊断：找出哪个进程的数据属于《羊了个羊》，并打印命中点附近的可见文本。

游戏开着的时候跑，越早越好——数据只在内存里活一段时间。
用法: py -3 -X utf8 diag.py [--cap=600] [--names=WeChatAppEx.exe,Weixin.exe]
"""
import argparse
import ctypes as C
import json
import re
import subprocess
import sys
import time
from ctypes import wintypes as W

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

# 高区分度词：能直接判出「这个进程在跑羊了个羊」
STRONG = ['easygame2021', 'cat-match', '羊了个羊']
# 字段名候选（多种可能性都试）
FIELDS = ['levelData', 'blockTypeData', 'map_md5', 'map_seed', 'mapSeed',
          'blockData', 'cardData', 'level_key', 'levelKey', 'rolNum', 'rowNum',
          'moldType', 'match_data']
CHUNK = 2 * 1024 ** 2


def procs():
    out = subprocess.run(['tasklist', '/FO', 'CSV', '/NH'], capture_output=True,
                         text=True, encoding='gbk', errors='ignore').stdout
    rows = []
    for line in out.splitlines():
        p = [x.strip('"') for x in line.split('","')]
        if len(p) < 5:
            continue
        try:
            mem = int(re.sub(r'[^\d]', '', p[4]) or 0)
        except ValueError:
            mem = 0
        rows.append((p[0], int(p[1]), mem))
    return rows


def clean(b):
    s = bytes(b).decode('utf-8', 'replace')
    return ''.join(ch if 32 <= ord(ch) < 127 or '\u4e00' <= ch <= '\u9fff' else '.' for ch in s)


def scan(pid, cap_mb, words):
    h = K.OpenProcess(0x0400 | 0x0010, False, pid)
    if not h:
        return None
    total = 0
    addr = 0
    hits = []
    needles = []
    for w in words:
        needles.append((w.encode(), 'u8', w))
        needles.append((w.encode('utf-16-le'), 'u16', w))
    try:
        while addr < 0x7FFFFFFFFFFF and total < cap_mb * 1024 ** 2:
            mbi = MBI()
            if not K.VirtualQueryEx(h, addr, C.byref(mbi), C.sizeof(mbi)):
                break
            base, size = mbi.base or 0, mbi.size
            addr = base + size
            if size == 0:
                break
            if mbi.state != 0x1000 or mbi.protect & (0x100 | 0x01) or not mbi.protect & (0x02 | 0x04 | 0x08 | 0x20 | 0x40 | 0x80):
                continue
            for off in range(0, size, CHUNK):
                if total >= cap_mb * 1024 ** 2:
                    break
                ln = min(size - off, CHUNK + 65536)
                buf = C.create_string_buffer(ln)
                rd = C.c_size_t()
                K.ReadProcessMemory(h, base + off, buf, ln, C.byref(rd))
                if not rd.value:
                    continue
                raw = buf.raw[:rd.value]
                total += rd.value
                for needle, enc, name in needles:
                    pos = raw.find(needle)
                    while pos >= 0 and len(hits) < 40:
                        ctx = raw[max(0, pos - 120):pos + 260]
                        hits.append({'word': name, 'enc': enc,
                                     'addr': base + off + pos,
                                     'ctx': clean(ctx)})
                        pos = raw.find(needle, pos + len(needle))
                del raw, buf
    finally:
        K.CloseHandle(h)
    return {'pid': pid, 'mb': round(total / 1024 ** 2, 1), 'hits': hits}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--cap', type=int, default=700)
    ap.add_argument('--pid', type=int, action='append')
    ap.add_argument('--all', action='store_true', help='扫所有进程而不只是小游戏相关进程')
    args = ap.parse_args()

    if args.pid:
        targets = [(str(p), p, 0) for p in args.pid]
    else:
        rows = procs()
        if args.all:
            targets = [r for r in sorted(rows, key=lambda r: -r[2]) if r[2] > 80000][:14]
        else:
            key = ('wechatappex', 'weixin', 'wechat')
            targets = [r for r in rows if any(k in r[0].lower() for k in key)]
    print('候选进程:', [(t[0], t[1]) for t in targets], flush=True)

    for name, pid, _ in targets:
        st = scan(pid, args.cap, STRONG + FIELDS)
        if st is None:
            print('  %s pid=%d 打不开' % (name, pid), flush=True)
            continue
        strong = [h for h in st['hits'] if h['word'] in STRONG]
        print('\n=== %s pid=%d 扫了 %s MB  强命中 %d  字段命中 %d' % (
            name, pid, st['mb'], len(strong), len(st['hits']) - len(strong)), flush=True)
        for h in st['hits'][:6]:
            print('  [%s/%s] @0x%x  %s' % (h['word'], h['enc'], h['addr'], h['ctx'][:190]))
    return 0


if __name__ == '__main__':
    sys.exit(main())
