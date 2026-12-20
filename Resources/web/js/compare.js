import * as THREE from 'three';
import { fmt } from './measure.js';

// Farbskala: innerhalb Toleranz grün, positiv (Material zu viel / außen) gelb→rot, negativ cyan→blau
export function devColor(v, tol, range, out) {
  const a = Math.abs(v);
  if (a <= tol) return out.setRGB(0.24, 0.80, 0.42);
  const t = Math.min(1, (a - tol) / Math.max(range - tol, 1e-9));
  if (v > 0) return out.setRGB(1.0, 0.85 * (1 - t) + 0.12 * t, 0.15 * (1 - t));
  return out.setRGB(0.15 * (1 - t), 0.85 * (1 - t) + 0.25 * t, 1.0);
}

export class Compare {
  constructor(app) {
    this.app = app;
    this.active = null; // { ref, cmp, values: Map(part -> Float32Array), stats }
    this.legendEl = document.getElementById('legend');
  }

  // ---------------- Kennzahlen-Tabelle
  renderTable(models, el) {
    if (models.length < 2) { el.innerHTML = ''; return; }
    const ref = models[0];
    const rows = [
      ['Länge X', (m) => m.stats.size.x, 'mm', 3],
      ['Breite Y', (m) => m.stats.size.y, 'mm', 3],
      ['Höhe Z', (m) => m.stats.size.z, 'mm', 3],
      ['Volumen', (m) => m.stats.volume / 1000, 'cm³', 3],
      ['Oberfläche', (m) => m.stats.area / 100, 'cm²', 2],
      ['Flächen', (m) => m.stats.faces, '', 0],
      ['Körper', (m) => m.stats.parts, '', 0],
    ];
    if (models.some((m) => m.isDrawing)) {
      rows.splice(3, 3, ['Elemente', (m) => m.stats.elements || 0, '', 0]);
      rows[rows.length - 1] = ['Körper / Layer', (m) => m.stats.parts, '', 0];
    }
    const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    let h = '<table><tr><th></th>' + models.map((m) => `<th title="${esc(m.name)}"><span class="dot" style="background:${m.color}"></span>${esc(m.name.replace(/\.(stp|step|igs|iges|brep|stl|dwg|dxf)$/i, ''))}</th>`).join('') + '</tr>';
    for (const [label, fn, unit, dec] of rows) {
      h += `<tr><td>${label}${unit ? ' <span class="muted">' + unit + '</span>' : ''}</td>`;
      const rv = fn(ref);
      models.forEach((m, i) => {
        const v = fn(m);
        let delta = '';
        if (i > 0) {
          const d = v - rv;
          const eps = dec === 0 ? 0.5 : Math.pow(10, -dec) / 2;
          const cls = Math.abs(d) < eps ? 'zero' : d > 0 ? 'pos' : 'neg';
          const pct = rv ? ` (${d >= 0 ? '+' : ''}${fmt(d / rv * 100, 1)}%)` : '';
          delta = `<span class="delta ${cls}">${Math.abs(d) < eps ? '= gleich' : (d > 0 ? '+' : '') + fmt(d, dec) + (dec ? pct : '')}</span>`;
        }
        h += `<td>${fmt(v, dec)}${delta}</td>`;
      });
      h += '</tr>';
    }
    h += '</table><div class="muted" style="font-size:10.5px;margin-top:4px">Δ jeweils gegenüber dem ersten Modell. Volumen aus dem Netz berechnet (≈).</div>';
    el.innerHTML = h;
  }

  // ---------------- Abweichungsanalyse
  // Feines Analyse-Netz: große Dreiecke werden gleichmäßig unterteilt, damit die Farbverteilung
  // nicht über riesige Dreiecke interpoliert wird (sonst Streifen auf ebenen Flächen).
  static subdivide(part, L, maxN = 48) {
    const pos = part.d.position, idx = part.d.index;
    const nrm = part.geometry.attributes.normal.array;
    const triCount = idx.length / 3;
    const nOf = new Uint8Array(triCount);
    let total = 0;
    const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
    for (let t = 0; t < triCount; t++) {
      A.fromArray(pos, 3 * idx[3 * t]); B.fromArray(pos, 3 * idx[3 * t + 1]); C.fromArray(pos, 3 * idx[3 * t + 2]);
      const e = Math.max(A.distanceTo(B), B.distanceTo(C), C.distanceTo(A));
      const n = Math.max(1, Math.min(maxN, Math.ceil(e / L)));
      nOf[t] = n; total += n * n;
    }
    const outP = new Float32Array(total * 9), outN = new Float32Array(total * 9);
    let o = 0;
    const NA = new THREE.Vector3(), NB = new THREE.Vector3(), NC = new THREE.Vector3();
    const P = new THREE.Vector3(), Nn = new THREE.Vector3();
    const put = (i, j, n) => {
      const u = i / n, v = j / n, w = 1 - u - v;
      P.set(0, 0, 0).addScaledVector(A, w).addScaledVector(B, u).addScaledVector(C, v);
      Nn.set(0, 0, 0).addScaledVector(NA, w).addScaledVector(NB, u).addScaledVector(NC, v).normalize();
      outP[o] = P.x; outP[o + 1] = P.y; outP[o + 2] = P.z;
      outN[o] = Nn.x; outN[o + 1] = Nn.y; outN[o + 2] = Nn.z;
      o += 3;
    };
    for (let t = 0; t < triCount; t++) {
      const ia = idx[3 * t], ib = idx[3 * t + 1], ic = idx[3 * t + 2];
      A.fromArray(pos, 3 * ia); B.fromArray(pos, 3 * ib); C.fromArray(pos, 3 * ic);
      NA.fromArray(nrm, 3 * ia); NB.fromArray(nrm, 3 * ib); NC.fromArray(nrm, 3 * ic);
      const n = nOf[t];
      for (let i = 0; i < n; i++) for (let j = 0; j < n - i; j++) {
        put(i, j, n); put(i + 1, j, n); put(i, j + 1, n);
        if (i + j + 1 < n) { put(i + 1, j, n); put(i + 1, j + 1, n); put(i, j + 1, n); }
      }
    }
    return { position: outP.subarray(0, o), normal: outN.subarray(0, o) };
  }

  async run(ref, cmp, tol, range, onProgress) {
    this.clear();
    const refGeom = ref.mergedGeometry();
    const bvh = refGeom.boundsTree;
    const refIndex = refGeom.index.array, refPos = refGeom.attributes.position.array;
    const shift = cmp.group.position.clone().sub(ref.group.position); // cmp-lokal -> ref-lokal

    // Kantenlänge so wählen, dass das Analyse-Netz ~1,5 Mio. Dreiecke nicht übersteigt
    const diag = cmp.bbox.getSize(new THREE.Vector3()).length();
    const L = Math.max(diag / 220, Math.sqrt(2 * cmp.stats.area / 1.5e6));
    const meshes = cmp.parts.map((part) => ({ part, ...Compare.subdivide(part, L) }));
    const total = meshes.reduce((s, m) => s + m.position.length / 3, 0);

    const p = new THREE.Vector3(), target = {}, a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
    let done = 0, maxPos = -Infinity, maxNeg = Infinity, sumAbs = 0, inTol = 0;
    let last = performance.now();
    const cache = new Map();
    const q = diag * 1e-7;
    for (const m of meshes) {
      const pos = m.position;
      const vals = new Float32Array(pos.length / 3);
      for (let i = 0; i < vals.length; i++) {
        const key = Math.round(pos[3 * i] / q) + ',' + Math.round(pos[3 * i + 1] / q) + ',' + Math.round(pos[3 * i + 2] / q);
        let d = cache.get(key);
        if (d === undefined) {
          p.set(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]).add(shift);
          bvh.closestPointToPoint(p, target);
          d = target.distance;
          const f = target.faceIndex;
          a.fromArray(refPos, 3 * refIndex[3 * f]); b.fromArray(refPos, 3 * refIndex[3 * f + 1]); c.fromArray(refPos, 3 * refIndex[3 * f + 2]);
          n.subVectors(b, a).cross(c.sub(a));
          if (p.sub(target.point).dot(n) < 0) d = -d;
          cache.set(key, d);
          if (d > maxPos) maxPos = d; if (d < maxNeg) maxNeg = d;
          sumAbs += Math.abs(d); if (Math.abs(d) <= tol) inTol++;
        }
        vals[i] = d;
        done++;
        if ((done & 4095) === 0 && performance.now() - last > 30) {
          onProgress && onProgress(done / total);
          await new Promise((r) => setTimeout(r, 0));
          last = performance.now();
        }
      }
      m.vals = vals;
    }
    const samples = cache.size;
    cache.clear();

    // Analyse-Netze anzeigen, Original-Flächen des Vergleichsmodells ausblenden
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true, metalness: 0.05, roughness: 0.6, clippingPlanes: this.app.viewer.clipPlanes,
      // vor der (deckungsgleichen) halbtransparenten Referenz zeichnen
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    });
    for (const m of meshes) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(m.position, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(m.normal, 3));
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(m.position.length), 3));
      m.mesh = new THREE.Mesh(g, mat);
      m.mesh.raycast = () => {};
      m.part.group.add(m.mesh);
      m.part.mesh.visible = false;
    }
    this.active = { ref, cmp, meshes, material: mat, tol, range, shift, stats: { maxPos, maxNeg, mean: sumAbs / Math.max(samples, 1), inTolPct: inTol / Math.max(samples, 1) * 100, count: samples } };
    cmp.deviationActive = true;
    this.colorize(tol, range);
    return this.active.stats;
  }

  colorize(tol, range) {
    const A = this.active;
    if (!A) return;
    A.tol = tol; A.range = range;
    const col = new THREE.Color();
    for (const m of A.meshes) {
      const attr = m.mesh.geometry.attributes.color;
      for (let i = 0; i < m.vals.length; i++) {
        devColor(m.vals[i], tol, range, col);
        attr.array[3 * i] = col.r; attr.array[3 * i + 1] = col.g; attr.array[3 * i + 2] = col.b;
      }
      attr.needsUpdate = true;
    }
    this.renderLegend();
    this.app.viewer.requestRender();
  }

  renderLegend() {
    const A = this.active;
    if (!A) { this.legendEl.hidden = true; return; }
    const { tol, range } = A;
    const stops = [];
    const col = new THREE.Color();
    for (let i = 0; i <= 20; i++) {
      const v = range - (i / 20) * 2 * range;
      devColor(v, tol, range, col);
      stops.push(`#${col.getHexString()} ${i * 5}%`);
    }
    const ticks = [range, range / 2, tol, 0, -tol, -range / 2, -range];
    this.legendEl.className = 'floating';
    this.legendEl.innerHTML = `<div class="bar" style="background:linear-gradient(${stops.join(',')})"></div>
      <div><h4>Abweichung</h4><div class="ticks" style="height:200px">${ticks.map((t) => `<span>${t > 0 ? '+' : ''}${fmt(t, 2)}</span>`).join('')}</div></div>`;
    this.legendEl.hidden = false;
  }

  clear() {
    const A = this.active;
    if (!A) return;
    for (const m of A.meshes) {
      m.part.group.remove(m.mesh);
      m.mesh.geometry.dispose();
      m.part.mesh.visible = true;
    }
    A.material.dispose();
    A.cmp.deviationActive = false;
    this.active = null;
    this.legendEl.hidden = true;
    this.app.viewer.requestRender();
  }

  // Abweichung an beliebigem Punkt (Weltkoordinaten) eines Teils des Vergleichsmodells
  atPoint(part, worldPoint) {
    const A = this.active;
    if (!A || part.model !== A.cmp) return null;
    const g = A.ref.mergedGeometry();
    const p = worldPoint.clone().sub(A.ref.group.position);
    const t = A.ref.mergedGeometry().boundsTree.closestPointToPoint(p, {});
    const idx = g.index.array, pos = g.attributes.position.array, f = t.faceIndex;
    const a = new THREE.Vector3().fromArray(pos, 3 * idx[3 * f]);
    const b = new THREE.Vector3().fromArray(pos, 3 * idx[3 * f + 1]);
    const c = new THREE.Vector3().fromArray(pos, 3 * idx[3 * f + 2]);
    const n = b.sub(a).cross(c.sub(a));
    return p.sub(t.point).dot(n) < 0 ? -t.distance : t.distance;
  }
}
