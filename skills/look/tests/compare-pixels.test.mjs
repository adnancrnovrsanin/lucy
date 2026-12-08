import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadPixels } from '../scripts/lib/pixels.mjs';

const fixture = (name) => readFileSync(fileURLToPath(new URL(`./fixtures/compare/png/${name}`, import.meta.url)));
const solid = (width, height, rgba) => ({ width, height, data: Uint8Array.from({ length: width * height * 4 }, (_, i) => rgba[i % 4]) });
const paint = (image, x, y, rgba) => image.data.set(rgba, (y * image.width + x) * 4);
const WHITE = [255, 255, 255, 255];
const BLACK = [0, 0, 0, 255];
const px = await loadPixels(); // the first run on a machine fetches the pinned packages

test('a missing npm fetch names both pinned packages', async () => {
  await assert.rejects(loadPixels({ resolvePinned: () => null }), /^Error: npm could not fetch pngjs@7\.0\.0 and pixelmatch@8\.0\.0$/);
});

test('the fixtures are the PNG variants they claim to be', () => {
  assert.equal(fixture('palette.png')[25], 3); // color type
  assert.equal(fixture('gray.png')[25], 0);
  assert.equal(fixture('gray16.png')[24], 16); // bit depth
  assert.equal(fixture('interlaced.png')[28], 1); // interlace
});

test('PNGs written outside pngjs decode to 8-bit RGBA', () => {
  for (const [name, left, right] of [['palette.png', [255, 0, 0, 255], [0, 0, 255, 255]], ['gray.png', BLACK, WHITE], ['gray16.png', BLACK, WHITE], ['interlaced.png', [255, 0, 0, 255], [0, 0, 255, 255]]]) {
    const image = px.decode(fixture(name));
    assert.deepEqual([image.width, image.height], [4, 4], name);
    assert.deepEqual([...image.data.subarray(0, 4)], left, name);
    assert.deepEqual([...image.data.subarray(image.data.length - 4)], right, name);
  }
});

test('a JPEG does not decode', () => {
  assert.throws(() => px.decode(fixture('photo.jpg')));
});

test('an encoded image decodes to the same pixels', () => {
  const image = solid(3, 2, [10, 20, 30, 255]);
  assert.deepEqual([...px.decode(px.encode(image)).data], [...image.data]);
});

test('identical images differ in no pixel, and the diff image has their size', () => {
  const result = px.diff(solid(10, 10, WHITE), solid(10, 10, WHITE), { threshold: 0.1, ignore: [] });
  assert.deepEqual([result.differing, result.total], [0, 100]);
  const diff = px.decode(result.png);
  assert.deepEqual([diff.width, diff.height], [10, 10]);
});

test('the threshold decides whether a faint change counts', () => {
  const candidate = solid(10, 10, WHITE);
  paint(candidate, 5, 5, [250, 250, 250, 255]);
  assert.equal(px.diff(solid(10, 10, WHITE), candidate, { threshold: 0.1, ignore: [] }).differing, 0);
  assert.equal(px.diff(solid(10, 10, WHITE), candidate, { threshold: 0, ignore: [] }).differing, 1);
});

test('pixels inside an ignore rectangle never count', () => {
  const candidate = solid(10, 10, WHITE);
  paint(candidate, 1, 1, BLACK);
  paint(candidate, 8, 8, BLACK);
  assert.equal(px.diff(solid(10, 10, WHITE), candidate, { threshold: 0.1, ignore: [{ x: 0, y: 0, width: 3, height: 3, reason: 'clock' }] }).differing, 1);
});

test('an anti-aliased edge between two flat areas is not counted, a solid block is', () => {
  const halves = () => { const image = solid(10, 10, WHITE); for (let y = 0; y < 10; y++) for (let x = 0; x < 5; x++) paint(image, x, y, BLACK); return image; };
  const edged = halves();
  for (let y = 0; y < 10; y++) paint(edged, 5, y, [128, 128, 128, 255]);
  assert.equal(px.diff(halves(), edged, { threshold: 0.1, ignore: [] }).differing, 0);
  const block = solid(10, 10, WHITE);
  for (let y = 3; y < 6; y++) for (let x = 3; x < 6; x++) paint(block, x, y, BLACK);
  assert.equal(px.diff(solid(10, 10, WHITE), block, { threshold: 0.1, ignore: [] }).differing, 9);
});

test('images of different sizes are not diffed', () => {
  assert.throws(() => px.diff(solid(10, 10, WHITE), solid(10, 11, WHITE), { threshold: 0.1, ignore: [] }));
});
