# Plebescope

Plebescope is a local web app for exploring large astronomy images and flagging objects for visual review. Pan and zoom through tiled images, run a detector, and select a result to inspect its box.

## Get started

Install Node.js 22.13 or newer, then run:

```sh
git clone https://github.com/joeabbey/plebescope.git
cd plebescope
npm ci
npm start
```

Open [Plebescope](http://127.0.0.1:8884). Open **Image library** to browse 59 fields, or **Sky Atlas** to explore beyond the library. Zoom in, open **Detect**, choose a mode and run a scan. Select a result to zoom to it. **Show boxes** toggles the overlays, and **Fit** returns to the full image.

Use **Open file** for your own JPEG or PNG. The browser sends your file to the Plebescope server for processing. When running locally, that server is on your computer. On a hosted instance, the operator receives the upload. Only upload files you are comfortable sharing with that server. Upload tiles use private, no-store responses and a temporary directory removed on clean shutdown.

The server listens on your computer's loopback interface. To use another port, run `PLEBESCOPE_PORT=8885 npm start`. Run `npm test` to check the detectors on simulated images.

## Image library

[Browse the library](http://127.0.0.1:8884/?library=1) by name, telescope or object category. Try “lensing”, “deep fields” or “M51”. **Recent** remembers the last six library images in this browser. Each card shows dimensions and either pixel count or angular width. Expand **Details** for highlights, scan modes, sky tools and the release or survey credits.

| Telescope | Images | Loading and scans |
| --- | --- | --- |
| Roman | Abell 3128, Fornax A | Streamed STScI tiles. Whole-image scans download the full release, about 603 MB for Fornax A. |
| Roman | Orion Nebula, Carina Nebula, Large Magellanic Cloud, Galactic Center | Streamed tiles. Zoom in or draw a region to scan up to 12 megapixels at a time. |
| Webb | SMACS 0723, Pandora’s Cluster | 29 MB and 186 MB respectively. Regional and whole-image scans. |
| Hubble, VLT and Chandra | Pandora’s Cluster composite | 29 MB. Regional and whole-image scans. |

The original Webb and Hubble releases use smaller previews in the gallery. On first open or comparison the server downloads the original from NASA and builds reusable zoom tiles. The field registry in `public/fields.js` holds the image sources, dimensions, highlights, sky calibrations and comparison pairs. Share a field with **Copy link** or open a field by ID, for example [Orion](http://127.0.0.1:8884/?image=orion).

## Sky Atlas

[Open the Sky Atlas](http://127.0.0.1:8884/?atlas=1) to start at Euclid’s NGC 6505 Einstein ring. The **Sky Atlas** button in the workspace starts at the current sky position when available.

- Search by name, Messier or NGC number, decimal ICRS degrees (`202.47, 47.19`) or sexagesimal coordinates (`13:29:52 +47:11:24`). Featured objects open in a recommended survey and framing. Other names go to CDS Sesame. Coordinates are parsed locally.
- Pan and zoom with [Aladin Lite](https://aladin.cds.unistra.fr/). Browsers without WebGL 2 use a smaller preview with click-to-recenter and zoom buttons. Change **Survey** to keep the same coordinates. Checkmarks show reported coverage at the center. The live map places the selected survey over DSS2 optical imagery so you can see the surrounding sky. A change in resolution or color can mark the edge of the selected survey.
- **Wide sky** pulls back to a 110° perspective view from inside the celestial sphere. The optional coordinate grid appears at 15°. **Fit survey** returns to the nearest featured pointing for a targeted survey or a wide overview for broad surveys. Zoom controls respect reduced-motion preferences.
- Right-drag, middle-drag or Control-drag sideways to rotate the live sky around the point you press. A ring marks the pivot. Drag right to turn the sky counterclockwise, left to turn it clockwise. Hold Shift for 15° steps. On a touchscreen, twist with two fingers. Static previews rotate around their center.
- The compass shows celestial north and east and the clockwise angle of north from the top of the screen. Drag the compass to rotate around the center, or focus it and use the left and right arrows. Click it or press **N** to reset to north up and east left.
- **Save** remembers up to 30 positions in this browser. **Copy link** includes survey, center, width and rotation. The workspace opens at the Atlas heading and cutout width. The underlying cutout pixels stay north up. **Open in workspace** creates a square 2,048 × 2,048 JPEG of the selected survey alone, from 0.001° to 60°. Wider views use the central 60° for the workspace. Try **Layers**, **Catalog** or a regional scan in **Detect**. Survey cutouts are resampled for display. Detector results and alignments need independent verification.
- The 50 additional library entries use these cutouts. [Survey definitions and targets](public/atlas-fields.js) include Euclid, Rubin, Webb, Hubble, Pan-STARRS, DESI Legacy, DSS2, 2MASS and AllWISE. GALEX is available in the Atlas and Layers.

The interactive map requests public HiPS tiles directly from CDS. Where supported, a browser service worker reports loading and retries temporary survey failures up to twice with backoff. It leaves local API and upload requests untouched. The server sends coordinates to the CDS coverage service and [HiPS2FITS](https://alasky.cds.unistra.fr/hips-image-services/hips2fits) for cutouts, which use a TAN projection with north up and east left. Each survey links to its own metadata and credits. Respect the original data terms, including ESA/Euclid Q1’s CC BY-NC 3.0 IGO license. [Aladin Lite](https://github.com/cds-astro/aladin-lite) by CDS, Strasbourg is loaded separately from the unmodified npm distribution under [LGPL-3.0-or-later](https://www.gnu.org/licenses/lgpl-3.0.html). The repository’s MIT license covers Plebescope code.

## Hosted sign-in

Local mode is the default and allows every connected client to upload and scan. Keep it on loopback. For a shared instance, follow the [hosted sign-in guide](HOSTING.md) before granting public access. In members mode, anyone can explore and compare public imagery. Uploads, scans and spike reduction require GitHub, Google, MetaMask or Phantom sign-in.

## Server cache and restarts

The cache stores only public library and survey imagery. The browser, region scanner and diffraction preview share STScI tiles. Concurrent requests for one tile use a single download. Up to six different tiles or previews can download at once. There is no background crawl.

- Roman tiles, Atlas cutouts and gallery previews use a 512 MiB SQLite database. Older entries are evicted first. The server checks freshness for up to a day, uses upstream validators when available, and skips private or no-store responses. Inspect the `X-Plebescope-Cache` response header for `hit`, `miss` or `revalidated`.
- NASA release pyramids have a separate 3 GiB budget. On first use after a restart the server checks the saved release and revalidates expired entries. A running instance keeps opened pyramids for the session. When active entries fill the budget, new builds use temporary storage. Allow additional disk space for downloads, staging, SQLite journals, uploads and scans.
- The default path is `~/.cache/plebescope/<port>` under the service account, respecting `XDG_CACHE_HOME`. Set `PLEBESCOPE_CACHE_DIR` to a dedicated writable directory outside the checkout or to an empty string to disable persistence. Use a separate directory per instance. Stop the server before clearing its cache. Node 22 may print an experimental SQLite warning.
- Keep authentication in front of the entire hosted app. Browser responses are private. Uploads, computed comparisons, catalog answers and scan results never enter the shared disk cache. Upload sizes are unrestricted by the app, so configure limits at the reverse proxy.

On SIGTERM or SIGINT, the server finishes active jobs before cleaning up. New POSTs receive HTTP 503 and a Retry-After header while it drains. Allow enough time at the service manager and reverse proxy for long scans. Interrupted uploads and scans cannot resume after a forced stop.

GitHub Actions runs a clean production install and the test suite on Node 22 for pull requests and pushes to main. The workflow has read-only repository access and no deployment step.

## Explore a field

Select a thumbnail under **Explore** to fly to a highlight. Click or drag the minimap to move across the field. The X and Y readout shows the center in original image pixels from the top left. Use the map button to hide the minimap, **F** for focus mode and **Escape** to return.

Image views use the same crosshair, compass, sideways rotation gesture and two-finger twist as Sky Atlas. The compass follows celestial north at the center of a calibrated field. Press **N** or click the compass to put north up. On an uncalibrated upload the arrow points to the original top of the image and reset restores that orientation. **Fit** shows all corners at the current rotation. Bookmarks and shared views remember rotation.

The visible-area scan uses the smallest source-pixel rectangle enclosing the rotated viewport, which may include pixels just beyond the screen. Draw a custom region to select a precise rectangle along the image axes.

Use **Previous view** and **Next view** to retrace your steps. Each field keeps up to 100 positions in the current tab until reload. **Fullscreen** expands the workspace and falls back to focus mode if the browser blocks fullscreen.

**Save current view** keeps the framing, name and notes in this browser for this site and port. Use the ••• menu to edit or delete a view. For local images, reopen the same file to restore its bookmarks. The server hashes the upload as it streams in, so renaming the file is fine. Clearing site data removes saved views.

For library images, **Copy link** captures the field and visible rectangle. The recipient needs a running copy of Plebescope at that address and port. A different screen shape can show extra sky around the rectangle. Links omit notes, uploads, scans and reduction settings.

## Compare surveys and measure the sky

Open **Layers** on any library image. Uploaded images use pixel coordinates.

For a direct telescope comparison, open [Webb’s Pandora’s Cluster](http://127.0.0.1:8884/?image=webb-pandora), choose **Abell 2744** under **Explore**, then choose **Hubble composite** under **Layers → Compare with**. You can also start from the Hubble composite and select Webb NIRCam. Plebescope aligns the two releases locally using stars matched to Gaia DR3. The original shows through outside the other image’s bounds. The composite combines Hubble, VLT and Chandra data. Its colors include overlays, so use the split for visual exploration only.

- **Compare surveys** lets you drag a divider between the original image and a second survey. Try **Ultraviolet · GALEX AIS** at the Fornax A highlight, or select DES DR2 or DSS2 (optical), 2MASS (near-infrared) or AllWISE (infrared). Turn off **Split view** and reduce **Opacity** to blend the images. **Hold for original** reveals the original. Opening Darkroom or picking a star ends the comparison and restores the previous adjustments.
- **Catalog overlays** mark SIMBAD sources with blue circles and AllWISE sources with orange diamonds. Click a marker to inspect the record. A selector appears when several markers overlap. **Show names** skips labels that would collide. The view refreshes after you finish panning or zooming. Each layer shows up to 120 records. SIMBAD prioritizes highly referenced entries among the nearest 1,501 records and AllWISE uses W1 brightness. A limited result is a sample. Zoom in or use the Catalog tab for a specific position.
- **Measure** starts a ruler. Click two points or catalog markers. The line follows the image during navigation. The readout gives great-circle separation in arcseconds and arcminutes, distance in source pixels and position angle east of celestial north. Press **Escape** to cancel or **Clear ruler** to remove the line.

[CDS HiPS2FITS](https://alasky.cds.unistra.fr/hips-image-services/hips2fits) supplies color cutouts reprojected onto the visible field. Enabling an external survey or catalog sends the visible sky coordinates to the corresponding service. Cutouts are capped at 1,280 pixels on the long side. Resolution, coverage, observing dates and color processing vary. The alignment and ruler are approximate. Use calibrated scientific data for precision work. A missing or featureless cutout leaves the original visible.

On Roman’s **Abell 3128** field, **Layers → Published lens references** marks three images of one background-galaxy knot from [Furtak et al., Table 1](https://arxiv.org/html/2612.25143v1#S2.T1). Select **Zoom to the lens** to use the existing small reference region. These labels are independent of the detector and use the approximate sky calibration of the release image.

## Look up an object

On any library image, zoom in and click an object to open **Catalog**. Double-click to zoom, or use **Look up center** to search the center of the view. For example, choose the Fornax A highlight and click the bright nucleus of NGC 1316. While picking a star for spike reduction, a click selects the star instead.

The gold ring marks your click. The panel shows its ICRS right ascension and declination in sexagesimal and decimal degrees. The lower-right readout always follows the view center. Choose a radius of 3, 10 or 30 arcseconds. Each catalog lists up to eight nearby entries in order of angular separation. Select an entry to mark its catalog position in mint. **Clear** removes both rings.

- [SIMBAD](https://simbad.cfa.harvard.edu/simbad/) provides identifiers, classifications, redshifts, morphology, major axes and reference counts when available. Open the record for the bibliography.
- [AllWISE](https://irsa.ipac.caltech.edu/Missions/wise.html) provides infrared source designations and W1 and W2 magnitudes through the NASA/IPAC Infrared Science Archive.

These are positional associations. A single search may include foreground and background galaxies, multiple records for a lens, or no cataloged source. Infrared sources can blend several objects visible in the image. Zoom in before comparing positions.

The sky projection in `public/sky.js` uses release AVM metadata for the Roman images and SMACS 0723, and a common tangent plane fitted to [Gaia DR3](https://gea.esac.esa.int/archive/) positions for both Pandora images. Coordinates and alignments are approximate. A lookup sends the selected sky coordinates and radius to the catalog services. Catalog requests exclude images and notes. Results are cached in memory for up to 15 minutes. A dropped connection or temporary gateway error triggers one automatic retry for the affected catalog. If the local server is unreachable, start it again on the same port and select **Retry** without reloading the page.

## Darkroom

Open **Darkroom** to adjust brightness, contrast, gamma, saturation, black and white points, and the red, green and blue channels. The histogram samples original levels in the current view on a logarithmic count scale. The preview uses WebGL 2 when available. Software rendering limits the preview’s long edge to 1,600 pixels.

Enable **Split view** and drag the divider or focus it and use the arrow keys. The left side shows the original and the right includes adjustments and star corrections. Toggle **Adjustments** to bypass tone settings, or use **Reset** to restore default tones and close split view. Scans and thumbnails always use the source imagery.

### Preview diffraction spike reduction

Choose **Reduce spikes** and click the center of a bright star. On Abell 3128 or Fornax A, you can also choose **Try sample star**. Use **Show reduction** to toggle the preview. Press **Hold for original** or hold **Space** with the image focused to inspect the original until you release.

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

These scores rank candidates for inspection. Spiral arms, overlapping objects, and diffraction artifacts can resemble target features. Abell 3128 and Fornax A include separate NASA reference boxes for the documented lenses and the interacting Fornax A pair.

For **Supernovae**, open the later local image first, then use **Choose earlier image** and **Compare epochs**. Use aligned images of the same field with the same pixel dimensions, filter, and similar sharpness and contrast. Brightenings need follow-up to distinguish supernovae from variables and artifacts.

## Image credits

The NASA release pages list contributors and full credits. Highlights for Carina and the Large Magellanic Cloud use locations from the [STScI interactive maps](https://science.nasa.gov/mission/roman-space-telescope/first-images/).

- **Roman** · [Abell 3128](https://science.nasa.gov/asset/roman/abell-3128/), [Fornax A](https://science.nasa.gov/asset/roman/fornax-a/), [Orion Nebula](https://science.nasa.gov/asset/roman/orion-nebula/), [Carina Nebula](https://science.nasa.gov/asset/roman/carina-nebula-complex/), [Large Magellanic Cloud](https://science.nasa.gov/asset/roman/large-magellanic-cloud/), [Galactic Center](https://science.nasa.gov/asset/roman/galactic-center/)
- **Webb** · [SMACS 0723](https://science.nasa.gov/asset/webb/webbs-first-deep-field-unveiled-nircam-image/), [Pandora’s Cluster](https://science.nasa.gov/asset/webb/pandoras-cluster-nircam-image/)
- **Hubble, VLT and Chandra** · [Pandora’s Cluster](https://science.nasa.gov/asset/hubble/pandoras-cluster-abell-2744/)
