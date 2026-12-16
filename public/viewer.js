import { createCompass } from './compass.js';
import { dragAngle, orientation } from './atlas-view.js';
import { createLibrary } from './library.js';
import { setupAccount } from './account.js';
import { createAtlas } from './atlas.js';
import { resolveField } from './fields.js';
import { createObservatory } from './observatory.js';
import { createDarkroom } from './darkroom.js';
import { createArea, reviewKey, scanHistory, scanKey, ViewHistory, visibleBoxes } from './discovery.js';
import { createInspector } from './inspector.js';
import { calibration, northAngle, skyAt } from './sky.js';
import { createExplorer, drawThumbnail, decodeFrame, encodeFrame } from './explore.js';
import { modes } from './modes.js';
import { drawLensReferences, lensReferences } from './lens-references.js';

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(element => [element.id, element]));
await setupAccount(ui);
const zoomer = OpenSeadragon({
  id: 'viewer',
  showNavigationControl: false,
  showNavigator: true,
  gestureSettingsTouch: { pinchRotate: true },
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
let openLibrary = initialParams.get('library') === '1';
let pendingFrame = initialParams.get('view'), atlasRotation;
const openAtlas = createAtlas(ui, request, loadExample, () => ({ image: activeImage, frame: ready && currentFrame() }), updateUrl);
const rememberField = createLibrary(ui, loadExample);
const showField = createExplorer(ui, currentFrame, goToFrame, () => viewLink().href);
const inspector = createInspector(ui, { request, renderOverlays, switchPanel, goToFrame, currentFrame });
let clickTimer;
let referenceImage;
let publishedLensReferences = [];
const results = new Map();
const historyByField = new Map();
let history;
let runIndex = 0;
let filtered = [];
const stars = [];
const area = createArea(ui, zoomer, () => activeImage, currentFrame, () => {
  if (pickingStar && !ui.selection.hidden) pickStar();
  controls();
  renderOverlays();
});
const darkroom = createDarkroom(ui, zoomer, controls);
const observatory = createObservatory(ui, zoomer, {
  currentFrame, darkroom, request, switchPanel,
  beginMeasure() {
    clearTimeout(clickTimer);
    if (pickingStar) pickStar();
    area.stop();
  },
});
const thumbnails = new IntersectionObserver(entries => {
  for (const { target, isIntersecting } of entries) {
    if (!isIntersecting || !target.isConnected) continue;
    thumbnails.unobserve(target);
    drawThumbnail(target, activeImage, JSON.parse(target.dataset.bounds));
  }
});
let selected;
let busy = false;
let ready = false;
let pickingStar = false;
let spikePoint;
const spikeInputs = ['spike-radius', 'spike-intensity', 'spike-glow', 'spike-core'];

function controls() {
  ui.choose.disabled = busy;
  ui.example.disabled = ui['atlas-open'].disabled = busy;
  ui.mode.disabled = busy;
  ui['choose-reference'].disabled = busy || !ready || Boolean(activeImage?.credit);
  ui.scope.disabled = ui.draw.disabled = ui.runs.disabled = ui.revisit.disabled = busy || !ready;
  scanControls();
  historyControls();
  ui.bookmark.disabled = ui['copy-link'].disabled = !ready || busy;
  ui['inspect-center'].disabled = !ready;
  for (const id of ['measure', 'band', 'show-simbad', 'show-wise']) ui[id].disabled = !ready;
  ui['show-lens-references'].disabled = ui['focus-lens-references'].disabled = !ready || busy;
  ui.fit.disabled = ui['image-compass'].disabled = !ready;
  ui['zoom-in'].disabled = !ready;
  ui['zoom-out'].disabled = !ready;
  ui['spike-pick'].disabled = busy || !ready;
  ui['spike-pick'].setAttribute('aria-pressed', String(pickingStar));
  ui['spike-example'].hidden = !pickingStar || !activeImage?.spikeExample;
  ui['spike-example'].disabled = busy || !ready;
  ui['undo-star'].hidden = stars.length === 0;
  ui['undo-star'].disabled = busy;
  ui['spike-visibility'].hidden = !stars.length;
  ui.peek.hidden = ui['survey-window'].hidden && !darkroom.active() && (!stars.length || !ui['spike-show'].checked);
  if (ui.peek.hidden) peek(false);
  ui['spike-settings'].hidden = !pickingStar && !spikePoint;
  for (const id of spikeInputs) ui[id].disabled = busy || !ready;
  ui.viewer.classList.toggle('picking', pickingStar && !busy);
}

async function request(url, options) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) {
    if (response.status === 401) location.reload();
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
  if (ui['spike-show'].checked) for (const { patch: spikePreview } of stars) {
    if (!spikePreview) continue;
    zoomer.addOverlay({
      element: spikePreview.element, location: regionBounds(spikePreview), checkResize: false,
    });
  }
  if (stars.length) requestAnimationFrame(darkroom.clipStars);
  inspector.draw(zoomer);
  if (ui['show-lens-references'].checked) drawLensReferences(zoomer, publishedLensReferences);
  if (!ui.detection.hidden && ui.scope.value === 'custom' && area.current()) {
    const el = document.createElement('div');
    el.className = 'region-outline';
    zoomer.addOverlay({ element: el, location: regionBounds(area.current()), checkResize: false });
  }
  if (ui.detection.hidden || !ui['show-boxes'].checked) return;
  for (const region of visibleBoxes(filtered, selected)) {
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
  for (const button of ui.candidates.querySelectorAll('button.result')) {
    button.setAttribute('aria-pressed', String(button.dataset.region === selected));
  }
  renderOverlays();
  const { x, y, width, height } = regionBounds(region);
  const view = new OpenSeadragon.Rect(x - width * 0.65, y - height * 0.65, width * 2.3, height * 2.3);
  zoomer.viewport.fitBoundsWithConstraints(view);
}

function scanControls() {
  ui.scan.disabled = !ready || !area.describe() || !ui.selection.hidden || busy || (modeId === 'supernovae' && !referenceImage);
}

function historyControls() {
  ui.back.disabled = !ready || !history || history.index <= 0;
  ui.forward.disabled = !ready || !history || history.index === history.entries.length - 1;
}

function recordFrame() {
  if (!ready || cameraDrag) return;
  history.record(encodeFrame(currentFrame()));
  historyControls();
  updateUrl();
}

function navigate(step) {
  const frame = history.move(step);
  if (!frame) return;
  restoreFrame(frame);
  // Preserve the forward stack even if the viewport has changed shape.
  history.entries[history.index] = encodeFrame(currentFrame());
  observatory.schedule();
  updateUrl();
  historyControls();
}

function archive() {
  const key = scanKey(activeImage, modeId, referenceImage);
  if (!results.has(key)) results.set(key, scanHistory(key));
  return results.get(key);
}

function resetReview() {
  runIndex = 0;
  ui.filter.value = 'all';
  selected = undefined;
}

function renderResults() {
  const data = archive();
  const run = data.runs[runIndex];
  const candidates = run?.candidates ?? [];
  ui.review.hidden = !run;
  const isGallery = ui.gallery.getAttribute('aria-pressed') === 'true';
  ui.candidates.classList.toggle('gallery', isGallery && Boolean(run));
  thumbnails.disconnect();
  ui.runs.replaceChildren(...data.runs.map((scan, i) => {
    const label = scan.area ? scan.area.width + '×' + scan.area.height : 'Entire image';
    return new Option(new Date(scan.time).toLocaleString() + ' · ' + label, i);
  }));
  ui.runs.value = String(runIndex);
  const mode = modes[modeId];
  const reference = modeId === 'lenses' ? activeImage.reference
    : modeId === 'mergers' ? activeImage.interactingPair : undefined;
  const regions = candidates.map((region, index) => {
    const referenceX = reference && reference.x + reference.width / 2;
    const referenceY = reference && reference.y + reference.height / 2;
    const matchesReference = reference && referenceX >= region.x && referenceX <= region.x + region.width
      && referenceY >= region.y && referenceY <= region.y + region.height;
    return { ...region, matchesReference, marker: String(index + 1) };
  });
  if (reference && !run?.area) {
    regions.unshift({ ...reference, reference: true, marker: 'Ref' });
  }
  const rating = box => run?.ratings[reviewKey(box)] ?? 'new';
  filtered = regions.filter(box => !run || ui.filter.value === 'all' ||
    (!box.reference && rating(box) === ui.filter.value));
  function updateCounts() {
    const kept = candidates.filter(box => rating(box) === 'keep').length;
    const rejected = candidates.filter(box => rating(box) === 'reject').length;
    ui['review-info'].textContent = data.error || (!filtered.length && candidates.length
      ? 'No candidates match this filter.' : kept + ' kept · ' + rejected + ' rejected');
  }
  updateCounts();
  ui.candidates.replaceChildren();
  for (const region of filtered) {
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
    if (isGallery && run) {
      const preview = document.createElement('canvas');
      preview.width = preview.height = 112;
      const size = 1.5 * Math.max(region.width, region.height);
      preview.dataset.bounds = JSON.stringify({
        x: region.x + (region.width - size) / 2, y: region.y + (region.height - size) / 2,
        width: size, height: size,
      });
      thumbnails.observe(preview);
      button.append(preview);
    }
    button.append(marker, detail);
    button.addEventListener('click', () => focusRegion(region));
    item.append(button);
    if (run && !region.reference) {
      const actions = document.createElement('div');
      actions.className = 'rating';
      for (const value of ['keep', 'reject']) {
        const rate = document.createElement('button');
        rate.value = value;
        rate.textContent = value === 'keep' ? 'Keep' : 'Reject';
        rate.setAttribute('aria-label', rate.textContent + ' ' + title.textContent);
        rate.setAttribute('aria-pressed', String(rating(region) === value));
        rate.onclick = () => {
          data.rate(run, region, value);
          if (ui.filter.value !== 'all') return renderResults();
          for (const action of actions.children) {
            action.setAttribute('aria-pressed', String(rating(region) === action.value));
          }
          updateCounts();
        };
        actions.append(rate);
      }
      item.append(actions);
    }
    ui.candidates.append(item);
  }
  renderOverlays();
}

// Keep the camera rectangle centered and unrotated in source pixels.
// Tools needing the visible footprint use its rotated bounding box.
function currentFrame() {
  const view = zoomer.viewport;
  const frame = zoomer.world.getItemAt(0).viewportToImageRectangle(view.getBoundsNoRotate(true));
  const { x, y, width, height } = frame;
  const rotation = view.getRotation(true);
  const north = northAngle(activeImage, frame.getCenter());
  return { x, y, width, height, rotation, north: orientation(rotation + (north ?? 0)), calibrated: north !== undefined };
}

function restoreFrame(value) {
  const frame = decodeFrame(value, activeImage);
  if (frame) goToFrame({ rotation: 0, ...frame }, true);
}

function goToFrame(bounds, immediate = false) {
  if (!ready || !bounds) return;
  if (!immediate) revealImage();
  let rect = regionBounds(bounds);
  if (bounds.rotation !== undefined) {
    zoomer.viewport.setRotation(bounds.rotation, true);
    // fitBounds applies the view rotation. Cancel it for saved camera frames.
    rect = rect.rotate(-bounds.rotation);
  }
  zoomer.viewport.fitBoundsWithConstraints(rect, immediate);
}

let cameraDrag = false;
const drawImageCompass = createCompass(ui['image-window'], ui['image-compass'], {
  active: () => ready && !document.querySelector('dialog[open]'),
  current: () => currentFrame().north,
  startDrag() { cameraDrag = true; },
  rotate(degrees) {
    if (!ready) return;
    const frame = currentFrame();
    zoomer.viewport.setRotation(orientation(frame.rotation + degrees - frame.north), true);
  },
  beginOrbit(x, y) {
    clearTimeout(clickTimer);
    const view = zoomer.viewport;
    const start = view.getRotation(true);
    const center = view.getCenter(true);
    const pivot = view.pointFromPixel(new OpenSeadragon.Point(x, y), true);
    // Freeze in-flight zoom and always recompute from the original press.
    view.zoomTo(view.getZoom(true), null, true);
    view.panTo(center, true);
    return (dx, snap) => {
      const angle = dragAngle(dx, snap);
      view.setRotation(start - angle, true);
      view.panTo(center.rotate(angle, pivot), true);
    };
  },
  finishDrag() {
    cameraDrag = false;
    recordFrame();
    observatory.schedule();
  },
});

function viewLink() {
  const url = new URL('/', location.origin);
  if (activeImage?.credit) {
    if (activeImage.id !== 'roman') url.searchParams.set('image', activeImage.id);
    if (ready) url.searchParams.set('view', encodeFrame(currentFrame()));
  }
  return url;
}

function updateUrl() {
  if (ui.atlas.open) return;
  const url = viewLink();
  if (!ui.detection.hidden) url.searchParams.set('mode', modeId);
  if (url.href !== location.href) window.history.replaceState(null, '', url);
}

function switchPanel(panel) {
  clearTimeout(clickTimer);
  for (const id of ['explore', 'layers', 'catalog', 'detect', 'darkroom']) {
    ui[id].setAttribute('aria-pressed', String(panel === id));
    ui[ui[id].getAttribute('aria-controls')].hidden = panel !== id;
  }
  if (panel !== 'detect') area.stop();
  else scanControls();
  if (panel !== 'layers') observatory.cancelMeasure();
  else if (pickingStar) pickStar();
  if (panel === 'darkroom') {
    if (ui.band.value) observatory.stopBand();
    darkroom.update();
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
    ?? (activeImage?.credit ? 'Use Open file to load the later exposure first.' : '');
  const previous = activeImage && archive().runs[runIndex];
  const count = previous?.candidates.length;
  let status = mode.help;
  if (count === 0) status = modeId === 'anomalies'
    ? 'No outliers found. Try a wider area with at least eight extended sources.'
    : 'No candidates passed the detection criteria.';
  if (count === 1) status = 'One candidate. Select it to inspect the region.';
  if (count > 1) status = count + ' ranked candidates. Select one to inspect it.';
  ui['scan-status'].textContent = status;
  if (activeImage) renderResults();
  controls();
}

function showImage(image, rotation) {
  atlasRotation = rotation;
  activeImage = image;
  publishedLensReferences = lensReferences(image);
  ui['lens-references'].hidden = !publishedLensReferences.length;
  ui['show-lens-references'].checked = false;
  referenceImage = undefined;
  spikePoint = undefined;
  pickingStar = false;
  ready = false;
  resetReview();
  area.reset();
  stars.length = 0;
  darkroom.reset();
  const key = image.fingerprint ?? image.id;
  if (!historyByField.has(key)) historyByField.set(key, new ViewHistory());
  history = historyByField.get(key);
  if (rotation === undefined) pendingFrame ??= history.entries[history.index];
  selected = undefined;
  const full = ui.scope.querySelector('option[value="full"]');
  full.disabled = Boolean(image.credit && !image.file);
  full.textContent = full.disabled ? 'Entire image · regional scans only' : 'Entire image';
  ui.position.textContent = '';
  clearTimeout(clickTimer);
  zoomer.gestureSettingsMouse.dblClickToZoom = Boolean(calibration(image));
  zoomer.gestureSettingsPen.dblClickToZoom = Boolean(calibration(image));
  observatory.reset(image);
  inspector.reset(image);
  showField(image);
  const formatter = new Intl.NumberFormat();
  ui['image-name'].textContent = image.telescope ? image.telescope + ' · ' + image.name : image.name;
  ui['image-size'].textContent = `${formatter.format(image.width)} × ${formatter.format(image.height)} px`;
  ui.credit.textContent = image.credit ?? 'Local image';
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

async function loadExample(id, rotation) {
  busy = true;
  controls();
  try {
    const field = resolveField(id);
    ui.notice.textContent = field.mb ? 'Preparing ' + field.telescope + ' tiles · First download ' + field.mb + ' MB…' : 'Opening field…';
    showImage(await request(`/api/${id}`), rotation);
    return true;
  } catch (error) {
    pendingFrame = undefined;
    ui.notice.textContent = error.message + ' Choose the image again to retry.';
  } finally {
    busy = false;
    controls();
  }
}

function updateZoom() {
  if (!ready) return;
  scanControls();
  if (stars.length && ui.split.checked) requestAnimationFrame(darkroom.clipStars);
  const item = zoomer.world.getItemAt(0);
  const zoom = item.viewportToImageZoom(zoomer.viewport.getZoom(true));
  const frame = currentFrame();
  drawImageCompass(frame.north, frame.calibrated);
  const x = Math.round(frame.x + frame.width / 2);
  const y = Math.round(frame.y + frame.height / 2);
  const sky = skyAt(activeImage, { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 });
  if (!ui['sky-panel'].hidden) inspector.readout();
  ui.position.title = 'View center';
  ui.position.textContent = (sky ? `RA ${sky.ra.toFixed(5)}°  Dec ${sky.dec.toFixed(5)}°\n` : '') + `X ${x.toLocaleString()}   Y ${y.toLocaleString()}`;
  ui.zoom.textContent = `${(zoom * 100).toFixed(zoom < 0.1 ? 1 : 0)}% of full size`;
}

function pickStar() {
  observatory.cancelMeasure();
  if (ui.band.value) observatory.stopBand();
  area.stop();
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
    let spikePreview;
    if (patch.png) {
      const element = document.createElement('img');
      element.alt = '';
      element.className = 'spike-preview';
      element.src = `data:image/png;base64,${patch.png}`;
      await element.decode();
      spikePreview = { x: patch.x, y: patch.y, width: patch.width, height: patch.height, element };
    }
    const duplicate = stars.findIndex(star => star.point.x === x && star.point.y === y);
    if (duplicate !== -1) stars.splice(duplicate, 1);
    spikePoint = { x, y };
    stars.push({ point: spikePoint, patch: spikePreview, values: spikeInputs.map(id => ui[id].value) });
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
  rememberField(activeImage);
  if (openLibrary) {
    openLibrary = false;
    requestAnimationFrame(() => ui.example.click());
  }
  zoomer.viewport.setRotation(atlasRotation ?? 0, true);
  zoomer.viewport.goHome(true);
  // A cutout spans the Atlas horizontal field. Fit remains available for
  // seeing all four corners of the square at the chosen camera angle.
  if (atlasRotation !== undefined) zoomer.viewport.zoomTo(1, null, true);
  else restoreFrame(pendingFrame);
  atlasRotation = undefined;
  pendingFrame = null;
  recordFrame();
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
zoomer.addHandler('animation-finish', recordFrame);
zoomer.addHandler('animation-finish', observatory.schedule);
zoomer.addHandler('resize', observatory.schedule);
zoomer.addHandler('update-viewport', observatory.draw);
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
  if (!skyAt(activeImage, imagePoint) || observatory.place(imagePoint)) return;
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
ui.mode.addEventListener('change', () => {
  modeId = ui.mode.value;
  resetReview();
  updateUrl();
  showMode();
});
for (const id of ['explore', 'layers', 'catalog', 'detect', 'darkroom']) {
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
  ui.wipe.hidden = show || !darkroom.splitActive();
}
ui.peek.onpointerdown = event => {
  ui.peek.setPointerCapture(event.pointerId);
  peek(true);
};
ui.peek.onlostpointercapture = () => peek(false);
window.addEventListener('blur', () => peek(false));
window.addEventListener('keydown', event => {
  if (ui.library.open || ui.atlas.open || ui.signin.open) return;
  if (event.key === 'Escape') observatory.cancelMeasure();
  if (ui.editor.open || event.ctrlKey || event.altKey || event.metaKey ||
      event.target.closest('input, textarea, select')) return;
  if (event.code === 'Space' && !ui.peek.hidden &&
      (event.target === ui.peek || !event.target.closest('button'))) {
    event.preventDefault();
    peek(true);
  }
  if (event.repeat) return;
  if (event.key.toLowerCase() === 'f') ui.focus.click();
  if (event.key === 'Escape') {
    area.stop();
    scanControls();
    focusMode(false);
  }
});
window.addEventListener('keyup', event => {
  if (event.code === 'Space') peek(false);
});
ui.choose.addEventListener('click', () => ui.file.click());
ui['show-lens-references'].onchange = renderOverlays;
ui['reset-layers'].addEventListener('click', () => {
  ui['show-lens-references'].checked = false;
  renderOverlays();
});
ui['focus-lens-references'].onclick = () => {
  const bounds = resolveField(activeImage?.id)?.reference;
  if (!ready || !bounds || !publishedLensReferences.length) return;
  ui['show-lens-references'].checked = true;
  renderOverlays();
  goToFrame({ ...bounds, rotation: zoomer.viewport.getRotation(true) });
};
ui['choose-reference'].addEventListener('click', () => ui['reference-file'].click());
ui.fit.addEventListener('click', () => zoomer.viewport.goHome());
ui['zoom-in'].addEventListener('click', () => zoomer.viewport.zoomBy(1.5).applyConstraints());
ui['zoom-out'].addEventListener('click', () => zoomer.viewport.zoomBy(1 / 1.5).applyConstraints());

function upload(file) {
  return request('/api/image', {
    method: 'POST',
    headers: { 'Content-Type': file.type === 'image/png' || /\.png$/i.test(file.name) ? 'image/png' : 'image/jpeg', 'X-File-Name': encodeURIComponent(file.name) },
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
    ui.notice.textContent = error.message;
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
      throw new Error('Both images must have the same pixel dimensions and be aligned to the same sky.');
    }
    referenceImage = image;
    resetReview();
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
    const region = area.current();
    if (region) params.set('region', [region.x, region.y, region.width, region.height].join(','));
    if (modeId === 'supernovae') params.set('reference', referenceImage.id);
    const { candidates } = await request(`/api/scan/${activeImage.id}?${params}`, { method: 'POST' });
    archive().add(candidates, region);
    resetReview();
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
loadExample(resolveField(requested) ? requested : 'roman');
if (initialParams.has('atlas')) openAtlas(initialParams.get('atlas'));

ui.back.onclick = () => navigate(-1);
ui.forward.onclick = () => navigate(1);
ui.fullscreen.onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    focusMode(!document.body.classList.contains('focus'));
    ui.fullscreen.title = 'Fullscreen unavailable in this browser. Use Focus mode.';
  }
};
document.addEventListener('fullscreenchange', () => {
  ui.fullscreen.setAttribute('aria-pressed', String(Boolean(document.fullscreenElement)));
  ui.fullscreen.title = document.fullscreenElement ? 'Exit fullscreen' : 'Fullscreen';
});
ui['undo-star'].onclick = () => {
  stars.pop();
  const latest = stars.at(-1);
  spikePoint = latest?.point;
  if (latest) spikeInputs.forEach((id, i) => {
    ui[id].value = latest.values[i];
    ui[id].dispatchEvent(new Event('input'));
  });
  controls();
  renderOverlays();
};
ui.gallery.onclick = () => {
  ui.gallery.setAttribute('aria-pressed', String(ui.gallery.getAttribute('aria-pressed') !== 'true'));
  renderResults();
};
ui.runs.onchange = () => {
  runIndex = Number(ui.runs.value);
  selected = undefined;
  ui.filter.value = 'all';
  revisitScan();
};
ui.revisit.onclick = revisitScan;
function revisitScan() {
  const run = archive().runs[runIndex];
  area.restore(run.area);
  if (run.area) goToFrame(run.area);
  else zoomer.viewport.goHome();
  showMode();
}
ui.filter.onchange = () => {
  selected = undefined;
  renderResults();
};
