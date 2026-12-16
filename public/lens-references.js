// Furtak et al. (2026), Table 1, system 1.1: three images of the same knot.
// https://arxiv.org/html/2612.25143v1#S2.T1
import { pixelAt } from './sky.js';

const system11 = [
  { id: '1.11', ra: 52.7338120, dec: -52.4698409 },
  { id: '1.12', ra: 52.7347532, dec: -52.4711127 },
  { id: '1.13', ra: 52.7380432, dec: -52.4724428 },
];

export function lensReferences(image) {
  if (image?.id !== 'roman') return [];
  return system11.flatMap(source => {
    const point = pixelAt(image, source);
    return point ? [{ ...source, ...point }] : [];
  });
}

export function drawLensReferences(viewer, references) {
  const item = viewer.world.getItemAt(0);
  for (const { id, x, y } of references) {
    const marker = document.createElement('div');
    marker.className = 'lens-reference-marker';
    marker.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.textContent = id;
    marker.append(label);
    viewer.addOverlay({
      element: marker, location: item.imageToViewportCoordinates(x, y),
      placement: OpenSeadragon.Placement.CENTER,
      rotationMode: OpenSeadragon.OverlayRotationMode.NO_ROTATION,
      checkResize: false,
    });
  }
}
