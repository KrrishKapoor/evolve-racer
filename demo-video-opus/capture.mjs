// Records the real Evolve Racer site, frame by frame, with Playwright + headless Chromium.
//
//   node demo-video-opus/capture.mjs            (starts its own Vite dev server)
//
// Output: demo-video-opus/build/frames/000000.png ... (3840x2160, a 1920x1080 viewport at 2x)
//         demo-video-opus/build/timeline.json   (per-frame sim stats, cursor, element boxes, markers)
//
// The site is driven like a person would: mouse moves, clicks on the real buttons, a click on a
// real car, and a track drawn with the mouse. stepper.js holds the page's frame clock so each
// captured frame is exactly two sim steps (1/30 s), which plays back in real time at 30 fps.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT = path.join(HERE, 'build');
const FRAMES = path.join(OUT, 'frames');
const PORT = 5288;
const URL_ = `http://localhost:${PORT}/`;

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(FRAMES, { recursive: true });

// --- dev server -------------------------------------------------------------
// Run Vite's own entry with node (not through npx) so killing this child really stops the server.
const vite = spawn(process.execPath, [path.join(ROOT, 'node_modules/vite/bin/vite.js'), '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit'] });
const stopVite = () => { try { vite.kill(); } catch {} };
process.on('exit', stopVite);
await new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('vite did not start')), 30000);
  vite.stdout.on('data', (d) => { if (String(d).includes('Local')) { clearTimeout(t); res(); } });
});

// The project pins its own Playwright; use the Chromium already on this machine.
const browser = await chromium.launch(fs.existsSync('/opt/pw-browsers/chromium') ? { executablePath: '/opt/pw-browsers/chromium' } : {});
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2, colorScheme: 'light' });
await ctx.addInitScript({ content: fs.readFileSync(path.join(HERE, 'stepper.js'), 'utf8') });
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
await page.goto(URL_);
await page.waitForSelector('.stage-canvas');
await page.waitForTimeout(1500); // fonts, stylesheet, worker boot
await page.evaluate(() => document.fonts.ready);

// --- recording helpers --------------------------------------------------------
const log = { frames: [], markers: {}, boxes: {}, viewport: { w: 1920, h: 1080, scale: 2 } };
let cursor = { x: 1500, y: 560 };
let cursorShown = false;
let down = false;
let frame = 0;
const t0 = Date.now();

async function box(name, selector) {
  const r = await page.locator(selector).first().boundingBox();
  log.boxes[name] = r && { x: r.x, y: r.y, w: r.width, h: r.height };
  return r;
}

async function state() {
  return page.evaluate(() => {
    const ev = window.__evolve;
    const h = window.__hero;
    const s = h.client.latest;
    const v = h.view;
    const r = document.querySelector('.stage-canvas').getBoundingClientRect();
    const scr = (x, y) => [r.left + x * v.s + v.ox, r.top + y * v.s + v.oy];
    let leader = null, detail = null, car0 = null;
    if (s && s.leader >= 0) leader = scr(s.x[s.leader], s.y[s.leader]);
    if (s && s.count > 0) car0 = scr(s.x[0], s.y[0]);
    if (s && s.detail) detail = scr(s.detail.x, s.detail.y);
    return { gen: ev.generation, lap: ev.bestLap, alive: ev.alive, pop: ev.population, simTime: s ? s.time : 0, leader, detail, car0 };
  });
}

async function shot(note) {
  const st = await state();
  // A clip with scale 2 is needed for true 2x pixels; without it this headless build returns 1x.
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true, clip: { x: 0, y: 0, width: 1920, height: 1080, scale: 2 } });
  fs.writeFileSync(path.join(FRAMES, String(frame).padStart(6, '0') + '.png'), Buffer.from(data, 'base64'));
  log.frames.push({ i: frame, wall: (Date.now() - t0) / 1000, cursor: { ...cursor }, shown: cursorShown, down, ...st, note: note || undefined });
  frame++;
  return st;
}

const mark = (name) => { log.markers[name] = frame; console.log(`[${frame}] ${name}`); };
const step = (n = 2) => page.evaluate((k) => window.__cap.step(k), n);

async function run(frames, steps = 2, until) {
  for (let i = 0; i < frames; i++) {
    await step(steps);
    const st = await shot();
    if (until && until(st)) return st;
  }
}

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

// Move the real mouse along an eased, slightly curved path while the sim keeps running.
async function moveTo(x, y, frames = 24, steps = 2, target) {
  cursorShown = true;
  const sx = cursor.x, sy = cursor.y;
  for (let i = 1; i <= frames; i++) {
    const k = ease(i / frames);
    let tx = x, ty = y;
    if (target) [tx, ty] = await target(); // moving target (a car)
    const bow = Math.sin(Math.PI * k) * 0.08;
    cursor = { x: sx + (tx - sx) * k - (ty - sy) * bow, y: sy + (ty - sy) * k + (tx - sx) * bow };
    await page.mouse.move(cursor.x, cursor.y);
    await step(steps);
    await shot();
  }
}

async function click(note) {
  await page.mouse.move(cursor.x, cursor.y);
  down = true;
  await page.mouse.down();
  mark(note);
  await step(2);
  await shot('down');
  await page.mouse.up();
  down = false;
}

async function center(selector) {
  const r = await page.locator(selector).first().boundingBox();
  return [r.x + r.width / 2, r.y + r.height / 2];
}

// --- the run ------------------------------------------------------------------
await box('stage', '.stage-box');
await box('hud', '.hud');
await box('stats', '.hud-stats');
await box('controls', '.hud-controls');
await box('h1', 'h1');
await box('copy', '.hero-copy');
await box('bar', '.stage-bar');
await box('speed', '.hud-controls .seg');
await box('spark', '.hud-spark');

mark('intro');
await step(2); // two frames so the canvas has drawn the circuit and the cars on the grid
await shot('intro'); // generation 1, cars on the grid, nothing has moved yet

mark('gen1');
await run(255); // 8.5 s of generation 1 at 1x: most of the field crashes

const btn4 = await center('.hud-controls .seg .seg-btn:nth-child(2)');
await moveTo(btn4[0], btn4[1], 30);
await run(6);
await click('click4x');
let st = await run(600, 2, (s) => s.gen >= 3);
mark('gen3');
await run(60); // let the first lap time sit on screen before the next click

const btnMax = await center('.hud-controls .seg .seg-btn:nth-child(3)');
await moveTo(btnMax[0], btnMax[1], 24);
await run(4);
await click('clickMax');
// Max free-runs the worker on wall time. Keep drawing frames and log wall time; the editor paces it.
mark('maxStart');
for (let i = 0; i < 3000; i++) {
  await step(1);
  st = await shot();
  if (st.gen >= 30) break;
}
mark('maxEnd');

const btn1 = await center('.hud-controls .seg .seg-btn:nth-child(1)');
await moveTo(btn1[0], btn1[1], 18, 1);
await click('click1x');
// Finish the generation Max left half done, then watch a whole new one from the grid.
const genAt1x = (await state()).gen;
await run(1200, 2, (s) => s.gen > genAt1x);
mark('cleanStart');
const cleanGen = (await state()).gen;
log.cleanGen = cleanGen;
await run(90);

// Click car 0 to open the inspector. Elitism copies last generation's best driver into slot 0
// unchanged, so this car is certain to finish a clean lap (the current leader might still crash).
await box('canvas', '.stage-canvas');
const leaderPos = async () => (await state()).car0;
await moveTo(...(await leaderPos()), 28, 2, leaderPos);
const lp = await leaderPos();
cursor = { x: lp[0], y: lp[1] };
await click('clickCar');
await run(8);
await box('inspector', '.stage-inspector');
mark('inspecting');
st = await run(1200, 2, (s) => s.gen > cleanGen);
mark('cleanEnd');
log.cleanLap = st.lap;
await run(30);
await box('inspector', '.stage-inspector');

// "Draw a track" also closes the inspector, so go straight there.
// Draw a new track.
const draw = await center('.draw-btn');
await moveTo(draw[0], draw[1], 30);
await run(6);
await click('clickDraw');
await run(12);
const S = log.boxes.stage;
const cx = S.x + S.w / 2, cy = S.y + S.h / 2;
// A loop with a tight bay on the right, as a person might sketch it (checked against buildTrack).
const CTRL = [[-0.75, -0.8], [0.0, -0.88], [0.72, -0.8], [0.97, -0.45], [0.72, -0.2], [0.3, -0.02], [0.3, 0.25],
  [0.68, 0.42], [0.92, 0.68], [0.6, 0.92], [-0.2, 0.88], [-0.82, 0.66], [-0.97, 0.05], [-0.93, -0.5]];
const shape = (k) => {
  // Closed Catmull-Rom spline through CTRL; k in [0, 1] goes once round (a little more closes the loop).
  const n = CTRL.length, u = (((k % 1) + 1) % 1) * n, i = Math.floor(u), t = u - i;
  const p = [-1, 0, 1, 2].map((o) => CTRL[(i + o + n) % n]);
  const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
  return [cx + f(p[0][0], p[1][0], p[2][0], p[3][0]) * 440, cy + f(p[0][1], p[1][1], p[2][1], p[3][1]) * 245];
};
const [dx0, dy0] = shape(0);
await moveTo(dx0, dy0, 22);
await run(4);
down = true;
await page.mouse.down();
mark('drawStart');
const DRAW_FRAMES = 96;
for (let i = 1; i <= DRAW_FRAMES; i++) {
  // Two pointer samples per frame for a smooth stroke; overshoot the start a little to close the loop.
  for (const sub of [0.5, 1]) {
    const k = ease((i - 1 + sub) / DRAW_FRAMES) * 1.015;
    const [x, y] = shape(k);
    cursor = { x, y };
    await page.mouse.move(x, y);
  }
  await step(2);
  await shot();
}
await page.mouse.up();
down = false;
mark('drawEnd');
await page.mouse.move(cursor.x + 1, cursor.y);
await run(12);
// Park the cursor out of the way and watch the new track's first generation.
await moveTo(S.x + S.w - 60, S.y + S.h + 40, 30);
cursorShown = false;
mark('newTrackGen1');
await run(200);
mark('end');

log.frameCount = frame;
fs.writeFileSync(path.join(OUT, 'timeline.json'), JSON.stringify(log));
console.log(`captured ${frame} frames in ${((Date.now() - t0) / 1000).toFixed(0)} s; clean gen ${cleanGen}, lap ${log.cleanLap}`);
await browser.close();
vite.kill();
process.exit(0);
