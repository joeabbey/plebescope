# Plebescope

Plebescope is a local web app for exploring large astronomy images and flagging objects for visual review. Pan and zoom through tiled images, run a detector, and select a result to inspect its box.

## Get started

Install Node.js 22 or newer, then run:

```sh
git clone https://github.com/joeabbey/plebescope.git
cd plebescope
npm ci
npm start
```

Open [Plebescope](http://127.0.0.1:8884). The example menu switches between Roman's **Abell 3128** and **Fornax A** fields. Choose a detection mode and select a result to zoom to it. **Show boxes** toggles the overlays, and **Fit** returns to the full image.

Use **Open JPEG** to load your own image. Plebescope creates temporary zoom tiles and processes the JPEG on your computer. The bundled examples fetch public image tiles and JPEGs from NASA and STScI. The first full-resolution Fornax A scan downloads about 603 MB. Later scans reuse the prepared tiles during the same server session.

The server listens on your computer's loopback interface. To use another port, run `PLEBESCOPE_PORT=8885 npm start`. Run `npm test` to check the detectors on simulated images.

## Detection modes

| Mode | What it flags |
| --- | --- |
| Lenses | Blue arcs around bright sources with warm halos. |
| Galaxies | Resolved sources with extended light above the local background. |
| Galaxy clusters | Projected overdensities of extended sources. Confirming cluster membership requires distance measurements. |
| Galaxy mergers | Close pairs of extended sources with asymmetric light. |
| Supernovae | New or brighter point sources between two exposures. |

These scores rank candidates for inspection. Spiral arms, overlapping objects, and diffraction artifacts can resemble target features. The Roman examples include separate NASA reference boxes for the documented lenses and the interacting Fornax A pair.

For **Supernovae**, open the later JPEG first, then use **Choose earlier JPEG** and **Compare epochs**. Use aligned images of the same field with the same pixel dimensions, filter, and similar sharpness and contrast. Brightenings need follow-up to distinguish supernovae from variables and artifacts.

## Image credits

The Roman example images are credited to NASA, Caltech/IPAC, and STScI. The release pages provide image details and full credits.

- [Abell 3128](https://science.nasa.gov/asset/roman/abell-3128/)
- [Fornax A](https://science.nasa.gov/asset/roman/fornax-a/)
