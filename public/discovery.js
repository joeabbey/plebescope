import { frameBounds } from './explore.js';
import { storage } from './storage.js';
export function parseRegion(value, image) {
  if (typeof value !== 'string' || !/^\d+,\d+,\d+,\d+$/.test(value)) return;
  const [x, y, width, height] = value.split(',').map(Number);
  if (width < 96 || height < 96 || width * height > 12_000_000 ||
      x + width > image.width || y + height > image.height) return;
  return { x, y, width, height };
}

export function clipFrame(view, image) {
  const frame = frameBounds(view);
  const x = Math.max(0, Math.floor(frame.x));
  const y = Math.max(0, Math.floor(frame.y));
  const width = Math.max(0, Math.min(image.width, Math.ceil(frame.x + frame.width)) - x);
  const height = Math.max(0, Math.min(image.height, Math.ceil(frame.y + frame.height)) - y);
  return { x, y, width, height };
}

export function scanKey(image, mode, reference) {
  const id = image.fingerprint ?? image.id;
  const pair = mode === 'supernovae' ? '.' + reference?.fingerprint : '';
  return 'plebescope.scans.v1.' + id + '.' + mode + pair;
}

export function reviewKey(box) {
  return [box.x, box.y, box.width, box.height].map(Math.round).join(',');
}

// Hide duplicate NASA markers only when both boxes are on display.
export function visibleBoxes(filtered, selected) {
  if (!filtered.some(box => box.reference)) return filtered;
  const selectedMatch = filtered.some(box => box.id === selected && box.matchesReference);
  return filtered.filter(box => box.reference ? !selectedMatch : !box.matchesReference || box.id === selected);
}

export class ViewHistory {
  entries = [];
  index = -1;

  record(frame) {
    const previous = this.entries[this.index];
    // Fitting a shared rectangle can introduce subpixel rounding differences.
    if (previous) {
      const [last, angle] = previous.split('~r');
      const [next, rotation] = frame.split('~r');
      const parts = last.split(',').map(Number);
      if (angle === rotation && next.split(',').every((value, i) => Math.abs(Number(value) - parts[i]) < 0.1)) return;
    }
    this.entries.splice(this.index + 1);
    this.entries.push(frame);
    if (this.entries.length > 100) this.entries.shift();
    this.index = this.entries.length - 1;
  }

  move(delta) {
    const next = this.index + delta;
    if (next < 0 || next >= this.entries.length) return;
    this.index = next;
    return this.entries[next];
  }
}

// The browser stores bounding boxes and ratings. Fresh thumbnails use the
// current image's tiles, including when a local file has a new upload ID.
export function scanHistory(key) {
  let runs = [];
  let error = '';
  try {
    const items = JSON.parse(storage.getItem(key) ?? '[]');
    runs = items.filter(item => Array.isArray(item?.candidates) && item.ratings).slice(0, 10);
  } catch {
    error = 'Unable to read local scan history.';
  }
  function save() {
    try {
      storage.setItem(key, JSON.stringify(runs));
      error = '';
    } catch {
      error = 'Browser storage is unavailable. New results are in memory only.';
    }
  }
  return {
    runs, get error() { return error; },
    add(candidates, area) {
      const ratings = {};
      for (const box of candidates) {
        const k = reviewKey(box);
        const prior = runs.find(run => run.candidates.some(p => reviewKey(p) === k));
        if (prior?.ratings[k]) ratings[k] = prior.ratings[k];
      }
      runs.unshift({ time: Date.now(), area, candidates, ratings });
      runs.splice(10);
      save();
    },
    rate(run, box, value) {
      const k = reviewKey(box);
      if (run.ratings[k] === value) delete run.ratings[k];
      else run.ratings[k] = value;
      save();
    },
  };
}

export function createArea(ui, viewer, getImage, getFrame, refresh) {
  let start, custom;
  const rect = ui.selection.firstElementChild;
  function stop() {
    start = null;
    ui.selection.hidden = true;
    rect.hidden = true;
    ui.draw.textContent = custom ? 'Redraw region' : 'Draw region';
  }
  function toggle() {
    if (!ui.selection.hidden) {
      stop();
      refresh();
      return;
    }
    ui.draw.textContent = 'Cancel drawing';
    ui.selection.hidden = false;
    ui.selection.scrollIntoView({ block: 'nearest' });
    refresh();
  }
  function local(event) {
    const bounds = ui.selection.getBoundingClientRect();
    return new OpenSeadragon.Point(Math.max(0, Math.min(bounds.width, event.clientX - bounds.left)),
      Math.max(0, Math.min(bounds.height, event.clientY - bounds.top)));
  }
  function toImage(point) {
    return viewer.world.getItemAt(0).viewportToImageCoordinates(viewer.viewport.pointFromPixel(point, true));
  }
  function bounds(a, b) {
    return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
  }
  ui.selection.onpointerdown = event => {
    if (start || !event.isPrimary || event.button !== 0) return;
    start = local(event);
    ui.selection.setPointerCapture(event.pointerId);
  };
  ui.selection.onpointermove = event => {
    if (!start || !event.isPrimary) return;
    const box = bounds(toImage(start), toImage(local(event)));
    const item = viewer.world.getItemAt(0);
    const top = item.imageToViewerElementCoordinates(new OpenSeadragon.Point(box.x, box.y));
    const zoom = item.viewportToImageZoom(viewer.viewport.getZoom(true));
    rect.hidden = false;
    Object.assign(rect.style, { left: top.x + 'px', top: top.y + 'px', width: box.width * zoom + 'px',
      height: box.height * zoom + 'px', transformOrigin: '0 0', rotate: viewer.viewport.getRotation(true) + 'deg' });
  };
  ui.selection.onpointerup = event => {
    if (!start || !event.isPrimary) return;
    custom = clipFrame(bounds(toImage(start), toImage(local(event))), getImage());
    stop();
    refresh();
  };
  ui.selection.onpointercancel = () => { stop(); refresh(); };
  ui.draw.onclick = toggle;
  ui.scope.onchange = () => {
    stop();
    if (ui.scope.value === 'custom') return toggle();
    refresh();
  };
  function current() {
    if (ui.scope.value === 'custom') return custom;
    if (ui.scope.value === 'visible') return clipFrame(getFrame(), getImage());
  }
  function describe() {
    ui.draw.hidden = ui.scope.value !== 'custom';
    const box = current();
    const full = ui.scope.value === 'full';
    const text = !box ? (full ? 'Full resolution · May take several minutes.' : 'Drag a rectangle on the image.') :
      box.width < 96 || box.height < 96 ? 'Select at least 96 × 96 pixels.' :
      box.width * box.height > 12_000_000 ? 'Zoom in or draw a smaller area (12 MP max).' :
      box.width.toLocaleString() + ' × ' + box.height.toLocaleString() + (getImage().atlas ? ' px · Survey cutout' : ' px · Native resolution');
    if (ui['area-info'].textContent !== text) ui['area-info'].textContent = text;
    return full || Boolean(box && parseRegion([box.x, box.y, box.width, box.height].join(','), getImage()));
  }
  function restore(box, scope = box ? 'custom' : 'full') {
    custom = box;
    stop();
    ui.scope.value = scope;
  }
  return { current, describe, stop, restore, reset: () => restore(undefined, 'visible') };
}
