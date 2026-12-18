"""MiPnP+ PRO 1132 VETO logo, matching the approved reference: polished chrome bezel and gear,
bevelled chrome "MiPnP+", glossy gold "PRO" with double bars, chamfered gold "1132 VETO" plate,
warm gold glows and a dark brushed-metal face. Pure vector; lettering is upright Montserrat (SIL OFL)
converted to outlines so it renders the same everywhere."""
import sys, math, os
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

HERE = os.path.dirname(os.path.abspath(__file__))
FONT_DIR = os.path.join(HERE, '..', '..', 'assets', 'fonts')
FONTS = {'black': os.path.join(FONT_DIR, 'Montserrat-Black.woff2'),
         'xbold': os.path.join(FONT_DIR, 'Montserrat-ExtraBold.woff2'),
         'bold': os.path.join(FONT_DIR, 'Montserrat-ExtraBold.woff2')}
_cache = {}
def font(k):
    if k not in _cache: _cache[k] = TTFont(FONTS[k])
    return _cache[k]

def text_path(s, key, size, cx=None, x=None, baseline=0, tracking=0.0, fit=None):
    f = font(key); gs = f.getGlyphSet(); cmap = f.getBestCmap(); upm = f['head'].unitsPerEm; hmtx = f['hmtx']
    names = [cmap[ord(c)] for c in s]
    adv = sum(hmtx[n][0] for n in names) + tracking * upm * (len(names) - 1)
    scale = size / upm
    if fit and adv * scale > fit: scale = fit / adv
    width = adv * scale
    x0 = (cx - width / 2) if cx is not None else x
    pen = SVGPathPen(gs); pos = 0
    for n in names:
        gs[n].draw(TransformPen(pen, (scale, 0, 0, -scale, x0 + pos * scale, baseline)))
        pos += hmtx[n][0] + tracking * upm
    return pen.getCommands(), width, scale * upm

def gear_path(cx, cy, r_out, r_in, teeth, tooth_frac=0.5):
    pts = []; step = 2 * math.pi / teeth
    for i in range(teeth):
        a = i * step - math.pi / 2; w = step * tooth_frac / 2; ramp = step * 0.07
        for ang, r in [(a - w - ramp, r_in), (a - w, r_out), (a + w, r_out), (a + w + ramp, r_in)]:
            pts.append((cx + r * math.cos(ang), cy + r * math.sin(ang)))
    return 'M' + ' L'.join(f'{x:.1f} {y:.1f}' for x, y in pts) + ' Z'

def chamfer(x, y, w, h, c):
    """Rectangle with straight edges and small 45-degree cut corners (as in the reference plate)."""
    return f'M{x+c} {y} H{x+w-c} L{x+w} {y+c} V{y+h-c} L{x+w-c} {y+h} H{x+c} L{x} {y+h-c} V{y+c} Z'

def defs(p):
    return f'''<defs>
 <linearGradient id="{p}bezel" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".12" stop-color="#d9dde1"/><stop offset=".3" stop-color="#6d747c"/><stop offset=".46" stop-color="#f4f6f8"/><stop offset=".62" stop-color="#8b929a"/><stop offset=".8" stop-color="#e9ecef"/><stop offset="1" stop-color="#7a818a"/></linearGradient>
 <linearGradient id="{p}bezelIn" x1="1" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2b2f34"/><stop offset=".5" stop-color="#5d646c"/><stop offset="1" stop-color="#1c1f23"/></linearGradient>
 <radialGradient id="{p}face" cx=".5" cy=".42" r=".72"><stop offset="0" stop-color="#2b2e33"/><stop offset=".65" stop-color="#16181b"/><stop offset="1" stop-color="#0a0b0d"/></radialGradient>
 <pattern id="{p}brush" width="18" height="18" patternUnits="userSpaceOnUse" patternTransform="rotate(-28)"><rect width="18" height="1.2" fill="#ffffff" opacity=".07"/><rect y="7" width="18" height="1" fill="#000" opacity=".22"/><rect y="12" width="18" height=".8" fill="#ffffff" opacity=".04"/></pattern>
 <linearGradient id="{p}steel" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".18" stop-color="#c3c8ce"/><stop offset=".36" stop-color="#f6f7f8"/><stop offset=".52" stop-color="#7c838b"/><stop offset=".7" stop-color="#e3e6e9"/><stop offset=".86" stop-color="#9aa1a8"/><stop offset="1" stop-color="#eef0f2"/></linearGradient>
 <linearGradient id="{p}chrome" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".34" stop-color="#eef0f2"/><stop offset=".5" stop-color="#8a929b"/><stop offset=".6" stop-color="#d9dde1"/><stop offset=".85" stop-color="#ffffff"/><stop offset="1" stop-color="#b2b8bf"/></linearGradient>
 <linearGradient id="{p}gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff6c8"/><stop offset=".32" stop-color="#ffd659"/><stop offset=".55" stop-color="#c7840e"/><stop offset=".78" stop-color="#f7c23c"/><stop offset="1" stop-color="#fff0a2"/></linearGradient>
 <linearGradient id="{p}plate" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff3b4"/><stop offset=".28" stop-color="#ffd24d"/><stop offset=".55" stop-color="#d9960f"/><stop offset=".8" stop-color="#f6c033"/><stop offset="1" stop-color="#ffe98c"/></linearGradient>
 <radialGradient id="{p}glow"><stop offset="0" stop-color="#fff7d6" stop-opacity="1"/><stop offset=".18" stop-color="#ffd25c" stop-opacity=".85"/><stop offset=".55" stop-color="#f0a21c" stop-opacity=".25"/><stop offset="1" stop-color="#f0a21c" stop-opacity="0"/></radialGradient>
 <radialGradient id="{p}halo" cx=".5" cy=".55" r=".5"><stop offset="0" stop-color="#f5b73b" stop-opacity=".22"/><stop offset="1" stop-color="#f5b73b" stop-opacity="0"/></radialGradient>
 <clipPath id="{p}clip"><rect x="30" y="30" width="964" height="964" rx="210"/></clipPath>
</defs>'''

def glow(p, cx, cy, rx, ry, cls=''):
    return f'<ellipse class="{cls}" cx="{cx}" cy="{cy}" rx="{rx}" ry="{ry}" fill="url(#{p}glow)"/>'

def metal_text(d, fill, outline=16, shadow=True, edge='#0a0b0d'):
    out = []
    if shadow: out.append(f'<path d="{d}" fill="#000" stroke="#000" stroke-width="{outline + 8}" stroke-linejoin="round" opacity=".55" transform="translate(0 9)"/>')
    out.append(f'<path d="{d}" fill="{edge}" stroke="{edge}" stroke-width="{outline}" stroke-linejoin="round"/>')
    out.append(f'<path d="{d}" fill="#5d646b" stroke="#5d646b" stroke-width="{max(2, outline // 3)}" stroke-linejoin="round" transform="translate(0 3)"/>')
    out.append(f'<path d="{d}" fill="{fill}"/>')
    out.append(f'<path d="{d}" fill="none" stroke="#ffffff" stroke-opacity=".28" stroke-width="1.4" transform="translate(0 -1.2)"/>')
    return '\n '.join(out)

def badge(size=1024, with_defs_id='mv', extra='', style=''):
    p = with_defs_id
    mi, mi_w, _ = text_path('MiPnP+', 'black', 220, cx=512, baseline=458, tracking=-0.015, fit=790)
    pro, pro_w, _ = text_path('PRO', 'black', 132, cx=512, baseline=598, tracking=0.02)
    veto, veto_w, _ = text_path('1132 VETO', 'black', 112, cx=512, baseline=750, tracking=0.0, fit=610)
    gear = gear_path(512, 515, 418, 362, 10, 0.5)
    L = 512 - pro_w / 2 - 26; R = 512 + pro_w / 2 + 26
    plate = chamfer(150, 648, 724, 120, 22)
    bars = ''.join(f'<path d="{chamfer(x, y, w, 15, 4)}" fill="#0a0b0d" stroke="#0a0b0d" stroke-width="6"/><path d="{chamfer(x, y, w, 15, 4)}" fill="url(#{p}gold)"/>'
                   for x, y, w in [(L - 170, 540, 170), (L - 120, 566, 120), (R, 540, 170), (R, 566, 120)])
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="{size}" height="{size}" role="img" aria-label="MiPnP+ PRO 1132 VETO">
<title>MiPnP+ PRO 1132 VETO</title>{style}
{defs(p)}
<g clip-path="url(#{p}clip)">
 <rect x="30" y="30" width="964" height="964" rx="210" fill="url(#{p}bezel)"/>
 <rect x="30" y="30" width="964" height="964" rx="210" fill="url(#{p}brush)"/>
 <rect x="64" y="64" width="896" height="896" rx="178" fill="url(#{p}bezelIn)"/>
 <rect x="74" y="74" width="876" height="876" rx="170" fill="url(#{p}face)"/>
 <rect x="74" y="74" width="876" height="876" rx="170" fill="url(#{p}brush)"/>
 <circle cx="512" cy="530" r="430" fill="url(#{p}halo)"/>
 <g id="gear" class="gear">
  <path d="{gear}" fill="#08090a" transform="translate(0 10)" opacity=".7"/>
  <path d="{gear}" fill="url(#{p}steel)" stroke="#0b0c0e" stroke-width="7" stroke-linejoin="round"/>
  <path d="{gear}" fill="url(#{p}brush)"/>
 </g>
 <circle cx="512" cy="515" r="335" fill="#0e1013" stroke="#08090a" stroke-width="8"/>
 <circle cx="512" cy="515" r="335" fill="url(#{p}brush)"/>
 <circle cx="512" cy="515" r="316" fill="none" stroke="url(#{p}gold)" stroke-width="9"/>
 <circle cx="512" cy="515" r="304" fill="none" stroke="#000" stroke-opacity=".5" stroke-width="3"/>
 {metal_text(mi, f'url(#{p}chrome)', 18)}
 {bars}
 {metal_text(pro, f'url(#{p}gold)', 14)}
 <path d="{plate}" fill="#000" opacity=".55" transform="translate(0 9)"/>
 <path d="{plate}" fill="#0a0b0d" stroke="#0a0b0d" stroke-width="16" stroke-linejoin="miter"/>
 <path d="{plate}" fill="url(#{p}plate)"/>
 <path d="{chamfer(158, 655, 708, 106, 18)}" fill="none" stroke="#fff7cf" stroke-opacity=".75" stroke-width="3"/>
 <path d="{veto}" fill="#101113"/>
 {glow(p, 512, 44, 320, 52, 'flare')}{glow(p, 512, 44, 150, 22, 'flare')}{glow(p, 512, 982, 280, 44, 'flare')}{glow(p, 512, 982, 120, 18, 'flare')}
 {glow(p, 40, 520, 44, 260, 'flare')}{glow(p, 984, 520, 44, 260, 'flare')}{glow(p, 190, 70, 120, 40, 'flare')}{glow(p, 860, 952, 120, 40, 'flare')}
 {glow(p, 150, 708, 70, 70, 'flare')}{glow(p, 874, 708, 70, 70, 'flare')}{glow(p, 512, 198, 170, 26, 'flare')}{glow(p, 512, 832, 170, 24, 'flare')}
 {extra}
</g>
</svg>'''

def animated_badge():
    """Website hero: gear turns, a light sweep crosses the badge, glints twinkle, flares breathe. Honours reduced motion."""
    style = """<style>
 .gear{transform-origin:512px 515px;animation:spin 18s linear infinite}
 .sweep{animation:sweep 4.2s cubic-bezier(.45,.05,.55,.95) infinite}
 .flare{animation:breathe 3.2s ease-in-out infinite}
 .glint{transform-box:fill-box;transform-origin:center;animation:twinkle 2.6s ease-in-out infinite;opacity:0}
 .g2{animation-delay:.9s}.g3{animation-delay:1.7s}.g4{animation-delay:2.2s}
 @keyframes spin{to{transform:rotate(360deg)}}
 @keyframes sweep{0%,40%{transform:translateX(-1400px)}100%{transform:translateX(1400px)}}
 @keyframes breathe{0%,100%{opacity:.75}50%{opacity:1}}
 @keyframes twinkle{0%,100%{opacity:0;transform:scale(.3) rotate(0deg)}45%{opacity:1;transform:scale(1) rotate(45deg)}70%{opacity:0;transform:scale(.4) rotate(90deg)}}
 @media (prefers-reduced-motion: reduce){.gear,.sweep,.flare,.glint{animation:none}.sweep,.glint{opacity:0}}
</style>"""
    star = lambda x, y, s, c: f'<path class="glint {c}" d="M{x} {y-s} L{x+s*.16} {y-s*.16} L{x+s} {y} L{x+s*.16} {y+s*.16} L{x} {y+s} L{x-s*.16} {y+s*.16} L{x-s} {y} L{x-s*.16} {y-s*.16} Z" fill="#fffbe8"/>'
    extra = f"""<defs><linearGradient id="sw" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".45" stop-color="#fff" stop-opacity=".1"/><stop offset=".5" stop-color="#fff" stop-opacity=".7"/><stop offset=".55" stop-color="#fff" stop-opacity=".1"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>
 <g transform="rotate(22 512 512)" style="mix-blend-mode:screen"><rect class="sweep" x="-260" y="-400" width="460" height="1900" fill="url(#sw)"/></g>
 {star(250, 92, 46, 'g1')}{star(890, 300, 38, 'g2')}{star(812, 650, 34, 'g3')}{star(170, 700, 40, 'g4')}"""
    return badge(extra=extra, style=style)

if __name__ == '__main__':
    open(sys.argv[1], 'w').write(badge())
