import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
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
import { modes } from './public/modes.js';

const root = fileURLToPath(new URL('.', import.meta.url));
const cache = await mkdtemp(join(tmpdir(), 'plebescope-'));
const images = new Map();
const tileSize = 512;
const overlap = 64;
const credit = 'NASA, Caltech/IPAC, STScI';
const tileHost = 'https://stsci-opo.org/';
const nasaImages = 'https://assets.science.nasa.gov/content/dam/science/missions/rst/releases/2026/12/';
const samples = new Map([
  ['roman', {
    source: 'STScI-01M8G3A09A2C9YBP30DJNDAQNK',
    jpeg: 'STScI-01M8YEM6DKGDVYNZAXYC0F3DBX.jpg',
    image: {
      id: 'roman', name: 'Abell 3128', width: 31000, height: 21000,
      tileSize: 256, overlap: 1, format: 'jpg', tiles: '/tiles/roman/', credit,
      reference: { id: 'nasa-lens', x: 11060, y: 11102, width: 246, height: 214 },
      spikeExample: { x: 12672, y: 7904 },
    },
  }],
  ['fornax', {
    source: 'STScI-01M89HW1PJ88FH3T7X9EATNR95',
    jpeg: 'STScI-01M90ZZTSTZEH4SZN6SVCJZVN4.jpg/jcr:content/renditions/100.jpg',
    image: {
      id: 'fornax', name: 'Fornax A', width: 30237, height: 19976,
      tileSize: 256, overlap: 1, format: 'png', tiles: '/tiles/fornax/', credit,
      reference: { id: 'nasa-lens', x: 6000, y: 17930, width: 124, height: 116 },
      interactingPair: { id: 'nasa-pair', x: 2190, y: 15520, width: 255, height: 132 },
      spikeExample: { x: 25665, y: 8896 },
    },
  }],
]);
const assets = new Map([
  ['/', ['public/index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['public/style.css', 'text/css; charset=utf-8']],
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
let processing = false;
const samplePyramids = new Map();
let spikeModel;

function respond(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function makePyramid(path, file) {
  const info = await sharp(file, { limitInputPixels: false, sequentialRead: true }).metadata();
  if (info.format !== 'jpeg') throw new Error('Choose a JPEG image.');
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
  if (req.headers['content-type'] !== 'image/jpeg') {
    respond(res, { error: 'Choose a JPEG image.' }, 415);
    return;
  }
  const id = randomUUID();
  const path = join(cache, id);
  await mkdir(path);
  try {
    const file = join(path, 'source.jpg');
    // Associate bookmarks with the same JPEG across sessions without storing its contents.
    const digest = createHash('sha256');
    await pipeline(req, async function* (chunks) {
      for await (const chunk of chunks) {
        digest.update(chunk);
        yield chunk;
      }
    }, createWriteStream(file));
    let name;
    try { name = decodeURIComponent(req.headers['x-file-name'] ?? 'Image.jpg'); }
    catch { name = 'Image.jpg'; }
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

async function prepareSample({ jpeg }) {
  const path = await mkdtemp(join(cache, 'sample-'));
  try {
    const file = join(path, 'source.jpg');
    const response = await fetch(nasaImages + jpeg, { signal: AbortSignal.timeout(300_000) });
    if (!response.ok) throw new Error('NASA’s example JPEG is temporarily unavailable.');
    await pipeline(Readable.fromWeb(response.body), createWriteStream(file));
    const pyramid = await makePyramid(path, file);
    await rm(file);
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
    if (!example) return join(image.path, String(level), `${column}_${row}.jpeg`);
    const file = `${column}_${row}.${image.format}`;
    const response = await fetch(exampleTileUrl(example, level, file), { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error('Could not read all image tiles for this area.');
    return Buffer.from(await response.arrayBuffer());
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

async function serveFile(res, path, type, cached = false) {
  const file = createReadStream(path);
  try {
    await new Promise((resolve, reject) => file.once('open', resolve).once('error', reject));
    res.writeHead(200, {
      'Content-Type': type,
      'Cache-Control': cached ? 'private, max-age=3600' : 'no-cache',
    });
    await pipeline(file, res);
  } catch (error) {
    if (!res.headersSent && !res.destroyed) respond(res, { error: 'File unavailable.' }, error.code === 'ENOENT' ? 404 : 500);
  }
}

const server = createServer(async (req, res) => {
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
      respond(res, sample.image);
      return;
    }
    const survey = path.match(/^\/api\/survey\/(roman|fornax)$/);
    if (req.method === 'GET' && survey) {
      const query = surveyQuery(samples.get(survey[1]).image, url.searchParams);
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
    const catalog = path.match(/^\/api\/catalog\/(roman|fornax)$/);
    if (req.method === 'GET' && catalog) {
      const query = catalogQuery(samples.get(catalog[1]).image, url.searchParams);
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
      if (example?.image.format === format) {
        const url = exampleTileUrl(example, level, file);
        const upstream = await fetch(url, { signal: AbortSignal.timeout(15_000) });
        if (!upstream.ok) {
          respond(res, { error: 'STScI tile unavailable.' }, upstream.status);
          return;
        }
        const type = format === 'png' ? 'image/png' : 'image/jpeg';
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'private, max-age=86400' });
        await pipeline(Readable.fromWeb(upstream.body), res);
      } else if (images.has(id)) {
        await serveFile(res, join(images.get(id).path, level, file), 'image/jpeg', true);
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
          respond(res, { error: 'Choose separate earlier and later local JPEGs.' }, 400);
          return;
        }
        if (later.width !== reference.width || later.height !== reference.height) {
          respond(res, { error: 'Both JPEGs must have the same pixel dimensions and be aligned to the same sky.' }, 422);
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
          if (!samplePyramids.has(id)) samplePyramids.set(id, await prepareSample(example));
          const pyramid = samplePyramids.get(id);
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
});

server.listen(port, '127.0.0.1', () => console.log(`Plebescope · http://127.0.0.1:${server.address().port}`));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    server.close();
    await rm(cache, { recursive: true, force: true });
    process.exit();
  });
}
