import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';
import { catalogQuery } from './catalog.js';
import { pairedCutout, pairedTransform } from './paired.js';
import { decodeFrame, fieldStops } from './public/explore.js';
import { fields } from './public/fields.js';
import { filterLibrary, readRecent } from './public/library.js';
import { calibration, pixelAt, skyAt } from './public/sky.js';

test('release and survey fields have a tile source, a calibration and reachable highlights', () => {
  assert.equal([...fields.values()].filter(field => !field.atlas).length, 9);
  assert.equal(fields.size, 59);
  for (const field of fields.values()) {
    assert.ok(calibration(field));
    assert.ok(field.atlas || field.source || (field.file && field.preview && field.mb));
    assert.equal(field.tiles, '/tiles/' + field.id + '/');
    assert.equal(new URL(field.releaseUrl).hostname, field.atlas ? 'alasky.cds.unistra.fr' : 'science.nasa.gov');
    const stops = fieldStops(field);
    assert.ok(stops.length);
    for (const { frame } of stops) {
      const { x, y, width, height } = decodeFrame(frame, field);
      assert.ok(skyAt(field, { x: x + width / 2, y: y + height / 2 }));
    }
  }
});

test('filters combine, and Recent ignores duplicates, deleted sources and corrupt storage', t => {
  const ids = (...args) => filterLibrary(...args).map(f => f.id);
  assert.deepEqual(ids('Roman', 'Nebulae'), ['orion', 'carina']);
  assert.deepEqual(ids('Webb', 'Star fields'), []);
  assert.deepEqual(ids('All', 'Galaxy clusters').filter(id => !id.startsWith('atlas-')), ['roman', 'smacs', 'webb-pandora', 'hubble-pandora']);
  assert.deepEqual(filterLibrary('Euclid', 'Lensing', [], 'ngc6505').map(f => f.name), ['NGC 6505 · Einstein ring']);
  assert.equal(filterLibrary('All', 'Galaxies', [], 'M 51')[0].name, 'Whirlpool Galaxy');
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, 'localStorage', prior);
    else delete globalThis.localStorage;
  });
  let saved = JSON.stringify(['lmc', 'smacs', 'lmc', 'gone', 'fornax']);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => saved } });
  assert.deepEqual(readRecent(), ['lmc', 'smacs', 'fornax']);
  assert.deepEqual(ids('Recent', 'Galaxies', readRecent()), ['lmc', 'fornax']);
  saved = '{bad';
  assert.deepEqual(readRecent(), []);
});

// Bright peaks measured on the released images, paired with Gaia DR3
// positions. These guard against rotation, scale and origin regressions.
test('new field calibrations project reference stars near their image peaks', () => {
  for (const [id, x, y, ra, dec] of [
    ['carina', 22629.7, 13871.6, 159.5764956124, -58.580955906],
    ['lmc', 26417.6, 15128.1, 80.3736213873, -69.4952004938],
    ['orion', 26907.1, 29337, 83.8684375253, -5.43898187396],
    ['galactic-center', 49528.8, 53639.6, 267.0210056459, -28.9314991237],
    ['smacs', 4366.5, 4132, 110.80800612398, -73.4763235619],
    ['webb-pandora', 7132.9, 826.5, 3.609755, -30.361176],
    ['hubble-pandora', 2536.81, 1240.96, 3.609755, -30.361176],
  ]) {
    const p = pixelAt(fields.get(id), { ra, dec });
    assert.ok(Math.hypot(p.x - x, p.y - y) < 10, id + ' ' + JSON.stringify(p));
  }
});

test('overlay cone uses the plate scale of each instrument', () => {
  const params = new URLSearchParams({ box: '0,0,600,800', source: 'simbad' });
  for (const [id, expected] of [['orion', 55], ['webb-pandora', 10], ['hubble-pandora', 25]]) {
    assert.ok(Math.abs(catalogQuery(fields.get(id), params).radius - expected) < 0.1);
  }
});

test('Pandora registration matches the same star in both directions and rejects unrelated fields', () => {
  const a = fields.get('webb-pandora'), b = fields.get(a.paired);
  assert.equal(b.paired, a.id);
  const projected = pairedTransform(a, b)(7132.9, 826.5);
  assert.ok(Math.hypot(projected.x - 2536.81, projected.y - 1240.96) < 3);
  const back = pairedTransform(b, a)(projected.x, projected.y);
  assert.ok(Math.hypot(back.x - 7132.9, back.y - 826.5) < 0.00001);
  assert.throws(() => pairedTransform(a, fields.get('smacs')), /projection/);
});

test('a clipped comparison preserves covered pixels and leaves non-overlap transparent', async () => {
  const a = fields.get('hubble-pandora'), b = fields.get(a.paired);
  const edge = pairedTransform(b, a)(0, 2200);
  const box = { x: Math.floor(edge.x) - 30, y: Math.floor(edge.y) - 30, width: 60, height: 60 };
  const tile = await sharp({ create: { width: 640, height: 640, channels: 3, background: '#c08040' } }).png().toBuffer();
  const bytes = await pairedCutout(a, b, box, () => tile);
  const rgba = await sharp(bytes).raw().toBuffer();
  assert.equal(rgba.length, 60 * 60 * 4);
  assert.deepEqual(new Set(rgba.filter((_, i) => i % 4 === 3)), new Set([0, 255]));
  const opaque = rgba.indexOf(255);
  assert.deepEqual([...rgba.subarray(opaque - 3, opaque)], [192, 128, 64]);
  assert.equal(await pairedCutout(a, b, { x: 0, y: 0, width: 60, height: 60 }, () => assert.fail()), undefined);
});
