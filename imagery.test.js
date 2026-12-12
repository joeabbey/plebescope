import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs, { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { openImagery, validTile } from './imagery.js';
import { fields } from './public/fields.js';

const url = 'https://example.invalid/8/0_0.jpg';
const bytes = await sharp({ create: { width: 257, height: 257, channels: 3, background: '#804040' } }).jpeg().toBuffer();
const jpeg = (headers = {}) => new Response(bytes, { headers: { 'Content-Type': 'image/jpeg', ...headers } });

async function fixture(t) {
  const path = await mkdtemp(join(tmpdir(), 'imagery-test-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

test('only canonical tile coordinates inside the source pyramid reach STScI', () => {
  const image = fields.get('roman');
  assert.ok(validTile(image, '15', '121_82.jpg'));
  assert.ok(validTile(image, '0', '0_0.jpg'));
  for (const [level, file] of [['15', '122_82.jpg'], ['16', '0_0.jpg'], ['0', '1_0.jpg'],
    ['08', '0_0.jpg'], ['8', '00_0.jpg'], ['8', '0_0.png'], ['8', '0_0.jpeg']]) {
    assert.equal(validTile(image, level, file), false);
  }
});

test('requests coalesce, survive restart and revalidate expired tiles without a second body', async t => {
  const path = await fixture(t);
  const mock = t.mock.method(globalThis, 'fetch', async () => jpeg({ 'Cache-Control': 'max-age=0', ETag: '"first"' }));
  const first = await openImagery(path);
  const results = await Promise.all(Array.from({ length: 10 }, () => first.get(url)));
  assert.equal(mock.mock.callCount(), 1);
  assert.ok(results.every(r => r.data.equals(bytes)));
  await first.close();
  const second = await openImagery(path);
  mock.mock.mockImplementation(async (_, options) => {
    assert.equal(options.headers['If-None-Match'], '"first"');
    return new Response(null, { status: 304, headers: { 'Cache-Control': 'max-age=600' } });
  });
  assert.equal((await second.get(url)).status, 'revalidated');
  await second.close();
  const third = await openImagery(path);
  assert.equal((await third.get(url)).status, 'hit');
  assert.equal(mock.mock.callCount(), 2);
  await third.close();
});

test('errors, non-images, private and no-store responses never become hits', async t => {
  const store = await openImagery(await fixture(t));
  t.after(() => store.close());
  const responses = [new Response('unavailable', { status: 503 }), new Response('blocked'),
    new Response('corrupt', { headers: { 'Content-Type': 'image/jpeg' } }),
    jpeg({ 'Cache-Control': 'private' }), jpeg({ 'Cache-Control': 'no-store' }), jpeg()];
  t.mock.method(globalThis, 'fetch', async () => responses.shift());
  for (let i = 0; i < 3; i++) await assert.rejects(store.get(url));
  for (let i = 0; i < 3; i++) assert.equal((await store.get(url)).status, 'miss');
  assert.equal((await store.get(url)).status, 'hit');
});

test('bounded cache evicts older data and limits parallel requests', async t => {
  const path = await fixture(t);
  const tileBytes = 64 * 1024;
  const store = await openImagery(path, { tileBytes });
  t.after(() => store.close());
  let running = 0, peak = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    peak = Math.max(peak, ++running);
    await new Promise(resolve => setImmediate(resolve));
    running--;
    return jpeg();
  });
  await store.get(url);
  await Promise.all(Array.from({ length: 100 }, (_, i) => store.get(url + '?tile=' + i)));
  assert.equal(peak, 6);
  await store.get(url + '?last');
  assert.equal((await store.get(url + '?last')).status, 'hit');
  assert.equal((await store.get(url)).status, 'miss');
  assert.ok((await stat(join(path, 'tiles.sqlite'))).size <= tileBytes);
});

test('prepared library tiles survive restart and a changed release rebuilds them', async t => {
  const path = await fixture(t);
  const image = { file: url, width: 257, height: 257 };
  const mock = t.mock.method(globalThis, 'fetch', async () => jpeg());
  async function build() {
    const folder = await mkdtemp(join(path, 'sample-'));
    const tiles = join(folder, 'image_files');
    await mkdir(join(tiles, '0'), { recursive: true });
    await writeFile(join(tiles, '0', '0_0.jpeg'), bytes);
    return { path: tiles, width: 257, height: 257, tileSize: 512, overlap: 64 };
  }
  const first = await openImagery(path);
  const rename = fs.rename;
  t.mock.method(fs, 'rename', async (from, to) => {
    if (from.includes('/sample-')) throw Object.assign(new Error('cross-device'), { code: 'EXDEV' });
    return rename(from, to);
  });
  const pyramid = await first.pyramid(image, build);
  assert.ok(pyramid.path.startsWith(join(path, 'pyramids')));
  assert.equal((await stat(join(pyramid.path, '0', '0_0.jpeg'))).size, bytes.length);
  await first.close();
  const second = await openImagery(path);
  assert.deepEqual(await second.pyramid(image, () => assert.fail()), pyramid);
  assert.equal(mock.mock.callCount(), 1);
  const changed = await second.pyramid({ ...image, file: url + '?v=2' }, build);
  assert.notEqual(changed.path, pyramid.path);
  assert.equal(mock.mock.callCount(), 2);
  await second.close();
});

test('SIGTERM finishes a real regional scan, rejects new work, and then exits', { timeout: 15000 }, async t => {
  // Hold the regional scan inside its upstream read until the shutdown
  // signal has been handled. No external service or timing guess required.
  const preload = `
    globalThis.fetch = async () => {
      console.log('waiting for fixture');
      await new Promise(resolve => process.stdin.once('data', resolve));
      process.stdin.pause();
      return new Response(Buffer.from('${bytes.toString('base64')}', 'base64'),
        { headers: { 'Content-Type': 'image/jpeg' } });
    };
  `;
  const child = spawn(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(preload), 'server.js'], {
    cwd: new URL('.', import.meta.url), env: { ...process.env, PLEBESCOPE_AUTH: 'local',
      PLEBESCOPE_ORIGIN: '', PLEBESCOPE_SESSION_DB: '', PLEBESCOPE_PORT: '0', PLEBESCOPE_CACHE_DIR: '' },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  t.after(() => { if (child.exitCode === null) child.kill('SIGKILL'); });
  const closed = once(child, 'close');
  const line = async () => (await once(child.stdout, 'data', { signal: t.signal }))[0].toString().trim();
  const base = (await line()).split(' ').at(-1);
  const scan = () => fetch(base + '/api/scan/orion?mode=galaxies&region=10,10,180,180', { method: 'POST' });
  const first = scan();
  assert.equal(await line(), 'waiting for fixture');
  child.kill('SIGTERM');
  assert.match(await line(), /Draining/);
  const rejected = await scan();
  assert.equal(rejected.status, 503);
  assert.equal(rejected.headers.get('retry-after'), '10');
  child.stdin.end('go');
  const result = await first;
  assert.equal(result.status, 200);
  assert.ok(Array.isArray((await result.json()).candidates));
  assert.deepEqual(await closed, [0, null]);
});
