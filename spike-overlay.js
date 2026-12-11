import sharp from 'sharp';
import { brightCore, findDiffraction } from './diffraction.js';

const defaultPatchRadius = 600;
const patchMargin = 28;
const radians = Math.PI / 180;

export async function extractSpikePatch(image, point, readTile, { radius = defaultPatchRadius, scale = 1 } = {}) {
  const centerX = Math.floor(point.x / scale);
  const centerY = Math.floor(point.y / scale);
  const x = Math.max(0, centerX - radius);
  const y = Math.max(0, centerY - radius);
  const width = Math.min(Math.ceil(image.width / scale), centerX + radius + 1) - x;
  const height = Math.min(Math.ceil(image.height / scale), centerY + radius + 1) - y;
  return extractTileRegion(image, { x, y, width, height }, readTile, scale);
}

export async function extractTileRegion(image, { x, y, width, height }, readTile, scale = 1) {
  const { tileSize, overlap } = image;
  const level = Math.ceil(Math.log2(Math.max(image.width, image.height))) - Math.log2(scale);
  const rgb = Buffer.alloc(width * height * 3);
  const locations = [];
  for (let row = Math.floor(y / tileSize); row <= Math.floor((y + height - 1) / tileSize); row++) {
    for (let col = Math.floor(x / tileSize); col <= Math.floor((x + width - 1) / tileSize); col++) {
      locations.push({ col, row });
    }
  }

  for (let start = 0; start < locations.length; start += 6) {
    await Promise.all(locations.slice(start, start + 6).map(async ({ col, row }) => {
      const input = await readTile(level, col, row);
      const { data, info } = await sharp(input).flatten({ background: '#000' })
        .toColourspace('srgb').removeAlpha().raw().toBuffer({ resolveWithObject: true });
      // Each core tile owns its pixels. Adjacent files also carry Deep Zoom padding.
      const tileX = col * tileSize;
      const tileY = row * tileSize;
      const left = Math.max(x, tileX);
      const top = Math.max(y, tileY);
      const right = Math.min(x + width, tileX + tileSize);
      const bottom = Math.min(y + height, tileY + tileSize);
      const originX = tileX - (col ? overlap : 0);
      const originY = tileY - (row ? overlap : 0);
      if (right - originX > info.width || bottom - originY > info.height) {
        throw new Error('An image tile is smaller than expected.');
      }
      for (let py = top; py < bottom; py++) {
        const dest = ((py - y) * width + left - x) * 3;
        const from = ((py - originY) * info.width + left - originX) * 3;
        data.copy(rgb, dest, from, from + (right - left) * 3);
      }
    }));
  }
  return { x, y, width, height, rgb, scale };
}

function luminance(rgb) {
  return Float32Array.from({ length: rgb.length / 3 }, (_, index) => {
    const offset = index * 3;
    return (rgb[offset] + rgb[offset + 1] + rgb[offset + 2]) / 3;
  });
}

function brightestNear(values, width, height, x, y, radius) {
  let result;
  let best = -Infinity;
  for (let py = Math.max(0, y - radius); py <= Math.min(height - 1, y + radius); py++) {
    for (let px = Math.max(0, x - radius); px <= Math.min(width - 1, x + radius); px++) {
      const distance = Math.hypot(px - x, py - y);
      if (distance > radius) continue;
      const value = values[py * width + px] - distance * 0.18;
      if (value > best) {
        best = value;
        result = { x: px, y: py };
      }
    }
  }
  return result;
}

function reducedLuminance(values, width, height, scale) {
  if (scale === 1) return { values, width, height };
  const cols = Math.floor(width / scale);
  const rows = Math.floor(height / scale);
  const reduced = new Float32Array(cols * rows);
  for (let y = 0; y < rows * scale; y++) {
    for (let x = 0; x < cols * scale; x++) {
      reduced[Math.floor(y / scale) * cols + Math.floor(x / scale)] += values[y * width + x] / scale ** 2;
    }
  }
  return { values: reduced, width: cols, height: rows };
}

function locateSpikes(values, width, height, target) {
  const peak = brightestNear(values, width, height, target.x, target.y, 25);
  const proposals = [];
  for (const scale of [1, 2, 4, 8]) {
    const level = reducedLuminance(values, width, height, scale);
    const seed = brightestNear(level.values, level.width, level.height,
      Math.floor(peak.x / scale), Math.floor(peak.y / scale), 2);
    if (!seed) continue;
    const star = findDiffraction(level.values, level.width, level.height, seed.x, seed.y);
    if (!star) continue;
    const center = { x: (star.x + 0.5) * scale - 0.5, y: (star.y + 0.5) * scale - 0.5 };
    proposals.push(...star.rays.map(ray => ({
      ...center, angle: Math.atan2(ray.dy, ray.dx), reach: ray.length * scale, scale,
    })));
  }
  return proposals.sort((first, second) => second.reach - first.reach);
}

function sample(values, width, x, y) {
  const col = Math.floor(x);
  const row = Math.floor(y);
  const remX = x - col;
  const remY = y - row;
  const index = row * width + col;
  const bottom = index + width;
  return (1 - remY) * ((1 - remX) * values[index] + remX * values[index + 1])
    + remY * ((1 - remX) * values[bottom] + remX * values[bottom + 1]);
}

function stripeWidth(distance, scale) {
  return Math.min(16, Math.max(2, 1.25 * scale + distance * 0.021));
}

function measureRidge(values, width, height, ray, distance) {
  const x = ray.x + distance * ray.dx;
  const y = ray.y + distance * ray.dy;
  const flank = stripeWidth(distance, ray.scale) + 2;
  if (x < flank + 1 || y < flank + 1 || x >= width - flank - 2 || y >= height - flank - 2) return 0;
  const here = sample(values, width, x, y);
  const left = sample(values, width, x - ray.dy * flank, y + ray.dx * flank);
  const right = sample(values, width, x + ray.dy * flank, y - ray.dx * flank);
  return here - (left + right) / 2;
}

function traceRay(values, width, height, proposal, reach) {
  const start = Math.max(6, proposal.scale * 3);
  const fitReach = Math.min(reach, Math.max(80, proposal.reach * 1.75));
  let traced;
  let bestScore = 0;
  function fitAngles(center, spread, step) {
    for (let offset = -spread; offset <= spread + step * 0.1; offset += step) {
      const angle = center + offset * radians;
      const ray = { ...proposal, angle, dx: Math.cos(angle), dy: Math.sin(angle), start };
      let score = 0;
      for (let distance = start + 4; distance <= fitReach; distance += 5) {
        const contrast = measureRidge(values, width, height, ray, distance);
        score += Math.max(-12, Math.min(30, contrast)) * (1 + distance / fitReach);
      }
      if (score > bestScore) {
        bestScore = score;
        traced = ray;
      }
    }
  }
  fitAngles(proposal.angle, 5, 0.4);
  if (!traced) return null;
  fitAngles(traced.angle, 0.6, 0.1);

  let end = start;
  for (let distance = start; distance <= reach; distance += 4) {
    const maxGap = Math.max(18, proposal.scale * 5, Math.min(60, distance * 0.1));
    if (measureRidge(values, width, height, traced, distance) >= 3.5) end = distance;
    if (distance - end > maxGap) break;
  }
  return end >= start + 10 ? { ...traced, end } : null;
}

const rayStep = 4;
const rayHalfBins = 14;
const rayBins = 2 * rayHalfBins + 1;

function rayCrossSection(values, width, height, ray, distance) {
  const x = ray.x + distance * ray.dx;
  const y = ray.y + distance * ray.dy;
  const radius = stripeWidth(distance, ray.scale);
  const flank = radius + 4;
  if (x < flank + 1 || y < flank + 1 || x >= width - flank - 2 || y >= height - flank - 2) return null;
  const at = across => sample(values, width, x - across * ray.dy, y + across * ray.dx);
  const left = percentile([-1, 0, 1].map(offset => at(-flank + offset)));
  const right = percentile([-1, 0, 1].map(offset => at(flank + offset)));
  return Float32Array.from({ length: rayBins }, (_, bin) => {
    const across = (bin / rayHalfBins - 1) * radius;
    const weight = (across + flank) / (2 * flank);
    return Math.max(0, at(across) - (left * (1 - weight) + right * weight));
  });
}

function rayProfile(values, width, height, ray) {
  const rows = [];
  for (let distance = ray.start; distance <= ray.end; distance += rayStep) {
    rows.push(rayCrossSection(values, width, height, ray, distance));
  }
  return rows.map((row, index) => {
    if (!row) return null;
    const distance = ray.start + index * rayStep;
    const halfWindow = Math.round(Math.min(56, Math.max(20, distance * 0.13)) / rayStep);
    const neighbors = rows.slice(Math.max(0, index - halfWindow), index + halfWindow + 1).filter(Boolean);
    // A smooth low quantile along the ray rejects compact objects encountered along it.
    return Float32Array.from({ length: rayBins }, (_, bin) => percentile(neighbors.map(sample => sample[bin]), 0.4));
  });
}

function paintRay(values, width, height, spikes, ray) {
  const profile = rayProfile(values, width, height, ray);
  const x0 = ray.x + ray.start * ray.dx;
  const y0 = ray.y + ray.start * ray.dy;
  const x1 = ray.x + ray.end * ray.dx;
  const y1 = ray.y + ray.end * ray.dy;
  const minX = Math.max(patchMargin, Math.floor(Math.min(x0, x1) - patchMargin));
  const minY = Math.max(patchMargin, Math.floor(Math.min(y0, y1) - patchMargin));
  const maxX = Math.min(width - patchMargin, Math.ceil(Math.max(x0, x1) + patchMargin));
  const maxY = Math.min(height - patchMargin, Math.ceil(Math.max(y0, y1) + patchMargin));
  const endFade = Math.max(12, Math.min(72, (ray.end - ray.start) * 0.13));

  for (let y = minY; y < maxY; y++) {
    for (let x = minX; x < maxX; x++) {
      const dx = x - ray.x;
      const dy = y - ray.y;
      const along = dx * ray.dx + dy * ray.dy;
      if (along < ray.start || along > ray.end) continue;
      const across = dy * ray.dx - dx * ray.dy;
      const normalized = across / stripeWidth(along, ray.scale);
      if (Math.abs(normalized) >= 1) continue;
      const row = (along - ray.start) / rayStep;
      const baseRow = Math.floor(row);
      const near = profile[baseRow];
      const far = profile[baseRow + 1] ?? near;
      if (!near || !far) continue;
      const column = (normalized + 1) * rayHalfBins;
      const baseCol = Math.min(rayBins - 2, Math.floor(column));
      const partCol = column - baseCol;
      const partRow = row - baseRow;
      const nearSignal = near[baseCol] * (1 - partCol) + near[baseCol + 1] * partCol;
      const farSignal = far[baseCol] * (1 - partCol) + far[baseCol + 1] * partCol;

      const sides = Math.min(1, (1 - Math.abs(normalized)) * 5);
      const ends = Math.min(1, (along - ray.start) / 8, (ray.end - along) / endFade);
      const edge = Math.min(1, (Math.min(x, y, width - 1 - x, height - 1 - y) - patchMargin) / 38);
      const brightness = (nearSignal * (1 - partRow) + farSignal * partRow) * sides * ends * edge;
      const pixel = y * width + x;
      spikes[pixel] = Math.max(spikes[pixel], brightness);
    }
  }
}

function paintedBounds(overlay, width, height) {
  let left = width;
  let right = -1;
  let top = height;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!overlay[(y * width + x) * 4 + 3]) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = y;
    }
  }
  if (right < left) return null;
  return { left, top, width: right - left + 1, height: bottom - top + 1 };
}

const glowStep = 6;
const glowDirections = Array.from({ length: 36 }, (_, index) => {
  const angle = index * Math.PI / 18;
  return { dx: Math.cos(angle), dy: Math.sin(angle) };
});

function percentile(values, fraction = 0.5) {
  values.sort((first, second) => first - second);
  return values[Math.floor((values.length - 1) * fraction)];
}

function measureGlow(values, width, height, center, reach) {
  const rings = [];
  for (let radius = 0; radius <= reach + glowStep; radius += glowStep) {
    const ring = [];
    for (const direction of glowDirections) {
      const x = center.x + direction.dx * radius;
      const y = center.y + direction.dy * radius;
      if (x >= 0 && y >= 0 && x < width - 1 && y < height - 1) {
        ring.push(sample(values, width, x, y));
      }
    }
    if (ring.length < 12) break;
    rings.push(percentile(ring, 0.38));
  }
  if (rings.length < 6) return null;

  const sky = percentile(rings.slice(Math.floor(rings.length * 0.75)));
  // The lower percentile limits how much nearby galaxies inflate the halo estimate.
  const profile = rings.map((value, i) => i > 0 && i < rings.length - 1
    ? percentile([rings[i - 1], value, rings[i + 1]]) : value);
  for (let i = 1; i < profile.length; i++) profile[i] = Math.min(profile[i], profile[i - 1]);
  return { profile, sky, distance: Math.min(reach, (profile.length - 1) * glowStep) };
}

export function prepareSpikeReduction(patch, point, reach = defaultPatchRadius) {
  const { width, height, rgb, scale = 1 } = patch;
  if (width < 80 || height < 80) return null;
  const values = luminance(rgb);
  const proposals = locateSpikes(values, width, height, {
    x: Math.floor(point.x / scale) - patch.x, y: Math.floor(point.y / scale) - patch.y,
  });
  const rays = [];
  for (const proposal of proposals) {
    if (rays.some(ray => Math.cos(ray.angle - proposal.angle) > Math.cos(10 * radians))) continue;
    const ray = traceRay(values, width, height, proposal, reach);
    if (ray) rays.push(ray);
  }
  if (!rays.length) return null;
  const spikes = new Float32Array(width * height);
  for (const ray of rays) paintRay(values, width, height, spikes, ray);
  const rayCenter = rays[0];
  const peak = brightestNear(values, width, height, Math.round(rayCenter.x), Math.round(rayCenter.y), 6);
  const center = brightCore(values, width, height, peak.x, peak.y) ?? peak;
  return { patch, values, spikes, center, glow: measureGlow(values, width, height, center, reach) };
}

function glowSignal(model, x, y, core, coreFeather) {
  const { patch: { width, height }, center, glow } = model;
  const distance = Math.hypot(x - center.x, y - center.y);
  if (distance <= core || distance >= glow.distance) return 0;
  const edge = Math.min(x, y, width - x - 1, height - y - 1);
  const coreBlend = Math.min(1, (distance - core) / coreFeather);
  const feather = coreBlend ** 2 * (3 - 2 * coreBlend) * Math.min(1, (glow.distance - distance) / 65, edge / 38);
  const index = distance / glowStep;
  const left = Math.floor(index);
  const fraction = index - left;
  const local = glow.profile[left] * (1 - fraction) + glow.profile[left + 1] * fraction;
  const excess = Math.max(0, local - glow.sky - 2);
  return feather * excess;
}

export async function renderSpikeReduction(model, intensity, glowStrength, coreRadius = 16) {
  const { patch, values, spikes, glow } = model;
  const { width, height, scale = 1 } = patch;
  const overlay = Buffer.alloc(width * height * 4);
  const applyGlow = glowStrength > 0 && glow;
  const sky = Math.round(glow?.sky ?? 0);
  const core = coreRadius / scale;
  const coreFeather = Math.max(3, Math.min(12, coreRadius * 0.4)) / scale;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixel = y * width + x;
      if (values[pixel] <= sky) continue;
      const halo = applyGlow ? glowSignal(model, x, y, core, coreFeather) * glowStrength : 0;
      const subtract = halo + spikes[pixel] * intensity;
      if (subtract < 0.5) continue;
      // Darken the registered source pixels by the modeled light. There are no copied image pixels.
      const alpha = Math.round(255 * Math.min(0.98, subtract / Math.max(4, values[pixel] - sky)));
      if (alpha === 0) continue;
      const index = pixel * 4;
      overlay.fill(sky, index, index + 3);
      overlay[index + 3] = alpha;
    }
  }
  const crop = paintedBounds(overlay, width, height);
  if (!crop) return null;
  const png = await sharp(overlay, { raw: { width, height, channels: 4 } }).extract(crop).png().toBuffer();
  return { x: patch.x + crop.left, y: patch.y + crop.top, width: crop.width, height: crop.height, png };
}
