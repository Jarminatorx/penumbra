"""Draw the Bounce test scene's floor image from bounce-test.json.
Run: python3 test/scenes/make-bounce-test.py  (needs Pillow). Writes bounce-test.webp next to it."""
import json, os, sys
from PIL import Image, ImageDraw, ImageFont
here = os.path.dirname(os.path.abspath(__file__))
L = json.load(open(os.path.join(here, "bounce-test.json")))
g = L["grid"]["size"]; W, H = L["squares"][0] * g, L["squares"][1] * g
img = Image.new("RGB", (W, H), L["outside"])
d = ImageDraw.Draw(img)
P = lambda pts: [(x * g, y * g) for x, y in pts]
try: font = ImageFont.truetype("DejaVuSans-Bold.ttf", 44)
except Exception: font = ImageFont.load_default()
# A faint grid texture so lit / unlit areas read clearly.
for x in range(0, W, g): d.line([(x, 0), (x, H)], fill=(0, 0, 0), width=1)
for y in range(0, H, g): d.line([(0, y), (W, y)], fill=(0, 0, 0), width=1)
for r in L["rooms"]:
    d.polygon(P(r["outline"]), fill=r["floor"])
    if "rug" in r:
        x0, y0, x1, y1, c = r["rug"]; d.rectangle([x0 * g, y0 * g, x1 * g, y1 * g], fill=c)
    if "corridor" in r:
        xs = [p[0] for w in r["corridor"]["walls"] for p in w]; ys = [p[1] for w in r["corridor"]["walls"] for p in w]
        d.rectangle([min(xs) * g, min(ys) * g, max(xs) * g, max(ys) * g], fill=r["corridor"]["floor"])
    x0 = min(p[0] for p in r["outline"]); y0 = min(p[1] for p in r["outline"])
    d.text((x0 * g + 20, y0 * g + 14), r["label"], fill=(235, 235, 225), font=font)
img.save(os.path.join(here, "bounce-test.webp"), "WEBP", quality=80, method=6)
print("wrote", os.path.join(here, "bounce-test.webp"), img.size)
