// STScI AVM 1.2 Spatial fields for the uncropped release images.
// Reference pixels use FITS centers (1,1) at bottom left. OpenSeadragon
// uses edge coordinates (0,0) at top left. Matrices are degrees/pixel.
const rad = Math.PI / 180;
function rotatedScale(angle, sx, sy) {
  const c = Math.cos(angle * rad), s = Math.sin(angle * rad);
  return [sx * c, -sy * s, sx * s, sy * c];
}

const fields = {
  roman: {
    width: 31000, height: 21000,
    pixel: [15501.92392665285, 10499.362564832925],
    center: [52.649679092104215, -52.591604721498385],
    cd: rotatedScale(75.48144740963062, -3.0211405771072354e-5, 3.020555569838125e-5),
  },
  fornax: {
    width: 30237, height: 19976,
    pixel: [13275, 12243],
    center: [50.6476631048, -37.1624376742],
    cd: [-1.663926593774e-5, -2.562765702053e-5, -2.562765702053e-5, 1.663926593774e-5],
  },
};

export function calibration(image) {
  const field = fields[image?.id];
  if (field && image.width === field.width && image.height === field.height) return field;
}

// Inverse gnomonic projection (TAN) into ICRS, returned in decimal degrees.
export function skyAt(image, { x, y } = {}) {
  const field = calibration(image);
  if (!field || !Number.isFinite(x) || !Number.isFinite(y) ||
      x < 0 || y < 0 || x >= field.width || y >= field.height) return;
  const [a, b, c, d] = field.cd;
  const dx = x + 0.5 - field.pixel[0], dy = field.height - y + 0.5 - field.pixel[1];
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
    y: field.height + 0.5 - field.pixel[1] - (a * north - c * east) / det,
  };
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
