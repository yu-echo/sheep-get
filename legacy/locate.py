"""定位某个词在进程内存里的所有出现位置，打印上下文，用来看真实数据形态。"""
import ctypes as C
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


def clean(b):
    s = bytes(b).decode('utf-8', 'replace')
    return ''.join(ch if (32 <= ord(ch) < 127 or '\u4e00' <= ch <= '\u9fff') else '.' for ch in s)


def main():
    pid = int(sys.argv[1])
    word = sys.argv[2].encode()
    want = int(sys.argv[3]) if len(sys.argv) > 3 else 6
    before = int(sys.argv[4]) if len(sys.argv) > 4 else 120
    after = int(sys.argv[5]) if len(sys.argv) > 5 else 420

    h = K.OpenProcess(0x0410, False, pid)
    if not h:
        print('打不开进程 err=%d' % C.get_last_error())
        return 1
    addr = 0
    total = 0
    shown = 0
    try:
        while addr < 0x7FFFFFFFFFFF and shown < want:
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
                ln = min(size - off, CHUNK + 65536)
                buf = C.create_string_buffer(ln)
                rd = C.c_size_t()
                K.ReadProcessMemory(h, base + off, buf, ln, C.byref(rd))
                if not rd.value:
                    continue
                raw = buf.raw[:rd.value]
                total += rd.value
                pos = raw.find(word)
                while pos >= 0 and shown < want:
                    lo = max(0, pos - before)
                    seg = raw[lo:pos + after]
                    print('\n===== #%d  @0x%x  (%s) =====' % (shown + 1, base + off + pos, sys.argv[2]))
                    print(clean(seg))
                    shown += 1
                    pos = raw.find(word, pos + len(word))
                del raw, buf
    finally:
        K.CloseHandle(h)
    print('\n共扫 %.0f MB，展示 %d 处' % (total / 1024 ** 2, shown))
    return 0


if __name__ == '__main__':
    sys.exit(main())
