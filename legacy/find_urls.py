"""扫进程内存，捞出完整的资源 URL 和 JS 模块路径（用来回下载游戏代码查字段名）。"""
import ctypes as C
import re
import subprocess
import sys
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

CHUNK = 2 * 1024 ** 2
URL_RE = re.compile(rb'https?://[A-Za-z0-9._~:/?#\[\]@!$&\'()*+,;=%-]{10,200}')
PATH_RE = re.compile(rb'(?:remote/resources|subpackages|assets|src)/[A-Za-z0-9._/-]{4,120}\.js')
KEYWORDS = [b'levelData', b'layerNum', b'rolNum', b'moldType', b'blockType', b'cardType',
            b'matchData', b'match_data', b'levelKey', b'widthNum']


def scan(pid, cap_mb=900):
    h = K.OpenProcess(0x0400 | 0x0010, False, pid)
    if not h:
        print('pid %d 打不开' % pid)
        return
    total = 0
    addr = 0
    urls, paths = set(), set()
    kw = {k: 0 for k in KEYWORDS}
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
                for m in URL_RE.finditer(raw):
                    urls.add(m.group().decode('ascii', 'replace'))
                for m in PATH_RE.finditer(raw):
                    paths.add(m.group().decode('ascii', 'replace'))
                for k in KEYWORDS:
                    if k in raw:
                        kw[k] += raw.count(k)
                del raw, buf
    finally:
        K.CloseHandle(h)
    print('扫了 %.0f MB' % (total / 1024 ** 2))
    print('\n--- 字段名命中 ---')
    for k, v in kw.items():
        if v:
            print('  %-12s %d' % (k.decode(), v))
    print('\n--- 脚本/资源路径（%d 条，取前 25）---' % len(paths))
    for p in sorted(paths)[:25]:
        print('  ' + p)
    print('\n--- URL 域名统计 ---')
    dom = {}
    for u in urls:
        d = u.split('/')[2]
        dom[d] = dom.get(d, 0) + 1
    for d, n in sorted(dom.items(), key=lambda x: -x[1])[:10]:
        print('  %-45s %d' % (d, n))
    print('\n--- 与游戏相关的 URL（取前 15）---')
    rel = [u for u in urls if 'easygame' in u or 'catmatch' in u.lower() or 'sheep' in u]
    for u in sorted(rel)[:15]:
        print('  ' + u[:150])


if __name__ == '__main__':
    scan(int(sys.argv[1]), int(sys.argv[2]) if len(sys.argv) > 2 else 900)
