import { join } from 'node:path';
import { boxes, imageTiles, luminanceTile, median, selectRegions } from './scan-tiles.js';

function difference(later, earlier) {
  const sampleStride = 41;
  const lateSamples = [];
  const earlySamples = [];
  for (let i = 0; i < later.length; i += sampleStride) {
    lateSamples.push(later[i]);
    earlySamples.push(earlier[i]);
  }
  const lateSky = median(lateSamples);
  const earlySky = median(earlySamples);
  const ratios = [];
  for (let i = 0; i < later.length; i += sampleStride) {
    if (earlier[i] > earlySky + 12 && earlier[i] < 210 && later[i] < 220) {
      ratios.push((later[i] - lateSky) / (earlier[i] - earlySky));
    }
  }
  const gain = ratios.length >= 10 ? Math.max(0.5, Math.min(2, median(ratios))) : 1;
  const residual = Float32Array.from(later, (value, index) => value - lateSky - gain * (earlier[index] - earlySky));
  const sample = [];
  for (let i = 0; i < residual.length; i += sampleStride) sample.push(residual[i]);
  const offset = median(sample);
  const noise = 1.4826 * median(sample.map(value => Math.abs(value - offset)));
  for (let i = 0; i < residual.length; i++) residual[i] -= offset;
  return { residual, noise: Math.max(1.5, noise) };
}

function pointSource(residual, index, width, floor) {
  let positive = 0;
  let negative = 0;
  let core = 0;
  let count = 0;
  let xx = 0;
  let yy = 0;
  let xy = 0;
  const peak = residual[index];
  for (let y = -8; y <= 8; y++) {
    for (let x = -8; x <= 8; x++) {
      const offset = y * width + x;
      const value = residual[index + offset];
      const distance = x * x + y * y;
      if (distance <= 9 && (value > peak || (value === peak && offset < 0))) return null;
      if (distance > 64) continue;
      negative += Math.max(0, -value - floor);
      if (value <= floor) continue;
      const flux = value - floor;
      positive += flux;
      if (distance <= 16) {
        core += flux;
        count++;
        xx += flux * x * x;
        yy += flux * y * y;
        xy += flux * x * y;
      }
    }
  }
  const trace = xx + yy;
  const ellipticity = trace > 0 ? Math.hypot(xx - yy, 2 * xy) / trace : 1;
  // Registration errors generally leave a nearby negative lobe. Broad changes and single pixels have different profiles.
  if (count < 5 || negative > positive * 0.30 || core < positive * 0.60 || ellipticity > 0.50) return null;
  return Math.max(10, Math.min(25, 5 * Math.sqrt(trace / core)));
}

async function compareTile(tile, reference) {
  const [later, earlier] = await Promise.all([
    luminanceTile(tile.file),
    luminanceTile(join(reference.path, tile.level, tile.name)),
  ]);
  const { residual, noise } = difference(later.values, earlier.values);
  const { width, height } = later;
  const endX = Math.min(tile.left + tile.tileSize, width - 8);
  const endY = Math.min(tile.top + tile.tileSize, height - 8);
  const candidates = [];
  for (let y = Math.max(8, tile.top); y < endY; y++) {
    for (let x = Math.max(8, tile.left); x < endX; x++) {
      const index = y * width + x;
      if (residual[index] < Math.max(10, 6 * noise) || earlier.values[index] >= 235) continue;
      const radius = pointSource(residual, index, width, Math.max(3 * noise, residual[index] * 0.10));
      if (!radius) continue;
      candidates.push({
        x: x + tile.x, y: y + tile.y, radius, score: residual[index] / noise,
        detail: 'Point-like brightening between epochs',
      });
    }
  }
  return candidates;
}

export async function supernovaCandidates(later, earlier) {
  if (later.width !== earlier.width || later.height !== earlier.height) {
    throw new Error('Both JPEGs must have the same pixel dimensions and be aligned to the same sky.');
  }
  const candidates = [];
  for await (const tile of imageTiles(later, [1])) {
    candidates.push(...await compareTile(tile, earlier));
  }
  return boxes(selectRegions(candidates, 60, (a, b) => Math.max(a.radius, b.radius)), later, 'transient');
}
