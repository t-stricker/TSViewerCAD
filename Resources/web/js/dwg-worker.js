/* Web-Worker (ES-Modul): liest DWG/DXF mit GNU LibreDWG (WASM, @mlightcad/libredwg-web)
 * und wandelt die Zeichnung in darstellbare Primitive um, gruppiert nach Layer:
 * - Liniensegmente (Bögen/Kreise/Splines fein unterteilt) inkl. Topologie für Kantenfang und Kreiserkennung
 * - Füllflächen (SOLID/TRACE direkt als Dreiecke, HATCH als Konturen zum Triangulieren im Hauptthread)
 * - Texte (TEXT, MTEXT, ATTRIB) als Position + Achsen, gerendert im Hauptthread
 * Blöcke (INSERT/MINSERT) und Bemaßungen (DIMENSION) werden rekursiv aufgelöst.
 */
import { LibreDwg, Dwg_File_Type } from '../vendor/libredwg/dist/libredwg-web.js';

let libPromise = null;
function getLib() {
  if (!libPromise) libPromise = LibreDwg.create(new URL('../vendor/libredwg/wasm', import.meta.url).href);
  return libPromise;
}

function progress(id, text) { postMessage({ id, type: 'progress', text }); }

self.onmessage = async (ev) => {
  const { id, url, buffer, name } = ev.data;
  try {
    progress(id, 'Lese Datei …');
    let bytes;
    if (buffer) bytes = new Uint8Array(buffer);
    else {
      const res = await fetch(url);
      if (!res.ok) throw new Error('Datei nicht lesbar (HTTP ' + res.status + ')');
      bytes = new Uint8Array(await res.arrayBuffer());
    }
    const ext = (name.split('.').pop() || '').toLowerCase();
    progress(id, 'Starte LibreDWG …');
    const lib = await getLib();
    progress(id, ext === 'dxf' ? 'Lese DXF …' : 'Lese DWG …');
    const t0 = performance.now();
    const type = ext === 'dxf' ? Dwg_File_Type.DXF : Dwg_File_Type.DWG;
    if (type === Dwg_File_Type.DWG && !isDwgHeader(bytes)) throw new Error('Keine gültige DWG-Datei.');
    const dwg = lib.dwg_read_data(bytes, type);
    bytes = null;
    if (!dwg) throw new Error('Datei konnte nicht gelesen werden (Format/Version nicht unterstützt?)');
    let db;
    try { db = lib.convert(dwg); } finally { lib.dwg_free(dwg); }
    const tImport = performance.now() - t0;
    progress(id, 'Erzeuge Zeichnung …');
    const result = buildDrawing(db, name);
    const transfer = [];
    for (const L of result.layers) for (const k of ['segPos', 'segCol', 'mergedPos', 'segVerts', 'fillPos', 'fillCol']) if (L[k]) transfer.push(L[k].buffer);
    postMessage({ id, type: 'done', drawing: result, tImport, format: ext }, transfer);
  } catch (e) {
    postMessage({ id, type: 'error', message: String((e && e.message) || e) });
  }
};

function isDwgHeader(b) {
  // "AC10xx" Versionskennung
  return b.length > 6 && b[0] === 0x41 && b[1] === 0x43 && b[2] >= 0x30 && b[2] <= 0x39;
}

// ---------------------------------------------------------------------------
// Affine 3x4-Matrizen (Zeilen: [a b c tx | d e f ty | g h i tz])
// ---------------------------------------------------------------------------
const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
function mul(A, B) {
  return [
    A[0] * B[0] + A[1] * B[4] + A[2] * B[8], A[0] * B[1] + A[1] * B[5] + A[2] * B[9], A[0] * B[2] + A[1] * B[6] + A[2] * B[10], A[0] * B[3] + A[1] * B[7] + A[2] * B[11] + A[3],
    A[4] * B[0] + A[5] * B[4] + A[6] * B[8], A[4] * B[1] + A[5] * B[5] + A[6] * B[9], A[4] * B[2] + A[5] * B[6] + A[6] * B[10], A[4] * B[3] + A[5] * B[7] + A[6] * B[11] + A[7],
    A[8] * B[0] + A[9] * B[4] + A[10] * B[8], A[8] * B[1] + A[9] * B[5] + A[10] * B[9], A[8] * B[2] + A[9] * B[6] + A[10] * B[10], A[8] * B[3] + A[9] * B[7] + A[10] * B[11] + A[11],
  ];
}
const translate = (x, y, z) => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z];
const scale = (x, y, z) => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0];
const rotZ = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0]; };
function apply(M, x, y, z) {
  return [M[0] * x + M[1] * y + M[2] * z + M[3], M[4] * x + M[5] * y + M[6] * z + M[7], M[8] * x + M[9] * y + M[10] * z + M[11]];
}
function applyDir(M, x, y, z) {
  return [M[0] * x + M[1] * y + M[2] * z, M[4] * x + M[5] * y + M[6] * z, M[8] * x + M[9] * y + M[10] * z];
}
// Objekt-Koordinatensystem (OCS) nach dem "Arbitrary Axis Algorithm"
function ocs(n) {
  if (!n || !isFinite(n.x) || !isFinite(n.y) || !isFinite(n.z)) return I;
  const l = Math.hypot(n.x, n.y, n.z);
  if (!(l > 0)) return I;
  const nx = n.x / l, ny = n.y / l, nz = n.z / l;
  if (Math.abs(nx) < 1e-12 && Math.abs(ny) < 1e-12 && nz > 0) return I;
  let ax;
  if (Math.abs(nx) < 1 / 64 && Math.abs(ny) < 1 / 64) ax = [nz, 0, -nx];   // Wy × N
  else ax = [-ny, nx, 0];                                                  // Wz × N
  const al = Math.hypot(ax[0], ax[1], ax[2]);
  ax = ax.map((v) => v / al);
  const ay = [ny * ax[2] - nz * ax[1], nz * ax[0] - nx * ax[2], nx * ax[1] - ny * ax[0]];
  return [ax[0], ay[0], nx, 0, ax[1], ay[1], ny, 0, ax[2], ay[2], nz, 0];
}
const num = (v, d = 0) => (typeof v === 'number' && isFinite(v) ? v : d);
const pt = (p) => (p ? [num(p.x), num(p.y), num(p.z)] : [0, 0, 0]);

// ---------------------------------------------------------------------------
// AutoCAD-Farbindex (ACI) -> RGB
// ---------------------------------------------------------------------------
const ACI = [0, 16711680, 16776960, 65280, 65535, 255, 16711935, 16777215, 8421504, 12632256, 16711680, 16744319, 13369344, 13395558, 10027008, 10046540, 8323072, 8339263, 4980736, 4990502, 16727808, 16752511, 13382400, 13401958, 10036736, 10051404, 8331008, 8343359, 4985600, 4992806, 16744192, 16760703, 13395456, 13408614, 10046464, 10056268, 8339200, 8347455, 4990464, 4995366, 16760576, 16768895, 13408512, 13415014, 10056192, 10061132, 8347392, 8351551, 4995328, 4997670, 16776960, 16777087, 13421568, 13421670, 10000384, 10000460, 8355584, 8355647, 5000192, 5000230, 12582656, 14679935, 10079232, 11717734, 7510016, 8755276, 6258432, 7307071, 3755008, 4344870, 8388352, 12582783, 6736896, 10079334, 5019648, 7510092, 4161280, 6258495, 2509824, 3755046, 4194048, 10485631, 3394560, 8375398, 2529280, 6264908, 2064128, 5209919, 1264640, 3099686, 65280, 8388479, 52224, 6736998, 38912, 5019724, 32512, 4161343, 19456, 2509862, 65343, 8388511, 52275, 6737023, 38950, 5019743, 32543, 4161359, 19475, 2509871, 65407, 8388543, 52326, 6737049, 38988, 5019762, 32575, 4161375, 19494, 2509881, 65471, 8388575, 52377, 6737074, 39026, 5019781, 32607, 4161391, 19513, 2509890, 65535, 8388607, 52428, 6737100, 39064, 5019800, 32639, 4161407, 19532, 2509900, 49151, 8380415, 39372, 6730444, 29336, 5014936, 24447, 4157311, 14668, 2507340, 32767, 8372223, 26316, 6724044, 19608, 5010072, 16255, 4153215, 9804, 2505036, 16383, 8364031, 13260, 6717388, 9880, 5005208, 8063, 4149119, 4940, 2502476, 255, 8355839, 204, 6710988, 152, 5000344, 127, 4145023, 76, 2500172, 4129023, 10452991, 3342540, 8349388, 2490520, 6245528, 2031743, 5193599, 1245260, 3089996, 8323327, 12550143, 6684876, 10053324, 4980888, 7490712, 4128895, 6242175, 2490444, 3745356, 12517631, 14647295, 10027212, 11691724, 7471256, 8735896, 6226047, 7290751, 3735628, 4335180, 16711935, 16744447, 13369548, 13395660, 9961624, 9981080, 8323199, 8339327, 4980812, 4990540, 16711871, 16744415, 13369497, 13395634, 9961586, 9981061, 8323167, 8339311, 4980793, 4990530, 16711807, 16744383, 13369446, 13395609, 9961548, 9981042, 8323135, 8339295, 4980774, 4990521, 16711743, 16744351, 13369395, 13395583, 9961510, 9981023, 8323103, 8339279, 4980755, 4990511, 3355443, 5987163, 8684676, 11382189, 14079702, 16777215];
const WHITE = 0xe6e9ef; // ACI 7 / Vordergrundfarbe auf dunklem Hintergrund
function aciRgb(i) {
  i = Math.abs(i | 0);
  if (i === 7 || i === 255) return WHITE;
  return i >= 1 && i <= 255 ? ACI[i] : WHITE;
}
// sehr dunkle Farben auf dem dunklen Hintergrund aufhellen
function visible(rgb) {
  const r = (rgb >> 16) & 255, g = (rgb >> 8) & 255, b = rgb & 255;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (lum >= 60) return rgb;
  return WHITE;
}

// ---------------------------------------------------------------------------
// Zeichnung aufbauen
// ---------------------------------------------------------------------------
const UNIT_TO_MM = { 1: 25.4, 2: 304.8, 3: 1609344, 4: 1, 5: 10, 6: 1000, 7: 1e6, 8: 25.4e-6, 9: 0.0254, 10: 914.4, 13: 1e-3, 14: 100, 15: 10000 };
const UNIT_NAME = { 0: 'ohne Einheit', 1: 'Zoll', 2: 'Fuß', 4: 'mm', 5: 'cm', 6: 'm', 7: 'km', 9: 'mil', 10: 'Yard', 13: 'µm', 14: 'dm' };

function buildDrawing(db, fileName) {
  const layerInfo = new Map();
  for (const l of (db.tables && db.tables.LAYER && db.tables.LAYER.entries) || []) {
    const rgb = typeof l.color === 'number' && l.color > 0 && l.color <= 0xffffff && (l.colorIndex == null || l.colorIndex === 256) ? l.color : aciRgb(l.colorIndex);
    layerInfo.set(l.name, { color: visible(rgb), off: !!l.off || (l.colorIndex | 0) < 0, frozen: !!l.frozen });
  }
  const blocks = new Map();
  for (const b of (db.tables && db.tables.BLOCK_RECORD && db.tables.BLOCK_RECORD.entries) || []) blocks.set(b.name, b);
  const findBlock = (nm) => blocks.get(nm) || [...blocks.values()].find((b) => b.name && b.name.toUpperCase() === String(nm).toUpperCase());

  const ins = db.header ? num(db.header.INSUNITS, 0) : 0;
  const unitScale = UNIT_TO_MM[ins] || 1;

  const layers = new Map();
  const stats = { entities: 0, skipped: {}, texts: 0 };
  const getLayer = (name) => {
    let L = layers.get(name);
    if (!L) {
      const inf = layerInfo.get(name) || { color: WHITE, off: false, frozen: false };
      L = { name, color: inf.color, hidden: inf.off || inf.frozen, pos: [], col: [], verts: [], segs: [], fill: [], fillCol: [], hatches: [], texts: [], count: 0 };
      layers.set(name, L);
    }
    return L;
  };

  const ctx = { getLayer, layerInfo, findBlock, stats, depth: 0, stack: new Set() };
  const root = scale(unitScale, unitScale, unitScale);

  // Modellbereich; leer -> Papierbereich
  const ms = [...blocks.values()].find((b) => (b.name || '').toUpperCase() === '*MODEL_SPACE');
  let ents = ms && ms.entities && ms.entities.length ? ms.entities : (db.entities || []).filter((e) => !e.isInPaperSpace);
  let space = 'Modellbereich';
  renderEntities(ents, root, null, null, ctx);
  let drawn = [...layers.values()].reduce((s, L) => s + L.count, 0);
  if (!drawn) {
    const ps = [...blocks.values()].find((b) => (b.name || '').toUpperCase() === '*PAPER_SPACE');
    ents = ps && ps.entities && ps.entities.length ? ps.entities : (db.entities || []).filter((e) => e.isInPaperSpace);
    if (ents.length) { space = 'Papierbereich'; renderEntities(ents, root, null, null, ctx); }
    drawn = [...layers.values()].reduce((s, L) => s + L.count, 0);
  }
  if (!drawn) {
    const sk = Object.keys(stats.skipped);
    const solid = sk.some((k) => /3DSOLID|REGION|BODY|SURFACE/.test(k));
    throw new Error(solid
      ? 'Die Datei enthält nur 3D-Volumenkörper (ACIS) – diese können nicht angezeigt werden. Bitte als STEP exportieren.'
      : 'Keine darstellbaren Elemente gefunden.');
  }

  // Ausgabe je Layer
  const out = [];
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const grow = (x, y, z) => {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  };
  for (const L of [...layers.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'))) {
    if (!L.count) continue;
    const mergedPos = Float32Array.from(L.verts);
    const segVerts = Uint32Array.from(L.segs);
    const segPos = new Float32Array(segVerts.length * 3);
    for (let i = 0; i < segVerts.length; i++) segPos.set(mergedPos.subarray(3 * segVerts[i], 3 * segVerts[i] + 3), 3 * i);
    const lb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    const g = (x, y, z) => {
      if (x < lb[0]) lb[0] = x; if (y < lb[1]) lb[1] = y; if (z < lb[2]) lb[2] = z;
      if (x > lb[3]) lb[3] = x; if (y > lb[4]) lb[4] = y; if (z > lb[5]) lb[5] = z;
    };
    for (let i = 0; i < mergedPos.length; i += 3) g(mergedPos[i], mergedPos[i + 1], mergedPos[i + 2]);
    for (let i = 0; i < L.fill.length; i += 3) g(L.fill[i], L.fill[i + 1], L.fill[i + 2]);
    for (const h of L.hatches) for (const loop of h.loops) for (const p of loop) { const w = apply(h.m, p[0], p[1], 0); g(w[0], w[1], w[2]); }
    for (const t of L.texts) g(t.p[0], t.p[1], t.p[2]);
    if (lb[0] <= lb[3]) { grow(lb[0], lb[1], lb[2]); grow(lb[3], lb[4], lb[5]); }
    out.push({
      name: L.name, color: L.color, hidden: L.hidden, count: L.count,
      mergedPos, segVerts, segPos, segCol: Float32Array.from(L.col),
      fillPos: L.fill.length ? Float32Array.from(L.fill) : null, fillCol: L.fill.length ? Float32Array.from(L.fillCol) : null,
      hatches: L.hatches, texts: L.texts, bbox: lb,
    });
  }
  if (!(minX <= maxX)) { minX = minY = minZ = 0; maxX = maxY = maxZ = 1; }
  // Ausreißer (z. B. weit entfernte Hilfspunkte) nicht korrigieren – die Zeichnung bleibt wie im CAD.
  return {
    layers: out,
    bbox: [minX, minY, minZ, maxX, maxY, maxZ],
    units: UNIT_NAME[ins] || ('Einheit ' + ins),
    unitScale,
    space,
    entities: stats.entities,
    skipped: stats.skipped,
    texts: stats.texts,
    fileName,
  };
}

// Farbe eines Elements (BYLAYER / BYBLOCK / ACI / RGB)
function entityColor(e, layerName, blockColor, ctx) {
  if (typeof e.color === 'number' && e.color >= 0 && e.color <= 0xffffff && e.colorIndex !== 0 && e.colorIndex !== 256) return visible(e.color);
  const ci = e.colorIndex;
  if (ci === 0) return blockColor != null ? blockColor : WHITE;           // BYBLOCK
  if (ci == null || ci === 256 || ci < 0) {                              // BYLAYER
    const inf = ctx.layerInfo.get(layerName);
    return inf ? inf.color : WHITE;
  }
  return visible(aciRgb(ci));
}

function renderEntities(list, M, parentLayer, blockColor, ctx) {
  for (const e of list || []) {
    try { renderEntity(e, M, parentLayer, blockColor, ctx); }
    catch (err) { ctx.stats.skipped['Fehler ' + e.type] = (ctx.stats.skipped['Fehler ' + e.type] || 0) + 1; }
  }
}

// Sehnenfehler-gesteuerte Unterteilung: mind. 8 Segmente je Bogen, max. 5° je Segment
function arcSteps(sweep) { return Math.max(8, Math.ceil(Math.abs(sweep) / (5 * Math.PI / 180))); }

function renderEntity(e, M, parentLayer, blockColor, ctx) {
  if (!e || e.isVisible === false) return;
  const layerName = (e.layer === '0' || !e.layer) && parentLayer ? parentLayer : (e.layer || '0');
  const L = ctx.getLayer(layerName);
  const color = entityColor(e, layerName, blockColor, ctx);
  const rgb = [((color >> 16) & 255) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255];

  // Primitive mit eigenen Knoten (Ketten enden an Elementgrenzen -> sauberer Eck-/Kreisfang)
  const prim = (pts, closed = false) => {
    if (pts.length < 2) return;
    const base = L.verts.length / 3;
    for (const p of pts) L.verts.push(p[0], p[1], p[2]);
    const n = pts.length;
    for (let i = 0; i < n - 1; i++) { L.segs.push(base + i, base + i + 1); L.col.push(...rgb, ...rgb); }
    if (closed && n > 2) { L.segs.push(base + n - 1, base); L.col.push(...rgb, ...rgb); }
    L.count++;
  };
  const tri = (a, b, c) => { L.fill.push(...a, ...b, ...c); for (let k = 0; k < 3; k++) L.fillCol.push(...rgb, 1); };

  ctx.stats.entities++;
  switch (e.type) {
    case 'LINE': {
      const a = pt(e.startPoint), b = pt(e.endPoint);
      prim([apply(M, ...a), apply(M, ...b)]);
      break;
    }
    case 'CIRCLE': case 'ARC': {
      const W = mul(M, ocs(e.extrusionDirection));
      const c = pt(e.center), r = num(e.radius);
      if (!(r > 0)) break;
      let a0 = 0, a1 = Math.PI * 2;
      const full = e.type === 'CIRCLE';
      if (!full) { a0 = num(e.startAngle); a1 = num(e.endAngle); while (a1 <= a0) a1 += Math.PI * 2; }
      const n = arcSteps(a1 - a0);
      const pts = [];
      for (let i = 0; i < (full ? n : n + 1); i++) {
        const a = a0 + (a1 - a0) * i / n;
        pts.push(apply(W, c[0] + r * Math.cos(a), c[1] + r * Math.sin(a), c[2]));
      }
      prim(pts, full);
      break;
    }
    case 'ELLIPSE': {
      const c = pt(e.center), mj = pt(e.majorAxisEndPoint);
      const ratio = num(e.axisRatio, 1);
      const nrm = e.extrusionDirection ? pt(e.extrusionDirection) : [0, 0, 1];
      // Nebenachse = N × Hauptachse * Verhältnis
      const mn = [(nrm[1] * mj[2] - nrm[2] * mj[1]) * ratio, (nrm[2] * mj[0] - nrm[0] * mj[2]) * ratio, (nrm[0] * mj[1] - nrm[1] * mj[0]) * ratio];
      let t0 = num(e.startAngle, 0), t1 = num(e.endAngle, Math.PI * 2);
      while (t1 <= t0) t1 += Math.PI * 2;
      const full = Math.abs(t1 - t0 - Math.PI * 2) < 1e-9;
      const n = Math.max(16, Math.ceil(Math.abs(t1 - t0) / (4 * Math.PI / 180)));
      const pts = [];
      for (let i = 0; i < (full ? n : n + 1); i++) {
        const t = t0 + (t1 - t0) * i / n, ct = Math.cos(t), st = Math.sin(t);
        pts.push(apply(M, c[0] + mj[0] * ct + mn[0] * st, c[1] + mj[1] * ct + mn[1] * st, c[2] + mj[2] * ct + mn[2] * st));
      }
      prim(pts, full);
      break;
    }
    case 'LWPOLYLINE': {
      const W = mul(M, ocs(e.extrusionDirection));
      const z = num(e.elevation);
      const vs = (e.vertices || []).map((v) => ({ x: num(v.x), y: num(v.y), z, bulge: num(v.bulge) }));
      polyWithBulges(vs, !!(e.flag & 512), W, prim);
      break;
    }
    case 'POLYLINE2D': case 'POLYLINE3D': {
      const flag = num(e.flag);
      const vsAll = e.vertices || [];
      if (flag & 64) { // Polyface-Netz: Kanten der Flächen
        const pts = vsAll.filter((v) => (v.flag & 64) || ((v.flag & 128) && v.polyfaceIndex0 === undefined));
        for (const f of vsAll) {
          if (f.polyfaceIndex0 === undefined) continue;
          const idx = [f.polyfaceIndex0, f.polyfaceIndex1, f.polyfaceIndex2, f.polyfaceIndex3].filter((x) => x);
          for (let k = 0; k < idx.length; k++) {
            const i0 = idx[k], i1 = idx[(k + 1) % idx.length];
            if (i0 < 0) continue; // unsichtbare Kante
            const a = pts[Math.abs(i0) - 1], b = pts[Math.abs(i1) - 1];
            if (a && b) prim([apply(M, num(a.x), num(a.y), num(a.z)), apply(M, num(b.x), num(b.y), num(b.z))]);
          }
        }
        break;
      }
      const is3d = e.type === 'POLYLINE3D' || (flag & 8);
      const W = is3d ? M : mul(M, ocs(e.extrusionDirection));
      const z = num(e.elevation);
      // Spline-Rahmenpunkte (16) überspringen, wenn Kurvenpunkte (8) vorhanden sind
      const hasFit = vsAll.some((v) => v.flag & 8);
      const vs = vsAll.filter((v) => !(hasFit && (v.flag & 16))).map((v) => ({ x: num(v.x), y: num(v.y), z: is3d ? num(v.z) : (num(v.z) || z), bulge: is3d ? 0 : num(v.bulge) }));
      polyWithBulges(vs, !!(flag & 1), W, prim);
      break;
    }
    case 'SPLINE': {
      const pts = splinePoints(e);
      if (pts.length >= 2) prim(pts.map((p) => apply(M, p[0], p[1], p[2])), !!(e.flag & 1) && pts.length > 2 && dist3(pts[0], pts[pts.length - 1]) > 1e-9);
      break;
    }
    case 'LEADER': {
      const pts = (e.vertices || []).map((v) => apply(M, num(v.x), num(v.y), num(v.z)));
      if (pts.length >= 2) prim(pts);
      break;
    }
    case 'SOLID': case 'TRACE': {
      const W = mul(M, ocs(e.extrusionDirection));
      const c1 = pt(e.corner1), c2 = pt(e.corner2), c3 = pt(e.corner3), c4 = e.corner4 ? pt(e.corner4) : c3;
      const z = num(e.elevation, c1[2]);
      const P = [c1, c2, c3, c4].map((c) => apply(W, c[0], c[1], c[2] || z));
      tri(P[0], P[1], P[2]);
      if (dist3(P[2], P[3]) > 1e-12) tri(P[1], P[3], P[2]);
      L.count++;
      break;
    }
    case '3DFACE': {
      const P = [e.corner1, e.corner2, e.corner3, e.corner4 || e.corner3].map((c) => apply(M, ...pt(c)));
      const fl = num(e.flag);
      for (let k = 0; k < 4; k++) {
        if (fl & (1 << k)) continue;
        const a = P[k], b = P[(k + 1) % 4];
        if (dist3(a, b) > 1e-12) prim([a, b]);
      }
      break;
    }
    case 'HATCH': {
      const W = mul(M, ocs(e.extrusionDirection));
      const loops = [];
      for (const path of e.boundaryPaths || []) {
        const loop = hatchLoop(path);
        if (loop.length >= 3) loops.push(loop);
      }
      if (!loops.length) break;
      const solid = e.solidFill === 1 || /^SOLID$/i.test(e.patternName || '');
      L.hatches.push({ m: W, loops, rgba: [...rgb, solid ? 1 : 0.16] });
      L.count++;
      break;
    }
    case 'TEXT': case 'ATTRIB': case 'ATTDEF': {
      if (e.type === 'ATTDEF') break; // Attributdefinitionen nur im Blockeditor sichtbar
      if (e.type === 'ATTRIB' && (num(e.flags) & 1)) break; // unsichtbares Attribut
      const tb = e.type === 'TEXT' ? e : (e.text && typeof e.text === 'object' ? e.text : e);
      if (e.type === 'ATTRIB' && e.mtext && e.mtext.text && (num(e.mtextFlag) & 2)) { addMText({ ...e.mtext, extrusionDirection: tb.extrusionDirection }, M, L, rgb, ctx); break; }
      addText(tb, M, L, rgb, ctx);
      break;
    }
    case 'MTEXT':
      addMText(e, M, L, rgb, ctx);
      break;
    case 'INSERT': {
      const blk = ctx.findBlock(e.name);
      if (!blk || ctx.depth > 16 || ctx.stack.has(blk.name)) break;
      const bp = pt(blk.basePoint);
      const ip = pt(e.insertionPoint);
      const sx = num(e.xScale, 1) || 1, sy = num(e.yScale, 1) || 1, sz = num(e.zScale, 1) || 1;
      const rows = Math.max(1, Math.min(1000, num(e.rowCount, 1) | 0)), cols = Math.max(1, Math.min(1000, num(e.columnCount, 1) | 0));
      const O = mul(M, ocs(e.extrusionDirection));
      ctx.depth++; ctx.stack.add(blk.name);
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const T = mul(O, mul(translate(...ip), mul(rotZ(num(e.rotation)), mul(translate(c * num(e.columnSpacing), r * num(e.rowSpacing), 0), mul(scale(sx, sy, sz), translate(-bp[0], -bp[1], -bp[2]))))));
        renderEntities(blk.entities, T, layerName, color, ctx);
      }
      ctx.stack.delete(blk.name); ctx.depth--;
      // Attribute liegen bereits in Welt-/OCS-Koordinaten der Einfügung
      for (const a of e.attribs || []) renderEntity(a, M, layerName, color, ctx);
      break;
    }
    case 'DIMENSION': {
      const blk = e.name && ctx.findBlock(e.name);
      if (!blk || ctx.depth > 16 || ctx.stack.has(blk.name)) { ctx.stats.skipped.DIMENSION = (ctx.stats.skipped.DIMENSION || 0) + 1; break; }
      ctx.depth++; ctx.stack.add(blk.name);
      renderEntities(blk.entities, M, layerName, color, ctx);
      ctx.stack.delete(blk.name); ctx.depth--;
      break;
    }
    case 'POINT': case 'VIEWPORT': case 'XLINE': case 'RAY': case 'WIPEOUT': case 'IMAGE': case 'SEQEND': case 'VERTEX':
      ctx.stats.entities--; // bewusst nicht dargestellt
      break;
    default:
      ctx.stats.entities--;
      ctx.stats.skipped[e.type] = (ctx.stats.skipped[e.type] || 0) + 1;
  }
}

const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// Polylinie mit Ausbuchtungen (bulge): jedes gerade Stück und jeder Bogen ein eigenes Primitiv
function polyWithBulges(vs, closed, W, prim) {
  const n = vs.length;
  if (n < 2) return;
  const segCount = closed ? n : n - 1;
  for (let i = 0; i < segCount; i++) {
    const a = vs[i], b = vs[(i + 1) % n];
    if (Math.abs(a.bulge) > 1e-9) prim(bulgeArc(a, b).map((p) => apply(W, p[0], p[1], p[2])));
    else {
      const pa = apply(W, a.x, a.y, a.z), pb = apply(W, b.x, b.y, b.z);
      if (dist3(pa, pb) > 1e-12) prim([pa, pb]);
    }
  }
}

function bulgeArc(a, b) {
  const theta = 4 * Math.atan(a.bulge);
  const dx = b.x - a.x, dy = b.y - a.y;
  const chord = Math.hypot(dx, dy);
  if (!(chord > 0)) return [[a.x, a.y, a.z], [b.x, b.y, b.z]];
  const r = chord / (2 * Math.sin(theta / 2));
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  const h = r * Math.cos(theta / 2); // signiert über r
  const cx = mx - (dy / chord) * h, cy = my + (dx / chord) * h;
  const a0 = Math.atan2(a.y - cy, a.x - cx);
  const n = arcSteps(theta);
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const ang = a0 + theta * i / n;
    pts.push([cx + Math.abs(r) * Math.cos(ang), cy + Math.abs(r) * Math.sin(ang), a.z + (b.z - a.z) * i / n]);
  }
  pts[0] = [a.x, a.y, a.z]; pts[n] = [b.x, b.y, b.z];
  return pts;
}

// NURBS (de Boor) oder Fitpunkte
function splinePoints(e) {
  const cps = (e.controlPoints || []).map(pt);
  const deg = num(e.degree, 3) | 0;
  const knots = e.knots || [];
  if (cps.length >= 2 && deg >= 1 && knots.length === cps.length + deg + 1) {
    const w = e.weights && e.weights.length === cps.length ? e.weights : null;
    const lo = knots[deg], hi = knots[knots.length - 1 - deg];
    const n = Math.min(4000, Math.max(32, cps.length * 10));
    const out = [];
    for (let i = 0; i <= n; i++) out.push(deBoor(lo + (hi - lo) * i / n, deg, cps, knots, w));
    return out;
  }
  return (e.fitPoints || []).map(pt);
}

function deBoor(t, p, cps, U, w) {
  const n = cps.length - 1;
  let k = p;
  while (k < n && t >= U[k + 1]) k++;
  const d = [];
  for (let j = 0; j <= p; j++) {
    const c = cps[k - p + j], ww = w ? w[k - p + j] : 1;
    d.push([c[0] * ww, c[1] * ww, c[2] * ww, ww]);
  }
  for (let r = 1; r <= p; r++) {
    for (let j = p; j >= r; j--) {
      const i = k - p + j;
      const den = U[i + p - r + 1] - U[i];
      const a = den > 0 ? (t - U[i]) / den : 0;
      for (let q = 0; q < 4; q++) d[j][q] = (1 - a) * d[j - 1][q] + a * d[j][q];
    }
  }
  const h = d[p][3] || 1;
  return [d[p][0] / h, d[p][1] / h, d[p][2] / h];
}

// Schraffur-Randkurve als 2D-Polygon (OCS)
function hatchLoop(path) {
  const out = [];
  if (path.vertices) {
    const vs = path.vertices.map((v) => ({ x: num(v.x), y: num(v.y), z: 0, bulge: num(v.bulge) }));
    const n = vs.length;
    for (let i = 0; i < n; i++) {
      const a = vs[i], b = vs[(i + 1) % n];
      if (Math.abs(a.bulge) > 1e-9 && (i < n - 1 || path.isClosed !== false)) {
        const arc = bulgeArc(a, b);
        for (let k = 0; k < arc.length - 1; k++) out.push([arc[k][0], arc[k][1]]);
      } else out.push([a.x, a.y]);
    }
    return out;
  }
  for (const ed of path.edges || []) {
    if (ed.type === 1) out.push([num(ed.start && ed.start.x), num(ed.start && ed.start.y)]);
    else if (ed.type === 2) {
      const c = ed.center || {}, r = num(ed.radius);
      let s = num(ed.startAngle), t = num(ed.endAngle);
      const ccw = ed.isCCW !== false;
      if (!ccw) { s = -s; t = -t; }
      let sweep = t - s;
      if (ccw) { while (sweep <= 0) sweep += Math.PI * 2; } else { while (sweep >= 0) sweep -= Math.PI * 2; }
      const n = arcSteps(sweep);
      for (let i = 0; i < n; i++) { const a = s + sweep * i / n; out.push([num(c.x) + r * Math.cos(a), num(c.y) + r * Math.sin(a)]); }
    } else if (ed.type === 3) {
      const c = ed.center || {}, mj = ed.end || {}, ratio = num(ed.lengthOfMinorAxis, 1);
      const mjx = num(mj.x), mjy = num(mj.y);
      let s = num(ed.startAngle), t = num(ed.endAngle);
      const ccw = ed.isCCW !== false;
      if (!ccw) { s = -s; t = -t; }
      let sweep = t - s;
      if (ccw) { while (sweep <= 0) sweep += Math.PI * 2; } else { while (sweep >= 0) sweep -= Math.PI * 2; }
      const n = Math.max(16, Math.ceil(Math.abs(sweep) / (4 * Math.PI / 180)));
      for (let i = 0; i < n; i++) {
        const a = s + sweep * i / n, ca = Math.cos(a), sa = Math.sin(a);
        out.push([num(c.x) + mjx * ca - mjy * ratio * sa, num(c.y) + mjy * ca + mjx * ratio * sa]);
      }
    } else if (ed.type === 4) {
      const cps = (ed.controlPoints || []).map((p) => [num(p.x), num(p.y), 0]);
      const w = (ed.controlPoints || []).some((p) => p.weight) ? ed.controlPoints.map((p) => num(p.weight, 1)) : null;
      const sp = splinePoints({ controlPoints: cps.map((p) => ({ x: p[0], y: p[1], z: 0 })), degree: ed.degree, knots: ed.knots, weights: w, fitPoints: ed.fitDatum });
      for (let i = 0; i < sp.length - 1; i++) out.push([sp[i][0], sp[i][1]]);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Texte
// ---------------------------------------------------------------------------
function cleanText(s) {
  return String(s || '')
    .replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±').replace(/%%%/g, '%').replace(/%%[uUoO]/g, '')
    .replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function cleanMText(s) {
  s = cleanText(s);
  // Stapel \S1^2; -> 1/2
  s = s.replace(/\\S([^;^#/]*)[\^#/]([^;]*);/g, (_, a, b) => (b ? a + '/' + b : a));
  return s
    .replace(/\\P/g, '\n').replace(/\\X/g, '\n')
    .replace(/\\[LlOoKk]/g, '')
    .replace(/\\[Ff][^;]*;/g, '')
    .replace(/\\[HhWwTtQqAaCc][^;\\]*;/g, '')
    .replace(/\\p[^;]*;/g, '')
    .replace(/\\~/g, '\u00A0')
    .replace(/\\\\/g, '\u0001').replace(/\\\{/g, '\u0002').replace(/\\\}/g, '\u0003')
    .replace(/[{}]/g, '')
    .replace(/\u0001/g, '\\').replace(/\u0002/g, '{').replace(/\u0003/g, '}');
}

function addText(e, M, L, rgb, ctx) {
  const s = cleanText(e.text);
  if (!s.trim()) return;
  const h = num(e.textHeight, 2.5);
  if (!(h > 0)) return;
  const W = mul(M, ocs(e.extrusionDirection));
  const z = num(e.elevation);
  const ha = num(e.halign), va = num(e.valign);
  let p = pt(e.startPoint); p[2] = p[2] || z;
  let rot = num(e.rotation);
  let fitWidth = 0;
  if (ha !== 0 || va !== 0) {
    const q = pt(e.endPoint); q[2] = q[2] || z;
    if ((ha === 3 || ha === 5) && va === 0) { // ausgerichtet / eingepasst zwischen zwei Punkten
      rot = Math.atan2(q[1] - p[1], q[0] - p[0]);
      fitWidth = Math.hypot(q[0] - p[0], q[1] - p[1]);
    } else p = q;
  }
  const fl = num(e.generationFlag);
  const wf = num(e.xScale, 1) || 1;
  const xd = applyDir(W, Math.cos(rot) * h * wf * (fl & 2 ? -1 : 1), Math.sin(rot) * h * wf * (fl & 2 ? -1 : 1), 0);
  const yd = applyDir(W, -Math.sin(rot) * h * (fl & 4 ? -1 : 1), Math.cos(rot) * h * (fl & 4 ? -1 : 1), 0);
  const hAlign = ha === 1 || ha === 4 ? 'center' : ha === 2 ? 'right' : 'left';
  const vAlign = ha === 4 ? 'middle' : va === 1 ? 'bottom' : va === 2 ? 'middle' : va === 3 ? 'top' : 'baseline';
  L.texts.push({ lines: [s], p: apply(W, p[0], p[1], p[2]), xd, yd, h: hAlign, v: vAlign, c: rgb, fit: fitWidth > 0 ? fitWidth / (h * wf) : 0 });
  L.count++; ctx.stats.texts++;
}

function addMText(e, M, L, rgb, ctx) {
  const txt = cleanMText(e.text);
  const lines = txt.split('\n');
  if (!lines.some((l) => l.trim())) return;
  const h = num(e.textHeight, 2.5);
  if (!(h > 0)) return;
  const p = pt(e.insertionPoint);
  // Richtung: x-Achse in WCS (oder Rotation im OCS)
  let dx, dy;
  const dir = e.direction && (num(e.direction.x) || num(e.direction.y) || num(e.direction.z)) ? pt(e.direction) : null;
  const n = e.extrusionDirection ? pt(e.extrusionDirection) : [0, 0, 1];
  if (dir) {
    const l = Math.hypot(...dir); dx = dir.map((v) => v / l);
  } else {
    const r = num(e.rotation);
    dx = applyDir(ocs(e.extrusionDirection), Math.cos(r), Math.sin(r), 0);
  }
  dy = [n[1] * dx[2] - n[2] * dx[1], n[2] * dx[0] - n[0] * dx[2], n[0] * dx[1] - n[1] * dx[0]];
  const dl = Math.hypot(...dy) || 1; dy = dy.map((v) => v / dl);
  const xd = applyDir(M, dx[0] * h, dx[1] * h, dx[2] * h);
  const yd = applyDir(M, dy[0] * h, dy[1] * h, dy[2] * h);
  const ap = num(e.attachmentPoint, 1) || 1;
  const col = (ap - 1) % 3, row = Math.floor((ap - 1) / 3);
  L.texts.push({
    lines, p: apply(M, p[0], p[1], p[2]), xd, yd,
    h: ['left', 'center', 'right'][col], v: ['top', 'middle', 'bottom'][row] || 'top',
    c: rgb, wrap: num(e.rectWidth) > 0 ? num(e.rectWidth) / h : 0, ls: num(e.lineSpacing, 1) || 1, multi: true,
  });
  L.count++; ctx.stats.texts++;
}
