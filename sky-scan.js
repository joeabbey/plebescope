import { diffractionPeak, findDiffraction, indexDiffraction } from './diffraction.js';
import { boxes, imageTiles, luminanceTile, median, selectRegions } from './scan-tiles.js';

const ringRadii = [5, 8, 12, 17, 24, 34];
const sampleAngles = Array.from({ length: 24 }, (_, index) => Math.PI * index / 12);
const resultLimit = 60;

function ringOffsets(width, radius) {
  return sampleAngles.map(angle => Math.round(radius * Math.sin(angle)) * width + Math.round(radius * Math.cos(angle)));
}

function smooth(values, width, height) {
  const smoothed = new Float32Array(values.length);
  for (let y = 1; y + 1 < height; y++) {
    for (let x = 1; x + 1 < width; x++) {
      const i = y * width + x;
      smoothed[i] = (values[i - width - 1] + values[i - width] + values[i - width + 1]
        + values[i - 1] + values[i] + values[i + 1]
        + values[i + width - 1] + values[i + width] + values[i + width + 1]) / 9;
    }
  }
  return smoothed;
}

function peakAt(values, index, width, radius) {
  const value = values[index];
  for (let y = -radius; y <= radius; y++) {
    for (let x = -radius; x <= radius; x++) {
      const offset = y * width + x;
      const neighbor = values[index + offset];
      if (neighbor > value || (neighbor === value && offset < 0)) return false;
    }
  }
  return true;
}

function rawPeak(values, x, y, width) {
  let bestX = x;
  let bestY = y;
  for (let row = y - 2; row <= y + 2; row++) {
    for (let col = x - 2; col <= x + 2; col++) {
      if (values[row * width + col] > values[bestY * width + bestX]) {
        bestX = col;
        bestY = row;
      }
    }
  }
  return [bestX, bestY];
}

function shape(values, center, rings, contrast, sky) {
  let extent;
  let signal;
  for (const [index, offsets] of rings.entries()) {
    const flux = offsets.map(offset => Math.max(0, values[center + offset] - sky));
    const typical = median([...flux]);
    if (typical < Math.max(2.5, contrast * 0.13)) break;
    extent = ringRadii[index];
    signal = flux;
  }
  if (!extent) return null;
  // Compare opposite points on the source outline to estimate disrupted light.
  let imbalance = 0;
  let brightness = 0;
  for (let angle = 0; angle < signal.length / 2; angle++) {
    const opposite = signal[angle + signal.length / 2];
    imbalance += Math.abs(signal[angle] - opposite);
    brightness += signal[angle] + opposite;
  }
  return { radius: extent, asymmetry: imbalance / brightness, signal };
}

async function tileSources(tile) {
  const { values, width, height } = await luminanceTile(tile.file);
  const sources = [];
  const stars = [];
  const smoothed = smooth(values, width, height);
  const rings = ringRadii.map(radius => ringOffsets(width, radius));
  const skyOffsets = ringOffsets(width, 42);
  const endX = Math.min(tile.left + tile.tileSize, width - 43);
  const endY = Math.min(tile.top + tile.tileSize, height - 43);
  for (let y = Math.max(tile.top, 43); y < endY; y++) {
    for (let x = Math.max(tile.left, 43); x < endX; x++) {
      const i = y * width + x;
      if (smoothed[i] < 20 || !peakAt(smoothed, i, width, 3)) continue;
      const cx = (x + tile.x) * tile.scale;
      const cy = (y + tile.y) * tile.scale;
      const [px, py] = rawPeak(values, x, y, width);
      if (values[py * width + px] >= diffractionPeak) {
        const star = findDiffraction(values, width, height, px, py);
        if (star) {
          stars.push({
            x: (star.x + tile.x) * tile.scale, y: (star.y + tile.y) * tile.scale,
            scale: tile.scale, haloRadius: star.haloRadius * tile.scale,
            rays: star.rays.map(ray => ({ ...ray, length: ray.length * tile.scale })),
          });
          continue;
        }
      }
      const sky = median(skyOffsets.map(offset => smoothed[i + offset]));
      const contrast = smoothed[i] - sky;
      if (contrast < 12) continue;
      const profile = shape(smoothed, i, rings, contrast, sky);
      if (!profile) continue;
      sources.push({
        ...profile, radius: profile.radius * tile.scale, x: cx, y: cy,
        score: contrast * Math.sqrt(profile.radius),
      });
    }
  }
  return { sources, stars };
}

function grid(points, size) {
  const cells = new Map();
  for (const p of points) {
    const key = `${Math.floor(p.x / size)},${Math.floor(p.y / size)}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(p);
  }
  return (x, y, radius) => {
    const result = [];
    for (let row = Math.floor((y - radius) / size); row <= Math.floor((y + radius) / size); row++) {
      for (let col = Math.floor((x - radius) / size); col <= Math.floor((x + radius) / size); col++) {
        for (const p of cells.get(`${col},${row}`) ?? []) {
          const distance = Math.hypot(p.x - x, p.y - y);
          if (distance <= radius) result.push({ p, distance });
        }
      }
    }
    return result;
  };
}

export async function galaxyCatalogue(image) {
  const shortest = Math.min(image.width, image.height);
  const scales = [1, 4, 16].filter((scale, index) => !index || shortest / scale >= 192);
  const sources = [];
  const stars = [];
  for await (const tile of imageTiles(image, scales)) {
    const matches = await tileSources(tile);
    sources.push(...matches.sources);
    stars.push(...matches.stars);
  }
  const isDiffracted = indexDiffraction(stars, image.tileSize);
  const retained = [];
  // Keep a finer-scale detection when multiple pyramid levels resolve the same nucleus.
  const cells = new Map();
  const cellSize = 16;
  sources.sort((a, b) => a.radius - b.radius || b.score - a.score);
  for (const source of sources) {
    if (isDiffracted(source.x, source.y)) continue;
    const col = Math.floor(source.x / cellSize);
    const row = Math.floor(source.y / cellSize);
    const matchRadius = Math.max(4, source.radius * 0.55);
    const range = Math.ceil(matchRadius / cellSize);
    let duplicate = false;
    for (let y = row - range; y <= row + range && !duplicate; y++) {
      for (let x = col - range; x <= col + range && !duplicate; x++) {
        duplicate = cells.get(`${x},${y}`)?.some(other =>
          Math.hypot(source.x - other.x, source.y - other.y) < matchRadius) ?? false;
      }
    }
    if (duplicate) continue;
    const key = `${col},${row}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(source);
    retained.push(source);
  }
  return retained;
}

export function galaxies(sources, image) {
  const ranked = selectRegions(sources, resultLimit, (a, b) => Math.max(5, Math.min(a.radius, b.radius) * 0.6));
  return boxes(ranked.map(source => ({ ...source, radius: Math.max(10, source.radius * 1.8) })), image, 'galaxy');
}

export function galaxyClusters(sources, image) {
  const candidates = [];
  const shortSide = Math.min(image.width, image.height);
  for (const fraction of [1 / 40, 1 / 18, 1 / 9]) {
    const radius = Math.max(25, Math.round(shortSide * fraction));
    const neighbors = grid(sources, radius);
    const step = Math.max(10, Math.round(radius / 2));
    for (let y = radius; y <= image.height - radius; y += step) {
      for (let x = radius; x <= image.width - radius; x += step) {
        const local = neighbors(x, y, radius * 2.4);
        let count = 0;
        let surrounding = 0;
        for (const { distance } of local) {
          if (distance <= radius) count++;
          else if (distance >= radius * 1.45) surrounding++;
        }
        // Correct the area of the comparison annulus near a rectangular image edge.
        let tested = 0;
        let inside = 0;
        for (const angle of sampleAngles) {
          for (const ring of [1.55, 1.9, 2.25]) {
            const xx = x + radius * ring * Math.cos(angle);
            const yy = y + radius * ring * Math.sin(angle);
            tested++;
            if (xx >= 0 && xx < image.width && yy >= 0 && yy < image.height) inside++;
          }
        }
        const expected = Math.max(2, surrounding / ((2.4 ** 2 - 1.45 ** 2) * inside / tested));
        if (count < 6 || count < expected * 1.5) continue;
        const score = (count - expected) / Math.sqrt(count + expected);
        if (score < 1.5) continue;
        candidates.push({ x, y, radius, score, detail: `${count} extended sources in region` });
      }
    }
  }
  return boxes(selectRegions(candidates, 24, (a, b) => (a.radius + b.radius) * 0.65), image, 'cluster');
}

function distortionAlongPair(source, other) {
  const angle = Math.atan2(other.y - source.y, other.x - source.x);
  const bin = (Math.round(angle * 12 / Math.PI) + 24) % 24;
  const opposite = (bin + 12) % 24;
  const sector = index => (source.signal[(index + 23) % 24] + source.signal[index] + source.signal[(index + 1) % 24]) / 3;
  const forward = sector(bin);
  const reverse = sector(opposite);
  return Math.max(forward, reverse) / Math.max(3, Math.min(forward, reverse));
}

export function galaxyMergers(sources, image) {
  const maxRadius = sources.reduce((max, source) => Math.max(max, source.radius), 0);
  const neighbors = grid(sources, Math.max(24, maxRadius / 2));
  const candidates = [];
  for (const first of sources) {
    for (const { p: second, distance } of neighbors(first.x, first.y, 4 * first.radius)) {
      if (first.radius < second.radius || (first.radius === second.radius
        && (first.x > second.x || (first.x === second.x && first.y >= second.y)))) continue;
      const size = first.radius + second.radius;
      const ratio = Math.min(first.radius, second.radius) / Math.max(first.radius, second.radius);
      if (distance < Math.max(8, size * 0.52) || distance > size * 2 || ratio < 0.25) continue;
      const asymmetry = Math.max(first.asymmetry, second.asymmetry);
      const alignment = Math.max(distortionAlongPair(first, second), distortionAlongPair(second, first));
      if (asymmetry < 0.18 || alignment < 1.25) continue;
      const weakSignal = Math.sqrt(Math.min(first.score, second.score));
      const proximity = 1 - Math.abs(distance / size - 1);
      candidates.push({
        x: (first.x + second.x) / 2, y: (first.y + second.y) / 2,
        radius: distance / 2 + Math.max(first.radius, second.radius) * 1.8,
        score: weakSignal * (0.5 + asymmetry) * Math.sqrt(ratio * Math.min(2.5, alignment)) * (0.4 + 0.6 * proximity),
        detail: 'Close pair with asymmetric light',
      });
    }
  }
  return boxes(selectRegions(candidates, resultLimit, (a, b) => Math.min(a.radius, b.radius)), image, 'merger');
}

// Robust deviation from the population in this scan, with floors for ties
// (notably radii, which are quantized to the sampled rings).
export function anomalies(sources, image) {
  if (sources.length < 8) return [];
  const features = [
    ['size', p => Math.log2(p.radius), 0.45],
    ['asymmetry', p => p.asymmetry, 0.06],
    ['surface brightness', p => Math.log2(1 + median([...p.signal])), 0.3],
  ].map(([label, read, floor]) => {
    const values = sources.map(read);
    const mid = median(values);
    const spread = Math.max(floor, 1.4826 * median(values.map(v => Math.abs(v - mid))));
    return p => ({ label, deviation: Math.abs(read(p) - mid) / spread });
  });
  const outliers = sources.flatMap(p => {
    const scores = features.map(measure => measure(p)).sort((a, b) => b.deviation - a.deviation);
    if (scores[0].deviation < 2.5) return [];
    return [{ ...p, radius: p.radius * 2, score: Math.hypot(...scores.map(s => s.deviation)),
      detail: 'Unusual ' + scores[0].label }];
  });
  return boxes(selectRegions(outliers, resultLimit, (a, b) => Math.min(a.radius, b.radius)), image, 'outlier');
}
