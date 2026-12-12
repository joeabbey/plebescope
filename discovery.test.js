import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { test } from 'node:test';
import sharp from 'sharp';
import { clipFrame, parseRegion, reviewKey, scanHistory, scanKey, ViewHistory, visibleBoxes } from './public/discovery.js';
import { curve, defaults } from './public/darkroom.js';
import { anomalies } from './sky-scan.js';

test('history coalesces rounding drift and discards the forward path after a new pan', () => {
  const history = new ViewHistory();
  history.record('0,0,400,300');
  history.record('0.01,0,400.01,300');
  history.record('100,30,200,150');
  assert.equal(history.move(-1), '0,0,400,300');
  assert.equal(history.move(-1), undefined);
  assert.equal(history.move(1), '100,30,200,150');
  history.move(-1);
  history.record('90,20,200,150');
  assert.equal(history.move(1), undefined);
  for (let i = 0; i < 200; i++) history.record(i + ',4,200,150');
  assert.equal(history.entries.length, 100);
  assert.equal(history.index, 99);
});

test('tone curve defaults preserve every level and black/white points clip monotonically', () => {
  assert.deepEqual([...curve(defaults)], Array.from({ length: 256 }, (_, i) => i));
  const adjusted = curve({ ...defaults, black: 32, white: 224, gamma: 200 });
  assert.equal(adjusted[32], 0);
  assert.equal(adjusted[224], 255);
  assert.ok(adjusted[128] > 128);
  assert.ok(adjusted.every((v, i) => !i || v >= adjusted[i - 1]));
});

test('visible area clips outward to real pixels and the server rejects invalid crops', () => {
  const image = { width: 4000, height: 3500 };
  const clipped = clipFrame({ x: -10, y: 3300.5, width: 130.2, height: 350 }, image);
  assert.deepEqual(clipped, { x: 0, y: 3300, width: 121, height: 200 });
  assert.deepEqual(parseRegion('0,3300,121,200', image), clipped);
  assert.ok(parseRegion('0,0,4000,3000', image));
  for (const invalid of ['0,0,4000,3001', '1,0,4000,100', '0,0,95,100', '-1,0,200,200', '0,0,99.5,100', '']) {
    assert.equal(parseRegion(invalid, image), undefined);
  }
});

test('a matching lens is still boxed when the reference is absent or filtered out', () => {
  const ref = { id: 'ref', reference: true };
  const lens = { id: 'arc-1', matchesReference: true };
  assert.deepEqual(visibleBoxes([lens]), [lens]);
  assert.deepEqual(visibleBoxes([ref, lens]), [ref]);
  assert.deepEqual(visibleBoxes([ref, lens], lens.id), [lens]);
});

test('reviews persist by field, mode, earlier image and box, with ten scans retained', t => {
  const storage = new Map();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => storage.get(key), setItem: (key, data) => storage.set(key, data),
  } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  });
  const image = { id: 'upload', fingerprint: 'later' };
  const key = scanKey(image, 'supernovae', { fingerprint: 'first' });
  const box = { x: 20, y: 33, width: 70, height: 35 };
  const history = scanHistory(key);
  history.add([box]);
  history.rate(history.runs[0], box, 'keep');
  for (let i = 0; i < 12; i++) history.add([box, { ...box, x: 60 }]);
  const reloaded = scanHistory(scanKey({ ...image, id: 'new' }, 'supernovae', { fingerprint: 'first' }));
  assert.equal(reloaded.runs.length, 10);
  const run = reloaded.runs[0];
  assert.deepEqual(run.ratings, { [reviewKey(box)]: 'keep' });
  reloaded.rate(run, box, 'reject');
  assert.equal(scanHistory(key).runs[0].ratings[reviewKey(box)], 'reject');
  reloaded.rate(run, box, 'reject');
  assert.deepEqual(scanHistory(key).runs[0].ratings, {});
  assert.equal(scanHistory(scanKey(image, 'supernovae', { fingerprint: 'other' })).runs.length, 0);
  assert.equal(scanHistory(scanKey(image, 'lenses')).runs.length, 0);
});

test('anomalies require a comparison population and explain the strongest deviation', () => {
  const image = { width: 1024, height: 800 };
  const sources = Array.from({ length: 12 }, (_, i) => ({
    x: 45 + 80 * i, y: 300, radius: 9, signal: Array(24).fill(16), asymmetry: 0.12,
  }));
  assert.deepEqual(anomalies(sources, image), []);
  sources[1].asymmetry = 0.9;
  assert.deepEqual(anomalies(sources.slice(0, 7), image), []);
  const result = anomalies(sources, image);
  assert.equal(result.length, 1);
  assert.equal(result[0].detail, 'Unusual asymmetry');
  assert.equal(result[0].x + result[0].width / 2, sources[1].x);
});

async function startViewer(t) {
  const server = spawn(process.execPath, ['server.js'], {
    cwd: new URL('.', import.meta.url), env: { ...process.env, PLEBESCOPE_PORT: '0', PLEBESCOPE_CACHE_DIR: '' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(async () => {
    if (server.exitCode !== null || server.signalCode) return;
    const closed = once(server, 'close');
    server.kill('SIGTERM');
    await closed;
  });
  const [message] = await once(server.stdout, 'data', { signal: t.signal });
  return message.toString().trim().split(' ').at(-1);
}

test('large mosaics open without a full download and reject whole-field scans', { timeout: 15000 }, async t => {
  const base = await startViewer(t);
  for (const id of ['galactic-center', 'orion', 'carina', 'lmc']) {
    const field = await (await fetch(base + '/api/' + id)).json();
    assert.equal(field.id, id);
    assert.equal(field.file, undefined);
    const scan = await fetch(base + '/api/scan/' + id + '?mode=lenses', { method: 'POST' });
    assert.equal(scan.status, 400);
    assert.match((await scan.json()).error, /regional/);
  }
  assert.equal((await fetch(base + '/api/survey/orion?band=paired&box=0,0,200,200')).status, 400);
  assert.equal((await fetch(base + '/api/catalog/unknown?source=simbad')).status, 404);
});

test('uploaded PNG images produce local zoom tiles without a sky calibration', { timeout: 15000 }, async t => {
  const base = await startViewer(t);
  const body = await sharp({ create: { width: 267, height: 251, channels: 4, background: '#885522dd' } }).png().toBuffer();
  const response = await fetch(base + '/api/image', { method: 'POST', body, headers: { 'Content-Type': 'image/png' } });
  assert.equal(response.status, 200);
  const image = await response.json();
  assert.equal(image.sky, undefined);
  const tile = await fetch(base + image.tiles + '9/0_0.jpeg');
  assert.equal(tile.status, 200);
  assert.equal(tile.headers.get('cache-control'), 'private, no-store');
  assert.equal(tile.headers.has('x-plebescope-cache'), false);
  const { width, height } = await sharp(Buffer.from(await tile.arrayBuffer())).metadata();
  assert.deepEqual([width, height], [267, 251]);
});

test('regional galaxy scan joins overlapping JPEG tiles and returns original coordinates', { timeout: 15000 }, async t => {
  const base = await startViewer(t);
  const width = 1200, height = 800;
  const pixels = Buffer.alloc(width * height, 8);
  for (let y = 400; y < 500; y++) {
    for (let x = 450; x < 580; x++) {
      pixels[y * width + x] += 110 * Math.exp(-0.5 * (((x - 512) / 8) ** 2 + ((y - 450) / 5) ** 2));
    }
  }
  const body = await sharp(pixels, { raw: { width, height, channels: 1 } }).jpeg({ quality: 98 }).toBuffer();
  const upload = await fetch(base + '/api/image', { method: 'POST', body, headers: { 'Content-Type': 'image/jpeg' } });
  assert.equal(upload.status, 200);
  const { id } = await upload.json();
  const scan = region => fetch(base + '/api/scan/' + id + '?mode=galaxies&region=' + region, { method: 'POST' });
  assert.equal((await scan('0,0,1201,400')).status, 400);
  const response = await scan('300,300,420,300');
  const result = await response.json();
  assert.equal(response.status, 200, result.error);
  assert.ok(result.candidates.some(b => Math.abs(b.x + b.width / 2 - 512) < 4 && Math.abs(b.y + b.height / 2 - 450) < 4));
});

test('view history tracks rotation independently of framing and coalesces identical angles', () => {
  const history = new ViewHistory();
  history.record('0,0,400,300');
  history.record('0,0,400,300~r900');
  history.record('0.01,0,400,300~r900');
  assert.equal(history.move(-1), '0,0,400,300');
  assert.equal(history.move(1), '0,0,400,300~r900');
});

test('visible scan and survey bounds enclose the rotated frame in source pixels', () => {
  const image = { width: 1000, height: 800 };
  const frame = { x: 100, y: 200, width: 400, height: 200 };
  assert.deepEqual(clipFrame({ ...frame, rotation: 90 }, image), { x: 200, y: 100, width: 200, height: 400 });
  assert.deepEqual(clipFrame({ ...frame, rotation: 45 }, image), { x: 87, y: 87, width: 426, height: 426 });
});
