import { featured, surveys } from './atlas-fields.js';
import { cameraAngle, clampAngle, orbitDrag, orientation, restoreView, rotationDrag, skyView, surveyFit, wideAngle } from './atlas-view.js';
import { fetchSurvey } from './atlas-network.js';
import { skyAt } from './sky.js';
import { storage } from './storage.js';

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

// Capture only rotation gestures. Aladin continues to own left-drag panning,
// pinch zoom and two-finger rotation on the sky itself.
function compassControls(ui, current, rotate, beginOrbit) {
  const windowEl = ui['sky-window'], button = ui['atlas-compass'];
  let drag, suppressClick = false;
  windowEl.addEventListener('pointerdown', event => {
    const dial = button.contains(event.target);
    const secondary = event.button === 1 || event.button === 2 || (event.button === 0 && event.ctrlKey);
    if (drag || (dial ? event.button !== 0 : !secondary)) return;
    event.preventDefault();
    event.stopPropagation();
    suppressClick = false;
    const target = dial ? button : windowEl;
    const x = event.clientX, y = event.clientY;
    drag = { dial, target, x, y, pointer: event.pointerId, held: [1, 4, 2][event.button] };
    if (dial) {
      const rect = button.querySelector('svg').getBoundingClientRect();
      const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
      const turn = rotationDrag(current(), x - cx, y - cy, 5);
      drag.move = e => {
        const degrees = turn(e.clientX - cx, e.clientY - cy, e.shiftKey);
        if (degrees !== current()) rotate(degrees);
      };
    } else {
      const rect = windowEl.getBoundingClientRect();
      const orbit = beginOrbit(x - rect.left, y - rect.top);
      drag.move = e => orbit(e.clientX - x, e.shiftKey);
    }
    target.setPointerCapture(event.pointerId);
  }, true);
  windowEl.addEventListener('pointermove', event => {
    if (!drag || drag.pointer !== event.pointerId) return;
    if (!(event.buttons & drag.held)) return finish();
    if (!drag.moved && Math.hypot(event.clientX - drag.x, drag.dial ? event.clientY - drag.y : 0) < 3) return;
    drag.moved = true;
    if (drag.dial) suppressClick = true;
    drag.move(event);
  });
  function finish(event) {
    if (!drag || (event?.pointerId !== undefined && event.pointerId !== drag.pointer)) return;
    const { target, pointer } = drag;
    drag = undefined;
    if (target.hasPointerCapture(pointer)) target.releasePointerCapture(pointer);
    windowEl.classList.remove('atlas-orbiting');
  }
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) windowEl.addEventListener(name, finish);
  window.addEventListener('blur', finish);
  ui.atlas.addEventListener('close', finish);
  windowEl.addEventListener('contextmenu', event => event.preventDefault(), true);
  button.onclick = event => {
    if (!suppressClick || event.detail === 0) rotate(0);
    suppressClick = false;
  };
  document.addEventListener('keydown', event => {
    if (!ui.atlas.open || event.altKey || event.metaKey || event.ctrlKey || event.isComposing ||
        event.target.closest('input, textarea, select, [contenteditable]')) return;
    if (event.key === 'n' || event.key === 'N') rotate(0);
    else if (event.target === button && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
      const direction = event.key === 'ArrowRight' ? 1 : -1;
      rotate(orientation(current() + direction * (event.shiftKey ? 15 : 1), event.shiftKey));
    } else return;
    event.preventDefault();
  });
}

export function createAtlas(ui, request, load, current, restoreUrl) {
  const dialog = ui.atlas, survey = ui.survey, status = ui['atlas-status'];
  const preview = ui['atlas-preview'];
  const savedKey = 'atlas.views.v1';
  const controlsHint = 'Drag to pan. Right-drag, middle-drag or Ctrl-drag sideways to rotate around the point you press. Shift steps by 15°. Twist on touchscreens. N resets north up.';
  let map, field, initializing, fallback = false, timer, saved = [], search = 0;
  try {
    const data = JSON.parse(storage.getItem(savedKey));
    if (Array.isArray(data)) saved = data.filter(id => restoreView(id)).slice(0, 30);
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
      const f = restoreView(id);
      const row = document.createElement('div');
      const visit = document.createElement('button'), remove = document.createElement('button');
      visit.textContent = f.telescope + ' · ' + f.name + ' · ' + f.angle + '°' + (f.rotation ? ' · N ' + f.rotation + '°' : '');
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
  const progress = ui['atlas-loading'];
  let pending = 0, progressTimer, failed, previewRequest, animation, layoutTimer;
  function loading(state, code) {
    if (state === 'start') {
      if (!pending++) failed = false;
      clearTimeout(progressTimer);
      progress.removeAttribute('data-failed');
      progress.textContent = 'Loading sky…';
      progress.hidden = false;
    } else if (state === 'end') {
      pending = Math.max(0, pending - 1);
      if (!pending) progressTimer = setTimeout(() => { progress.hidden = true; }, failed ? 6500 : 350);
    } else if (state === 'retry') {
      progress.textContent = code === 429 ? 'Survey busy · waiting to retry' : 'Retrying survey…';
    } else {
      failed = true;
      progress.setAttribute('data-failed', '');
      progress.textContent = code === 429 ? 'Survey rate limit reached' : 'Some imagery is unavailable';
    }
  }
  navigator.serviceWorker?.addEventListener('message', event => {
    if (event.data?.type === 'atlas-load') loading(event.data.state, event.data.code);
  });
  async function loadPreview(id) {
    previewRequest?.abort();
    previewRequest = new AbortController();
    const { signal } = previewRequest;
    loading('start');
    try {
      const response = await fetchSurvey(new Request('/preview/' + id, { signal }), code => loading('retry', code));
      if (!response.ok) throw Error();
      const blob = await response.blob();
      if (signal.aborted) return;
      URL.revokeObjectURL(preview.src);
      preview.src = URL.createObjectURL(blob);
      preview.hidden = false;
    } catch {
      if (!signal.aborted) {
        preview.hidden = true;
        status.textContent = 'No preview here. Try DSS2 or another target.';
      }
    } finally { loading('end'); }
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
  function drawCompass() {
    const degrees = field.rotation;
    ui['compass-dial'].setAttribute('transform', 'rotate(' + degrees + ' 36 36)');
    ui['compass-north'].setAttribute('transform', 'rotate(' + -degrees + ' 36 12)');
    ui['compass-east'].setAttribute('transform', 'rotate(' + -degrees + ' 12 36)');
    ui['compass-angle'].textContent = degrees + '°';
    ui['atlas-compass'].setAttribute('aria-description', 'North is ' + degrees + '° clockwise from up. Use arrow keys to rotate.');
    if (fallback) preview.style.rotate = degrees + 'deg';
  }
  function saveUrl() {
    window.history.replaceState(null, '', '/?atlas=' + field.viewId);
  }
  let urlTimer;
  function syncRotation(degrees) {
    if (!dialog.open || field.rotation === orientation(degrees)) return;
    field = skyView(field.atlas, ...field.sky.center, field.angle, degrees);
    drawCompass();
    clearTimeout(urlTimer);
    urlTimer = setTimeout(() => { if (dialog.open) saveUrl(); }, 120);
  }
  function beginOrbit(x, y) {
    if (!map) {
      // Static previews have no live camera. Turn the image in place.
      const turn = orbitDrag(field.sky.center, field.rotation, field.sky.center);
      return (dx, snap) => syncRotation(turn(dx, snap).rotation);
    }
    const turn = orbitDrag(map.getRaDec(), -map.getRotation(), map.pix2world(x, y));
    const frame = ui['sky-window'];
    frame.style.setProperty('--pivot-x', x + 'px');
    frame.style.setProperty('--pivot-y', y + 'px');
    // Aladin's global .rotating class spins the whole element indefinitely.
    frame.classList.add('atlas-orbiting');
    return (dx, snap) => {
      const next = turn(dx, snap);
      map.gotoRaDec(next.ra, next.dec);
      map.setRotation(-next.rotation);
      readMap();
    };
  }
  compassControls(ui, () => field.rotation, degrees => {
    stopZoom();
    // Aladin's positive direction is counterclockwise.
    map?.setRotation(-degrees);
    syncRotation(degrees);
  }, beginOrbit);
  function display(next) {
    if (!next) return;
    field = next.viewId ? next : restoreView(next.id);
    if (fallback && field.angle > 60) field = skyView(field.atlas, ...field.sky.center, 60, field.rotation);
    drawCompass();
    survey.value = field.atlas;
    const [ra, dec] = field.sky.center;
    ui['atlas-position'].textContent = 'RA ' + ra.toFixed(5) + '°   Dec ' + dec.toFixed(5) + '°';
    ui['atlas-size'].textContent = field.angle + '° wide · ' +
      (field.angle > 60 ? 'Workspace takes the central 60°' : '2,048 × 2,048 px square');
    ui['atlas-context'].hidden = fallback || field.atlas === 'dss';
    ui['atlas-minus'].disabled = field.angle >= (fallback ? 60 : wideAngle);
    ui['atlas-plus'].disabled = field.angle <= 0.001;
    updateGrid();
    ui['atlas-credit'].href = field.releaseUrl;
    clearTimeout(timer);
    if (!lastCoverage || lastCoverage.key !== '/api/atlas?ra=' + ra + '&dec=' + dec) {
      ui.coverage.textContent = 'Checking survey coverage…';
    }
    timer = setTimeout(() => {
      if (!dialog.open) return;
      saveUrl();
      checkCoverage(field.id);
    }, 650);
    if (fallback) loadPreview(field.id);
  }
  function updateGrid() {
    const visible = ui['atlas-grid'].checked && field.angle >= 15;
    if (map && map.getGridOptions().enabled !== visible) map.setCooGrid({ enabled: visible });
  }
  function readMap() {
    if (!map || !dialog.open || layoutTimer) return;
    const [ra, dec] = map.getRaDec();
    const width = map.getFoV()[0];
    const next = skyView(survey.value, (ra + 360) % 360, dec, clampAngle(width), -map.getRotation());
    if (next && field.viewId !== next.viewId) display(next);
  }
  function setDetail() {
    if (field.atlas === 'dss') map.removeImageLayer('detail');
    else map.setOverlayImageLayer(surveys[field.atlas].url, 'detail');
  }
  function stopZoom() {
    cancelAnimationFrame(animation);
    animation = undefined;
  }
  function zoomTo(width) {
    stopZoom();
    const end = clampAngle(width);
    if (!map || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      move(skyView(field.atlas, ...field.sky.center, end, field.rotation));
      return;
    }
    const start = map.getFoV()[0], started = performance.now();
    const duration = Math.min(1550, 180 + 110 * Math.abs(Math.log2(end / start)));
    function step(now) {
      const t = Math.min(1, Math.max(0, (now - started) / duration));
      map.setFoV(cameraAngle(start, end, t));
      if (t < 1) animation = requestAnimationFrame(step);
      else { animation = undefined; readMap(); }
    }
    animation = requestAnimationFrame(step);
  }
  function move(next) {
    if (!next) return;
    stopZoom();
    const changed = field?.atlas !== next.atlas;
    display(next);
    if (map) {
      if (changed) setDetail();
      map.gotoRaDec(...next.sky.center);
      map.setRotation(-(next.rotation ?? 0));
      map.setFoV(next.angle ?? next.fov);
    }
  }
  async function open(id) {
    const { image, frame } = current();
    const center = frame && skyAt(image, { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 });
    const width = center && Math.hypot(image.sky.cd[0], image.sky.cd[2]) * Math.min(frame.width, image.width);
    const next = restoreView(id) ?? (center ? skyView(image.atlas ?? 'dss', center.ra, center.dec, clampAngle(width)) : featured[0]);
    dialog.showModal();
    ui.target.value = '';
    savedList();
    status.textContent = fallback ? 'Preview mode. Click to recenter.' : controlsHint;
    move(next);
    if (map || fallback || initializing) return;
    initializing = true;
    status.textContent = 'Loading Aladin Lite…';
    try {
      // The map also works without a worker in browsers that disable it.
      navigator.serviceWorker?.register('/atlas-worker.js', { type: 'module' })
        .catch(() => console.warn('Survey retries are unavailable.'));
      const { default: A } = await import('/aladin.js');
      await A.init;
      if (!dialog.open) return;
      map = A.aladin('#atlas-map', {
        survey: surveys.dss.url, target: field.sky.center.join(' '), fov: field.angle,
        projection: 'TAN', backgroundColor: 'rgb(4, 8, 14)', showStatusBar: false,
        gridOptions: { enabled: false, showLabels: false, color: '#a5e9ea', opacity: 0.26, thickness: 1 },
        showZoomControl: false, showFov: false,
        cooFrame: 'equatorial', log: false, reticleColor: '#a5f1d0',
        showFrame: false, showCooLocation: false, showSettingsControl: false, showSelectionModeControl: false,
        showLayersControl: false, showProjectionControl: false, showShareControl: false, showCooGridControl: false,
        showFullscreenControl: false, showSimbadPointerControl: false, showColorPickerControl: false,
      });
      map.setFoVRange(0.001, wideAngle);
      if (field.atlas !== 'dss') setDetail();
      map.on('stackChanged', ({ change, layer }) => {
        if (change === 'added' && layer?.layer === 'detail' && field.atlas === 'dss') map.removeImageLayer('detail');
      });
      map.gotoRaDec(...field.sky.center);
      map.setRotation(-field.rotation);
      map.on('rotationChanged', degrees => syncRotation(-degrees));
      // Aladin resizes its drawing buffer asynchronously and preserves pixel
      // scale. Preserve the requested angular width instead, including on reopen.
      const restoreWidth = () => {
        clearTimeout(layoutTimer);
        layoutTimer = setTimeout(() => {
          layoutTimer = undefined;
          if (!dialog.open || animation) return;
          map.setFoV(field.angle);
          updateGrid();
        }, 80);
      };
      restoreWidth();
      new ResizeObserver(restoreWidth).observe(ui['atlas-map']);
      updateGrid();
      map.on('positionChanged', readMap);
      map.on('zoomChanged', readMap);
      status.textContent = controlsHint;
    } catch (error) {
      console.warn('Using survey preview', error);
      map = undefined;
      fallback = true;
      ui['grid-label'].hidden = ui['atlas-wide'].hidden = true;
      ui['atlas-context'].hidden = true;
      ui['atlas-map'].hidden = true;
      display(field);
      status.textContent = 'Preview mode. Click to recenter. Enable WebGL 2 for continuous panning.';
    } finally { initializing = false; }
  }
  preview.onerror = () => { status.textContent = 'No preview here. Try DSS2 or another target.'; };
  preview.onclick = e => {
    // offsetX/Y are in the unrotated element's own coordinates.
    const p = skyAt(field, { x: field.width * e.offsetX / preview.clientWidth, y: field.height * e.offsetY / preview.clientHeight });
    if (p) move(skyView(field.atlas, p.ra, p.dec, field.fov, field.rotation));
  };
  survey.onchange = () => move(skyView(survey.value, ...field.sky.center, field.angle, field.rotation));
  ui['atlas-search'].onsubmit = async e => {
    e.preventDefault();
    const text = ui.target.value.trim();
    if (!text) return;
    const serial = ++search;
    const match = destination(text);
    status.textContent = '';
    if (match) return move(skyView(match.atlas, ...match.sky.center, match.fov, field.rotation));
    try {
      status.textContent = 'Locating object…';
      const point = coordinates(text) ?? await request('/api/atlas?name=' + encodeURIComponent(text));
      if (serial !== search) return;
      if (point.missing) throw Error('Object not found. Try a catalog ID or decimal RA, Dec.');
      move(skyView(['dss', 'mass', 'wise'].includes(field.atlas) ? field.atlas : 'dss', point.ra, point.dec, field.angle, field.rotation));
      status.textContent = '';
    } catch (error) { if (serial === search) status.textContent = error.message; }
  };
  ui['atlas-link'].onclick = async () => {
    const link = new URL('/?atlas=' + field.viewId, location.origin);
    try { await navigator.clipboard.writeText(link.href); status.textContent = 'Atlas link copied.'; }
    catch { status.textContent = link.href; }
  };
  ui['atlas-save'].onclick = () => save([field.viewId, ...saved.filter(id => id !== field.viewId)].slice(0, 30));
  ui['atlas-use'].onclick = async () => {
    stopZoom();
    const selected = field.id;
    ui['atlas-use'].disabled = true;
    status.textContent = 'Preparing a calibrated cutout…';
    try {
      if (await load(selected)) dialog.close();
      else status.textContent = ui.notice.textContent;
    } finally { ui['atlas-use'].disabled = false; }
  };
  ui['atlas-grid'].onchange = updateGrid;
  ui['atlas-minus'].onclick = () => zoomTo(field.angle * 2);
  ui['atlas-plus'].onclick = () => zoomTo(field.angle / 2);
  ui['atlas-wide'].onclick = () => zoomTo(wideAngle);
  ui['atlas-fit'].onclick = () => {
    const el = ui['sky-window'];
    const fit = surveyFit(field, el.clientWidth / el.clientHeight);
    if (map && fit.sky.center.every((x, i) => x === field.sky.center[i])) zoomTo(fit.angle);
    else move(fit);
  };
  for (const event of ['wheel', 'pointerdown']) ui['sky-window'].addEventListener(event, stopZoom, { capture: true, passive: true });
  ui['atlas-close'].onclick = () => dialog.close();
  dialog.onclose = () => { stopZoom(); previewRequest?.abort(); clearTimeout(timer); clearTimeout(urlTimer); search++; restoreUrl(); };
  ui['atlas-open'].onclick = () => open();
  return open;
}
