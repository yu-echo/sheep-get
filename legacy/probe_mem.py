"""只读探测：扫描 WeChatAppEx.exe 内存里是否存在牌局字段标记。"""
import ctypes as C
import json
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

MARKERS = ['levelData', 'blockTypeData', 'map_seed', 'map_md5', 'rolNum']


def pids_by_name(name):
    import subprocess
    out = subprocess.run(['tasklist', '/FO', 'CSV', '/NH'], capture_output=True, text=True,
                         encoding='gbk', errors='ignore').stdout
    pids = []
    for line in out.splitlines():
        parts = [p.strip('"') for p in line.split('","')]
        if len(parts) >= 2 and parts[0].lower() == name.lower():
            pids.append(int(parts[1]))
    return pids


def scan(pid, cap_mb=700):
    handle = K.OpenProcess(0x0400 | 0x0010, False, pid)
    if not handle:
        return {'pid': pid, 'error': 'OpenProcess 失败 err=%d（权限不足或进程已退出）' % C.get_last_error()}
    total = hits = 0
    found = {}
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
            if mbi.state != 0x1000 or mbi.protect & (0x100 | 0x01) or not mbi.protect & (0x02 | 0x04 | 0x08 | 0x20 | 0x40 | 0x80):
                continue
            for offset in range(0, size, 2 * 1024 ** 2):
                if total >= cap_mb * 1024 ** 2:
                    break
                length = min(size - offset, 2 * 1024 ** 2 + 65536)
                buffer = C.create_string_buffer(length)
                read = C.c_size_t()
                K.ReadProcessMemory(handle, base + offset, buffer, length, C.byref(read))
                if not read.value:
                    continue
                raw = buffer.raw[:read.value]
                total += read.value
                for needle, enc in needles:
                    if raw.find(needle) >= 0:
                        hits += 1
                        key = (needle.decode(enc), enc)
                        found[key] = found.get(key, 0) + 1
                del raw, buffer
    finally:
        K.CloseHandle(handle)
    return {'pid': pid, 'scanned_mb': round(total / 1024 ** 2, 1), 'hits': hits,
            'markers': {('%s[%s]' % k): v for k, v in found.items()},
            'seconds': round(time.monotonic() - started, 2)}


if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    cap = 700
    for a in sys.argv[1:]:
        if a.startswith('--cap='):
            cap = int(a.split('=')[1])
    targets = [int(x) for x in args] or pids_by_name('WeChatAppEx.exe')
    print('目标进程:', targets, '单进程上限:', cap, 'MB', flush=True)
    for pid in targets[:12]:
        print(json.dumps(scan(pid, cap), ensure_ascii=False), flush=True)
