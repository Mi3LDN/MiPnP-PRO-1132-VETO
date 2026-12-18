"""Builds every logo asset from the approved artwork: assets/brand-source/MiPnP-PRO-reference.png.
Usage (from the project root): python3 scripts/brand/build_from_reference.py .   (needs Pillow)
The badge and lockup are cut from the artwork at the positions below; corners outside the badge are
made transparent. Replace the reference with a higher-resolution export of the same layout for sharper icons."""
import sys, os
from PIL import Image, ImageDraw, ImageFilter
root = sys.argv[1]; A = os.path.join(root, 'assets'); W = os.path.join(root, 'website', 'assets')
src = Image.open(os.path.join(A, 'brand-source', 'MiPnP-PRO-reference.png')).convert('RGBA')
BADGE, BADGE_R = (17, 168, 571, 739), 126          # left badge, rounded-square bezel
LOCKUP, LOCKUP_R = (588, 281, 1652, 614), 34        # right framed lockup
WORDMARK = (900, 340, 1605, 560)                    # "MiPnP+ PRO" + 1132 VETO plate

def rounded_cut(box, r, ss=4):
    c = src.crop(box); w, h = c.size
    m = Image.new('L', (w * ss, h * ss), 0); ImageDraw.Draw(m).rounded_rectangle((0, 0, w * ss - 1, h * ss - 1), r * ss, fill=255)
    c.putalpha(m.resize((w, h), Image.LANCZOS)); return c
badge = rounded_cut(BADGE, BADGE_R)
side = max(badge.size); sq = Image.new('RGBA', (side, side), (0, 0, 0, 0)); sq.paste(badge, ((side - badge.width) // 2, (side - badge.height) // 2), badge)
size = lambda n: sq.resize((n, n), Image.LANCZOS)
big = size(1024); big.save(os.path.join(A, 'app-icon.png'))
os.makedirs(os.path.join(A, 'icons'), exist_ok=True)
for n in [16, 32, 48, 64, 128, 256, 512]: size(n).save(os.path.join(A, 'icons', f'{n}x{n}.png'))
big.save(os.path.join(A, 'app-icon.ico'), sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
big.save(os.path.join(A, 'app-icon.icns'))
size(600).save(os.path.join(A, 'report-logo.png'))
E = os.path.join(root, 'browser-extension', 'chromium')
for n in [16, 48, 128]: size(n).save(os.path.join(E, f'icon-{n}.png'))
lock = rounded_cut(LOCKUP, LOCKUP_R); lock.save(os.path.join(A, 'identity-horizontal.png'))
wm = src.crop(WORDMARK); w, h = wm.size
m = Image.new('L', (w, h), 0); ImageDraw.Draw(m).rectangle((14, 10, w - 15, h - 11), fill=255); wm.putalpha(m.filter(ImageFilter.GaussianBlur(9)))
wm.save(os.path.join(A, 'wordmark.png'))
# website copies
sq.save(os.path.join(W, 'veto-icon.webp'), quality=92, method=6, lossless=False)
size(64).save(os.path.join(W, 'favicon-64.png'))
wm.save(os.path.join(W, 'wordmark.webp'), quality=92, method=6)
lock.save(os.path.join(W, 'identity-horizontal.webp'), quality=90, method=6)
print('ok', sq.size)
