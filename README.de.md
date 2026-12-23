<p align="center">
  <img src="docs/images/icon.png" width="128" alt="TSViewerCAD Icon">
</p>

<h1 align="center">TSViewerCAD</h1>

<p align="center">
  <b>Schlanker, kostenloser CAD-Viewer für macOS und Windows 11 (STEP, IGES, STL, DWG, DXF). Modelle und Zeichnungen ansehen, messen und vergleichen.</b><br>
  <code>.stp</code>-Datei im Finder doppelklicken, und sie ist offen. Kein Konto, keine Cloud, kein Lizenzserver.
</p>

<p align="center">
  <a href="README.md">🇬🇧 English version</a> ·
  <a href="#download--installation">Download</a> ·
  <a href="#funktionen">Funktionen</a> ·
  <a href="#selbst-bauen">Selbst bauen</a>
</p>

<p align="center">
  <img alt="macOS 13+" src="https://img.shields.io/badge/macOS-13%2B-black?logo=apple">
  <img alt="Windows 11" src="https://img.shields.io/badge/Windows-11-0078D4">
  <img alt="Apple Silicon + Intel" src="https://img.shields.io/badge/Apple%20Silicon%20%2B%20Intel-universal-blue">
  <img alt="STEP / IGES / BREP / STL / DWG / DXF" src="https://img.shields.io/badge/Formate-STEP%20%7C%20IGES%20%7C%20BREP%20%7C%20STL%20%7C%20DWG%20%7C%20DXF-orange">
  <img alt="Lizenz GPL-3.0" src="https://img.shields.io/badge/Lizenz-GPL--3.0-green">
</p>

![TSViewerCAD: Bohrungsabstände, Durchmesser und Winkel messen](docs/images/measure.png)

## Warum?

Wer STEP-Dateien von Lieferanten, Kunden oder Kollegen bekommt, will meist nur **das Teil anschauen, ein paar Maße prüfen und Revisionen vergleichen**. Dafür ist ein komplettes CAD-System überdimensioniert, und Online-Viewer bedeuten, vertrauliche Daten hochzuladen. TSViewerCAD ist eine ca. 10 MB kleine, native Mac-App, die genau das kann, **komplett offline**.

## Funktionen

### Ansehen
- Öffnet **STEP (.stp, .step)**, **IGES (.igs, .iges)** und **BREP**, auch Baugruppen mit Farben
- Öffnet **STL** (binär und ASCII). Ebenen, Zylinder und Freiformflächen werden aus dem Netz erkannt, damit Kanten, Fang und Flächenmessungen wie bei STEP funktionieren
- Öffnet **2D-Zeichnungen DWG (R13 bis 2018+) und DXF** über GNU LibreDWG: Linien, Bögen, Kreise, Ellipsen, Polylinien, Splines, Blöcke, Bemaßungen, Texte, Schraffuren, Layer mit Farben (ein-/ausblendbar). Ansicht von oben in Parallelprojektion, Maus verschiebt statt zu drehen
- Finder-Integration: **Doppelklick** auf die Datei, Drag & Drop aufs Fenster oder Dock-Icon, oder ⌘O
- Drehen, Verschieben, Zoomen zum Mauszeiger; Doppelklick setzt den Drehpunkt
- Standardansichten (Iso, Vorne, Hinten, Links, Rechts, Oben, Unten), **Perspektive / Orthogonal**
- Darstellungen: schattiert mit Kanten, schattiert, nur Kanten, Röntgen
- **Schnittansicht** entlang X / Y / Z mit Schieberegler und Seitenwechsel
- Einzelne Körper einer Baugruppe ein- und ausblenden

### Messen
| Werkzeug | Funktion |
|---|---|
| **Abstand** | Punkt zu Punkt mit ΔX/ΔY/ΔZ. **Fängt Ecken, Kanten und Bohrungsmitten.** Bei zwei Bohrungsmitten zusätzlich der Achsabstand. |
| **Fläche / Winkel** | Zwei Flächen oder **gerade Kanten/Linien** ergeben den Winkel (bei Linien inkl. Schnittpunkt), den Abstand paralleler Ebenen/Linien, den Abstand paralleler Ebenen, den **Achsabstand zweier Bohrungen** und die Stegbreite dazwischen |
| **Durchmesser** | Kreiskante oder Zylinderfläche (Bohrung/Welle) anklicken ergibt Ø, Radius und Mittelpunkt. Alternativ 3 Punkte. |
| **Info** | Flächentyp (Ebene / Zylinder / Freiform), Flächeninhalt in mm², Kantenlänge, Koordinaten |

Ebenen, Zylinder und Kreise werden aus den B-Rep-Daten erkannt. Werte wie Ø 10,000 mm sind daher präzise und nicht aus dem Dreiecksnetz geschätzt.

### Vergleichen
Mehrere Dateien in ein Fenster laden (ein weiterer Doppelklick im Finder fügt hinzu):
- Modelle **ausrichten**: Original-Koordinaten, zentriert, an einer Ecke oder nebeneinander
- **Vergleichstabelle**: Abmessungen, Volumen, Oberfläche, Anzahl Flächen und Körper, mit Differenz zur Referenz
- **Farbige Abweichungsanalyse** mit Toleranz und Farbskala. Mit der Maus übers Modell fahren zeigt die lokale Abweichung.

![Abweichungsanalyse zwischen zwei Revisionen](docs/images/compare.png)

| Baugruppe | Schnittansicht |
|---|---|
| ![Baugruppe](docs/images/overview.png) | ![Schnittansicht](docs/images/section.png) |

## Download & Installation

### macOS

1. `TSViewerCAD.zip` von der [**Releases**](https://github.com/t-stricker/TSViewerCAD/releases)-Seite laden und entpacken.
2. `TSViewerCAD.app` in den Ordner `Programme` ziehen.
3. Die App ist nicht von Apple notarisiert. Beim ersten Start daher **Rechtsklick → Öffnen**, oder im Terminal:
   ```bash
   xattr -dr com.apple.quarantine /Applications/TSViewerCAD.app
   ```
4. Als Standard für STEP-Dateien: im App-Menü **TSViewerCAD › Als Standard-App für STEP-Dateien festlegen**, oder im Finder → *Informationen* → *Öffnen mit* → *Alle ändern…*

### Windows 11

1. `TSViewerCAD-<Version>-windows-setup.exe` ausführen (pro Benutzer, ohne Adminrechte) oder die portable ZIP entpacken und `TSViewerCAD.exe` starten. Mehr ist nicht nötig; .NET Framework 4.8 und WebView2 sind Teil von Windows 11.
2. Die App ist nicht signiert. Falls SmartScreen warnt: **Weitere Informationen → Trotzdem ausführen**.
3. Als Standard: Menü **Datei › Als Standard-App festlegen …** öffnet die passende Seite der Windows-Einstellungen.

## Tastenkürzel

Unter Windows gilt Strg statt ⌘ und Alt statt ⌥.

| Taste | Aktion | Taste | Aktion |
|---|---|---|---|
| `F` / ⌘0 | Alles einpassen | `D` | Abstand |
| `0`–`6` | Iso, Vorne, Hinten, Links, Rechts, Oben, Unten | `W` | Fläche / Winkel |
| `O` | Perspektive ↔ Orthogonal | `K` | Durchmesser |
| `E` | Kanten an/aus | `I` | Info |
| `S` | Schnittansicht | `Esc` | Abbrechen / Navigieren |
| `?` | Hilfe | `⌫` | Letzte Messung löschen |

Maus: links = drehen · rechts / ⇧+links = verschieben · Scrollen / Pinch = zoomen · Doppelklick = Drehpunkt · ⌥ beim Messen = Mittelpunkt-Fang aus

## Selbst bauen

Voraussetzungen: macOS 13+, Xcode Command Line Tools (`xcode-select --install`). Sonst keine Abhängigkeiten; alle JavaScript-Bibliotheken liegen im Repository.

```bash
git clone https://github.com/t-stricker/TSViewerCAD.git
cd TSViewerCAD
./build.sh            # baut build/TSViewerCAD.app (universal arm64 + x86_64)
./build.sh install    # kopiert zusätzlich nach /Programme und setzt die App als Standard für .stp/.step
```

Windows-Version (baut auf macOS, Linux oder WSL; benötigt Docker):

```bash
./build-windows.sh    # baut setup.exe und portable ZIP nach build/
```

### Aufbau

| Schicht | Technik |
|---|---|
| Native Hülle | Swift / AppKit + `WKWebView` (`Sources/main.swift`), eigenes URL-Scheme `tsv://` |
| STEP-Import | [OpenCascade](https://dev.opencascade.org) als WebAssembly über [occt-import-js](https://github.com/kovacsv/occt-import-js), läuft in einem Web-Worker |
| STL-Import | Eigener Parser + Flächen-Segmentierung im selben Web-Worker |
| DWG/DXF-Import | [GNU LibreDWG](https://www.gnu.org/software/libredwg/) als WebAssembly über [libredwg-web](https://github.com/mlightcad/libredwg-web), eigener Modul-Worker |
| Rendering | [three.js](https://threejs.org) + [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) |
| Geometrie-Analyse | Eigener Code: B-Rep-Kantentopologie, Erkennung von Kreisen/Zylindern/Ebenen, Abweichungsanalyse |

```
Sources/main.swift              macOS-App: Fenster, Menü, Dateizuordnung, URL-Scheme
windows/                        Windows-App (C#, WinForms + WebView2) und Installer
Info.plist                      Bundle-Infos, Dokumenttypen
Resources/web/js/viewer.js      Szene, Kamera, Ansichten, Schnitt, Picking
Resources/web/js/models.js      Modelle/Körper, Kantentopologie, Flächenanalyse
Resources/web/js/measure.js     Messwerkzeuge und Fang
Resources/web/js/compare.js     Vergleichstabelle, Abweichungsanalyse
Resources/web/js/occt-worker.js STEP/IGES/BREP- und STL-Import (Web-Worker)
Resources/web/js/dwg-worker.js  DWG/DXF-Import, Blöcke, Texte, Schraffuren (Modul-Worker)
Resources/web/js/text.js        Textdarstellung für Zeichnungen (Glyphen-Atlas)
Resources/web/js/icons.js       SVG-Icons
tools/                          Icon-Generator, Standard-App-Helfer
```

Web-Teil im Browser entwickeln: `python3 -m http.server` im Projektordner starten und
`http://localhost:8000/Resources/web/index.html?load=/pfad/zur/datei.stp` öffnen.
In der App ist der Web-Inspector über Safari › Entwickler erreichbar.

## Grenzen

- Volumen und Oberfläche werden aus dem Dreiecksnetz berechnet und sind daher Näherungswerte. Eine feinere Tessellierung (Einstellung in der Seitenleiste) liefert genauere Werte.
- Die Abweichungsanalyse misst den Abstand vom Vergleichsmodell zur Referenzoberfläche (eine Richtung).
- Sehr große Baugruppen sind durch den WebAssembly-Speicher begrenzt.
- DWG/DXF: 3D-Volumenkörper (ACIS: 3DSOLID, REGION, BODY) sowie MULTILEADER, Tabellen, Form-/Lagetoleranzen und Bilder werden nicht dargestellt. Linientypen (gestrichelt) und Linienstärken erscheinen durchgezogen, Musterschraffuren als halbtransparente Fläche. Texte nutzen eine Systemschrift statt der CAD-Schriften (SHX).
- STL hat keine Einheiten; Werte werden als mm interpretiert. Die Flächenerkennung arbeitet auf dem Dreiecksnetz und ist bei groben Netzen ungenauer.

## Mitmachen

Issues und Pull Requests sind willkommen, besonders eine englische Oberfläche, weitere Messwerkzeuge und Performance für große Baugruppen.

## Lizenz

TSViewerCAD steht unter der [GNU General Public License v3.0](LICENSE).

Fremdkomponenten (siehe [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)):
OpenCascade Technology und occt-import-js (LGPL-2.1), GNU LibreDWG / libredwg-web (GPL-3.0), three.js und three-mesh-bvh (MIT).
DWG ist ein Dateiformat von Autodesk; TSViewerCAD steht in keiner Verbindung zu Autodesk.
STEP ist ISO 10303. TSViewerCAD steht in keiner Verbindung zu einem CAD-Hersteller.
