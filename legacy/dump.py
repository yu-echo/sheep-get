"""dump 指定进程某个地址附近的可见文本，用来看真实的字段名和结构。

用法: py -3 -X utf8 dump.py <pid> <hexaddr> [--before=32768] [--after=65536] [--out=xx.txt]
"""
import argparse
import ctypes as C
import sys
from ctypes import wintypes as W

K = C.WinDLL('kernel32', use_last_error=True)
K.OpenProcess.argtypes = [W.DWORD, W.BOOL, W.DWORD]
K.OpenProcess.restype = W.HANDLE
K.CloseHandle.argtypes = [W.HANDLE]
K.ReadProcessMemory.argtypes = [W.HANDLE, C.c_void_p, C.c_void_p, C.c_size_t, C.POINTER(C.c_size_t)]
K.ReadProcessMemory.restype = W.BOOL


def clean(b):
    s = bytes(b).decode('utf-8', 'replace')
    out = []
    for ch in s:
        o = ord(ch)
        if 32 <= o < 127 or '\u4e00' <= ch <= '\u9fff' or ch in '\r\n\t':
            out.append(ch)
        else:
            out.append('.')
    return ''.join(out)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('pid', type=int)
    ap.add_argument('addr', type=lambda x: int(x, 16))
    ap.add_argument('--before', type=int, default=32768)
    ap.add_argument('--after', type=int, default=65536)
    ap.add_argument('--out')
    a = ap.parse_args()

    h = K.OpenProcess(0x0410, False, a.pid)
    if not h:
        print('OpenProcess 失败 err=%d' % C.get_last_error())
        return 1
    start = max(0, a.addr - a.before)
    ln = a.before + a.after
    buf = C.create_string_buffer(ln)
    rd = C.c_size_t()
    ok = K.ReadProcessMemory(h, C.c_void_p(start), buf, ln, C.byref(rd))
    K.CloseHandle(h)
    if not ok:
        print('ReadProcessMemory 失败 err=%d（地址可能已失效，游戏状态变了）' % C.get_last_error())
        return 1
    text = clean(buf.raw[:rd.value])
    if a.out:
        open(a.out, 'w', encoding='utf-8').write(text)
        print('已写出 %s（%d 字符）' % (a.out, len(text)))
    else:
        print(text)
    return 0


if __name__ == '__main__':
    sys.exit(main())
