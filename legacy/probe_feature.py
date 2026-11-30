"""按二进制特征在进程内存里定位 protobuf 结构。

用途：
  1. 找 .map 原始字节（magic ".map" + u32 版本号 10）
  2. 找 proto_game_map 的字段号定义（从 protobufjs 生成的解码器代码里读）
"""
import ctypes as C
import re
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
MAP_MAGIC = b'.map' + (10).to_bytes(4, 'little')


def clean(b):
    s = bytes(b).decode('utf-8', 'replace')
    return ''.join(ch if (32 <= ord(ch) < 127 or '\u4e00' <= ch <= '\u9fff') else '.' for ch in s)


def main():
    pid = int(sys.argv[1])
    mode = sys.argv[2] if len(sys.argv) > 2 else 'map'
    h = K.OpenProcess(0x0410, False, pid)
    if not h:
        print('打不开 err=%d' % C.get_last_error())
        return 1
    addr = 0
    total = 0
    found = []
    try:
        while addr < 0x7FFFFFFFFFFF and len(found) < 30:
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
                if mode == 'map':
                    pos = raw.find(MAP_MAGIC)
                    while pos >= 0 and len(found) < 30:
                        found.append(((base + off + pos), raw[pos:pos + 96]))
                        pos = raw.find(MAP_MAGIC, pos + 4)
                else:
                    # 从解码器代码里读字段号：writer.uint32(<tag>) 紧跟着 fork
                    for m in re.finditer(rb'GameMap\.encode[\s\S]{0,3000}', raw):
                        seg = m.group()
                        tags = re.findall(rb'uint32\((\d+)\)', seg)
                        fields = sorted({int(t) >> 3 for t in tags if t.isdigit() and int(t) < 200})
                        if fields and len(found) < 8:
                            found.append(((base + off + m.start()), seg[:900], fields))
                            break
                del raw, buf
    finally:
        K.CloseHandle(h)

    print('扫了 %.0f MB，命中 %d 处' % (total / 1024 ** 2, len(found)))
    for i, f in enumerate(found):
        if mode == 'map':
            addr, blob = f
            print('\n===== #%d @0x%x =====' % (i + 1, addr))
            print('  前 96 字节:', blob.hex())
            print('  可读:', clean(blob)[:90])
        else:
            addr, seg, fields = f
            print('\n===== #%d @0x%x  推断字段号: %s =====' % (i + 1, addr, fields))
            print('  ', clean(seg)[:700])
    return 0


if __name__ == '__main__':
    sys.exit(main())
