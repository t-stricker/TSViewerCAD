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
    const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    let h = '<table><tr><th></th>' + models.map((m) => `<th title="${esc(m.name)}"><span class="dot" style="background:${m.color}"></span>${esc(m.name.replace(/\.(stp|step|igs|iges|brep)$/i, ''))}</th>`).join('') + '</tr>';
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
  async run(ref, cmp, tol, range, onProgress) {
    this.clear();
    const refGeom = ref.mergedGeometry();
    const bvh = refGeom.boundsTree;
    const refIndex = refGeom.index.array, refPos = refGeom.attributes.position.array;
    const shift = cmp.group.position.clone().sub(ref.group.position); // cmp-lokal -> ref-lokal
    const total = cmp.parts.reduce((s, p) => s + p.d.position.length / 3, 0);
    const values = new Map();
    const p = new THREE.Vector3(), target = {}, a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
    let done = 0, maxPos = -Infinity, maxNeg = Infinity, sumAbs = 0, inTol = 0;
    let last = performance.now();
    for (const part of cmp.parts) {
      const pos = part.d.position;
      const vals = new Float32Array(pos.length / 3);
      for (let i = 0; i < vals.length; i++) {
        p.set(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]).add(shift);
        bvh.closestPointToPoint(p, target);
        let d = target.distance;
        const f = target.faceIndex;
        a.fromArray(refPos, 3 * refIndex[3 * f]); b.fromArray(refPos, 3 * refIndex[3 * f + 1]); c.fromArray(refPos, 3 * refIndex[3 * f + 2]);
        n.subVectors(b, a).cross(c.sub(a));
        if (p.sub(target.point).dot(n) < 0) d = -d;
        vals[i] = d;
        if (d > maxPos) maxPos = d; if (d < maxNeg) maxNeg = d;
        sumAbs += Math.abs(d); if (Math.abs(d) <= tol) inTol++;
        done++;
        if ((done & 4095) === 0 && performance.now() - last > 30) {
          onProgress && onProgress(done / total);
          await new Promise((r) => setTimeout(r, 0));
          last = performance.now();
        }
      }
      values.set(part, vals);
    }
    this.active = { ref, cmp, values, tol, range, shift, stats: { maxPos, maxNeg, mean: sumAbs / Math.max(done, 1), inTolPct: inTol / Math.max(done, 1) * 100, count: done } };
    cmp.deviationActive = true;
    this.colorize(tol, range);
    return this.active.stats;
  }

  colorize(tol, range) {
    const A = this.active;
    if (!A) return;
    A.tol = tol; A.range = range;
    const col = new THREE.Color();
    for (const [part, vals] of A.values) {
      const attr = part.geometry.attributes.color;
      for (let i = 0; i < vals.length; i++) {
        devColor(vals[i], tol, range, col);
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
    for (const part of A.values.keys()) {
      const attr = part.geometry.attributes.color;
      attr.array.set(part.origColor);
      attr.needsUpdate = true;
    }
    A.cmp.deviationActive = false;
    this.active = null;
    this.legendEl.hidden = true;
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
