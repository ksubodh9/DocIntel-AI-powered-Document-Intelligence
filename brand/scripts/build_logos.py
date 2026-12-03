"""Build the BimaVani logo system (SVG) from the traced owl paths.

Interim artwork: the owl is vector-traced from the approved brand board and must be
replaced by the designer's master SVGs when they arrive. Layout proportions follow
the board (wordmark cap height ~0.34 x owl height, Inter Bold, Deep Teal).
"""
import json, os
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen

OUT = '/home/claude/brand/out/svg'
os.makedirs(OUT, exist_ok=True)
FONTS = '/home/claude/brand/fonts_pkg/package'
BOLD = f'{FONTS}/700Bold/Inter_700Bold.ttf'
MEDIUM = f'{FONTS}/500Medium/Inter_500Medium.ttf'

DEEP, TEAL, MINT, IVORY, SAFFRON, WHITE = '#123F3A', '#237A68', '#A8E6D1', '#F7F5ED', '#D99A49', '#FFFFFF'

PATHS = {n: d for n, d, _ in json.load(open('/home/claude/brand/work/owl_paths.json'))}
ORDER = ['body', 'wing', 'face', 'head', 'eyes', 'beak', 'star']
# Owl bounds in path units (traced at 0.1 x 1600px)
OX, OY, OW, OH = 5.9, 6.0, 148.1, 147.8

SCHEMES = {
    # face colour None = knocked out (background shows through)
    'primary':    dict(body=TEAL, wing=MINT, face=WHITE, head=DEEP, eyes=DEEP, beak=MINT, star=SAFFRON),
    'reversed':   dict(body=WHITE, wing=MINT, face=None, head=WHITE, eyes=WHITE, beak=SAFFRON, star=SAFFRON),
    'reversed-1c': dict(body=WHITE, wing=WHITE, face=None, head=WHITE, eyes=WHITE, beak=WHITE, star=WHITE),
    'mono':       dict(body=DEEP, wing=DEEP, face=None, head=DEEP, eyes=DEEP, beak=DEEP, star=DEEP),
    'black':      dict(body='#000', wing='#000', face=None, head='#000', eyes='#000', beak='#000', star='#000'),
}

_uid = [0]

def owl(scheme, x, y, h):
    """Owl group whose bounding box top-left is (x,y) with height h."""
    s = h / OH
    c = SCHEMES[scheme]
    tf = f'translate({x - OX * s:.3f} {y - OY * s:.3f}) scale({s:.5f})'
    if c['face'] is not None:
        body = ''.join(f'<path d="{PATHS[n]}" fill="{c[n]}"/>' for n in ORDER)
        return f'<g transform="{tf}">{body}</g>'
    _uid[0] += 1
    mid = f'face-cut-{_uid[0]}'
    below = ''.join(f'<path d="{PATHS[n]}" fill="{c[n]}"/>' for n in ORDER[:2])
    above = ''.join(f'<path d="{PATHS[n]}" fill="{c[n]}"/>' for n in ORDER[3:])
    mask = (f'<mask id="{mid}" maskUnits="userSpaceOnUse" x="0" y="0" width="160" height="160">'
            f'<rect width="160" height="160" fill="#fff"/><path d="{PATHS["face"]}" fill="#000"/></mask>')
    return f'<g transform="{tf}">{mask}<g mask="url(#{mid})">{below}</g>{above}</g>'


class Text:
    def __init__(self, font_path):
        self.f = TTFont(font_path)
        self.gs = self.f.getGlyphSet()
        self.cmap = self.f.getBestCmap()
        self.upm = self.f['head'].unitsPerEm
        self.cap = self.f['OS/2'].sCapHeight
        self.hmtx = self.f['hmtx']
        self.kern = self._kerning()

    def _kerning(self):
        # GPOS pair kerning (format 1 pairs only; enough for this wordmark)
        out = {}
        try:
            gpos = self.f['GPOS'].table
        except KeyError:
            return out
        for lookup in gpos.LookupList.Lookup:
            if lookup.LookupType != 2:
                continue
            for st in lookup.SubTable:
                if st.Format != 1:
                    continue
                cov = st.Coverage.glyphs
                for i, ps in enumerate(st.PairSet):
                    for pv in ps.PairValueRecord:
                        v = pv.Value1.XAdvance if pv.Value1 and hasattr(pv.Value1, 'XAdvance') else 0
                        if v:
                            out[(cov[i], pv.SecondGlyph)] = v
        return out

    def path(self, text, x, baseline, cap_px, tracking=0.0):
        """Return (svg path d, advance width) for text with given cap height in px."""
        s = cap_px / self.cap
        pen = SVGPathPen(self.gs)
        cx = 0.0
        prev = None
        for ch in text:
            g = self.cmap[ord(ch)]
            if prev is not None:
                cx += self.kern.get((prev, g), 0)
            tp = TransformPen(pen, (s, 0, 0, -s, x + cx * s, baseline))
            self.gs[g].draw(tp)
            cx += self.hmtx[g][0] + tracking * self.upm
            prev = g
        width = (cx - tracking * self.upm) * s
        return pen.getCommands(), width

    def ink_bounds(self, text, cap_px, tracking=0.0):
        """(xmin, xmax) of the inked text at x=0, in px."""
        s = cap_px / self.cap
        bp = BoundsPen(self.gs)
        cx, prev = 0.0, None
        for ch in text:
            g = self.cmap[ord(ch)]
            if prev is not None:
                cx += self.kern.get((prev, g), 0)
            self.gs[g].draw(TransformPen(bp, (s, 0, 0, s, cx * s, 0)))
            cx += self.hmtx[g][0] + tracking * self.upm
            prev = g
        return bp.bounds[0], bp.bounds[2]

    def ink_left(self, text, cap_px):
        """Left side bearing of first glyph in px (for optical alignment)."""
        g = self.cmap[ord(text[0])]
        bp = BoundsPen(self.gs); self.gs[g].draw(bp)
        return bp.bounds[0] * cap_px / self.cap


BOLD_T, MED_T = Text(BOLD), Text(MEDIUM)
WORD = 'BimaVani'
TAG = 'Insurance, made understandable.'
TRACK = -0.012   # slight negative tracking as on the board


def svg(w, h, body, title):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w:.1f} {h:.1f}" '
            f'width="{w:.0f}" height="{h:.0f}" role="img" aria-label="{title}">'
            f'<title>{title}</title>{body}</svg>\n')


def horizontal(scheme='primary', text_color=DEEP, tag_color=DEEP, tagline=True):
    oh = 200.0
    cap = oh * 0.34
    gap = oh * 0.10
    ow = oh * OW / OH
    tx = ow + gap
    base = oh * 0.58 if tagline else oh * 0.66
    lsb = BOLD_T.ink_left(WORD, cap)
    word, ww = BOLD_T.path(WORD, tx - lsb, base, cap, TRACK)
    wl0, wr0 = BOLD_T.ink_bounds(WORD, cap, TRACK)
    ww = wr0 - wl0
    body = owl(scheme, 0, 0, oh) + f'<path d="{word}" fill="{text_color}"/>'
    w = tx + ww
    if tagline:
        # Tagline is sized so its ink spans exactly the wordmark's ink width,
        # and both share the same left ink edge (as on the board).
        wl, wr = BOLD_T.ink_bounds(WORD, cap, TRACK)
        tl1, tr1 = MED_T.ink_bounds(TAG, 1.0)
        tcap = (wr - wl) / (tr1 - tl1)
        tl, _ = MED_T.ink_bounds(TAG, tcap)
        tag, _ = MED_T.path(TAG, tx - tl, base + cap * 0.40 + tcap * 1.25, tcap, 0)
        body += f'<path d="{tag}" fill="{tag_color}"/>'
    return w + 2, oh, body


def stacked(scheme='primary', text_color=DEEP, tag_color=DEEP, tagline=True):
    oh = 200.0
    ow = oh * OW / OH
    cap = oh * 0.30
    _, ww = BOLD_T.path(WORD, 0, 0, cap, TRACK)
    tcap = cap * 0.34
    lines = ['Insurance, made', 'understandable.']
    tws = [MED_T.path(l, 0, 0, tcap)[1] for l in lines] if tagline else []
    W = max([ww, ow] + tws)
    body = owl(scheme, (W - ow) / 2, 0, oh)
    base = oh + oh * 0.08 + cap
    word, _ = BOLD_T.path(WORD, (W - ww) / 2, base, cap, TRACK)
    body += f'<path d="{word}" fill="{text_color}"/>'
    H = base + cap * 0.08
    if tagline:
        y = base + cap * 0.30
        for l, tw in zip(lines, tws):
            y += tcap * 1.55
            d, _ = MED_T.path(l, (W - tw) / 2, y, tcap)
            body += f'<path d="{d}" fill="{tag_color}"/>'
        H = y + tcap * 0.4
    return W, H, body


def panel(inner, pad, fill, radius):
    w, h, body = inner
    W, H = w + 2 * pad, h + 2 * pad
    return W, H, (f'<rect width="{W:.1f}" height="{H:.1f}" rx="{radius}" fill="{fill}"/>'
                  f'<g transform="translate({pad} {pad})">{body}</g>')


def write(name, spec, title):
    w, h, body = spec
    open(f'{OUT}/{name}.svg', 'w').write(svg(w, h, body, title))


def mark(name, scheme, pad=0.0, bg=None, size=1024, owl_frac=1.0, radius=0, title='BimaVani owl'):
    """Square mark: owl centred in a size x size canvas."""
    oh = size * owl_frac
    ow = oh * OW / OH
    body = ''
    if bg:
        body += f'<rect width="{size}" height="{size}" rx="{radius}" fill="{bg}"/>'
    body += owl(scheme, (size - ow) / 2, (size - oh) / 2, oh)
    open(f'{OUT}/{name}.svg', 'w').write(svg(size, size, body, title))


if __name__ == '__main__':
    t = 'BimaVani — Insurance, made understandable.'
    write('logo-horizontal', horizontal(), t)
    write('logo-horizontal-notagline', horizontal(tagline=False), 'BimaVani')
    write('logo-stacked', stacked(), t)
    write('logo-stacked-notagline', stacked(tagline=False), 'BimaVani')
    write('logo-monochrome', stacked('mono', DEEP, DEEP, tagline=False), 'BimaVani')
    write('logo-monochrome-horizontal', horizontal('mono', DEEP, DEEP, tagline=False), 'BimaVani')
    write('logo-black', stacked('black', '#000', '#000', tagline=False), 'BimaVani')
    write('logo-reversed', stacked('reversed', WHITE, MINT, tagline=False), 'BimaVani')
    write('logo-reversed-horizontal', horizontal('reversed', WHITE, MINT), t)
    write('logo-reversed-panel', panel(stacked('reversed', WHITE, MINT, tagline=False), 70, DEEP, 48), 'BimaVani')
    mark('owl-mark', 'primary', size=512, title='BimaVani owl')
    mark('owl-mark-reversed', 'reversed', size=512)
    mark('owl-mark-mono', 'mono', size=512)
    # App icon: Deep Teal square with the reversed owl (as on the board)
    mark('app-icon', 'reversed', bg=DEEP, size=1024, owl_frac=0.66, title='BimaVani app icon')
    mark('app-icon-rounded', 'reversed', bg=DEEP, size=1024, owl_frac=0.66, radius=225, title='BimaVani app icon')
    mark('app-icon-light', 'primary', bg=IVORY, size=1024, owl_frac=0.66, radius=225, title='BimaVani app icon (light)')
    # Android adaptive: foreground must sit inside the 66/108 safe circle
    mark('adaptive-foreground', 'reversed', size=1024, owl_frac=0.56, title='adaptive foreground')
    mark('adaptive-monochrome', 'reversed-1c', size=1024, owl_frac=0.56, title='adaptive monochrome')
    mark('splash-icon', 'primary', size=1024, owl_frac=0.92, title='BimaVani')
    mark('splash-icon-dark', 'reversed', size=1024, owl_frac=0.92, title='BimaVani')
    print(sorted(os.listdir(OUT)))
