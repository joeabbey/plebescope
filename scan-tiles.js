import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';

export async function* imageTiles(pyramid, scales) {
  const maxLevel = Math.ceil(Math.log2(Math.max(pyramid.width, pyramid.height)));
  const { tileSize, overlap } = pyramid;
  for (const scale of scales) {
    const level = String(maxLevel - Math.log2(scale));
    const directory = join(pyramid.path, level);
    const entries = (await readdir(directory)).filter(name => /^\d+_\d+\.jpeg$/.test(name));
    for (const name of entries) {
      const [col, row] = name.slice(0, -5).split('_').map(Number);
      const left = col > 0 ? overlap : 0;
      const top = row > 0 ? overlap : 0;
      yield {
        level, name, file: join(directory, name), scale, left, top, tileSize,
        x: col * tileSize - left, y: row * tileSize - top,
      };
    }
  }
}

export async function luminanceTile(file) {
  const { data, info } = await sharp(file).toColourspace('srgb').removeAlpha().raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const values = new Float32Array(width * height);
  for (let i = 0, j = 0; i < values.length; i++, j += 3) {
    values[i] = (data[j] + data[j + 1] + data[j + 2]) / 3;
  }
  return { values, width, height };
}

export function median(values) {
  values.sort((first, second) => first - second);
  const mid = Math.floor(values.length / 2);
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
}

export function selectRegions(regions, limit, separation) {
  regions.sort((first, second) => second.score - first.score || first.y - second.y || first.x - second.x);
  const selected = [];
  for (const region of regions) {
    if (selected.some(item => Math.hypot(item.x - region.x, item.y - region.y) < separation(item, region))) continue;
    selected.push(region);
    if (selected.length >= limit) break;
  }
  return selected;
}

export function boxes(regions, image, prefix) {
  return regions.map((region, index) => {
    const x = Math.max(0, Math.floor(region.x - region.radius));
    const y = Math.max(0, Math.floor(region.y - region.radius));
    return {
      id: `${prefix}-${index + 1}`, x, y,
      width: Math.min(image.width, Math.ceil(region.x + region.radius)) - x,
      height: Math.min(image.height, Math.ceil(region.y + region.radius)) - y,
      score: Math.round(region.score * 10) / 10,
      ...(region.detail && { detail: region.detail }),
    };
  });
}
