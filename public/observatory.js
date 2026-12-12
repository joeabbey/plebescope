import { fields } from './fields.js';
import { calibration, measure, pixelAt, skyAt } from './sky.js';
import { clipFrame } from './discovery.js';
import { resultCard } from './inspector.js';

export function angularLabel(seconds) {
  if (seconds < 60) return seconds.toFixed(2) + '″';
  if (seconds < 3600) return (seconds / 60).toFixed(2) + '′';
  return (seconds / 3600).toFixed(3) + '°';
}

export function createObservatory(ui, viewer, { currentFrame, darkroom, request, switchPanel, beginMeasure }) {
  let image, timer, cutout, first, last, hover, chosen, measuring = false;
  const sources = ['simbad', 'wise'];
  const pins = new Map();
  const jobs = new Map();
  const failed = new Set();
  const drawing = ui['sky-drawing'];
  const windowEl = ui['survey-window'];
  const bandInfo = ui['band-info'];
  const info = ui['measure-info'];
  const prompt = info.textContent;

  function screen(p, frame) {
    return { x: (p.x - frame.x) * ui.viewer.clientWidth / frame.width,
      y: (p.y - frame.y) * ui.viewer.clientHeight / frame.height };
  }

  // Always project the original footprint. A slow response must never be
  // stretched to fill a new viewport after a pan or zoom.
  function draw() {
    if (drawing.hidden && !first && !pins.size && !cutout) return;
    if (!image || !viewer.world.getItemCount()) return;
    const frame = currentFrame();
    const width = ui.viewer.clientWidth, height = ui.viewer.clientHeight;
    if (cutout) {
      const p = screen(cutout.box, frame);
      Object.assign(cutout.img.style, { left: p.x + 'px', top: p.y + 'px',
        width: cutout.box.width / frame.width * 100 + '%', height: cutout.box.height / frame.height * 100 + '%' });
    }
    drawing.hidden = !pins.size && !first;
    const occupied = [];
    for (const entries of pins.values()) {
      for (const entry of entries) {
        const { button, pixel, row } = entry;
        const p = entry.screen = { x: (pixel.x - frame.x) * width / frame.width,
          y: (pixel.y - frame.y) * height / frame.height };
        button.hidden = p.x < 0 || p.x > width || p.y < 0 || p.y > height;
        if (button.hidden) continue;
        button.style.left = p.x + 'px';
        button.style.top = p.y + 'px';
        const size = row.name.length * 7.3 + 12;
        const reverse = p.x + size + 12 > width;
        button.classList.toggle('reverse', reverse);
        if (!ui['show-labels'].checked) continue;
        const left = reverse ? p.x - 9 - size : p.x + 9;
        const right = left + size;
        const show = p.y > 20 && left >= 0 && !occupied.some(r =>
          Math.abs(p.y - r.y) < 23 && r.left < right + 5 && r.right > left - 5);
        button.classList.toggle('with-name', show);
        if (show) occupied.push({ left, right, y: p.y });
      }
    }
    ui.ruler.toggleAttribute('hidden', !first);
    ui.distance.hidden = !first || !(last || hover);
    if (!first) return;
    const a = screen(first, frame), b = screen(last || hover || first, frame);
    for (const [id, point, n] of [['point-a', a, 1], ['point-b', b, 2]]) {
      for (const axis of ['x', 'y']) {
        ui[id].setAttribute('c' + axis, point[axis]);
        ui.baseline.setAttribute(axis + n, point[axis]);
      }
    }
    if (ui.distance.hidden) return;
    const m = measure(image, first, last || hover);
    ui.distance.textContent = angularLabel(m.arcsec);
    ui.distance.style.left = (a.x + b.x) / 2 + 'px';
    ui.distance.style.top = (a.y + b.y) / 2 + 'px';
  }

  function setMeasuring(on) {
    measuring = on;
    ui.viewer.classList.toggle('measuring', on);
    ui.measure.setAttribute('aria-pressed', String(on));
    ui.measure.textContent = on ? 'Cancel' : last ? 'Measure again' : 'Measure';
    ui['clear-ruler'].hidden = !last;
  }

  function clearRuler() {
    first = last = hover = undefined;
    setMeasuring(false);
    info.textContent = prompt;
    ui.ruler.toggleAttribute('hidden', true);
    ui.distance.hidden = true;
    drawing.hidden = !pins.size;
    updateBadge();
    draw();
  }

  function place(point) {
    if (!measuring || !skyAt(image, point)) return false;
    if (!first) {
      first = point;
      info.textContent = 'Choose the second point. Press Escape to cancel.';
    } else {
      last = point;
      setMeasuring(false);
      const m = measure(image, first, last);
      const angle = m.angle === null ? '' : ' · PA ' + (Math.round(m.angle * 10) / 10 % 360).toFixed(1) + '°';
      info.textContent = m.arcsec.toFixed(2) + '″ · ' + (m.arcsec / 60).toFixed(3) + '′' + angle +
        '\n' + m.pixels.toFixed(1) + ' px · Position angle east of north';
    }
    updateBadge();
    draw();
    return true;
  }

  ui.measure.onclick = () => {
    const start = !measuring;
    clearRuler();
    if (!start) return;
    beginMeasure();
    setMeasuring(true);
    info.textContent = 'Choose the first point or a catalog marker.';
    if (matchMedia('(max-width: 700px)').matches) ui.viewer.scrollIntoView({ block: 'center' });
  };
  ui['clear-ruler'].onclick = clearRuler;
  ui.viewer.addEventListener('pointermove', event => {
    if (!measuring || !first || event.buttons) return;
    const rect = ui.viewer.getBoundingClientRect(), frame = currentFrame();
    const p = { x: frame.x + (event.clientX - rect.left) / rect.width * frame.width,
      y: frame.y + (event.clientY - rect.top) / rect.height * frame.height };
    hover = skyAt(image, p) ? p : undefined;
    draw();
  });

  function updateBadge() {
    ui.layers.classList.toggle('modified', Boolean(ui.band.value || first || sources.some(s => ui['show-' + s].checked)));
    ui['retry-layers'].hidden = !failed.size;
  }

  function removeCutout() {
    windowEl.hidden = true;
    windowEl.replaceChildren();
    if (cutout) {
      URL.revokeObjectURL(cutout.img.src);
      cutout = undefined;
      darkroom.setSurvey('');
    }
  }

  function cancel(id) {
    jobs.get(id)?.controller.abort();
    jobs.delete(id);
    failed.delete(id);
  }

  function clearLayer(id) {
    cancel(id);
    if (id === 'band') {
      removeCutout();
      bandInfo.textContent = 'Compare the same sky across wavelengths. Resolution and coverage vary.';
    } else {
      pins.delete(id);
      ui['pins-' + id].replaceChildren();
      ui['count-' + id].textContent = '';
      if (chosen?.source === id) clearDetail();
      else if (chosen) inspectPin(chosen, false);
    }
    updateBadge();
  }

  function clearDetail() {
    chosen = undefined;
    ui['pin-detail'].hidden = true;
    ui['pin-detail'].replaceChildren();
    for (const button of drawing.querySelectorAll('[aria-pressed=true]')) button.setAttribute('aria-pressed', 'false');
  }

  function inspectPin(target, reveal = true) {
    if (reveal && ui.observatory.hidden) switchPanel('layers');
    const detail = ui['pin-detail'];
    const nearby = [...pins.values()].flat().filter(entry => !entry.button.hidden &&
      Math.hypot(target.screen.x - entry.screen.x, target.screen.y - entry.screen.y) <= 12);
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'Nearby catalog records');
    for (const entry of nearby) {
      select.add(new Option(entry.row.name + (entry.row.type ? ' · ' + entry.row.type : '')));
    }
    select.onchange = () => show(nearby[select.selectedIndex]);
    function show(entry) {
      clearDetail();
      chosen = entry;
      const { button, source, pixel, row } = entry;
      button.setAttribute('aria-pressed', 'true');
      detail.hidden = false;
      const card = resultCard({ ...row, separation: null }, source, () => {
        viewer.viewport.panTo(viewer.world.getItemAt(0).imageToViewportCoordinates(pixel.x, pixel.y));
      });
      const coordinates = document.createElement('p');
      coordinates.className = 'metadata';
      coordinates.textContent = 'RA ' + row.ra.toFixed(6) + '° · Dec ' + row.dec.toFixed(6) + '°';
      if (nearby.length > 1) {
        const label = document.createElement('label');
        label.className = 'metadata';
        label.append(nearby.length + ' nearby records', select);
        detail.append(label);
        select.selectedIndex = nearby.indexOf(entry);
      }
      detail.append(card, coordinates);
      if (reveal) detail.scrollIntoView({ block: 'nearest' });
    }
    show(target);
  }

  function showPins(source, { rows, limited }) {
    const entries = [];
    const container = ui['pins-' + source];
    for (const row of rows) {
      const pixel = pixelAt(image, row);
      if (!skyAt(image, pixel)) continue;
      const button = document.createElement('button');
      button.className = 'sky-pin ' + source;
      button.type = 'button';
      const label = document.createElement('span');
      label.textContent = row.name;
      button.append(label);
      button.setAttribute('aria-label', row.name);
      button.title = [row.name, row.type, row.redshift != null ? 'z = ' + row.redshift : ''].filter(Boolean).join(' · ');
      const entry = { pixel, button, row, source };
      button.onclick = () => { if (!place(pixel)) inspectPin(entry); };
      entries.push(entry);
    }
    // Draw the most prominent source on top where markers overlap.
    container.replaceChildren(...entries.map(entry => entry.button).reverse());
    pins.set(source, entries);
    draw();
    if (chosen) {
      const active = pins.get(chosen.source)?.find(e => e.row.name === chosen.row.name);
      if (active && !active.button.hidden) inspectPin(active, false);
      else clearDetail();
    }
    const visible = entries.filter(e => !e.button.hidden).length;
    ui['count-' + source].textContent = visible + ' in view' + (limited ? ' · limited' : '');
  }

  async function loadBand(url, box, signal) {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(response.status === 422 ? 'empty' : 'unavailable');
    const img = new Image();
    img.alt = '';
    img.src = URL.createObjectURL(await response.blob());
    try {
      await img.decode();
      signal.throwIfAborted();
      if (cutout) URL.revokeObjectURL(cutout.img.src);
      cutout = { img, box };
      windowEl.replaceChildren(img);
      windowEl.hidden = false;
      darkroom.setSurvey(ui.band.selectedOptions[0].dataset.label);
      draw();
      bandInfo.textContent = ui.band.value === 'paired'
        ? 'Aligned with Gaia stars. Outside the overlap the original image shows through.'
        : 'Drag the divider or turn off Split view to blend. Hold Space for the original.';
    } finally {
      if (cutout?.img !== img) URL.revokeObjectURL(img.src);
    }
  }

  async function load(id, box) {
    const band = id === 'band';
    const params = new URLSearchParams({ box: [box.x, box.y, box.width, box.height].join(',') });
    if (band) params.set('band', ui.band.value);
    else params.set('source', id);
    const url = '/api/' + (band ? 'survey/' : 'catalog/') + image.id + '?' + params;
    if (jobs.get(id)?.url === url) return;
    cancel(id);
    const controller = new AbortController();
    const { signal } = controller;
    jobs.set(id, { url, controller });
    const status = band ? bandInfo : ui['count-' + id];
    status.textContent = band ? (ui.band.value === 'paired' ? 'Preparing aligned telescope image…' : 'Aligning survey…') : 'Searching…';
    try {
      if (band) await loadBand(url, box, signal);
      else {
        const data = await request(url, { signal });
        if (!signal.aborted) showPins(id, data);
      }
    } catch (error) {
      if (signal.aborted) return;
      clearLayer(id);
      if (error.message === 'empty') {
        status.textContent = ui.band.value === 'paired' ? 'No overlap here. Zoom out or return to the cluster core.' : 'No survey detail here. Try a wider area or another band.';
      } else {
        failed.add(id);
        status.textContent = band ? 'Comparison unavailable. Original image is still visible.' : 'Unavailable';
      }
    } finally {
      updateBadge();
    }
  }

  function refresh() {
    clearTimeout(timer);
    if (!image || !viewer.world.getItemCount()) return;
    const box = clipFrame(currentFrame(), image);
    for (const id of ['band', ...sources]) {
      if (!(id === 'band' ? ui.band.value : ui['show-' + id].checked)) continue;
      if (Math.min(box.width, box.height) < 8) {
        clearLayer(id);
        if (id === 'band') bandInfo.textContent = 'Move the view back onto the image.';
      } else load(id, box);
    }
    updateBadge();
  }

  function schedule() {
    if (!image || (!ui.band.value && !sources.some(id => ui['show-' + id].checked))) return;
    clearTimeout(timer);
    timer = setTimeout(refresh, 450);
  }

  function stopBand() {
    ui.band.value = '';
    ui['band-settings'].hidden = true;
    clearLayer('band');
  }

  function reset() {
    clearTimeout(timer);
    ui['band-split'].checked = true;
    ui.opacity.value = 100;
    ui.opacity.oninput();
    ui['show-labels'].checked = false;
    drawing.classList.remove('named');
    for (const id of sources) {
      ui['show-' + id].checked = false;
      clearLayer(id);
    }
    stopBand();
    clearRuler();
    updateBadge();
  }

  ui.band.onchange = () => {
    clearLayer('band');
    ui['band-settings'].hidden = !ui.band.value;
    refresh();
  };
  ui.opacity.oninput = () => {
    windowEl.style.opacity = Number(ui.opacity.value) / 100;
    ui['opacity-value'].value = ui.opacity.value + '%';
  };
  for (const id of sources) {
    ui['show-' + id].onchange = () => {
      if (!ui['show-' + id].checked) clearLayer(id);
      else refresh();
    };
  }
  ui['show-labels'].onchange = () => {
    drawing.classList.toggle('named', ui['show-labels'].checked);
    draw();
  };
  ui['retry-layers'].onclick = refresh;
  ui['reset-layers'].onclick = reset;
  return {
    draw, schedule, place, stopBand, cancelMeasure() { if (measuring) clearRuler(); },
    reset(next) {
      image = undefined;
      reset();
      image = calibration(next) && next;
      ui.band.dataset.telescope = next.telescope ?? '';
      ui.band.querySelector('option[value="paired"]')?.remove();
      if (image?.paired) {
        const other = fields.get(image.paired);
        const label = other.telescope === 'Hubble' ? 'Hubble composite' : 'Webb NIRCam';
        const option = new Option(label + ' · ' + other.mb + ' MB on first open', 'paired');
        option.dataset.label = label;
        ui.band.options[0].after(option);
      }
      ui.layers.hidden = !image;
      if (!image && !ui.observatory.hidden) switchPanel('explore');
    },
  };
}
