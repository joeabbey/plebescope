import { atlasField, decodeAtlas, featured } from './atlas-fields.js';

// A perspective camera at the center of the celestial sphere. The live view
// can be wider than the 60-degree TAN cutouts supported by the workspace.
export const wideAngle = 110;
export const clampAngle = width => Math.max(0.001, Math.min(wideAngle, width));

export function skyView(key, ra, dec, width) {
  const angle = Math.round(clampAngle(width) * 1e6);
  const field = atlasField(key, ra, dec, Math.min(60, angle / 1e6));
  if (!field || !Number.isFinite(angle)) return;
  return { ...field, angle: angle / 1e6, viewId: field.id + (angle > 60e6 ? '~' + angle : '') };
}

export function restoreView(id) {
  if (typeof id !== 'string') return;
  const [base, wide] = id.split('~');
  const field = decodeAtlas(base);
  if (!field) return;
  const view = skyView(field.atlas, ...field.sky.center, wide ? Number(wide) / 1e6 : field.fov);
  if (view?.viewId === id) return view;
}

// Interpolate the camera's focal length in log space. Equal intervals of
// time change the magnification by equal ratios even across many octaves.
export function cameraAngle(start, end, fraction) {
  const unit = Math.PI / 360;
  const a = Math.tan(start * unit), b = Math.tan(end * unit);
  const t = fraction * fraction * (3 - 2 * fraction);
  return Math.atan(a * (b / a) ** t) / unit;
}

export function surveyFit(view, aspect) {
  const key = view.atlas;
  if (['dss', 'wise', 'mass', 'galex', 'legacy', 'pan'].includes(key)) {
    return skyView(key, ...view.sky.center, wideAngle);
  }
  // Multi-field surveys can have many disjoint pointings. Pick the nearest
  // curated field using the dot product, including across RA zero.
  const [ra, dec] = view.sky.center;
  const rad = Math.PI / 180;
  function score({ sky: { center: [x, y] } }) {
    return Math.sin(y * rad) * Math.sin(dec * rad) +
      Math.cos(y * rad) * Math.cos(dec * rad) * Math.cos((x - ra) * rad);
  }
  const target = featured.filter(f => f.atlas === key).sort((a, b) => score(b) - score(a))[0];
  const width = key === 'ring' ? 0.074 : target.fov;
  return skyView(key, ...target.sky.center, width * Math.max(1, aspect));
}
