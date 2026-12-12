const radii = [8, 12, 16, 21, 28, 36, 48, 58];
const directions = Array.from({ length: 180 }, (_, index) => {
  const angle = index * Math.PI / 90;
  return { dx: Math.cos(angle), dy: Math.sin(angle) };
});
const halfTurn = directions.length / 2;
const maxFlankWidth = 4;
export const diffractionPeak = 216;

function luminanceAt(luminance, stride, x, y) {
  const left = Math.floor(x);
  const top = Math.floor(y);
  const fx = x - left;
  const fy = y - top;
  const index = top * stride + left;
  const upper = luminance[index] * (1 - fx) + luminance[index + 1] * fx;
  const lower = luminance[index + stride] * (1 - fx) + luminance[index + stride + 1] * fx;
  return upper * (1 - fy) + lower * fy;
}

export function brightCore(luminance, width, height, x, y) {
  const cutoff = luminance[y * width + x] - 11;
  let weight = 0;
  let sumX = 0;
  let sumY = 0;
  for (let iy = Math.max(0, y - 10); iy <= Math.min(height - 1, y + 10); iy++) {
    for (let ix = Math.max(0, x - 10); ix <= Math.min(width - 1, x + 10); ix++) {
      const brightness = Math.max(0, luminance[iy * width + ix] - cutoff);
      sumX += ix * brightness;
      sumY += iy * brightness;
      weight += brightness;
    }
  }
  return weight ? { x: sumX / weight, y: sumY / weight } : null;
}

function ringProfile(luminance, width, x, y, radius) {
  const flankWidth = Math.min(maxFlankWidth, radius * 0.22);
  const profile = directions.map(({ dx, dy }) => {
    const rx = x + radius * dx;
    const ry = y + radius * dy;
    const value = luminanceAt(luminance, width, rx, ry);
    const before = luminanceAt(luminance, width, rx - flankWidth * dy, ry + flankWidth * dx);
    const after = luminanceAt(luminance, width, rx + flankWidth * dy, ry - flankWidth * dx);
    return { value, ridge: value - (before + after) / 2 };
  });
  const values = profile.map(sample => sample.value).sort((first, second) => first - second);
  const background = (values[halfTurn - 1] + values[halfTurn]) / 2;
  const ridges = profile.map(({ value, ridge }) => value >= background + 6 ? Math.max(0, ridge) : 0);
  return { radius, background, ridges };
}

function rayTraces(profiles, latestStart) {
  return directions.map((direction, index) => {
    let count = 0;
    let length = 0;
    let strength = 0;
    let lastMatch = -1;
    for (const [ringIndex, { radius, ridges }] of profiles.entries()) {
      if (count === 0 ? radius > latestStart : ringIndex - lastMatch > 2) break;
      // Allow for the angular uncertainty of a ray measured only a few pixels from the core.
      let ridge = 0;
      for (let delta = -2; delta <= 2; delta++) {
        const bin = (index + directions.length + delta) % directions.length;
        ridge = Math.max(ridge, ridges[bin]);
      }
      if (ridge < 8) continue;
      count++;
      length = radius;
      strength += ridge;
      lastMatch = ringIndex;
    }
    return count >= 3 ? { ...direction, length, strength } : null;
  });
}

export function findDiffraction(luminance, width, height, seedX, seedY) {
  const peak = luminance[seedY * width + seedX];
  if (peak < diffractionPeak) return null;
  // A peak below saturation still gives a usable center for compact spikes.
  const core = peak >= 245 ? brightCore(luminance, width, height, seedX, seedY) : { x: seedX, y: seedY };
  if (!core) return null;
  const { x, y } = core;
  const edge = Math.min(x, y, width - 1 - x, height - 1 - y);
  const rings = radii.filter(radius => radius + maxFlankWidth < edge)
    .map(radius => ringProfile(luminance, width, x, y, radius));
  if (rings.length < 3) return null;

  // The inner part of a bright, extended halo can obscure otherwise connected rays.
  const latestStart = rings[2].background >= 140 ? 28 : 12;
  const traces = rayTraces(rings, latestStart);
  const axes = [];
  for (let index = 0; index < halfTurn; index++) {
    const forward = traces[index];
    const reverse = traces[index + halfTurn];
    if (forward && reverse) axes.push({ index, forward, reverse, strength: Math.min(forward.strength, reverse.strength) });
  }
  axes.sort((first, second) => second.strength - first.strength);
  const independent = [];
  for (const axis of axes) {
    if (independent.some(other => {
      const separation = Math.abs(axis.index - other.index);
      return Math.min(separation, halfTurn - separation) < 7;
    })) continue;
    independent.push(axis);
  }
  // An isolated bright spot or one chance alignment does not establish diffraction.
  if (independent.length < 2) return null;
  const rays = independent.flatMap(({ forward, reverse }) => [forward, reverse]);
  const haloRadius = rings.findLast(ring => ring.background >= 62)?.radius ?? radii[0];
  return { x, y, rays, haloRadius };
}

export function indexDiffraction(stars, blockSize) {
  const blocks = new Map();
  for (const star of stars) {
    const reach = Math.max(star.haloRadius, ...star.rays.map(ray => ray.length)) + 4 * star.scale;
    const left = Math.floor((star.x - reach) / blockSize);
    const right = Math.floor((star.x + reach) / blockSize);
    const top = Math.floor((star.y - reach) / blockSize);
    const bottom = Math.floor((star.y + reach) / blockSize);
    for (let row = top; row <= bottom; row++) {
      for (let column = left; column <= right; column++) {
        const key = `${column},${row}`;
        if (!blocks.has(key)) blocks.set(key, []);
        blocks.get(key).push(star);
      }
    }
  }

  return function isDiffracted(x, y, includeRays = true) {
    const key = `${Math.floor(x / blockSize)},${Math.floor(y / blockSize)}`;
    return blocks.get(key)?.some(star => {
      const dx = x - star.x;
      const dy = y - star.y;
      if (Math.hypot(dx, dy) <= star.haloRadius) return true;
      return includeRays && star.rays.some(ray => {
        const along = dx * ray.dx + dy * ray.dy;
        const across = dx * ray.dy - dy * ray.dx;
        return along > 0 && along <= ray.length && Math.abs(across) <= 3 * star.scale;
      });
    }) ?? false;
  };
}
