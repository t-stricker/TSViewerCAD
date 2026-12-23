# Third-party notices / Fremdkomponenten

TSViewerCAD bundles the following unmodified third-party components in `Resources/web/vendor/`.
TSViewerCAD enthält die folgenden unveränderten Fremdkomponenten in `Resources/web/vendor/`.

| Component | Version | License | File(s) | License text |
|---|---|---|---|---|
| [Open CASCADE Technology](https://dev.opencascade.org) | (via occt-import-js) | LGPL-2.1 with OCCT exception | `occt-import-js.wasm` | [`license.occt.txt`](Resources/web/vendor/license.occt.txt) |
| [occt-import-js](https://github.com/kovacsv/occt-import-js) | 0.0.23 | LGPL-2.1 | `occt-import-js.js`, `occt-import-js.wasm` | [`license.occt-import-js.txt`](Resources/web/vendor/license.occt-import-js.txt) |
| [libredwg-web](https://github.com/mlightcad/libredwg-web) / [GNU LibreDWG](https://www.gnu.org/software/libredwg/) | 0.9.15 | GPL-3.0-or-later | `libredwg/dist/libredwg-web.js`, `libredwg/wasm/libredwg-web.js`, `libredwg/wasm/libredwg-web.wasm` | [`license.libredwg-web.txt`](Resources/web/vendor/license.libredwg-web.txt) (full text: [`LICENSE`](LICENSE)) |
| [three.js](https://github.com/mrdoob/three.js) | 0.187.0 | MIT | `three.module.js`, `three.core.js`, `OrbitControls.js` | [`license.three.txt`](Resources/web/vendor/license.three.txt) |
| [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) | 0.9.17 | MIT | `three-mesh-bvh.module.js` | [`license.three-mesh-bvh.txt`](Resources/web/vendor/license.three-mesh-bvh.txt) |

Windows version only / nur Windows-Version: [Microsoft WebView2 SDK](https://www.nuget.org/packages/Microsoft.Web.WebView2) 1.0.4402.50,
BSD-3-Clause, `Microsoft.Web.WebView2.*.dll`, `WebView2Loader.dll`, license text: `LICENSE.WebView2.txt`.

The LGPL components are loaded as separate files at runtime and can be replaced by the user with
compatible versions (e.g. a self-compiled `occt-import-js.wasm`) without rebuilding the application
(afterwards re-sign the bundle locally: `codesign --force --deep -s - TSViewerCAD.app`).

Die LGPL-Komponenten werden zur Laufzeit als eigene Dateien geladen und können vom Nutzer durch
kompatible Versionen (z. B. ein selbst kompiliertes `occt-import-js.wasm`) ersetzt werden, ohne die App neu zu bauen
(danach das Bundle lokal neu signieren: `codesign --force --deep -s - TSViewerCAD.app`).
