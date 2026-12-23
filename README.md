<p align="center">
  <img src="docs/images/icon.png" width="128" alt="TSViewerCAD icon">
</p>

<h1 align="center">TSViewerCAD</h1>

<p align="center">
  <b>A lightweight, free CAD viewer for macOS and Windows 11 (STEP, IGES, STL, DWG, DXF). View, measure and compare models and drawings.</b><br>
  Double-click a <code>.stp</code> file in Finder and it opens. No account, no cloud, no license server.
</p>

<p align="center">
  <a href="README.de.md">🇩🇪 Deutsche Version</a> ·
  <a href="#download--installation">Download</a> ·
  <a href="#features">Features</a> ·
  <a href="#building-from-source">Build</a>
</p>

<p align="center">
  <img alt="macOS 13+" src="https://img.shields.io/badge/macOS-13%2B-black?logo=apple">
  <img alt="Windows 11" src="https://img.shields.io/badge/Windows-11-0078D4">
  <img alt="Apple Silicon + Intel" src="https://img.shields.io/badge/Apple%20Silicon%20%2B%20Intel-universal-blue">
  <img alt="STEP / IGES / BREP / STL / DWG / DXF" src="https://img.shields.io/badge/formats-STEP%20%7C%20IGES%20%7C%20BREP%20%7C%20STL%20%7C%20DWG%20%7C%20DXF-orange">
  <img alt="License GPL-3.0" src="https://img.shields.io/badge/license-GPL--3.0-green">
</p>

![TSViewerCAD: measuring hole centers, diameters and angles](docs/images/measure.png)

## Why?

Most people who receive STEP files (from suppliers, customers or colleagues) only want to **look at the part, check a few dimensions and compare revisions**. A full CAD package is overkill, and online viewers mean uploading confidential data. TSViewerCAD is a ~10 MB native Mac app that does exactly that, **completely offline**.

## Features

### View
- Opens **STEP (.stp, .step)**, **IGES (.igs, .iges)** and **BREP** files, including assemblies with colors
- Opens **STL** (binary and ASCII). Planes, cylinders and freeform areas are recognized from the mesh, so edges, snapping and face measurements work like with STEP
- Opens **2D drawings: DWG (R13 to 2018+) and DXF** via GNU LibreDWG: lines, arcs, circles, ellipses, polylines, splines, blocks, dimensions, text, hatches, layers with colors (toggleable). Shown from the top in orthographic view; the mouse pans instead of rotating
- Finder integration: **double-click** a file, drag & drop it onto the window or Dock icon, or press ⌘O
- Rotate, pan and zoom to the cursor; double-click sets the rotation center
- Standard views (iso, front, back, left, right, top, bottom), **perspective / orthographic**
- Display modes: shaded with edges, shaded, edges only, X-ray
- **Section view** along X / Y / Z with slider and flip
- Show/hide individual bodies of an assembly

### Measure
| Tool | What it does |
|---|---|
| **Distance** | Point to point with ΔX/ΔY/ΔZ. **Snaps to corners, edges and hole centers.** Two hole centers also give the axis distance. |
| **Face / angle** | Two faces give the angle, the distance between parallel planes, the **axis distance of two holes** and the wall thickness between them |
| **Diameter** | Click a circular edge or a cylindrical face (hole/shaft) to get Ø, radius and center. You can also pick 3 points. |
| **Info** | Face type (plane / cylinder / freeform), area in mm², edge length, coordinates |

Planar faces, cylinders and circles are recognized from the B-rep data, so values like Ø 10.000 mm are precise rather than estimated from the triangle mesh.

### Compare
Load several files into one window (double-clicking another file in Finder adds it):
- **Align** models: original coordinates, centered, matching corners or side by side
- **Comparison table**: dimensions, volume, surface area, face and body count, with deltas to the reference
- **Color-coded deviation analysis** with tolerance and color scale. Hover over the model to read the local deviation.

![Deviation analysis between two revisions](docs/images/compare.png)

| Assembly | Section view |
|---|---|
| ![Assembly overview](docs/images/overview.png) | ![Section view](docs/images/section.png) |

> The user interface is currently in **German** (icons and tooltips make it easy to use anyway). English UI contributions are welcome!

## Download & installation

### macOS

1. Download `TSViewerCAD.zip` from the [**Releases**](https://github.com/t-stricker/TSViewerCAD/releases) page and unzip it.
2. Move `TSViewerCAD.app` to your `Applications` folder.
3. The app is not notarized by Apple, so on first launch **right-click → Open**, or run:
   ```bash
   xattr -dr com.apple.quarantine /Applications/TSViewerCAD.app
   ```
4. To make it the default for STEP files, use the app menu **TSViewerCAD › Als Standard-App für STEP-Dateien festlegen**, or Finder → *Get Info* → *Open with* → *Change All…*

### Windows 11

1. Run `TSViewerCAD-<version>-windows-setup.exe` (per user, no admin rights), or unzip the portable ZIP and start `TSViewerCAD.exe`. Nothing else is needed; .NET Framework 4.8 and WebView2 are part of Windows 11.
2. The app is not code-signed. If SmartScreen shows a warning: **More info → Run anyway**.
3. To make it the default: menu **Datei › Als Standard-App festlegen …** opens the matching Windows settings page.

## Keyboard shortcuts

On Windows, use Ctrl instead of ⌘ and Alt instead of ⌥.

| Key | Action | Key | Action |
|---|---|---|---|
| `F` / ⌘0 | Fit all | `D` | Distance |
| `0`–`6` | Iso, front, back, left, right, top, bottom | `W` | Face / angle |
| `O` | Perspective ↔ orthographic | `K` | Diameter |
| `E` | Toggle edges | `I` | Info |
| `S` | Section view | `Esc` | Cancel / navigate |
| `?` | Help | `⌫` | Delete last measurement |

Mouse: left = rotate · right / ⇧+left = pan · scroll / pinch = zoom · double-click = set pivot · ⌥ while measuring = disable center snapping

## Building from source

Requirements: macOS 13+, Xcode command line tools (`xcode-select --install`). No other dependencies; all JavaScript libraries are vendored.

```bash
git clone https://github.com/t-stricker/TSViewerCAD.git
cd TSViewerCAD
./build.sh            # builds build/TSViewerCAD.app (universal arm64 + x86_64)
./build.sh install    # also copies it to /Applications and sets it as default for .stp/.step
```

Windows version (builds on macOS, Linux or WSL; requires Docker):

```bash
./build-windows.sh    # builds setup.exe and portable ZIP in build/
```

### How it works

| Layer | Technology |
|---|---|
| Native shell | Swift / AppKit + `WKWebView` (`Sources/main.swift`), custom URL scheme `tsv://` |
| STEP import | [OpenCascade](https://dev.opencascade.org) compiled to WebAssembly via [occt-import-js](https://github.com/kovacsv/occt-import-js), runs in a Web Worker |
| STL import | Own parser + face segmentation in the same Web Worker |
| DWG/DXF import | [GNU LibreDWG](https://www.gnu.org/software/libredwg/) compiled to WebAssembly via [libredwg-web](https://github.com/mlightcad/libredwg-web), separate module worker |
| Rendering | [three.js](https://threejs.org) + [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) |
| Geometry analysis | Own code: B-rep edge topology, circle/cylinder/plane detection, deviation analysis |

```
Sources/main.swift              macOS app: windows, menu, file associations, URL scheme
windows/                        Windows app (C#, WinForms + WebView2) and installer
Info.plist                      bundle info, document types
Resources/web/js/viewer.js      scene, camera, views, section, picking
Resources/web/js/models.js      models/bodies, edge topology, face analysis
Resources/web/js/measure.js     measuring tools and snapping
Resources/web/js/compare.js     comparison table, deviation analysis
Resources/web/js/occt-worker.js STEP/IGES/BREP and STL import (Web Worker)
Resources/web/js/dwg-worker.js  DWG/DXF import, blocks, text, hatches (module worker)
Resources/web/js/text.js        text rendering for drawings (glyph atlas)
Resources/web/js/icons.js       SVG icons
tools/                          icon generator, default-app helper
```

Developing the web part in a browser: run `python3 -m http.server` in the project folder and open
`http://localhost:8000/Resources/web/index.html?load=/path/to/file.stp`.
Inside the app, the Web Inspector is available via Safari › Develop.

## Limitations

- Volume and surface area are computed from the tessellated mesh, so they are approximate. Higher tessellation quality (sidebar setting) gives more precise values.
- Deviation analysis measures the distance from the compared model to the reference surface (one direction).
- Very large assemblies (hundreds of MB) are limited by WebAssembly memory.
- DWG/DXF: 3D solids (ACIS: 3DSOLID, REGION, BODY), MULTILEADER, tables, tolerances and images are not shown. Linetypes and lineweights are drawn solid, pattern hatches as a translucent fill. Text uses a system font instead of CAD (SHX) fonts.
- STL has no units; values are treated as mm. Face recognition works on the triangle mesh and is less precise on coarse meshes.

## Contributing

Issues and pull requests are welcome, especially an English UI, more measuring tools and performance improvements for large assemblies.

## License

TSViewerCAD is licensed under the [GNU General Public License v3.0](LICENSE).

Third-party components (see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)):
OpenCascade Technology and occt-import-js (LGPL-2.1), GNU LibreDWG / libredwg-web (GPL-3.0), three.js and three-mesh-bvh (MIT).
DWG is a file format of Autodesk; TSViewerCAD is not affiliated with Autodesk.
STEP is ISO 10303. TSViewerCAD is not affiliated with any CAD vendor.
