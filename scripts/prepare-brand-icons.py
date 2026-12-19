#!/usr/bin/env python3
"""Generate native + website icons from the approved dark 1132 VETO emblem.

Light logo is UI-only. The dark logo is the permanent installed app identity.
Run during CI build before electron-builder (Pillow is a build dependency).
"""
from pathlib import Path
from PIL import Image, ImageOps, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "assets" / "theme-logo-dark.webp"
LIGHT = ROOT / "assets" / "theme-logo-light.webp"
OUT = ROOT / "assets"

def main():
    # Check both theme assets can be decoded; packaging must never ship broken logos.
    with Image.open(LIGHT) as alternate:
        alternate.load()
        if alternate.width < 64: raise SystemExit("Light emblem is not valid.")
    with Image.open(SOURCE) as img:
        rgba = img.convert("RGBA")
        if rgba.width < 64 or rgba.height < 64:
            raise SystemExit("Dark emblem is too small for icon preparation.")
        master = ImageOps.contain(rgba, (1024, 1024), Image.Resampling.LANCZOS)
        canvas = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
        canvas.alpha_composite(master, ((1024-master.width)//2,(1024-master.height)//2))
        # Keep original composition and transparent corners. No recolouring.
        canvas.save(OUT / "app-icon.png", optimize=True)
        canvas.save(OUT / "app-icon.ico", sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])
        canvas.save(OUT / "app-icon.icns")
        canvas.resize((512,512), Image.Resampling.LANCZOS).save(OUT / "report-logo.png", optimize=True)
        icons = OUT / "icons"
        icons.mkdir(exist_ok=True)
        for size in (16,32,48,64,128,256,512):
            canvas.resize((size,size),Image.Resampling.LANCZOS).save(icons / f"{size}x{size}.png", optimize=True)
        browser = ROOT / "browser-extension" / "chromium"
        for size in (16,48,128):
            canvas.resize((size,size),Image.Resampling.LANCZOS).save(browser / f"icon-{size}.png", optimize=True)
        site = ROOT / "website" / "assets"
        site.mkdir(parents=True,exist_ok=True)
        canvas.resize((64,64),Image.Resampling.LANCZOS).save(site / "favicon-64.png", optimize=True)
        canvas.save(site / "veto-icon.webp",format="WEBP",quality=90,method=6)
    print("Generated native dark 1132 VETO app icon, report emblem, browser and site icons.")

if __name__ == "__main__":
    main()
