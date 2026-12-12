import { atlasField, decodeAtlas, featured, surveys } from './atlas-fields.js';
import { resolveField } from './fields.js';
import { skyAt } from './sky.js';
import { storage } from './storage.js';

const bounded = n => Math.max(0.001, Math.min(60, n));
const compact = text => text.toLowerCase().replace(/[\s’']/g, '');

export function coordinates(text) {
  const pair = text.trim().replace('−', '-').split(/\s*,\s*|\s+/);
  if (pair.length !== 2) return;
  function angle(value, hours) {
    if (/^[+-]?\d+(?:\.\d+)?$/.test(value)) return Number(value);
    if (!/^[+-]?\d{1,2}:\d{1,2}:\d{1,2}(?:\.\d+)?$/.test(value)) return NaN;
    const [d, m, s] = value.split(':').map(Number);
    if (m >= 60 || s >= 60) return NaN;
    return (Math.abs(d) + m / 60 + s / 3600) * (value.startsWith('-') ? -1 : 1) * (hours ? 15 : 1);
  }
  const ra = angle(pair[0], true), dec = angle(pair[1], false);
  if (ra >= 0 && ra < 360 && Math.abs(dec) <= 90) return { ra, dec };
}

export function destination(text) {
  const name = compact(text);
  return featured.find(f => compact(f.name) === name || compact(f.name.split(' · ')[0]) === name ||
    (f.aliases.match(/(?:M|NGC|Abell)\s*\d+/g) ?? []).some(alias => compact(alias) === name));
}

export function createAtlas(ui, request, load, current, restoreUrl) {
  const dialog = ui.atlas, survey = ui.survey, status = ui['atlas-status'];
  const preview = ui['atlas-preview'];
  const savedKey = 'atlas.views.v1';
  let map, field, initializing, fallback = false, timer, saved = [], search = 0;
  try {
    const data = JSON.parse(storage.getItem(savedKey));
    if (Array.isArray(data)) saved = data.filter(id => decodeAtlas(id)).slice(0, 30);
  } catch {}
  for (const [key, source] of Object.entries(surveys)) {
    survey.add(new Option(source.label, key));
    if (!ui.band.querySelector('option[value="' + key + '"]')) {
      const option = new Option(source.label, key);
      option.dataset.label = source.telescope;
      ui.band.add(option);
    }
  }
  for (const name of new Set(featured.map(f => f.name))) ui.destinations.append(new Option(name, name));

  function savedList() {
    ui['atlas-saved'].replaceChildren();
    for (const id of saved) {
      const f = resolveField(id);
      const row = document.createElement('div');
      const visit = document.createElement('button'), remove = document.createElement('button');
      visit.textContent = f.telescope + ' · ' + f.name + ' · ' + f.fov + '°';
      visit.onclick = () => move(f);
      remove.textContent = '×';
      remove.setAttribute('aria-label', 'Remove ' + f.name);
      remove.onclick = () => save(saved.filter(key => key !== id));
      row.append(visit, remove);
      ui['atlas-saved'].append(row);
    }
  }
  function save(items) {
    saved = items;
    savedList();
    try { storage.setItem(savedKey, JSON.stringify(saved)); }
    catch { status.textContent = 'Saved in memory only. Browser storage unavailable.'; }
  }
  let lastCoverage;
  async function checkCoverage(id) {
    const [ra, dec] = field.sky.center;
    try {
      const key = '/api/atlas?ra=' + ra + '&dec=' + dec;
      if (lastCoverage?.key !== key) lastCoverage = { key, result: request(key) };
      const { coverage } = await lastCoverage.result;
      if (id !== field.id || !dialog.open) return;
      for (const option of survey.options) {
        option.textContent = (coverage.includes(option.value) ? '✓ ' : '') + surveys[option.value].label;
      }
      ui.coverage.textContent = coverage.includes(field.atlas)
        ? '✓ ' + coverage.length + ' surveys report coverage here.'
        : 'Center outside reported coverage. Try a checked survey.';
    } catch {
      if (id !== field.id) return;
      lastCoverage = undefined;
      ui.coverage.textContent = 'Coverage unavailable. Try DSS2 for all-sky imagery.';
    }
  }
  function display(next) {
    if (!next) return;
    field = resolveField(next.id);
    survey.value = field.atlas;
    const [ra, dec] = field.sky.center;
    ui['atlas-position'].textContent = 'RA ' + ra.toFixed(5) + '°   Dec ' + dec.toFixed(5) + '°';
    ui['atlas-size'].textContent = field.fov + '° wide · 2,048 × 2,048 px square';
    ui['atlas-credit'].href = field.releaseUrl;
    clearTimeout(timer);
    ui.coverage.textContent = 'Checking survey coverage…';
    timer = setTimeout(() => {
      if (!dialog.open) return;
      window.history.replaceState(null, '', '/?atlas=' + field.id);
      checkCoverage(field.id);
    }, 650);
    if (fallback) {
      preview.hidden = false;
      preview.src = '/preview/' + field.id;
    }
  }
  function readMap() {
    if (!map || !dialog.open) return;
    const [ra, dec] = map.getRaDec();
    const width = map.getFoV()[0];
    if (width > 60.00001 || width < 0.000999) map.setFoV(bounded(width));
    const next = atlasField(survey.value, (ra + 360) % 360, dec, bounded(width));
    if (next && field.id !== next.id) display(next);
  }
  function move(next) {
    if (!next) return;
    const changed = field?.atlas !== next.atlas;
    display(next);
    if (map) {
      if (changed) map.setBaseImageLayer(surveys[next.atlas].url);
      map.gotoRaDec(...next.sky.center);
      map.setFoV(next.fov);
    }
  }
  async function open(id) {
    const { image, frame } = current();
    const center = frame && skyAt(image, { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 });
    const width = center && Math.hypot(image.sky.cd[0], image.sky.cd[2]) * Math.min(frame.width, image.width);
    const next = decodeAtlas(id) ?? (center ? atlasField(image.atlas ?? 'dss', center.ra, center.dec, bounded(width)) : featured[0]);
    dialog.showModal();
    savedList();
    status.textContent = '';
    move(next);
    if (map || fallback || initializing) return;
    initializing = true;
    status.textContent = 'Loading Aladin Lite…';
    try {
      const { default: A } = await import('/aladin.js');
      await A.init;
      if (!dialog.open) return;
      map = A.aladin('#atlas-map', {
        survey: surveys[field.atlas].url, target: field.sky.center.join(' '), fov: field.fov,
        cooFrame: 'equatorial', log: false, reticleColor: '#a5f1d0',
        showFrame: false, showCooLocation: false, showSettingsControl: false, showSelectionModeControl: false,
        showLayersControl: false, showProjectionControl: false, showShareControl: false, showCooGridControl: false,
        showFullscreenControl: false, showSimbadPointerControl: false, showColorPickerControl: false,
      });
      map.gotoRaDec(...field.sky.center);
      // The first canvas resize can adjust the initial scale.
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      map.setFoV(field.fov);
      map.on('positionChanged', readMap);
      map.on('zoomChanged', readMap);
      status.textContent = 'Drag to pan. Scroll or pinch to zoom.';
    } catch (error) {
      console.warn('Using survey preview', error);
      map = undefined;
      fallback = true;
      ui['atlas-map'].hidden = true;
      display(field);
      status.textContent = 'Preview mode. Click to recenter. Enable WebGL 2 for continuous panning.';
    } finally { initializing = false; }
  }
  preview.onerror = () => { status.textContent = 'No preview here. Try DSS2 or another target.'; };
  preview.onclick = e => {
    const box = preview.getBoundingClientRect();
    const p = skyAt(field, { x: field.width * (e.clientX - box.left) / box.width, y: field.height * (e.clientY - box.top) / box.height });
    if (p) move(atlasField(field.atlas, p.ra, p.dec, field.fov));
  };
  survey.onchange = () => move(atlasField(survey.value, ...field.sky.center, field.fov));
  ui['atlas-search'].onsubmit = async e => {
    e.preventDefault();
    const text = ui.target.value.trim();
    if (!text) return;
    const serial = ++search;
    const match = destination(text);
    status.textContent = '';
    if (match) return move(match);
    try {
      status.textContent = 'Locating object…';
      const point = coordinates(text) ?? await request('/api/atlas?name=' + encodeURIComponent(text));
      if (serial !== search) return;
      if (point.missing) throw Error('Object not found. Try a catalog ID or decimal RA, Dec.');
      move(atlasField(['dss', 'mass', 'wise'].includes(field.atlas) ? field.atlas : 'dss', point.ra, point.dec, field.fov));
      status.textContent = '';
    } catch (error) { if (serial === search) status.textContent = error.message; }
  };
  ui['atlas-link'].onclick = async () => {
    const link = new URL('/?atlas=' + field.id, location.origin);
    try { await navigator.clipboard.writeText(link.href); status.textContent = 'Atlas link copied.'; }
    catch { status.textContent = link.href; }
  };
  ui['atlas-save'].onclick = () => save([field.id, ...saved.filter(id => id !== field.id)].slice(0, 30));
  ui['atlas-use'].onclick = async () => {
    const selected = field.id;
    ui['atlas-use'].disabled = true;
    status.textContent = 'Preparing a calibrated cutout…';
    try {
      if (await load(selected)) dialog.close();
      else status.textContent = ui.notice.textContent;
    } finally { ui['atlas-use'].disabled = false; }
  };
  ui['atlas-minus'].onclick = () => move(atlasField(field.atlas, ...field.sky.center, bounded(field.fov * 2)));
  ui['atlas-plus'].onclick = () => move(atlasField(field.atlas, ...field.sky.center, bounded(field.fov / 2)));
  ui['atlas-close'].onclick = () => dialog.close();
  dialog.onclose = () => { clearTimeout(timer); search++; restoreUrl(); };
  ui['atlas-open'].onclick = () => open();
  return open;
}
