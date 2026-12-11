import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { galaxies, galaxyCatalogue, galaxyClusters, galaxyMergers } from './sky-scan.js';
import { supernovaCandidates } from './transients.js';

const width = 768;
const height = 640;
const scene = [
  [100, 100, 8, 5, 110],
  [450, 110, 8, 5, 110],
  [630, 490, 8, 5, 110],
  [100, 450, 8, 5, 110],
  [550, 355, 8, 6, 98],
  [588, 360, 8, 7, 96],
  [568, 356, 15, 5, 44],
  [557, 367, 9, 8, 26],
];
for (let row = 0; row < 4; row++) {
  for (let col = 0; col < 4; col++) scene.push([263 + col * 24, 266 + row * 24, 5.5, 5.5, 80]);
}

function gaussian(x, y, [cx, cy, sx, sy, amplitude]) {
  return amplitude * Math.exp(-0.5 * (((x - cx) / sx) ** 2 + ((y - cy) / sy) ** 2));
}

async function testPyramid(path, sources, gain = 1, offset = 0) {
  const data = Buffer.alloc(width * height);
  for (let i = 0; i < data.length; i++) {
    const x = i % width;
    const y = Math.floor(i / width);
    const intensity = scene.reduce((total, object) => total + gaussian(x, y, object), 8);
    const additional = sources.reduce((total, object) => total + gaussian(x, y, object), 0);
    data[i] = Math.min(255, gain * intensity + offset + additional);
  }
  const tileSize = 512;
  const overlap = 64;
  await sharp(data, { raw: { width, height, channels: 1 } }).jpeg({ quality: 94 })
    .tile({ size: tileSize, overlap, layout: 'dz', skipBlanks: -1 }).toFile(path + '.dz');
  return { width, height, tileSize, overlap, path: path + '_files' };
}

function covers(boxes, x, y) {
  return boxes.some(box => x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height);
}

test('the detection modes recover their target regions in a controlled two-epoch scene', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sky-modes-test-'));
  try {
    const [earlier, later] = await Promise.all([
      testPyramid(join(dir, 'earlier'), [[688, 120, 1.8, 1.8, 101]]),
      testPyramid(join(dir, 'later'), [[691, 120, 1.8, 1.8, 109], [538, 345, 1.8, 1.8, 118]], 1.08, 4),
    ]);
    const sources = await galaxyCatalogue(later);
    assert.ok(covers(galaxies(sources, later), 100, 100), 'extended galaxy');
    assert.ok(covers(galaxyClusters(sources, later), 300, 300), 'overdensity');
    assert.ok(covers(galaxyMergers(sources, later), 570, 357), 'disturbed pair');
    const brightenings = await supernovaCandidates(later, earlier);
    assert.ok(covers(brightenings, 538, 345), 'injected point source');
    assert.equal(brightenings.length, 1, 'stable sources and one shifted star are rejected');
    assert.deepEqual(await supernovaCandidates(earlier, earlier), []);
    await assert.rejects(supernovaCandidates(later, { ...earlier, width: width - 1 }), /same pixel dimensions/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
