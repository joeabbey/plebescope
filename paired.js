import sharp from 'sharp';
import { calibration, pixelAt, skyAt } from './public/sky.js';
import { extractTileRegion } from './spike-overlay.js';
import { cutoutWcs } from './survey.js';

// These TAN projections share a tangent point. Their relative transform is
// affine, even though the images have different scales and orientations.
export function pairedTransform(image, other) {
  const a = calibration(image), b = calibration(other);
  if (!a || !b || a.center.some((value, i) => value !== b.center[i])) {
    throw new Error('The fields do not share a projection.');
  }
  const project = (x, y) => pixelAt(other, skyAt(image, { x, y }));
  const p = project(0, 0), u = project(image.width / 2, 0), v = project(0, image.height / 2);
  const dx = (u.x - p.x) * 2 / image.width, dy = (u.y - p.y) * 2 / image.width;
  const ex = (v.x - p.x) * 2 / image.height, ey = (v.y - p.y) * 2 / image.height;
  return (x, y) => ({ x: p.x + dx * x + ex * y, y: p.y + dy * x + ey * y });
}

export async function pairedCutout(image, other, box, readTile) {
  const { NAXIS1: width, NAXIS2: height } = cutoutWcs(image, box);
  const map = pairedTransform(image, other);
  const sx = box.width / width, sy = box.height / height;
  const at = (x, y) => map(box.x + x * sx, box.y + y * sy);
  const a = at(0, 0), b = at(width, 0);
  const corners = [a, b, at(0, height), at(width, height)];
  const stride = Math.hypot(b.x - a.x, b.y - a.y) / width;
  const scale = 2 ** Math.max(0, Math.floor(Math.log2(stride)));
  function range(axis, limit) {
    const values = corners.map(p => p[axis] / scale);
    const start = Math.max(0, Math.floor(Math.min(...values)) - 1);
    const end = Math.min(Math.ceil(limit / scale), Math.ceil(Math.max(...values)) + 1);
    return [start, end - start];
  }
  const [x, w] = range('x', other.width), [y, h] = range('y', other.height);
  if (w < 1 || h < 1) return;
  const { rgb } = await extractTileRegion(other, { x, y, width: w, height: h }, readTile, scale);
  const pixels = Buffer.alloc(width * height * 4);
  let covered = false;
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const p = at(i + 0.5, j + 0.5);
      if (p.x < 0 || p.x >= other.width || p.y < 0 || p.y >= other.height) continue;
      const col = Math.min(w - 1, Math.max(0, p.x / scale - x - 0.5));
      const row = Math.min(h - 1, Math.max(0, p.y / scale - y - 0.5));
      const left = Math.floor(col), top = Math.floor(row);
      const dx = col - left, dy = row - top;
      const offset = (top * w + left) * 3;
      const right = left + 1 < w ? 3 : 0, below = top + 1 < h ? 3 * w : 0;
      const dest = (j * width + i) * 4;
      for (let c = 0; c < 3; c++) {
        const k = offset + c;
        const upper = rgb[k] * (1 - dx) + rgb[k + right] * dx;
        const lower = rgb[k + below] * (1 - dx) + rgb[k + below + right] * dx;
        pixels[dest + c] = Math.round(upper * (1 - dy) + lower * dy);
      }
      pixels[dest + 3] = 255;
      covered = true;
    }
  }
  if (!covered) return;
  return sharp(pixels, { raw: { width, height, channels: 4 } }).png().toBuffer();
}
