import sharp from 'sharp';
import { surveys } from './public/atlas-fields.js';
import { cutoutWcs } from './survey.js';

export function atlasUrl(field, size) {
  const wcs = cutoutWcs(field, { x: 0, y: 0, width: field.width, height: field.height }, size);
  return 'https://alasky.cds.unistra.fr/hips-image-services/hips2fits?' +
    new URLSearchParams({ hips: surveys[field.atlas].hips, format: 'jpg', wcs: JSON.stringify(wcs) });
}

export async function atlasTile(imagery, field, level) {
  const result = await imagery.get(atlasUrl(field, field.width), field.width);
  const size = 2 ** Number(level);
  if (size === field.width) return result;
  return { ...result, data: await sharp(result.data).resize(size).jpeg({ quality: 90 }).toBuffer() };
}

export async function searchAtlas(params, send = fetch) {
  const name = params.get('name');
  if (name !== null) {
    if (!/^[\p{L}\d .+’'():_-]{1,80}$/u.test(name) || !name.trim()) return;
    for (const base of ['https://cds.unistra.fr/cgi-bin/nph-sesame/', 'https://vizier.cfa.harvard.edu/viz-bin/nph-sesame/']) {
      try {
        const response = await send(base + '-oxp?' + encodeURIComponent(name), { signal: AbortSignal.timeout(6000) });
        if (!response.ok) continue;
        const data = await response.text();
        const ra = Number(data.match(/<jradeg>([^<]+)</)?.[1]);
        const dec = Number(data.match(/<jdedeg>([^<]+)</)?.[1]);
        if (ra >= 0 && ra < 360 && Math.abs(dec) <= 90) return { ra, dec };
        if (data.includes('</Sesame>')) return { missing: true };
      } catch {}
    }
    throw Error('Name lookup unavailable. Try coordinates.');
  }
  const ra = Number(params.get('ra') || NaN), dec = Number(params.get('dec') || NaN);
  if (!(ra >= 0 && ra < 360 && Math.abs(dec) <= 90)) return;
  const query = new URLSearchParams({ RA: ra, DEC: dec, SR: 0.0001, expr: 'dataproduct_type=image',
    get: 'record', fields: 'ID', fmt: 'json' });
  const response = await send('https://alasky.cds.unistra.fr/MocServer/query?' + query, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw Error('Coverage unavailable.');
  const ids = new Set((await response.json()).map(item => item.ID));
  return { coverage: Object.keys(surveys).filter(k => ids.has(surveys[k].hips)) };
}
