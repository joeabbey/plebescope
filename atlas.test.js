import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { searchAtlas, atlasUrl, atlasTile } from './atlas.js';
import { atlasField, decodeAtlas, featured, surveys } from './public/atlas-fields.js';
import { coordinates, destination } from './public/atlas.js';
import { pixelAt, skyAt } from './public/sky.js';
import { validTile, openImagery } from './imagery.js';
import { cameraAngle, orbitDrag, orientation, restoreView, rotationDrag, skyView, surveyFit, wideAngle } from './public/atlas-view.js';
import { fetchSurvey, isSurveyResource } from './public/atlas-network.js';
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

test('wide sky links preserve the camera while the science cutout stays bounded', () => {
  const view = skyView('ring', 267.78109, 65.53079, 150);
  assert.equal(view.angle, wideAngle);
  assert.equal(view.fov, 60);
  assert.equal(decodeAtlas(view.id).atlas, 'ring');
  assert.equal(decodeAtlas(view.viewId), undefined);
  assert.deepEqual(restoreView(view.viewId), view);
  assert.equal(restoreView(featured[0].id).angle, featured[0].fov);
  for (const suffix of ['~0', '~abc', '~100000000~1', '~120000000', '~60000000']) {
    assert.equal(restoreView(view.id + suffix), undefined);
  }
});

test('camera motion preserves the endpoints, is reversible and fits a nearby footprint', () => {
  const steps = Array.from({ length: 101 }, (_, i) => cameraAngle(0.015, 110, i / 100));
  assert.ok(Math.abs(steps[0] - 0.015) < 1e-9);
  assert.ok(Math.abs(steps.at(-1) - 110) < 1e-9);
  for (let i = 1; i <= 100; i++) {
    assert.ok(steps[i] > steps[i - 1]);
    assert.ok(Math.abs(steps[i] - cameraAngle(110, 0.015, 1 - i / 100)) < 1e-8);
  }
  const fit = surveyFit(skyView('ring', 268, 65, 100), 2);
  assert.deepEqual(fit.sky.center, featured[0].sky.center);
  assert.equal(fit.angle, 0.148);
  for (const key of Object.keys(surveys)) assert.ok(surveyFit(skyView(key, 12, -25, 1), 1));
});

test('retry handling only matches registered HiPS assets', () => {
  const root = surveys.ring.url;
  assert.ok(isSurveyResource(root + '/Norder9/Dir650000/Npix655331.png'));
  assert.ok(isSurveyResource(root + '/properties'));
  for (const path of ['/auth/session', '/tiles/private/0/0_0.jpg', root + '/other', root + '-fake/properties',
    'https://example.org/properties']) assert.equal(isSurveyResource(path), false);
});

test('survey backoff retries temporary failures and respects holes, cancellation and long waits', async () => {
  const waits = [], notices = [];
  let calls = 0;
  const run = (send, request = {}) => fetchSurvey(request, code => notices.push(code), send, ms => waits.push(ms));
  const success = await run(() => {
    calls++;
    if (calls === 1) throw new TypeError('offline');
    if (calls === 2) return new Response(null, { status: 429, headers: { 'Retry-After': '7' } });
    return new Response('ok');
  });
  assert.equal(success.status, 200);
  assert.deepEqual(notices, [undefined, 429]);
  assert.ok(waits[0] >= 600 && waits[1] >= 7000);
  assert.equal((await run(() => new Response(null, { status: 404 }))).status, 404);
  assert.equal((await run(() => new Response(null, { status: 503, headers: { 'Retry-After': '90' } }))).status, 503);
  await assert.rejects(run(() => { throw new DOMException('cancelled', 'AbortError'); }), /cancelled/);
  assert.equal(waits.length, 2);
  assert.equal((await run(() => new Response(null, { status: 502 }))).status, 502);
  assert.equal(waits.length, 4);
});

test('compass angles wrap and snap across north in either direction', () => {
  assert.equal(orientation(360), 0);
  assert.equal(orientation(-720.1), 359.9);
  assert.equal(orientation(359.98), 0);
  assert.equal(orientation(17.56), 17.6);
  for (const [angle, snapped] of [[-8, 345], [353, 0], [7, 0], [8, 15], [380, 15], [-55, 300]]) {
    assert.equal(orientation(angle, true), snapped);
  }
});

test('Atlas rotation survives normal and wide links without changing science pixels', () => {
  for (const width of [0.015, 60, 110]) {
    const original = skyView('ring', 267.78109, 65.53079, width);
    assert.equal(restoreView(original.viewId).rotation, 0);
    assert.ok(!original.viewId.includes('~r'));
    for (const angle of [0.1, 45, 90, 180, 359.9]) {
      const rotated = skyView('ring', ...original.sky.center, width, angle);
      assert.deepEqual(restoreView(rotated.viewId), rotated);
      assert.equal(rotated.rotation, angle);
      assert.equal(rotated.id, original.id);
      assert.deepEqual(rotated.sky, original.sky);
      assert.equal(atlasUrl(rotated, 2048), atlasUrl(original, 2048));
    }
    for (const suffix of ['~r0', '~r3600', '~r-1', '~r01', '~r1.2', '~r90~r90']) {
      assert.equal(restoreView(original.viewId + suffix), undefined);
    }
  }
  assert.equal(skyView('dss', 0, 0, 2, NaN), undefined);
});

test('Fit survey allows room for rotated corners and preserves north direction', () => {
  const fit = degrees => surveyFit(skyView('ring', 267, 65, 1, degrees), 1.5);
  assert.equal(fit(45).rotation, 45);
  assert.ok(Math.abs(fit(45).angle - Math.SQRT2 * fit(0).angle) < 1e-6);
  assert.equal(fit(90).angle, fit(0).angle);
  assert.equal(surveyFit(skyView('dss', 10, 20, 50, 300), 1).rotation, 300);
});

test('sky drag follows horizontal displacement without accumulating rotation', () => {
  const turn = orbitDrag([267, 65], 0, [267, 65]);
  const angle = (dx, snap) => orientation(turn(dx, snap).rotation);
  assert.equal(angle(60), 339);
  assert.equal(angle(120), 318);
  assert.equal(angle(120, true), 315);
  for (let i = 0; i < 20; i++) assert.equal(angle(120), 318);
  assert.equal(angle(-60), 21);
  assert.equal(angle(0), 0);
});

test('orbit keeps a sky object at the original pixel across RA zero and near the poles', () => {
  for (const [center, pivot] of [
    [[267.78109, 65.53079], [267.86, 65.55]],
    [[359, 15], [19, 25]],
    [[180, 89], [35, 55]],
    [[15, -85], [345, -72]],
  ]) {
    const turn = orbitDrag(center, 23, pivot);
    // Independently project the pivot onto a north-up TAN plane, then apply
    // the displayed clockwise compass rotation about the plane's center.
    function project({ ra, dec, rotation }) {
      const field = atlasField('dss', ra, dec, 60);
      const p = pixelAt(field, { ra: pivot[0], dec: pivot[1] });
      const x = p.x - field.width / 2, y = p.y - field.height / 2;
      const a = rotation * Math.PI / 180;
      return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
    }
    const [x, y] = project({ ra: center[0], dec: center[1], rotation: 23 });
    for (const dx of [120, -180, 450, 700, 120, 0]) {
      const [u, v] = project(turn(dx));
      assert.ok(Math.hypot(x - u, y - v) < 0.001);
    }
    assert.deepEqual([turn(0).ra, turn(0).dec].map(n => +n.toFixed(6)), center);
    assert.equal(orientation(turn(0).rotation), 23);
  }
});

test('compass drag follows the pointer angle at any radius and holds still on radial movement', () => {
  for (const radius of [45, 240, 390]) {
    const turn = rotationDrag(0, 0, -radius, 16);
    for (const degrees of [30, 60, 90, 150, 180, 210, 270, 330, 0]) {
      const radians = degrees * Math.PI / 180;
      assert.equal(turn(radius * Math.sin(radians), -radius * Math.cos(radians)), degrees);
    }
    assert.equal(turn(radius, 0), 90);
    assert.equal(turn(390, 0), 90);
    assert.equal(turn(390, 0), 90);
  }
});

test('compass rotation pauses at the dial center and resumes without flipping across it', () => {
  const turn = rotationDrag(17, -200, 0, 16);
  assert.equal(turn(-1, 1), 17);
  assert.equal(turn(90, 0), 17);
  assert.equal(turn(0, 90), 107);
  assert.equal(turn(0, -90), 107);
  assert.equal(turn(90, 0), 197);
  const fromCenter = rotationDrag(42, 0, 0, 16);
  assert.equal(fromCenter(60, 0), 42);
  assert.equal(fromCenter(0, -60), 312);
});

test('angular drag preserves grab offset, snaps on Shift and wraps through north', () => {
  const turn = rotationDrag(350, 40, 0, 5);
  assert.equal(turn(40, 40), 35);
  assert.equal(turn(40, 40, true), 30);
  assert.equal(turn(40, 40, false), 35);
  assert.equal(turn(40, 0), 350);
});
