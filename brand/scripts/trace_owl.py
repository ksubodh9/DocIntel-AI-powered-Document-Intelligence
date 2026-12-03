"""Trace the cleaned owl class map into a layered, palette-exact SVG mark."""
import numpy as np, cv2, potrace

cls = np.load('/home/claude/brand/work/cls_clean.npy')
H, W = cls.shape
deep = (cls == 2).astype(np.uint8)
n, cc, st, _ = cv2.connectedComponentsWithStats(deep)
order = np.argsort(-st[1:, cv2.CC_STAT_AREA]) + 1
head = (cc == order[0])
eyes = deep.astype(bool) & ~head

PAL = dict(deep='#123F3A', teal='#237A68', mint='#A8E6D1', white='#FFFFFF', saffron='#D99A49')
# bottom -> top
layers = [
    ('body', cls == 3, 'teal'),
    ('wing', cls == 4, 'mint'),
    ('face', cls == 1, 'white'),
    ('head', head, 'deep'),
    ('eyes', eyes, 'deep'),
    ('beak', cls == 5, 'mint'),
    ('star', cls == 6, 'saffron'),
]

def path_d(mask, scale):
    bm = potrace.Bitmap(~mask.astype(bool))
    plist = bm.trace(turdsize=200, alphamax=1.2, opticurve=True, opttolerance=0.3)
    f = lambda p: f"{p.x*scale:.2f} {p.y*scale:.2f}"
    out = []
    for curve in plist:
        out.append('M' + f(curve.start_point))
        for seg in curve.segments:
            if seg.is_corner:
                out.append('L' + f(seg.c) + 'L' + f(seg.end_point))
            else:
                out.append('C' + f(seg.c1) + ' ' + f(seg.c2) + ' ' + f(seg.end_point))
        out.append('Z')
    return ''.join(out)

def build(scale=0.1, colors=None):
    """Return list of (name, d, fill). Each layer is unioned with the layers
    above it (near its own edge) so stacked shapes never leave hairline gaps."""
    res = []
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (25, 25))
    for i, (name, m, col) in enumerate(layers):
        above = np.zeros_like(m, bool)
        for _, m2, _ in layers[i+1:]:
            above |= m2
        near = cv2.dilate(m.astype(np.uint8), k).astype(bool)
        mask = m | (above & near)
        # smooth raster wobble from the 8x upscale before tracing
        sig = 3 if name in ('eyes', 'beak', 'star') else 7
        mask = cv2.GaussianBlur(mask.astype(np.float32), (0, 0), sig) > 0.5
        res.append((name, path_d(mask, scale), (colors or PAL)[col]))
    return res

if __name__ == '__main__':
    import json
    data = build()
    json.dump(data, open('/home/claude/brand/work/owl_paths.json', 'w'))
    bbox = cv2.boundingRect((cls > 0).astype(np.uint8))
    print('bbox(px @1600):', bbox, 'paths', [(n, len(d)) for n, d, _ in data])
