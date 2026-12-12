import { orientation } from './atlas-view.js';
import { storage } from './storage.js';
// Frames are in original image pixels. Keep the whole rectangle on other screen shapes.
export function encodeFrame({ x, y, width, height, rotation = 0 }) {
  const angle = Math.round(orientation(rotation) * 10);
  return [x, y, width, height].map(n => Math.round(n * 100) / 100).join(',') + (angle ? '~r' + angle : '');
}

// Scans and survey requests take axis-aligned source rectangles.
export function frameBounds(frame) {
  if (!frame.rotation) return frame;
  const angle = frame.rotation * Math.PI / 180;
  const c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
  const width = frame.width * c + frame.height * s;
  const height = frame.height * c + frame.width * s;
  return { x: frame.x + (frame.width - width) / 2, y: frame.y + (frame.height - height) / 2, width, height };
}

export function decodeFrame(value, image) {
  if (typeof value !== 'string') return;
  const match = /^(-?\d+(?:\.\d+)?(?:,-?\d+(?:\.\d+)?){3})(?:~r([1-9]\d{0,3}))?$/.exec(value);
  if (!match) return;
  const [x, y, width, height] = match[1].split(',').map(Number);
  const rotation = Number(match[2] ?? 0) / 10;
  const limit = 16 * Math.max(image.width, image.height);
  if (rotation >= 360 || width < 1 || height < 1 || width > limit || height > limit) return;
  const frame = { x, y, width, height };
  if (rotation) frame.rotation = rotation;
  const box = frameBounds(frame);
  if (box.x >= image.width || box.y >= image.height || box.x + box.width <= 0 || box.y + box.height <= 0) return;
  return frame;
}

export function fieldStops(image) {
  const stops = [];
  function add(name, notes, target, size) {
    if (!target) return;
    const width = size ?? Math.max(target.width, target.height) * 2;
    const x = target.x + (target.width ?? 0) / 2 - width / 2;
    const y = target.y + (target.height ?? 0) / 2 - width / 2;
    stops.push({ name, notes, frame: encodeFrame({ x, y, width, height: width }) });
  }
  for (const [name, notes, x, y, size] of image.stops ?? []) add(name, notes, { x, y }, size);
  add('Gravitational lens', 'Look for the blue arc around the bright galaxy.', image.reference);
  add('Interacting pair', 'Follow the faint tails between the galaxies.', image.interactingPair);
  add('Diffraction spikes', 'Inspect the rays around a bright star.', image.spikeExample, image.spikeSize ?? 360);
  return stops;
}

// Use the pyramid directly. Even at full-field scale a thumbnail needs at most four tiles.
export function thumbnailTiles(image, bounds, size) {
  const side = Math.min(bounds.width, bounds.height);
  const x = bounds.x + (bounds.width - side) / 2;
  const y = bounds.y + (bounds.height - side) / 2;
  const maxLevel = Math.ceil(Math.log2(Math.max(image.width, image.height)));
  const down = Math.min(maxLevel, Math.max(0, Math.floor(Math.log2(side / size))));
  const span = image.tileSize * 2 ** down;
  const factor = size / side;
  const tiles = [];
  for (let row = Math.max(0, Math.floor(y / span)); row * span < Math.min(y + side, image.height); row++) {
    for (let col = Math.max(0, Math.floor(x / span)); col * span < Math.min(x + side, image.width); col++) {
      const left = col ? image.overlap : 0;
      const top = row ? image.overlap : 0;
      tiles.push({
        src: image.tiles + (maxLevel - down) + '/' + col + '_' + row + '.' + image.format,
        x: (col * span - x) * factor, y: (row * span - y) * factor,
        left, top, scale: factor * 2 ** down,
      });
    }
  }
  return tiles;
}

export function drawThumbnail(canvas, image, bounds) {
  const context = canvas.getContext('2d');
  for (const tile of thumbnailTiles(image, bounds, canvas.width)) {
    const source = new Image();
    source.fetchPriority = 'low';
    source.onload = () => {
      const w = Math.min(source.width - tile.left, image.tileSize);
      const h = Math.min(source.height - tile.top, image.tileSize);
      context.drawImage(source, tile.left, tile.top, w, h, tile.x, tile.y, w * tile.scale, h * tile.scale);
    };
    source.src = tile.src;
  }
}

export function createExplorer(ui, getFrame, goTo, getLink) {
  let image, key, saved, editing, lastRead;
  const previews = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting || !target.isConnected) continue;
      previews.unobserve(target);
      drawThumbnail(target, image, decodeFrame(target.dataset.frame, image));
    }
  });

  function row(place, editable) {
    const item = document.createElement('div');
    item.className = 'place';
    const button = document.createElement('button');
    button.className = 'result';
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 112;
    canvas.dataset.frame = place.frame;
    canvas.setAttribute('aria-hidden', 'true');
    previews.observe(canvas);
    const text = document.createElement('span');
    const title = document.createElement('strong');
    title.textContent = place.name;
    const detail = document.createElement('small');
    detail.textContent = place.notes;
    text.append(title, detail);
    button.append(canvas, text);
    button.onclick = () => {
      const frame = decodeFrame(place.frame, image);
      if (editable) frame.rotation ??= 0;
      goTo(frame);
    };
    item.append(button);
    if (editable) {
      const edit = document.createElement('button');
      edit.textContent = '•••';
      edit.title = 'Edit ' + place.name;
      edit.setAttribute('aria-label', edit.title);
      edit.onclick = () => openEditor(place);
      item.append(edit);
    }
    return item;
  }

  function renderSaved() {
    for (const canvas of ui.bookmarks.querySelectorAll('canvas')) previews.unobserve(canvas);
    ui.bookmarks.replaceChildren(...saved.map(place => row(place, true)));
  }

  function openEditor(place) {
    editing = place;
    ui['editor-title'].textContent = place ? 'Edit saved view' : 'Save current view';
    ui['view-name'].value = place?.name ?? 'View ' + (saved.length + 1);
    ui['view-notes'].value = place?.notes ?? '';
    ui['editor-error'].textContent = '';
    ui.remove.hidden = !place;
    ui.remove.textContent = 'Delete';
    ui.editor.showModal();
    ui['view-name'].select();
  }

  function commit(next) {
    try {
      if (storage.getItem(key) !== lastRead) {
        ui['editor-error'].textContent = 'Views changed in another tab. Cancel to load the latest views.';
        return;
      }
      const json = JSON.stringify(next);
      storage.setItem(key, json);
      lastRead = json;
    } catch {
      ui['editor-error'].textContent = 'Unable to save. Check browser storage permissions and space.';
      return;
    }
    ui.editor.close();
  }

  ui.bookmark.onclick = () => openEditor();
  ui.cancel.onclick = () => ui.editor.close();
  ui.remove.onclick = () => {
    if (ui.remove.textContent === 'Delete') ui.remove.textContent = 'Confirm delete';
    else commit(saved.filter(place => place !== editing));
  };
  ui['view-form'].onsubmit = event => {
    event.preventDefault();
    const name = ui['view-name'].value.trim();
    if (!name) {
      ui['editor-error'].textContent = 'Enter a name for this view.';
      return;
    }
    const place = { name, notes: ui['view-notes'].value.trim(), frame: editing?.frame ?? encodeFrame(getFrame()) };
    commit(editing ? saved.map(old => old === editing ? place : old) : [place, ...saved]);
  };
  ui['copy-link'].onclick = async () => {
    const link = getLink();
    ui['link-text'].hidden = true;
    try {
      await navigator.clipboard.writeText(link);
      ui.feedback.textContent = 'Link copied. Opens in a running copy of Plebescope on this port.';
    } catch {
      ui.feedback.textContent = 'Copy the selected link.';
      ui['link-text'].hidden = false;
      ui['link-text'].value = link;
      ui['link-text'].select();
    }
  };

  window.addEventListener('storage', event => {
    if (image && !ui.editor.open && (event.key === key || event.key === null)) loadSaved();
  });
  ui.editor.addEventListener('close', loadSaved);

  return function showField(next) {
    image = next;
    previews.disconnect();
    ui.feedback.textContent = '';
    ui['link-text'].hidden = true;
    ui['copy-link'].hidden = !image.credit;
    ui.highlights.hidden = !image.credit;
    ui.stops.replaceChildren(...fieldStops(image).map(place => row(place, false)));
    ui['saved-info'].textContent = image.credit
      ? 'Views and notes stay in this browser. Links include only the field, framing and rotation.'
      : 'Reopen the same image in this browser to see your saved views and notes.';
    key = 'plebescope.views.v1.' + (image.fingerprint ?? image.id);
    loadSaved();
  };

  function loadSaved() {
    saved = [];
    try {
      lastRead = storage.getItem(key);
      const data = JSON.parse(lastRead ?? '[]');
      saved = data.filter(p => typeof p?.name === 'string' && typeof p.notes === 'string' && decodeFrame(p.frame, image));
    } catch {
      ui.feedback.textContent = 'Unable to read saved views in this browser.';
    }
    renderSaved();
  }
}
