import * as THREE from 'three';
import { circleFrom3, fitCircleToPoints } from './models.js';

const ORANGE = 0xffb020;
const BLUE = 0x4d8dff;

export const fmt = (v, d = 3) => (isFinite(v) ? v.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: false }) : '–');
export const fmtLen = (v) => fmt(v, 3) + ' mm';
export const fmtAng = (rad) => fmt(THREE.MathUtils.radToDeg(rad), 2) + '°';
export const fmtVec = (p) => `${fmt(p.x)}, ${fmt(p.y)}, ${fmt(p.z)}`;

function dotTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  g.beginPath(); g.arc(32, 32, 26, 0, Math.PI * 2); g.fillStyle = '#fff'; g.fill();
  g.lineWidth = 8; g.strokeStyle = '#111'; g.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const DOT = dotTexture();

function makePoints(points, color, size = 11) {
  const g = new THREE.BufferGeometry().setFromPoints(points);
  const m = new THREE.PointsMaterial({ color, size, sizeAttenuation: false, map: DOT, alphaTest: 0.5, depthTest: false, transparent: true });
  const p = new THREE.Points(g, m); p.renderOrder = 20; return p;
}
function makeLine(points, color, { loop = false, opacity = 1, depthTest = false } = {}) {
  const g = new THREE.BufferGeometry().setFromPoints(points);
  const m = new THREE.LineBasicMaterial({ color, depthTest, transparent: true, opacity });
  const l = loop ? new THREE.LineLoop(g, m) : new THREE.Line(g, m); l.renderOrder = 19; return l;
}
function circlePoints(center, normal, radius, n = 96) {
  const u = new THREE.Vector3().copy(Math.abs(normal.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).cross(normal).normalize();
  const v = normal.clone().cross(u);
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = i / n * Math.PI * 2;
    pts.push(center.clone().addScaledVector(u, Math.cos(a) * radius).addScaledVector(v, Math.sin(a) * radius));
  }
  return pts;
}
function disposeObj(o) {
  o.traverse((x) => { x.geometry && x.geometry.dispose(); x.material && x.material.dispose(); });
  o.parent && o.parent.remove(o);
}

const TOOL_HINT = {
  distance: ['Abstand: Punkt 1', 'Abstand: Punkt 2'],
  faces: ['Fläche oder gerade Kante 1', 'Fläche oder gerade Kante 2'],
  circle: ['Kreiskante / Bohrung oder 3 Punkte', 'Punkt 2 von 3', 'Punkt 3 von 3'],
  info: ['Element anklicken'],
};

export class MeasureTool {
  constructor(viewer, app) {
    this.viewer = viewer;
    this.app = app;
    this.mode = 'navigate';
    this.picks = [];
    this.items = [];
    this.nextId = 1;
    this.group = new THREE.Group();
    this.pickGroup = new THREE.Group();
    this.hoverGroup = new THREE.Group();
    viewer.overlay.add(this.group, this.pickGroup, this.hoverGroup);
    this.labelsEl = document.getElementById('labels');
    this.tooltip = document.getElementById('tooltip');
    this.hover = null;
    this.hoverKey = '';
    this.mouse = null;
    this.onChange = () => {};
    this.onHint = () => {};
    viewer.renderHooks.push(() => this.updateLabels());
  }

  setMode(mode) {
    this.mode = mode;
    this.cancel();
    this.onHint(this.hint());
  }

  hint() {
    const h = TOOL_HINT[this.mode];
    return h ? h[Math.min(this.picks.length, h.length - 1)] : '';
  }

  cancel() {
    this.picks = [];
    for (const h of this.pickGroup.userData.hl || []) disposeObj(h);
    this.pickGroup.userData.hl = [];
    for (const o of [...this.pickGroup.children]) disposeObj(o);
    this.clearHover();
    this.onHint(this.hint());
    this.viewer.requestRender();
  }

  // ------------------------------------------------------------------ Fang
  partToWorld(part, v) { return v.clone().applyMatrix4(part.mesh.matrixWorld); }

  circleOfChain(part, seg) {
    const ch = part.chain(seg);
    if (ch.circle !== undefined) return ch.circle;
    let verts = ch.verts.slice();
    if (ch.closed && verts.length > 1 && verts[0] === verts[verts.length - 1]) verts.pop();
    const pts = verts.map((i) => part.vpos(i));
    ch.points = pts;
    ch.length = 0;
    for (let i = 1; i < pts.length; i++) ch.length += pts[i].distanceTo(pts[i - 1]);
    if (ch.closed && pts.length > 1) ch.length += pts[pts.length - 1].distanceTo(pts[0]);
    ch.circle = pts.length >= 4 || (pts.length >= 3 && ch.closed) ? fitCircleToPoints(pts, ch.closed) : null;
    // gerade Kante?
    ch.straight = !ch.closed && pts.length >= 2 && pts.every((p) => {
      const a = pts[0], b = pts[pts.length - 1];
      const ab = b.clone().sub(a), l = ab.length();
      return l > 0 && p.clone().sub(a).cross(ab).length() / l < Math.max(l * 1e-4, 1e-5);
    });
    return ch.circle;
  }

  snapAt(cx, cy, { allowCenter = true } = {}) {
    const v = this.viewer;
    const hit = v.pick(cx, cy);
    const wpp = v.worldPerPixel(hit ? hit.point : v.controls.target);
    const edgeObjs = this.app.visibleParts().map((p) => p.edges).filter((e) => e.geometry.attributes.position.count > 0);
    let eh = null;
    if (edgeObjs.length) {
      const hits = v.pickEdges(cx, cy, edgeObjs, wpp * 7);
      for (const h of hits) {
        if (hit && h.distance > hit.distance + wpp * 10) break;
        eh = h; break;
      }
    }
    if (eh) {
      const part = eh.object.userData.part;
      const seg = eh.index !== undefined ? Math.floor(eh.index / 2) : eh.faceIndex;
      if (seg !== undefined && seg >= 0 && seg < part.d.segVerts.length / 2) {
        const circle = this.circleOfChain(part, seg);
        const ch = part.chain(seg);
        // Ecken = Enden eines offenen Kantenzugs
        if (!ch.closed) {
          const ends = [ch.verts[0], ch.verts[ch.verts.length - 1]];
          const cursor = new THREE.Vector2(cx, cy);
          const r = v.canvas.getBoundingClientRect();
          for (const vi of ends) {
            const wp = this.partToWorld(part, part.vpos(vi));
            const s = v.toScreen(wp);
            if (Math.hypot(s.x + r.left - cursor.x, s.y + r.top - cursor.y) < 12) {
              return { kind: 'vertex', point: wp, part, seg, label: 'Ecke' };
            }
          }
        }
        const point = eh.point.clone();
        if (circle) {
          const wc = {
            center: this.partToWorld(part, circle.center), normal: circle.normal.clone(), radius: circle.radius,
            sweep: circle.sweep, full: circle.full,
          };
          if (allowCenter && wc.sweep > Math.PI * 0.99) {
            return { kind: 'center', point: wc.center.clone(), edgePoint: point, part, seg, circle: wc, label: 'Kreismitte' };
          }
          return { kind: 'edge', point, part, seg, circle: wc, label: wc.full ? 'Kreiskante' : 'Bogenkante' };
        }
        return { kind: 'edge', point, part, seg, straight: ch.straight, length: ch.length, label: 'Kante' };
      }
    }
    if (hit) {
      const fi = hit.part.d.triFace[hit.faceIndex];
      return { kind: 'face', point: hit.point, normal: hit.normal, part: hit.part, face: fi, label: 'Fläche' };
    }
    // 2D-Zeichnung: freier Punkt in der Zeichenebene
    const dm = this.app.models.find((m) => m.visible && m.isDrawing && m.parts.some((p) => p.visible));
    if (dm) {
      const box = dm.worldBox();
      const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -(dm.stats.size.z < 1e-6 ? box.min.z : box.getCenter(new THREE.Vector3()).z));
      const p = v.getRay(cx, cy).intersectPlane(plane, new THREE.Vector3());
      if (p) return { kind: 'point', point: p, part: dm.parts.find((pp) => pp.visible), label: 'Punkt' };
    }
    return null;
  }

  // Gerade Kante in Weltkoordinaten (für Winkel/Abstand zwischen Linien)
  lineWorld(part, seg) {
    this.circleOfChain(part, seg);
    const ch = part.chain(seg);
    if (!ch.straight) return null;
    const a = this.partToWorld(part, part.vpos(ch.verts[0])), b = this.partToWorld(part, part.vpos(ch.verts[ch.verts.length - 1]));
    const len = a.distanceTo(b);
    if (!(len > 0)) return null;
    return { type: 'line', a, b, dir: b.clone().sub(a).normalize(), length: len, centroid: a.clone().lerp(b, 0.5) };
  }

  // Flächeninfo in Weltkoordinaten
  faceWorld(part, fi) {
    const f = part.faceInfo(fi);
    if (!f) return null;
    const w = { ...f };
    if (f.point) w.point = this.partToWorld(part, f.point);
    if (f.center) w.center = this.partToWorld(part, f.center);
    w.centroid = this.partToWorld(part, f.centroid);
    return w;
  }

  // ------------------------------------------------------------------ Hover
  clearHover() {
    for (const o of [...this.hoverGroup.children]) disposeObj(o);
    if (this.hoverFace) { disposeObj(this.hoverFace); this.hoverFace = null; }
    this.hover = null; this.hoverKey = '';
    this.tooltip.hidden = true;
  }

  onPointerMove(e) {
    this.mouse = { x: e.clientX, y: e.clientY, alt: e.altKey };
    if (this.mode === 'navigate' && !this.app.deviation) return;
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => { this._raf = null; this.updateHover(); });
  }

  onPointerLeave() { this.clearHover(); this.viewer.requestRender(); }

  faceHighlight(part, fi) {
    const f = part.d.faces[fi];
    if (!f) return null;
    const pos = part.d.position, idx = part.d.index;
    const n = (f.last - f.first + 1) * 9;
    const arr = new Float32Array(n);
    let o = 0;
    for (let t = f.first; t <= f.last; t++) for (let k = 0; k < 3; k++) { const vi = idx[3 * t + k]; arr[o++] = pos[3 * vi]; arr[o++] = pos[3 * vi + 1]; arr[o++] = pos[3 * vi + 2]; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    const m = new THREE.MeshBasicMaterial({ color: ORANGE, transparent: true, opacity: 0.38, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, clippingPlanes: this.viewer.clipPlanes });
    const mesh = new THREE.Mesh(g, m); mesh.renderOrder = 3;
    part.group.add(mesh);
    return mesh;
  }

  chainHighlight(part, seg) {
    const ch = part.chain(seg);
    const pts = ch.verts.map((i) => this.partToWorld(part, part.vpos(i)));
    return makeLine(pts, ORANGE, { loop: ch.closed });
  }

  updateHover() {
    if (!this.mouse) return;
    const { x, y, alt } = this.mouse;
    const s = this.mode === 'navigate' ? null : this.snapAt(x, y, { allowCenter: !alt && this.mode !== 'faces' });
    const wantFace = this.mode === 'faces' || this.mode === 'info' || this.mode === 'circle';
    const key = s ? `${s.kind}:${s.part.model.id}:${s.part.d.segVerts.length}:${s.seg ?? ''}:${s.face ?? ''}` : '';
    if (key !== this.hoverKey) {
      for (const o of [...this.hoverGroup.children]) disposeObj(o);
      if (this.hoverFace) { disposeObj(this.hoverFace); this.hoverFace = null; }
      this.hoverKey = key;
      if (s) {
        if (s.kind === 'face' && wantFace && s.face >= 0) this.hoverFace = this.faceHighlight(s.part, s.face);
        if (this.mode === 'faces' && s.kind !== 'face') {
          // Flächenmodus: zusätzlich gerade Kanten
          if (s.seg !== undefined && s.part.chain(s.seg).straight) this.hoverGroup.add(this.chainHighlight(s.part, s.seg));
        }
        else if (s.seg !== undefined) {
          if (s.circle) {
            this.hoverGroup.add(makeLine(circlePoints(s.circle.center, s.circle.normal, s.circle.radius), ORANGE, { loop: true, opacity: s.circle.full ? 1 : 0.5 }));
            this.hoverGroup.add(this.chainHighlight(s.part, s.seg));
          } else if (s.kind !== 'vertex') this.hoverGroup.add(this.chainHighlight(s.part, s.seg));
        }
      }
    }
    // Punkt-Marker
    if (this.hoverMarker) { disposeObj(this.hoverMarker); this.hoverMarker = null; }
    if (this.previewLine) { disposeObj(this.previewLine); this.previewLine = null; }
    if (s && this.mode !== 'faces') {
      const soft = s.kind === 'face' || s.kind === 'point';
      this.hoverMarker = makePoints([s.point], soft ? 0xffffff : ORANGE, soft ? 8 : 12);
      this.hoverGroup.add(this.hoverMarker);
      if (this.mode === 'distance' && this.picks.length === 1) {
        this.previewLine = makeLine([this.picks[0].point, s.point], ORANGE, { opacity: 0.6 });
        this.hoverGroup.add(this.previewLine);
      }
    }
    this.hover = s;
    this.showTooltip(s, x, y);
    this.viewer.requestRender();
  }

  showTooltip(s, x, y) {
    const tt = this.tooltip;
    const lines = [];
    let kind = '';
    if (this.app.deviation && s === null && this.mode === 'navigate') {
      const hit = this.viewer.pick(x, y);
      const dv = hit && this.app.deviationAt(hit);
      if (dv !== null && dv !== undefined) { kind = 'Abweichung'; lines.push((dv >= 0 ? '+' : '') + fmtLen(dv)); }
    } else if (s) {
      kind = s.label;
      if (s.kind === 'center' || (s.circle && this.mode === 'circle')) {
        lines.push('Ø ' + fmtLen(s.circle.radius * 2));
        if (!s.circle.full) lines.push('Bogen ' + fmtAng(s.circle.sweep));
      } else if (s.kind === 'edge' && s.straight) {
        lines.push('Länge ' + fmtLen(s.length));
      } else if (this.mode === 'faces' && s.seg !== undefined && s.part.chain(s.seg).straight) {
        kind = 'Gerade Kante'; lines.push('Länge ' + fmtLen(s.part.chain(s.seg).length));
      } else if (s.kind === 'face' && (this.mode === 'faces' || this.mode === 'circle' || this.mode === 'info')) {
        const f = s.part.faceInfo(s.face);
        if (f) {
          if (f.type === 'plane') kind = 'Ebene';
          else if (f.type === 'cylinder') { kind = f.inner ? 'Bohrung (Zylinder)' : 'Zylinder'; lines.push('Ø ' + fmtLen(f.radius * 2)); }
          else kind = 'Freiformfläche';
        }
      }
      if (this.mode === 'distance' && this.picks.length === 1) {
        lines.push('Abstand ' + fmtLen(this.picks[0].point.distanceTo(s.point)));
      }
      if (this.app.deviation) {
        const dv = this.app.deviationAtPoint(s.part, s.point);
        if (dv !== null && dv !== undefined) lines.push('Abweichung ' + (dv >= 0 ? '+' : '') + fmtLen(dv));
      }
      if (!lines.length) lines.push(fmtVec(s.point));
    }
    if (!kind && !lines.length) { tt.hidden = true; return; }
    const r = this.viewer.container.getBoundingClientRect();
    tt.innerHTML = `<span class="tt-kind">${kind}</span>${lines.length ? '\n' + lines.join('\n') : ''}`;
    tt.style.left = (x - r.left + 16) + 'px';
    tt.style.top = (y - r.top + 16) + 'px';
    tt.hidden = false;
  }

  // ------------------------------------------------------------------ Klick
  onClick(e) {
    if (this.mode === 'navigate') return;
    this.mouse = { x: e.clientX, y: e.clientY, alt: e.altKey };
    const s = this.snapAt(e.clientX, e.clientY, { allowCenter: !e.altKey && this.mode !== 'faces' });
    if (!s) return;
    switch (this.mode) {
      case 'distance': return this.clickDistance(s);
      case 'faces': return this.clickFaces(s);
      case 'circle': return this.clickCircle(s);
      case 'info': return this.clickInfo(s);
    }
  }

  addPickMarker(p, color = ORANGE) {
    this.pickGroup.add(makePoints([p], color, 12));
    this.viewer.requestRender();
  }

  clickDistance(s) {
    this.picks.push(s);
    this.addPickMarker(s.point);
    if (this.picks.length < 2) { this.onHint(this.hint()); return; }
    const [a, b] = this.picks;
    const d = b.point.clone().sub(a.point);
    const details = [`ΔX ${fmt(Math.abs(d.x))}   ΔY ${fmt(Math.abs(d.y))}   ΔZ ${fmt(Math.abs(d.z))}`];
    // Bohrungsmitten mit parallelen Achsen: Achsabstand
    if (a.kind === 'center' && b.kind === 'center') {
      if (Math.abs(a.circle.normal.dot(b.circle.normal)) > 0.9999) {
        const ax = a.circle.normal;
        const perp = d.clone().addScaledVector(ax, -d.dot(ax)).length();
        details.push(`Achsabstand ${fmtLen(perp)}`);
      }
      details.push(`Ø1 ${fmt(a.circle.radius * 2)}   Ø2 ${fmt(b.circle.radius * 2)}`);
    }
    // Punkt zu Ebene
    for (const [p, q, nm] of [[a, b, '1'], [b, a, '2']]) {
      if (p.kind === 'face') {
        const f = p.part.faceInfo(p.face);
        if (f && f.type === 'plane') { details.push(`⊥ zu Fläche ${nm}: ${fmtLen(Math.abs(q.point.clone().sub(p.point).dot(f.normal)))}`); break; }
      }
    }
    const kindTxt = (k) => ({ vertex: 'Ecke', center: 'Kreismitte', edge: 'Kante', face: 'Fläche', point: 'Punkt' }[k]);
    this.addItem({
      type: 'Abstand', title: `Abstand ${kindTxt(a.kind)} → ${kindTxt(b.kind)}`, value: fmtLen(d.length()),
      detail: details.join('\n'), anchor: a.point.clone().lerp(b.point, 0.5),
      objects: [makeLine([a.point, b.point], ORANGE), makePoints([a.point, b.point], ORANGE)],
      copy: fmt(d.length()),
    });
  }

  clickFaces(s) {
    let fw = null;
    if (s.kind === 'face' && s.face >= 0) fw = this.faceWorld(s.part, s.face);
    else if (s.seg !== undefined) fw = this.lineWorld(s.part, s.seg);
    if (!fw) return;
    s.info = fw;
    this.picks.push(s);
    if (fw.type === 'line') {
      const l = this.chainHighlight(s.part, s.seg); l.material.color.set(BLUE);
      this.pickGroup.add(l);
    } else {
      const hl = this.faceHighlight(s.part, s.face);
      if (hl) { hl.material.color.set(BLUE); hl.material.opacity = 0.35; this.pickGroup.userData.hl = (this.pickGroup.userData.hl || []).concat(hl); }
    }
    this.addPickMarker(s.point, BLUE);
    if (this.picks.length < 2) { this.onHint(this.hint()); return; }
    for (const h of this.pickGroup.userData.hl || []) disposeObj(h);
    this.pickGroup.userData.hl = [];
    const [a, b] = this.picks;
    const A = a.info, B = b.info;
    const res = computeFacePair(A, B, a.point, b.point);
    this.addItem({
      type: 'Fläche/Winkel', title: res.title, value: res.value, detail: res.detail.join('\n'),
      anchor: res.anchor, objects: [makeLine(res.line, ORANGE), makePoints(res.line, ORANGE)], copy: res.copy,
    });
  }

  clickCircle(s) {
    // direkt: Kreis-/Bogenkante oder Zylinderfläche
    if (this.picks.length === 0) {
      if (s.circle) return this.addCircleItem(s.circle, s.circle.full ? 'Kreis (Kante)' : 'Bogen (Kante)');
      if (s.kind === 'face') {
        const f = this.faceWorld(s.part, s.face);
        if (f && f.type === 'cylinder') {
          return this.addCircleItem({ center: f.center, normal: f.axis, radius: f.radius, full: true, cyl: f }, f.inner ? 'Bohrung (Zylinderfläche)' : 'Zylinder (Fläche)');
        }
      }
    }
    this.picks.push(s);
    this.addPickMarker(s.point);
    if (this.picks.length < 3) { this.onHint(this.hint()); return; }
    const c = circleFrom3(this.picks[0].point, this.picks[1].point, this.picks[2].point);
    if (!c) { this.app.toast('Punkte liegen auf einer Geraden – kein Kreis.'); this.cancel(); return; }
    c.full = true;
    this.addCircleItem(c, 'Kreis (3 Punkte)');
  }

  addCircleItem(c, title) {
    const details = [`R ${fmtLen(c.radius)}`, `Mitte ${fmtVec(c.center)}`];
    if (c.sweep && !c.full) details.push(`Bogen ${fmtAng(c.sweep)}`);
    if (c.cyl) details.push(`Länge ${fmtLen(c.cyl.length)}`, `Achse ${fmt(c.normal.x, 3)}, ${fmt(c.normal.y, 3)}, ${fmt(c.normal.z, 3)}`);
    const cross = c.radius * 0.15;
    const u = new THREE.Vector3().copy(Math.abs(c.normal.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).cross(c.normal).normalize();
    const v = c.normal.clone().cross(u);
    const crossLines = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints([
      c.center.clone().addScaledVector(u, -cross), c.center.clone().addScaledVector(u, cross),
      c.center.clone().addScaledVector(v, -cross), c.center.clone().addScaledVector(v, cross),
    ]), new THREE.LineBasicMaterial({ color: ORANGE, depthTest: false, transparent: true }));
    crossLines.renderOrder = 19;
    this.addItem({
      type: 'Kreis', title, value: 'Ø ' + fmtLen(c.radius * 2), detail: details.join('\n'),
      anchor: c.center.clone(), objects: [makeLine(circlePoints(c.center, c.normal, c.radius), ORANGE, { loop: true }), crossLines],
      copy: fmt(c.radius * 2),
    });
  }

  clickInfo(s) {
    let title, value, detail = [], copy;
    const objs = [makePoints([s.point], ORANGE)];
    if (s.kind === 'vertex') {
      title = 'Ecke'; value = fmtVec(s.point); copy = value;
    } else if (s.kind === 'center' || (s.kind === 'edge' && s.circle)) {
      const c = s.circle;
      title = c.full ? 'Kreiskante' : 'Bogenkante'; value = 'Ø ' + fmtLen(c.radius * 2); copy = fmt(c.radius * 2);
      detail.push(`R ${fmtLen(c.radius)}`, `Mitte ${fmtVec(c.center)}`);
      if (!c.full) detail.push(`Bogen ${fmtAng(c.sweep)}`);
      objs.push(makeLine(circlePoints(c.center, c.normal, c.radius), ORANGE, { loop: true, opacity: 0.6 }));
    } else if (s.kind === 'edge') {
      title = s.straight ? 'Gerade Kante' : 'Kante'; value = 'Länge ' + fmtLen(s.length); copy = fmt(s.length);
      objs.push(this.chainHighlight(s.part, s.seg));
    } else {
      const f = this.faceWorld(s.part, s.face);
      if (!f) { title = 'Punkt'; value = fmtVec(s.point); }
      else {
        if (f.type === 'plane') {
          title = 'Ebene Fläche';
          detail.push(`Normale ${fmt(f.normal.x)}, ${fmt(f.normal.y)}, ${fmt(f.normal.z)}`);
        } else if (f.type === 'cylinder') {
          title = f.inner ? 'Bohrung (Zylinder)' : 'Zylinderfläche';
          detail.push(`Ø ${fmtLen(f.radius * 2)}   R ${fmtLen(f.radius)}`, `Länge ${fmtLen(f.length)}`);
        } else title = 'Freiformfläche';
        value = fmt(f.area, 2) + ' mm²'; copy = fmt(f.area, 2);
        detail.push(`Punkt ${fmtVec(s.point)}`);
        const hl = this.faceHighlight(s.part, s.face);
        if (hl) { hl.material.opacity = 0.25; hl.userData.attachedTo = s.part.group; objs.push(hl); }
      }
    }
    detail.push(`Teil: ${s.part.model.name}${s.part.model.parts.length > 1 ? ' › ' + s.part.name : ''}`);
    this.addItem({ type: 'Info', title, value, detail: detail.join('\n'), anchor: s.point.clone(), objects: objs, copy });
  }

  // ------------------------------------------------------------------ Verwaltung
  addItem(it) {
    it.id = this.nextId++;
    it.group = new THREE.Group();
    for (const o of it.objects) {
      if (o.userData.attachedTo) continue; // bereits am Teil angehängt
      it.group.add(o);
    }
    this.group.add(it.group);
    const el = document.createElement('div');
    el.className = 'mlabel';
    el.innerHTML = `${it.value}`;
    el.addEventListener('mouseenter', () => this.highlightItem(it.id, true));
    el.addEventListener('mouseleave', () => this.highlightItem(it.id, false));
    this.labelsEl.appendChild(el);
    it.labelEl = el;
    this.items.push(it);
    this.picks = [];
    for (const o of [...this.pickGroup.children]) disposeObj(o);
    this.onHint(this.hint());
    this.onChange();
    this.viewer.requestRender();
  }

  highlightItem(id, on) {
    const it = this.items.find((i) => i.id === id);
    if (!it) return;
    it.labelEl.classList.toggle('hl', on);
    const el = document.querySelector(`.meas[data-id="${id}"]`);
    el && el.classList.toggle('hl', on);
  }

  removeItem(id) {
    const i = this.items.findIndex((x) => x.id === id);
    if (i < 0) return;
    const it = this.items[i];
    disposeObj(it.group);
    for (const o of it.objects) if (o.userData.attachedTo) disposeObj(o);
    it.labelEl.remove();
    this.items.splice(i, 1);
    this.onChange();
    this.viewer.requestRender();
  }

  removeLast() { if (this.picks.length) this.cancel(); else if (this.items.length) this.removeItem(this.items[this.items.length - 1].id); }

  clearAll() { for (const it of [...this.items]) this.removeItem(it.id); this.cancel(); }

  // Messungen eines Modells entfernen (z. B. wenn es gelöscht/verschoben wird)
  updateLabels() {
    const v = this.viewer;
    for (const it of this.items) {
      const s = v.toScreen(it.anchor);
      it.labelEl.style.display = s.visible ? '' : 'none';
      it.labelEl.style.left = s.x + 'px';
      it.labelEl.style.top = (s.y - 14) + 'px';
    }
  }
}

// Auswertung zweier Flächen
export function computeFacePair(A, B, pa, pb) {
  const deg = (r) => THREE.MathUtils.radToDeg(r);
  const res = { detail: [], line: [pa.clone(), pb.clone()], anchor: pa.clone().lerp(pb, 0.5) };
  const parallelTol = Math.cos(THREE.MathUtils.degToRad(0.05));
  const name = (f) => ({ plane: 'Ebene', cylinder: f.inner ? 'Bohrung' : 'Zylinder', freeform: 'Fläche', line: 'Linie' }[f.type]);
  res.title = `${name(A)} ↔ ${name(B)}`;

  if (A.type === 'line' && B.type === 'line') {
    const c = Math.abs(A.dir.dot(B.dir));
    if (c > parallelTol) {
      // senkrechter Abstand von Pickpunkt auf A zur Geraden B
      const w = pa.clone().sub(B.a);
      const foot = B.a.clone().addScaledVector(B.dir, w.dot(B.dir));
      const dist = pa.distanceTo(foot);
      res.line = [pa.clone(), foot]; res.anchor = pa.clone().lerp(foot, 0.5);
      res.value = fmtLen(dist); res.copy = fmt(dist);
      res.title = 'Abstand paralleler Linien';
      res.detail.push(`Länge 1 ${fmtLen(A.length)}   Länge 2 ${fmtLen(B.length)}`);
    } else {
      const ang = Math.acos(THREE.MathUtils.clamp(c, -1, 1));
      res.value = fmt(deg(ang), 2) + '°'; res.copy = fmt(deg(ang), 2);
      res.title = 'Winkel Linie ↔ Linie';
      res.detail.push(`Ergänzungswinkel ${fmt(180 - deg(ang), 2)}°`, `Länge 1 ${fmtLen(A.length)}   Länge 2 ${fmtLen(B.length)}`);
      // Schnittpunkt (falls die Linien in einer Ebene liegen)
      const n = A.dir.clone().cross(B.dir);
      const w0 = B.a.clone().sub(A.a);
      if (Math.abs(w0.dot(n.clone().normalize())) < Math.max(A.length, B.length) * 1e-6) {
        const t = w0.clone().cross(B.dir).dot(n) / n.lengthSq();
        const X = A.a.clone().addScaledVector(A.dir, t);
        res.line = [A.centroid.clone(), X, B.centroid.clone()]; res.anchor = X.clone();
        res.detail.push(`Schnittpunkt ${fmt(X.x)}, ${fmt(X.y)}, ${fmt(X.z)}`);
      }
    }
  } else if (A.type === 'line' || B.type === 'line') {
    const Ln = A.type === 'line' ? A : B, O = A.type === 'line' ? B : A;
    const pl = A.type === 'line' ? pa : pb;
    if (O.type === 'plane') {
      const s = Math.abs(Ln.dir.dot(O.normal));
      if (s < Math.sin(THREE.MathUtils.degToRad(0.05))) {
        const dist = Math.abs(pl.clone().sub(O.point).dot(O.normal));
        const foot = pl.clone().addScaledVector(O.normal, -pl.clone().sub(O.point).dot(O.normal));
        res.line = [pl.clone(), foot]; res.anchor = pl.clone().lerp(foot, 0.5);
        res.value = fmtLen(dist); res.copy = fmt(dist);
        res.title = 'Abstand Linie ↔ Ebene (parallel)';
      } else {
        const ang = Math.asin(THREE.MathUtils.clamp(s, -1, 1));
        res.value = fmt(deg(ang), 2) + '°'; res.copy = fmt(deg(ang), 2);
        res.title = 'Winkel Linie ↔ Ebene';
      }
    } else if (O.type === 'cylinder') {
      const c = Math.abs(Ln.dir.dot(O.axis));
      if (c > Math.cos(THREE.MathUtils.degToRad(0.1))) {
        const w = Ln.a.clone().sub(O.center);
        const perp = w.clone().addScaledVector(O.axis, -w.dot(O.axis));
        const dist = perp.length();
        res.line = [O.center.clone(), O.center.clone().add(perp)]; res.anchor = res.line[0].clone().lerp(res.line[1], 0.5);
        res.value = fmtLen(dist); res.copy = fmt(dist);
        res.title = 'Abstand Linie ↔ Achse';
        res.detail.push(`Ø ${fmtLen(O.radius * 2)}`);
      } else {
        const ang = Math.acos(THREE.MathUtils.clamp(c, -1, 1));
        res.value = fmt(deg(ang), 2) + '°'; res.copy = fmt(deg(ang), 2);
        res.title = 'Winkel Linie ↔ Achse';
      }
    } else {
      const d = pa.distanceTo(pb);
      res.value = fmtLen(d); res.copy = fmt(d);
      res.title = 'Punktabstand';
    }
  } else if (A.type === 'plane' && B.type === 'plane') {
    const c = A.normal.dot(B.normal);
    if (Math.abs(c) > parallelTol) {
      const dist = Math.abs(pb.clone().sub(pa).dot(A.normal));
      const foot = pa.clone().addScaledVector(A.normal, pb.clone().sub(pa).dot(A.normal));
      res.line = [pa.clone(), foot]; res.anchor = pa.clone().lerp(foot, 0.5);
      res.value = fmtLen(dist); res.copy = fmt(dist);
      res.title = 'Abstand paralleler Ebenen';
      res.detail.push(c > 0 ? 'gleichsinnig parallel' : 'gegenüberliegend parallel');
    } else {
      const ang = Math.acos(THREE.MathUtils.clamp(c, -1, 1));
      const acute = Math.min(ang, Math.PI - ang);
      res.value = fmt(deg(acute), 2) + '°'; res.copy = fmt(deg(acute), 2);
      res.title = 'Winkel Ebene ↔ Ebene';
      res.detail.push(`Ergänzungswinkel ${fmt(180 - deg(acute), 2)}°`, `Punktabstand ${fmtLen(pa.distanceTo(pb))}`);
    }
  } else if (A.type === 'cylinder' && B.type === 'cylinder') {
    const c = Math.abs(A.axis.dot(B.axis));
    if (c > Math.cos(THREE.MathUtils.degToRad(0.1))) {
      const d = B.center.clone().sub(A.center);
      const along = d.dot(A.axis);
      const perpV = d.clone().addScaledVector(A.axis, -along);
      const dist = perpV.length();
      const p1 = A.center.clone(), p2 = A.center.clone().add(perpV);
      res.line = [p1, p2]; res.anchor = p1.clone().lerp(p2, 0.5);
      res.value = fmtLen(dist); res.copy = fmt(dist);
      res.title = 'Achsabstand';
      res.detail.push(`Ø1 ${fmtLen(A.radius * 2)}   Ø2 ${fmtLen(B.radius * 2)}`);
      if (A.inner && B.inner) res.detail.push(`Steg (Wand zw. Bohrungen) ${fmtLen(dist - A.radius - B.radius)}`);
      else res.detail.push(`Mantelabstand ${fmtLen(dist - A.radius - B.radius)}`);
    } else {
      const ang = Math.acos(THREE.MathUtils.clamp(c, -1, 1));
      // kürzester Abstand windschiefer Achsen
      const n = A.axis.clone().cross(B.axis).normalize();
      const dist = Math.abs(B.center.clone().sub(A.center).dot(n));
      res.value = fmt(deg(ang), 2) + '°'; res.copy = fmt(deg(ang), 2);
      res.title = 'Winkel zwischen Achsen';
      res.detail.push(`kürzester Achsabstand ${fmtLen(dist)}`, `Ø1 ${fmtLen(A.radius * 2)}   Ø2 ${fmtLen(B.radius * 2)}`);
      res.line = [A.center.clone(), B.center.clone()]; res.anchor = A.center.clone().lerp(B.center, 0.5);
    }
  } else if ((A.type === 'plane' && B.type === 'cylinder') || (A.type === 'cylinder' && B.type === 'plane')) {
    const P = A.type === 'plane' ? A : B, C = A.type === 'plane' ? B : A;
    const s = Math.abs(P.normal.dot(C.axis));
    if (s < Math.sin(THREE.MathUtils.degToRad(0.1))) {
      const dist = Math.abs(C.center.clone().sub(P.point).dot(P.normal));
      const foot = C.center.clone().addScaledVector(P.normal, -C.center.clone().sub(P.point).dot(P.normal));
      res.line = [C.center.clone(), foot]; res.anchor = C.center.clone().lerp(foot, 0.5);
      res.value = fmtLen(dist); res.copy = fmt(dist);
      res.title = 'Abstand Achse ↔ Ebene';
      res.detail.push(`Ø ${fmtLen(C.radius * 2)}`, `Mantel ↔ Ebene: ${fmtLen(dist - C.radius)} … ${fmtLen(dist + C.radius)}`);
    } else {
      const ang = Math.asin(THREE.MathUtils.clamp(s, -1, 1));
      res.value = fmt(deg(ang), 2) + '°'; res.copy = fmt(deg(ang), 2);
      res.title = 'Winkel Achse ↔ Ebene';
      res.detail.push(s > Math.cos(THREE.MathUtils.degToRad(0.1)) ? 'Achse steht senkrecht auf der Ebene' : '', `Ø ${fmtLen(C.radius * 2)}`);
    }
  } else {
    const d = pa.distanceTo(pb);
    res.value = fmtLen(d); res.copy = fmt(d);
    res.title = 'Punktabstand (Freiform)';
    res.detail.push('Mind. eine Fläche ist weder eben noch zylindrisch.');
  }
  res.detail = res.detail.filter(Boolean);
  return res;
}
