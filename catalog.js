import { skyAt } from './public/sky.js';

const services = {
  simbad: 'https://simbad.cfa.harvard.edu/simbad/sim-tap/sync',
  wise: 'https://irsa.ipac.caltech.edu/TAP/sync',
};

// Only let callers choose a pixel within a known release and a fixed search radius.
export function catalogQuery(image, params) {
  const source = params.get('source');
  const radius = Number(params.get('radius'));
  if (!Object.hasOwn(services, source) || ![3, 10, 30].includes(radius)) return;
  if (!params.get('x')?.trim() || !params.get('y')?.trim()) return;
  const center = skyAt(image, { x: Number(params.get('x')), y: Number(params.get('y')) });
  if (!center) return;
  const position = center.ra.toFixed(8) + ',' + center.dec.toFixed(8);
  const cone = "CIRCLE('ICRS'," + position + ',' + (radius / 3600).toFixed(10) + ')';
  const query = source === 'simbad'
    ? `SELECT TOP 8 b.main_id,t.description,b.ra,b.dec,b.rvz_redshift,b.galdim_majaxis,b.morph_type,b.nbref,
      DISTANCE(POINT('ICRS',b.ra,b.dec),POINT('ICRS',${position}))*3600 AS sep
      FROM basic AS b LEFT JOIN otypedef AS t ON b.otype=t.otype
      WHERE 1=CONTAINS(POINT('ICRS',b.ra,b.dec),${cone}) ORDER BY sep`
    : `SELECT designation,ra,dec,w1mpro,w2mpro FROM allwise_p3as_psd
      WHERE 1=CONTAINS(POINT('ICRS',ra,dec),${cone})`;
  const url = new URL(services[source]);
  url.search = new URLSearchParams({
    REQUEST: 'doQuery', LANG: 'ADQL', FORMAT: source === 'simbad' ? 'json' : 'csv',
    QUERY: query.replace(/\s+/g, ' '),
  });
  return { url, source, center, radius };
}

function separation(center, row) {
  const rad = Math.PI / 180;
  const h = Math.sin((row.dec - center.dec) * rad / 2) ** 2 +
    Math.cos(row.dec * rad) * Math.cos(center.dec * rad) * Math.sin((row.ra - center.ra) * rad / 2) ** 2;
  return 7200 * Math.asin(Math.sqrt(h)) / rad;
}

export function parseCatalog({ source, center, radius }, body) {
  let rows;
  if (source === 'simbad') {
    rows = JSON.parse(body).data.map(([name, type, ra, dec, redshift, major, morphology, references]) =>
      ({ name: name.trim().replace(/\s+/g, ' '), type, ra, dec, redshift, major, morphology, references }));
  } else {
    // These IRSA columns contain only a compact J designation and numbers.
    const [header, ...lines] = body.trim().split(/\r?\n/);
    if (header.toLowerCase() !== 'designation,ra,dec,w1mpro,w2mpro') throw new Error('Invalid IRSA response');
    const mag = s => s?.trim() && Number.isFinite(Number(s)) ? Number(s) : null;
    rows = lines.map(line => {
      const [id, ra, dec, w1, w2] = line.split(',');
      return { name: 'AllWISE ' + id, ra: parseFloat(ra), dec: parseFloat(dec), w1: mag(w1), w2: mag(w2) };
    });
  }
  for (const row of rows) {
    if (!Number.isFinite(row.ra) || !Number.isFinite(row.dec)) throw new Error('Missing catalog position');
    row.separation = separation(center, row);
  }
  return rows.filter(row => row.separation <= radius + 0.001)
    .sort((a, b) => a.separation - b.separation).slice(0, 8);
}

const recent = new Map();
export async function lookup(query, signal) {
  const key = query.url.href;
  const cached = recent.get(key);
  if (cached && Date.now() - cached.time < 15 * 60_000) return cached.rows;
  const response = await fetch(query.url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(query.source === 'wise' ? 35_000 : 15_000)]),
    headers: { 'User-Agent': 'Plebescope/1.0 (https://github.com/joeabbey/plebescope)' },
  });
  if (!response.ok) throw new Error('Catalog service unavailable');
  const rows = parseCatalog(query, await response.text());
  if (recent.size >= 100) recent.delete(recent.keys().next().value);
  recent.set(key, { rows, time: Date.now() });
  return rows;
}
