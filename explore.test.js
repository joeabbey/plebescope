import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeFrame, decodeFrame, thumbnailTiles, fieldStops } from './public/explore.js';

const image = {
  width: 31000, height: 21000, id: 'roman',
  tiles: '/tiles/roman/', tileSize: 256, overlap: 1, format: 'jpg',
};

test('view links round-trip the framing including edges outside the field', () => {
  const bounds = { x: -16.124, y: 492.003, width: 492.01, height: 410 };
  const query = new URLSearchParams({ view: encodeFrame(bounds) });
  assert.deepEqual(decodeFrame(new URLSearchParams(query.toString()).get('view'), image),
    { x: -16.12, y: 492, width: 492.01, height: 410 });
});

test('invalid and out-of-field links fall back to the default view', () => {
  for (const value of [null, '', '1,0,0,20', '0,0,1,-2', '0,,1,2', 'NaN,0,2,3',
    '1,2,3,4,5', '-50,20,49,40', '0,21000,1,1', '0,0,1e90,10', '1,1,900000000,2']) {
    assert.equal(decodeFrame(value, image), undefined);
  }
});

test('field stops use the actual reference centers and skip missing targets', () => {
  const reference = { x: 11060, y: 11102, width: 246, height: 214 };
  const [lens, star] = fieldStops({ ...image, reference, spikeExample: { x: 12672, y: 7904 } });
  assert.deepEqual(decodeFrame(lens.frame, image), { x: 10937, y: 10963, width: 492, height: 492 });
  const frame = decodeFrame(star.frame, image);
  assert.equal(frame.x + frame.width / 2, 12672);
  assert.deepEqual(fieldStops(image), []);
});

test('thumbnails sample at most four tiles and skip the duplicated DZI edges', () => {
  const near = thumbnailTiles(image, { x: 200, y: 200, width: 112, height: 112 }, 112);
  assert.equal(near.length, 4);
  assert.deepEqual(near[3], { src: '/tiles/roman/15/1_1.jpg', left: 1, top: 1, x: 56, y: 56, scale: 1 });
  const far = thumbnailTiles(image, { x: -1000, y: 0, width: 33000, height: 21000 }, 112);
  assert.equal(far.length, 1);
  assert.equal(far[0].src, '/tiles/roman/8/0_0.jpg');
  const local = thumbnailTiles({ ...image, tileSize: 512, overlap: 64, format: 'jpeg' },
    { x: 500, y: 500, width: 130, height: 130 }, 112);
  assert.equal(local[3].left, 64);
  assert.equal(local[3].top, 64);
  assert.equal(local[3].x, 12 * (112 / 130));
});

test('rotated frames round-trip through links without changing the unrotated camera extent', () => {
  const frame = { x: 250, y: 900, width: 200, height: 550, rotation: 318.1 };
  assert.deepEqual(decodeFrame(encodeFrame(frame), image), frame);
  assert.equal(encodeFrame({ ...frame, rotation: -41.9 }), encodeFrame(frame));
  assert.equal(encodeFrame({ ...frame, rotation: 360 }), '250,900,200,550');
  for (const suffix of ['~r0', '~r3600', '~r60.5', '~r3~r4', '~r-1', '~rNaN']) {
    assert.equal(decodeFrame('250,900,200,550' + suffix, image), undefined);
  }
});
