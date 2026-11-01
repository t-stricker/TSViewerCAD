/* Web-Worker: liest STEP/IGES/BREP mit OpenCascade (occt-import-js, WASM) und bereitet die Geometrie auf:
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
    progress(id, 'Starte OpenCascade …');
    const occt = await getOcct();
    progress(id, 'Tesselliere B-Rep …');
    const ext = (name.split('.').pop() || '').toLowerCase();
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
