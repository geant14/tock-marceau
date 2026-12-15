"""Generate deterministic PNG icons without third-party dependencies."""
from pathlib import Path
import math, struct, zlib
OUT=Path(__file__).resolve().parents[1]/"_site"/"icons"
OUT.mkdir(parents=True,exist_ok=True)
BG=(21,27,34)
PAPER=(245,237,219)
GOLD=(243,199,125)
BALLS=[(0,198,106),(255,69,78),(57,136,255),(255,218,40)]
def pixel(x,y):
    d=math.hypot(x-.5,y-.5)
    c=BG
    if d<=.375: c=(39,50,58)
    if .344<d<.354: c=GOLD
    if (abs(x-.5)<.068 and abs(y-.5)<.232) or (abs(y-.5)<.068 and abs(x-.5)<.232): c=PAPER
    for (cx,cy),ball in zip(((.5,.27),(.73,.5),(.5,.73),(.27,.5)),BALLS):
        if math.hypot(x-cx,y-cy)<.057: c=ball
    if d<.027: c=GOLD
    return c
def chunk(kind,data):
    return struct.pack(">I",len(data))+kind+data+struct.pack(">I",zlib.crc32(kind+data)&0xffffffff)
def write_icon(n):
    rows=bytearray()
    for j in range(n):
        rows.append(0)
        for i in range(n):
            samples=[pixel((i+dx)/n,(j+dy)/n) for dx,dy in ((.25,.25),(.75,.25),(.25,.75),(.75,.75))]
            rows.extend(sum(s[k] for s in samples)//4 for k in range(3))
    data=b"\x89PNG\r\n\x1a\n"+chunk(b"IHDR",struct.pack(">IIBBBBB",n,n,8,2,0,0,0))+chunk(b"IDAT",zlib.compress(rows,9))+chunk(b"IEND",b"")
    (OUT/f"tock-{n}.png").write_bytes(data)
for size in (180,192,512): write_icon(size)
