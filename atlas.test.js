import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { searchAtlas, atlasUrl, atlasTile } from './atlas.js';
import { atlasField, decodeAtlas, featured, surveys } from './public/atlas-fields.js';
import { coordinates, destination } from './public/atlas.js';
import { pixelAt, skyAt } from './public/sky.js';
import { validTile, openImagery } from './imagery.js';
import { surveyQuery } from './survey.js';

test('shared sky links have a bounded canonical form and use a fixed source registry', () => {
  for (const f of [...featured, atlasField('dss', 359.9999999, -90, 60), atlasField('mass', 0, 90, 0.001)]) {
    assert.equal(decodeAtlas(f.id).id, f.id);
    const url = new URL(atlasUrl(f, 320));
    assert.equal(url.host, 'alasky.cds.unistra.fr');
    assert.equal(url.searchParams.get('hips'), surveys[f.atlas].hips);
    const wcs = JSON.parse(url.searchParams.get('wcs'));
    assert.equal(wcs.NAXIS1, 320);
    assert.equal(wcs.CRPIX1, 160.5);
    assert.equal(wcs.CRVAL1, f.sky.center[0]);
    assert.equal(wcs.CRVAL2, f.sky.center[1]);
    assert.ok(Math.abs(wcs.CD1_1 * 320 - f.sky.cd[0] * 2048) < 1e-10);
    assert.ok(validTile(f, '11', '0_0.jpg'));
    assert.ok(!validTile(f, '11', '1_0.jpg'));
  }
  for (const id of ['atlas-dss-01-1-1000', 'atlas-evil-0-0-1000', 'atlas-constructor-0-0-1000',
    'atlas-dss-360000000-1-1000', 'atlas-pan-1-180000001-1000', 'atlas-pan-0-0-999', 'atlas-ring-1-1-60000001']) {
    assert.equal(decodeAtlas(id), undefined);
  }
});

test('atlas cutouts project both ways and preserve orientation in aligned comparisons', () => {
  const f = atlasField('hst', 359.999, -25, 1.5);
  for (const p of [{ x: 1024, y: 1024 }, { x: 0, y: 2000 }]) {
    const coord = skyAt(f, p);
    const point = pixelAt(f, coord);
    assert.ok(Math.hypot(point.x - p.x, point.y - p.y) < 1e-6);
  }
  const query = surveyQuery(f, new URLSearchParams('band=webb&box=0,0,2048,2048'));
  assert.equal(query.params.get('hips'), surveys.webb.hips);
  assert.equal(query.wcs.CRVAL1, 359.999);
  assert.ok(query.wcs.CD1_1 < 0 && query.wcs.CD2_2 > 0);
});

test('object search resolves catalog aliases, sexagesimal, numeric and remote names', async () => {
  assert.equal(destination('m 51').name, 'Whirlpool Galaxy');
  assert.equal(destination('NGC6505').atlas, 'ring');
  assert.deepEqual(coordinates('12:00:00 −00:30:00'), { ra: 180, dec: -0.5 });
  assert.deepEqual(coordinates('15.25, -1.2'), { ra: 15.25, dec: -1.2 });
  for (const bad of ['360 90', 'a b', '10,100', '12:60:00 0', '24:00:00 0']) assert.equal(coordinates(bad), undefined);
  const call = params => searchAtlas(new URLSearchParams(params), async url => {
    if (url.includes('MocServer')) return Response.json([{ ID: surveys.webb.hips }, { ID: 'not-supported' }]);
    return new Response('<jradeg>180</jradeg><jdedeg>-20.5</jdedeg>');
  });
  assert.deepEqual(await call({ name: 'NGC 1234' }), { ra: 180, dec: -20.5 });
  assert.deepEqual(await call({ ra: '0', dec: '0' }), { coverage: ['webb'] });
  assert.equal(await call({ ra: '0' }), undefined);
  assert.equal(await call({ name: 'https://example.invalid/' }), undefined);
});

test('atlas tiles keep source pixels at maximum zoom, resize for overview and reject blank cutouts', async t => {
  const f = featured[0];
  const bytes = await sharp({ create: { width: 2048, height: 2048, channels: 3, background: '#703f70' } }).jpeg().toBuffer();
  const store = await openImagery('');
  t.after(() => store.close());
  t.mock.method(globalThis, 'fetch', async () => new Response(bytes, { headers: { 'Content-Type': 'image/jpeg' } }));
  await assert.rejects(atlasTile(store, f, '11'), /No survey detail/);
  const fake = { get: async () => ({ data: bytes }) };
  assert.equal((await atlasTile(fake, f, '11')).data, bytes);
  assert.equal((await sharp((await atlasTile(fake, f, '8')).data).metadata()).width, 256);
});
