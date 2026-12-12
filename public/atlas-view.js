import { atlasField, decodeAtlas, featured } from './atlas-fields.js';

// A perspective camera at the center of the celestial sphere. The live view
// can be wider than the 60-degree TAN cutouts supported by the workspace.
export const wideAngle = 110;
export const clampAngle = width => Math.max(0.001, Math.min(wideAngle, width));

// Clockwise screen angle of celestial north, in tenths of a degree in links.
// Rotation is a viewer setting. It never changes the survey or cutout ID.
export function orientation(degrees, snap = false) {
  const ticks = snap ? Math.round(degrees / 15) * 150 : Math.round(degrees * 10);
  return ((ticks % 3600 + 3600) % 3600) / 10;
}

const rad = Math.PI / 180;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function basis(ra, dec) {
  const a = ra * rad, d = dec * rad;
  return {
    forward: [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)],
    east: [-Math.sin(a), Math.cos(a), 0],
    north: [-Math.sin(d) * Math.cos(a), -Math.sin(d) * Math.sin(a), Math.cos(d)],
  };
}

// Drag right to turn the scene counterclockwise in either viewer.
export function dragAngle(dx, snap = false) {
  const angle = dx * 0.35;
  return snap ? Math.round(angle / 15) * 15 : angle;
}

// Rotate both camera axes around the sky direction under the initial press.
// Keeping their dot products with the pivot fixed locks it to the same pixel,
// even in a wide field. Always start from the original pose to avoid drift.
export function orbitDrag(center, rotation, pivot) {
  const { forward, east, north } = basis(...center);
  const up = north.map((n, i) => n * Math.cos(rotation * rad) + east[i] * Math.sin(rotation * rad));
  const axis = basis(...pivot).forward;
  const [x, y, z] = axis;
  return (dx, snap = false) => {
    const radians = dragAngle(dx, snap) * rad;
    const c = Math.cos(radians), s = Math.sin(radians);
    function turn(v) {
      // Rodrigues' rotation formula.
      const [a, b, d] = v;
      const cross = [y * d - z * b, z * a - x * d, x * b - y * a];
      const along = dot(axis, v) * (1 - c);
      return v.map((value, i) => value * c + cross[i] * s + axis[i] * along);
    }
    const [a, b, d] = turn(forward), top = turn(up);
    const ra = (Math.atan2(b, a) / rad + 360) % 360;
    const dec = Math.atan2(d, Math.hypot(a, b)) / rad;
    const next = basis(ra, dec);
    return { ra, dec, rotation: Math.atan2(dot(top, next.east), dot(top, next.north)) / rad };
  };
}

// Coordinates are relative to the center of the compass.
// Inside the center circle a tiny movement could cause a half-turn. Pause
// there and re-anchor on exit, even if a fast move skipped over the circle.
export function rotationDrag(start, x, y, radius) {
  const bearing = (a, b) => Math.atan2(a, -b) * 180 / Math.PI;
  let anchor = Math.hypot(x, y) > radius ? bearing(x, y) : undefined;
  let angle = start, previous = start;
  return (nextX, nextY, snap) => {
    const dx = nextX - x, dy = nextY - y;
    const length2 = dx * dx + dy * dy;
    const t = length2 ? Math.max(0, Math.min(1, -(x * dx + y * dy) / length2)) : 0;
    const crossesCenter = Math.hypot(x + t * dx, y + t * dy) <= radius;
    x = nextX;
    y = nextY;
    if (Math.hypot(x, y) <= radius) {
      anchor = undefined;
      return previous;
    }
    const pointer = bearing(x, y);
    if (anchor === undefined || crossesCenter) {
      anchor = pointer;
      angle = previous;
    }
    previous = orientation(angle + pointer - anchor, snap);
    return previous;
  };
}

export function skyView(key, ra, dec, width, degrees = 0) {
  const angle = Math.round(clampAngle(width) * 1e6);
  const field = atlasField(key, ra, dec, Math.min(60, angle / 1e6));
  if (!field || !Number.isFinite(angle) || !Number.isFinite(degrees)) return;
  const rotation = orientation(degrees);
  const viewId = field.id + (angle > 60e6 ? '~' + angle : '') + (rotation ? '~r' + Math.round(rotation * 10) : '');
  return { ...field, angle: angle / 1e6, rotation, viewId };
}

export function restoreView(id) {
  if (typeof id !== 'string') return;
  const [, base, wide, tilt] = /^([^~]+)(?:~(\d{8,9}))?(?:~r(\d{1,4}))?$/.exec(id) ?? [];
  const field = decodeAtlas(base);
  if (!field) return;
  const view = skyView(field.atlas, ...field.sky.center, wide ? Number(wide) / 1e6 : field.fov, tilt ? Number(tilt) / 10 : 0);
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
    return skyView(key, ...view.sky.center, wideAngle, view.rotation);
  }
  // Multi-field surveys can have many disjoint pointings. Pick the nearest
  // curated field using the dot product, including across RA zero.
  const [ra, dec] = view.sky.center;
  function score({ sky: { center: [x, y] } }) {
    return Math.sin(y * rad) * Math.sin(dec * rad) +
      Math.cos(y * rad) * Math.cos(dec * rad) * Math.cos((x - ra) * rad);
  }
  const target = featured.filter(f => f.atlas === key).sort((a, b) => score(b) - score(a))[0];
  const width = key === 'ring' ? 0.074 : target.fov;
  const tilt = (view.rotation ?? 0) * rad;
  const span = Math.abs(Math.sin(tilt)) + Math.abs(Math.cos(tilt));
  return skyView(key, ...target.sky.center, width * span * Math.max(1, aspect), view.rotation);
}
