import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';

THREE.Object3D.DEFAULT_UP.set(0, 0, 1); // CAD-Konvention: Z nach oben

const VIEWS = {
  iso:    { dir: [1, -1, 0.8],  up: [0, 0, 1] },
  front:  { dir: [0, -1, 0],    up: [0, 0, 1] },
  back:   { dir: [0, 1, 0],     up: [0, 0, 1] },
  left:   { dir: [-1, 0, 0],    up: [0, 0, 1] },
  right:  { dir: [1, 0, 0],     up: [0, 0, 1] },
  top:    { dir: [0, -1e-4, 1], up: [0, 0, 1] },
  bottom: { dir: [0, -1e-4, -1], up: [0, 0, 1] },
};

export class Viewer {
  constructor(canvas, container) {
    this.canvas = canvas;
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.localClippingEnabled = true;
    this.renderer.setClearColor(0x000000, 0);

    this.scene = new THREE.Scene();
    this.modelRoot = new THREE.Group();
    this.overlay = new THREE.Group();   // Messgrafik etc.
    this.scene.add(this.modelRoot, this.overlay);

    this.persp = new THREE.PerspectiveCamera(30, 1, 0.1, 1e7);
    this.ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -1e7, 1e7);
    this.camera = this.persp;
    this.persp.position.set(200, -200, 160);

    // Beleuchtung: Himmel/Boden + Kopflicht, das der Kamera folgt
    const hemi = new THREE.HemisphereLight(0xffffff, 0x50586a, 1.6);
    hemi.position.set(0, 0, 1);
    this.scene.add(hemi);
    this.rig = new THREE.Group();
    const key = new THREE.DirectionalLight(0xffffff, 1.7);
    key.position.set(0.6, 0.8, 1); key.target.position.set(0, 0, -1);
    const fill = new THREE.DirectionalLight(0xdfe8ff, 0.5);
    fill.position.set(-1, -0.4, 0.3); fill.target.position.set(0, 0, -1);
    this.rig.add(key, key.target, fill, fill.target);
    this.scene.add(this.rig);

    this.controls = new OrbitControls(this.camera, canvas);
    Object.assign(this.controls, {
      enableDamping: true, dampingFactor: 0.18, zoomToCursor: true, screenSpacePanning: true,
      rotateSpeed: 0.9, zoomSpeed: 1.1, panSpeed: 1.0,
    });
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };
    this.controls.addEventListener('change', () => this.requestRender());

    // Schnittebene
    this.clipPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);
    this.clipPlanes = [];   // wird von allen Materialien referenziert
    this.section = { enabled: false, axis: 'z', t: 0.5, flip: false };
    this.sectionOutline = new THREE.LineLoop(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xff6a5c, transparent: true, opacity: 0.8, depthTest: false }));
    this.sectionOutline.renderOrder = 5; this.sectionOutline.visible = false;
    this.scene.add(this.sectionOutline);

    this.pickables = () => [];
    this.renderHooks = [];
    this.dirty = true;
    this.anim = null;
    this.sceneBox = new THREE.Box3(new THREE.Vector3(-50, -50, -50), new THREE.Vector3(50, 50, 50));

    this._initAxes();
    this._raycaster = new THREE.Raycaster();
    this._resize();
    new ResizeObserver(() => this._resize()).observe(container);
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  requestRender() { this.dirty = true; }

  _resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (!w || !h) return;
    this.width = w; this.height = h;
    this.renderer.setSize(w, h, false);
    this.persp.aspect = w / h;
    this.persp.updateProjectionMatrix();
    const halfH = (this.ortho.top - this.ortho.bottom) / 2;
    this.ortho.left = -halfH * w / h; this.ortho.right = halfH * w / h;
    this.ortho.updateProjectionMatrix();
    this.requestRender();
  }

  // ---------- Szene-Ausdehnung ----------
  updateSceneBox() {
    const box = new THREE.Box3();
    this.modelRoot.traverseVisible((o) => {
      if ((o.isMesh || o.isLineSegments) && o.geometry && o.userData.part) {
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        if (o.geometry.boundingBox.isEmpty()) return;
        const b = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld);
        box.union(b);
      }
    });
    if (box.isEmpty()) box.set(new THREE.Vector3(-50, -50, -50), new THREE.Vector3(50, 50, 50));
    this.sceneBox = box;
    if (this.section.enabled) this.updateSection();
    return box;
  }

  _updateClipping() {
    const sphere = this.sceneBox.getBoundingSphere(new THREE.Sphere());
    const r = Math.max(sphere.radius, 1e-3);
    const cam = this.camera;
    const dir = cam.getWorldDirection(new THREE.Vector3());
    const d = dir.dot(sphere.center.clone().sub(cam.position));
    if (cam.isPerspectiveCamera) {
      cam.near = Math.max(d - r * 1.5, r * 0.0005);
      cam.far = Math.max(d + r * 1.5, cam.near * 10);
    } else {
      cam.near = d - r * 1.5;
      cam.far = d + r * 1.5;
    }
    cam.updateProjectionMatrix();
  }

  // ---------- Kamera ----------
  fit(viewName = null, animate = true) {
    this.modelRoot.updateMatrixWorld(true);
    const box = this.updateSceneBox();
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const r = Math.max(sphere.radius, 1e-3);
    let dir, up;
    if (viewName && VIEWS[viewName]) {
      dir = new THREE.Vector3(...VIEWS[viewName].dir).normalize();
      up = new THREE.Vector3(...VIEWS[viewName].up);
    } else {
      dir = this.camera.position.clone().sub(this.controls.target).normalize();
      if (!isFinite(dir.x) || dir.lengthSq() < 0.5) dir = new THREE.Vector3(...VIEWS.iso.dir).normalize();
      up = this.camera.up.clone();
    }
    const fov = THREE.MathUtils.degToRad(this.persp.fov);
    const aspect = this.width / this.height;
    const fitFov = aspect < 1 ? 2 * Math.atan(Math.tan(fov / 2) * aspect) : fov;
    const dist = r / Math.sin(fitFov / 2) * 1.08;
    const target = sphere.center.clone();
    const pos = target.clone().addScaledVector(dir, dist);
    const orthoHalf = r * 1.1 / Math.min(1, aspect);
    this._animateTo(pos, target, up, orthoHalf, animate);
  }

  setView(name) { this.fit(name, true); }

  _animateTo(pos, target, up, orthoHalf, animate) {
    const cam = this.camera;
    const from = { pos: cam.position.clone(), target: this.controls.target.clone(), zoom: cam.zoom, half: (this.ortho.top - this.ortho.bottom) / 2 };
    const finish = () => {
      cam.position.copy(pos); this.controls.target.copy(target); cam.up.copy(up);
      if (cam.isOrthographicCamera) this._setOrthoHalf(orthoHalf, 1);
      cam.lookAt(target); this.controls.update(); this.anim = null; this.requestRender();
    };
    if (!animate) return finish();
    // Wenn zur Kamera kollineare Richtung: kurze Bahn über Kugel statt Lerp durch den Zielpunkt
    const start = performance.now(), dur = 380;
    const r0 = from.pos.clone().sub(from.target), r1 = pos.clone().sub(target);
    const l0 = r0.length(), l1 = r1.length();
    const q0 = new THREE.Quaternion(), q1 = new THREE.Quaternion().setFromUnitVectors(r0.clone().normalize(), r1.clone().normalize());
    this.anim = (now) => {
      let t = Math.min(1, (now - start) / dur);
      t = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      const q = q0.clone().slerp(q1, t);
      const off = r0.clone().normalize().applyQuaternion(q).multiplyScalar(l0 + (l1 - l0) * t);
      const tg = from.target.clone().lerp(target, t);
      cam.position.copy(tg).add(off);
      this.controls.target.copy(tg);
      if (cam.isOrthographicCamera) this._setOrthoHalf(from.half / from.zoom + (orthoHalf - from.half / from.zoom) * t, 1);
      cam.lookAt(tg);
      if (t >= 1) finish();
      this.requestRender();
    };
  }

  _setOrthoHalf(half, zoom) {
    const a = this.width / this.height;
    Object.assign(this.ortho, { top: half, bottom: -half, left: -half * a, right: half * a, zoom });
    this.ortho.updateProjectionMatrix();
  }

  toggleProjection() {
    const from = this.camera;
    const target = this.controls.target.clone();
    const d = from.position.distanceTo(target);
    const fov = THREE.MathUtils.degToRad(this.persp.fov);
    if (from.isPerspectiveCamera) {
      const half = d * Math.tan(fov / 2);
      this.ortho.position.copy(from.position); this.ortho.up.copy(from.up);
      this._setOrthoHalf(half, 1);
      this.camera = this.ortho;
    } else {
      const half = (this.ortho.top - this.ortho.bottom) / 2 / this.ortho.zoom;
      const nd = half / Math.tan(fov / 2);
      const dir = from.position.clone().sub(target).normalize();
      this.persp.position.copy(target).addScaledVector(dir, nd); this.persp.up.copy(from.up);
      this.camera = this.persp;
    }
    this.camera.lookAt(target);
    this.controls.object = this.camera;
    this.controls.update();
    this.requestRender();
    return this.camera.isOrthographicCamera;
  }

  // Drehpunkt auf Trefferpunkt verlegen (ohne Sprung: entlang der Blickachse)
  setPivotDepth(point) {
    const cam = this.camera;
    const fwd = cam.getWorldDirection(new THREE.Vector3());
    const depth = point.clone().sub(cam.position).dot(fwd);
    if (depth <= 0) return;
    this.controls.target.copy(cam.position).addScaledVector(fwd, depth);
    this.controls.update();
  }

  centerOn(point) {
    const cam = this.camera;
    const offset = cam.position.clone().sub(this.controls.target);
    const pos = point.clone().add(offset);
    this._animateTo(pos, point.clone(), cam.up.clone(), (this.ortho.top - this.ortho.bottom) / 2 / this.ortho.zoom, true);
  }

  // ---------- Schnitt ----------
  setSection(opts) {
    Object.assign(this.section, opts);
    this.updateSection();
  }

  updateSection() {
    const s = this.section;
    this.clipPlanes.length = 0;
    this.sectionOutline.visible = s.enabled;
    if (s.enabled) {
      const ai = { x: 0, y: 1, z: 2 }[s.axis];
      const min = this.sceneBox.min.getComponent(ai), max = this.sceneBox.max.getComponent(ai);
      const pad = (max - min) * 0.001;
      const value = min - pad + (max - min + 2 * pad) * s.t;
      const n = new THREE.Vector3(); n.setComponent(ai, s.flip ? 1 : -1);
      this.clipPlane.set(n, s.flip ? -value : value);
      this.clipPlanes.push(this.clipPlane);
      this.section.value = value;
      // Umriss der Schnittebene
      const b = this.sceneBox, m = 0.04;
      const sx = (b.max.x - b.min.x) * m, sy = (b.max.y - b.min.y) * m, sz = (b.max.z - b.min.z) * m;
      let pts;
      if (ai === 0) pts = [[value, b.min.y - sy, b.min.z - sz], [value, b.max.y + sy, b.min.z - sz], [value, b.max.y + sy, b.max.z + sz], [value, b.min.y - sy, b.max.z + sz]];
      else if (ai === 1) pts = [[b.min.x - sx, value, b.min.z - sz], [b.max.x + sx, value, b.min.z - sz], [b.max.x + sx, value, b.max.z + sz], [b.min.x - sx, value, b.max.z + sz]];
      else pts = [[b.min.x - sx, b.min.y - sy, value], [b.max.x + sx, b.min.y - sy, value], [b.max.x + sx, b.max.y + sy, value], [b.min.x - sx, b.max.y + sy, value]];
      this.sectionOutline.geometry.setFromPoints(pts.map((p) => new THREE.Vector3(...p)));
    }
    this.onSectionChange && this.onSectionChange(s);
    this.requestRender();
  }

  isClipped(p) {
    return this.section.enabled && this.clipPlane.distanceToPoint(p) < 0;
  }

  // ---------- Picking ----------
  _ndc(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    return new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  }

  getRay(clientX, clientY) {
    this._raycaster.setFromCamera(this._ndc(clientX, clientY), this.camera);
    return this._raycaster.ray.clone();
  }

  pick(clientX, clientY) {
    const rc = this._raycaster;
    rc.setFromCamera(this._ndc(clientX, clientY), this.camera);
    rc.firstHitOnly = false;
    const objs = this.pickables();
    if (!objs.length) return null;
    const hits = rc.intersectObjects(objs, false);
    for (const h of hits) {
      if (this.isClipped(h.point)) continue;
      const mesh = h.object;
      const part = mesh.userData.part;
      if (!part || !part.visible || !part.model.visible) continue;
      const n = h.face ? h.face.normal.clone().transformDirection(mesh.matrixWorld) : new THREE.Vector3(0, 0, 1);
      if (mesh.userData.isBack) n.negate();
      return { point: h.point.clone(), normal: n, faceIndex: h.faceIndex, part, distance: h.distance, ray: rc.ray.clone() };
    }
    return null;
  }

  // Kantenobjekte nahe dem Strahl (für Kantenfang)
  pickEdges(clientX, clientY, objects, threshold) {
    const rc = this._raycaster;
    rc.setFromCamera(this._ndc(clientX, clientY), this.camera);
    rc.params.Line = { threshold };
    rc.firstHitOnly = false;
    const hits = rc.intersectObjects(objects, false);
    return hits.filter((h) => !this.isClipped(h.point));
  }

  worldPerPixel(point) {
    const cam = this.camera;
    if (cam.isOrthographicCamera) return (cam.top - cam.bottom) / cam.zoom / this.height;
    const d = point ? point.clone().sub(cam.position).dot(cam.getWorldDirection(new THREE.Vector3())) : cam.position.distanceTo(this.controls.target);
    return 2 * Math.max(d, 1e-6) * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) / this.height;
  }

  toScreen(p) {
    const v = p.clone().project(this.camera);
    return { x: (v.x + 1) / 2 * this.width, y: (1 - v.y) / 2 * this.height, visible: v.z > -1 && v.z < 1 };
  }

  // ---------- Achsenkreuz ----------
  _initAxes() {
    this.axScene = new THREE.Scene();
    this.axCam = new THREE.OrthographicCamera(-1.6, 1.6, 1.6, -1.6, -10, 10);
    const mk = (dir, color) => {
      const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(...dir)]);
      const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color, linewidth: 2 }));
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.28, 16), new THREE.MeshBasicMaterial({ color }));
      cone.position.set(...dir.map((x) => x * 0.95));
      cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...dir));
      this.axScene.add(l, cone);
    };
    mk([1, 0, 0], 0xff5a5a); mk([0, 1, 0], 0x5adc6e); mk([0, 0, 1], 0x5a9aff);
    this.axEl = document.getElementById('axes');
    this.axLabels = [['X', [1.3, 0, 0], '#ff7a7a', 'right'], ['Y', [0, 1.3, 0], '#7ae68a', 'back'], ['Z', [0, 0, 1.3], '#7ab0ff', 'top']].map(([t, p, c, view]) => {
      const el = document.createElement('div');
      el.className = 'ax'; el.textContent = t; el.style.color = c;
      el.title = 'Ansicht ' + t;
      el.addEventListener('click', () => this.setView(view));
      this.axEl.appendChild(el);
      return { el, p: new THREE.Vector3(...p) };
    });
  }

  _renderAxes() {
    const size = 120, pr = this.renderer.getPixelRatio();
    const q = this.camera.quaternion;
    this.axCam.position.set(0, 0, 5).applyQuaternion(q);
    this.axCam.quaternion.copy(q);
    this.axCam.updateMatrixWorld();
    this.renderer.setScissorTest(true);
    this.renderer.setScissor(0, 0, size, size);
    this.renderer.setViewport(0, 0, size, size);
    this.renderer.clearDepth();
    this.renderer.render(this.axScene, this.axCam);
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, this.width, this.height);
    for (const l of this.axLabels) {
      const v = l.p.clone().project(this.axCam);
      l.el.style.left = ((v.x + 1) / 2 * size) + 'px';
      l.el.style.top = ((1 - v.y) / 2 * size) + 'px';
    }
    void pr;
  }

  // ---------- Render-Schleife ----------
  _loop(now) {
    requestAnimationFrame(this._loop);
    if (this.anim) this.anim(now);
    const changed = this.controls.update();
    if (!this.dirty && !changed) return;
    this.dirty = false;
    this.rig.position.copy(this.camera.position);
    this.rig.quaternion.copy(this.camera.quaternion);
    this._updateClipping();
    this.renderer.autoClear = true;
    this.renderer.render(this.scene, this.camera);
    this.renderer.autoClear = false;
    this._renderAxes();
    for (const h of this.renderHooks) h();
  }
}
