# TSViewer STP

Schlanker STEP-Viewer für macOS (≈ 10 MB): anschauen, drehen, messen, mehrere Modelle vergleichen.

- **Native Hülle:** Swift/AppKit + WKWebView (`Sources/main.swift`), keine Abhängigkeiten
- **STEP-Import:** OpenCascade als WASM ([occt-import-js](https://github.com/kovacsv/occt-import-js)) in einem Web-Worker
- **Rendering:** three.js + three-mesh-bvh (`Resources/web`)

## Bauen & Installieren

```bash
./build.sh            # baut build/TSViewer STP.app
./build.sh install    # + kopiert nach /Applications und setzt die App als Standard für .stp/.step
```

Alternativ in der App: Menü *TSViewer STP › Als Standard-App für STEP-Dateien festlegen*.

## Funktionen

- Öffnen per Doppelklick im Finder, Drag & Drop, ⌘O (STEP, IGES, BREP). Weitere Dateien landen im offenen Fenster → Vergleich
- Oberfläche: Icon-Leisten mit Tooltips (Name · Taste), Messwerkzeuge als vertikale Leiste links, Hilfe mit `?`
- Navigation: Drehen (links), Verschieben (rechts / ⇧), Zoom zum Cursor, Doppelklick = Drehpunkt, Standardansichten 0–6, Perspektive/Ortho
- Darstellung: schattiert ± Kanten, nur Kanten, Röntgen, Schnittebene X/Y/Z
- Messen: Abstand (Fang auf Ecken, Kanten, Bohrungsmitten), Fläche/Winkel (parallele Ebenen, Achsabstand, Steg), Kreis-Ø (Kante, Zylinderfläche, 3 Punkte), Info (Flächeninhalt, Kantenlänge)
- Vergleich: Lage angleichen, Maße/Volumen/Oberfläche gegenüberstellen, farbige Abweichungsanalyse mit Toleranz

## Entwicklung

Web-Teil im Browser testen: `python3 -m http.server` im Projektordner, dann
`http://localhost:8000/Resources/web/index.html?load=/pfad/zur/datei.stp`.
Beispieldateien: https://github.com/kovacsv/occt-import-js/tree/main/test/testfiles

Projektstruktur:

| Pfad | Inhalt |
|---|---|
| `Sources/main.swift` | macOS-Hülle: Fenster, Menü, Dateizuordnung, URL-Scheme `tsv://` |
| `Info.plist` | Bundle-Infos, Dokumenttypen .stp/.step/.igs |
| `Resources/web/js/viewer.js` | Szene, Kamera, Ansichten, Schnitt, Picking |
| `Resources/web/js/models.js` | Modelle/Teile, Kanten-Topologie, Flächenanalyse (Ebene/Zylinder) |
| `Resources/web/js/measure.js` | Messwerkzeuge und Fang |
| `Resources/web/js/compare.js` | Kennzahlen-Vergleich, Abweichungsanalyse |
| `Resources/web/js/occt-worker.js` | STEP-Import im Web-Worker |
| `Resources/web/js/icons.js` | SVG-Icons |
| `tools/` | Icon-Generator, Standard-App-Skript |

Lizenzen: OpenCascade (LGPL-2.1), occt-import-js (LGPL-2.1), three.js / three-mesh-bvh (MIT) – siehe `Resources/web/vendor/license.*`.
Web-Inspector in der App: Rechtsklick › Element untersuchen (Safari › Entwickler).
