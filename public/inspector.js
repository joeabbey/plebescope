import { calibration, pixelAt, sexagesimal, skyAt } from './sky.js';

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function resultCard(row, source, select) {
  const card = element('article', '', 'sky-card');
  const button = element('button');
  button.title = 'Center on this catalog position';
  button.setAttribute('aria-pressed', 'false');
  const heading = element('span', '', 'object-heading');
  heading.append(element('strong', row.name), element('span', row.separation == null ? '' : row.separation.toFixed(2) + '″'));
  button.append(heading);
  if (row.type) button.append(element('span', row.type));
  const facts = [];
  if (Number.isFinite(row.redshift)) facts.push('Redshift ' + Number(row.redshift.toPrecision(5)));
  if (row.morphology) facts.push('Type ' + row.morphology);
  if (Number.isFinite(row.major) && row.major > 0) facts.push('Major axis ' + Number(row.major.toPrecision(3)) + '′');
  for (const band of ['w1', 'w2']) {
    if (Number.isFinite(row[band])) facts.push(band.toUpperCase() + ' ' + row[band].toFixed(2) + ' mag');
  }
  if (facts.length) button.append(element('small', facts.join(' · ')));
  button.onclick = () => select(button, row);
  card.append(button);
  if (source === 'simbad') {
    const link = element('a', 'SIMBAD record ↗');
    link.href = 'https://simbad.cfa.harvard.edu/simbad/sim-id?Ident=' + encodeURIComponent(row.name);
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    const footer = element('div', '', 'object-links');
    footer.append(link);
    if (Number.isInteger(row.references)) {
      footer.append(element('span', row.references.toLocaleString() + (row.references === 1 ? ' ref' : ' refs')));
    }
    card.append(footer);
  }
  return card;
}

// Retry only idempotent catalog reads. An aborted selection must never start another lookup.
export async function requestCatalog(request, url, signal, onRetry) {
  try {
    return await request(url, { signal });
  } catch (error) {
    if (signal.aborted || !(error instanceof TypeError || [502, 503, 504].includes(error.status))) throw error;
    onRetry();
    await new Promise(resolve => setTimeout(resolve, 1000));
    signal.throwIfAborted();
    return request(url, { signal });
  }
}

export function catalogMessage(error, port) {
  if (error instanceof TypeError) {
    return 'Cannot reach Plebescope. Check that the local server is running on port ' + port + ', then retry.';
  }
  if (error.status === 404) return 'This server lacks catalog support. Restart Plebescope with the updated code.';
  if (error.status === 400) return 'Select a point inside this Roman image.';
  if (error.status === 429) return 'Too many searches. Wait a moment before retrying.';
  return 'The catalog did not return a usable response. Try again shortly.';
}

export function createInspector(ui, { request, renderOverlays, switchPanel, goToFrame, currentFrame }) {
  let image, point, match, controller;
  const radius = ui['search-radius'];

  function readout() {
    const frame = currentFrame();
    const target = point ?? { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 };
    const sky = skyAt(image, target);
    ui.readout.hidden = !sky;
    if (!sky) return;
    const [ra, dec] = sexagesimal(sky);
    ui.ra.textContent = ra;
    ui.dec.textContent = dec;
    ui.degrees.textContent = sky.ra.toFixed(6) + '°, ' + sky.dec.toFixed(6) + '°';
  }

  function select(button, row) {
    const pixel = pixelAt(image, row);
    if (!skyAt(image, pixel)) {
      ui['catalog-guide'].textContent = 'This catalog position is outside the image.';
      return;
    }
    match = pixel;
    ui['catalog-guide'].textContent = 'Gold marks your click. Mint marks the selected catalog position.';
    for (const other of ui['sky-results'].querySelectorAll('button[aria-pressed]')) {
      other.setAttribute('aria-pressed', String(other === button));
    }
    renderOverlays();
    const frame = currentFrame();
    const size = Math.min(frame.width, frame.height, 540);
    goToFrame({ x: pixel.x - size / 2, y: pixel.y - size / 2, width: size, height: size });
  }

  async function search(source, signal) {
    const list = ui[source];
    list.replaceChildren(element('p', 'Searching…', 'metadata'));
    const params = new URLSearchParams({ source, x: point.x, y: point.y, radius: radius.value });
    try {
      const url = '/api/catalog/' + image.id + '?' + params;
      const { rows } = await requestCatalog(request, url, signal, () => {
        list.replaceChildren(element('p', 'Retrying once…', 'metadata'));
      });
      if (signal.aborted) return;
      if (!rows.length) {
        list.replaceChildren(element('p', 'No entries within ' + radius.value + '″.', 'metadata'));
        return;
      }
      list.replaceChildren(...rows.map(row => resultCard(row, source, select)));
    } catch (error) {
      if (signal.aborted) return;
      const retry = element('button', 'Retry');
      retry.onclick = () => search(source, signal);
      list.replaceChildren(element('p', catalogMessage(error, location.port), 'metadata'), retry);
    }
  }

  function inspect(target) {
    if (!skyAt(image, target)) return;
    controller?.abort();
    controller = new AbortController();
    point = target;
    match = undefined;
    ui['sky-results'].hidden = ui['clear-point'].hidden = false;
    ui['sky-help'].textContent = 'Selected sky position · Gold ring';
    ui['catalog-guide'].textContent = 'Nearby entries can be different objects. Select one to locate it.';
    switchPanel('catalog');
    for (const source of ['simbad', 'wise']) search(source, controller.signal);
    if (window.matchMedia('(max-width: 700px)').matches) ui.catalog.scrollIntoView({ block: 'start' });
  }

  function clear() {
    controller?.abort();
    point = match = undefined;
    ui['sky-results'].hidden = ui['clear-point'].hidden = true;
    ui['sky-help'].textContent = 'View center · Click an object to look it up.';
    ui['catalog-guide'].textContent = 'Searches SIMBAD and AllWISE by sky position. Nearby records may refer to different objects.';
  }

  ui['clear-point'].onclick = () => {
    clear();
    readout();
    renderOverlays();
  };
  ui['inspect-center'].onclick = () => {
    const frame = currentFrame();
    inspect({ x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 });
  };
  radius.onchange = () => { if (point) inspect(point); };

  return {
    inspect, readout,
    reset(next) {
      clear();
      image = next;
      ui.catalog.hidden = ui['sky-hint'].hidden = !calibration(image);
      if (ui.catalog.hidden && !ui['sky-panel'].hidden) switchPanel('explore');
    },
    draw(viewer) {
      if (ui['sky-panel'].hidden || !point) return;
      const item = viewer.world.getItemAt(0);
      for (const target of [point, match]) {
        if (!target) continue;
        const marker = element('div', '', target === point ? 'sky-point' : 'sky-match');
        marker.setAttribute('aria-hidden', 'true');
        viewer.addOverlay({
          element: marker, location: item.imageToViewportCoordinates(target.x, target.y),
          placement: OpenSeadragon.Placement.CENTER, checkResize: false,
        });
      }
    },
  };
}
