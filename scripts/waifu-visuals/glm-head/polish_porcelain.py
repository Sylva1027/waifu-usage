"""Fine pigment on existing skull-bound surfaces. Preserve all orbital and profile keys."""

from math import pi, tau
import numpy as np
from polish_paint import field, gate, band, mix, smooth, image, paint, objects


def eyes():
    u, v = field(512, 512)
    x, y = 2 * u - 1, 2 * v - 1
    r = np.hypot(x, y)
    a = np.arctan2(y, x)
    h = np.interp(y, [-1, -0.42, -0.05, 0.083, 0.32, 0.71, 1], [0, 0.12, 0.27, 0.43, 0.68, 0.924, 0.80])
    h += 0.074 * np.exp(-(((y - 0.056 - 0.19 * x * x) / 0.062) ** 2))
    # Several facets in the iris, interrupted by the shadow of the top lid.
    h += (
        smooth((r - 0.35) / 0.29)
        * smooth((y + 0.13) / 0.48)
        * (0.043 * np.cos(13 * a) + 0.014 * np.sin(27 * a))
    )
    h -= 0.124 * gate(r, 0.72 + 0.08 * np.sin(7 * a), 0.06) * gate(y, 0.04, 0.27)
    h -= 0.124 * smooth((abs(x) - 0.45) / 0.48)
    c = band("0d0812 20162d 3b3146 635573 927f9c c0adc6 e7d0db ffe7e8", h)
    c = mix(c, "d9cdf2", 0.30 * np.exp(-(((y - 0.079 - 0.10 * x * x) / 0.086) ** 2)))
    c = mix(c, "fce8e3", 0.58 * np.exp(-3.2 * x * x - ((y - 0.713) / 0.298) ** 2))
    c = mix(c, "4d3754", 0.47 * gate(0.256 - np.hypot(x, (y + 0.126) * 0.9), 0, 0.096))
    c = mix(c, "fff3eb", 0.39 * gate(y, 0.49 + x * x * 0.4, 0.023) * gate(0.77 - r, 0, 0.034))
    c = mix(c, "171120", gate(r, 0.925, 0.037))
    for xx, yy, w, z, strength in [
        (-0.71, 0.355, 0.157, 0.074, 0.7),
        (-0.65, 0.22, 0.035, 0.034, 0.84),
        (0.52, 0.30, 0.065, 0.064, 0.66),
        (0.61, 0.225, 0.024, 0.036, 0.8),
        (0.42, 0.657, 0.096, 0.035, 0.51),
        (-0.28, 0.68, 0.074, 0.033, 0.42),
    ]:
        f = ((x - xx) / w) ** 2 + ((y - yy + 0.28 * (x - xx)) / z) ** 2
        c = mix(c, "fffaff", strength * gate(1 - f, 0, 0.40))
    im = image("Amethyst · two windows", c)
    phi, dist = np.meshgrid(np.arange(96) * tau / 96, np.linspace(0.001, 1, 46))
    coords = np.column_stack(
        [0.5 + 0.5 * dist.ravel() * np.cos(phi.ravel()), 0.5 + 0.5 * dist.ravel() * np.sin(phi.ravel())]
    )
    for ob in objects("Iris • violet glass"):
        paint(ob, im, coords=coords, closed=False)


def lash():
    u, v = field(512, 128)
    for ob in objects("Eyelid • sable"):
        # A broken strip of reflected light along the upper lid.
        x = u if "Near" in ob.users_collection[0].name else 1 - u
        h = 0.073 + 0.212 * smooth((0.43 - x) / 0.38) + 0.082 * gate(x, 0.833, 0.13)
        w = np.exp(-(((v - 0.395 - 0.133 * np.cos(9 * x)) / 0.236) ** 2))
        h += 0.408 * w * np.exp(-(((x - 0.517) / 0.191) ** 2))
        h += 0.10 * w * gate(0.073 - abs(x - 0.412), 0, 0.034)
        h += 0.109 * gate(0.059 - abs(0.322 - v), 0, 0.058) * gate(0.057 - abs(x - 0.68), 0, 0.044)
        c = band("080510 140914 251627 47374e 725777 987987", h)
        c = mix(c, "4d1515", 0.51 * smooth((0.238 - x) / 0.217))
        paint(ob, image("Ink · upper lash", c), 56, closed=False)


def ear():
    u, t = field(1024, 1024)
    s = 0.5 - 0.5 * np.cos(u * tau)
    f = s + 0.036 * np.sin(3.2 * t + s * 3.7) + 0.017 * np.sin(6 * t + 4 * s)
    tips = 0.75 * np.abs(2 * ((f * 6.71 + 0.22 * t) % 1) - 1) + 0.25 * np.abs(
        2 * ((f * 13.6 - 0.61 * t) % 1) - 1
    )
    sweep = 0.64 * tips + 0.36 * np.abs(2 * ((13 * f - 0.49 * t) % 1) - 1)
    z = t + 0.26 * sweep - 0.08 * np.sin(9 * s - 4 * t)
    h = np.interp(
        s,
        [0, 0.043, 0.105, 0.18, 0.32, 0.404, 0.426, 0.48, 0.59, 0.78, 0.925, 1],
        [0.099, 0.638, 0.413, 0.27, 0.262, 0.112, 0.029, 0.38, 0.665, 0.767, 0.546, 0.482],
    )
    h += (
        0.113 * gate(tips, 0.61, 0.093)
        + 0.06 * sweep
        - 0.139 * t
        - 0.072 * gate(z, 0.54)
        - 0.048 * gate(z, 0.83)
    )
    h -= 0.11 * gate(0.27 - z, 0, 0.16) * gate(s, 0.44)
    h += 0.104 * gate(0.039 - abs(z - 0.41), 0, 0.035) * gate(0.35 - s, 0)
    h += 0.082 * gate(0.026 - abs(z - 0.35), 0, 0.025) * gate(0.32 - s, 0)
    h -= 0.084 * gate(0.04 - abs(s - 0.41), 0, 0.05)
    h -= 0.15 * gate(t, 0.62, 0.12) * gate(s, 0.53)
    back = 0.263 + 0.231 * (s - 0.48) ** 2 + 0.10 * np.cos(s * 7 - 1.2 * t)
    back += (
        0.149 * gate(0.187 - abs(z - 0.387), 0, 0.054)
        + 0.092 * gate(sweep, 0.55, 0.076)
        - 0.129 * gate(t, 0.76, 0.083)
    )
    h = np.where(u < 0.5, h, back)
    im = image("Nightshade · ear mantle", band("0d0817 1c1626 2a2336 393044 4a3e59 685881 867099 ae97bd", h))
    for ob in objects("Pinna •"):
        paint(ob, im, 126, width=0.277, edge="#110b17")
    u, t = field(256, 256)
    a = tau * u
    z = t + 0.216 * np.cos(a) - 0.073 * np.cos(a) ** 2 + 0.067 * np.sin(a * 3)
    for lbl, colors, delta in [
        ("Fur • pearl", "513c6c 75618f 8b75a3 a38ab2 c1afcf dacbe1 fbeff6", 0.04),
        ("Fur • soft", "705780 a088b1 b59bc6 d5bfde e5d2e7 fbf0f4 fffbfa", 0.034),
        ("Ear fold", "161121 1c1527 272031 372c43 50415d", -0.16),
        ("Outer crest", "1c1329 2b223b 43364e 604c6b 8c77a4", -0.125),
    ]:
        h = (
            0.167
            + 0.659 * z
            + 0.13 * gate(z, 0.48, 0.031)
            + 0.11 * gate(z, 0.74, 0.019)
            + 0.065 * np.sin(a * 2)
            + delta
        )
        h -= 0.124 * gate(-np.sin(a), 0.2, 0.09)
        if lbl in ("Ear fold", "Outer crest"):
            h -= 0.35 * gate(t, 0.65, 0.31)
        im = image("Ear tufts · " + lbl, band(colors, h))
        for ob in objects(lbl):
            paint(ob, im, 20, width=0.084, edge="#362844" if "Fur" in lbl else "#180d20")


def mask():
    u, t = field(512, 1024)
    a = tau * u
    x = 0.5 - 0.5 * np.cos(pi * t)
    y = 0.5 - 0.5 * np.cos(a)
    z = np.sin(a)
    h = 0.154 + 0.236 * np.maximum(z, 0) + 0.107 * np.sin(t * pi) - 0.083 * y + 0.071 * x
    h += 0.047 * gate(z, 0.34, 0.10) * gate(y, 0.59 - 0.52 * x, 0.108)
    h -= 0.048 * gate(y, 0.72, 0.071)
    p = x + 0.45 * y + 0.066 * (x - 0.5) ** 2
    h += 0.063 * gate(0.043 - abs(p - 0.754), 0, 0.061) * np.maximum(0, z)
    h += 0.034 * gate(0.016 - abs(p - 0.84), 0, 0.023) * np.maximum(0, z)
    c = band("100c18 1c1624 292230 36303e 4f4053 715b6d 8f718c", h)
    paint(objects("Velvet • padded insert")[0], image("Sleep · brushed silk", c), 88, width=0.228)
    # The small lace strip returns around the inside on a second set of quads.
    r, t = field(144, 2048)
    colors = "583f68 836c93 ab95b3 cbb6cc e9dbe7 f9eef1 fffbf7"
    theta = tau * (22 * t + 0.48 * np.sin(4 * pi * t) + 0.073 * np.sin(16 * pi * t))
    p = theta + 0.88 * np.sin(pi * r) + 0.71 * np.sin(t * tau * 9)
    h = 0.687 + 0.127 * np.cos(p) - 0.053 * np.sin(p) + 0.162 * r
    h -= 0.152 * gate(-np.cos(p), 0.42, 0.126) * (1 - 0.56 * r) + 0.242 * smooth((0.53 - r) / 0.36)
    h -= 0.171 * gate(np.sin(2 * p + 0.94), 0.44, 0.15) * gate(0.853 - r, 0.0, 0.29)
    h += 0.147 * gate(np.cos(p - 0.46), 0.52, 0.11) * gate(r, 0.28, 0.12)
    c = band(colors, h)
    # Leave a bleed between the two shells to keep their hems clean.
    im = image("Sleep · gathered insertion", np.concatenate((c, c * 0.644), axis=0))
    ts = np.concatenate((np.linspace(0.0004, 0.4996, 841), np.linspace(0.5004, 0.9996, 841)))
    a, b = np.meshgrid(np.linspace(0, 1, 22), ts)
    paint(
        objects("Lace • scalloped inner")[0], im, coords=np.column_stack((a.ravel(), b.ravel())), closed=False
    )
    f = tau * (10.75 * t + 0.12 * np.sin(4 * pi * t))
    z = np.sin(f + 0.72 * np.sin(r * 2.5))
    k = np.cos(2 * f + 0.61 + 1.8 * r)
    h = 0.653 + 0.24 * r - 0.153 * z - 0.104 * k
    h -= 0.116 * gate(k, 0.44, 0.16) * smooth((0.87 - r) / 0.37) + 0.096 * gate(z, 0.49, 0.17)
    h += 0.19 * gate(-z, 0.26, 0.156) * gate(r, 0.36, 0.18) + 0.125 * gate(r, 0.83, 0.14)
    paint(objects("Lace • raised crown")[0], image("Sleep · outer flutes", band(colors, h)), 18, closed=False)


def build():
    eyes()
    lash()
    ear()
    mask()
