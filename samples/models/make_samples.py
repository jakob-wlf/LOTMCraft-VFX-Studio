"""
Sample OBJ models (with PNG textures) for trying VFX Studio's model layers.

    python vfx-studio-ai-written/samples/models/make_samples.py

Writes <name>.obj and <name>.png next to this script. No dependencies (the PNGs are written by hand).
Low-poly parts are flat shaded (no normals in the file: the studio and the mod use the face normal); round parts
(orb, ring, knot) carry smooth normals. Every part is wound outward so the shading lights the right side.
"""
import math
import os
import struct
import zlib

OUT = os.path.dirname(os.path.abspath(__file__))


# ---------------------------------------------------------------------------------------------------------------
# PNG + noise

def write_png(path, w, h, pixel):
    """pixel(x, y) -> (r, g, b, a), 0..255, y from the top."""
    rows = bytearray()
    for y in range(h):
        rows.append(0)
        for x in range(w):
            r, g, b, a = pixel(x, y)
            rows += bytes((clamp8(r), clamp8(g), clamp8(b), clamp8(a)))
    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)
    png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0))
    png += chunk(b'IDAT', zlib.compress(bytes(rows), 9)) + chunk(b'IEND', b'')
    with open(path, 'wb') as f:
        f.write(png)


def clamp8(v):
    return max(0, min(255, int(round(v))))


def hash2(x, y, s=0):
    n = (x * 374761393 + y * 668265263 + s * 2147483647) & 0xffffffff
    n = ((n ^ (n >> 13)) * 1274126177) & 0xffffffff
    return ((n ^ (n >> 16)) & 0xffff) / 65535.0


def noise(x, y, s=0, px=None):
    """Smooth value noise; [px] wraps it every px cells in x (tileable round a seam)."""
    x0, y0 = math.floor(x), math.floor(y)
    fx, fy = x - x0, y - y0
    fx, fy = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
    w = (lambda i: i % px) if px else (lambda i: i)
    a, b = hash2(w(x0), y0, s), hash2(w(x0 + 1), y0, s)
    c, d = hash2(w(x0), y0 + 1, s), hash2(w(x0 + 1), y0 + 1, s)
    return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy


def fbm(x, y, s=0, px=None, octaves=3):
    v, amp, tot = 0.0, 1.0, 0.0
    for o in range(octaves):
        k = 2 ** o
        v += noise(x * k, y * k, s + o, px * k if px else None) * amp
        tot += amp
        amp *= 0.5
    return v / tot


def mix(c0, c1, k):
    k = max(0.0, min(1.0, k))
    return tuple(a + (b - a) * k for a, b in zip(c0, c1))


# ---------------------------------------------------------------------------------------------------------------
# meshes

class Mesh:
    def __init__(self, name):
        self.name, self.v, self.vt, self.vn, self.f = name, [], [], [], []

    def part(self, verts, uvs, faces, orient=True):
        """Adds a convex-ish part: faces are lists of (vertex, uv) local indices. [orient] winds them outward."""
        vb, tb = len(self.v), len(self.vt)
        self.v += verts
        self.vt += uvs
        cx = sum(p[0] for p in verts) / len(verts)
        cy = sum(p[1] for p in verts) / len(verts)
        cz = sum(p[2] for p in verts) / len(verts)
        for face in faces:
            if orient:
                pts = [verts[i] for i, _ in face]
                n = normal(pts)
                g = [sum(p[k] for p in pts) / len(pts) for k in range(3)]
                if n[0] * (g[0] - cx) + n[1] * (g[1] - cy) + n[2] * (g[2] - cz) < 0:
                    face = face[::-1]
            self.f.append([(vb + i + 1, tb + t + 1, None) for i, t in face])

    def write(self):
        lines = [f'# {self.name} - VFX Studio sample model (make_samples.py)', f'o {self.name}']
        lines += ['v %.5f %.5f %.5f' % p for p in self.v]
        lines += ['vt %.5f %.5f' % t for t in self.vt]
        lines += ['vn %.5f %.5f %.5f' % n for n in self.vn]
        for face in self.f:
            lines.append('f ' + ' '.join(f'{a}/{b}' + (f'/{c}' if c else '') for a, b, c in face))
        with open(os.path.join(OUT, self.name + '.obj'), 'w', newline='\n') as f:
            f.write('\n'.join(lines) + '\n')
        return len(self.v), sum(len(x) - 2 for x in self.f)


def normal(pts):
    (ax, ay, az), (bx, by, bz), (cx, cy, cz) = pts[0], pts[1], pts[2]
    ux, uy, uz, vx, vy, vz = bx - ax, by - ay, bz - az, cx - ax, cy - ay, cz - az
    return uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx


def uvr(W, H, rect, u, v):
    """A point in a pixel rect (x0, y0, x1, y1; y from the top) as OBJ uv: u 0..1 across, v 0..1 bottom to top."""
    x0, y0, x1, y1 = rect
    return ((x0 + (x1 - x0) * u) / W, 1 - (y1 - (y1 - y0) * v) / H)


def prism(n, r0, r1, y0, y1, tex, side, top=None, bottom=None, apex=None, xf=None, phase=0.0):
    """An n-sided prism / frustum from radius r0 at y0 to r1 at y1, or a pyramid to [apex] height (then r1 unused).
    side / top / bottom are pixel rects of the texture tex = (W, H). Returns (verts, uvs, faces)."""
    W, H = tex
    verts, uvs, faces = [], [], []
    for i in range(n):
        a = phase + i * 2 * math.pi / n
        verts.append((math.cos(a) * r0, y0, math.sin(a) * r0))
    if apex is None:
        for i in range(n):
            a = phase + i * 2 * math.pi / n
            verts.append((math.cos(a) * r1, y1, math.sin(a) * r1))
    else:
        verts.append((0.0, apex, 0.0))
    for i in range(n):
        j = (i + 1) % n
        u0, u1 = i / n, (i + 1) / n
        t = len(uvs)
        if apex is None:
            uvs += [uvr(W, H, side, u0, 0), uvr(W, H, side, u1, 0), uvr(W, H, side, u1, 1), uvr(W, H, side, u0, 1)]
            faces.append([(i, t), (j, t + 1), (n + j, t + 2), (n + i, t + 3)])
        else:
            uvs += [uvr(W, H, side, u0, 0), uvr(W, H, side, u1, 0), uvr(W, H, side, (u0 + u1) / 2, 1)]
            faces.append([(i, t), (j, t + 1), (n, t + 2)])
    for rect, ring in ((bottom, 0), (top, n if apex is None else None)):
        if rect is None or ring is None:
            continue
        t = len(uvs)
        for i in range(n):
            a = phase + i * 2 * math.pi / n
            uvs.append(uvr(W, H, rect, 0.5 + 0.5 * math.cos(a), 0.5 + 0.5 * math.sin(a)))
        faces.append([(ring + i, t + i) for i in range(n)])
    if xf:
        verts = [xf(p) for p in verts]
    return verts, uvs, faces


def box(c, s, tex, rect):
    W, H = tex
    (cx, cy, cz), (sx, sy, sz) = c, s
    verts = [(cx + dx * sx / 2, cy + dy * sy / 2, cz + dz * sz / 2) for dx in (-1, 1) for dy in (-1, 1) for dz in (-1, 1)]
    quads = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    uvs, faces = [], []
    for q in quads:
        t = len(uvs)
        uvs += [uvr(W, H, rect, 0, 0), uvr(W, H, rect, 1, 0), uvr(W, H, rect, 1, 1), uvr(W, H, rect, 0, 1)]
        faces.append([(q[k], t + k) for k in range(4)])
    return verts, uvs, faces


def rotator(tilt, turn, at):
    """Tilts by [tilt] radians away from the y axis toward +x, turns by [turn] round y, then moves to [at]."""
    ct, st, cu, su = math.cos(tilt), math.sin(tilt), math.cos(turn), math.sin(turn)
    def xf(p):
        x, y, z = p
        x, y = x * ct + y * st, -x * st + y * ct
        x, z = x * cu - z * su, x * su + z * cu
        return x + at[0], y + at[1], z + at[2]
    return xf


def grid_surface(mesh, nu, nv, point, tex_uv):
    """A smooth surface wrapping in both directions (torus, tube): point(i, j) -> (pos, normal) for i < nu, j < nv.
    Positions wrap (shared at the seams, so the wireframe has no doubled edges); uvs get their own seam column."""
    vb, nb, tb = len(mesh.v), len(mesh.vn), len(mesh.vt)
    for i in range(nu):
        for j in range(nv):
            p, n = point(i, j)
            mesh.v.append(p)
            mesh.vn.append(n)
    for i in range(nu + 1):
        for j in range(nv + 1):
            mesh.vt.append(tex_uv(i / nu, j / nv))
    vid = lambda i, j: vb + (i % nu) * nv + (j % nv) + 1
    nid = lambda i, j: nb + (i % nu) * nv + (j % nv) + 1
    tid = lambda i, j: tb + i * (nv + 1) + j + 1
    for i in range(nu):
        for j in range(nv):
            c = [(i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1)]
            mesh.f.append([(vid(a, b), tid(a, b), nid(a, b)) for a, b in c])


# ---------------------------------------------------------------------------------------------------------------
# the models

def crystal_cluster():
    tex = (32, 64)
    m = Mesh('crystal_cluster')
    side, tip = (0, 16, 32, 64), (0, 0, 32, 16)
    specs = [(0.0, 0.0, 0.0, 0.28, 2.2), (0.42, 0.3, 0.55, 0.2, 1.5), (0.5, 2.2, 0.5, 0.18, 1.3), (0.35, 4.1, 0.6, 0.16, 1.1),
             (0.6, 1.2, 0.75, 0.12, 0.8), (0.55, 3.2, 0.8, 0.13, 0.9), (0.7, 5.3, 0.7, 0.1, 0.6)]
    for tilt, turn, dist, r, h in specs:
        xf = rotator(tilt, turn, (math.cos(turn) * dist * 0.5, 0, math.sin(turn) * dist * 0.5))
        # shaft, then the pointed tip (separate parts so each is convex)
        m.part(*prism(6, r, r * 0.92, -0.3, h, tex, side, bottom=side, xf=xf, phase=turn))
        m.part(*prism(6, r * 0.92, 0, h, 0, tex, tip, apex=h + r * 1.6, xf=xf, phase=turn))

    def px(x, y):
        k = 1 - y / 63
        col = mix((55, 18, 105), (150, 110, 230), k * 1.4)
        col = mix(col, (205, 245, 255), (k - 0.55) * 2.2)
        face = (x * 6) // 32
        edge = (x * 6) % 32 < 6
        n = fbm(x / 6, y / 6, 3)
        col = tuple(c * (0.85 + 0.3 * n) for c in col)
        if edge:
            col = mix(col, (235, 250, 255), 0.35)
        if hash2(x, y, 9) > 0.985:
            col = (255, 255, 255)
        return (*col, 255)
    write_png(os.path.join(OUT, 'crystal_cluster.png'), *tex, px)
    return m


def sword():
    tex = (64, 64)
    m = Mesh('sword')
    blade, guard, grip, pommel = (0, 0, 32, 48), (32, 0, 64, 16), (32, 16, 64, 40), (32, 40, 64, 64)
    # blade: a flat diamond section tapering to the point (tip up)
    y0, y1, w, th = 1.05, 3.6, 0.2, 0.05
    W, H = tex
    sec = lambda y, k: [(w * k, y, 0), (0, y, th * k), (-w * k, y, 0), (0, y, -th * k)]
    verts = sec(y0, 1) + sec(y1, 0.85) + [(0, y1 + 0.55, 0)]
    uvs, faces = [], []
    for i in range(4):
        j = (i + 1) % 4
        u0, u1 = (0, 0.5) if i % 2 == 0 else (0.5, 1)
        t = len(uvs)
        uvs += [uvr(W, H, blade, u0, 0), uvr(W, H, blade, u1, 0), uvr(W, H, blade, u1, 0.88), uvr(W, H, blade, u0, 0.88), uvr(W, H, blade, 0.5, 1)]
        faces.append([(i, t), (j, t + 1), (4 + j, t + 2), (4 + i, t + 3)])
        faces.append([(4 + i, t + 3), (4 + j, t + 2), (8, t + 4)])
    t = len(uvs)
    uvs += [uvr(W, H, blade, 0.5 + 0.5 * x / w, 0.5 + 0.5 * z / th) for x, _, z in sec(y0, 1)]
    faces.append([(k, t + k) for k in range(4)])
    m.part(verts, uvs, faces)
    m.part(*box((0, 1.0, 0), (1.0, 0.12, 0.2), tex, guard))
    m.part(*box((0, 1.12, 0), (0.3, 0.12, 0.14), tex, guard))
    m.part(*prism(8, 0.07, 0.07, 0.15, 0.95, tex, grip, top=grip, bottom=grip))
    # pommel: two eight-sided pyramids, point down and point up
    m.part(*prism(8, 0.11, 0, 0.1, 0, tex, pommel, apex=0.0))
    m.part(*prism(8, 0.11, 0, 0.1, 0, tex, pommel, apex=0.2))

    def px(x, y):
        if x < 32 and y < 48:  # blade: steel, bright edges, a column of glowing runes
            k = abs(x - 15.5) / 16
            col = mix((150, 160, 180), (235, 240, 250), k * 1.3)
            col = tuple(c * (0.92 + 0.12 * fbm(x / 3, y / 8, 5)) for c in col)
            if 12 <= x <= 19 and 8 <= y <= 40 and (y // 4) % 2 == 0 and hash2(x // 2, y // 2, 11) > 0.45:
                col = (120, 230, 255)
            return (*col, 255)
        if y < 16:  # guard: gold
            edge = x in (32, 63) or y in (0, 15)
            col = mix((150, 100, 25), (250, 210, 90), 0.5 + 0.5 * math.sin(x * 0.4) * 0.5 + (1 - y / 15) * 0.4)
            return (*(c * (0.7 if edge else 1) for c in col), 255)
        if y < 40:  # grip: leather wrap
            stripe = ((x + y) // 3) % 2
            col = (95, 58, 35) if stripe else (70, 40, 25)
            return (*(c * (0.9 + 0.2 * hash2(x, y, 4)) for c in col), 255)
        # pommel: a red gem
        d = math.hypot(x - 47.5, y - 51.5) / 12
        col = mix((255, 120, 110), (120, 10, 20), d)
        if math.hypot(x - 44, y - 48) < 2.2:
            col = (255, 230, 225)
        return (*col, 255)
    write_png(os.path.join(OUT, 'sword.png'), *tex, px)
    return m


def rune_ring():
    tex = (64, 16)
    m = Mesh('rune_ring')
    R, r, nu, nv = 1.0, 0.13, 48, 10

    def point(i, j):
        a, b = i * 2 * math.pi / nu, j * 2 * math.pi / nv
        n = (math.cos(b) * math.cos(a), math.sin(b), math.cos(b) * math.sin(a))
        return ((R + r * math.cos(b)) * math.cos(a), r * math.sin(b), (R + r * math.cos(b)) * math.sin(a)), n
    grid_surface(m, nu, nv, point, lambda u, v: (u * 4, v))  # the band repeats 4 times round

    def px(x, y):
        base = mix((40, 34, 48), (95, 85, 110), 1 - abs(y - 7.5) / 8)
        col = tuple(c * (0.85 + 0.3 * fbm(x / 4, y / 4, 7, px=16)) for c in base)
        cell, cx = x // 8, x % 8
        if 2 <= y <= 13 and 1 <= cx <= 6 and hash2(cell * 8 + cx // 2, y // 2, 21) > 0.55:
            col = (255, 205, 110)
        if y in (0, 15):
            col = (150, 120, 70)
        return (*col, 255)
    write_png(os.path.join(OUT, 'rune_ring.png'), *tex, px)
    return m


def orb():
    tex = (64, 32)
    m = Mesh('orb')
    nu, nv, r = 32, 16, 1.0
    # a UV sphere: rings of shared positions, the poles single points; uvs with their own seam column
    m.v.append((0, -r, 0)); m.vn.append((0, -1, 0))
    for j in range(1, nv):
        b = -math.pi / 2 + j * math.pi / nv
        for i in range(nu):
            a = i * 2 * math.pi / nu
            n = (math.cos(b) * math.cos(a), math.sin(b), math.cos(b) * math.sin(a))
            m.v.append(tuple(k * r for k in n)); m.vn.append(n)
    m.v.append((0, r, 0)); m.vn.append((0, 1, 0))
    for j in range(nv + 1):
        for i in range(nu + 1):
            m.vt.append((i / nu, j / nv))
    vid = lambda i, j: 1 if j == 0 else len(m.v) if j == nv else 1 + (j - 1) * nu + (i % nu) + 1
    tid = lambda i, j: j * (nu + 1) + i + 1
    for j in range(nv):
        for i in range(nu):
            c = [(i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j)]
            if j == 0:
                c = [(i, 0), (i, 1), (i + 1, 1)]
            elif j == nv - 1:
                c = [(i, j), (i, nv), (i + 1, j)]
            m.f.append([(vid(a, b), tid(a, b), vid(a, b)) for a, b in c])

    def px(x, y):
        u, v = x / 64, y / 32
        s = fbm(u * 6 + math.sin(v * 9) * 0.6, v * 5, 13, px=6, octaves=4)
        band = 0.5 + 0.5 * math.sin((u * 2 * math.pi * 3) + s * 7)
        col = mix((35, 10, 70), (150, 50, 190), s * 1.4)
        col = mix(col, (255, 200, 90), (band - 0.82) * 6)
        return (*col, 255)
    write_png(os.path.join(OUT, 'orb.png'), *tex, px)
    return m


def obelisk():
    tex = (32, 64)
    m = Mesh('obelisk')
    stone, glyph, cap, step = (0, 16, 16, 64), (16, 16, 32, 64), (0, 0, 16, 16), (16, 0, 32, 16)
    m.part(*box((0, 0.1, 0), (1.6, 0.2, 1.6), tex, step))
    m.part(*box((0, 0.3, 0), (1.2, 0.2, 1.2), tex, step))
    m.part(*prism(4, 0.42, 0.3, 0.4, 3.2, tex, glyph, bottom=stone, phase=math.pi / 4))
    m.part(*prism(4, 0.3, 0, 3.2, 0, tex, cap, apex=3.65, phase=math.pi / 4))

    def px(x, y):
        n = fbm(x / 5, y / 5, 17)
        grey = mix((70, 72, 82), (135, 138, 150), n)
        if y < 16 and x < 16:  # cap: pale gold
            return (*mix((190, 150, 70), (250, 225, 150), 1 - y / 15), 255)
        if y < 16:  # steps: darker stone, a line round the edge
            edge = x in (16, 31) or y in (0, 15)
            return (*(c * (0.75 if edge else 0.9) for c in grey), 255)
        if x >= 16 and 20 <= x <= 27 and 20 <= y <= 60 and (y - 20) % 7 < 5 and hash2((x - 20) // 2, (y - 20) // 7 * 3 + (y - 20) % 7 // 2, 31) > 0.5:
            return (90, 235, 215, 255)  # carved glyphs, glowing
        return (*grey, 255)
    write_png(os.path.join(OUT, 'obelisk.png'), *tex, px)
    return m


def tree():
    tex = (32, 32)
    m = Mesh('tree')
    bark, leaves, dark = (0, 16, 16, 32), (0, 0, 32, 16), (16, 16, 32, 32)
    m.part(*prism(6, 0.16, 0.11, 0.0, 1.2, tex, bark, bottom=bark))
    for k, (y, r, h) in enumerate(((0.7, 1.0, 1.3), (1.4, 0.8, 1.1), (2.0, 0.55, 0.95))):
        m.part(*prism(8, r, 0, y, 0, tex, leaves if k % 2 == 0 else dark, bottom=dark, apex=y + h, phase=k * 0.4))

    def px(x, y):
        if y < 16 or x >= 16:
            n = fbm(x / 3, y / 3, 41)
            col = mix((25, 70, 35), (90, 160, 70), n * (1.2 if y < 16 else 0.8))
            return (*col, 255)
        stripe = 0.8 + 0.2 * math.sin(x * 1.7 + fbm(x / 2, y / 6, 43) * 4)
        return (*(c * stripe for c in (100, 70, 45)), 255)
    write_png(os.path.join(OUT, 'tree.png'), *tex, px)
    return m


def knot():
    tex = (64, 16)
    m = Mesh('knot')
    p, q, nu, nv, tube = 2, 3, 180, 8, 0.32

    def curve(t):
        r = math.cos(q * t) + 2
        return r * math.cos(p * t), r * math.sin(p * t) + 3.4, -math.sin(q * t)  # upright, lifted off the ground

    def frame(t):
        e = 1e-3
        a, b, c = curve(t - e), curve(t), curve(t + e)
        T = norm(sub(c, a))
        N = norm(add(sub(c, b), sub(a, b)))  # toward the centre of curvature
        B = cross(T, N)
        return b, N, B

    frames = [frame(i * 2 * math.pi / nu) for i in range(nu)]

    def point(i, j):
        c, N, B = frames[i]
        b = j * 2 * math.pi / nv
        n = add(scale(N, math.cos(b)), scale(B, math.sin(b)))
        return add(c, scale(n, tube)), n
    grid_surface(m, nu, nv, point, lambda u, v: (u * 12, v))

    def px(x, y):
        k = (x % 16) / 16
        col = mix((20, 90, 120), (60, 200, 210), 0.5 + 0.5 * math.sin(k * 2 * math.pi))
        col = mix(col, (230, 255, 250), 1 - abs(y - 7.5) / 2.5 - 0.4)
        if x % 16 == 0:
            col = (10, 40, 60)
        return (*col, 255)
    write_png(os.path.join(OUT, 'knot.png'), *tex, px)
    return m


def sub(a, b): return a[0] - b[0], a[1] - b[1], a[2] - b[2]
def add(a, b): return a[0] + b[0], a[1] + b[1], a[2] + b[2]
def scale(a, k): return a[0] * k, a[1] * k, a[2] * k
def cross(a, b): return a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]
def norm(a):
    l = math.sqrt(a[0] ** 2 + a[1] ** 2 + a[2] ** 2) or 1
    return a[0] / l, a[1] / l, a[2] / l


if __name__ == '__main__':
    for make in (crystal_cluster, sword, rune_ring, orb, obelisk, tree, knot):
        mesh = make()
        verts, tris = mesh.write()
        print(f'{mesh.name:16s} {verts:5d} vertices {tris:5d} triangles')
