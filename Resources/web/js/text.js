// Texte für 2D-Zeichnungen (DWG/DXF): Glyphen-Atlas (jedes Zeichen einmal als Textur),
// daraus je Layer ein Mesh aus Zeichen-Quads. Dadurch bleiben auch Zeichnungen mit
// tausenden Bemaßungstexten schlank.
import * as THREE from 'three';

const FONT_PX = 56;
const FONT = `${FONT_PX}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
const CAP = 0.72 * FONT_PX;          // Versalhöhe in px  (Texthöhe im CAD = Versalhöhe)
const ASC = Math.ceil(0.98 * FONT_PX); // Zeilenoberkante über Grundlinie (px)
const DESC = Math.ceil(0.28 * FONT_PX);
const CELL_H = ASC + DESC;
const PAD = 2;
const PAGE = 2048;

let measureCtx = null;
function ctx2d() {
  if (!measureCtx) { const c = document.createElement('canvas'); measureCtx = c.getContext('2d'); measureCtx.font = FONT; }
  return measureCtx;
}

export class GlyphAtlas {
  constructor() {
    this.glyphs = new Map();
    this.pages = [];
    this._x = PAGE; this._y = 0; // erzwingt neue Seite beim ersten Zeichen
    this._dirty = new Set();
  }

  _newPage() {
    const c = document.createElement('canvas');
    c.width = PAGE; c.height = PAGE;
    const g = c.getContext('2d');
    g.font = FONT; g.fillStyle = '#fff'; g.textBaseline = 'alphabetic';
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    this.pages.push({ canvas: c, g, tex });
    this._x = 0; this._y = 0;
  }

  glyph(ch) {
    let gl = this.glyphs.get(ch);
    if (gl) return gl;
    const adv = ctx2d().measureText(ch).width;
    const w = Math.ceil(adv) + 2 * PAD;
    if (this._x + w > PAGE) { this._x = 0; this._y += CELL_H + 2 * PAD; }
    if (!this.pages.length || this._y + CELL_H + 2 * PAD > PAGE) this._newPage();
    const pi = this.pages.length - 1;
    const p = this.pages[pi];
    const x = this._x, y = this._y;
    p.g.fillText(ch, x + PAD, y + PAD + ASC);
    this._x += w;
    this._dirty.add(pi);
    gl = {
      page: pi,
      u0: x / PAGE, u1: (x + w) / PAGE,
      v1: 1 - y / PAGE, v0: 1 - (y + CELL_H + 2 * PAD) / PAGE,
      adv: adv / CAP,                  // Vorschub in Texthöhen
      w: w / CAP, padL: PAD / CAP,     // Quad-Breite / linker Rand
      top: (ASC + PAD) / CAP, bottom: -(DESC + PAD) / CAP,
    };
    this.glyphs.set(ch, gl);
    return gl;
  }

  width(str) { let s = 0; for (const ch of str) s += this.glyph(ch).adv; return s; }

  flush() { for (const i of this._dirty) this.pages[i].tex.needsUpdate = true; this._dirty.clear(); }

  dispose() { for (const p of this.pages) p.tex.dispose(); this.pages = []; this.glyphs.clear(); }
}

// Zeilen umbrechen (MTEXT mit Referenzbreite)
function wrapLines(lines, maxW, atlas) {
  if (!(maxW > 0)) return lines;
  const out = [];
  for (const line of lines) {
    if (atlas.width(line) <= maxW * 1.02) { out.push(line); continue; }
    let cur = '';
    for (const word of line.split(/(\s+)/)) {
      const cand = cur + word;
      if (cur && atlas.width(cand.trimEnd()) > maxW * 1.02) { out.push(cur.trimEnd()); cur = word.trimStart(); }
      else cur = cand;
    }
    if (cur.trim()) out.push(cur.trimEnd());
  }
  return out;
}

// Text-Elemente -> Meshes (eins je Atlas-Seite)
export function buildTextMeshes(texts, atlas, clipPlanes) {
  const perPage = new Map();
  const buf = (pi) => {
    let b = perPage.get(pi);
    if (!b) { b = { pos: [], uv: [], col: [], idx: [] }; perPage.set(pi, b); }
    return b;
  };
  for (const t of texts) {
    const lines = t.multi ? wrapLines(t.lines, t.wrap, atlas) : t.lines;
    const n = lines.length;
    const sp = t.multi ? 1.667 * (t.ls || 1) : 0;
    const H = 1 + (n - 1) * sp;
    lines.forEach((line, li) => {
      if (!line) return;
      const w = atlas.width(line);
      const sx = t.fit > 0 && w > 0 ? t.fit / w : 1;
      let x0 = 0;
      if (t.fit > 0) x0 = 0;
      else if (t.h === 'center') x0 = -w / 2;
      else if (t.h === 'right') x0 = -w;
      let base;
      if (t.multi) {
        base = -1 - li * sp;
        if (t.v === 'middle') base += H / 2;
        else if (t.v === 'bottom') base += H;
      } else {
        base = t.v === 'top' ? -1 : t.v === 'middle' ? -0.5 : t.v === 'bottom' ? DESC / CAP : 0;
      }
      let x = x0;
      for (const ch of line) {
        const g = atlas.glyph(ch);
        if (ch.trim()) {
          const b = buf(g.page);
          const vi = b.pos.length / 3;
          const ul = (x - g.padL) * sx, ur = (x - g.padL + g.w) * sx;
          const vb = base + g.bottom, vt = base + g.top;
          for (const [u, v] of [[ul, vb], [ur, vb], [ur, vt], [ul, vt]]) {
            b.pos.push(t.p[0] + t.xd[0] * u + t.yd[0] * v, t.p[1] + t.xd[1] * u + t.yd[1] * v, t.p[2] + t.xd[2] * u + t.yd[2] * v);
            b.col.push(t.c[0], t.c[1], t.c[2]);
          }
          b.uv.push(g.u0, g.v0, g.u1, g.v0, g.u1, g.v1, g.u0, g.v1);
          b.idx.push(vi, vi + 1, vi + 2, vi, vi + 2, vi + 3);
        }
        x += g.adv;
      }
    });
  }
  atlas.flush();
  const meshes = [];
  for (const [pi, b] of perPage) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
    g.setIndex(b.idx.length > 65535 ? new THREE.Uint32BufferAttribute(b.idx, 1) : new THREE.Uint16BufferAttribute(b.idx, 1));
    g.computeBoundingBox(); g.computeBoundingSphere();
    const m = new THREE.MeshBasicMaterial({
      map: atlas.pages[pi].tex, vertexColors: true, transparent: true, depthWrite: false,
      side: THREE.DoubleSide, alphaTest: 0.02, clippingPlanes: clipPlanes,
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.renderOrder = 2;
    mesh.userData.isText = true;
    meshes.push(mesh);
  }
  return meshes;
}
