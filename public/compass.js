import { orientation, rotationDrag } from './atlas-view.js';

// Only intercept rotation. The underlying viewer owns panning and touch.
export function createCompass(windowEl, button, { active, current, rotate, beginOrbit, startDrag, finishDrag }) {
  button.append(document.getElementById('compass-face').content.cloneNode(true));
  const dial = button.querySelector('.compass-dial');
  const north = button.querySelector('.compass-north');
  const east = button.querySelector('.compass-east');
  const label = button.querySelector('.compass-angle');
  let lastDegrees, lastCalibration;
  function draw(degrees, calibrated = true) {
    if (lastDegrees === degrees && lastCalibration === calibrated) return;
    lastDegrees = degrees;
    lastCalibration = calibrated;
    dial.setAttribute('transform', 'rotate(' + degrees + ' 36 36)');
    north.setAttribute('transform', 'rotate(' + -degrees + ' 36 12)');
    east.setAttribute('transform', 'rotate(' + -degrees + ' 12 36)');
    north.textContent = calibrated ? 'N' : '↑';
    east.textContent = calibrated ? 'E' : '';
    label.textContent = degrees + '°';
    const direction = calibrated ? 'North' : 'Image top';
    button.setAttribute('aria-label', calibrated ? 'Reset north up' : 'Reset image rotation');
    button.setAttribute('aria-description', direction + ' is ' + degrees + '° clockwise from up. Use arrow keys to rotate.');
    button.title = 'Drag to rotate · Shift snaps to 15° · Click or press N to reset';
  }
  let drag, suppressClick = false;
  windowEl.addEventListener('pointerdown', event => {
    const dial = button.contains(event.target);
    const secondary = event.button === 1 || event.button === 2 || (event.button === 0 && event.ctrlKey);
    if (!active() || event.target.closest('#minimap, #divider, #selection') || drag || (dial ? event.button !== 0 : !secondary)) return;
    event.preventDefault();
    event.stopPropagation();
    suppressClick = false;
    startDrag?.();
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
      const px = x - rect.left, py = y - rect.top;
      const orbit = beginOrbit(px, py);
      // Aladin's .rotating class would animate the entire container.
      windowEl.style.setProperty('--pivot-x', px + 'px');
      windowEl.style.setProperty('--pivot-y', py + 'px');
      windowEl.classList.add('camera-orbiting');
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
    windowEl.classList.remove('camera-orbiting');
    finishDrag?.();
  }
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) windowEl.addEventListener(name, finish);
  window.addEventListener('blur', finish);
  windowEl.closest('dialog')?.addEventListener('close', finish);
  windowEl.addEventListener('contextmenu', event => event.preventDefault(), true);
  button.onclick = event => {
    if (!suppressClick || event.detail === 0) rotate(0);
    suppressClick = false;
  };
  document.addEventListener('keydown', event => {
    if (!active() || event.altKey || event.metaKey || event.ctrlKey || event.isComposing ||
        event.target.closest('input, textarea, select, [contenteditable]')) return;
    if (event.key === 'n' || event.key === 'N') rotate(0);
    else if (event.target === button && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
      const direction = event.key === 'ArrowRight' ? 1 : -1;
      rotate(orientation(current() + direction * (event.shiftKey ? 15 : 1), event.shiftKey));
    } else return;
    event.preventDefault();
  });
  return draw;
}
