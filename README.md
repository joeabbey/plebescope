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

Open [Plebescope](http://127.0.0.1:8884). The example menu switches between Roman's **Abell 3128** and **Fornax A** fields. Zoom in, open **Detect**, choose a mode and run a scan. Select a result to zoom to it. **Show boxes** toggles the overlays, and **Fit** returns to the full image.

Use **Open JPEG** to load your own image. Plebescope creates temporary zoom tiles and processes the JPEG on your computer. The bundled examples fetch public image tiles and JPEGs from NASA and STScI. The first whole-image Fornax A scan downloads about 603 MB. Later scans reuse the prepared tiles during the same server session.

The server listens on your computer's loopback interface. To use another port, run `PLEBESCOPE_PORT=8885 npm start`. Run `npm test` to check the detectors on simulated images.

## Explore a field

Select a thumbnail under **Explore** to fly to a highlight. Click or drag the minimap to move across the field. The X and Y readout shows the center in original image pixels from the top left. Use the map button to hide the minimap, **F** for focus mode and **Escape** to return.

Use **Previous view** and **Next view** to retrace your steps. Each field keeps up to 100 positions in the current tab until reload. **Fullscreen** expands the workspace and falls back to focus mode if the browser blocks fullscreen.

**Save current view** keeps the framing, name and notes in this browser for this site and port. Use the ••• menu to edit or delete a view. For local images, reopen the same JPEG to restore its bookmarks. The server hashes the upload as it streams in, so renaming the file is fine. Clearing site data removes saved views.

For the Roman examples, **Copy link** captures the field and visible rectangle. The recipient needs a running copy of Plebescope at that address and port. A different screen shape can show extra sky around the rectangle. Links omit notes, uploads, scans and reduction settings.

## Compare surveys and measure the sky

Open **Layers** on Abell 3128 or Fornax A. These tools use the sky calibration of the two Roman releases. Uploaded JPEGs lack that calibration.

- **Compare surveys** lets you drag a divider between Roman and a second survey. Try **Ultraviolet · GALEX AIS** at the Fornax A highlight, or select DES DR2 or DSS2 (optical), 2MASS (near-infrared) or AllWISE (infrared). Turn off **Split view** and reduce **Opacity** to blend the images. **Hold for original** reveals Roman. Opening Darkroom or picking a star ends the comparison and restores the Roman adjustments.
- **Catalog overlays** mark SIMBAD sources with blue circles and AllWISE sources with orange diamonds. Click a marker to inspect the record. A selector appears when several markers overlap. **Show names** skips labels that would collide. The view refreshes after you finish panning or zooming. Each layer shows up to 120 records. SIMBAD prioritizes highly referenced entries among the nearest 1,501 records and AllWISE uses W1 brightness. A limited result is a sample. Zoom in or use the Catalog tab for a specific position.
- **Measure** starts a ruler. Click two points or catalog markers. The line follows the image during navigation. The readout gives great-circle separation in arcseconds and arcminutes, distance in Roman pixels and position angle east of celestial north. Press **Escape** to cancel or **Clear ruler** to remove the line.

[CDS HiPS2FITS](https://alasky.cds.unistra.fr/hips-image-services/hips2fits) supplies color cutouts reprojected onto the visible Roman field. Enabling a survey or catalog sends the visible sky coordinates to the corresponding service. Cutouts are capped at 1,280 pixels on the long side. Resolution, coverage, observing dates and color processing vary. The alignment and ruler are approximate. Use calibrated scientific data for precision work. A missing or featureless cutout leaves the Roman image visible.

## Look up an object

On **Abell 3128** or **Fornax A**, zoom in and click an object to open **Catalog**. Double-click to zoom, or use **Look up center** to search the center of the view. For example, choose the Fornax A highlight and click the bright nucleus of NGC 1316. While picking a star for spike reduction, a click selects the star instead.

The gold ring marks your click. The panel shows its ICRS right ascension and declination in sexagesimal and decimal degrees. The lower-right readout always follows the view center. Choose a radius of 3, 10 or 30 arcseconds. Each catalog lists up to eight nearby entries in order of angular separation. Select an entry to mark its catalog position in mint. **Clear** removes both rings.

- [SIMBAD](https://simbad.cfa.harvard.edu/simbad/) provides identifiers, classifications, redshifts, morphology, major axes and reference counts when available. Open the record for the bibliography.
- [AllWISE](https://irsa.ipac.caltech.edu/Missions/wise.html) provides infrared source designations and W1 and W2 magnitudes through the NASA/IPAC Infrared Science Archive.

These are positional associations. A single search may include foreground and background galaxies, multiple records for a lens, or no cataloged source. Infrared sources can blend several objects visible in Roman. Zoom in before comparing positions.

The two example calibrations in `public/sky.js` use the uncropped release images’ AVM spatial metadata and a tangent-plane projection. Coordinates are approximate. Uploaded JPEGs remain in pixel coordinates. A lookup sends the selected sky coordinates and radius to the catalog services. Images and notes stay local. Results are cached in memory for up to 15 minutes. A dropped connection or temporary gateway error triggers one automatic retry for the affected catalog. If the local server is unreachable, start it again on the same port and select **Retry** without reloading the page.

## Darkroom

Open **Darkroom** to adjust brightness, contrast, gamma, saturation, black and white points, and the red, green and blue channels. The histogram samples original levels in the current view on a logarithmic count scale. The preview uses WebGL 2 when available. Software rendering limits the preview’s long edge to 1,600 pixels.

Enable **Split view** and drag the divider or focus it and use the arrow keys. The left side shows the original and the right includes adjustments and star corrections. Toggle **Adjustments** to bypass tone settings, or use **Reset** to restore default tones and close split view. Scans and thumbnails always use the source imagery.

### Preview diffraction spike reduction

Choose **Reduce spikes** and click the center of a bright star. On either Roman example, you can also choose **Try sample star**. Use **Show reduction** to toggle the preview. Press **Hold for original** or hold **Space** with the image focused to inspect the original until you release.

**Spike radius** sets the requested reach in original image pixels, up to 2,400 px. **Spike intensity** controls how strongly detected rays are dimmed. **Glow softening** separately dims the estimated halo around the star and starts at 0%. Changes apply to the latest star when you release a slider. Select **Reduce spikes** again to add another star. **Undo star** removes the latest correction. Corrections and tone settings clear on image change or reload.

For a smaller bright point, increase **Glow softening** and lower **Core radius**. The core radius sets how many original image pixels to protect around the center of the star, with a soft transition into the surrounding preview.

The preview estimates the spike light by measuring the profile along each ray. For the halo it estimates brightness around the star. Subtracting those smooth estimates keeps more of the structure of objects crossed by rays. Long-range previews can use coarser tiles to build the estimates. Some diffraction can remain. Use the original pixels for measurements.

## Scan and review

Under **Detect**, choose **Visible area** for the current view or **Draw a region** to drag a rectangle. Both use native-resolution tiles and accept regions at least 96 pixels on each side and up to 12 megapixels. Include some sky around your target because objects near the crop boundary can be missed. **Entire image** runs the full scan, which can take several minutes.

Switch between **Gallery** and the list, click any result to inspect it, and use **Keep** or **Reject** to review it. Click the same action again to clear a decision. The review filter also filters the boxes on the image. Choose a run in **Scan history** to restore it, or select **Revisit** to return to the current run’s footprint.

Plebescope stores the ten latest runs per field and mode in this browser, including boxes and decisions. Repeated detections with the same rounded box inherit the last matching review. Reopen the same files to restore local-image scans. Supernova searches use both file fingerprints. Clearing site data removes these records.

### Detection modes

| Mode | What it flags |
| --- | --- |
| Lenses | Blue arcs around bright sources with warm halos. |
| Galaxies | Resolved sources with extended light above the local background. |
| Galaxy clusters | Projected overdensities of extended sources. Confirming cluster membership requires distance measurements. |
| Galaxy mergers | Close pairs of extended sources with asymmetric light. |
| Anomalies | Outliers in size, asymmetry or surface brightness relative to at least eight extended sources in the scan. |
| Supernovae | New or brighter point sources between two exposures. |

These scores rank candidates for inspection. Spiral arms, overlapping objects, and diffraction artifacts can resemble target features. The Roman examples include separate NASA reference boxes for the documented lenses and the interacting Fornax A pair.

For **Supernovae**, open the later JPEG first, then use **Choose earlier JPEG** and **Compare epochs**. Use aligned images of the same field with the same pixel dimensions, filter, and similar sharpness and contrast. Brightenings need follow-up to distinguish supernovae from variables and artifacts.

## Image credits

The Roman example images are credited to NASA, Caltech/IPAC, and STScI. The release pages provide image details and full credits.

- [Abell 3128](https://science.nasa.gov/asset/roman/abell-3128/)
- [Fornax A](https://science.nasa.gov/asset/roman/fornax-a/)
