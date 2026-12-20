/* Web-Worker: liest STEP/IGES/BREP mit OpenCascade (occt-import-js, WASM) sowie STL (eigener Parser)
 * und bereitet die Geometrie auf:
 * - Dreiecksnetz (Position, Normale, Index)
 * - Farben je B-Rep-Fläche
 * - Dreieck -> B-Rep-Fläche Zuordnung
 * - CAD-Kanten (Grenzen zwischen B-Rep-Flächen) als Liniensegmente inkl. Topologie für Kantenfang/Kreiserkennung
 * - Oberfläche, Volumen, Bounding-Box
 */
importScripts('../vendor/occt-import-js.js');

let occtPromise = null;
function getOcct() {
  if (!occtPromise) {
    occtPromise = occtimportjs({
      locateFile: (p) => new URL('../vendor/' + p, self.location.href).href,
    });
  }
  return occtPromise;
}

const QUALITY = {
  low:    { linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.003,  angularDeflection: 0.5 },
  normal: { linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.0008, angularDeflection: 0.3 },
  high:   { linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.0002, angularDeflection: 0.12 },
};

const DEFAULT_COLOR = [0.72, 0.75, 0.80];

function progress(id, text) { postMessage({ id, type: 'progress', text }); }

self.onmessage = async (ev) => {
  const { id, url, buffer, name, quality } = ev.data;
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
    if (ext === 'stl') return importStl(id, bytes, name);
    progress(id, 'Starte OpenCascade …');
    const occt = await getOcct();
    progress(id, 'Tesselliere B-Rep …');
    const params = { linearUnit: 'millimeter', ...(QUALITY[quality] || QUALITY.normal) };
    const t0 = performance.now();
    let result;
    if (ext === 'igs' || ext === 'iges') result = occt.ReadIgesFile(bytes, params);
    else if (ext === 'brep' || ext === 'brp') result = occt.ReadBrepFile(bytes, params);
    else result = occt.ReadStepFile(bytes, params);
    bytes = null;
    if (!result || !result.success) throw new Error('Datei konnte nicht gelesen werden – kein gültiges STEP/IGES?');
    if (!result.meshes || result.meshes.length === 0) throw new Error('Datei enthält keine Volumen-/Flächengeometrie.');
    const tImport = performance.now() - t0;

    progress(id, 'Berechne Kanten …');
    // Teilenamen aus dem Baum ableiten (Mesh-Namen sind oft leer)
    const meshNodeNames = {};
    (function walk(node, path) {
      if (!node) return;
      const nm = node.name || '';
      for (const mi of node.meshes || []) if (!meshNodeNames[mi]) meshNodeNames[mi] = nm || path;
      for (const c of node.children || []) walk(c, nm || path);
    })(result.root, '');

    const meshes = [];
    const transfer = [];
    result.meshes.forEach((m, i) => {
      const pm = processMesh(m);
      pm.name = m.name || meshNodeNames[i] || ('Körper ' + (i + 1));
      meshes.push(pm);
      for (const k of ['position', 'normal', 'index', 'color', 'triFace', 'vmap', 'mergedPos', 'segVerts', 'segPos', 'triEdge'])
        if (pm[k]) transfer.push(pm[k].buffer);
    });
    postMessage({ id, type: 'done', meshes, rootName: (result.root && result.root.name) || '', tImport }, transfer);
  } catch (e) {
    postMessage({ id, type: 'error', message: String((e && e.message) || e) });
  }
};

function processMesh(m) {
  const position = Float32Array.from(m.attributes.position.array);
  const vCount = position.length / 3;
  const index = m.index ? Uint32Array.from(m.index.array) : Uint32Array.from({ length: vCount }, (_, i) => i);
  const triCount = index.length / 3;
  let normal = m.attributes.normal ? Float32Array.from(m.attributes.normal.array) : null;
  if (normal && normal.length !== position.length) normal = null;

  // --- Flächen-Zuordnung & Farben
  const triFace = new Int32Array(triCount).fill(-1);
  const faces = [];
  const color = new Float32Array(vCount * 3);
  const base = m.color || null;
  let hasColor = !!base;
  const bc = base || DEFAULT_COLOR;
  for (let v = 0; v < vCount; v++) { color[3 * v] = bc[0]; color[3 * v + 1] = bc[1]; color[3 * v + 2] = bc[2]; }
  (m.brep_faces || []).forEach((f, fi) => {
    faces.push({ first: f.first, last: f.last });
    for (let t = f.first; t <= f.last && t < triCount; t++) triFace[t] = fi;
    if (f.color) {
      hasColor = true;
      for (let t = f.first; t <= f.last && t < triCount; t++)
        for (let k = 0; k < 3; k++) { const v = index[3 * t + k]; color[3 * v] = f.color[0]; color[3 * v + 1] = f.color[1]; color[3 * v + 2] = f.color[2]; }
    }
  });

  // --- Bounding Box
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < position.length; i += 3) {
    const x = position[i], y = position[i + 1], z = position[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const diag = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) || 1;

  // --- Vertices zusammenführen (occt liefert pro Fläche eigene Vertices)
  const q = diag * 1e-6;
  const keyMap = new Map();
  const vmap = new Uint32Array(vCount);
  const merged = [];
  for (let v = 0; v < vCount; v++) {
    const key = Math.round(position[3 * v] / q) + ',' + Math.round(position[3 * v + 1] / q) + ',' + Math.round(position[3 * v + 2] / q);
    let id = keyMap.get(key);
    if (id === undefined) { id = merged.length / 3; keyMap.set(key, id); merged.push(position[3 * v], position[3 * v + 1], position[3 * v + 2]); }
    vmap[v] = id;
  }
  const mergedCount = merged.length / 3;
  const mergedPos = Float32Array.from(merged);

  // --- Dreiecksnormalen, Fläche, Volumen
  const triN = new Float32Array(triCount * 3);
  let area = 0, volume = 0;
  for (let t = 0; t < triCount; t++) {
    const a = index[3 * t] * 3, b = index[3 * t + 1] * 3, c = index[3 * t + 2] * 3;
    const ax = position[a], ay = position[a + 1], az = position[a + 2];
    const ux = position[b] - ax, uy = position[b + 1] - ay, uz = position[b + 2] - az;
    const vx = position[c] - ax, vy = position[c + 1] - ay, vz = position[c + 2] - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    area += len / 2;
    if (len > 0) { triN[3 * t] = nx / len; triN[3 * t + 1] = ny / len; triN[3 * t + 2] = nz / len; }
    // signiertes Tetraeder-Volumen
    volume += (ax * (position[b + 1] * position[c + 2] - position[b + 2] * position[c + 1])
             - ay * (position[b] * position[c + 2] - position[b + 2] * position[c])
             + az * (position[b] * position[c + 1] - position[b + 1] * position[c])) / 6;
  }

  // --- Kanten-Topologie
  const maxE = triCount * 3;
  const eA = new Uint32Array(maxE), eB = new Uint32Array(maxE), eT1 = new Int32Array(maxE), eT2 = new Int32Array(maxE), eN = new Uint16Array(maxE);
  const edgeOfTri = new Int32Array(triCount * 3).fill(-1);
  const edgeMap = new Map();
  let eCount = 0;
  for (let t = 0; t < triCount; t++) {
    for (let k = 0; k < 3; k++) {
      const a = vmap[index[3 * t + k]], b = vmap[index[3 * t + (k + 1) % 3]];
      if (a === b) continue;
      const lo = a < b ? a : b, hi = a < b ? b : a;
      const key = lo * mergedCount + hi;
      let e = edgeMap.get(key);
      if (e === undefined) {
        e = eCount++; edgeMap.set(key, e);
        eA[e] = lo; eB[e] = hi; eT1[e] = t; eT2[e] = -1; eN[e] = 1;
      } else {
        if (eN[e] < 65535) eN[e]++;
        if (eT2[e] === -1) eT2[e] = t;
      }
      edgeOfTri[3 * t + k] = e;
    }
  }
  const cosSharp = Math.cos(35 * Math.PI / 180);
  const segOfEdge = new Int32Array(eCount).fill(-1);
  let sCount = 0;
  for (let e = 0; e < eCount; e++) {
    let feature = false;
    if (eN[e] === 1) feature = true;
    else {
      const t1 = eT1[e], t2 = eT2[e];
      if (triFace[t1] !== triFace[t2]) feature = true;
      else {
        const d = triN[3 * t1] * triN[3 * t2] + triN[3 * t1 + 1] * triN[3 * t2 + 1] + triN[3 * t1 + 2] * triN[3 * t2 + 2];
        if (d < cosSharp) feature = true;
      }
    }
    if (feature) segOfEdge[e] = sCount++;
  }
  const segVerts = new Uint32Array(sCount * 2);
  const segPos = new Float32Array(sCount * 6);
  for (let e = 0; e < eCount; e++) {
    const s = segOfEdge[e];
    if (s < 0) continue;
    segVerts[2 * s] = eA[e]; segVerts[2 * s + 1] = eB[e];
    segPos.set(mergedPos.subarray(3 * eA[e], 3 * eA[e] + 3), 6 * s);
    segPos.set(mergedPos.subarray(3 * eB[e], 3 * eB[e] + 3), 6 * s + 3);
  }
  const triEdge = new Int32Array(triCount * 3);
  for (let i = 0; i < triCount * 3; i++) triEdge[i] = edgeOfTri[i] >= 0 ? segOfEdge[edgeOfTri[i]] : -1;

  return {
    position, normal, index, color, hasColor, faces, triFace, vmap, mergedPos, segVerts, segPos, triEdge,
    area, volume, bbox: [minX, minY, minZ, maxX, maxY, maxZ], triCount,
  };
}

// ---------------------------------------------------------------------------
// STL: Binär oder ASCII. Ein STL ist nur eine Dreiecksuppe ohne Flächen-Info,
// deshalb werden hier "Pseudo-B-Rep-Flächen" (Ebenen, Zylinder, Freiform) segmentiert,
// damit Kanten, Fang und Flächenmessungen wie bei STEP funktionieren.
// ---------------------------------------------------------------------------
function importStl(id, bytes, name) {
  progress(id, 'Lese STL …');
  const t0 = performance.now();
  const { tris, solidName } = parseStl(bytes);
  bytes = null;
  const triCount = tris.length / 9;
  if (!triCount) throw new Error('STL enthält keine Dreiecke.');
  progress(id, `Analysiere ${triCount.toLocaleString('de-DE')} Dreiecke …`);
  const m = segmentStl(tris);
  const tImport = performance.now() - t0;
  progress(id, 'Berechne Kanten …');
  const pm = processMesh(m);
  pm.name = solidName || name.replace(/\.stl$/i, '');
  const transfer = [];
  for (const k of ['position', 'normal', 'index', 'color', 'triFace', 'vmap', 'mergedPos', 'segVerts', 'segPos', 'triEdge'])
    if (pm[k]) transfer.push(pm[k].buffer);
  postMessage({ id, type: 'done', meshes: [pm], rootName: pm.name, tImport, format: 'stl' }, transfer);
}

function parseStl(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Binär: 80 Byte Header + uint32 Anzahl + 50 Byte je Dreieck. Manche Exporter schreiben "solid"
  // auch in den Binär-Header, daher zuerst über die Dateigröße prüfen.
  if (bytes.byteLength >= 84) {
    const n = dv.getUint32(80, true);
    if (84 + n * 50 === bytes.byteLength || (n > 0 && 84 + n * 50 <= bytes.byteLength && !looksAscii(bytes))) {
      const tris = new Float32Array(n * 9);
      for (let t = 0; t < n; t++) {
        const o = 84 + t * 50 + 12; // Normale überspringen (wird neu berechnet)
        for (let k = 0; k < 9; k++) tris[t * 9 + k] = dv.getFloat32(o + k * 4, true);
      }
      return { tris: dropDegenerate(tris), solidName: '' };
    }
  }
  const text = new TextDecoder('latin1').decode(bytes);
  const nameMatch = /^\s*solid[ \t]+([^\r\n]*)/.exec(text);
  const re = /vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)/g;
  const vals = [];
  let mm;
  while ((mm = re.exec(text))) vals.push(+mm[1], +mm[2], +mm[3]);
  if (!vals.length) throw new Error('Keine gültige STL-Datei (weder Binär noch ASCII erkannt).');
  const usable = vals.length - (vals.length % 9);
  return { tris: dropDegenerate(Float32Array.from(vals.slice(0, usable))), solidName: nameMatch ? nameMatch[1].trim() : '' };
}

function looksAscii(bytes) {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(512, bytes.byteLength)));
  return /^\s*solid/.test(head) && /facet|endsolid/.test(head);
}

function dropDegenerate(tris) {
  const out = new Float32Array(tris.length);
  let o = 0;
  for (let i = 0; i < tris.length; i += 9) {
    const ux = tris[i + 3] - tris[i], uy = tris[i + 4] - tris[i + 1], uz = tris[i + 5] - tris[i + 2];
    const vx = tris[i + 6] - tris[i], vy = tris[i + 7] - tris[i + 1], vz = tris[i + 8] - tris[i + 2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    if (!(cx * cx + cy * cy + cz * cz > 0)) continue;
    for (let k = 0; k < 9; k++) out[o + k] = tris[i + k];
    o += 9;
  }
  return o === tris.length ? out : out.slice(0, o);
}

// Dreiecke in Flächen-Regionen zerlegen und so umsortieren, dass jede Region ein zusammenhängender
// Dreiecksbereich ist (wie brep_faces von occt-import-js). Liefert ein occt-ähnliches Mesh-Objekt.
function segmentStl(tris) {
  const T = tris.length / 9;
  // --- Knoten verschmelzen (STL-Koordinaten sind pro Ecke exakt wiederholt)
  const f32 = new Float32Array(3);
  const u32 = new Uint32Array(f32.buffer);
  const keyMap = new Map();
  const tv = new Uint32Array(T * 3);
  const vpos = [];
  for (let i = 0; i < T * 3; i++) {
    f32[0] = tris[3 * i] + 0; f32[1] = tris[3 * i + 1] + 0; f32[2] = tris[3 * i + 2] + 0; // +0 normalisiert -0
    const key = u32[0] + ',' + u32[1] + ',' + u32[2];
    let v = keyMap.get(key);
    if (v === undefined) { v = vpos.length / 3; keyMap.set(key, v); vpos.push(f32[0], f32[1], f32[2]); }
    tv[i] = v;
  }
  keyMap.clear();
  const V = vpos.length / 3;

  // --- Dreiecksnormalen und -flächen
  const tn = new Float32Array(T * 3), ta = new Float32Array(T);
  let totalArea = 0;
  for (let t = 0; t < T; t++) {
    const o = 9 * t;
    const ux = tris[o + 3] - tris[o], uy = tris[o + 4] - tris[o + 1], uz = tris[o + 5] - tris[o + 2];
    const vx = tris[o + 6] - tris[o], vy = tris[o + 7] - tris[o + 1], vz = tris[o + 8] - tris[o + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    tn[3 * t] = nx / l; tn[3 * t + 1] = ny / l; tn[3 * t + 2] = nz / l;
    ta[t] = l / 2; totalArea += l / 2;
  }

  // --- Nachbarschaft über Kanten (nur manifolde Kanten mit genau 2 Dreiecken verbinden)
  const edgeMap = new Map();
  const nb = new Int32Array(T * 3).fill(-1);
  for (let t = 0; t < T; t++) {
    for (let k = 0; k < 3; k++) {
      const a = tv[3 * t + k], b = tv[3 * t + (k + 1) % 3];
      if (a === b) continue;
      const key = a < b ? a * V + b : b * V + a;
      const e = edgeMap.get(key);
      if (e === undefined) edgeMap.set(key, 3 * t + k);
      else if (e >= 0) { const t2 = (e / 3) | 0; nb[3 * t + k] = t2; nb[e] = t; edgeMap.set(key, -1); }
      else { /* nicht-manifold: dritte Fläche an derselben Kante – nicht verbinden */ }
    }
  }
  edgeMap.clear();
  const dotN = (a, b) => tn[3 * a] * tn[3 * b] + tn[3 * a + 1] * tn[3 * b + 1] + tn[3 * a + 2] * tn[3 * b + 2];

  // --- 1) Patches: durch scharfe Kanten (> 30°) getrennt
  const cosSharp = Math.cos(30 * Math.PI / 180);
  const patch = new Int32Array(T).fill(-1);
  const stack = [];
  let nPatch = 0;
  for (let s = 0; s < T; s++) {
    if (patch[s] >= 0) continue;
    patch[s] = nPatch; stack.push(s);
    while (stack.length) {
      const t = stack.pop();
      for (let k = 0; k < 3; k++) {
        const u = nb[3 * t + k];
        if (u >= 0 && patch[u] < 0 && dotN(t, u) >= cosSharp) { patch[u] = nPatch; stack.push(u); }
      }
    }
    nPatch++;
  }
  // Dreiecke je Patch
  const pStart = new Uint32Array(nPatch + 1);
  for (let t = 0; t < T; t++) pStart[patch[t] + 1]++;
  for (let p = 0; p < nPatch; p++) pStart[p + 1] += pStart[p];
  const pFill = pStart.slice(0, nPatch);
  const pTris = new Uint32Array(T);
  for (let t = 0; t < T; t++) pTris[pFill[patch[t]]++] = t;

  // --- 2) Je Patch: eben? zylindrisch? sonst ebene Teilbereiche herauslösen, Rest = Freiform
  const region = new Int32Array(T).fill(-1);
  let nRegion = 0;
  const cosPlane = Math.cos(0.5 * Math.PI / 180);
  for (let p = 0; p < nPatch; p++) {
    const list = pTris.subarray(pStart[p], pStart[p + 1]);
    let area = 0, sx = 0, sy = 0, sz = 0;
    const M = [0, 0, 0, 0, 0, 0];
    for (const t of list) {
      const a = ta[t], x = tn[3 * t], y = tn[3 * t + 1], z = tn[3 * t + 2];
      area += a; sx += a * x; sy += a * y; sz += a * z;
      M[0] += a * x * x; M[1] += a * y * y; M[2] += a * z * z; M[3] += a * x * y; M[4] += a * x * z; M[5] += a * y * z;
    }
    const sl = Math.hypot(sx, sy, sz) || 1;
    const ax = sx / sl, ay = sy / sl, az = sz / sl;
    let planar = true;
    for (const t of list) if (tn[3 * t] * ax + tn[3 * t + 1] * ay + tn[3 * t + 2] * az < cosPlane) { planar = false; break; }
    if (planar || list.length < 3 || isCylinderPatch(list, M, tn)) {
      for (const t of list) region[t] = nRegion;
      nRegion++;
      continue;
    }
    // ebene Teilbereiche (Flutfüllung mit enger Normalentoleranz zum Startdreieck)
    const minArea = Math.max(area * 0.03, totalArea * 1e-5);
    const tmp = [];
    for (const s of list) {
      if (region[s] >= 0) continue;
      tmp.length = 0; tmp.push(s); region[s] = -2;
      let rArea = 0;
      for (let i = 0; i < tmp.length; i++) {
        const t = tmp[i]; rArea += ta[t];
        for (let k = 0; k < 3; k++) {
          const u = nb[3 * t + k];
          if (u >= 0 && region[u] === -1 && patch[u] === p && dotN(s, u) >= cosPlane && dotN(t, u) >= cosPlane) { region[u] = -2; tmp.push(u); }
        }
      }
      if (rArea >= minArea && tmp.length >= 2) { for (const t of tmp) region[t] = nRegion; nRegion++; }
      else for (const t of tmp) region[t] = -3; // vorläufig: gehört zur Freiform
    }
    // Rest: zusammenhängende Freiform-/Zylinderbereiche
    for (const s of list) {
      if (region[s] !== -3) continue;
      region[s] = nRegion; stack.push(s);
      while (stack.length) {
        const t = stack.pop();
        for (let k = 0; k < 3; k++) {
          const u = nb[3 * t + k];
          if (u >= 0 && region[u] === -3) { region[u] = nRegion; stack.push(u); }
        }
      }
      nRegion++;
    }
  }

  // --- 3) Nach Region sortieren, Knoten je Region teilen (glatte Normalen innerhalb einer Region)
  const rCount = new Uint32Array(nRegion + 1);
  for (let t = 0; t < T; t++) rCount[region[t] + 1]++;
  for (let r = 0; r < nRegion; r++) rCount[r + 1] += rCount[r];
  const rFill = rCount.slice(0, nRegion);
  const order = new Uint32Array(T);
  for (let t = 0; t < T; t++) order[rFill[region[t]]++] = t;

  const index = new Uint32Array(T * 3);
  const local = new Map();
  const outPos = [], outNrm = [];
  const faces = [];
  for (let r = 0; r < nRegion; r++) {
    local.clear();
    const first = rCount[r], last = rCount[r + 1] - 1;
    for (let i = first; i <= last; i++) {
      const t = order[i];
      for (let k = 0; k < 3; k++) {
        const gv = tv[3 * t + k];
        let lv = local.get(gv);
        if (lv === undefined) {
          lv = outPos.length / 3; local.set(gv, lv);
          outPos.push(vpos[3 * gv], vpos[3 * gv + 1], vpos[3 * gv + 2]); outNrm.push(0, 0, 0);
        }
        index[3 * i + k] = lv;
        const a = ta[t];
        outNrm[3 * lv] += tn[3 * t] * a; outNrm[3 * lv + 1] += tn[3 * t + 1] * a; outNrm[3 * lv + 2] += tn[3 * t + 2] * a;
      }
    }
    faces.push({ first, last });
  }
  const normal = Float32Array.from(outNrm);
  for (let i = 0; i < normal.length; i += 3) {
    const l = Math.hypot(normal[i], normal[i + 1], normal[i + 2]) || 1;
    normal[i] /= l; normal[i + 1] /= l; normal[i + 2] /= l;
  }
  return {
    attributes: { position: { array: Float32Array.from(outPos) }, normal: { array: normal } },
    index: { array: index },
    brep_faces: faces,
    color: null,
  };
}

// Zylinder-/Kegelmantel ohne Unterbrechung? (alle Normalen ⟂ einer gemeinsamen Achse)
function isCylinderPatch(list, M, tn) {
  const { values, vectors } = eigenSym3Plain(M);
  let iMin = 0;
  for (let i = 1; i < 3; i++) if (values[i] < values[iMin]) iMin = i;
  const tot = values[0] + values[1] + values[2];
  if (!(tot > 0) || values[iMin] / tot > 1e-4) return false;
  const [x, y, z] = vectors[iMin];
  for (const t of list) if (Math.abs(tn[3 * t] * x + tn[3 * t + 1] * y + tn[3 * t + 2] * z) > 0.01) return false;
  return true;
}

function eigenSym3Plain(m) {
  const A = [[m[0], m[3], m[4]], [m[3], m[1], m[5]], [m[4], m[5], m[2]]];
  const Vm = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 50; sweep++) {
    if (Math.abs(A[0][1]) + Math.abs(A[0][2]) + Math.abs(A[1][2]) < 1e-14) break;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(A[p][q]) < 1e-18) continue;
      const theta = (A[q][q] - A[p][p]) / (2 * A[p][q]);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) { const a = A[k][p], b = A[k][q]; A[k][p] = c * a - s * b; A[k][q] = s * a + c * b; }
      for (let k = 0; k < 3; k++) { const a = A[p][k], b = A[q][k]; A[p][k] = c * a - s * b; A[q][k] = s * a + c * b; }
      for (let k = 0; k < 3; k++) { const a = Vm[k][p], b = Vm[k][q]; Vm[k][p] = c * a - s * b; Vm[k][q] = s * a + c * b; }
    }
  }
  return { values: [A[0][0], A[1][1], A[2][2]], vectors: [0, 1, 2].map((i) => [Vm[0][i], Vm[1][i], Vm[2][i]]) };
}
