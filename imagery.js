import fs, { access, cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import sharp from 'sharp';

const MiB = 1024 ** 2;
const day = 86400;
const agent = 'Plebescope/1.0 (https://github.com/joeabbey/plebescope)';

// Cache only fixed public release assets. Never forward viewer credentials.
function freshness(headers, previous) {
  const control = headers.get('cache-control') ?? previous?.control ?? '';
  const ttl = Number(control.match(/(?:^|,)\s*s-maxage=(\d+)/i)?.[1] ??
    control.match(/(?:^|,)\s*max-age=(\d+)/i)?.[1] ?? day);
  const age = Number(headers.get('age') ?? 0);
  const seconds = /\bno-cache\b/i.test(control) ? 0 : Math.max(0, Math.min(day, ttl - age));
  return {
    control, expires: Date.now() + seconds * 1000,
    etag: headers.get('etag') ?? previous?.etag,
    modified: headers.get('last-modified') ?? previous?.modified,
    store: !/\b(private|no-store)\b/i.test(control) && headers.get('vary') !== '*',
  };
}

async function request(url, previous, timeout) {
  const headers = { 'User-Agent': agent };
  if (previous?.etag) headers['If-None-Match'] = previous.etag;
  else if (previous?.modified) headers['If-Modified-Since'] = previous.modified;
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(timeout) });
  if (response.status === 304 && previous) return { meta: freshness(response.headers, previous) };
  if (response.status !== 200 || !/^image\/(png|jpeg)\b/i.test(response.headers.get('content-type'))) {
    await response.body?.cancel();
    throw new Error('Release image unavailable.');
  }
  return { response, meta: freshness(response.headers) };
}

// Public tiles, survey cutouts and gallery previews share one bounded cache.
// Keep eviction indexed and cap the database itself, including free pages.
async function openTiles(path, bytes) {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(path);
  try {
    db.exec(`PRAGMA busy_timeout=500;
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=NORMAL;
      PRAGMA max_page_count=${Math.floor(bytes / 4096)};
      CREATE TABLE IF NOT EXISTS images (
        url TEXT PRIMARY KEY, accessed INTEGER, metadata TEXT, data BLOB
      );
      CREATE INDEX IF NOT EXISTS lru ON images(accessed)`);
    const get = db.prepare('SELECT metadata,data FROM images WHERE url=?');
    const touch = db.prepare('UPDATE images SET accessed=? WHERE url=?');
    const put = db.prepare('INSERT OR REPLACE INTO images VALUES(?,?,?,?)');
    const remove = db.prepare('DELETE FROM images WHERE url=?');
    const prune = db.prepare('DELETE FROM images WHERE rowid IN (SELECT rowid FROM images ORDER BY accessed LIMIT 128)');
    return {
      get(url) {
        const row = get.get(url);
        if (!row) return;
        touch.run(Date.now(), url);
        return { meta: JSON.parse(row.metadata), data: Buffer.from(row.data) };
      },
      put(url, meta, data) {
        if (!meta.store || data.length > bytes / 4) return remove.run(url);
        const save = () => put.run(url, Date.now(), JSON.stringify(meta), data);
        try { save(); }
        catch (error) {
          if (error.errcode !== 13) throw error; // SQLITE_FULL
          prune.run();
          save();
        }
      },
      close() { db.close(); },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

export function validTile(image, level, file) {
  const match = /^(0|[1-9]\d*)_(0|[1-9]\d*)\.(jpe?g|png)$/.exec(file);
  const max = Math.ceil(Math.log2(Math.max(image.width, image.height)));
  if (!match || match[3] !== image.format || !/^(0|[1-9]\d*)$/.test(level) || Number(level) > max) return false;
  const span = image.tileSize * 2 ** (max - Number(level));
  return Number(match[1]) * span < image.width && Number(match[2]) * span < image.height;
}

// systemd PrivateTmp can put the work tree on another mount. In that
// case copy into a hidden staging directory, then publish by rename.
async function publish(dir, destination, library) {
  try {
    await fs.rename(dir, destination);
  } catch (error) {
    if (error.code !== 'EXDEV') throw error;
    const stage = await mkdtemp(join(library, '.building-'));
    try {
      await cp(dir, stage, { recursive: true });
      await fs.rename(stage, destination);
    } catch (failure) {
      await rm(stage, { recursive: true, force: true });
      throw failure;
    }
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function openImagery(directory, { tileBytes = 512 * MiB, pyramidBytes = 3072 * MiB } = {}) {
  let tiles;
  if (directory) {
    try {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      tiles = await openTiles(join(directory, 'tiles.sqlite'), tileBytes);
    } catch (error) {
      console.warn('Persistent tile cache unavailable:', error.message);
    }
  }

  // Pan, gallery, regional scan and spike requests share one fetch per URL.
  const pending = new Map();
  const waiting = [];
  let running = 0;
  async function small(url, preview) {
    let old;
    try { old = tiles?.get(url); }
    catch (error) { console.warn('Tile cache read failed:', error.message); }
    if (old?.meta.expires > Date.now()) return { ...old, status: 'hit' };
    if (running >= 6) await new Promise(resolve => waiting.push(resolve));
    else running++;
    try {
      const { response, meta } = await request(url, old?.meta, 20000);
      let data = old?.data;
      if (response) {
        const bytes = Buffer.from(await response.arrayBuffer());
        const image = sharp(bytes, { limitInputPixels: preview ? 8000000 : 258 ** 2 });
        if (typeof preview === 'number') {
          const info = await image.metadata();
          if (info.format !== 'jpeg' || info.width !== preview || info.height !== preview) throw Error('Invalid survey dimensions.');
          const sample = await image.resize(64, 64).greyscale().raw().toBuffer();
          if (sample.every(value => value === sample[0])) throw Error('No survey detail here. Try another survey.');
          data = bytes;
        } else if (preview) data = await image.resize(600, 310).jpeg().toBuffer();
        else {
          const info = await image.metadata();
          if (info.width > 258 || info.height > 258 || info.format !== (url.endsWith('.png') ? 'png' : 'jpeg')) {
            throw new Error('Invalid release tile.');
          }
          data = bytes;
        }
      }
      try { tiles?.put(url, meta, data); }
      catch (error) { console.warn('Tile cache write failed:', error.message); }
      return { data, meta, status: response ? 'miss' : 'revalidated' };
    } finally {
      if (waiting.length) waiting.shift()();
      else running--;
    }
  }

  function get(url, preview = false) {
    if (pending.has(url)) return pending.get(url);
    if (pending.size >= 128) throw new Error('Too many image requests. Try again shortly.');
    const task = small(url, preview).finally(() => pending.delete(url));
    pending.set(url, task);
    return task;
  }

  // Only complete NASA release pyramids are published. Build one at a time
  // to bound peak memory. Never evict a directory a running scan may use.
  const saved = new Map();
  const pinned = new Set();
  let tail = Promise.resolve();
  const library = directory && join(directory, 'pyramids');
  if (library) {
    try {
      await mkdir(library, { recursive: true, mode: 0o700 });
      for (const id of await readdir(library)) {
        if (/^\.building-[a-zA-Z0-9]{6}$/.test(id)) {
          await rm(join(library, id), { recursive: true, force: true });
        }
        if (!/^[a-f0-9]{64}$/.test(id)) continue;
        const path = join(library, id);
        try {
          const row = JSON.parse(await readFile(join(path, 'complete.json'), 'utf8'));
          if (!row.meta || !row.info || !Number.isSafeInteger(row.size) || row.size < 1) throw new Error('Invalid manifest');
          await access(join(path, 'image_files', '0', '0_0.jpeg'));
          saved.set(id, row);
        } catch {
          await rm(path, { recursive: true, force: true });
        }
      }
    } catch (error) {
      console.warn('Persistent library unavailable:', error.message);
    }
  }

  async function drop(id) {
    await rm(join(library, id), { recursive: true, force: true });
    saved.delete(id);
  }

  async function prepare(image, build) {
    const id = createHash('sha256').update(JSON.stringify(['dz-512-64-q94-v1', image.file, image.width, image.height])).digest('hex');
    const old = saved.get(id);
    const path = library && join(library, id);
    const { response, meta } = old?.meta.expires > Date.now()
      ? { meta: old.meta } : await request(image.file, old?.meta, 300000);
    if (!response && meta.store) {
      old.meta = meta;
      old.used = Date.now();
      pinned.add(id);
      await writeFile(join(path, 'complete.json'), JSON.stringify(old)).catch(() => {});
      return { ...old.info, path: join(path, 'image_files') };
    }
    if (old) await drop(id);
    // A 304 revoking storage permission requires a fresh session-only copy.
    const result = await build(response ?? (await request(image.file, null, 300000)).response);
    if (!library || !meta.store) return result;
    try {
      const { path: files, ...info } = result;
      let size = 8192;
      for (const level of await readdir(files)) {
        const folder = join(files, level);
        if (!/^\d+$/.test(level)) continue;
        const entries = await readdir(folder);
        for (let i = 0; i < entries.length; i += 64) {
          const stats = await Promise.all(entries.slice(i, i + 64).map(file => stat(join(folder, file))));
          for (const entry of stats) size += Math.ceil(entry.size / 4096) * 4096;
        }
      }
      if (size > pyramidBytes) return result;
      let total = size;
      for (const row of saved.values()) total += row.size;
      for (const [key, row] of [...saved].sort((a, b) => a[1].used - b[1].used)) {
        if (total <= pyramidBytes) break;
        if (pinned.has(key)) continue;
        await drop(key);
        total -= row.size;
      }
      if (total > pyramidBytes) return result;
      const record = { meta, info, size, used: Date.now() };
      const dir = join(files, '..');
      await writeFile(join(dir, 'complete.json'), JSON.stringify(record));
      await publish(dir, path, library);
      saved.set(id, record);
      pinned.add(id);
      return { ...info, path: join(path, 'image_files') };
    } catch (error) {
      console.warn('Serving temporary pyramid:', error.message);
      return result;
    }
  }

  return {
    get,
    pyramid(image, build) {
      const result = tail.then(() => prepare(image, build));
      tail = result.catch(() => {});
      return result;
    },
    async close() {
      await Promise.allSettled([...pending.values(), tail]);
      tiles?.close();
    },
  };
}

export function sendImage(res, { meta, data, status }, type) {
  const age = Math.max(0, Math.floor((meta.expires - Date.now()) / 1000));
  res.writeHead(200, {
    'Content-Type': type,
    'Cache-Control': meta.store ? 'private, max-age=' + age : 'private, no-store',
    'X-Plebescope-Cache': status,
  });
  res.end(data);
}
