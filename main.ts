// "The First Sip" — a tiny round robot buddy, eyes closed in bliss, hugging
// a big steaming mug of coffee with both arms. Steam curls up into a heart.
// Node 22, zero dependencies, stdlib only. No network, no file reads outside
// the repo, no timestamps, no randomness. Pure deterministic vector rasterizer.
//
// The file is written as plain JavaScript inside main.ts (no TypeScript-only
// syntax) so `node main.ts` runs on any Node 22+ with or without type
// stripping. Output: /output/entry.png, 1024x1024, deterministic PNG.

const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const W = 1024;
const H = 1024;
const SS = 2; // supersampling factor
const SW = W * SS;
const SH = H * SS;

// ---------------------------------------------------------------- palette
// Warm, limited, cozy: cream body, terracotta + caramel, deep espresso
// outlines, mustard scarf, amber glow. No cold colours anywhere.
const C = {
  bgCenter: [255, 244, 224],
  bgEdge: [238, 206, 162],
  glow: [255, 233, 192],
  cream: [252, 240, 216],
  creamBright: [255, 248, 232],
  creamMid: [246, 228, 196],
  terra: [206, 110, 66],
  terraDark: [176, 84, 48],
  terraLight: [224, 138, 92],
  caramel: [216, 158, 92],
  caramelDark: [182, 122, 62],
  espresso: [74, 44, 28],
  espressoSoft: [96, 60, 38],
  mustard: [232, 178, 64],
  mustardDark: [202, 146, 38],
  rose: [240, 148, 128],
  roseDeep: [228, 122, 108],
  coffee: [66, 38, 22],
  coffeeLight: [120, 76, 44],
  wood: [178, 124, 72],
  woodDark: [146, 96, 54],
  woodLight: [198, 146, 90],
  steam: [255, 250, 240],
  white: [255, 255, 255],
  shadow: [120, 78, 40],
};

// ------------------------------------------------------------ pixel buffer
// Float RGB buffer at supersampled resolution.
const buf = new Float32Array(SW * SH * 3);

function lerp(a, b, t) {
  return a + (b - a) * t;
}
function mix3(c1, c2, t) {
  return [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t)];
}
function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

// Blend a colour over pixel (x, y) at supersampled resolution.
function blend(x, y, rgb, a) {
  if (x < 0 || y < 0 || x >= SW || y >= SH || a <= 0) return;
  const i = (y * SW + x) * 3;
  const ia = 1 - a;
  buf[i] = buf[i] * ia + rgb[0] * a;
  buf[i + 1] = buf[i + 1] * ia + rgb[1] * a;
  buf[i + 2] = buf[i + 2] * ia + rgb[2] * a;
}

// ------------------------------------------------------------ shape tests
// All shapes live in 1024-space; coordinates are scaled by SS when filling.

// Test a point (px, py) in 1024-space against a rotated ellipse.
function inEllipse(px, py, cx, cy, rx, ry, rot) {
  const dx = px - cx;
  const dy = py - cy;
  const cos = Math.cos(-rot);
  const sin = Math.sin(-rot);
  const lx = dx * cos - dy * sin;
  const ly = dx * sin + dy * cos;
  const q = (lx * lx) / (rx * rx) + (ly * ly) / (ry * ry);
  return q <= 1 ? 1 : 0;
}

// Rounded rectangle test (rotated), returns 1 inside else 0.
function inRoundRect(px, py, cx, cy, w, h, r, rot) {
  const dx = px - cx;
  const dy = py - cy;
  const cos = Math.cos(-rot);
  const sin = Math.sin(-rot);
  const lx = dx * cos - dy * sin;
  const ly = dx * sin + dy * cos;
  const hw = w / 2;
  const hh = h / 2;
  const qx = Math.max(Math.abs(lx) - (hw - r), 0);
  const qy = Math.max(Math.abs(ly) - (hh - r), 0);
  if (Math.abs(lx) <= hw && Math.abs(ly) <= hh) {
    if (qx === 0 && qy === 0) return 1;
    return qx * qx + qy * qy <= r * r ? 1 : 0;
  }
  return 0;
}

// Point-in-polygon (ray casting), for triangles / hearts.
function inPoly(px, py, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0];
    const yi = pts[i][1];
    const xj = pts[j][0];
    const yj = pts[j][1];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside ? 1 : 0;
}

// Fill a shape over its bounding box at supersampled resolution.
// fill: { rgb: [r,g,b] } or { grad: { cx, cy, r0, r1, c0, c1 } } radial gradient.
// alpha: 0..1 overall opacity.
function fillShape(test, bbox, fill, alpha) {
  const [x0, y0, x1, y1] = bbox;
  const sx0 = Math.max(0, Math.floor(x0 * SS));
  const sy0 = Math.max(0, Math.floor(y0 * SS));
  const sx1 = Math.min(SW - 1, Math.ceil(x1 * SS));
  const sy1 = Math.min(SH - 1, Math.ceil(y1 * SS));
  const hasGrad = !!fill.grad;
  for (let sy = sy0; sy <= sy1; sy++) {
    const py = (sy + 0.5) / SS;
    for (let sx = sx0; sx <= sx1; sx++) {
      const px = (sx + 0.5) / SS;
      if (!test(px, py)) continue;
      let rgb = fill.rgb;
      if (hasGrad) {
        const g = fill.grad;
        const d = Math.sqrt((px - g.cx) * (px - g.cx) + (py - g.cy) * (py - g.cy));
        const t = clamp01((d - g.r0) / (g.r1 - g.r0));
        rgb = mix3(g.c0, g.c1, t);
      }
      blend(sx, sy, rgb, alpha);
    }
  }
}

function ellipseShape(cx, cy, rx, ry, rot, fill, alpha) {
  const pad = Math.max(rx, ry) + 2;
  fillShape(
    (px, py) => inEllipse(px, py, cx, cy, rx, ry, rot),
    [cx - pad, cy - pad, cx + pad, cy + pad],
    fill,
    alpha === undefined ? 1 : alpha
  );
}

function roundRectShape(cx, cy, w, h, r, rot, fill, alpha) {
  const pad = Math.max(w, h) / 2 + 2;
  fillShape(
    (px, py) => inRoundRect(px, py, cx, cy, w, h, r, rot),
    [cx - pad, cy - pad, cx + pad, cy + pad],
    fill,
    alpha === undefined ? 1 : alpha
  );
}

function polyShape(pts, fill, alpha) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of pts) {
    x0 = Math.min(x0, p[0]);
    y0 = Math.min(y0, p[1]);
    x1 = Math.max(x1, p[0]);
    y1 = Math.max(y1, p[1]);
  }
  fillShape(
    (px, py) => inPoly(px, py, pts),
    [x0 - 2, y0 - 2, x1 + 2, y1 + 2],
    fill,
    alpha === undefined ? 1 : alpha
  );
}

// Outlined ellipse: dark shell (ow px larger) then the fill.
function oEllipse(cx, cy, rx, ry, rot, fill, ow, alpha) {
  ellipseShape(cx, cy, rx + ow, ry + ow, rot, { rgb: C.espresso }, alpha === undefined ? 1 : alpha);
  ellipseShape(cx, cy, rx, ry, rot, fill, alpha === undefined ? 1 : alpha);
}

// Outlined rounded rect: dark shell then the fill.
function oRoundRect(cx, cy, w, h, r, rot, fill, ow, alpha) {
  roundRectShape(cx, cy, w + ow * 2, h + ow * 2, r + ow, rot, { rgb: C.espresso }, alpha === undefined ? 1 : alpha);
  roundRectShape(cx, cy, w, h, r, rot, fill, alpha === undefined ? 1 : alpha);
}

// Stroke an arc by stamping small filled circles along it.
// Angles in radians; y-down, so 180..360 deg is the TOP half (a cap shape),
// 0..180 deg is the BOTTOM half (a smile shape).
function arcStroke(cx, cy, r, a0, a1, width, rgb, alpha) {
  const steps = Math.max(8, Math.floor(Math.abs(a1 - a0) * r / 3));
  const rad = width / 2;
  for (let i = 0; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps;
    const x = cx + r * Math.cos(a);
    const y = cy + r * Math.sin(a);
    ellipseShape(x, y, rad, rad, 0, { rgb }, alpha === undefined ? 1 : alpha);
  }
}

// A small heart: two circles + a downward triangle. s = overall half-width.
function heart(cx, cy, s, rgb, alpha) {
  const a = alpha === undefined ? 1 : alpha;
  ellipseShape(cx - s * 0.42, cy - s * 0.18, s * 0.46, s * 0.46, 0, { rgb }, a);
  ellipseShape(cx + s * 0.42, cy - s * 0.18, s * 0.46, s * 0.46, 0, { rgb }, a);
  polyShape(
    [
      [cx - s * 0.86, cy - s * 0.05],
      [cx + s * 0.86, cy - s * 0.05],
      [cx, cy + s * 0.95],
    ],
    { rgb },
    a
  );
}

// Steam wisp: soft circles along a Catmull-Rom spline through the control
// points, tapering in radius and fading near the tip.
function steamWisp(pts, r0, r1, alpha) {
  // Catmull-Rom sample
  function catmull(p0, p1, p2, p3, t) {
    const t2 = t * t;
    const t3 = t2 * t;
    return [
      0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
      0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
    ];
  }
  const ext = [pts[0], ...pts, pts[pts.length - 1]];
  const N = 60;
  for (let i = 0; i <= N; i++) {
    const u = (i / N) * (pts.length - 1);
    const seg = Math.min(Math.floor(u), pts.length - 2);
    const t = u - seg;
    const p = catmull(ext[seg], ext[seg + 1], ext[seg + 2], ext[seg + 3], t);
    const f = i / N;
    const r = r0 + (r1 - r0) * f;
    // fade in at the base, fade out at the tip
    const fade = Math.sin(Math.min(f * 3, 1) * Math.PI * 0.5) * (1 - f * 0.55);
    ellipseShape(p[0], p[1], r, r * 1.1, 0, { rgb: C.steam }, alpha * fade);
  }
}

// ------------------------------------------------------------ background
// Warm cream radial glow, brighter toward the upper centre.
for (let sy = 0; sy < SH; sy++) {
  const py = (sy + 0.5) / SS;
  for (let sx = 0; sx < SW; sx++) {
    const px = (sx + 0.5) / SS;
    const dx = px - 512;
    const dy = py - 430;
    const d = Math.sqrt(dx * dx + dy * dy) / 760;
    const t = clamp01(d);
    const te = t * t * (3 - 2 * t);
    const rgb = mix3(C.bgCenter, C.bgEdge, te);
    const i = (sy * SW + sx) * 3;
    buf[i] = rgb[0];
    buf[i + 1] = rgb[1];
    buf[i + 2] = rgb[2];
  }
}

// Golden glow, upper centre.
ellipseShape(512, 300, 560, 420, 0, {
  grad: { cx: 512, cy: 300, r0: 60, r1: 560, c0: C.glow, c1: C.glow },
}, 0.22);

// ------------------------------------------------------------ wooden counter
// Warm wood band across the bottom; robot sits on it.
roundRectShape(512, 1010, 1100, 260, 0, 0, { rgb: C.wood }, 1);
ellipseShape(512, 908, 520, 26, 0, { rgb: C.woodLight }, 0.55);
// plank seams
roundRectShape(512, 952, 1040, 5, 2, 0, { rgb: C.woodDark }, 0.5);
roundRectShape(300, 952, 5, 140, 2, 0, { rgb: C.woodDark }, 0.35);
roundRectShape(724, 952, 5, 140, 2, 0, { rgb: C.woodDark }, 0.35);
// counter top highlight line
roundRectShape(512, 892, 1040, 6, 3, 0, { rgb: C.woodLight }, 0.8);

// Soft ground shadow where the robot sits.
ellipseShape(512, 922, 300, 30, 0, { rgb: C.shadow }, 0.28);
ellipseShape(512, 922, 230, 20, 0, { rgb: C.shadow }, 0.22);

// ------------------------------------------------------------ robot body
// Round torso, cream with a warm gradient, sitting on the counter.
oEllipse(512, 770, 220, 175, 0, {
  grad: { cx: 512, cy: 720, r0: 30, r1: 250, c0: C.creamBright, c1: C.cream },
}, 7);
// belly light patch
ellipseShape(512, 800, 150, 105, 0, { rgb: C.creamBright }, 0.5);

// ------------------------------------------------------------ head group
const HCX = 512;
const HCY = 420;

// Antenna: thin stem + glowing terracotta ball.
roundRectShape(512, 222, 12, 62, 6, 0, { rgb: C.espresso }, 1);
oEllipse(512, 182, 21, 21, 0, {
  grad: { cx: 504, cy: 174, r0: 3, r1: 24, c0: C.terraLight, c1: C.terra },
}, 5);
ellipseShape(504, 174, 6, 6, 0, { rgb: C.white }, 0.8);

// Ear knobs (robot bolts) on the sides of the head.
oEllipse(300, 420, 27, 27, 0, { rgb: C.terra }, 5);
ellipseShape(300, 420, 9, 9, 0, { rgb: C.terraDark }, 1);
oEllipse(724, 420, 27, 27, 0, { rgb: C.terra }, 5);
ellipseShape(724, 420, 9, 9, 0, { rgb: C.terraDark }, 1);

// Head: big soft round shape, cream gradient.
oEllipse(HCX, HCY, 205, 175, 0, {
  grad: { cx: HCX, cy: HCY - 40, r0: 30, r1: 240, c0: C.creamBright, c1: C.cream },
}, 7);
// soft top highlight
ellipseShape(470, 330, 110, 55, -0.25, { rgb: C.white }, 0.22);

// Eyes closed in bliss: happy squint caps (top half of a circle).
arcStroke(420, 418, 34, Math.PI, Math.PI * 2, 13, C.espresso, 1);
arcStroke(604, 418, 34, Math.PI, Math.PI * 2, 13, C.espresso, 1);

// Rosy cheeks, soft.
ellipseShape(392, 482, 36, 23, 0.12, { rgb: C.rose }, 0.8);
ellipseShape(632, 482, 36, 23, -0.12, { rgb: C.rose }, 0.8);

// Little smile under the closed eyes.
arcStroke(512, 468, 30, Math.PI * 0.12, Math.PI * 0.88, 10, C.espresso, 1);

// ------------------------------------------------------------ scarf
// Mustard knitted band across the neck, knot + tail hanging at the left,
// clear of the mug so the scarf actually reads.
oRoundRect(512, 615, 400, 66, 30, 0, { rgb: C.mustard }, 6);
oRoundRect(512, 615, 400, 66, 30, 0, {
  grad: { cx: 512, cy: 592, r0: 10, r1: 60, c0: C.mustard, c1: C.mustardDark },
}, 0);
// knit stitches on the visible ends of the band
for (const x of [330, 690]) {
  roundRectShape(x, 615, 6, 36, 3, 0.12, { rgb: C.mustardDark }, 0.7);
}
// knot peeking out left of the mug
oEllipse(338, 638, 28, 26, 0, { rgb: C.mustard }, 5);
// tail hanging down the left, clear of the mug, in front of the body
oRoundRect(322, 720, 58, 120, 26, -0.08, { rgb: C.mustard }, 5);
oRoundRect(322, 720, 58, 120, 26, -0.08, {
  grad: { cx: 322, cy: 680, r0: 10, r1: 120, c0: C.mustard, c1: C.mustardDark },
}, 0);
// fringe at the tail end
for (let i = 0; i < 3; i++) {
  const x = 306 + i * 17;
  roundRectShape(x, 784, 6, 20, 3, -0.08, { rgb: C.mustardDark }, 0.9);
}

// ------------------------------------------------------------ mug
// BIG terracotta mug held close to the chest — nearly as wide as the torso.
const MUG = { cx: 512, cy: 735, w: 320, h: 215, r: 34 };
// handle (right side): dark shell, terracotta ring, cream hole (body behind)
oEllipse(692, 712, 46, 58, 0, { rgb: C.terra }, 5);
ellipseShape(692, 712, 30, 40, 0, { rgb: C.terraDark }, 1);
ellipseShape(692, 712, 20, 28, 0, { rgb: C.creamMid }, 1);
// mug body with warm gradient
oRoundRect(MUG.cx, MUG.cy, MUG.w, MUG.h, MUG.r, 0, {
  grad: { cx: MUG.cx, cy: MUG.cy - 60, r0: 20, r1: 220, c0: C.terraLight, c1: C.terra },
}, 7);
// coffee surface: dark ellipse near the top rim, with a soft sheen
ellipseShape(512, 652, 138, 24, 0, { rgb: C.coffee }, 1);
ellipseShape(486, 648, 58, 8, -0.08, { rgb: C.coffeeLight }, 0.55);
// little cream heart on the mug front
heart(512, 772, 30, C.creamBright, 1);
heart(512, 770, 26, C.creamBright, 1);

// ------------------------------------------------------------ arms hugging the mug
// Stubby arms wrap around the mug from the front sides.
oEllipse(366, 802, 58, 30, -0.32, { rgb: C.cream }, 5);
oEllipse(658, 802, 58, 30, 0.32, { rgb: C.cream }, 5);
// paw shading
ellipseShape(366, 810, 34, 16, -0.32, { rgb: C.creamMid }, 0.7);
ellipseShape(658, 810, 34, 16, 0.32, { rgb: C.creamMid }, 0.7);

// ------------------------------------------------------------ steam + heart
// Steam curls up from the mug's right side — kept clear of the face so it
// reads as curling steam, not streaks — into a small rose heart.
steamWisp(
  [
    [606, 630],
    [664, 580],
    [700, 540],
    [736, 492],
    [764, 436],
    [782, 384],
  ],
  14,
  6,
  0.42
);
// fresh little puffs right above the coffee, below the chin
ellipseShape(468, 626, 11, 8, 0, { rgb: C.steam }, 0.4);
ellipseShape(540, 622, 12, 9, 0, { rgb: C.steam }, 0.4);
ellipseShape(586, 626, 9, 7, 0, { rgb: C.steam }, 0.35);
// the steam heart, upper right — outlined rose
heart(796, 302, 34, C.espresso, 1);
heart(796, 300, 29, C.roseDeep, 1);
heart(796, 297, 24, C.rose, 1);
ellipseShape(782, 288, 7, 5, -0.4, { rgb: C.white }, 0.7);

// ------------------------------------------------------------ coffee beans
// Two beans resting on the counter at the base.
function coffeeBean(cx, cy, rot) {
  oEllipse(cx, cy, 27, 19, rot, { rgb: C.coffee }, 4);
  // centre crease
  arcStroke(cx, cy, 11, Math.PI * 0.55, Math.PI * 1.45, 5, C.coffeeLight, 0.9);
  ellipseShape(cx - 6, cy - 6, 6, 4, rot, { rgb: C.coffeeLight }, 0.5);
}
coffeeBean(368, 952, 0.45);
coffeeBean(656, 950, -0.35);

// ------------------------------------------------------------ vignette
// Gentle warm darkening at the corners only; the robot stays bright.
for (let sy = 0; sy < SH; sy++) {
  const py = (sy + 0.5) / SS;
  for (let sx = 0; sx < SW; sx++) {
    const px = (sx + 0.5) / SS;
    const dx = (px - 512) / 512;
    const dy = (py - 512) / 512;
    const d2 = dx * dx + dy * dy;
    if (d2 <= 0.72) continue;
    const a = clamp01((d2 - 0.72) / 0.55) * 0.14;
    blend(sx, sy, [120, 82, 48], a);
  }
}

// ------------------------------------------------------------ downsample
const out = Buffer.alloc(W * H * 3);
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    let r = 0;
    let g = 0;
    let b = 0;
    for (let dy = 0; dy < SS; dy++) {
      for (let dx = 0; dx < SS; dx++) {
        const i = ((y * SS + dy) * SW + (x * SS + dx)) * 3;
        r += buf[i];
        g += buf[i + 1];
        b += buf[i + 2];
      }
    }
    const n = SS * SS;
    const o = (y * W + x) * 3;
    out[o] = Math.max(0, Math.min(255, Math.round(r / n)));
    out[o + 1] = Math.max(0, Math.min(255, Math.round(g / n)));
    out[o + 2] = Math.max(0, Math.min(255, Math.round(b / n)));
  }
}

// ------------------------------------------------------------ PNG encode
// Deterministic: fixed IHDR, zlib level 9, filter 0 on every scanline,
// NO tIME chunk, no ancillary chunks at all.
function crc32(data) {
  let table = crc32.table;
  if (!table) {
    table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
    crc32.table = table;
  }
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    c = table[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePNG() {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: truecolour RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  const raw = Buffer.alloc(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 3)] = 0; // filter type 0
    out.copy(raw, y * (1 + W * 3) + 1, y * W * 3, (y + 1) * W * 3);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const png = encodePNG();
const outDir = "/output";
fs.mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, "entry.png");
fs.writeFileSync(outPath, png);

// ------------------------------------------------------------ self-check
function fail(msg) {
  console.error("SELF-CHECK FAILED: " + msg);
  process.exit(1);
}
const bytes = fs.readFileSync(outPath);
if (bytes.length < 8 || bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) {
  fail("bad PNG magic bytes");
}
if (bytes.readUInt32BE(16) !== W || bytes.readUInt32BE(20) !== H) {
  fail("wrong dimensions: " + bytes.readUInt32BE(16) + "x" + bytes.readUInt32BE(20));
}
if (bytes.length > 1048576) {
  fail("file too large: " + bytes.length + " bytes");
}
console.log("OK " + outPath + " " + bytes.length + " bytes, 1024x1024");
