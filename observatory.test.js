import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { calibration, measure, northAngle, pixelAt, separation, skyAt, skyBox } from './public/sky.js';
import { angularLabel } from './public/observatory.js';
import { catalogQuery, overlayRows, parseCatalog } from './catalog.js';
import { cutoutWcs, surveyImage, surveyQuery } from './survey.js';

const roman = { id: 'roman', width: 31000, height: 21000 };
const fornax = { id: 'fornax', width: 30237, height: 19976 };
const near = (actual, expected, tol = 1e-6) => assert.ok(Math.abs(actual - expected) < tol, actual + ' vs ' + expected);

test('great-circle measurement handles RA wrap, high declination, and identical points', () => {
  near(separation({ ra: 359.999, dec: 0 }, { ra: 0.001, dec: 0 }), 7.2);
  near(separation({ ra: 11, dec: 60 }, { ra: 11.001, dec: 60 }), 1.8);
  const a = { x: 123, y: 456 };
  assert.deepEqual(measure(roman, a, a), { pixels: 0, arcsec: 0, angle: null });
  assert.equal(measure(roman, a, { x: -1, y: 456 }), undefined);
  assert.equal(measure({ ...roman, id: 'user' }, a, a), undefined);
  assert.equal(angularLabel(2.567), '2.57″');
  assert.equal(angularLabel(120), '2.00′');
  assert.equal(angularLabel(3600), '1.000°');
});

test('ruler reports east of celestial north on both rotated images', () => {
  for (const image of [roman, fornax]) {
    const [ra, dec] = calibration(image).center;
    const a = pixelAt(image, { ra, dec });
    const b = pixelAt(image, { ra, dec: dec + 1 / 60 });
    const result = measure(image, a, b);
    near(result.arcsec, 60);
    near((result.angle + 180) % 360, 180);
    near(measure(image, b, a).angle, 180);
    near(measure(image, a, pixelAt(image, { ra: ra + 0.001, dec })).angle, 90, 0.001);
    near(measure(image, a, { x: a.x + 100, y: a.y }).arcsec, image === roman ? 10.8761 : 10.999, 0.01);
  }
});

test('cutout WCS preserves sky position through cropping, axis reversal, and independent rounding', () => {
  for (const image of [roman, fornax]) {
    const field = calibration(image);
    for (const box of [{ x: 0, y: 0, width: image.width, height: image.height },
      { x: 9301, y: 5611, width: 4237, height: 1841 }, { x: 5000, y: 8600, width: 333, height: 177 }]) {
      const w = cutoutWcs(image, box);
      assert.ok(w.NAXIS1 <= 1280 && w.NAXIS2 <= 1280);
      assert.deepEqual([w.CRVAL1, w.CRVAL2], field.center);
      for (const [x, y] of [[0, 0], [w.NAXIS1 - 1, w.NAXIS2 - 1], [43, 100]]) {
        const dx = box.x + (x + 0.5) * box.width / w.NAXIS1 + 0.5 - field.pixel[0];
        const dy = image.height - (box.y + (y + 0.5) * box.height / w.NAXIS2) + 0.5 - field.pixel[1];
        const cx = x + 1 - w.CRPIX1, cy = w.NAXIS2 - y - w.CRPIX2;
        near(cx * w.CD1_1 + cy * w.CD1_2, field.cd[0] * dx + field.cd[1] * dy, 1e-11);
        near(cx * w.CD2_1 + cy * w.CD2_2, field.cd[2] * dx + field.cd[3] * dy, 1e-11);
      }
    }
  }
});

test('survey and layer requests only accept real fields, bounded boxes and known providers', () => {
  const params = new URLSearchParams({ band: 'mass', source: 'wise', box: '0,0,31000,21000' });
  assert.equal(surveyQuery(roman, params).params.get('hips'), 'CDS/P/2MASS/color');
  assert.equal(catalogQuery(roman, params).overlay, true);
  assert.equal(surveyQuery({ ...roman, id: 'user' }, params), undefined);
  for (const box of ['-1,2,20,30', '0,1,1,21000', '0,0,0,3', '30000,800,1001,3', '1,1,10,9;']) {
    params.set('box', box);
    assert.equal(skyBox(roman, box), undefined);
    assert.equal(surveyQuery(roman, params), undefined);
    assert.equal(catalogQuery(roman, params), undefined);
  }
  params.set('box', '4,8,100,150');
  params.set('band', 'https://example.org');
  assert.equal(surveyQuery(roman, params), undefined);
});

test('catalog overlays clip the cone, rank visible records, cap pins and keep click limits separate', () => {
  const q = catalogQuery(fornax, new URLSearchParams({ source: 'simbad', box: '14000,9000,300,250' }));
  const rows = Array.from({ length: 130 }, (_, i) => {
    const { ra, dec } = skyAt(fornax, { x: 14010 + i, y: 9100 });
    return ['Galaxy ' + i, 'Galaxy', ra, dec, null, null, null, i];
  });
  const outside = skyAt(fornax, { x: 13999, y: 9100 });
  rows.push(['Outside', 'Star', outside.ra, outside.dec, null, null, null, 1000]);
  const body = JSON.stringify({ data: rows });
  const layer = overlayRows(q, parseCatalog(q, body));
  assert.equal(layer.rows.length, 120);
  assert.equal(layer.limited, true);
  assert.equal(layer.rows[0].name, 'Galaxy 129');
  assert.equal(parseCatalog({ ...q, overlay: false }, body).length, 8);
});

test('a failed cutout retries on the CDS mirror, rejects blank coverage, and honors cancellation', async t => {
  const q = surveyQuery(roman, new URLSearchParams({ band: 'galex', box: '0,0,128,80' }));
  const blank = await sharp({ create: { width: 128, height: 80, channels: 3, background: '#000' } }).jpeg().toBuffer();
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    calls.push(new URL(url).hostname);
    signal.throwIfAborted();
    return calls.length === 1 ? new Response(null, { status: 503 }) :
      new Response(blank, { headers: { 'content-type': 'image/jpeg' } });
  });
  assert.equal(await surveyImage(q, new AbortController().signal), null);
  assert.deepEqual(calls, ['alasky.cds.unistra.fr', 'alaskybis.cds.unistra.fr']);
  await assert.rejects(surveyImage(q, AbortSignal.abort()), { name: 'AbortError' });
  assert.equal(calls.length, 3);
});

test('image compass uses local celestial north and distinguishes uncalibrated uploads', () => {
  const center = { x: 15500, y: 10500 };
  near(northAngle(roman, center), -75.48, 0.01);
  assert.equal(northAngle({ ...roman, id: 'upload' }, center), undefined);
  for (const image of [roman, fornax]) {
    const p = { x: 11000, y: 5000 };
    const angle = northAngle(image, p) * Math.PI / 180;
    const north = { x: p.x + 20 * Math.sin(angle), y: p.y - 20 * Math.cos(angle) };
    near(Math.sin(measure(image, p, north).angle * Math.PI / 180), 0);
    assert.ok(skyAt(image, north).dec > skyAt(image, p).dec);
  }
});
