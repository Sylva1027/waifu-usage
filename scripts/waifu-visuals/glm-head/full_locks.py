"""Gravity-draped locks and blue underpainting for full length views."""

from math import sin, cos, pi, tau
from studio import cat, clamp, blend
from reading_costume import pt, grid, band, line
import numpy as np

ink = ["#110e1b", "#1a1627", "#262138", "#393246", "#504765", "#9283a5"]
indigo = ["#0e0c1d", "#151632", "#242749", "#354070", "#485899", "#778ad2"]


def lock(knots, side, seed, pal=ink, back=False, rim=False):
    def hair(t, u):
        x, y, p, w, r = cat(knots, t)
        if side > 0 and not back:
            k = clamp((y - 650) / 430)
            y -= 145 * k * k
            x -= 82 * k**3
            p += 55 * k
        if not back and side < 0:
            x += 36 * clamp((y - 609) / 330)
        a = u * tau
        h, z = sin(a), cos(a)
        w = max(0.09, w)
        pos = pt(side * (x + w * h), y + w * 0.29 * h, p + (r * z + w * h * 0.17) * (-1 if back else 1))
        strand = 0.54 * (h + 0.13 * cos(t * 8 + seed)) - 0.17 * sin(t * 2 + seed)
        s = 0.265 + 0.125 * z + 0.07 * cos(3 * a + sin(5 * t + seed)) + 0.055 * sin(7 * a + t * 4)
        s += 0.08 * sin(t * 3) + 0.08 * clamp((t - 0.4) * 4)
        s += 0.20 * clamp((0.063 - abs(strand - 0.22)) * 60)
        s -= 0.13 * clamp((0.097 - abs(strand + 0.32)) * 70)
        s += 0.13 * clamp((0.14 - abs(t - 0.54 - 0.14 * h)) * 20)
        if rim:
            s += 0.11 + 0.12 * clamp((h - 0.32) * 5)
        color = band(pal, s)
        if back:
            color = blend(color, band(indigo, s + 0.025), clamp((t - 0.49) * 1.74))
        return pos, color

    grid("Cascade · " + ("lapis" if pal is indigo else "raven"), hair, 64, 44, threshold=0.17, caps=True)
    for a in [0.25, 0.75]:
        line(
            "Cascade · ink",
            [hair(t, a)[0] for t in np.linspace(0, 1, 74)],
            [0.05 + 1.43 * sin(t * pi) ** 0.62 for t in np.linspace(0, 1, 74)],
            "#100e1e",
        )


def build():
    for s in [-1, 1]:
        d = 14 * s
        lock(
            [
                (191, 477, -44, 2, 3),
                (204, 631, -76, 53, 35),
                (245, 755, -109, 65, 38),
                (294, 861, -140, 68, 33),
                (306, 960, -160, 44, 25),
                (273, 1050 + d, -149, 25, 18),
                (220, 1095 + d, -115, 1, 0.5),
            ],
            s,
            1 + s,
            indigo,
        )
        lock(
            [
                (191, 528, -40, 1, 1),
                (204, 649, -35, 34, 29),
                (237, 764, -28, 46, 25),
                (266, 833, -6, 47, 26),
                (267, 887, 9, 36, 19),
                (247, 943 + d, 13, 19, 13),
                (211, 982 + d, 29, 1, 0.1),
            ],
            s,
            4 + s,
        )
        lock(
            [
                (224, 523, -51, 1, 1),
                (232, 649, -48, 29, 17),
                (295, 766, -61, 38, 17),
                (358, 893, -74, 48, 24),
                (380, 1002, -92, 31, 16),
                (359, 1082, -115, 12, 9),
                (330, 1125 - d, -118, 1, 1),
            ],
            s,
            5,
        )
        lock(
            [
                (196, 547, -46, 2, 2),
                (207, 672, -19, 18, 11),
                (257, 788, -14, 19, 14),
                (345, 911, -7, 31, 15),
                (376, 996, -1, 24, 13),
                (373, 1059 + d, 5, 15, 9),
                (333, 1104 + d, 11, 0.1, 0.1),
            ],
            s,
            6 + s,
        )
        lock(
            [
                (212, 588, -27, 0.1, 0.1),
                (257, 723, -10, 11, 6),
                (372, 865, -27, 20, 8),
                (415, 952, -55, 13, 7),
                (403, 1034, -75, 6, 4),
                (354, 1066 - d, -99, 0.2, 0.2),
            ],
            s,
            7 + s,
            rim=True,
        )
        lock(
            [
                (208, 553, -50, 0.1, 0.1),
                (238, 683, -35, 8, 5),
                (360, 818, -56, 9, 6),
                (410, 918, -89, 6, 4),
                (377, 994, -117, 2, 2),
                (323, 1004, -142, 0.1, 0.1),
            ],
            s,
            2 + s,
            indigo,
            rim=True,
        )
        # A separate return in silhouette curling behind the sleeve.
        lock(
            [
                (224, 596, -49, 0.1, 0.1),
                (249, 681, -105, 6, 3),
                (345, 766, -132, 12, 5),
                (386, 836, -140, 8, 6),
                (389, 885, -154, 4, 3),
                (362, 920, -183, 0.1, 0.1),
            ],
            s,
            3,
        )
        for j in range(3):
            x = 38 + 60 * j
            end = 964 + 43 * cos(s + j) + 30 * j
            lock(
                [
                    (x * 0.72, 390, -207 + j * 31, 1, 1),
                    (x * 0.97, 562, -250 + j * 33, 26, 19),
                    (x * 1.19, 689, -340 + j * 35, 39, 23),
                    (x * 1.44, 781, -380 + 32 * j, 46, 31),
                    (x * 1.56, 871, -398 + j * 27, 49, 23),
                    (x * 1.78, 942, -402 + j * 29, 32, 19),
                    (x * 1.86 - 35, end + 44, -374 + j * 29, 0.05, 0.05),
                ],
                s,
                j + s,
                back=True,
            )
