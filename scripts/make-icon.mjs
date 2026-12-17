/**
 * 生成应用图标：黑底白六边形轮廓（与应用内六边形 logo 同一设计，用户指定款）。
 *
 * 设计：近黑圆角方底 + 白色六边形细描边，干净、任务栏小尺寸也读得清；
 * 小尺寸略加粗描边防止糊。旧款「发光核+轨道」已弃用（用户反馈太艳/太 busy）。
 *
 * 零依赖：纯 JS 光栅化 + 自写 PNG 编码（zlib 来自 node 内置）。
 * 产出 build/icon.png（256）与 build/icon.ico（16~256 多尺寸，PNG 压缩条目）。
 *
 * 用法：node scripts/make-icon.mjs
 */
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = join(REPO, "build");

/* ---------------- PNG 编码 ---------------- */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng(rgba, size) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 6;   // RGBA
  // 每行前置 filter byte 0（None）
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/* ---------------- 光栅化 ---------------- */
const SS = 4; // 超采样倍数

function makeCanvas(size) {
  const s = size * SS;
  return { size, s, px: new Float64Array(s * s * 4) }; // 预乘前的 RGBA 0..1
}

function blend(cv, x, y, r, g, b, a) {
  if (a <= 0 || x < 0 || y < 0 || x >= cv.s || y >= cv.s) return;
  const i = (y * cv.s + x) * 4;
  const dst = cv.px;
  const da = dst[i + 3];
  const outA = a + da * (1 - a);
  if (outA <= 0) return;
  dst[i] = (r * a + dst[i] * da * (1 - a)) / outA;
  dst[i + 1] = (g * a + dst[i + 1] * da * (1 - a)) / outA;
  dst[i + 2] = (b * a + dst[i + 2] * da * (1 - a)) / outA;
  dst[i + 3] = outA;
}

const hex = (h) => [
  parseInt(h.slice(1, 3), 16) / 255,
  parseInt(h.slice(3, 5), 16) / 255,
  parseInt(h.slice(5, 7), 16) / 255,
];

const lerp = (a, b, t) => a + (b - a) * t;

function roundRect(cv, x0, y0, x1, y1, rad, color, alpha = 1) {
  const [r, g, b] = hex(color);
  for (let y = Math.floor(y0); y < Math.ceil(y1); y++) {
    for (let x = Math.floor(x0); x < Math.ceil(x1); x++) {
      // 圆角判定：到内缩矩形的距离
      const cx = Math.min(Math.max(x + 0.5, x0 + rad), x1 - rad);
      const cy = Math.min(Math.max(y + 0.5, y0 + rad), y1 - rad);
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      if (dx * dx + dy * dy <= rad * rad) blend(cv, x, y, r, g, b, alpha);
    }
  }
}

function radialGlow(cv, cx, cy, radius, color, alphaMax, power = 2) {
  const [r, g, b] = hex(color);
  const x0 = Math.max(0, Math.floor(cx - radius));
  const x1 = Math.min(cv.s, Math.ceil(cx + radius));
  const y0 = Math.max(0, Math.floor(cy - radius));
  const y1 = Math.min(cv.s, Math.ceil(cy + radius));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const d = Math.sqrt(dx * dx + dy * dy) / radius;
      if (d >= 1) continue;
      const a = alphaMax * Math.pow(1 - d, power);
      blend(cv, x, y, r, g, b, a);
    }
  }
}

function circle(cv, cx, cy, radius, color, alpha = 1, shade = null) {
  const [r0, g0, b0] = hex(color);
  const x0 = Math.max(0, Math.floor(cx - radius - 1));
  const x1 = Math.min(cv.s, Math.ceil(cx + radius + 1));
  const y0 = Math.max(0, Math.floor(cy - radius - 1));
  const y1 = Math.min(cv.s, Math.ceil(cy + radius + 1));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const d = Math.sqrt(dx * dx + dy * dy);
      const edge = radius - d;
      if (edge <= -0.5) continue;
      const cov = Math.min(1, Math.max(0, edge + 0.5));
      let col = [r0, g0, b0];
      if (shade) {
        // 球面明暗：光源在左上
        const nx = dx / radius;
        const ny = dy / radius;
        const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
        const lit = Math.max(0, -nx * 0.45 - ny * 0.55 + nz * 0.75);
        const t = Math.min(1, Math.max(0, lit));
        col = [lerp(shade[0], r0, t), lerp(shade[1], g0, t), lerp(shade[2], b0, t)];
      }
      blend(cv, x, y, col[0], col[1], col[2], alpha * cov);
    }
  }
}

function ring(cv, cx, cy, radius, width, color, alpha = 1) {
  const [r, g, b] = hex(color);
  const x0 = Math.max(0, Math.floor(cx - radius - width));
  const x1 = Math.min(cv.s, Math.ceil(cx + radius + width));
  const y0 = Math.max(0, Math.floor(cy - radius - width));
  const y1 = Math.min(cv.s, Math.ceil(cy + radius + width));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const d = Math.sqrt(dx * dx + dy * dy);
      const edge = width / 2 - Math.abs(d - radius);
      if (edge <= -0.5) continue;
      blend(cv, x, y, r, g, b, alpha * Math.min(1, Math.max(0, edge + 0.5)));
    }
  }
}

/** 圆头折线（胶囊并集）。 */
function strokePath(cv, pts, width, color, alpha = 1) {
  const [r, g, b] = hex(color);
  const half = width / 2;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[i + 1];
    const minX = Math.max(0, Math.floor(Math.min(x1, x2) - half - 1));
    const maxX = Math.min(cv.s, Math.ceil(Math.max(x1, x2) + half + 1));
    const minY = Math.max(0, Math.floor(Math.min(y1, y2) - half - 1));
    const maxY = Math.min(cv.s, Math.ceil(Math.max(y1, y2) + half + 1));
    const vx = x2 - x1;
    const vy = y2 - y1;
    const len2 = vx * vx + vy * vy || 1;
    for (let y = minY; y < maxY; y++) {
      for (let x = minX; x < maxX; x++) {
        const px = x + 0.5 - x1;
        const py = y + 0.5 - y1;
        let t = (px * vx + py * vy) / len2;
        t = Math.max(0, Math.min(1, t));
        const dx = px - vx * t;
        const dy = py - vy * t;
        const d = Math.sqrt(dx * dx + dy * dy);
        const edge = half - d;
        if (edge <= -0.5) continue;
        blend(cv, x, y, r, g, b, alpha * Math.min(1, Math.max(0, edge + 0.5)));
      }
    }
  }
}

/**
 * 配体链：从核心表面沿径向外伸的烷基链。
 * 折线以「切向」为横轴做小幅锯齿，视觉上像真实的 zig-zag 链而不是箭头。
 */
function ligandChain(cv, cx, cy, angle, r0, segLen, nSeg, wiggle, width, color, alpha, headColor) {
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  const tx = -uy;   // 切向
  const ty = ux;
  const pts = [];
  for (let i = 0; i <= nSeg; i++) {
    const r = r0 + i * segLen;
    const off = (i % 2 === 0 ? 1 : -1) * wiggle * segLen * 0.42;
    pts.push([cx + ux * r + tx * off, cy + uy * r + ty * off]);
  }
  strokePath(cv, pts, width, color, alpha);
  // 头基（结合到表面的极性端）用亮点标出
  const head = pts[0];
  circle(cv, head[0], head[1], width * 0.78, headColor, alpha);
  return pts;
}

/* ---------------- 画图标 ---------------- */
function drawIcon(size) {
  const cv = makeCanvas(size);
  const U = cv.s / 256;          // 以 256 为设计基准
  const c = (v) => v * U;
  const cx = c(128);
  const cy = c(128);

  // 底板：近黑圆角方（与用户指定款的黑底一致）
  roundRect(cv, 0, 0, cv.s, cv.s, c(size >= 48 ? 56 : 44), "#111116", 1);

  // 白色六边形轮廓：顶点在左右（角度 0°,60°,…），上下为斜边，与应用内 logo 同款朝向
  const R = c(80);
  const pts = [];
  for (let i = 0; i <= 6; i++) {
    const a = (i * Math.PI) / 3;
    pts.push([cx + R * Math.cos(a), cy + R * Math.sin(a)]);
  }
  // 小尺寸加粗一档，保证 16px 任务栏图标可辨认
  strokePath(cv, pts, c(size >= 48 ? 13 : 18), "#FFFFFF", 1);

  return downsample(cv, size);
}

/** 椭圆弧：按参数区间采样后用圆头折线描边。 */
function ellipseArc(cv, cx, cy, rx, ry, tilt, t0, t1, width, color, alpha = 1) {
  const ct = Math.cos(tilt);
  const st = Math.sin(tilt);
  const steps = 72;
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = t0 + ((t1 - t0) * i) / steps;
    const ex = rx * Math.cos(t);
    const ey = ry * Math.sin(t);
    pts.push([cx + ex * ct - ey * st, cy + ex * st + ey * ct]);
  }
  strokePath(cv, pts, width, color, alpha);
}

function downsample(cv, size) {
  const out = Buffer.alloc(size * size * 4);
  const n = SS * SS;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const i = ((y * SS + sy) * cv.s + (x * SS + sx)) * 4;
          const pa = cv.px[i + 3];
          r += cv.px[i] * pa;
          g += cv.px[i + 1] * pa;
          b += cv.px[i + 2] * pa;
          a += pa;
        }
      }
      const o = (y * size + x) * 4;
      if (a > 0) {
        out[o] = Math.round(Math.min(255, (r / a) * 255));
        out[o + 1] = Math.round(Math.min(255, (g / a) * 255));
        out[o + 2] = Math.round(Math.min(255, (b / a) * 255));
      }
      out[o + 3] = Math.round(Math.min(255, (a / n) * 255));
    }
  }
  return out;
}

/* ---------------- ICO 打包 ---------------- */
function encodeIco(pngs) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);        // reserved
  header.writeUInt16LE(1, 2);        // type = icon
  header.writeUInt16LE(pngs.length, 4);
  const entries = [];
  let offset = 6 + 16 * pngs.length;
  for (const { size, data } of pngs) {
    const e = Buffer.alloc(16);
    e[0] = size >= 256 ? 0 : size;
    e[1] = size >= 256 ? 0 : size;
    e[2] = 0;                        // palette
    e[3] = 0;                        // reserved
    e.writeUInt16LE(1, 4);           // color planes
    e.writeUInt16LE(32, 6);          // bpp
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    entries.push(e);
    offset += data.length;
  }
  return Buffer.concat([header, ...entries, ...pngs.map((p) => p.data)]);
}

/* ---------------- main ---------------- */
mkdirSync(OUT_DIR, { recursive: true });

const SIZES = [16, 24, 32, 48, 64, 128, 256];
const pngs = SIZES.map((size) => ({ size, data: encodePng(drawIcon(size), size) }));

writeFileSync(join(OUT_DIR, "icon.png"), pngs[pngs.length - 1].data);
writeFileSync(join(OUT_DIR, "icon.ico"), encodeIco(pngs));
// Electron 的 app icon 在 macOS 用 .icns；Linux/Windows 用 png/ico 即可
for (const { size, data } of pngs) {
  writeFileSync(join(OUT_DIR, `icon-${size}.png`), data);
}

console.log(`icon.png  ${pngs[pngs.length - 1].data.length} bytes`);
console.log(`icon.ico  ${encodeIco(pngs).length} bytes  (${SIZES.join(", ")})`);
