import * as THREE from 'three';
import { computeBoundsTree, disposeBoundsTree, acceleratedRaycast, MeshBVH, LineSegmentsBVH } from 'three-mesh-bvh';
import { GlyphAtlas, buildTextMeshes } from './text.js';

THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;
THREE.LineSegments.prototype.raycast = acceleratedRaycast;

export const PALETTE = ['#4d8dff', '#ff9f43', '#3ccf74', '#e85ce8', '#ffd84d', '#4dd9e8', '#ff6b6b', '#a98cff'];
const NEUTRAL = new THREE.Color(0.72, 0.75, 0.80);

// ---------------------------------------------------------------------------
// Lade-Queue: ein Worker je Format-Familie (OpenCascade für STEP/IGES/BREP/STL, LibreDWG für DWG/DXF)
// ---------------------------------------------------------------------------
export const DRAWING_EXT = /\.(dwg|dxf)$/i;
export const SUPPORTED_EXT = /\.(stp|step|igs|iges|brep|brp|stl|dwg|dxf)$/i;

export class Loader {
  constructor() {
    this.workers = {};
    this.jobs = new Map();
    this.nextId = 1;
  }

  _ensureWorker(kind) {
    if (this.workers[kind]) return this.workers[kind];
    const w = kind === 'dwg'
      ? new Worker(new URL('./dwg-worker.js', import.meta.url), { type: 'module' })
      : new Worker(new URL('./occt-worker.js', import.meta.url));
    w.onmessage = (ev) => {
      const msg = ev.data, job = this.jobs.get(msg.id);
      if (!job) return;
      if (msg.type === 'progress') job.onProgress && job.onProgress(msg.text);
      else if (msg.type === 'done') { this.jobs.delete(msg.id); job.resolve(msg); }
      else if (msg.type === 'error') { this.jobs.delete(msg.id); job.reject(new Error(msg.message)); }
    };
    w.onerror = (e) => {
      const err = new Error('Import-Worker abgestürzt: ' + (e.message || 'unbekannter Fehler') + ' (Datei evtl. zu groß?)');
      for (const [id, j] of this.jobs) if (j.kind === kind) { j.reject(err); this.jobs.delete(id); }
      w.terminate(); delete this.workers[kind];
    };
    this.workers[kind] = w;
    return w;
  }

  load({ url, buffer, name, quality }, onProgress) {
    const kind = DRAWING_EXT.test(name) ? 'dwg' : 'occt';
    const w = this._ensureWorker(kind);
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.jobs.set(id, { resolve, reject, onProgress, kind });
      w.postMessage({ id, url, buffer, name, quality }, buffer ? [buffer] : []);
    });
  }
}

// ---------------------------------------------------------------------------
// Ein Bauteil (= ein Mesh aus der STEP-Datei)
// ---------------------------------------------------------------------------
export class Part {
  constructor(model, d, materials) {
    this.model = model;
    this.name = d.name;
    this.d = d;
    this.visible = true;
    this._adj = null;
    this._chainCache = new Map();
    this._faceCache = new Map();
    if (d.kind === 'layer') { this._initDrawing(d, materials); return; }
    this.isDrawing = false;

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(d.position, 3));
    if (d.normal) g.setAttribute('normal', new THREE.BufferAttribute(d.normal, 3));
    else g.computeVertexNormals();
    this.origColor = d.color;
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(d.color), 3));
    g.setIndex(new THREE.BufferAttribute(d.index, 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    try { g.computeBoundsTree({ type: MeshBVH, indirect: true }); } catch (e) { console.warn('BVH', e); }
    this.geometry = g;

    this.mesh = new THREE.Mesh(g, materials.front);
    this.mesh.userData.part = this;
    this.back = new THREE.Mesh(g, materials.back);
    this.back.userData.part = this; this.back.userData.isBack = true;

    const eg = new THREE.BufferGeometry();
    eg.setAttribute('position', new THREE.BufferAttribute(d.segPos, 3));
    eg.computeBoundingSphere();
    try { if (d.segPos.length) eg.computeBoundsTree({ type: LineSegmentsBVH, indirect: true }); } catch (e) { console.warn('Edge-BVH', e); }
    this.edges = new THREE.LineSegments(eg, materials.edges);
    this.edges.userData.part = this;
    this.edges.renderOrder = 1;

    this.group = new THREE.Group();
    this.group.add(this.mesh, this.back, this.edges);
    this.pickTargets = [this.mesh, this.back];
  }

  // Layer einer 2D-Zeichnung: Linien (mit Topologie für den Fang), Füllflächen, Texte
  _initDrawing(d, materials) {
    this.isDrawing = true;
    const eg = new THREE.BufferGeometry();
    eg.setAttribute('position', new THREE.BufferAttribute(d.segPos, 3));
    eg.setAttribute('color', new THREE.BufferAttribute(d.segCol, 3));
    eg.computeBoundingBox(); eg.computeBoundingSphere();
    try { if (d.segPos.length) eg.computeBoundsTree({ type: LineSegmentsBVH, indirect: true }); } catch (e) { console.warn('Edge-BVH', e); }
    this.edges = new THREE.LineSegments(eg, materials.edges);
    this.edges.userData.part = this;
    this.edges.renderOrder = 1;

    // Füllflächen: SOLID/TRACE + Schraffuren (hier trianguliert)
    const fp = d.fillPos ? Array.from(d.fillPos) : [];
    const fc = d.fillCol ? Array.from(d.fillCol) : [];
    for (const h of d.hatches || []) triangulateHatch(h, fp, fc);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(fp, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(fc, 4));
    g.computeBoundingBox(); g.computeBoundingSphere();
    this.geometry = g;
    this.fillTris = fp.length / 9;
    this.mesh = new THREE.Mesh(g, materials.fill);
    this.mesh.userData.part = this;
    this.mesh.renderOrder = 0;
    this.back = this.mesh;

    this.texts = d.texts && d.texts.length ? buildTextMeshes(d.texts, materials.atlas, materials.clipPlanes) : [];
    for (const t of this.texts) t.userData.part = this;

    this.group = new THREE.Group();
    this.group.add(this.mesh, this.edges, ...this.texts);
    this.pickTargets = [];
    this.setVisible(!d.hidden);
  }

  setVisible(v) { this.visible = v; this.group.visible = v; }

  // Adjazenz Knoten -> Segmente (CSR)
  adjacency() {
    if (this._adj) return this._adj;
    const sv = this.d.segVerts, nV = this.d.mergedPos.length / 3;
    const start = new Uint32Array(nV + 1);
    for (let i = 0; i < sv.length; i++) start[sv[i] + 1]++;
    for (let i = 0; i < nV; i++) start[i + 1] += start[i];
    const fill = start.slice(0, nV);
    const list = new Uint32Array(sv.length);
    for (let s = 0; s < sv.length / 2; s++) { list[fill[sv[2 * s]]++] = s; list[fill[sv[2 * s + 1]]++] = s; }
    this._adj = { start, list };
    return this._adj;
  }

  vpos(i, target = new THREE.Vector3()) {
    const p = this.d.mergedPos;
    return target.set(p[3 * i], p[3 * i + 1], p[3 * i + 2]);
  }

  // Kantenzug (zusammenhängende Segmente ohne Verzweigung/scharfen Knick) um ein Segment herum
  chain(seg) {
    if (this._chainCache.has(seg)) return this._chainCache.get(seg);
    const { start, list } = this.adjacency();
    const sv = this.d.segVerts;
    const cosKink = Math.cos(40 * Math.PI / 180);
    const visited = new Set([seg]);
    const walk = (fromV, viaSeg) => {
      const out = [];
      let v = fromV, s = viaSeg;
      for (let guard = 0; guard < 20000; guard++) {
        // Fortsetzung = einziges Nachbarsegment ohne scharfen Knick
        // (auch an Knoten mit Grad > 2, z. B. wenn ein Zylinder in zwei Halbschalen geteilt ist)
        const prev = sv[2 * s] === v ? sv[2 * s + 1] : sv[2 * s];
        const d1 = this.vpos(v).sub(this.vpos(prev)).normalize();
        let ns = -1, nv = -1, cands = 0;
        for (let j = start[v]; j < start[v + 1]; j++) {
          const cs = list[j];
          if (cs === s) continue;
          const cv = sv[2 * cs] === v ? sv[2 * cs + 1] : sv[2 * cs];
          const d2 = this.vpos(cv).sub(this.vpos(v)).normalize();
          if (d1.dot(d2) >= cosKink) { cands++; ns = cs; nv = cv; }
        }
        if (cands !== 1) break;
        if (visited.has(ns)) { out.closed = true; break; }
        visited.add(ns);
        out.push(nv);
        v = nv; s = ns;
      }
      return out;
    };
    const a = sv[2 * seg], b = sv[2 * seg + 1];
    const fwd = walk(b, seg);
    let verts;
    let closed = !!fwd.closed;
    if (closed) verts = [a, b, ...fwd];
    else {
      const bwd = walk(a, seg);
      closed = !!bwd.closed;
      verts = [...bwd.reverse(), a, b, ...fwd];
    }
    const res = { verts, closed, segs: [...visited] };
    for (const s of visited) this._chainCache.set(s, res);
    return res;
  }

  // Geometrie-Analyse einer B-Rep-Fläche (Ebene / Zylinder / Freiform)
  faceInfo(fi) {
    if (fi == null || fi < 0 || !this.d.faces || !this.d.faces[fi]) return null;
    if (this._faceCache.has(fi)) return this._faceCache.get(fi);
    const f = this.d.faces[fi];
    const pos = this.d.position, idx = this.d.index;
    const n = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    const ab = new THREE.Vector3(), ac = new THREE.Vector3();
    const sumN = new THREE.Vector3();
    let area = 0;
    const normals = [];
    const centroid = new THREE.Vector3();
    const M = [0, 0, 0, 0, 0, 0]; // Σ n nᵀ (xx, yy, zz, xy, xz, yz), flächengewichtet
    for (let t = f.first; t <= f.last; t++) {
      a.fromArray(pos, 3 * idx[3 * t]); b.fromArray(pos, 3 * idx[3 * t + 1]); c.fromArray(pos, 3 * idx[3 * t + 2]);
      ab.subVectors(b, a); ac.subVectors(c, a);
      n.crossVectors(ab, ac);
      const ar = n.length() / 2;
      if (ar <= 0) continue;
      n.normalize();
      area += ar;
      sumN.addScaledVector(n, ar);
      centroid.addScaledVector(a.add(b).add(c).multiplyScalar(1 / 3), ar);
      normals.push(n.x, n.y, n.z, ar);
      M[0] += ar * n.x * n.x; M[1] += ar * n.y * n.y; M[2] += ar * n.z * n.z;
      M[3] += ar * n.x * n.y; M[4] += ar * n.x * n.z; M[5] += ar * n.y * n.z;
    }
    if (area > 0) centroid.multiplyScalar(1 / area);
    const info = { index: fi, area, centroid, type: 'freeform', triCount: f.last - f.first + 1 };
    const avg = sumN.clone().normalize();
    let planar = true;
    for (let i = 0; i < normals.length; i += 4) {
      if (normals[i] * avg.x + normals[i + 1] * avg.y + normals[i + 2] * avg.z < 0.99995) { planar = false; break; }
    }
    if (planar && area > 0) {
      info.type = 'plane'; info.normal = avg; info.point = centroid.clone();
    } else {
      // Zylinder: alle Normalen ⟂ Achse -> Achse = Eigenvektor zum kleinsten Eigenwert von Σ n nᵀ
      const { vectors, values } = eigenSym3(M);
      const order = [0, 1, 2].sort((i, j) => values[i] - values[j]);
      const axis = vectors[order[0]].normalize();
      const tot = values[0] + values[1] + values[2];
      if (values[order[0]] / tot < 1e-4) {
        let maxDev = 0;
        for (let i = 0; i < normals.length; i += 4) maxDev = Math.max(maxDev, Math.abs(normals[i] * axis.x + normals[i + 1] * axis.y + normals[i + 2] * axis.z));
        if (maxDev < 0.01) {
          // Punkte in Ebene ⟂ Achse projizieren, Kreis fitten
          const u = new THREE.Vector3().copy(Math.abs(axis.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).cross(axis).normalize();
          const v = axis.clone().cross(u);
          const pts = [];
          const seen = new Set();
          for (let t = f.first; t <= f.last; t++) for (let k = 0; k < 3; k++) {
            const vi = idx[3 * t + k];
            if (seen.has(vi)) continue; seen.add(vi);
            a.fromArray(pos, 3 * vi);
            pts.push([a.dot(u), a.dot(v), a.dot(axis)]);
          }
          const fit = fitCircle2D(pts);
          if (fit && fit.r > 0) {
            let resid = 0;
            for (const p of pts) resid = Math.max(resid, Math.abs(Math.hypot(p[0] - fit.cx, p[1] - fit.cy) - fit.r));
            if (resid < Math.max(fit.r * 5e-3, 1e-3)) {
              let hmin = Infinity, hmax = -Infinity;
              for (const p of pts) { hmin = Math.min(hmin, p[2]); hmax = Math.max(hmax, p[2]); }
              const center = u.clone().multiplyScalar(fit.cx).addScaledVector(v, fit.cy).addScaledVector(axis, (hmin + hmax) / 2);
              // Innen (Bohrung) oder außen (Welle)? -> Normalenrichtung relativ zur Achse
              const tri0 = normals.length ? new THREE.Vector3(normals[0], normals[1], normals[2]) : null;
              a.fromArray(pos, 3 * idx[3 * f.first]);
              const radial = a.clone().sub(center); radial.addScaledVector(axis, -radial.dot(axis));
              const inner = tri0 ? tri0.dot(radial) < 0 : false;
              Object.assign(info, { type: 'cylinder', axis, center, radius: fit.r, length: hmax - hmin, inner });
            }
          }
        }
      }
    }
    this._faceCache.set(fi, info);
    return info;
  }
}

// ---------------------------------------------------------------------------
// Ein Modell (= eine Datei)
// ---------------------------------------------------------------------------
let modelCounter = 0;
export class Model {
  constructor(name, data, viewer) {
    this.id = ++modelCounter;
    this.name = name;
    this.viewer = viewer;
    this.visible = true;
    this.opacity = 1;
    this.offset = new THREE.Vector3();
    this.manualOffset = new THREE.Vector3();
    this.colorOverride = null;
    this.compareColor = PALETTE[(this.id - 1) % PALETTE.length];
    this.display = 'shaded-edges';
    this.deviationActive = false;
    this.format = data.format || '';
    if (data.drawing) { this._initDrawing(data.drawing, viewer); return; }
    this.kind = 'solid';
    this.hasOwnColors = data.meshes.some((m) => m.hasColor);

    this.materials = {
      front: new THREE.MeshStandardMaterial({
        vertexColors: true, metalness: 0.08, roughness: 0.55, side: THREE.FrontSide,
        polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, clippingPlanes: viewer.clipPlanes,
      }),
      back: new THREE.MeshBasicMaterial({ color: 0x6b7180, side: THREE.BackSide, clippingPlanes: viewer.clipPlanes, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }),
      edges: new THREE.LineBasicMaterial({ color: 0x15181d, transparent: true, opacity: 0.85, clippingPlanes: viewer.clipPlanes }),
    };

    this.group = new THREE.Group();
    this.group.name = name;
    this.parts = data.meshes.map((d) => new Part(this, d, this.materials));
    for (const p of this.parts) this.group.add(p.group);

    // Kennzahlen
    const bb = new THREE.Box3();
    let area = 0, volume = 0, faces = 0, tris = 0;
    for (const p of this.parts) {
      const b = p.d.bbox;
      bb.union(new THREE.Box3(new THREE.Vector3(b[0], b[1], b[2]), new THREE.Vector3(b[3], b[4], b[5])));
      area += p.d.area; volume += Math.abs(p.d.volume); faces += p.d.faces.length; tris += p.d.triCount;
    }
    this.bbox = bb;
    this.stats = { area, volume, faces, tris, parts: this.parts.length, size: bb.getSize(new THREE.Vector3()) };
    this.applyAppearance();
  }

  // 2D-Zeichnung (DWG/DXF): jedes Layer wird ein "Teil"
  _initDrawing(dr, viewer) {
    this.kind = 'drawing';
    this.hasOwnColors = true;
    this.drawing = { units: dr.units, unitScale: dr.unitScale, space: dr.space, entities: dr.entities, texts: dr.texts, skipped: dr.skipped };
    const atlas = new GlyphAtlas();
    this.materials = {
      fill: new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, clippingPlanes: viewer.clipPlanes, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 }),
      edges: new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 1, clippingPlanes: viewer.clipPlanes }),
    };
    this.atlas = atlas;
    const mats = { ...this.materials, atlas, clipPlanes: viewer.clipPlanes };
    this.group = new THREE.Group();
    this.group.name = this.name;
    this.parts = dr.layers.map((L) => new Part(this, { ...L, kind: 'layer' }, mats));
    for (const p of this.parts) this.group.add(p.group);
    const b = dr.bbox;
    this.bbox = new THREE.Box3(new THREE.Vector3(b[0], b[1], b[2]), new THREE.Vector3(b[3], b[4], b[5]));
    let tris = 0, elements = 0;
    for (const p of this.parts) { tris += p.fillTris; elements += p.d.count; }
    this.stats = { area: 0, volume: 0, faces: 0, tris, parts: this.parts.length, elements, size: this.bbox.getSize(new THREE.Vector3()) };
    this.applyAppearance();
  }

  get isDrawing() { return this.kind === 'drawing'; }

  get color() { return this.colorOverride || this.compareColor; }

  setVisible(v) { this.visible = v; this.group.visible = v; }

  setOffset(v) {
    this.offset.copy(v);
    this.group.position.copy(this.offset).add(this.manualOffset);
    this.group.updateMatrixWorld(true);
  }

  worldBox() {
    return this.bbox.clone().translate(this.group.position);
  }

  // Farbe/Transparenz/Darstellung anwenden
  applyAppearance({ compareColors = false, display = this.display } = {}) {
    this.display = display;
    const m = this.materials;
    if (this.isDrawing) {
      const override = compareColors || this.colorOverride;
      m.edges.vertexColors = !override; m.edges.color.set(override ? this.color : 0xffffff);
      m.edges.opacity = this.opacity;
      m.fill.opacity = this.opacity;
      for (const p of this.parts) for (const t of p.texts) {
        t.material.vertexColors = !override; t.material.color.set(override ? this.color : 0xffffff);
        t.material.opacity = this.opacity; t.material.needsUpdate = true;
      }
      m.edges.needsUpdate = true; m.fill.needsUpdate = true;
      this.viewer.requestRender();
      return;
    }
    const useOverride = !this.deviationActive && (compareColors || this.colorOverride || !this.hasOwnColors);
    if (this.deviationActive) {
      m.front.vertexColors = true; m.front.color.set(0xffffff);
    } else if (useOverride) {
      m.front.vertexColors = false;
      m.front.color.set(compareColors || this.colorOverride ? this.color : NEUTRAL);
    } else {
      m.front.vertexColors = true; m.front.color.set(0xffffff);
    }
    const xray = display === 'xray';
    const wire = display === 'wire';
    const op = xray ? Math.min(this.opacity, 0.22) : this.opacity;
    m.front.transparent = op < 1; m.front.opacity = op; m.front.depthWrite = op >= 1;
    m.back.transparent = op < 1; m.back.opacity = op; m.back.depthWrite = op >= 1;
    m.front.visible = !wire; m.back.visible = !wire && !xray;
    m.edges.visible = display !== 'shaded';
    m.edges.color.set(wire || xray ? (compareColors || this.colorOverride ? this.color : 0xd0d6e0) : 0x15181d);
    m.edges.opacity = wire || xray ? 0.95 : (op < 1 ? 0.35 : 0.85);
    m.front.needsUpdate = true; m.back.needsUpdate = true; m.edges.needsUpdate = true;
    this.viewer.requestRender();
  }

  setSectionCap(on) {
    if (this.isDrawing) return;
    this.materials.back.color.set(on ? 0xd9534a : 0x6b7180);
  }

  // Zusammengeführte Geometrie (für Abweichungsanalyse), lokale Koordinaten
  mergedGeometry() {
    if (this.isDrawing) throw new Error('Die Abweichungsanalyse ist nur für 3D-Modelle möglich.');
    if (this._merged) return this._merged;
    let nPos = 0, nIdx = 0;
    for (const p of this.parts) { nPos += p.d.position.length; nIdx += p.d.index.length; }
    const pos = new Float32Array(nPos), idx = new Uint32Array(nIdx);
    let po = 0, io = 0;
    for (const p of this.parts) {
      pos.set(p.d.position, po);
      const base = po / 3;
      for (let i = 0; i < p.d.index.length; i++) idx[io + i] = p.d.index[i] + base;
      po += p.d.position.length; io += p.d.index.length;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.boundsTree = new MeshBVH(g);
    this._merged = g;
    return g;
  }

  dispose() {
    for (const p of this.parts) {
      p.geometry.disposeBoundsTree && p.geometry.disposeBoundsTree();
      p.edges.geometry.disposeBoundsTree && p.edges.geometry.disposeBoundsTree();
      p.geometry.dispose(); p.edges.geometry.dispose();
      for (const t of p.texts || []) { t.geometry.dispose(); t.material.dispose(); }
    }
    this.atlas && this.atlas.dispose();
    Object.values(this.materials).forEach((m) => m.dispose());
    this._merged && this._merged.dispose();
  }
}

// ---------------------------------------------------------------------------
// Mathe-Helfer
// ---------------------------------------------------------------------------

// Eigenwerte/-vektoren einer symmetrischen 3x3-Matrix (Jacobi)
function eigenSym3(m) {
  const A = [[m[0], m[3], m[4]], [m[3], m[1], m[5]], [m[4], m[5], m[2]]];
  const V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 50; sweep++) {
    const off = Math.abs(A[0][1]) + Math.abs(A[0][2]) + Math.abs(A[1][2]);
    if (off < 1e-14) break;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(A[p][q]) < 1e-18) continue;
      const theta = (A[q][q] - A[p][p]) / (2 * A[p][q]);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) {
        const akp = A[k][p], akq = A[k][q];
        A[k][p] = c * akp - s * akq; A[k][q] = s * akp + c * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = A[p][k], aqk = A[q][k];
        A[p][k] = c * apk - s * aqk; A[q][k] = s * apk + c * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = V[k][p], vkq = V[k][q];
        V[k][p] = c * vkp - s * vkq; V[k][q] = s * vkp + c * vkq;
      }
    }
  }
  return {
    values: [A[0][0], A[1][1], A[2][2]],
    vectors: [0, 1, 2].map((i) => new THREE.Vector3(V[0][i], V[1][i], V[2][i])),
  };
}

// Algebraischer Kreis-Fit (Kåsa) in 2D
export function fitCircle2D(pts) {
  const n = pts.length;
  if (n < 3) return null;
  let mx = 0, my = 0;
  for (const p of pts) { mx += p[0]; my += p[1]; }
  mx /= n; my /= n;
  let suu = 0, suv = 0, svv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
  for (const p of pts) {
    const u = p[0] - mx, v = p[1] - my;
    suu += u * u; suv += u * v; svv += v * v;
    suuu += u * u * u; svvv += v * v * v; suvv += u * v * v; svuu += v * u * u;
  }
  const det = suu * svv - suv * suv;
  if (Math.abs(det) < 1e-18) return null;
  const r1 = 0.5 * (suuu + suvv), r2 = 0.5 * (svvv + svuu);
  const uc = (r1 * svv - r2 * suv) / det, vc = (suu * r2 - suv * r1) / det;
  const r = Math.sqrt(uc * uc + vc * vc + (suu + svv) / n);
  return { cx: uc + mx, cy: vc + my, r };
}

// Kreis durch 3 Punkte im Raum
export function circleFrom3(p1, p2, p3) {
  const a = p1.clone().sub(p3), b = p2.clone().sub(p3);
  const axb = a.clone().cross(b);
  const l2 = axb.lengthSq();
  if (l2 < 1e-20) return null;
  const t1 = b.clone().multiplyScalar(a.lengthSq()).sub(a.clone().multiplyScalar(b.lengthSq()));
  const center = p3.clone().add(t1.cross(axb).multiplyScalar(1 / (2 * l2)));
  return { center, radius: center.distanceTo(p1), normal: axb.normalize() };
}

// Kreis in einen Kantenzug fitten (Punkte liegen exakt auf der Kurve)
export function fitCircleToPoints(points, closed) {
  const n = points.length;
  if (n < 3) return null;
  const i1 = 0, i2 = Math.floor(n / 3), i3 = Math.floor(2 * n / 3);
  const c = circleFrom3(points[i1], points[Math.max(i2, 1)], points[Math.max(i3, 2)]);
  if (!c || !isFinite(c.radius)) return null;
  const tol = Math.max(c.radius * 3e-3, 2e-4);
  for (const p of points) {
    const d = p.clone().sub(c.center);
    if (Math.abs(d.dot(c.normal)) > tol) return null;
    if (Math.abs(d.length() - c.radius) > tol) return null;
  }
  // überstrichener Winkel
  let sweep = 0;
  for (let i = 1; i < n; i++) sweep += points[i - 1].clone().sub(c.center).angleTo(points[i].clone().sub(c.center));
  if (closed) sweep += points[n - 1].clone().sub(c.center).angleTo(points[0].clone().sub(c.center));
  c.sweep = sweep;
  c.full = closed && sweep > Math.PI * 1.9;
  return c;
}

// Schraffur-Konturen (2D, OCS) triangulieren und in Weltkoordinaten an die Füll-Arrays anhängen.
// Konturen/Löcher nach Verschachtelungstiefe (gerade = Kontur, ungerade = Loch).
function triangulateHatch(h, pos, col) {
  const loops = h.loops.map((l) => l.map((p) => new THREE.Vector2(p[0], p[1])));
  const area = loops.map((l) => Math.abs(THREE.ShapeUtils.area(l)));
  const inside = (pt, poly) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if ((a.y > pt.y) !== (b.y > pt.y) && pt.x < (b.x - a.x) * (pt.y - a.y) / (b.y - a.y) + a.x) c = !c;
    }
    return c;
  };
  const depth = loops.map((l, i) => loops.reduce((d, o, j) => d + (j !== i && area[j] > area[i] && inside(l[0], o) ? 1 : 0), 0));
  const m = h.m, [r, g, b, a] = h.rgba;
  loops.forEach((outer, i) => {
    if (depth[i] % 2 || area[i] <= 0) return;
    const holes = loops.filter((l, j) => depth[j] === depth[i] + 1 && area[j] < area[i] && inside(l[0], outer));
    let faces;
    try { faces = THREE.ShapeUtils.triangulateShape(outer, holes); } catch (e) { return; }
    const all = [outer, ...holes].flat();
    for (const f of faces) for (const k of f) {
      const p = all[k];
      pos.push(m[0] * p.x + m[1] * p.y + m[3], m[4] * p.x + m[5] * p.y + m[7], m[8] * p.x + m[9] * p.y + m[11]);
      col.push(r, g, b, a);
    }
  });
}
