import { resolveField } from './fields.js';

// See fields.js for release metadata and Gaia-based calibrations.
// Reference pixels use FITS centers (1,1) at bottom left. OpenSeadragon
// uses edge coordinates (0,0) at top left. Matrices are degrees/pixel.
const rad = Math.PI / 180;
export function calibration(image) {
  const field = resolveField(image?.id);
  if (field?.sky && image.width === field.width && image.height === field.height) return field.sky;
}

// Inverse gnomonic projection (TAN) into ICRS, returned in decimal degrees.
export function skyAt(image, { x, y } = {}) {
  const field = calibration(image);
  if (!field || !Number.isFinite(x) || !Number.isFinite(y) ||
      x < 0 || y < 0 || x >= image.width || y >= image.height) return;
  const [a, b, c, d] = field.cd;
  const dx = x + 0.5 - field.pixel[0], dy = image.height - y + 0.5 - field.pixel[1];
  const east = (a * dx + b * dy) * rad, north = (c * dx + d * dy) * rad;
  const dec0 = field.center[1] * rad;
  const axis = Math.cos(dec0) - north * Math.sin(dec0);
  return {
    ra: (field.center[0] + Math.atan2(east, axis) / rad + 360) % 360,
    dec: Math.atan2(Math.sin(dec0) + north * Math.cos(dec0), Math.hypot(axis, east)) / rad,
  };
}

// Project a nearby catalog entry back onto the same field.
export function pixelAt(image, { ra, dec }) {
  const field = calibration(image);
  if (!field || !Number.isFinite(ra) || !Number.isFinite(dec) || Math.abs(dec) > 90) return;
  const delta = (ra - field.center[0]) * rad, d0 = field.center[1] * rad;
  const sin = Math.sin(dec * rad), cos = Math.cos(dec * rad);
  const denom = sin * Math.sin(d0) + cos * Math.cos(d0) * Math.cos(delta);
  if (denom <= 0) return;
  const east = cos * Math.sin(delta) / denom / rad;
  const north = (sin * Math.cos(d0) - cos * Math.sin(d0) * Math.cos(delta)) / denom / rad;
  const [a, b, c, d] = field.cd;
  const det = a * d - b * c;
  return {
    x: field.pixel[0] - 0.5 + (d * east - b * north) / det,
    y: image.height + 0.5 - field.pixel[1] - (a * north - c * east) / det,
  };
}

// Native images can be rotated relative to north. Project the local meridian
// into source pixels, accounting for the inverted screen Y axis.
export function northAngle(image, center) {
  const sky = skyAt(image, center);
  if (!sky) return;
  const step = sky.dec > 89.99 ? -0.001 : 0.001;
  const next = pixelAt(image, { ra: sky.ra, dec: sky.dec + step });
  return Math.atan2((next.x - center.x) / step, (center.y - next.y) / step) / rad;
}

export function sexagesimal({ ra, dec }) {
  const pad = n => String(n).padStart(2, '0');
  function format(value, units) {
    const ticks = Math.round(Math.abs(value) * 360000);
    const whole = Math.floor(ticks / 360000) % (units[0] === 'h' ? 24 : 360);
    return pad(whole) + units[0] + ' ' + pad(Math.floor(ticks / 6000) % 60) + units[1] +
      ' ' + ((ticks % 6000) / 100).toFixed(2).padStart(5, '0') + units[2];
  }
  return [format(ra / 15, 'hms'), (dec < 0 ? '−' : '+') + format(dec, '°′″')];
}

// Great-circle distance in arcseconds. The haversine remains stable on short baselines.
export function separation(a, b) {
  const h = Math.sin((b.dec - a.dec) * rad / 2) ** 2 +
    Math.cos(a.dec * rad) * Math.cos(b.dec * rad) * Math.sin((b.ra - a.ra) * rad / 2) ** 2;
  return 7200 * Math.asin(Math.min(1, Math.sqrt(h))) / rad;
}

export function measure(image, a, b) {
  const start = skyAt(image, a), end = skyAt(image, b);
  if (!start || !end) return;
  const delta = (end.ra - start.ra) * rad;
  const east = Math.sin(delta) * Math.cos(end.dec * rad);
  const north = Math.cos(start.dec * rad) * Math.sin(end.dec * rad) -
    Math.sin(start.dec * rad) * Math.cos(end.dec * rad) * Math.cos(delta);
  const arcsec = separation(start, end);
  return { arcsec, angle: arcsec ? (Math.atan2(east, north) / rad + 360) % 360 : null,
    pixels: Math.hypot(b.x - a.x, b.y - a.y) };
}

export function skyBox(image, value) {
  if (!calibration(image) || typeof value !== 'string' || !/^\d+,\d+,\d+,\d+$/.test(value)) return;
  const [x, y, width, height] = value.split(',').map(Number);
  if (width < 1 || height < 1 || x + width > image.width || y + height > image.height) return;
  return { x, y, width, height };
}
