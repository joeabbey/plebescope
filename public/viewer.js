import { modes } from './modes.js';

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(element => [element.id, element]));
const zoomer = OpenSeadragon({
  id: 'viewer',
  showNavigationControl: false,
  maxZoomPixelRatio: 4,
  minZoomImageRatio: 0.85,
  visibilityRatio: 0.4,
  animationTime: 0.36,
  imageLoaderLimit: 12,
  timeout: 20_000,
  placeholderFillStyle: '#07090c',
});
let activeImage;
const initialParams = new URLSearchParams(window.location.search);
const requestedMode = initialParams.get('mode');
let modeId = Object.hasOwn(modes, requestedMode) ? requestedMode : 'lenses';
let referenceImage;
const results = new Map();
let regions = [];
let selected;
let busy = false;
let ready = false;

function controls() {
  ui.choose.disabled = busy;
  ui.example.disabled = busy;
  ui.mode.disabled = busy;
  ui['choose-reference'].disabled = busy || !ready || Boolean(activeImage?.credit);
  ui.scan.disabled = busy || !ready || (modeId === 'supernovae' && !referenceImage);
  ui.fit.disabled = !ready;
  ui['zoom-in'].disabled = !ready;
  ui['zoom-out'].disabled = !ready;
}

async function request(url, options) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'The request failed.');
  return data;
}

function regionBounds(region) {
  const item = zoomer.world.getItemAt(0);
  return item.imageToViewportRectangle(region.x, region.y, region.width, region.height);
}

function renderBoxes() {
  zoomer.clearOverlays();
  if (!ready || !ui['show-boxes'].checked) return;
  const selectedMatchesReference = regions.some(region => region.id === selected && region.matchesReference);
  for (const region of regions) {
    if (region.reference && selectedMatchesReference) continue;
    if (region.matchesReference && region.id !== selected) continue;
    const box = document.createElement('div');
    box.className = 'box';
    box.classList.toggle('selected', region.id === selected);
    box.classList.toggle('reference', Boolean(region.reference));
    box.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.textContent = region.marker;
    box.append(label);
    zoomer.addOverlay({ element: box, location: regionBounds(region), checkResize: false });
  }
}

function focusRegion(region) {
  if (!ready) return;
  selected = region.id;
  for (const button of ui.candidates.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.region === selected));
  }
  renderBoxes();
  const { x, y, width, height } = regionBounds(region);
  const view = new OpenSeadragon.Rect(x - width * 0.65, y - height * 0.65, width * 2.3, height * 2.3);
  zoomer.viewport.fitBoundsWithConstraints(view);
}

function renderResults(candidates = []) {
  const mode = modes[modeId];
  const reference = modeId === 'lenses' ? activeImage.reference
    : modeId === 'mergers' ? activeImage.interactingPair : undefined;
  regions = candidates.map((region, index) => {
    const referenceX = reference && reference.x + reference.width / 2;
    const referenceY = reference && reference.y + reference.height / 2;
    const matchesReference = reference && referenceX >= region.x && referenceX <= region.x + region.width
      && referenceY >= region.y && referenceY <= region.y + region.height;
    return { ...region, matchesReference, marker: String(index + 1) };
  });
  if (reference) {
    regions.unshift({ ...reference, reference: true, marker: 'Ref' });
  }
  ui.candidates.replaceChildren();
  for (const region of regions) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'result';
    button.dataset.region = region.id;
    button.setAttribute('aria-pressed', String(region.id === selected));
    const marker = document.createElement('span');
    marker.className = region.reference ? 'marker reference' : 'marker';
    marker.textContent = region.marker;
    marker.setAttribute('aria-hidden', 'true');
    const detail = document.createElement('span');
    const title = document.createElement('strong');
    const referenceTitle = modeId === 'mergers' ? 'NASA interacting pair' : 'NASA reference lens';
    title.textContent = region.reference ? referenceTitle : `${mode.result} ${region.marker}`;
    const subtitle = document.createElement('small');
    subtitle.textContent = region.reference ? `Documented in the ${activeImage.name} field` : `${mode.score} ${region.score.toFixed(1)}`;
    detail.append(title, subtitle);
    if (region.detail) {
      const reason = document.createElement('small');
      reason.textContent = region.detail;
      detail.append(reason);
    }
    if (region.matchesReference) {
      const match = document.createElement('small');
      match.textContent = 'Overlaps NASA reference';
      detail.append(match);
    }
    button.append(marker, detail);
    button.addEventListener('click', () => focusRegion(region));
    item.append(button);
    ui.candidates.append(item);
  }
  renderBoxes();
}

function updateUrl() {
  const url = new URL(window.location.href);
  if (activeImage?.credit && activeImage.id !== 'roman') url.searchParams.set('image', activeImage.id);
  else url.searchParams.delete('image');
  if (modeId === 'lenses') url.searchParams.delete('mode');
  else url.searchParams.set('mode', modeId);
  window.history.replaceState(null, '', url);
}

function showMode() {
  const mode = modes[modeId];
  ui.mode.value = modeId;
  ui['candidate-title'].textContent = mode.heading;
  ui.scan.textContent = mode.action;
  ui.comparison.hidden = modeId !== 'supernovae';
  ui['reference-name'].textContent = referenceImage?.name
    ?? (activeImage?.credit ? 'Use Open JPEG to load the later exposure first.' : '');
  const previous = results.get(modeId);
  ui['scan-status'].textContent = previous?.status ?? mode.help;
  if (activeImage) renderResults(previous?.candidates);
  controls();
}

function showImage(image) {
  activeImage = image;
  referenceImage = undefined;
  results.clear();
  ready = false;
  selected = undefined;
  ui.example.value = image.credit ? image.id : '';
  updateUrl();
  const formatter = new Intl.NumberFormat();
  ui['image-name'].textContent = image.name;
  ui['image-size'].textContent = `${formatter.format(image.width)} × ${formatter.format(image.height)} px`;
  ui.credit.textContent = image.credit ?? 'Local JPEG';
  ui.zoom.textContent = '';
  ui.notice.textContent = 'Opening tiles…';
  showMode();
  zoomer.open({
    Image: {
      xmlns: 'http://schemas.microsoft.com/deepzoom/2008',
      Url: image.tiles,
      Format: image.format,
      Overlap: String(image.overlap),
      TileSize: String(image.tileSize),
      Size: { Width: String(image.width), Height: String(image.height) },
    },
  });
}

async function loadExample(id) {
  busy = true;
  controls();
  try {
    showImage(await request(`/api/${id}`));
  } catch (error) {
    ui.example.value = activeImage?.credit ? activeImage.id : '';
    ui.notice.textContent = error.message;
  } finally {
    busy = false;
    controls();
  }
}

function updateZoom() {
  if (!ready) return;
  const item = zoomer.world.getItemAt(0);
  const zoom = item.viewportToImageZoom(zoomer.viewport.getZoom(true));
  ui.zoom.textContent = `${(zoom * 100).toFixed(zoom < 0.1 ? 1 : 0)}% of full size`;
}

zoomer.addHandler('open', () => {
  ready = true;
  ui.notice.textContent = '';
  controls();
  renderBoxes();
  updateZoom();
});
zoomer.addHandler('open-failed', () => {
  ready = false;
  ui.notice.textContent = 'Could not open the image tiles.';
  controls();
});
zoomer.addHandler('tile-load-failed', event => {
  if (event.tile.level < 4) ui.notice.textContent = 'Image tiles unavailable. Try opening the image again.';
});
zoomer.addHandler('animation', updateZoom);
zoomer.addHandler('resize', updateZoom);
ui['show-boxes'].addEventListener('change', renderBoxes);
ui.example.addEventListener('change', () => loadExample(ui.example.value));
ui.mode.addEventListener('change', () => {
  modeId = ui.mode.value;
  selected = undefined;
  updateUrl();
  showMode();
});
ui.choose.addEventListener('click', () => ui.file.click());
ui['choose-reference'].addEventListener('click', () => ui['reference-file'].click());
ui.fit.addEventListener('click', () => zoomer.viewport.goHome());
ui['zoom-in'].addEventListener('click', () => zoomer.viewport.zoomBy(1.5).applyConstraints());
ui['zoom-out'].addEventListener('click', () => zoomer.viewport.zoomBy(1 / 1.5).applyConstraints());

function upload(file) {
  return request('/api/image', {
    method: 'POST',
    headers: { 'Content-Type': 'image/jpeg', 'X-File-Name': encodeURIComponent(file.name) },
    body: file,
  });
}

ui.file.addEventListener('change', async () => {
  const [file] = ui.file.files;
  ui.file.value = '';
  if (!file) return;
  busy = true;
  controls();
  ui.notice.textContent = 'Preparing zoom tiles…';
  try {
    showImage(await upload(file));
  } catch (error) {
    ui.notice.textContent = '';
    ui['scan-status'].textContent = error.message;
  } finally {
    busy = false;
    controls();
  }
});

ui['reference-file'].addEventListener('change', async () => {
  const [file] = ui['reference-file'].files;
  ui['reference-file'].value = '';
  if (!file) return;
  busy = true;
  controls();
  ui['scan-status'].textContent = 'Preparing the earlier exposure…';
  try {
    const image = await upload(file);
    if (image.width !== activeImage.width || image.height !== activeImage.height) {
      throw new Error('Both JPEGs must have the same pixel dimensions and be aligned to the same sky.');
    }
    referenceImage = image;
    results.delete('supernovae');
    selected = undefined;
    showMode();
  } catch (error) {
    ui['scan-status'].textContent = error.message;
  } finally {
    busy = false;
    controls();
  }
});

ui.scan.addEventListener('click', async () => {
  if (!ready || busy) return;
  busy = true;
  controls();
  const mode = modes[modeId];
  ui['scan-status'].textContent = mode.scan;
  try {
    const params = new URLSearchParams({ mode: modeId });
    if (modeId === 'supernovae') params.set('reference', referenceImage.id);
    const { candidates } = await request(`/api/scan/${activeImage.id}?${params}`, { method: 'POST' });
    const status = candidates.length
      ? `${candidates.length} ranked ${candidates.length === 1 ? 'candidate' : 'candidates'}. Select one to inspect it.`
      : 'No candidates passed the detection criteria.';
    results.set(modeId, { candidates, status });
    selected = undefined;
    showMode();
  } catch (error) {
    ui['scan-status'].textContent = error.message;
  } finally {
    busy = false;
    controls();
  }
});
showMode();
const requested = initialParams.get('image');
loadExample(requested === 'fornax' ? 'fornax' : 'roman');
