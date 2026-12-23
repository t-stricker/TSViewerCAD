# Changelog

## [1.2.0] – 2026-12-23

### Added / Neu
- Windows 11 version (installer and portable ZIP) with the same features as the Mac app
  / Version für Windows 11 (Installer und portable ZIP) mit demselben Funktionsumfang wie die Mac-App

## [1.1.0] – 2026-12-19

### Added / Neu
- STL import (binary + ASCII) with automatic recognition of planes, cylinders and freeform areas, so snapping and face measurements work on meshes
  / STL-Import (binär + ASCII) mit automatischer Erkennung von Ebenen, Zylindern und Freiformflächen
- 2D drawings: DWG (R13 to 2018+) and DXF via GNU LibreDWG (WebAssembly): lines, arcs, circles, ellipses, polylines with bulges, splines, blocks/MINSERT, dimensions, TEXT/MTEXT/attributes, hatches, SOLID/TRACE, layers with colors (toggle in the details panel)
  / 2D-Zeichnungen DWG und DXF inkl. Blöcke, Bemaßungen, Texte, Schraffuren, Layer
- Drawings open in top view, orthographic; left mouse pans while only drawings are loaded
  / Zeichnungen öffnen in Draufsicht, linke Maustaste verschiebt
- Measuring on drawings: snapping to endpoints, circle centers and edges, free points in the drawing plane
- Face/angle tool also accepts straight edges/lines: angle (with intersection point) or distance of parallel lines, line ↔ plane, line ↔ axis
  / Winkelwerkzeug akzeptiert auch gerade Kanten/Linien
- Finder: STL/DWG/DXF document types, menu item to make TSViewerCAD the default app for them

## [1.0.0] – 2026-11-01

First public release / Erste öffentliche Version.

### Added / Neu
- Native macOS app (Swift + WKWebView), universal binary (Apple Silicon + Intel), macOS 13+
- STEP / IGES / BREP import via OpenCascade (WebAssembly) in a Web Worker
- Finder integration: double-click, drag & drop, "Set as default app for STEP files"
- Views: iso/front/back/left/right/top/bottom, perspective/orthographic, shaded/edges/X-ray, section planes
- Measuring: distance with snapping to corners, edges and hole centers; face/angle; diameter; info
- B-rep based recognition of planes, cylinders and circles
- Compare multiple models: alignment, property table with deltas, color-coded deviation analysis
- Icon toolbar with tooltips and keyboard shortcuts
