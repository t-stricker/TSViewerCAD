import * as THREE from 'three';
import { Viewer } from './viewer.js';
import { Loader, Model, SUPPORTED_EXT } from './models.js';
import { MeasureTool, fmt, fmtLen } from './measure.js';
import { Compare } from './compare.js';
import { ICONS, TYPE_ICON, applyIcons } from './icons.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
// Brücke zur nativen App: WKWebView (macOS) oder WebView2 (Windows)
const native = (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.tsv)
  || (window.chrome && window.chrome.webview);
const postNative = (msg) => { try { native && native.postMessage(msg); } catch (e) { /* ignore */ } };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Fehler an die native App melden (Konsole im Terminal)
const log = (...a) => postNative({ type: 'log', text: a.map(String).join(' ') });
window.addEventListener('error', (e) => log('ERROR', e.message, e.filename + ':' + e.lineno));
window.addEventListener('unhandledrejection', (e) => log('REJECT', e.reason && (e.reason.stack || e.reason)));

// Unter Windows: Tastennamen und "Finder" in der Oberfläche anpassen
if (/Windows/.test(navigator.userAgent)) {
  const win = (t) => t.replace(/⌘/g, 'Strg+').replace(/⇧/g, 'Umschalt').replace(/⌥/g, 'Alt').replace(/⌫/g, 'Rücktaste').replace(/Finder/g, 'Explorer');
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) { const n = walker.currentNode, t = win(n.data); if (t !== n.data) n.data = t; }
  $$('[data-tip], [title]').forEach((el) => ['data-tip', 'title'].forEach((a) => { if (el.hasAttribute(a)) el.setAttribute(a, win(el.getAttribute(a))); }));
}

class App {
  constructor() {
    this.viewer = new Viewer($('#canvas'), $('#viewport'));
    this.loader = new Loader();
    this.models = [];
    this.loading = new Map();
    this.compareColors = false;
    this.display = 'shaded-edges';
    this.align = 'original';
    this.quality = localStorage.getItem('tsv.quality') || 'normal';
    this.expanded = new Set();
    this.measure = new MeasureTool(this.viewer, this);
    this.compare = new Compare(this);
    this.viewer.pickables = () => this.visibleParts().flatMap((p) => p.pickTargets);
    this.measure.onChange = () => this.renderMeasurements();
    this.measure.onHint = (h) => this.setStatus(h);
    this.bindUI();
    this.renderModels();
    postNative({ type: 'ready' });
  }

  get deviation() { return !!this.compare.active; }
  deviationAt(hit) { return hit ? this.compare.atPoint(hit.part, hit.point) : null; }
  deviationAtPoint(part, p) { return this.compare.atPoint(part, p); }

  visibleParts() {
    const out = [];
    for (const m of this.models) if (m.visible) for (const p of m.parts) if (p.visible) out.push(p);
    return out;
  }

  // ------------------------------------------------------------------ Laden
  openFiles(list) {
    for (const f of list) this.loadOne(f);
  }

  async loadOne({ name, url, buffer }) {
    const key = Symbol(name);
    this.loading.set(key, { name, status: 'Warte …' });
    this.renderLoading(); this.renderModels();
    const t0 = performance.now();
    try {
      const res = await this.loader.load({ url, buffer, name, quality: this.quality }, (txt) => {
        const l = this.loading.get(key); if (l) { l.status = txt; this.renderLoading(); }
      });
      const l = this.loading.get(key); if (l) { l.status = 'Erzeuge Darstellung …'; this.renderLoading(); }
      await new Promise((r) => setTimeout(r, 0));
      const model = new Model(name, res, this.viewer);
      this.models.push(model);
      this.viewer.modelRoot.add(model.group);
      this.applyAlignment(false);
      model.applyAppearance({ compareColors: this.compareColors, display: this.display });
      model.setSectionCap(this.viewer.section.enabled);
      const tris = model.stats.tris;
      if (model.isDrawing) {
        const dr = model.drawing;
        log(`Geladen: ${name} – ${dr.space}, ${model.parts.length} Layer, ${model.stats.elements} Elemente, Einheit ${dr.units} in ${Math.round(performance.now() - t0)} ms`);
        const sk = Object.entries(dr.skipped || {});
        if (sk.length) log('Nicht dargestellt:', sk.map(([k, v]) => `${k} ×${v}`).join(', '));
        if (sk.some(([k]) => /3DSOLID|REGION|BODY|SURFACE/.test(k))) this.toast('Hinweis: 3D-Volumenkörper (ACIS) in der DWG werden nicht angezeigt – nur 2D-Geometrie.', 'info');
      } else log(`Geladen: ${name} – ${model.parts.length} Körper, ${model.stats.faces} Flächen, ${tris} Dreiecke in ${Math.round(performance.now() - t0)} ms`);
      this.loading.delete(key);
      this.updateInteraction();
      if (this.models.length === 1 || this.loading.size === 0) {
        const allDrawings = this.models.every((x) => x.isDrawing);
        if (allDrawings && !this.viewer.camera.isOrthographicCamera) this.toggleProjection();
        this.viewer.fit(this.models.length === 1 ? (allDrawings ? 'top' : 'iso') : null, this.models.length > 1);
      }
      if (this.models.length === 2 && !this._compareHintShown) {
        this._compareHintShown = true;
        this.toast('Mehrere Modelle geladen – Bereich „Vergleich“ links nutzen.', 'info');
      }
    } catch (e) {
      log('Fehler beim Laden', name, e.message);
      this.loading.delete(key);
      this.toast(`„${name}“ konnte nicht geladen werden: ${e.message}`);
    }
    this.renderLoading(); this.renderModels(); this.updateTitle();
  }

  removeModel(m) {
    if (this.compare.active && (this.compare.active.ref === m || this.compare.active.cmp === m)) this.stopDeviation();
    this.models = this.models.filter((x) => x !== m);
    this.viewer.modelRoot.remove(m.group);
    m.dispose();
    this.applyAlignment(false);
    this.measure.cancel();
    this.updateInteraction();
    this.renderModels(); this.updateTitle();
    this.viewer.updateSceneBox(); this.viewer.requestRender();
  }

  clearAll() {
    this.stopDeviation();
    for (const m of [...this.models]) { this.viewer.modelRoot.remove(m.group); m.dispose(); }
    this.models = [];
    this.measure.clearAll();
    this.updateInteraction();
    this.renderModels(); this.updateTitle();
    this.viewer.updateSceneBox(); this.viewer.requestRender();
  }

  updateTitle() {
    postNative({ type: 'title', text: this.models.map((m) => m.name).join('  ·  ') });
    document.title = this.models.length ? this.models.map((m) => m.name).join(', ') + ' – TSViewerCAD' : 'TSViewerCAD';
  }

  // ------------------------------------------------------------------ Vergleich
  applyAlignment(refit = true) {
    const ms = this.models;
    if (!ms.length) return;
    const first = ms[0];
    let cursorX = first.bbox.max.x;
    ms.forEach((m, i) => {
      const off = new THREE.Vector3();
      if (i > 0) {
        if (this.align === 'center') off.copy(first.bbox.getCenter(new THREE.Vector3())).sub(m.bbox.getCenter(new THREE.Vector3()));
        else if (this.align === 'min') off.copy(first.bbox.min).sub(m.bbox.min);
        else if (this.align === 'side') {
          const gap = Math.max(first.stats.size.x, m.stats.size.x) * 0.15 + 1;
          off.set(cursorX + gap - m.bbox.min.x, first.bbox.min.y - m.bbox.min.y, first.bbox.min.z - m.bbox.min.z);
          cursorX = cursorX + gap + m.stats.size.x;
        }
      }
      m.setOffset(off);
    });
    if (this.compare.active) {
      const A = this.compare.active;
      if (!A.shift.equals(A.cmp.group.position.clone().sub(A.ref.group.position))) {
        this.stopDeviation();
        this.toast('Lage geändert – Abweichungsanalyse bitte neu berechnen.', 'info');
      }
    }
    this.viewer.updateSceneBox();
    if (refit) this.viewer.fit(null, true);
    this.viewer.requestRender();
  }

  setCompareColors(on) {
    this.compareColors = on;
    $('#chk-compare-colors').checked = on;
    for (const m of this.models) m.applyAppearance({ compareColors: on, display: this.display });
    this.renderModels();
  }

  async runDeviation() {
    const ref = this.models.find((m) => m.id == $('#dev-ref').value);
    const cmp = this.models.find((m) => m.id == $('#dev-cmp').value);
    if (!ref || !cmp || ref === cmp) { this.toast('Bitte zwei verschiedene Modelle wählen.'); return; }
    if (ref.isDrawing || cmp.isDrawing) { this.toast('Die Abweichungsanalyse ist nur für 3D-Modelle (STEP/IGES/STL) möglich.'); return; }
    const tol = Math.max(0, parseFloat($('#dev-tol').value) || 0);
    let range = Math.max(tol * 1.01, parseFloat($('#dev-range').value) || 1);
    const stats = $('#dev-stats');
    stats.innerHTML = '<div class="muted">Berechne Abstände …</div><div class="progress"><div></div></div>';
    $('#btn-dev-run').disabled = true;
    try {
      const s = await this.compare.run(ref, cmp, tol, range, (f) => { const b = stats.querySelector('.progress > div'); if (b) b.style.width = (f * 100) + '%'; });
      cmp.applyAppearance({ compareColors: this.compareColors, display: this.display === 'xray' ? 'shaded-edges' : this.display });
      // Referenz halbtransparent darüber
      ref._prevOpacity = ref.opacity; ref.opacity = Math.min(ref.opacity, 0.18);
      ref.applyAppearance({ compareColors: true, display: this.display });
      stats.innerHTML = `
        <div class="stat"><span>Max. positiv (außen)</span><b>+${fmtLen(Math.max(0, s.maxPos))}</b></div>
        <div class="stat"><span>Max. negativ (innen)</span><b>${fmtLen(Math.min(0, s.maxNeg))}</b></div>
        <div class="stat"><span>Mittel |Δ|</span><b>${fmtLen(s.mean)}</b></div>
        <div class="stat"><span>Innerhalb ±${fmt(tol, 3)}</span><b>${fmt(s.inTolPct, 1)} %</b></div>
        <div class="muted" style="margin-top:4px;font-size:10.5px">Abstand jedes Oberflächenpunkts von „${esc(cmp.name)}“ zur Oberfläche von „${esc(ref.name)}“. Mauszeiger übers Modell zeigt den Wert.</div>`;
      $('#btn-dev-off').disabled = false;
      if (!$('#dev-range').dataset.touched) {
        const auto = Math.max(Math.abs(s.maxPos), Math.abs(s.maxNeg), tol * 2);
        const nice = niceNumber(auto);
        $('#dev-range').value = nice;
        this.compare.colorize(tol, Math.max(nice, tol * 1.01));
      }
    } catch (e) {
      log('Abweichung', e.stack || e);
      stats.innerHTML = `<div class="m-error">Fehler: ${esc(e.message)}</div>`;
    }
    $('#btn-dev-run').disabled = false;
  }

  stopDeviation() {
    const A = this.compare.active;
    if (!A) return;
    this.compare.clear();
    if (A.ref._prevOpacity !== undefined) { A.ref.opacity = A.ref._prevOpacity; delete A.ref._prevOpacity; }
    for (const m of this.models) m.applyAppearance({ compareColors: this.compareColors, display: this.display });
    $('#dev-stats').innerHTML = '';
    $('#btn-dev-off').disabled = true;
    this.renderModels();
  }

  // ------------------------------------------------------------------ UI-Rendering
  renderLoading() {
    const el = $('#loading');
    if (!this.loading.size) { el.hidden = true; return; }
    el.hidden = false;
    el.innerHTML = [...this.loading.values()].map((l) => `<div class="li"><div class="spinner"></div><span class="n">${esc(l.name)}</span><span class="s">${esc(l.status)}</span></div>`).join('');
  }

  renderModels() {
    const list = $('#model-list');
    $('#dropzone').hidden = this.models.length > 0 || this.loading.size > 0;
    $('#model-count').textContent = this.models.length || '';
    if (!this.models.length && !this.loading.size) {
      list.innerHTML = '<div class="empty-hint">Noch keine Modelle geladen.</div>';
    } else {
      list.innerHTML = '';
      this.models.forEach((m, i) => list.appendChild(this.modelItem(m, i)));
      for (const l of this.loading.values()) {
        const d = document.createElement('div');
        d.className = 'model';
        d.innerHTML = `<div class="m-loading"><div class="spinner"></div>${esc(l.name)}</div>`;
        list.appendChild(d);
      }
    }
    // Vergleichsbereich
    const multi = this.models.length >= 2;
    $('#panel-compare').hidden = !multi;
    if (multi) {
      this.compare.renderTable(this.models, $('#compare-table'));
      for (const [sel, def] of [['#dev-ref', 0], ['#dev-cmp', 1]]) {
        const s = $(sel), cur = s.value;
        s.innerHTML = this.models.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join('');
        s.value = this.models.some((m) => m.id == cur) ? cur : this.models[def].id;
      }
    }
  }

  modelItem(m, index) {
    const el = document.createElement('div');
    el.className = 'model' + (m.visible ? '' : ' hidden-model');
    const s = m.stats.size;
    const swatch = (this.compareColors || m.colorOverride || !m.hasOwnColors) ? (this.compareColors || m.colorOverride ? m.color : '#b8bfcc') : 'linear-gradient(135deg,#d66,#6d6,#66d)';
    el.innerHTML = `
      <div class="m-head">
        <label class="m-color" style="background:${swatch}" title="Farbe ändern"><input type="color" value="${m.color}"></label>
        <span class="m-name" title="${esc(m.name)}">${esc(m.name)}</span>
        ${index === 0 && this.models.length > 1 ? '<span class="m-ref" title="Referenz für den Vergleich">REF</span>' : ''}
        <button class="m-btn" data-a="vis" title="${m.visible ? 'Ausblenden' : 'Einblenden'}">${ICONS[m.visible ? 'eye' : 'eye-off']}</button>
        <button class="m-btn${this.expanded.has(m.id) ? ' open' : ''}" data-a="more" title="Details">${ICONS.chevron}</button>
        <button class="m-btn" data-a="del" title="Entfernen">${ICONS.close}</button>
      </div>
      <div class="m-dims mono">${m.isDrawing && s.z < 1e-6 ? `${fmt(s.x, 2)} × ${fmt(s.y, 2)} mm · 2D` : `${fmt(s.x, 2)} × ${fmt(s.y, 2)} × ${fmt(s.z, 2)} mm`}</div>`;
    if (this.expanded.has(m.id)) {
      const det = document.createElement('div');
      det.className = 'm-details';
      det.innerHTML = `
        <span class="lbl">Deckkraft</span><input type="range" min="5" max="100" value="${Math.round(m.opacity * 100)}" data-a="op">
        <span class="lbl">Versatz</span>
        <div class="xyz">${['x', 'y', 'z'].map((k) => `<input type="number" step="1" value="${m.manualOffset[k]}" data-off="${k}" title="Versatz ${k.toUpperCase()} in mm">`).join('')}</div>
        <span class="lbl">Info</span><span class="mono" style="font-size:11px">${this.modelInfo(m)}</span>
        ${index > 0 ? '<span></span><button data-a="ref">Als Referenz setzen</button>' : ''}
        ${m.parts.length > 1 || m.isDrawing ? `${m.isDrawing ? '<span class="lbl">Layer</span><span class="m-layer-btns"><button class="link" data-a="layers-all">alle</button> · <button class="link" data-a="layers-none">keine</button></span>' : ''}<div class="m-parts">${m.parts.map((p, pi) => `<label>${p.isDrawing ? `<span class="m-swatch" style="background:#${p.d.color.toString(16).padStart(6, '0')}"></span>` : ''}<input type="checkbox" data-part="${pi}" ${p.visible ? 'checked' : ''}>${esc(p.name)}${p.isDrawing ? ` <span class="muted">${p.d.count}</span>` : ''}</label>`).join('')}</div>` : ''}`;
      el.appendChild(det);
      det.querySelector('[data-a=op]').addEventListener('input', (e) => {
        m.opacity = e.target.value / 100;
        m.applyAppearance({ compareColors: this.compareColors, display: this.display });
      });
      det.querySelectorAll('[data-off]').forEach((inp) => inp.addEventListener('change', () => {
        m.manualOffset[inp.dataset.off] = parseFloat(inp.value) || 0;
        this.applyAlignment(false);
      }));
      det.querySelectorAll('[data-part]').forEach((cb) => cb.addEventListener('change', () => {
        m.parts[cb.dataset.part].setVisible(cb.checked);
        this.measure.clearHover();
        this.viewer.updateSceneBox(); this.viewer.requestRender();
      }));
      for (const [a, on] of [['layers-all', true], ['layers-none', false]]) {
        const b = det.querySelector(`[data-a=${a}]`);
        b && b.addEventListener('click', () => {
          for (const p of m.parts) p.setVisible(on);
          this.measure.clearHover();
          this.viewer.updateSceneBox(); this.viewer.requestRender(); this.renderModels();
        });
      }
      const rb = det.querySelector('[data-a=ref]');
      rb && rb.addEventListener('click', () => {
        this.models = [m, ...this.models.filter((x) => x !== m)];
        this.applyAlignment(true); this.renderModels();
      });
    }
    el.querySelector('input[type=color]').addEventListener('input', (e) => {
      m.colorOverride = e.target.value;
      m.applyAppearance({ compareColors: this.compareColors, display: this.display });
      el.querySelector('.m-color').style.background = m.color;
    });
    el.querySelector('input[type=color]').addEventListener('change', () => this.renderModels());
    el.querySelector('[data-a=vis]').addEventListener('click', () => {
      m.setVisible(!m.visible); this.measure.clearHover();
      this.viewer.updateSceneBox(); this.viewer.requestRender(); this.renderModels();
    });
    el.querySelector('[data-a=more]').addEventListener('click', () => {
      this.expanded.has(m.id) ? this.expanded.delete(m.id) : this.expanded.add(m.id); this.renderModels();
    });
    el.querySelector('[data-a=del]').addEventListener('click', () => this.removeModel(m));
    el.querySelector('.m-name').addEventListener('dblclick', () => {
      const b = m.worldBox(); const sp = b.getBoundingSphere(new THREE.Sphere());
      this.viewer.centerOn(sp.center);
    });
    return el;
  }

  modelInfo(m) {
    if (m.isDrawing) {
      const dr = m.drawing;
      const unit = dr.unitScale !== 1 ? `${esc(dr.units)} → mm umgerechnet` : (dr.units === 'mm' ? 'mm' : `${esc(dr.units)} (als mm angenommen)`);
      return `${m.format.toUpperCase()}-Zeichnung · ${esc(dr.space)}<br>${m.stats.elements.toLocaleString('de-DE')} Elemente · ${m.parts.length} Layer · ${dr.texts.toLocaleString('de-DE')} Texte<br>Einheit: ${unit}`;
    }
    const src = m.format === 'stl' ? 'STL-Netz · Flächen erkannt<br>' : '';
    return `${src}${m.stats.faces} Flächen · ${m.stats.tris.toLocaleString('de-DE')} Dreiecke<br>Vol. ${fmt(m.stats.volume / 1000, 3)} cm³`;
  }

  // 2D-Zeichnungen: linke Maustaste verschiebt statt zu drehen (solange kein 3D-Modell geladen ist)
  updateInteraction() {
    const flat = this.models.length > 0 && this.models.every((m) => m.isDrawing);
    if (flat === this._flat) return;
    this._flat = flat;
    const c = this.viewer.controls;
    c.enableRotate = !flat;
    c.mouseButtons = { LEFT: flat ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };
    c.touches = { ONE: flat ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    $('#viewport').classList.toggle('flat-mode', flat);
  }

  renderMeasurements() {
    const list = $('#measure-list');
    const items = this.measure.items;
    $('#btn-measure-clear').hidden = !items.length;
    if (!items.length) { list.innerHTML = '<div class="empty-hint">Werkzeug oben wählen und ins Modell klicken.</div>'; return; }
    list.innerHTML = '';
    for (const it of [...items].reverse()) {
      const d = document.createElement('div');
      d.className = 'meas'; d.dataset.id = it.id;
      d.innerHTML = `<div class="ic">${ICONS[TYPE_ICON[it.type]] || ''}</div><div class="t">${esc(it.title)}</div><div class="v">${esc(it.value)}</div>${it.detail ? `<div class="d">${esc(it.detail)}</div>` : ''}
        <button class="m-btn x" title="Löschen">${ICONS.close}</button>`;
      d.querySelector('.x').addEventListener('click', () => this.measure.removeItem(it.id));
      d.addEventListener('mouseenter', () => this.measure.highlightItem(it.id, true));
      d.addEventListener('mouseleave', () => this.measure.highlightItem(it.id, false));
      d.querySelector('.v').addEventListener('dblclick', () => { navigator.clipboard && navigator.clipboard.writeText(it.copy || it.value); this.toast('Kopiert: ' + (it.copy || it.value), 'info'); });
      list.appendChild(d);
    }
  }

  setStatus(t) { $('#status').textContent = t || ''; }

  toast(msg, kind = 'error') {
    const t = $('#toast');
    t.textContent = msg; t.className = kind === 'info' ? 'info' : ''; t.hidden = false;
    clearTimeout(this._toastT);
    this._toastT = setTimeout(() => { t.hidden = true; }, kind === 'info' ? 3000 : 7000);
  }

  setTool(tool) {
    this.measure.setMode(tool);
    $$('#measurebar button').forEach((b) => b.classList.toggle('active', b.dataset.tool === tool));
    $('#viewport').classList.toggle('tool-active', tool !== 'navigate');
  }

  setDisplay(mode) {
    this.display = mode;
    $$('#display-seg button').forEach((b) => b.classList.toggle('active', b.dataset.display === mode));
    for (const m of this.models) m.applyAppearance({ compareColors: this.compareColors || (m === (this.compare.active && this.compare.active.ref)), display: mode });
  }

  toggleSection(on = !this.viewer.section.enabled) {
    this.viewer.updateSceneBox();
    this.viewer.setSection({ enabled: on });
    for (const m of this.models) m.setSectionCap(on);
    $('#section-panel').hidden = !on;
    $('#btn-section').classList.toggle('active', on);
  }

  openDialog() {
    if (native) postNative({ type: 'openDialog' });
    else {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.multiple = true; inp.accept = '.stp,.step,.igs,.iges,.brep,.stl,.dwg,.dxf,.STP,.STEP,.STL,.DWG,.DXF';
      inp.onchange = () => this.loadFileObjects([...inp.files]);
      inp.click();
    }
  }

  async loadFileObjects(files) {
    for (const f of files) {
      if (!SUPPORTED_EXT.test(f.name)) { this.toast(`„${f.name}“ wird nicht unterstützt (STEP, IGES, BREP, STL, DWG, DXF).`); continue; }
      this.loadOne({ name: f.name, buffer: await f.arrayBuffer() });
    }
  }

  // ------------------------------------------------------------------ Events
  bindUI() {
    const v = this.viewer;
    applyIcons();
    $('#btn-open').addEventListener('click', () => this.openDialog());
    $('#dz-open').addEventListener('click', (e) => { e.preventDefault(); this.openDialog(); });
    $$('[data-view]').forEach((b) => b.addEventListener('click', () => v.setView(b.dataset.view)));
    $('#btn-fit').addEventListener('click', () => v.fit(null));
    $('#btn-proj').addEventListener('click', () => this.toggleProjection());
    $$('#display-seg button').forEach((b) => b.addEventListener('click', () => this.setDisplay(b.dataset.display)));
    $('#btn-section').addEventListener('click', () => this.toggleSection());
    $$('#measurebar button').forEach((b) => b.addEventListener('click', () => this.setTool(b.dataset.tool)));
    $('#btn-measure-clear').addEventListener('click', () => this.measure.clearAll());
    $('#btn-help').addEventListener('click', () => { $('#help').hidden = false; });
    $('#help-close').addEventListener('click', () => { $('#help').hidden = true; });
    $('#help').addEventListener('click', (e) => { if (e.target.id === 'help') $('#help').hidden = true; });

    const q = $('#sel-quality'); q.value = this.quality;
    q.addEventListener('change', () => { this.quality = q.value; localStorage.setItem('tsv.quality', q.value); this.toast('Gilt für neu geladene Dateien.', 'info'); });

    // Schnitt
    $$('#section-axis button').forEach((b) => b.addEventListener('click', () => {
      $$('#section-axis button').forEach((x) => x.classList.toggle('active', x === b));
      v.setSection({ axis: b.dataset.axis });
    }));
    $('#section-pos').addEventListener('input', (e) => v.setSection({ t: e.target.value / 1000 }));
    $('#section-flip').addEventListener('click', () => v.setSection({ flip: !v.section.flip }));
    v.onSectionChange = (s) => { $('#section-val').textContent = s.enabled ? `${s.axis.toUpperCase()} = ${fmt(s.value, 2)}` : ''; };

    // Vergleich
    $$('#align-seg button').forEach((b) => b.addEventListener('click', () => {
      $$('#align-seg button').forEach((x) => x.classList.toggle('active', x === b));
      this.align = b.dataset.align; this.applyAlignment(true);
    }));
    $('#chk-compare-colors').addEventListener('change', (e) => this.setCompareColors(e.target.checked));
    $('#btn-dev-run').addEventListener('click', () => this.runDeviation());
    $('#btn-dev-off').addEventListener('click', () => this.stopDeviation());
    const recolor = () => {
      if (!this.compare.active) return;
      const tol = Math.max(0, parseFloat($('#dev-tol').value) || 0);
      const range = Math.max(tol * 1.01, parseFloat($('#dev-range').value) || 1);
      this.compare.colorize(tol, range);
    };
    $('#dev-tol').addEventListener('input', recolor);
    $('#dev-range').addEventListener('input', (e) => { e.target.dataset.touched = '1'; recolor(); });

    // Maus im Viewport
    const canvas = $('#canvas');
    let down = null;
    canvas.addEventListener('pointerdown', (e) => {
      down = { x: e.clientX, y: e.clientY, b: e.button };
      if (e.button === 0 && this.models.length) {
        const hit = v.pick(e.clientX, e.clientY);
        if (hit) v.setPivotDepth(hit.point);
      }
    });
    canvas.addEventListener('pointerup', (e) => {
      if (down && down.b === 0 && e.button === 0 && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) this.measure.onClick(e);
      down = null;
    });
    canvas.addEventListener('pointermove', (e) => { if (!down) this.measure.onPointerMove(e); });
    canvas.addEventListener('pointerleave', () => this.measure.onPointerLeave());
    canvas.addEventListener('dblclick', (e) => {
      if (this.measure.mode !== 'navigate') return;
      const hit = v.pick(e.clientX, e.clientY);
      if (hit) v.centerOn(hit.point);
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    // Drag & Drop
    let dragDepth = 0;
    document.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; $('#dropover').hidden = false; });
    document.addEventListener('dragleave', (e) => { e.preventDefault(); if (--dragDepth <= 0) { dragDepth = 0; $('#dropover').hidden = true; } });
    document.addEventListener('dragover', (e) => e.preventDefault());
    document.addEventListener('drop', (e) => {
      e.preventDefault(); dragDepth = 0; $('#dropover').hidden = true;
      const files = [...(e.dataTransfer.files || [])];
      if (files.length) this.loadFileObjects(files);
    });

    // Tastatur
    window.addEventListener('keydown', (e) => {
      if (e.target.matches('input, select, textarea')) return;
      if (e.metaKey || e.ctrlKey) {
        if (e.key === 'o' && !native) { e.preventDefault(); this.openDialog(); }
        return;
      }
      const k = e.key.toLowerCase();
      const views = { 0: 'iso', 1: 'front', 2: 'back', 3: 'left', 4: 'right', 5: 'top', 6: 'bottom' };
      if (views[e.key] !== undefined) return v.setView(views[e.key]);
      switch (k) {
        case 'f': v.fit(null); break;
        case 'o': this.toggleProjection(); break;
        case 'e': this.setDisplay(this.display === 'shaded' ? 'shaded-edges' : 'shaded'); break;
        case 's': this.toggleSection(); break;
        case 'n': this.setTool('navigate'); break;
        case 'd': case 'm': this.setTool('distance'); break;
        case 'w': this.setTool('faces'); break;
        case 'k': this.setTool('circle'); break;
        case 'i': this.setTool('info'); break;
        case '?': $('#help').hidden = !$('#help').hidden; break;
        case 'escape':
          if (!$('#help').hidden) { $('#help').hidden = true; break; }
          if (this.measure.picks.length) this.measure.cancel(); else this.setTool('navigate');
          break;
        case 'backspace': case 'delete': this.measure.removeLast(); break;
        default: return;
      }
      e.preventDefault();
    });
    window.addEventListener('keyup', (e) => { if (e.key === 'Alt' && this.measure.mouse) this.measure.onPointerMove({ clientX: this.measure.mouse.x, clientY: this.measure.mouse.y, altKey: false }); });
  }

  toggleProjection() {
    const ortho = this.viewer.toggleProjection();
    $('#btn-proj').innerHTML = ICONS[ortho ? 'ortho' : 'persp'];
    $('#btn-proj').dataset.tip = ortho ? 'Orthogonal → Perspektive · O' : 'Perspektive → Orthogonal · O';
  }

  command(name) {
    if (name === 'clear') this.clearAll();
    else if (name === 'fit') this.viewer.fit(null);
    else if (name === 'help') $('#help').hidden = false;
  }
}

function niceNumber(x) {
  if (!(x > 0)) return 1;
  const e = Math.pow(10, Math.floor(Math.log10(x)));
  const f = x / e;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * e;
}

const app = new App();
window.tsv = {
  openFiles: (list) => app.openFiles(list),
  command: (n) => app.command(n),
  app,
};

// Entwicklungsmodus im Browser: ?load=pfad1.stp,pfad2.stp
const qs = new URLSearchParams(location.search);
if (qs.get('load')) app.openFiles(qs.get('load').split(',').map((u) => ({ name: u.split('/').pop(), url: u })));
