import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findDiffraction, indexDiffraction } from './diffraction.js';

const side = 192;
const center = side / 2;
const rayAngle = 17 * Math.PI / 180;

function simulatedSource(withSpikes, peak = 255, spikeReach = 74) {
  return Float32Array.from({ length: side * side }, (_, index) => {
    const x = index % side - center;
    const y = Math.floor(index / side) - center;
    const radius = Math.hypot(x, y);
    const angle = Math.atan2(y, x);
    const rayDistance = Math.abs(Math.sin(2 * (angle - rayAngle))) * radius;
    const spikes = withSpikes && radius < spikeReach ? 145 * Math.exp(-(rayDistance ** 2) / 10) : 0;
    return Math.min(peak, 10 + 255 * Math.exp(-(radius ** 2) / 120) + spikes);
  });
}

test('masks a spiked star’s halo and traced rays while retaining adjacent sky', () => {
  const star = findDiffraction(simulatedSource(true), side, side, center, center);
  assert.ok(star);
  const isDiffracted = indexDiffraction([{ ...star, scale: 1 }], 512);
  assert.equal(isDiffracted(center, center, false), true);
  assert.equal(isDiffracted(center + 46 * Math.cos(rayAngle), center + 46 * Math.sin(rayAngle)), true);
  assert.equal(isDiffracted(center + 45, center + 36), false);
});

test('a saturated core alone does not trigger the mask', () => {
  assert.equal(findDiffraction(simulatedSource(false), side, side, center, center), null);
});

test('detects short paired rays around a star below the old saturation threshold', () => {
  const star = findDiffraction(simulatedSource(true, 232, 24), side, side, center, center);
  assert.ok(star);
  assert.equal(findDiffraction(simulatedSource(false, 232), side, side, center, center), null);
});

test('isolated objects farther from a bright core do not form rays', () => {
  const image = simulatedSource(false, 232);
  for (const radius of [28, 36, 48]) {
    for (let axis = 0; axis < 4; axis++) {
      const angle = rayAngle + axis * Math.PI / 2;
      const x = Math.round(center + radius * Math.cos(angle));
      const y = Math.round(center + radius * Math.sin(angle));
      for (let offsetY = -1; offsetY <= 1; offsetY++) {
        for (let offsetX = -1; offsetX <= 1; offsetX++) {
          image[(y + offsetY) * side + x + offsetX] = 170;
        }
      }
    }
  }
  assert.equal(findDiffraction(image, side, side, center, center), null);
});
