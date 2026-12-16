import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveField } from './public/fields.js';
import { lensReferences } from './public/lens-references.js';
import { skyAt } from './public/sky.js';

test('published Roman lens positions land inside the existing reference crop', () => {
  const image = resolveField('roman');
  const crop = image.reference;
  const references = lensReferences(image);
  assert.deepEqual(references.map(point => point.id), ['1.11', '1.12', '1.13']);
  const expected = [[115.40, 31.39], [151.43, 60.28], [177.51, 135.52]];
  for (const [index, point] of references.entries()) {
    const x = point.x - crop.x;
    const y = point.y - crop.y;
    assert.ok(x > 0 && x < crop.width && y > 0 && y < crop.height);
    assert.ok(Math.abs(x - expected[index][0]) < 0.01);
    assert.ok(Math.abs(y - expected[index][1]) < 0.01);
    const sky = skyAt(image, point);
    assert.ok(Math.abs(sky.ra - point.ra) < 1e-9);
    assert.ok(Math.abs(sky.dec - point.dec) < 1e-9);
  }
});

test('no published markers on other fields or differently sized images', () => {
  assert.deepEqual(lensReferences(resolveField('fornax')), []);
  assert.deepEqual(lensReferences({ ...resolveField('roman'), width: 2048 }), []);
  assert.deepEqual(lensReferences(), []);
});
