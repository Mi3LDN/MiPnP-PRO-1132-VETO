#!/usr/bin/env python3
"""Generate the faint "AI lines" (circuit traces) used behind headers that carry the logo.
Traces start at the logo's edge (x = 0), fan out into lanes and run to the far end.
  python3 scripts/brand/ai_lines.py            -> assets/ai-lines.svg (+ website copy)
Deterministic (fixed seed), so the files only change when this script does."""
import random, os

CYAN, AMBER = '#00E5FF', '#F59E0B'

def traces(W, H, n, seed, lane_step):
    rnd = random.Random(seed)
    lanes = [y for y in range(lane_step // 2 + 2, H - 2, lane_step)]
    cy = H / 2
    out = []
    for i in range(n):
        y0 = cy + (i - (n - 1) / 2) * min(2.2, (H * 0.5) / n)          # bundle leaving the logo
        y1 = lanes[min(len(lanes) - 1, int(i * len(lanes) / n))] + rnd.choice([0, 0, lane_step / 2 if lane_step > 6 else 0])
        y1 = max(3, min(H - 3, y1))
        run = rnd.uniform(14, 60) + i * 2
        diag = abs(y1 - y0)
        x2 = run + diag
        long = rnd.random() < 0.45 or i in (0, n // 2, n - 1)
        xe = W if long else rnd.uniform(W * 0.15, W * 0.85)
        pts = [(0, y0), (run, y0), (x2, y1)]
        # optional second jog further along
        if rnd.random() < 0.55 and xe - x2 > 300:
            xj = rnd.uniform(x2 + 120, xe - 160)
            dy = rnd.choice([-1, 1]) * lane_step
            y2 = max(3, min(H - 3, y1 + dy))
            pts += [(xj, y1), (xj + abs(y2 - y1), y2)]
            y1 = y2
        pts.append((xe, y1))
        colour = AMBER if i % 4 == 1 else CYAN
        out.append((pts, colour, not long, rnd))
    return out

def svg(W, H, n, seed, lane_step, mirror=False, pulses=3, opacity=1.0):
    parts = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" preserveAspectRatio="xMinYMid slice">']
    parts.append('<defs>'
                 f'<linearGradient id="fc" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="{W}" y2="0"><stop offset="0" stop-color="{CYAN}" stop-opacity=".42"/><stop offset=".35" stop-color="{CYAN}" stop-opacity=".16"/><stop offset="1" stop-color="{CYAN}" stop-opacity=".06"/></linearGradient>'
                 f'<linearGradient id="fa" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="{W}" y2="0"><stop offset="0" stop-color="{AMBER}" stop-opacity=".38"/><stop offset=".35" stop-color="{AMBER}" stop-opacity=".14"/><stop offset="1" stop-color="{AMBER}" stop-opacity=".05"/></linearGradient>'
                 '</defs>')
    parts.append('<style>.p{fill:none;stroke-width:1.4;stroke-dasharray:60 4000;animation:run 9s linear infinite}'
                 '@keyframes run{from{stroke-dashoffset:60}to{stroke-dashoffset:-4000}}'
                 '@media (prefers-reduced-motion:reduce){.p{display:none}}</style>')
    g = f'<g opacity="{opacity}"' + (f' transform="translate({W} 0) scale(-1 1)"' if mirror else '') + '>'
    parts.append(g)
    tr = traces(W, H, n, seed, lane_step)
    for k, (pts, colour, ends, rnd) in enumerate(tr):
        d = 'M' + ' L'.join(f'{x:.1f} {y:.1f}' for x, y in pts)
        grad = 'url(#fa)' if colour == AMBER else 'url(#fc)'
        parts.append(f'<path d="{d}" fill="none" stroke="{grad}" stroke-width="1.1" stroke-linejoin="round"/>')
        if ends:  # terminal node
            x, y = pts[-1]
            parts.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="2.2" fill="none" stroke="{grad}" stroke-width="1.1"/>')
        for (x, y) in pts[2:-1]:  # vias at the bends
            if rnd.random() < 0.5:
                parts.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="1.4" fill="{grad}"/>')
        if k < pulses:
            parts.append(f'<path class="p" d="{d}" stroke="{colour}" stroke-opacity=".4" style="animation-delay:{-k * 3.1:.1f}s"/>')
    parts.append('</g></svg>')
    return '\n'.join(parts) + '\n'

if __name__ == '__main__':
    root = os.path.join(os.path.dirname(__file__), '..', '..')
    strip = svg(3200, 100, 13, 1132, 7, pulses=3)            # app header, website nav, report header
    hero = svg(2400, 560, 22, 2026, 22, mirror=True, pulses=4, opacity=.5)   # website hero (logo on the right)
    for rel, data in [('assets/ai-lines.svg', strip), ('website/assets/ai-lines.svg', strip), ('website/assets/ai-lines-hero.svg', hero)]:
        with open(os.path.join(root, rel), 'w') as f: f.write(data)
    print('written')
