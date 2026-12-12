"""Cuts the captured frames into the demo video: camera moves, cursor, click rings, captions, end card.

    python3 demo-video-opus/edit.py 16x9 out.mp4     (1920x1080)
    python3 demo-video-opus/edit.py 1x1  out.mp4     (1080x1080)

Reads build/frames/*.png (3840x2160 screenshots of a 1920x1080 page at 2x) and build/timeline.json
from capture.mjs. Writes a silent H.264 video; make.sh adds the music.

Everything is placed in page coordinates (CSS pixels of the 1920x1080 viewport). The camera is a
crop rectangle in those coordinates, eased between keyframes; captions are drawn in screen space.
"""
import json
import math
import os
import subprocess
import sys
from multiprocessing import Pool

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
BUILD = os.path.join(HERE, 'build')
FRAMES = os.path.join(BUILD, 'frames')
FPS = 30
PAGE_W, PAGE_H, SRC_SCALE = 1920, 1080, 2
FONT_DIR = '/usr/share/fonts/opentype/inter'

INK = (29, 29, 31)
INK2 = (82, 82, 87)
ACCENT = (255, 77, 26)
PAGE_BG = (251, 251, 253)

T = json.load(open(os.path.join(BUILD, 'timeline.json')))
M = T['markers']
FR = T['frames']
BOX = T['boxes']


def font(name, size):
    return ImageFont.truetype(os.path.join(FONT_DIR, name), size)


# ---------------------------------------------------------------------------------------------
# 1. Edit decision list: which source frame each output frame shows.
# ---------------------------------------------------------------------------------------------
def first_frame(pred, start=0):
    for f in FR[start:]:
        if pred(f):
            return f['i']
    raise ValueError('no frame matches')


first_lap_src = first_frame(lambda f: f['lap'] > 0)               # gen 2: first car round
first_lap = next(f['lap'] for f in FR if f['lap'] > 0)
clean_gen = T['cleanGen']
try:  # the moment this generation's best car crosses the line and sets a new best lap
    clean_lap_src = first_frame(lambda f: f['gen'] == clean_gen and f['lap'] < FR[M['cleanStart']]['lap'] - 1e-3, M['cleanStart'])
except ValueError:  # no new record this time: use when the previous best time would be reached
    clean_lap_src = M['cleanStart'] + round(FR[M['cleanStart']]['lap'] * FPS)
clean_lap = FR[clean_lap_src]['lap']
max_gen_end = FR[M['maxEnd']]['gen']

out = []        # per output frame: (src_a, src_b or None, mix)
clip_at = {}    # clip name -> output frame where it starts


def clip(name):
    clip_at[name] = len(out)


def hold(src, seconds):
    out.extend((src, None, 0.0) for _ in range(round(seconds * FPS)))


def run(a, b):
    out.extend((i, None, 0.0) for i in range(a, b))


def wall_paced(a, b, seconds):
    """Max mode free-runs on wall-clock time; show it as a steady time-lapse of that wall time."""
    w0, w1 = FR[a]['wall'], FR[b]['wall']
    n = round(seconds * FPS)
    j = a
    for k in range(n):
        w = w0 + (w1 - w0) * k / (n - 1)
        while j + 1 < b and FR[j + 1]['wall'] <= w:
            j += 1
        out.append((j, None, 0.0))


def crossfade_to(a, b, seconds):
    """Dissolve from the last output frame into source frames a..b (b exclusive)."""
    last = out[-1][0]
    n = round(seconds * FPS)
    for k in range(n):
        out.append((last, a + k, (k + 1) / (n + 1)))
    run(a + n, b)


clip('intro')
hold(0, 4.2)
clip('gen1')
run(1, M['clickMax'] - 26)          # gen 1 at 1x, cursor to 4x, click, gen 2 at 4x (first lap)
clip('toMax')
run(M['clickMax'] - 26, M['maxStart'])
clip('max')
wall_paced(M['maxStart'], M['maxEnd'], 8.0)
clip('to1x')
CUT_TO_CLEAN = M['cleanStart'] - M['click1x'] > 75
if CUT_TO_CLEAN:
    # Max left a generation half done: show the click, then dissolve to the next start.
    run(M['maxEnd'], M['click1x'] + 30)
    clip('clean')
    crossfade_to(M['cleanStart'], M['drawStart'], 0.5)
else:
    run(M['maxEnd'], M['cleanStart'])
    clip('clean')
    run(M['cleanStart'], M['drawStart'])
clip('draw')
run(M['drawStart'], M['newTrackGen1'] + 170)
clip('endcard')
END_CARD = 6.8
hold(M['newTrackGen1'] + 169, END_CARD)
TOTAL = len(out)


def src_to_out(src):
    """First output frame showing a source frame (for timing events)."""
    for k, (a, b, m) in enumerate(out):
        if a == src or b == src:
            return k
    raise ValueError(src)


def ot(src):
    return src_to_out(src) / FPS


# ---------------------------------------------------------------------------------------------
# 2. Camera: (cx, cy, w) rectangles in page px. w is the visible width at 16:9; other aspects fit
#    the same 16:9 focus area. Moves ease between rectangles; targets may follow a car.
# ---------------------------------------------------------------------------------------------
def smoothed(key, sigma_s=0.7):
    """Per-source-frame screen position of the leader / inspected car, gaussian smoothed."""
    pts = np.array([f[key] if f.get(key) else [np.nan, np.nan] for f in FR], dtype=float)
    ok = ~np.isnan(pts[:, 0])
    idx = np.arange(len(pts))
    for c in range(2):
        pts[:, c] = np.interp(idx, idx[ok], pts[ok, c])
    s = sigma_s * FPS
    k = np.exp(-0.5 * (np.arange(-3 * s, 3 * s + 1) / s) ** 2)
    k /= k.sum()
    pad = len(k) // 2
    return np.stack([np.convolve(np.pad(pts[:, c], pad, mode='edge'), k, mode='valid') for c in range(2)], 1)


LEADER = smoothed('leader')
DETAIL = smoothed('detail')

S = BOX['stage']
HUD = BOX['hud']
OVERVIEW = (S['x'] + S['w'] / 2, (S['y'] + HUD['y'] + HUD['h']) / 2 - 6, 1330)
PAGE = (960, 540, 1920)


def follow(track, w, lead=0.0, bias=(0, 0)):
    """Keep a car in frame, but never let the crop leave the stage (keeps the page copy out)."""
    def f(t):
        k = min(TOTAL - 1, max(0, int(t * FPS)))
        src = out[k][1] if out[k][1] is not None and out[k][2] > 0.5 else out[k][0]
        src = min(len(track) - 1, src + int(lead * FPS))
        x, y = track[src][0] + bias[0], track[src][1] + bias[1]
        aspect = CFG.get('aspect', 16 / 9)
        _, _, cw, ch = crop_rect((x, y, w), aspect)
        m = 14
        x = min(max(x, S['x'] - m + cw / 2), S['x'] + S['w'] + m - cw / 2)
        y = min(max(y, S['y'] - m + ch / 2), HUD['y'] + HUD['h'] + m - ch / 2)
        return (x, y, w)
    return f


def center_of(name):
    b = BOX[name]
    return b['x'] + b['w'] / 2, b['y'] + b['h'] / 2


def btn_pos(src):
    return FR[src]['cursor']['x'], FR[src]['cursor']['y']


c4 = btn_pos(M['click4x'])
cmax = btn_pos(M['clickMax'])
c1 = btn_pos(M['click1x'])
ccar = btn_pos(M['clickCar'])
cdraw = btn_pos(M['clickDraw'])
INS = BOX['inspector']
start_pile = (S['x'] + S['w'] * 0.43, S['y'] + S['h'] * 0.86)  # start/finish straight on Meridian

moves = [  # (start time s, duration s, target)
    (0.0, 0.01, PAGE),
    (0.6, 3.6, (960, 600, 1560)),
    (clip_at['gen1'] / FPS + 0.9, 2.2, (start_pile[0], start_pile[1] - 70, 900)),
    (ot(M['click4x']) - 3.2, 1.6, OVERVIEW),
    (ot(M['click4x']) - 1.5, 1.3, (c4[0] - 150, c4[1] - 190, 980)),
    (ot(M['click4x']) + 0.7, 1.6, OVERVIEW),
    (ot(first_lap_src) - 1.6, 1.4, (S['x'] + 430, HUD['y'] - 190, 1000)),
    (ot(M['clickMax']) - 1.1, 1.0, (cmax[0] - 170, cmax[1] - 190, 980)),
    (clip_at['max'] / FPS + 0.5, 1.6, (S['x'] + 470, HUD['y'] - 160, 1060)),
    (clip_at['max'] / FPS + 3.6, 2.2, OVERVIEW),
    (ot(M['click1x']) - 0.9, 0.9, (c1[0] - 120, c1[1] - 200, 1000)),
] + ([
    (clip_at['clean'] / FPS, 0.01, OVERVIEW),          # after a dissolve: start wide
    (clip_at['clean'] / FPS + 1.4, 2.4, follow(LEADER, 860)),
] if CUT_TO_CLEAN else [
    (ot(M['click1x']) + 0.4, 1.4, OVERVIEW),           # continuous: ease back out, then follow
    (ot(M['click1x']) + 2.2, 2.4, follow(LEADER, 860)),
]) + [
    (ot(M['clickCar']) + 0.4, 1.6, (INS['x'] + INS['w'] + 40 - 500, INS['y'] + INS['h'] / 2 + 30, 1000)),
    (ot(clean_lap_src) - 0.4, 1.8, OVERVIEW),
    (ot(M['clickDraw']) - 1.2, 1.1, (cdraw[0] - 300, cdraw[1] + 160, 1100)),
    (ot(M['clickDraw']) + 0.5, 1.4, OVERVIEW),
    (ot(M['newTrackGen1']) + 0.2, 4.0, (OVERVIEW[0], OVERVIEW[1] - 20, 1220)),
]
moves.sort(key=lambda m: m[0])


def smoother(x):
    x = min(1.0, max(0.0, x))
    return x * x * x * (x * (6 * x - 15) + 10)


def target(m, t):
    return m[2](t) if callable(m[2]) else m[2]


_start_cache = {}


def cam(t, k=None):
    if k is None:
        k = max(i for i, m in enumerate(moves) if m[0] <= t) if t >= moves[0][0] else 0
    m = moves[k]
    to = target(m, t)
    if k == 0:
        return to
    if k not in _start_cache:
        _start_cache[k] = cam(m[0], k - 1)
    fr = _start_cache[k]
    e = smoother((t - m[0]) / m[1])
    # Width interpolates in log space so zooming feels even; the centre follows the same curve.
    w = math.exp(math.log(fr[2]) + (math.log(to[2]) - math.log(fr[2])) * e)
    return (fr[0] + (to[0] - fr[0]) * e, fr[1] + (to[1] - fr[1]) * e, w)


def crop_rect(c, aspect):
    cx, cy, w = c
    h = w * 9 / 16
    cw = max(w, h * aspect)
    ch = cw / aspect
    if ch > PAGE_H:
        ch = PAGE_H
        cw = ch * aspect
    if cw > PAGE_W:
        cw = PAGE_W
        ch = cw / aspect
    x0 = min(max(cx - cw / 2, 0), PAGE_W - cw)
    y0 = min(max(cy - ch / 2, 0), PAGE_H - ch)
    return x0, y0, cw, ch


# ---------------------------------------------------------------------------------------------
# 3. Captions (plain words, no em dashes) and their placement.
# ---------------------------------------------------------------------------------------------
def fmt(x):
    return f'{x:.1f}'


# Where captions sit. Most are pinned to the empty infield of the circuit (page coordinates), so
# they ride with the camera and stay off the cars; the rest use a screen corner.
INFIELD = ('page', 856, 652)            # Meridian, inspector closed
INFIELD_INS = ('page', 720, 690)        # Meridian, circuit slid left for the inspector
LOOP = ('page', 840, 650)               # inside the hand-drawn loop / the track built from it

CAPTIONS = [
    # (start s, end s, kicker, text, position)
    (0.7, 3.9, 'A side project', 'I built a website where cars learn to drive on their own.', INFIELD),
    (clip_at['gen1'] / FPS + 0.5, clip_at['gen1'] / FPS + 4.3, 'Generation 1', '1,000 cars. Each one is steered by a tiny neural network.', INFIELD),
    (clip_at['gen1'] / FPS + 4.7, ot(M['click4x']) - 1.5, 'Generation 1', 'Nobody told them how to drive, so almost all of them crash.', INFIELD),
    (ot(M['click4x']) + 0.8, ot(first_lap_src) - 1.8, 'Evolution', 'The cars that got furthest are kept, mixed and slightly mutated. Then they race again.', INFIELD),
    (ot(first_lap_src) - 1.0, ot(M['clickMax']) - 1.2, 'Generation 2', f'One car makes it all the way round, in {fmt(first_lap)} seconds.', INFIELD),
    (clip_at['max'] / FPS + 0.6, clip_at['max'] / FPS + 3.7, 'Max speed', 'Max skips drawing the cars and just trains.', INFIELD),
    (clip_at['max'] / FPS + 4.1, ot(M['click1x']) - 1.0, f'Generations 3 to {max_gen_end}', 'Each round keeps the fastest drivers, so the lap time keeps falling.', INFIELD),
    (ot(M['click1x']) + 1.2, ot(M['clickCar']) - 0.6, f'Generation {clean_gen}', 'Back at normal speed. Almost every car now gets round cleanly.', INFIELD),
    (ot(M['clickCar']) + 1.2, ot(clean_lap_src) + 0.2, 'Inspector', 'Click any car to see its seven sensors and the network choosing steer and throttle.', {'16x9': INFIELD_INS, '1x1': 'tc'}),
    (ot(clean_lap_src) + 0.7, ot(M['clickDraw']) - 1.3, f'Generation {clean_gen}', f'Best lap is now {fmt(clean_lap)} seconds. In generation 2 it was {fmt(first_lap)}.', {'16x9': INFIELD_INS, '1x1': 'tc'}),
    (ot(M['drawStart']) - 0.4, ot(M['drawEnd']) + 0.3, 'Your track', 'You can also draw your own track.', LOOP),
    (ot(M['drawEnd']) + 0.9, clip_at['endcard'] / FPS - 0.3, 'Generation 1 again', 'A new track starts from zero, and they learn it the same way.', LOOP),
]


def wrap(draw, text, fnt, max_w):
    words, lines, cur = text.split(), [], ''
    for w in words:
        nxt = (cur + ' ' + w).strip()
        if draw.textlength(nxt, font=fnt) <= max_w or not cur:
            cur = nxt
        else:
            lines.append(cur)
            cur = w
    lines.append(cur)
    return lines


def caption_image(kicker, text, scale, max_w):
    """A white card in the site's style: small orange kicker over a short line of text."""
    fk = font('Inter-SemiBold.otf', round(17 * scale))
    fm = font('InterDisplay-SemiBold.otf', round(37 * scale))
    tmp = ImageDraw.Draw(Image.new('RGBA', (8, 8)))
    lines = wrap(tmp, text, fm, max_w * scale)
    pad_x, pad_y = round(30 * scale), round(24 * scale)
    track = 1.6 * scale
    kick = kicker.upper()
    kw = sum(tmp.textlength(ch, font=fk) + track for ch in kick)
    lh = round(46 * scale)
    tw = max([kw] + [tmp.textlength(l, font=fm) for l in lines])
    kh = round(30 * scale)
    w = round(tw + 2 * pad_x)
    h = round(pad_y * 2 + kh + lh * len(lines) - round(6 * scale))
    sh = round(28 * scale)
    img = Image.new('RGBA', (w + 2 * sh, h + 2 * sh), (0, 0, 0, 0))
    shadow = Image.new('RGBA', img.size, (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle((sh, sh + 6 * scale, sh + w, sh + h + 6 * scale), radius=20 * scale, fill=(0, 0, 0, 34))
    img.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(14 * scale)))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((sh, sh, sh + w, sh + h), radius=20 * scale, fill=(255, 255, 255, 246), outline=(0, 0, 0, 20), width=max(1, round(scale)))
    x = sh + pad_x
    y = sh + pad_y
    for ch in kick:
        d.text((x, y), ch, font=fk, fill=ACCENT + (255,))
        x += tmp.textlength(ch, font=fk) + track
    y += kh
    for l in lines:
        d.text((sh + pad_x, y), l, font=fm, fill=INK + (255,))
        y += lh
    return img, sh


# ---------------------------------------------------------------------------------------------
# 4. Cursor and click rings.
# ---------------------------------------------------------------------------------------------
def cursor_sprite(px):
    """Black arrow with a white rim, drawn large and scaled down for clean edges."""
    S_ = 8
    pts = [(0, 0), (0, 17.2), (4.1, 13.4), (6.9, 19.8), (9.6, 18.7), (6.9, 12.4), (12.3, 12.4)]
    k = px / 20.0 * S_
    pad = 4 * S_
    W = int(13 * k + 2 * pad)
    H = int(21 * k + 2 * pad)
    img = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    sh = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    poly = [(pad + x * k, pad + y * k) for x, y in pts]
    ImageDraw.Draw(sh).polygon([(x + 1.2 * S_, y + 1.8 * S_) for x, y in poly], fill=(0, 0, 0, 70))
    img.alpha_composite(sh.filter(ImageFilter.GaussianBlur(2 * S_)))
    d = ImageDraw.Draw(img)
    d.polygon(poly, fill=(255, 255, 255, 255))
    # Inset black body.
    cx, cy = pad + 4 * k, pad + 11 * k
    inner = [(cx + (x - cx) * 0.78, cy + (y - cy) * 0.80) for x, y in poly]
    inner = [(x + 0.35 * k, y + 0.9 * k) for x, y in inner]
    d.polygon(inner, fill=(18, 18, 20, 255))
    img = img.resize((W // S_, H // S_), Image.LANCZOS)
    return img, pad // S_


CLICKS = [M[k] for k in ('click4x', 'clickMax', 'click1x', 'clickCar', 'clickDraw')]
CLICK_OUT = [(src_to_out(s), FR[s]['cursor']) for s in CLICKS]

DRAW_SPAN = (src_to_out(M['drawStart']), src_to_out(M['drawEnd']))


def cursor_alpha(k):
    """Fade the cursor in and out instead of popping."""
    vals = []
    for j in range(k - 6, k + 1):
        jj = min(max(j, 0), TOTAL - 1)
        a, b, mix = out[jj]
        src = b if b is not None and mix > 0.5 else a
        vals.append(1.0 if FR[src]['shown'] else 0.0)
    return sum(vals) / len(vals)


# ---------------------------------------------------------------------------------------------
# 5. Frame renderer.
# ---------------------------------------------------------------------------------------------
_src_cache = {}


def load(i):
    if i in _src_cache:
        return _src_cache[i]
    img = Image.open(os.path.join(FRAMES, f'{i:06d}.png')).convert('RGB')
    _src_cache.clear()  # consecutive frames are usually the same or the next one
    _src_cache[i] = img
    return img


CFG = {}


def setup(fmt_name):
    W, H = (1920, 1080) if fmt_name == '16x9' else (1080, 1080)
    CFG.update(W=W, H=H, aspect=W / H, fmt=fmt_name)
    scale = 1.0 if fmt_name == '16x9' else 1.0
    max_w = 640 if fmt_name == '16x9' else 700
    CFG['caps'] = [(a, b, *caption_image(k, t, scale, max_w), pos) for a, b, k, t, pos in CAPTIONS]
    CFG['cursor'] = {}
    end = Image.new('RGB', (W, H), PAGE_BG)
    CFG['endcard_text'] = endcard_text(W, H)


def endcard_text(W, H):
    img = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    big = font('InterDisplay-Bold.otf', 104 if W > H else 92)
    mid = font('Inter-Regular.otf', 34 if W > H else 31)
    small = font('Inter-Medium.otf', 25 if W > H else 23)
    lines = [
        ('Evolve Racer', big, INK, 0),
        ('Neural networks that learn to drive by evolution.', mid, INK2, 34),
        ('Runs in the browser. TypeScript and Canvas, no backend.', mid, INK2, 12),
        ('github.com/KrrishKapoor/evolve-racer', small, ACCENT, 44),
    ]
    heights = []
    for text, f, col, gap in lines:
        bb = d.textbbox((0, 0), text, font=f)
        heights.append(bb[3] - bb[1])
    total = sum(heights) + sum(l[3] for l in lines)
    y = (H - total) / 2 - 10
    for (text, f, col, gap), h in zip(lines, heights):
        y += gap
        bb = d.textbbox((0, 0), text, font=f)
        d.text(((W - (bb[2] - bb[0])) / 2 - bb[0], y - bb[1]), text, font=f, fill=col + (255,))
        y += h
    return img


def caption_pos(pos, img, sh, W, H, to_screen):
    m = 56 if W > H else 48
    w, h = img.size
    if isinstance(pos, dict):
        pos = pos.get(CFG['fmt'], pos['16x9'])
    if isinstance(pos, tuple):
        x, y = to_screen(pos[1], pos[2])
        x, y = x - w / 2, y - h / 2
        # Keep the card fully on screen.
        return min(max(x, m - sh), W - m - w + sh), min(max(y, m - sh), H - m - h + sh)
    if CFG['fmt'] != '16x9':
        pos = 'tc' if pos[0] == 't' else 'bc'
    x = {'l': m - sh, 'r': W - m - w + sh, 'c': (W - w) / 2}[pos[1]]
    y = {'t': m - sh, 'b': H - m - h + sh}[pos[0]]
    return x, y


def render(k):
    W, H = CFG['W'], CFG['H']
    t = k / FPS
    a, b, mix = out[k]
    c = cam(t)
    x0, y0, cw, ch = crop_rect(c, CFG['aspect'])
    box = (max(0.0, x0 * SRC_SCALE), max(0.0, y0 * SRC_SCALE),
           min(PAGE_W * SRC_SCALE, (x0 + cw) * SRC_SCALE), min(PAGE_H * SRC_SCALE, (y0 + ch) * SRC_SCALE))
    frame = load(a).resize((W, H), Image.LANCZOS, box=box)
    if b is not None:
        fb = Image.open(os.path.join(FRAMES, f'{b:06d}.png')).convert('RGB').resize((W, H), Image.LANCZOS, box=box)
        frame = Image.blend(frame, fb, smoother(mix))
    frame = frame.convert('RGBA')
    zoom = W / cw  # output px per page px

    def to_screen(px, py):
        return (px - x0) * zoom, (py - y0) * zoom

    # Click rings.
    for ck, cur in CLICK_OUT:
        dt = (k - ck) / FPS
        if 0 <= dt < 0.6:
            e = 1 - (1 - dt / 0.6) ** 3
            r = (8 + 30 * e) * zoom ** 0.6
            al = int(170 * (1 - dt / 0.6))
            sx, sy = to_screen(cur['x'], cur['y'])
            ring = Image.new('RGBA', frame.size, (0, 0, 0, 0))
            ImageDraw.Draw(ring).ellipse((sx - r, sy - r, sx + r, sy + r), outline=ACCENT + (al,), width=max(2, round(3 * zoom ** 0.4)))
            frame.alpha_composite(ring)

    # Cursor.
    src = b if b is not None and mix > 0.5 else a
    ca = cursor_alpha(k)
    if ca > 0.01:
        cur = FR[src]['cursor']
        press = 0.86 if FR[src]['down'] else 1.0
        size = round(23 * min(1.8, zoom ** 0.55) * press)
        if size not in CFG['cursor']:
            CFG['cursor'][size] = cursor_sprite(size)
        spr, pad = CFG['cursor'][size]
        if ca < 0.99:
            spr = spr.copy()
            spr.putalpha(spr.getchannel('A').point(lambda v: int(v * ca)))
        sx, sy = to_screen(cur['x'], cur['y'])
        frame.alpha_composite(spr, (int(round(sx - pad)), int(round(sy - pad))))

    # Captions.
    for a_t, b_t, img, sh, pos in CFG['caps']:
        if a_t - 0.05 <= t <= b_t + 0.6:
            fin = smoother((t - a_t) / 0.55)
            fout = 1 - smoother((t - b_t) / 0.45)
            al = min(fin, fout)
            if al <= 0:
                continue
            x, y = caption_pos(pos, img, sh, W, H, to_screen)
            y += (1 - fin) * 18
            layer = img if al >= 0.999 else img.copy()
            if al < 0.999:
                layer.putalpha(layer.getchannel('A').point(lambda v: int(v * al)))
            frame.alpha_composite(layer, (int(round(x)), int(round(y))))

    # End card: the last frame softens behind the project name.
    ec = clip_at['endcard']
    if k >= ec - 1:
        p = smoother((k - ec + 1) / (0.9 * FPS))
        blurred = frame.filter(ImageFilter.GaussianBlur(18 * p))
        veil = Image.new('RGBA', frame.size, PAGE_BG + (int(225 * p),))
        blurred.alpha_composite(veil)
        txt = CFG['endcard_text']
        tp = smoother((k - ec - 0.3 * FPS) / (0.8 * FPS))
        if tp > 0:
            layer = txt.copy()
            layer.putalpha(layer.getchannel('A').point(lambda v: int(v * tp)))
            blurred.alpha_composite(layer, (0, int((1 - tp) * 14)))
        frame = blurred

    # Fade in from the page background at the very start, and out at the very end.
    if k < 12:
        frame = Image.blend(Image.new('RGBA', frame.size, PAGE_BG + (255,)), frame, smoother(k / 12))
    if k > TOTAL - 16:
        frame = Image.blend(frame, Image.new('RGBA', frame.size, PAGE_BG + (255,)), smoother((k - (TOTAL - 16)) / 15))
    return frame.convert('RGB').tobytes()


def init(fmt_name):
    setup(fmt_name)


def main():
    fmt_name = sys.argv[1] if len(sys.argv) > 1 else '16x9'
    path = sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, f'out-{fmt_name}.mp4')
    only = sys.argv[3] if len(sys.argv) > 3 else None  # e.g. "stills" to dump a few frames
    setup(fmt_name)
    W, H = CFG['W'], CFG['H']
    print(f'{fmt_name}: {TOTAL} frames, {TOTAL / FPS:.2f} s; first lap {first_lap:.2f}s, gen {clean_gen} lap {clean_lap:.2f}s')
    if only == 'stills':
        os.makedirs(path, exist_ok=True)
        ks = [int(float(x) * FPS) for x in sys.argv[4].split(',')]
        for n, k in enumerate(ks):
            Image.frombytes('RGB', (W, H), render(min(k, TOTAL - 1))).save(os.path.join(path, f'{fmt_name}_{n:03d}_{k // FPS:02d}s.jpg'), quality=90)
        return
    enc = subprocess.Popen([
        'ffmpeg', '-hide_banner', '-loglevel', 'error', '-y',
        '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-',
        '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
        '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-profile:v', 'high', '-level', '4.1',
        '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
        '-movflags', '+faststart', path,
    ], stdin=subprocess.PIPE)
    with Pool(os.cpu_count(), initializer=init, initargs=(fmt_name,)) as pool:
        for n, buf in enumerate(pool.imap(render, range(TOTAL), chunksize=8)):
            enc.stdin.write(buf)
            if n % 150 == 0:
                print(f'  {n}/{TOTAL}', flush=True)
    enc.stdin.close()
    enc.wait()
    print('wrote', path)


if __name__ == '__main__':
    main()
