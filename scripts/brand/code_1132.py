#!/usr/bin/env python3
"""Generate the faint "1132 code" pattern tiled behind the app and website.
Rows of monospace hex and 1132 / VETO tokens in grey, with an occasional token in one of the four accents.
  python3 scripts/brand/code_1132.py  -> assets/code-1132.svg (+ website copy). Deterministic (fixed seed)."""
import random, os
ACCENTS = ['#00E5FF', '#A26BFF', '#FF5FCB', '#9DF2CB']

def tile(W=520, H=360, seed=1132):
    rnd = random.Random(seed)
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}">',
           '<style>text{font:500 10px ui-monospace,"SF Mono",Menlo,Consolas,monospace;letter-spacing:.06em}</style>']
    row, y = 0, 14
    while y < H:
        x = rnd.choice([4, 14, 30])
        toks = []
        while x < W - 30:
            r = rnd.random()
            tok = '1132' if r < .22 else 'VETO' if r < .27 else '0x046C' if r < .33 else rnd.choice(['%04X' % rnd.randrange(65536), '%02X' % rnd.randrange(256), '0x%03X' % rnd.randrange(4096)])
            accent = tok == '1132' and rnd.random() < .35
            fill, op = (ACCENTS[(row + len(toks)) % 4], .14) if accent else ('#FFFFFF', .045)
            out.append(f'<text x="{x}" y="{y}" fill="{fill}" fill-opacity="{op}">{tok}</text>')
            toks.append(tok)
            x += len(tok) * 6.9 + rnd.choice([14, 20, 28, 40])
        y += 18; row += 1
    out.append('</svg>')
    return '\n'.join(out) + '\n'

if __name__ == '__main__':
    root = os.path.join(os.path.dirname(__file__), '..', '..')
    data = tile()
    for rel in ['assets/code-1132.svg', 'website/assets/code-1132.svg']:
        with open(os.path.join(root, rel), 'w') as f: f.write(data)
    print('written', len(data))
