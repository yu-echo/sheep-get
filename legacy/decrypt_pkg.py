"""解开微信 PC 端加密的 wxapkg（V1MMWX），只为确认游戏代码里的字段名。"""
import hashlib
import struct
import sys
from pathlib import Path

from Crypto.Cipher import AES

APPID = 'wx141bfb9b73c970a9'
SALT = b'saltiest'
IV = b'the iv: 16 bytes'


def decrypt(path):
    raw = Path(path).read_bytes()
    if raw[:6] != b'V1MMWX':
        return raw, 'plain'
    key = hashlib.pbkdf2_hmac('sha1', APPID.encode(), SALT, 1000, 16)
    out = AES.new(key, AES.MODE_CBC, IV).decrypt(raw[6:])
    return out, 'v1mmwx'


def parse_pkg(blob):
    """返回 (文件名, 内容) 列表。"""
    pos = 0
    if blob[:1] == b'\xbe':
        pos = 1
    else:
        raise ValueError('不是 wxapkg，首字节 %r' % blob[:1])
    _info1, idx_len, body_len = struct.unpack('>III', blob[pos:pos + 12])
    pos += 12
    if blob[pos] != 0xed:
        raise ValueError('标记位异常 %r' % blob[pos:pos + 1])
    pos += 1
    count = struct.unpack('>I', blob[pos:pos + 4])[0]
    pos += 4
    entries = []
    for _ in range(count):
        name_len = struct.unpack('>I', blob[pos:pos + 4])[0]
        pos += 4
        name = blob[pos:pos + name_len].decode('utf-8', 'replace')
        pos += name_len
        off, size = struct.unpack('>II', blob[pos:pos + 8])
        pos += 8
        entries.append((name, off, size))
    body_start = pos
    return [(n, blob[body_start + o:body_start + o + s]) for n, o, s in entries]


if __name__ == '__main__':
    src = sys.argv[1]
    outdir = Path(sys.argv[2] if len(sys.argv) > 2 else 'pkg_out')
    blob, kind = decrypt(src)
    print('解密方式:', kind, '长度', len(blob), '首字节', blob[:1])
    files = parse_pkg(blob)
    print('文件数:', len(files))
    outdir.mkdir(parents=True, exist_ok=True)
    for name, content in files:
        p = outdir / name.lstrip('/').replace('\\', '/')
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(content)
    total = sum(len(c) for _, c in files)
    print('已解出', len(files), '个文件，共', round(total / 1024 / 1024, 2), 'MB ->', outdir)
