# Usage (from the project root): python3 scripts/brand/build_assets.py .   (needs: pip install fonttools brotli cairosvg pillow; uses assets/fonts/Montserrat)
import sys, os, io
sys.path.insert(0, os.path.dirname(__file__))
import cairosvg
from PIL import Image
from make_logo import badge, text_path, animated_badge
root = sys.argv[1]; A = os.path.join(root, 'assets')
svg = badge()
def png(svgtext, w, h=None):
    return Image.open(io.BytesIO(cairosvg.svg2png(bytestring=svgtext.encode(), output_width=w, output_height=h or w))).convert('RGBA')
open(os.path.join(A, 'app-icon.svg'), 'w').write(svg)
big = png(svg, 1024); big.save(os.path.join(A, 'app-icon.png'))
os.makedirs(os.path.join(A, 'icons'), exist_ok=True)
for s in [16, 32, 48, 64, 128, 256, 512]:
    png(svg, s).save(os.path.join(A, 'icons', f'{s}x{s}.png'))
big.save(os.path.join(A, 'app-icon.ico'), sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])
big.save(os.path.join(A, 'app-icon.icns'))
# PDF logo: RGBA, transparent corners
png(svg, 600).save(os.path.join(A, 'report-logo.png'))
if os.path.exists(os.path.join(A, 'report-logo.jpg')): os.remove(os.path.join(A, 'report-logo.jpg'))
# extension icons
E = os.path.join(root, 'browser-extension', 'chromium')
for s in [16, 48, 128]: png(svg, s).save(os.path.join(E, f'icon-{s}.png'))
# Wordmark lockups matching the reference: chrome frame with gold glows, badge, bevelled chrome "MiPnP+",
# gold "PRO", chamfered gold "1132 VETO" plate.
from make_logo import defs, metal_text, chamfer, glow
inner = svg.split('>', 1)[1].rsplit('</svg>', 1)[0].split('</title>', 1)[1]
def lockup(w, h, p, framed=True, tag=None):
    bs = h * 0.78; bx = h * 0.11; tx = bx + bs + h * 0.12
    ts = h * 0.30
    mi, miw, _ = text_path('MiPnP+', 'black', ts, x=tx, baseline=h * 0.50)
    gap = ts * 0.22
    pro, prow, _ = text_path('PRO', 'black', ts, x=tx + miw + gap, baseline=h * 0.50)
    total = miw + gap + prow
    py, ph = h * 0.585, h * 0.2
    veto, _, _ = text_path('1132 VETO', 'black', ph * 0.66, cx=tx + total / 2, baseline=py + ph * 0.75, tracking=0.03)
    frame = ''
    if framed:
        fr = f'M{h*0.08} 6 H{w-h*0.08} Q{w-6} 6 {w-6} {h*0.08} V{h-h*0.08} Q{w-6} {h-6} {w-h*0.08} {h-6} H{h*0.08} Q6 {h-6} 6 {h-h*0.08} V{h*0.08} Q6 6 {h*0.08} 6 Z'
        frame = (f'<path d="{fr}" fill="url(#{p}face)"/><path d="{fr}" fill="url(#{p}brush)"/>'
                 f'<path d="{fr}" fill="none" stroke="url(#{p}bezel)" stroke-width="9"/>'
                 + glow(p, w * 0.55, 6, w * 0.22, 16) + glow(p, w * 0.55, h - 6, w * 0.2, 14) + glow(p, w - 8, h / 2, 14, h * 0.3))
    tagline = ''
    if tag:
        t, _, _ = text_path(tag, 'xbold', h * 0.045, cx=tx + total / 2, baseline=py + ph + h * 0.1, tracking=0.12)
        tagline = f'<path d="{t}" fill="#c9cfd5"/>'
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" aria-label="MiPnP+ PRO 1132 VETO">
{defs(p)}
{frame}
<svg x="{bx:.0f}" y="{(h-bs)/2:.0f}" width="{bs:.0f}" height="{bs:.0f}" viewBox="0 0 1024 1024">{inner}</svg>
{metal_text(mi, f'url(#{p}chrome)', max(6, int(ts*0.09)))}
{metal_text(pro, f'url(#{p}gold)', max(6, int(ts*0.09)))}
<path d="{chamfer(tx, py, total, ph, ph*0.18)}" fill="#0a0b0d" stroke="#0a0b0d" stroke-width="{h*0.018:.1f}" stroke-linejoin="miter"/>
<path d="{chamfer(tx, py, total, ph, ph*0.18)}" fill="url(#{p}plate)"/>
<path d="{veto}" fill="#101113"/>
{glow(p, tx, py + ph/2, ph*0.6, ph*0.6)}{glow(p, tx + total, py + ph/2, ph*0.6, ph*0.6)}
{tagline}
</svg>'''
open(os.path.join(A, 'identity-horizontal.svg'), 'w').write(lockup(1700, 520, 'ih'))
open(os.path.join(A, 'identity-compact.svg'), 'w').write(lockup(1400, 400, 'ic'))
open(os.path.join(A, 'wordmark.svg'), 'w').write(lockup(1500, 460, 'wm', framed=False))
spl = lockup(1920, 1080, 'sp', framed=False, tag='INTELLIGENT DEVICE & ZOOM READINESS')
spl = spl.replace('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080" role="img" aria-label="MiPnP+ PRO 1132 VETO">',
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080" role="img" aria-label="MiPnP+ PRO 1132 VETO"><rect width="1920" height="1080" fill="#111316"/>', 1)
open(os.path.join(A, 'splash.svg'), 'w').write(spl)
# website copies
W = os.path.join(root, 'website', 'assets')
for n in ['identity-horizontal.svg', 'wordmark.svg']:
    open(os.path.join(W, n), 'w').write(open(os.path.join(A, n)).read())

open(os.path.join(root,'website','assets','logo-animated.svg'),'w').write(animated_badge())
print('ok')
