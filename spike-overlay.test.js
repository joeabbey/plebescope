import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';
import { extractSpikePatch, prepareSpikeReduction, renderSpikeReduction } from './spike-overlay.js';

test('the preview patch joins Deep Zoom tiles without copying their overlap twice', async () => {
  const image = { width: 303, height: 270, tileSize: 128, overlap: 4 };
  const { width, height, tileSize, overlap } = image;
  const source = Buffer.from(Uint8Array.from({ length: width * height * 3 }, (_, i) => i * 11 % 233));
  const patch = await extractSpikePatch(image, { x: 128, y: 128 }, async (_level, col, row) => {
    const left = Math.max(0, col * tileSize - overlap);
    const top = Math.max(0, row * tileSize - overlap);
    const right = Math.min(width, (col + 1) * tileSize + overlap);
    const bottom = Math.min(height, (row + 1) * tileSize + overlap);
    return sharp(source, { raw: { width, height, channels: 3 } })
      .extract({ left, top, width: right - left, height: bottom - top }).png().toBuffer();
  });
  assert.deepEqual(patch.rgb, source);
});

async function overlayPixels(overlay) {
  const data = await sharp(overlay.png).raw().toBuffer();
  return (x, y) => {
    const left = x - overlay.x;
    const top = y - overlay.y;
    if (left < 0 || top < 0 || left >= overlay.width || top >= overlay.height) return [0, 0, 0, 0];
    const index = (top * overlay.width + left) * 4;
    return data.subarray(index, index + 4);
  };
}

test('radius, spike intensity, and glow control different parts of the overlay', async () => {
  const width = 384;
  const height = 384;
  const center = 192;
  const angle = 17 * Math.PI / 180;
  const rgb = Buffer.alloc(width * height * 3);
  const spikeFree = new Float32Array(width * height);
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const x = col - center;
      const y = row - center;
      const radialDistance = Math.hypot(x, y);
      const rayDistance = Math.min(
        Math.abs(y * Math.cos(angle) - x * Math.sin(angle)),
        Math.abs(x * Math.cos(angle) + y * Math.sin(angle)),
      );
      const star = 255 * Math.exp(-(radialDistance ** 2) / 125);
      const halo = 55 * Math.exp(-(radialDistance ** 2) / 3800);
      const spike = radialDistance < 154 ? 144 * Math.exp(-(rayDistance ** 2) / 5 - radialDistance / 135) : 0;
      const companion = 118 * Math.exp(-((x - 70) ** 2 + (y + 42) ** 2) / 22);
      const along = x * Math.cos(angle) + y * Math.sin(angle);
      const across = y * Math.cos(angle) - x * Math.sin(angle);
      const galaxy = 105 * Math.exp(-((along - 112) ** 2 / 65 + across ** 2 / 10));
      const pixel = row * width + col;
      spikeFree[pixel] = 10 + star + halo + companion + galaxy;
      const value = Math.min(255, spikeFree[pixel] + spike);
      rgb.fill(value, (row * width + col) * 3, (row * width + col) * 3 + 3);
    }
  }
  const patch = { x: 0, y: 0, width, height, rgb };
  const original = Buffer.from(rgb);
  const point = { x: center, y: center };
  const long = prepareSpikeReduction(patch, point, 150);
  const short = prepareSpikeReduction(patch, point, 60);
  assert.ok(long && short);
  const rgba = await overlayPixels(await renderSpikeReduction(long, 1, 0));
  const shortRgba = await overlayPixels(await renderSpikeReduction(short, 1, 0));
  const weakRgba = await overlayPixels(await renderSpikeReduction(long, 0.4, 0));
  const glowRgba = await overlayPixels(await renderSpikeReduction(long, 0, 0.7));
  const compactCore = await overlayPixels(await renderSpikeReduction(long, 0, 1, 4));
  const protectedCore = await overlayPixels(await renderSpikeReduction(long, 0, 1, 40));
  const rayX = Math.round(center + 78 * Math.cos(angle));
  const rayY = Math.round(center + 78 * Math.sin(angle));
  const [replacement, , , opacity] = rgba(rayX, rayY);
  const originalRay = original[(rayY * width + rayX) * 3];
  const blended = originalRay + (replacement - originalRay) * opacity / 255;
  assert.ok(blended < originalRay * 0.6);
  const crossingX = Math.round(center + 112 * Math.cos(angle));
  const crossingY = Math.round(center + 112 * Math.sin(angle));
  const [crossingFill, , , crossingAlpha] = rgba(crossingX, crossingY);
  const crossing = crossingY * width + crossingX;
  const crossingBefore = original[crossing * 3];
  const crossingAfter = crossingBefore + (crossingFill - crossingBefore) * crossingAlpha / 255;
  assert.ok(crossingBefore > spikeFree[crossing] + 35);
  assert.ok(Math.abs(crossingAfter - spikeFree[crossing]) < 18, 'subtraction preserves the crossing galaxy peak');
  assert.equal(shortRgba(rayX, rayY)[3], 0);
  assert.ok(weakRgba(rayX, rayY)[3] < opacity);
  assert.equal(rgba(center + 32, center - 26)[3], 0);
  assert.ok(glowRgba(center + 32, center - 26)[3] > 60);
  assert.equal(glowRgba(center, center)[3], 0);
  assert.ok(compactCore(center + 15, center - 13)[3] > 200);
  assert.equal(protectedCore(center + 15, center - 13)[3], 0);
  assert.equal(compactCore(center, center)[3], 0);
  assert.equal(rgba(center, center)[3], 0);
  assert.equal(rgba(center + 70, center - 42)[3], 0);
  assert.deepEqual(patch.rgb, original);
  assert.equal(await renderSpikeReduction(long, 0, 0), null);
  assert.equal(prepareSpikeReduction({ ...patch, rgb: Buffer.alloc(rgb.length, 50) }, point), null);
});
