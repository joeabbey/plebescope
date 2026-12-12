import { storage } from './storage.js';
import { fields } from './fields.js';
import { fieldStops } from './explore.js';
import { modes } from './modes.js';

const recentKey = 'plebescope.recent.v1';
const all = [...fields.values()];

export function filterLibrary(telescope, category, recent, search = '') {
  const compact = text => text.toLowerCase().replace(/[^a-z0-9]/g, '');
  const choices = telescope === 'Recent' ? recent.map(id => fields.get(id)).filter(Boolean) : all;
  return choices.filter(field => (telescope === 'All' || telescope === 'Recent' || field.telescope === telescope)
    && (!category || field.category === category)
    && compact([field.name, field.aliases, field.telescope, field.category].join(' ')).includes(compact(search)));
}

export function readRecent() {
  try {
    const items = JSON.parse(storage.getItem(recentKey));
    if (Array.isArray(items)) return [...new Set(items.filter(id => fields.has(id)))].slice(0, 6);
  } catch {}
  return [];
}

function node(tag, text, className) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}

function card(field, active, open) {
  const item = node('article', '', 'field-card');
  item.dataset.telescope = field.telescope;
  const button = node('button');
  button.type = 'button';
  button.setAttribute('aria-label', 'Open ' + field.telescope + ' · ' + field.name);
  if (active) button.setAttribute('aria-current', 'true');
  const art = node('span', '', 'field-art');
  const img = new Image();
  img.alt = '';
  img.loading = 'lazy';
  img.src = field.source ? field.tiles + '8/0_0.' + field.format : '/preview/' + field.id;
  img.onerror = () => img.replaceWith(node('small', 'Preview unavailable'));
  const size = field.width * field.height;
  const units = field.atlas ? field.fov + '°' : size >= 1e9 ? (size / 1e9).toFixed(2) + ' GP' : Math.round(size / 1e6) + ' MP';
  art.append(img, node('span', field.telescope, 'telescope'), node('span', units, 'field-size'));
  const title = node('strong', field.name);
  title.append(node('span', active ? 'Viewing' : '→', active ? 'viewing' : 'open-arrow'));
  const dims = field.width.toLocaleString() + ' × ' + field.height.toLocaleString();
  const description = node('span', '', 'field-description');
  description.append(title, node('small', dims + ' · ' + field.category));
  button.append(art, description);
  button.onclick = () => open(field.id);
  const details = node('details');
  details.append(node('summary', field.atlas ? 'Sky Atlas · ' + field.fov + '°' : field.source ? 'Streamed tiles' : field.mb + ' MB on first open'));
  const list = Object.entries(modes).filter(([id]) => id !== 'supernovae').map(([, mode]) => mode.name);
  details.append(node('p', 'Highlights · ' + fieldStops(field).map(stop => stop.name).join(' · ')));
  if (field.paired) details.append(node('p', 'Compare with ' + fields.get(field.paired).telescope + ' in Layers.'));
  details.append(node('p', field.sky ? 'SIMBAD · AllWISE · Sky ruler' : 'Pixel coordinates only'),
    node('p', (field.file ? 'Regional and full scans' : 'Regional scans only') + ' · ' + list.join(', ')),
    node('p', field.credit));
  const link = node('a', field.atlas ? 'Survey credits ↗' : 'NASA release ↗');
  Object.assign(link, { href: field.releaseUrl, target: '_blank', rel: 'noopener noreferrer' });
  details.append(link);
  item.append(button, details);
  return item;
}

export function createLibrary(ui, load) {
  let active, recent = readRecent();
  const group = ui.telescopes;
  const grid = ui['field-grid'];
  const dialog = ui.library;
  function open(id) {
    dialog.close();
    if (active !== id) load(id);
  }
  let choices, offset;
  const more = ui['library-more'];
  more.onclick = () => {
    grid.append(...choices.slice(offset, offset + 12).map(field => card(field, active === field.id, open)));
    offset += 12;
    more.hidden = offset >= choices.length;
  };
  function render() {
    choices = filterLibrary(group.value, ui.category.value, recent, ui['field-search'].value);
    offset = 0;
    grid.replaceChildren();
    more.onclick();
    ui['field-count'].textContent = choices.length + (choices.length === 1 ? ' image' : ' images');
    ui['library-empty'].hidden = choices.length !== 0;
    dialog.scrollTop = 0;
  }
  for (const label of ['All', 'Recent', ...new Set(all.map(item => item.telescope))]) {
    group.add(new Option(label === 'All' ? 'All telescopes' : label, label));
  }
  group.onchange = render;
  ui['field-search'].oninput = render;
  for (const name of new Set(all.map(item => item.category))) ui.category.add(new Option(name, name));
  ui.category.onchange = render;
  ui['library-close'].onclick = () => dialog.close();
  ui['library-all'].onclick = () => { group.value = 'All'; ui['field-search'].value = ''; ui.category.value = ''; render(); };
  ui.example.onclick = () => {
    render();
    dialog.showModal();
  };
  return image => {
    active = image.id;
    if (!fields.has(active)) return;
    recent = [active, ...recent.filter(id => id !== active)].slice(0, 6);
    try { storage.setItem(recentKey, JSON.stringify(recent)); } catch {}
  };
}
