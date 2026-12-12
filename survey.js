import { surveys as atlas } from './public/atlas-fields.js';
import sharp from 'sharp';
import { calibration, skyBox } from './public/sky.js';

const surveys = {
  ...Object.fromEntries(Object.entries(atlas).map(([key, survey]) => [key, survey.hips])),
  des: 'CDS/P/DES-DR2/Color',
};

// Preserve the field’s tangent point and both CD axes. FITS pixels are
// one-based, bottom-up centers. The browser frame uses top-left edges.
export function cutoutWcs(image, box, limit = 1280) {
  const { pixel, center, cd } = calibration(image);
  const scale = Math.max(1, box.width / limit, box.height / limit);
  const width = Math.max(1, Math.round(box.width / scale));
  const height = Math.max(1, Math.round(box.height / scale));
  const sx = box.width / width, sy = box.height / height;
  return {
    NAXIS1: width, NAXIS2: height, CTYPE1: 'RA---TAN', CTYPE2: 'DEC--TAN',
    CRVAL1: center[0], CRVAL2: center[1],
    CRPIX1: (pixel[0] - 0.5 - box.x) / sx + 0.5,
    CRPIX2: (pixel[1] - 0.5 - (image.height - box.y - box.height)) / sy + 0.5,
    CD1_1: cd[0] * sx, CD1_2: cd[1] * sy, CD2_1: cd[2] * sx, CD2_2: cd[3] * sy,
  };
}

export function surveyQuery(image, params) {
  const key = params.get('band');
  const box = skyBox(image, params.get('box'));
  if (!box || !Object.hasOwn(surveys, key) || Math.min(box.width, box.height) < 8) return;
  const wcs = cutoutWcs(image, box);
  return { wcs, params: new URLSearchParams({ hips: surveys[key], format: 'jpg', wcs: JSON.stringify(wcs) }) };
}

export async function surveyImage({ wcs, params }, signal) {
  for (const host of ['alasky', 'alaskybis']) {
    try {
      const url = 'https://' + host + '.cds.unistra.fr/hips-image-services/hips2fits?' + params;
      const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(16000)]) });
      if (!response.ok || !response.headers.get('content-type')?.startsWith('image/jpeg')) {
        await response.body?.cancel();
        throw new Error('Unavailable survey');
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      const image = sharp(bytes, { limitInputPixels: 1280 ** 2 });
      const meta = await image.metadata();
      if (meta.width !== wcs.NAXIS1 || meta.height !== wcs.NAXIS2 || meta.format !== 'jpeg') {
        throw new Error('Unexpected cutout dimensions');
      }
      const { channels } = await image.stats();
      if (channels.every(c => c.min === c.max)) return null;
      return bytes;
    } catch (error) {
      if (signal.aborted || host === 'alaskybis') throw error;
    }
  }
}
