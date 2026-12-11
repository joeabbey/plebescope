import { createInspector } from './inspector.js';
import { calibration, skyAt } from './sky.js';
import { createExplorer, decodeFrame, encodeFrame } from './explore.js';
import { modes } from './modes.js';

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(element => [element.id, element]));
const zoomer = OpenSeadragon({
  id: 'viewer',
  showNavigationControl: false,
  showNavigator: true,
  navigatorId: 'minimap',
  navigatorDisplayRegionColor: '#a5f1d0',
  navigatorOpacity: 1,
  navigatorBorderColor: '#42535f',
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
let pendingFrame = initialParams.get('view');
const showField = createExplorer(ui, currentFrame, goToFrame, () => viewLink().href);
const inspector = createInspector(ui, { request, renderOverlays, switchPanel, goToFrame, currentFrame });
let clickTimer;
let referenceImage;
const results = new Map();
let regions = [];
let selected;
let busy = false;
let ready = false;
let pickingStar = false;
let spikePreview;
let spikePoint;
const spikeInputs = ['spike-radius', 'spike-intensity', 'spike-glow', 'spike-core'];

function controls() {
  ui.choose.disabled = busy;
  ui.example.disabled = busy;
  ui.mode.disabled = busy;
  ui['choose-reference'].disabled = busy || !ready || Boolean(activeImage?.credit);
  ui.scan.disabled = busy || !ready || (modeId === 'supernovae' && !referenceImage);
  ui.bookmark.disabled = ui['copy-link'].disabled = !ready || busy;
  ui['inspect-center'].disabled = !ready;
  ui.fit.disabled = !ready;
  ui['zoom-in'].disabled = !ready;
  ui['zoom-out'].disabled = !ready;
  ui['spike-pick'].disabled = busy || !ready;
  ui['spike-pick'].setAttribute('aria-pressed', String(pickingStar));
  ui['spike-example'].hidden = !pickingStar || !activeImage?.spikeExample;
  ui['spike-example'].disabled = busy || !ready;
  ui['spike-visibility'].hidden = !spikePreview;
  ui.peek.hidden = !spikePreview || !ui['spike-show'].checked;
  if (ui.peek.hidden) peek(false);
  ui['spike-settings'].hidden = !pickingStar && !spikePoint;
  for (const id of spikeInputs) ui[id].disabled = busy || !ready;
  ui.viewer.classList.toggle('picking', pickingStar && !busy);
}

async function request(url, options) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error || 'The request failed.');
    error.status = response.status;
    throw error;
  }
  return data;
}

function regionBounds(region) {
  const item = zoomer.world.getItemAt(0);
  return item.imageToViewportRectangle(region.x, region.y, region.width, region.height);
}

function renderOverlays() {
  zoomer.clearOverlays();
  if (!ready) return;
  if (spikePreview && ui['spike-show'].checked) {
    zoomer.addOverlay({
      element: spikePreview.element, location: regionBounds(spikePreview), checkResize: false,
    });
  }
  inspector.draw(zoomer);
  if (ui.detection.hidden || !ui['show-boxes'].checked) return;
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

function revealImage() {
  if (window.matchMedia('(max-width: 700px)').matches) {
    ui.viewer.scrollIntoView({ block: 'center' });
  }
}

function focusRegion(region) {
  if (!ready) return;
  revealImage();
  selected = region.id;
  for (const button of ui.candidates.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.region === selected));
  }
  renderOverlays();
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
  renderOverlays();
}

function currentFrame() {
  return zoomer.world.getItemAt(0).viewportToImageRectangle(zoomer.viewport.getBounds(true));
}

function goToFrame(bounds, immediate = false) {
  if (!ready || !bounds) return;
  if (!immediate) revealImage();
  zoomer.viewport.fitBoundsWithConstraints(regionBounds(bounds), immediate);
}

function viewLink() {
  const url = new URL('/', location.origin);
  if (activeImage?.credit) {
    if (activeImage.id !== 'roman') url.searchParams.set('image', activeImage.id);
    if (ready) url.searchParams.set('view', encodeFrame(currentFrame()));
  }
  return url;
}

function updateUrl() {
  const url = viewLink();
  if (!ui.detection.hidden) url.searchParams.set('mode', modeId);
  if (url.href !== location.href) window.history.replaceState(null, '', url);
}

function switchPanel(panel) {
  clearTimeout(clickTimer);
  for (const id of ['explore', 'catalog', 'detect']) {
    ui[id].setAttribute('aria-pressed', String(panel === id));
    ui[ui[id].getAttribute('aria-controls')].hidden = panel !== id;
  }
  document.querySelector('.inspector').scrollTop = 0;
  if (ready) {
    if (panel === 'catalog') inspector.readout();
    updateUrl();
    renderOverlays();
  }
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
  spikePreview = undefined;
  spikePoint = undefined;
  pickingStar = false;
  results.clear();
  ready = false;
  selected = undefined;
  ui.example.value = image.credit ? image.id : '';
  ui.position.textContent = '';
  clearTimeout(clickTimer);
  zoomer.gestureSettingsMouse.dblClickToZoom = Boolean(calibration(image));
  zoomer.gestureSettingsPen.dblClickToZoom = Boolean(calibration(image));
  inspector.reset(image);
  showField(image);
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
  const frame = currentFrame();
  const x = Math.round(frame.x + frame.width / 2);
  const y = Math.round(frame.y + frame.height / 2);
  const sky = skyAt(activeImage, { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 });
  if (!ui['sky-panel'].hidden) inspector.readout();
  ui.position.title = 'View center';
  ui.position.textContent = (sky ? `RA ${sky.ra.toFixed(5)}°  Dec ${sky.dec.toFixed(5)}°\n` : '') + `X ${x.toLocaleString()}   Y ${y.toLocaleString()}`;
  ui.zoom.textContent = `${(zoom * 100).toFixed(zoom < 0.1 ? 1 : 0)}% of full size`;
}

function pickStar() {
  clearTimeout(clickTimer);
  pickingStar = !pickingStar;
  ui.notice.textContent = pickingStar ? 'Select the center of a star with diffraction spikes.' : '';
  controls();
}

async function reduceSpikes(point, { focus = false, adjusting = false } = {}) {
  if (busy || !ready) return;
  const x = Math.round(point.x);
  const y = Math.round(point.y);
  busy = true;
  controls();
  ui.notice.textContent = 'Preparing spike reduction…';
  try {
    const params = new URLSearchParams({
      x, y, radius: ui['spike-radius'].value, intensity: ui['spike-intensity'].value,
      glow: ui['spike-glow'].value, core: ui['spike-core'].value,
    });
    const patch = await request(`/api/reduce-spikes/${activeImage.id}?${params}`, { method: 'POST' });
    if (patch.png) {
      const element = document.createElement('img');
      element.alt = '';
      element.className = 'spike-preview';
      element.src = `data:image/png;base64,${patch.png}`;
      await element.decode();
      spikePreview = { x: patch.x, y: patch.y, width: patch.width, height: patch.height, element };
    } else {
      spikePreview = undefined;
    }
    spikePoint = { x, y };
    if (!adjusting) ui['spike-show'].checked = true;
    pickingStar = false;
    ui.notice.textContent = '';
    renderOverlays();
    if (focus && spikePreview) {
      const bounds = regionBounds(spikePreview);
      const view = new OpenSeadragon.Rect(
        bounds.x - bounds.width * 0.08, bounds.y - bounds.height * 0.08,
        bounds.width * 1.16, bounds.height * 1.16,
      );
      zoomer.viewport.fitBoundsWithConstraints(view);
    }
  } catch (error) {
    ui.notice.textContent = error.message;
  } finally {
    busy = false;
    controls();
  }
}

zoomer.addHandler('open', () => {
  ready = true;
  goToFrame(decodeFrame(pendingFrame, activeImage), true);
  pendingFrame = null;
  updateUrl();
  ui.notice.textContent = '';
  controls();
  renderOverlays();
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
zoomer.addHandler('animation-finish', () => {
  if (ready) updateUrl();
});
zoomer.addHandler('resize', updateZoom);
zoomer.addHandler('canvas-click', event => {
  if (!ready || !event.quick || (!pickingStar && !calibration(activeImage))) return;
  event.preventDefaultAction = true;
  const viewPoint = zoomer.viewport.pointFromPixel(event.position, true);
  const imagePoint = zoomer.world.getItemAt(0).viewportToImageCoordinates(viewPoint);
  if (pickingStar) {
    if (!busy) reduceSpikes(imagePoint);
    return;
  }
  if (!skyAt(activeImage, imagePoint)) return;
  // Give OpenSeadragon time to distinguish a zoom gesture from a lookup.
  clearTimeout(clickTimer);
  clickTimer = setTimeout(() => {
    focusMode(false);
    inspector.inspect(imagePoint);
  }, zoomer.dblClickTimeThreshold + 10);
});
zoomer.addHandler('canvas-double-click', () => clearTimeout(clickTimer));
ui['show-boxes'].addEventListener('change', renderOverlays);
ui['spike-show'].addEventListener('change', () => {
  controls();
  renderOverlays();
});
ui['spike-pick'].addEventListener('click', pickStar);
ui['spike-example'].addEventListener('click', () => reduceSpikes(activeImage.spikeExample, { focus: true }));
for (const id of spikeInputs) {
  ui[id].addEventListener('input', () => {
    const value = Number(ui[id].value);
    const unit = id === 'spike-radius' || id === 'spike-core' ? ' px' : '%';
    ui[`${id}-value`].value = value.toLocaleString() + unit;
  });
  ui[id].addEventListener('change', () => {
    if (spikePoint && !pickingStar) reduceSpikes(spikePoint, { adjusting: true });
  });
}
ui.example.addEventListener('change', () => loadExample(ui.example.value));
ui.mode.addEventListener('change', () => {
  modeId = ui.mode.value;
  selected = undefined;
  updateUrl();
  showMode();
});
for (const id of ['explore', 'catalog', 'detect']) {
  ui[id].onclick = () => switchPanel(id);
}
ui['map-toggle'].onclick = () => {
  const hidden = ui.minimap.classList.toggle('concealed');
  ui['map-toggle'].setAttribute('aria-pressed', String(!hidden));
};

function focusMode(active) {
  document.body.classList.toggle('focus', active);
  ui.focus.setAttribute('aria-pressed', String(active));
}
ui.focus.onclick = () => focusMode(!document.body.classList.contains('focus'));

function peek(active) {
  const show = active && !ui.peek.hidden;
  ui.viewer.classList.toggle('peeking', show);
  ui.original.hidden = !show;
}
ui.peek.onpointerdown = event => {
  ui.peek.setPointerCapture(event.pointerId);
  peek(true);
};
ui.peek.onlostpointercapture = () => peek(false);
window.addEventListener('blur', () => peek(false));
window.addEventListener('keydown', event => {
  if (ui.editor.open || event.ctrlKey || event.altKey || event.metaKey ||
      event.target.closest('input, textarea, select')) return;
  if (event.code === 'Space' && !ui.peek.hidden &&
      (event.target === ui.peek || !event.target.closest('button'))) {
    event.preventDefault();
    peek(true);
  }
  if (event.repeat) return;
  if (event.key.toLowerCase() === 'f') ui.focus.click();
  if (event.key === 'Escape') focusMode(false);
});
window.addEventListener('keyup', event => {
  if (event.code === 'Space') peek(false);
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
switchPanel(Object.hasOwn(modes, requestedMode) ? 'detect' : 'explore');
showMode();
const requested = initialParams.get('image');
loadExample(requested === 'fornax' ? 'fornax' : 'roman');
