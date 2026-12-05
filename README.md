# zCapture

zChocolat's standard way to capture a product for 3D (the NACROL project). Made in December 2026 by Lorcan Funnell
(corporate sales, placement until March 2027) with Claude, so that whoever makes new 3D products after him has one easy,
repeatable way to do it.

**How a product goes from the table to Blender**

1. **iPhone, zCapture app** (this website, added to the home screen): pick the product or piece, tap **Take scans**,
   follow the steps: three walk-around circles (low, middle, high) and, for boxes, one straight photo of each face.
   Tap **Send to Mac** and AirDrop to the Mac. Files land in Downloads.
2. **Mac, double-click `mac/zCapture.command`.** It files the scans into the product's NACROL folder, picks the sharp
   frames from the videos, builds the 3D model with Apple's own builder, and opens it in Blender in its own file,
   scaled to the true size.
3. **Blender:** the product is made from a mix of the scan (real shape and look) and our own modelling.
   For boxes, the clean box that opens is built from the sizes; the scan and the photos give it its look.

Read `HOW-TO-SCAN.md` before the first scan.

## Where things are

| Path | What it is |
|---|---|
| `index.html`, `app.js`, `styles.css` | The app (plain HTML and JavaScript, no build step). Shots stay on the phone until sent. |
| `data/catalog.js`, `data/catalog.json` | The product list the app and Mac tools use. **Written by `tools/build_data.py`: do not edit.** |
| `data/sizes.csv` | **The sizes table**: one row per product and per piece type, width × depth × height in mm. Empty until the sizes are in. |
| `data/pieces.json` | The food pieces scanned on their own (macarons, pâtes de fruits, rochers...). Edit to add flavours. |
| `tools/build_data.py` | Rebuilds the catalog from NACROL's product list, the pieces and the sizes; imports a sizes spreadsheet. |
| `mac/zc_file.py` | Files AirDropped scans from Downloads into the NACROL folders. |
| `mac/zc_build.swift` | The 3D builder (Apple's PhotogrammetrySession). Compiled the first time `zCapture.command` runs. |
| `mac/zCapture.command` | The one double-click that runs all of the Mac side. |
| NACROL `02 Blender World/scripts/zcapture_import.py` | The Blender step (lives with the other NACROL Blender scripts). |
| `print/zcapture-scan-mat-A4.pdf` | The A4 scan mat to print (made by `tools/make_scan_mat.py`). |
| `vendor/jszip-3.10.1.min.js` | JSZip 3.10.1, pinned: makes the zip when AirDrop is not possible. |

## Everyday jobs

- **Products changed in NACROL:** export the product list from the NACROL app (it writes
  `05 3D Library/library_from_app.json`), then run `python3 tools/build_data.py`, then publish.
- **Sizes:** save the sizes spreadsheet as CSV (a name column and Width / Depth / Height, in mm or cm; French column
  names work too), then `python3 tools/build_data.py --sizes "/path/sizes.csv"`. It lists any rows it could not match,
  and never guesses. Or type the sizes straight into `data/sizes.csv` and run `python3 tools/build_data.py`.
- **Publish the app:** GitHub Desktop, Commit, Push. GitHub Pages updates in about a minute. After changing
  `app.js` or `styles.css`, raise the `?v=` number on them in `index.html` so phones load the new version.

## One scan folder

```
<product folder>/scans/2026-12-05 1430/
  originals/   the videos and photos from the phone, and the zc_manifest...json that says what each one is
  frames/      the sharp frames chosen from the videos (input of the 3D builder)
  faces/       the face photos, straightened (boxes)
  model/       <key>.usdz, the 3D model from Apple's builder
  blender/     <key>_scan.blend and .glb (cleaned, true size), report.md
  build.json   what the builder did
```
Pieces go to `04 Personalisation Kit/Chocolates/Pieces/<Piece - Flavour>/scans/...`.

## Rules

- No client logos or client text on anything scanned. Nothing goes to any outside service: the app stores shots on the
  phone, AirDrop sends them, the 3D is built on the Mac.
- Code borrowed from elsewhere is kept to well-proven pieces: Apple's own frameworks (PhotogrammetrySession, Vision,
  AVFoundation), Blender's own importer, JSZip 3.10.1 (pinned).
- Before Lorcan leaves: move this repository to a zChocolat-owned GitHub account, as for zScanner.

## Known limits (Dec 2026)

- **Tested 5 Dec 2026 on an iPhone 15 Pro: videos recorded inside Safari came out 360 × 480, too small for 3D. The Camera app route is therefore the default.** Safari makes videos recorded through a web page smaller. The app shows each video's quality; if it is low, switch the
  phone to the **Camera app route** (Settings at the bottom of the app's home page): videos are recorded in the iPhone
  Camera app at full quality, AirDropped from Photos, and the Mac matches each one to its circle by recording time.
- A scan is a solid shape: it cannot open. Boxes that open are built in Blender from the sizes.
- Black glossy boxes scan badly (wobbly faces, rounded corners); expect to rely on the photos and the sizes for them.
- First version, built before any real scan: the settings (frames per second, distances) get tuned after the first real
  scans of a macaron, the pâtes de fruits and one box.
