import { fields } from './public/fields.js';
import { skyBox } from './public/sky.js';
import { pairedCutout } from './paired.js';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { scanPyramid } from './detector.js';
import { anomalies, galaxies, galaxyCatalogue, galaxyClusters, galaxyMergers } from './sky-scan.js';
import { supernovaCandidates } from './transients.js';
import { extractTileRegion, extractSpikePatch, prepareSpikeReduction, renderSpikeReduction } from './spike-overlay.js';
import { surveyImage, surveyQuery } from './survey.js';
import { catalogQuery, lookup, overlayRows } from './catalog.js';
import { parseRegion } from './public/discovery.js';
import { openImagery, sendImage, validTile } from './imagery.js';
import { modes } from './public/modes.js';

const root = fileURLToPath(new URL('.', import.meta.url));
const cache = await mkdtemp(join(tmpdir(), 'plebescope-'));
const images = new Map();
const tileSize = 512;
const overlap = 64;
const tileHost = 'https://stsci-opo.org/';
const samples = new Map([...fields].map(([id, image]) => [id, { image, source: image.source }]));
const assets = new Map([
  ['/', ['public/index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['public/style.css', 'text/css; charset=utf-8']],
  ['/fields.js', ['public/fields.js', 'text/javascript; charset=utf-8']],
  ['/library.js', ['public/library.js', 'text/javascript; charset=utf-8']],
  ['/viewer.js', ['public/viewer.js', 'text/javascript; charset=utf-8']],
  ['/darkroom.js', ['public/darkroom.js', 'text/javascript; charset=utf-8']],
  ['/discovery.js', ['public/discovery.js', 'text/javascript; charset=utf-8']],
  ['/observatory.js', ['public/observatory.js', 'text/javascript; charset=utf-8']],
  ['/sky.js', ['public/sky.js', 'text/javascript; charset=utf-8']],
  ['/inspector.js', ['public/inspector.js', 'text/javascript; charset=utf-8']],
  ['/explore.js', ['public/explore.js', 'text/javascript; charset=utf-8']],
  ['/modes.js', ['public/modes.js', 'text/javascript; charset=utf-8']],
  ['/openseadragon.js', ['node_modules/openseadragon/build/openseadragon/openseadragon.min.js', 'text/javascript; charset=utf-8']],
]);

const port = Number(process.env.PLEBESCOPE_PORT ?? process.env.LENS_VIEWER_PORT ?? 8884);
// Keep uploads in the disposable session tree. Use a separate directory per
// listener so tests and secondary instances cannot evict live scan inputs.
const cacheRoot = process.env.PLEBESCOPE_CACHE_DIR ??
  (port ? join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'plebescope', String(port)) : '');
const imagery = await openImagery(cacheRoot);
let processing = false;
const samplePyramids = new Map();
let spikeModel;

function respond(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function makePyramid(path, file) {
  const info = await sharp(file, { limitInputPixels: false, sequentialRead: true }).metadata();
  if (!['jpeg', 'png'].includes(info.format)) throw new Error('Choose a JPEG or PNG image.');
  const swap = [5, 6, 7, 8].includes(info.orientation);
  const width = swap ? info.height : info.width;
  const height = swap ? info.width : info.height;
  return writePyramid(path, sharp(file, { limitInputPixels: false, sequentialRead: true }).autoOrient(), width, height);
}

async function writePyramid(path, pixels, width, height) {
  await pixels
    .flatten({ background: '#000000' })
    .jpeg({ quality: 94, chromaSubsampling: '4:4:4' })
    .tile({ size: tileSize, overlap, layout: 'dz', skipBlanks: -1 })
    .toFile(join(path, 'image.dz'));
  return { path: join(path, 'image_files'), width, height, tileSize, overlap };
}

async function acceptImage(req, res) {
  if (!['image/jpeg', 'image/png'].includes(req.headers['content-type'])) {
    respond(res, { error: 'Choose a JPEG or PNG image.' }, 415);
    return;
  }
  const id = randomUUID();
  const path = join(cache, id);
  await mkdir(path);
  try {
    const file = join(path, 'source');
    // Associate bookmarks with the same image across sessions without storing its contents.
    const digest = createHash('sha256');
    await pipeline(req, async function* (chunks) {
      for await (const chunk of chunks) {
        digest.update(chunk);
        yield chunk;
      }
    }, createWriteStream(file));
    let name;
    try { name = decodeURIComponent(req.headers['x-file-name'] ?? 'Image'); }
    catch { name = 'Image'; }
    const pyramid = await makePyramid(path, file);
    await rm(file);
    images.set(id, { ...pyramid });
    const { width, height } = pyramid;
    respond(res, { id, name, fingerprint: digest.digest('hex'), width, height, tileSize, overlap, format: 'jpeg', tiles: `/tiles/${id}/` });
  } catch (error) {
    await rm(path, { recursive: true, force: true });
    if (!res.destroyed) respond(res, { error: error.message }, 422);
  }
}

// Simultaneous opens, scans and comparisons share a single preparation.
// A failed download must not prevent a later retry.
function pyramidFor(image) {
  if (!samplePyramids.has(image.id)) {
    samplePyramids.set(image.id, imagery.pyramid(image, response => prepareSample(image, response)).catch(error => {
      samplePyramids.delete(image.id);
      throw error;
    }));
  }
  return samplePyramids.get(image.id);
}

async function prepareSample(image, response) {
  const path = await mkdtemp(join(cache, 'sample-'));
  try {
    const file = join(path, 'source');
    await pipeline(Readable.fromWeb(response.body), createWriteStream(file));
    const pyramid = await makePyramid(path, file);
    await rm(file);
    if (!image.source && (pyramid.width !== image.width || pyramid.height !== image.height)) {
      throw new Error('The release dimensions changed. Check the field calibration.');
    }
    return pyramid;
  } catch (error) {
    await rm(path, { recursive: true, force: true });
    throw error;
  }
}

async function runScan(pyramid, mode, reference, key) {
  pyramid.scans ??= new Map();
  if (pyramid.scans.has(key)) return pyramid.scans.get(key);
  let candidates;
  if (mode === 'lenses') {
    candidates = await scanPyramid(pyramid);
  } else if (mode === 'supernovae') {
    candidates = await supernovaCandidates(pyramid, reference);
  } else {
    pyramid.catalogue ??= await galaxyCatalogue(pyramid);
    const detectors = { anomalies, galaxies, clusters: galaxyClusters, mergers: galaxyMergers };
    candidates = detectors[mode](pyramid.catalogue, pyramid);
  }
  pyramid.scans.set(key, candidates);
  return candidates;
}

function toDisplayCoordinates(candidates, image, pyramid) {
  const x = image.width / pyramid.width;
  const y = image.height / pyramid.height;
  return candidates.map(item => ({
    ...item, x: item.x * x, y: item.y * y, width: item.width * x, height: item.height * y,
  }));
}

function exampleTileUrl(example, level, file) {
  return `${tileHost}${example.source}/manifest_files/${level}/${file}`;
}

function tileReader(image, example) {
  return async (level, column, row) => {
    if (!example?.source) {
      const pyramid = example ? await pyramidFor(image) : image;
      return join(pyramid.path, String(level), `${column}_${row}.jpeg`);
    }
    const file = `${column}_${row}.${image.format}`;
    return (await imagery.get(exampleTileUrl(example, level, file))).data;
  };
}

// Re-tile only the selected patch so every detector gets the same 64px overlap
// across seams, even for Roman tiles with only one pixel of overlap.
async function scanRegion(image, example, region, mode, reference) {
  const path = await mkdtemp(join(cache, 'region-'));
  async function crop(input, source, name) {
    const dest = join(path, name);
    await mkdir(dest);
    const { rgb, width, height } = await extractTileRegion(input, region, tileReader(input, source));
    return writePyramid(dest, sharp(rgb, { raw: { width, height, channels: 3 } }), width, height);
  }
  try {
    const pyramid = await crop(image, example, 'target');
    const earlier = mode === 'supernovae' ? await crop(reference, undefined, 'reference') : undefined;
    const found = await runScan(pyramid, mode, earlier, mode);
    return found.map(box => ({ ...box, x: box.x + region.x, y: box.y + region.y }));
  } finally {
    await rm(path, { recursive: true, force: true });
  }
}

async function loadSpikeModel(image, example, center, radius) {
  const readTile = tileReader(image, example);
  const maxReach = Math.min(radius, Math.max(image.width, image.height));
  const initialScale = maxReach > 1200 ? 2 : 1;
  for (let scale = initialScale; scale >= 1; scale /= 2) {
    const reach = Math.min(1200, Math.ceil(radius / scale));
    const patch = await extractSpikePatch(image, center, readTile, { radius: reach + 30, scale });
    const model = prepareSpikeReduction(patch, center, reach);
    if (model) return model;
    // Compact stars can lose their spike signature when downsampled.
  }
  return null;
}

async function prepareSpikePreview(id, image, example, center, { radius, intensity, glow, coreRadius }) {
  const key = `${id}/${center.x}/${center.y}/${radius}`;
  if (spikeModel?.key !== key) {
    const model = await loadSpikeModel(image, example, center, radius);
    if (!model) return null;
    spikeModel = { key, model };
  }
  const preview = await renderSpikeReduction(spikeModel.model, intensity / 100, glow / 100, coreRadius);
  if (!preview) return { png: null };
  const { scale } = spikeModel.model.patch;
  const x = preview.x * scale;
  const y = preview.y * scale;
  return {
    x, y, width: Math.min(preview.width * scale, image.width - x),
    height: Math.min(preview.height * scale, image.height - y), png: preview.png.toString('base64'),
  };
}

async function serveFile(res, path, type, policy = 'no-cache') {
  const file = createReadStream(path);
  try {
    await new Promise((resolve, reject) => file.once('open', resolve).once('error', reject));
    res.writeHead(200, {
      'Content-Type': type,
      'Cache-Control': policy,
    });
    await pipeline(file, res);
  } catch (error) {
    if (!res.headersSent && !res.destroyed) respond(res, { error: 'File unavailable.' }, error.code === 'ENOENT' ? 404 : 500);
  }
}

let draining = false;
const active = new Set();
const server = createServer((req, res) => {
  if (draining && req.method !== 'GET') {
    res.setHeader('Retry-After', '10');
    return respond(res, { error: 'Restarting after the current job. Please retry shortly.' }, 503);
  }
  const job = handle(req, res);
  active.add(job);
  job.finally(() => active.delete(job));
});

async function handle(req, res) {
  try {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    if (req.method === 'GET' && assets.has(path)) {
      const [file, type] = assets.get(path);
      await serveFile(res, join(root, file), type);
      return;
    }
    const sample = samples.get(path.startsWith('/api/') ? path.slice(5) : '');
    if (req.method === 'GET' && sample) {
      if (!sample.source) await pyramidFor(sample.image);
      respond(res, sample.image);
      return;
    }
    const preview = path.match(/^\/preview\/([a-z0-9-]+)$/);
    if (req.method === 'GET' && preview) {
      const image = fields.get(preview[1]);
      if (!image?.preview) return respond(res, { error: 'Unknown preview.' }, 404);
      sendImage(res, await imagery.get(image.preview, true), 'image/jpeg');
      return;
    }
    const survey = path.match(/^\/api\/survey\/([a-z0-9-]+)$/);
    if (req.method === 'GET' && survey) {
      const image = fields.get(survey[1]);
      if (!image) return respond(res, { error: 'Unknown field.' }, 404);
      if (url.searchParams.get('band') === 'paired') {
        const other = fields.get(image.paired);
        const area = skyBox(image, url.searchParams.get('box'));
        if (!other || !area) return respond(res, { error: 'Invalid comparison.' }, 400);
        const png = await pairedCutout(image, other, area, tileReader(other, samples.get(other.id)));
        if (!png) return respond(res, { error: 'No overlap.' }, 422);
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=3600' });
        res.end(png);
        return;
      }
      const query = surveyQuery(image, url.searchParams);
      if (!query) return respond(res, { error: 'Invalid survey area or band.' }, 400);
      const controller = new AbortController();
      res.once('close', () => controller.abort());
      try {
        const bytes = await surveyImage(query, controller.signal);
        if (!bytes) return respond(res, { error: 'No detail in this survey area.' }, 422);
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=3600' });
        res.end(bytes);
      } catch {
        if (!res.destroyed) respond(res, { error: 'Survey unavailable.' }, 502);
      }
      return;
    }
    const catalog = path.match(/^\/api\/catalog\/([a-z0-9-]+)$/);
    if (req.method === 'GET' && catalog) {
      const image = fields.get(catalog[1]);
      if (!image) return respond(res, { error: 'Unknown field.' }, 404);
      const query = catalogQuery(image, url.searchParams);
      if (!query) return respond(res, { error: 'Invalid catalog search.' }, 400);
      const controller = new AbortController();
      res.once('close', () => controller.abort());
      try {
        const rows = await lookup(query, controller.signal);
        respond(res, query.overlay ? overlayRows(query, rows) : { rows });
      } catch {
        if (!res.destroyed) respond(res, { error: 'Catalog unavailable. Try again.' }, 502);
      }
      return;
    }
    const tile = path.match(/^\/tiles\/([a-z0-9-]+)\/(\d{1,2})\/(\d{1,6}_\d{1,6}\.(jpe?g|png))$/);
    if (req.method === 'GET' && tile) {
      const [, id, level, file, format] = tile;
      const example = samples.get(id);
      if (example && !validTile(example.image, level, file)) {
        return respond(res, { error: 'Unknown tile.' }, 404);
      }
      if (example?.source) {
        const tile = await imagery.get(exampleTileUrl(example, level, file));
        sendImage(res, tile, format === 'png' ? 'image/png' : 'image/jpeg');
      } else if (example) {
        const pyramid = await pyramidFor(example.image);
        await serveFile(res, join(pyramid.path, level, file), 'image/jpeg', 'private, max-age=3600');
      } else if (images.has(id)) {
        await serveFile(res, join(images.get(id).path, level, file), 'image/jpeg', 'private, no-store');
      } else {
        respond(res, { error: 'Image unavailable.' }, 404);
      }
      return;
    }
    const reduce = path.match(/^\/api\/reduce-spikes\/([a-z0-9-]+)$/);
    if (req.method === 'POST' && reduce) {
      const example = samples.get(reduce[1]);
      const image = example?.image ?? images.get(reduce[1]);
      if (!image) {
        respond(res, { error: 'Image unavailable.' }, 404);
        return;
      }
      const x = Number(url.searchParams.get('x') ?? NaN);
      const y = Number(url.searchParams.get('y') ?? NaN);
      if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= image.width || y >= image.height) {
        respond(res, { error: 'Select a star inside the image.' }, 400);
        return;
      }
      const radius = Number(url.searchParams.get('radius') ?? 600);
      const intensity = Number(url.searchParams.get('intensity') ?? 90);
      const glow = Number(url.searchParams.get('glow') ?? 0);
      const coreRadius = Number(url.searchParams.get('core') ?? 16);
      if (!Number.isInteger(radius) || radius < 200 || radius > 2400
        || !Number.isInteger(coreRadius) || coreRadius < 4 || coreRadius > 96
        || [intensity, glow].some(value => !Number.isInteger(value) || value < 0 || value > 100)) {
        respond(res, { error: 'Use a spike radius of 200–2400 px, a core radius of 4–96 px, and strengths of 0–100%.' }, 400);
        return;
      }
      if (processing) {
        respond(res, { error: 'An image is already being processed. Try again shortly.' }, 409);
        return;
      }
      processing = true;
      try {
        const preview = await prepareSpikePreview(reduce[1], image, example, { x, y }, { radius, intensity, glow, coreRadius });
        if (preview) respond(res, preview);
        else respond(res, { error: 'No diffraction pattern found. Click closer to the center of a bright star.' }, 422);
      } finally {
        processing = false;
      }
      return;
    }
    const scan = path.match(/^\/api\/scan\/([a-z0-9-]+)$/);
    if (req.method === 'POST' && (path === '/api/image' || scan)) {
      const mode = url.searchParams.get('mode') ?? 'lenses';
      const referenceId = url.searchParams.get('reference');
      const reference = images.get(referenceId);
      if (scan && !Object.hasOwn(modes, mode)) {
        respond(res, { error: 'Choose a detection mode.' }, 400);
        return;
      }
      if (scan && mode === 'supernovae') {
        const later = images.get(scan[1]);
        if (!later || !reference || referenceId === scan[1]) {
          respond(res, { error: 'Choose separate earlier and later local images.' }, 400);
          return;
        }
        if (later.width !== reference.width || later.height !== reference.height) {
          respond(res, { error: 'Both images must have the same pixel dimensions and be aligned to the same sky.' }, 422);
          return;
        }
      }
      if (processing) {
        respond(res, { error: 'An image is already being processed. Try again shortly.' }, 409);
        return;
      }
      processing = true;
      try {
        if (!scan) {
          await acceptImage(req, res);
        } else if (url.searchParams.has('region')) {
          const example = samples.get(scan[1]);
          const image = example?.image ?? images.get(scan[1]);
          if (!image) return respond(res, { error: 'Image unavailable.' }, 404);
          const region = parseRegion(url.searchParams.get('region'), image);
          if (!region) return respond(res, { error: 'Choose an area at least 96 px across and up to 12 megapixels.' }, 400);
          const candidates = await scanRegion(image, example, region, mode, reference);
          respond(res, { candidates });
        } else if (samples.has(scan[1])) {
          const id = scan[1];
          const example = samples.get(id);
          if (!example.image.file) return respond(res, { error: 'Use a regional scan on this mosaic.' }, 400);
          const pyramid = await pyramidFor(example.image);
          const candidates = await runScan(pyramid, mode, undefined, mode);
          respond(res, { candidates: toDisplayCoordinates(candidates, example.image, pyramid) });
        } else if (images.has(scan[1])) {
          const image = images.get(scan[1]);
          const key = mode === 'supernovae' ? `${mode}:${referenceId}` : mode;
          respond(res, { candidates: await runScan(image, mode, reference, key) });
        } else {
          respond(res, { error: 'Image unavailable.' }, 404);
        }
      } finally {
        processing = false;
      }
      return;
    }
    respond(res, { error: 'Page unavailable.' }, 404);
  } catch (error) {
    if (!res.headersSent && !res.destroyed) respond(res, { error: error.message }, 502);
    else if (!res.destroyed) res.destroy();
  }
}

server.listen(port, '127.0.0.1', () => console.log(`Plebescope · http://127.0.0.1:${server.address().port}`));
async function shutdown() {
  if (draining) return;
  draining = true;
  console.log('Draining active requests before shutdown');
  // A disconnected client can leave a scan running after its socket closes.
  // Let it finish before removing the working directory. Keep serving the
  // viewer while the existing scan completes, but refuse new POSTs.
  await Promise.allSettled(active);
  await new Promise(resolve => server.close(resolve));
  await Promise.allSettled(active);
  await imagery.close();
  await rm(cache, { recursive: true, force: true });
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, shutdown);
