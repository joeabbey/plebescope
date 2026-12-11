import test from 'node:test';
import assert from 'node:assert/strict';
import { skyAt, pixelAt, sexagesimal } from './public/sky.js';
import { requestCatalog, catalogMessage } from './public/inspector.js';
import { catalogQuery, parseCatalog } from './catalog.js';

const roman = { id: 'roman', width: 31000, height: 21000 };
const fornax = { id: 'fornax', width: 30237, height: 19976 };

test('the AVM reference pixel uses a bottom-left one-based FITS origin', () => {
  const center = skyAt(fornax, { x: 13274.5, y: 7733.5 });
  assert.ok(Math.abs(center.ra - 50.6476631048) < 1e-10);
  assert.ok(Math.abs(center.dec + 37.1624376742) < 1e-10);
});

test('off-axis positions match Gaia stars and the Fornax A nucleus', () => {
  // Gaia DR3 positions at catalog epoch vs peaks in the 25% releases.
  // Allow for stellar motion and sampling the peak on a 4-pixel grid.
  for (const [field, x, y, ra, dec] of [
    [roman, 5154, 15334, 53.009251914, -52.325060201],
    [roman, 30118, 18094, 52.835020121, -53.076548454],
    [fornax, 10770, 17194, 51.004507701, -37.255299333],
    [fornax, 21623, 11346, 50.589220190, -37.436373893],
  ]) {
    const p = pixelAt(field, { ra, dec });
    assert.ok(Math.hypot(p.x - x, p.y - y) < 9);
  }
  const galaxy = pixelAt(fornax, { ra: 50.67412083333, dec: -37.2082 });
  assert.ok(Math.hypot(galaxy.x - 14155, galaxy.y - 9128) < 1);
});

test('TAN coordinates round-trip at both corners and subpixel positions', () => {
  for (const field of [roman, fornax]) {
    for (const [x, y] of [[0, 0], [field.width - 1, field.height - 1], [1211.6, 17898.02]]) {
      const pixel = pixelAt(field, skyAt(field, { x, y }));
      assert.ok(Math.hypot(pixel.x - x, pixel.y - y) < 1e-6);
    }
  }
  assert.deepEqual(sexagesimal({ ra: 359.999999, dec: -0.5 }), ['00h 00m 00.00s', '−00° 30′ 00.00″']);
});

test('catalog queries require a calibrated field and bounded numeric input', () => {
  const params = { x: '11183', y: '11209', radius: '10', source: 'simbad' };
  for (const changes of [{ x: '' }, { x: 'NaN' }, { y: '-1' }, { y: '21000' },
    { x: '31000' }, { radius: '1000' }, { source: 'other' }]) {
    assert.equal(catalogQuery(roman, new URLSearchParams({ ...params, ...changes })), undefined);
  }
  for (const field of [{ ...roman, id: 'upload' }, { ...roman, width: 1000 }]) {
    assert.equal(catalogQuery(field, new URLSearchParams(params)), undefined);
  }
  const q = catalogQuery(roman, new URLSearchParams(params));
  assert.equal(q.url.hostname, 'simbad.cfa.harvard.edu');
  assert.ok(Math.abs(q.center.ra - 52.737216) < 0.0005);
  assert.ok(Math.abs(q.center.dec + 52.470283) < 0.0005);
});

test('nearby objects stay separate, ordered by spherical offset with null fields intact', () => {
  const query = { center: { ra: 50, dec: -60 }, radius: 3 };
  const rows = parseCatalog({ ...query, source: 'simbad' }, JSON.stringify({ data: [
    ['Far', 'Galaxy', 50.1, -60], ['B', 'Galaxy', 50.001, -60, null], ['A', 'Star', 50, -60, 0],
  ] }));
  assert.deepEqual(rows.map(r => r.name), ['A', 'B']);
  assert.ok(Math.abs(rows[1].separation - 1.8) < 1e-6);
  assert.equal(rows[1].redshift, null);
  const csv = 'designation,ra,dec,w1mpro,w2mpro\r\nJ123,50,-60,,12.2\r\n';
  const [infrared] = parseCatalog({ ...query, source: 'wise' }, csv);
  assert.equal(infrared.w1, null);
  assert.equal(infrared.w2, 12.2);
  assert.throws(() => parseCatalog({ ...query, source: 'wise' }, '<VOTABLE>error</VOTABLE>'));
});

test('catalog reads recover once and keep local outages distinct from upstream failures', async () => {
  const offline = new TypeError('Failed to fetch');
  const upstream = Object.assign(new Error(), { status: 502 });
  assert.match(catalogMessage(offline, '8885'), /local server.*8885/);
  assert.doesNotMatch(catalogMessage(upstream, '8885'), /local server/);
  await Promise.all([offline, upstream].map(async error => {
    let attempts = 0;
    let retries = 0;
    const request = async () => {
      if (++attempts === 1) throw error;
      return { rows: [] };
    };
    const response = await requestCatalog(request, '/api/catalog/roman', new AbortController().signal, () => retries++);
    assert.equal(attempts, 2);
    assert.equal(retries, 1);
    assert.deepEqual(response.rows, []);
  }));
});

test('switching points cancels a pending retry and invalid searches never retry', async () => {
  const controller = new AbortController();
  const invalid = Object.assign(new Error(), { status: 400 });
  await assert.rejects(requestCatalog(async () => { throw invalid; }, '/api/catalog/roman',
    controller.signal, () => assert.fail('retried invalid query')), invalid);
  let attempts = 0;
  const request = async () => {
    attempts++;
    throw new TypeError('Failed to fetch');
  };
  await assert.rejects(requestCatalog(request, '/api/catalog/roman', controller.signal,
    () => controller.abort()), { name: 'AbortError' });
  assert.equal(attempts, 1);
});
