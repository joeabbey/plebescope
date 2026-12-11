import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { diffractionPeak, findDiffraction, indexDiffraction } from './diffraction.js';

const angleCount = 72;
const windowSize = 16;
const radii = Array.from({ length: 16 }, (_, index) => 12 + index * 2);
const angles = Array.from({ length: angleCount }, (_, index) => index * 2 * Math.PI / angleCount);
const minScore = 12;
const maxCandidates = 60;

function offsets(radius, stride) {
  return angles.map(angle => Math.round(radius * Math.sin(angle)) * stride + Math.round(radius * Math.cos(angle)));
}

function sampleOffsets(stride) {
  return radii.map(radius => ({
    radius,
    inner: offsets(radius - 3, stride),
    middle: offsets(radius, stride),
    outer: offsets(radius + 3, stride),
  }));
}

function strongestArc(chroma, center, samples, edge) {
  let bestScore = minScore;
  let bestRadius = 0;
  let bestStart = 0;
  const contrast = new Float32Array(angleCount);
  for (const { radius, inner, middle, outer } of samples) {
    if (radius + 3 > edge) break;
    for (let angle = 0; angle < angleCount; angle++) {
      const ridge = 2 * chroma[center + middle[angle]] - chroma[center + inner[angle]] - chroma[center + outer[angle]];
      contrast[angle] = Math.max(-12, Math.min(23, ridge));
    }
    let total = 0;
    for (let angle = 0; angle < windowSize; angle++) total += contrast[angle];
    for (let start = 0; start < angleCount; start++) {
      if (total > bestScore * windowSize) {
        bestScore = total / windowSize;
        bestRadius = radius;
        bestStart = start;
      }
      total += contrast[(start + windowSize) % angleCount] - contrast[start];
    }
  }
  return bestRadius ? { radius: bestRadius, score: bestScore, start: bestStart } : null;
}

function isLocalMaximum(luminance, index, stride) {
  const value = luminance[index];
  for (let y = -3; y <= 3; y++) {
    for (let x = -3; x <= 3; x++) {
      const offset = y * stride + x;
      const neighbor = luminance[index + offset];
      if (neighbor > value || (neighbor === value && offset < 0)) return false;
    }
  }
  return true;
}

function median(samples) {
  samples.sort((first, second) => first - second);
  const middle = samples.length / 2;
  return (samples[middle - 1] + samples[middle]) / 2;
}

function haloWeight(data, luminance, center, ring) {
  const brightness = [];
  const warmth = [];
  for (const offset of ring) {
    const index = center + offset;
    brightness.push(luminance[index]);
    warmth.push(data[index * 3] - data[index * 3 + 2]);
  }
  // An extended warm halo makes a bright star or a chance alignment less competitive.
  return Math.sqrt(median(brightness) * Math.max(0, median(warmth))) / 50;
}

async function scanTile(file, column, row, pyramid) {
  const { data, info } = await sharp(file).toColourspace('srgb').removeAlpha().raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const { tileSize, overlap, scale } = pyramid;
  const insetX = column > 0 ? overlap : 0;
  const insetY = row > 0 ? overlap : 0;
  const endX = Math.min(insetX + tileSize, width - 3);
  const endY = Math.min(insetY + tileSize, height - 3);
  const luminance = new Float32Array(width * height);
  const chroma = new Float32Array(width * height);
  for (let index = 0, byte = 0; index < luminance.length; index++, byte += 3) {
    const average = (data[byte] + data[byte + 1] + data[byte + 2]) / 3;
    luminance[index] = average;
    // Boost blue ridges relative to the surrounding light of the foreground galaxy.
    chroma[index] = data[byte + 2] - data[byte] + 0.20 * average;
  }

  const candidates = [];
  const stars = [];
  const samples = sampleOffsets(width);
  const halo = offsets(8, width).filter((_, angle) => angle % 3 === 0);
  const originX = column * tileSize - insetX;
  const originY = row * tileSize - insetY;
  for (let y = Math.max(3, insetY); y < endY; y++) {
    for (let x = Math.max(3, insetX); x < endX; x++) {
      const index = y * width + x;
      const warmPeak = luminance[index] >= 70 && data[index * 3] - data[index * 3 + 2] >= 8;
      const brightPeak = luminance[index] >= diffractionPeak;
      if (!warmPeak && !brightPeak) continue;
      if (!isLocalMaximum(luminance, index, width)) continue;
      if (brightPeak) {
        const star = findDiffraction(luminance, width, height, x, y);
        if (star) {
          stars.push({
            x: (originX + star.x) * scale,
            y: (originY + star.y) * scale,
            haloRadius: star.haloRadius * scale,
            rays: star.rays.map(ray => ({ ...ray, length: ray.length * scale })),
            scale,
          });
          continue;
        }
      }
      if (!warmPeak) continue;
      const edge = Math.min(x, y, width - 1 - x, height - 1 - y);
      const arc = strongestArc(chroma, index, samples, edge);
      if (!arc) continue;
      const score = arc.score * haloWeight(data, luminance, index, halo);
      if (score < minScore) continue;
      candidates.push({
        cx: (originX + x) * scale,
        cy: (originY + y) * scale,
        radius: arc.radius * scale,
        start: arc.start,
        score,
      });
    }
  }
  return { candidates, stars };
}

function contaminatedArc(candidate, isDiffracted) {
  const { cx, cy, radius, start } = candidate;
  if (isDiffracted(cx, cy, false)) return true;
  let contaminated = 0;
  for (let offset = 0; offset < windowSize; offset++) {
    const angle = angles[(start + offset) % angleCount];
    if (isDiffracted(cx + radius * Math.cos(angle), cy + radius * Math.sin(angle))) {
      contaminated++;
    }
  }
  return contaminated >= windowSize / 4;
}

function rankCandidates(candidates, stars, { width, height, tileSize }) {
  candidates.sort((first, second) => second.score - first.score);
  const isDiffracted = indexDiffraction(stars, tileSize);
  const ranked = [];
  for (const candidate of candidates) {
    const { cx, cy, radius, score } = candidate;
    if (contaminatedArc(candidate, isDiffracted)) continue;
    const duplicate = ranked.some(previous =>
      Math.hypot(cx - previous.cx, cy - previous.cy) < Math.max(12, radius, previous.radius));
    if (duplicate) continue;
    const margin = Math.ceil(radius * 1.65 + 4);
    const x = Math.max(0, cx - margin);
    const y = Math.max(0, cy - margin);
    ranked.push({
      id: `arc-${ranked.length + 1}`,
      x, y, cx, cy, radius,
      width: Math.min(width, cx + margin) - x,
      height: Math.min(height, cy + margin) - y,
      score: Math.round(score * 10) / 10,
    });
    if (ranked.length === maxCandidates) break;
  }
  return ranked.map(({ id, x, y, width, height, score }) => ({ id, x, y, width, height, score }));
}

export async function scanPyramid(pyramid) {
  const top = Math.ceil(Math.log2(Math.max(pyramid.width, pyramid.height)));
  const scales = top >= 10 ? [1, 2] : [1];
  const candidates = [];
  const stars = [];
  for (const scale of scales) {
    const level = join(pyramid.path, String(top - Math.log2(scale)));
    const entries = (await readdir(level)).filter(name => /^\d+_\d+\.jpeg$/.test(name)).sort();
    for (const file of entries) {
      const [column, row] = file.slice(0, -5).split('_').map(Number);
      const matches = await scanTile(join(level, file), column, row, { ...pyramid, scale });
      candidates.push(...matches.candidates);
      stars.push(...matches.stars);
    }
  }
  return rankCandidates(candidates, stars, pyramid);
}
