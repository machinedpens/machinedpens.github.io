/* Real 3D Pattern Forge stage: PBR titanium pen, milled relief, studio IBL, CNC pass. */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const R = window.PatternRecipe;
const M = window.PatternMaps;

const PEN_CENTER = [-0.12, 0.01, 0];
const PRESETS = {
  hero: { pos: [0.78, 0.36, 2.62], target: PEN_CENTER, auto: false },
  macro: { pos: [-0.08, 0.08, 0.34], target: [-0.16, 0.01, 0.02], auto: false },
  side: { pos: [-0.12, 0.12, 2.78], target: PEN_CENTER, auto: false },
  turntable: { pos: [0.82, 0.34, 2.58], target: PEN_CENTER, auto: true }
};

function textureFromBake(bake, key, colorSpace) {
  const tex = new THREE.DataTexture(bake[key], bake.width, bake.height, THREE.RGBAFormat);
  tex.colorSpace = colorSpace || THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  tex.flipY = false;
  tex.anisotropy = 8;
  return tex;
}

function makeStudioEnv(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const studio = new THREE.Scene();
  studio.background = new THREE.Color(0x07080a);

  const room = new RoomEnvironment();
  const roomEnv = pmrem.fromScene(room, 0.04).texture;

  const dark = new THREE.Mesh(
    new THREE.SphereGeometry(12, 24, 16),
    new THREE.MeshBasicMaterial({ color: 0x090a0c, side: THREE.BackSide })
  );
  studio.add(dark);

  function softbox(w, h, color, intensity, pos, rot) {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: color })
    );
    mesh.material.color.multiplyScalar(intensity);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.rotation.set(rot[0], rot[1], rot[2]);
    studio.add(mesh);
  }

  softbox(6.5, 2.2, 0xfff4e8, 6.5, [0, 4.2, 1.4], [-Math.PI / 2.4, 0, 0]);
  softbox(1.4, 5.2, 0xd7e6ff, 4.2, [-4.4, 1.2, 0.6], [0, Math.PI / 2.3, 0]);
  softbox(1.1, 4.4, 0xffd7b0, 2.4, [4.6, 0.8, -0.4], [0, -Math.PI / 2.1, 0]);
  softbox(3.2, 0.35, 0xffffff, 8.5, [0.2, 0.2, -3.8], [0.15, 0, 0]);
  softbox(2.4, 2.4, 0x9eb6d4, 1.1, [0, -3.4, 0], [Math.PI / 2, 0, 0]);

  const env = pmrem.fromScene(studio, 0.02).texture;
  pmrem.dispose();
  room.dispose?.();
  return { env: env, roomEnv: roomEnv };
}

function lathe(points, segs) {
  const pts = points.map(function (p) { return new THREE.Vector2(p[0], p[1]); });
  return new THREE.LatheGeometry(pts, segs || 96);
}

function hexScrew() {
  const g = new THREE.Group();
  const head = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0064, 0.0064, 0.003, 6),
    null
  );
  head.rotation.z = Math.PI / 2;
  const socket = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0024, 0.0024, 0.0032, 6),
    new THREE.MeshStandardMaterial({ color: 0x1a1c1f, metalness: 0.4, roughness: 0.55 })
  );
  socket.rotation.z = Math.PI / 2;
  socket.position.x = -0.0004;
  g.add(head);
  g.add(socket);
  g.userData.head = head;
  return g;
}

function buildClip(mat) {
  const group = new THREE.Group();
  /* Pen local: +Y is the finial, -Y is the nose. After the pen rolls onto its side,
     local -X becomes world up, so the clip sits on top of the barrel. */
  const mountY = 0.414;
  const bladeLen = 0.172;
  const topX = -0.0592;

  const shape = new THREE.Shape();
  shape.moveTo(0, -0.009);
  shape.lineTo(0.15, -0.0082);
  shape.quadraticCurveTo(0.168, -0.008, 0.172, 0);
  shape.quadraticCurveTo(0.168, 0.008, 0.15, 0.0082);
  shape.lineTo(0, 0.009);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.0056,
    bevelEnabled: true,
    bevelThickness: 0.0008,
    bevelSize: 0.0007,
    bevelSegments: 2,
    curveSegments: 10
  });
  /* Shape X = length, Y = width, Z = thickness.
     Map length onto -Y (toward the nose), width onto Z, thickness onto -X (outward). */
  geo.rotateZ(-Math.PI / 2);
  geo.rotateY(Math.PI / 2);
  const blade = new THREE.Mesh(geo, mat);
  blade.castShadow = true;
  blade.position.set(topX, mountY, 0);
  group.add(blade);

  const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.02, 0.03), mat);
  bridge.position.set(-0.051, mountY - 0.002, 0);
  bridge.castShadow = true;
  group.add(bridge);

  const s1 = hexScrew();
  s1.userData.head.material = mat;
  s1.position.set(-0.058, mountY - 0.002, 0.007);
  const s2 = hexScrew();
  s2.userData.head.material = mat;
  s2.position.set(-0.058, mountY - 0.002, -0.007);
  group.add(s1);
  group.add(s2);
  return group;
}

function buildTool() {
  const tool = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: 0xc5ccd3, metalness: 1, roughness: 0.22 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x8b939c, metalness: 1, roughness: 0.3 });
  const shank = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.07, 20), steel);
  shank.position.y = 0.07;
  const collet = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.01, 0.018, 18), dark);
  collet.position.y = 0.112;
  const flute = new THREE.Mesh(new THREE.CylinderGeometry(0.0062, 0.0054, 0.028, 12), steel);
  flute.position.y = 0.02;
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.0054, 0.01, 12), steel);
  tip.position.y = 0.002;
  tool.add(shank, collet, flute, tip);
  const glow = new THREE.PointLight(0xffb15a, 0, 0.18);
  glow.position.y = 0.01;
  tool.add(glow);
  tool.userData.glow = glow;
  tool.visible = false;
  return tool;
}

function PenView(canvas) {
  this.canvas = canvas;
  this.recipe = R.defaultRecipe(1);
  this.prompt = "";
  this.rotation = 0.22;
  this.mill = 1;
  this.milling = false;
  this.cutterU = 0;
  this.spin = 0.08;
  this.raf = 0;
  this.last = 0;
  this.audioOn = false;
  this.audio = null;
  this.chaos = false;
  this.stampUntil = 0;
  this.preset = "hero";
  this.reduced = false;
  this.ready = false;
  this.failed = false;
  try { this.reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) {}
  this._mapsDirty = true;
  this._millBakeAt = -1;
  this._initThree();
}

PenView.prototype._initThree = function () {
  const canvas = this.canvas;
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas: canvas,
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance"
    });
  } catch (err) {
    this.failed = true;
    this._fail("WebGL is required for the 3D Pattern Forge.");
    return;
  }
  if (!renderer.getContext()) {
    this.failed = true;
    this._fail("WebGL is required for the 3D Pattern Forge.");
    return;
  }

  this.renderer = renderer;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.setClearColor(0x0b0c0e, 1);

  this.scene = new THREE.Scene();
  this.scene.background = new THREE.Color(0x0b0c0e);
  this.scene.fog = new THREE.Fog(0x0b0c0e, 4.2, 8.0);

  this.camera = new THREE.PerspectiveCamera(30, 1.6, 0.02, 20);
  this.controls = new OrbitControls(this.camera, canvas);
  this.controls.enableDamping = true;
  this.controls.dampingFactor = 0.07;
  this.controls.minDistance = 0.16;
  this.controls.maxDistance = 4.2;
  this.controls.maxPolarAngle = Math.PI * 0.92;
  this.controls.minPolarAngle = 0.08;
  this.controls.target.set(PEN_CENTER[0], PEN_CENTER[1], PEN_CENTER[2]);
  this.controls.autoRotateSpeed = 1.35;

  const envPack = makeStudioEnv(renderer);
  this.scene.environment = envPack.env;
  this.scene.environmentIntensity = 1.05;

  const hemi = new THREE.HemisphereLight(0xdde6f2, 0x0a0b0d, 0.22);
  this.scene.add(hemi);
  const key = new THREE.DirectionalLight(0xfff1de, 2.1);
  key.position.set(0.7, 1.1, 0.8);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.near = 0.2;
  key.shadow.camera.far = 4;
  key.shadow.camera.left = -1;
  key.shadow.camera.right = 1;
  key.shadow.camera.top = 1;
  key.shadow.camera.bottom = -1;
  this.scene.add(key);
  const fill = new THREE.DirectionalLight(0xb9c8de, 0.55);
  fill.position.set(-0.8, 0.4, 0.5);
  this.scene.add(fill);
  const rim = new THREE.DirectionalLight(0xffe2c4, 1.15);
  rim.position.set(-0.2, 0.35, -0.9);
  this.scene.add(rim);

  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(1.6, 64),
    new THREE.MeshBasicMaterial({ color: 0x0a0b0d })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.078;
  floor.receiveShadow = true;
  this.scene.add(floor);
  this.floor = floor;

  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(1.6, 48),
    new THREE.ShadowMaterial({ opacity: 0.38 })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = -0.0774;
  shadow.receiveShadow = true;
  this.scene.add(shadow);

  this.pen = new THREE.Group();
  this.scene.add(this.pen);
  this.hardwareMat = new THREE.MeshPhysicalMaterial({
    color: 0xc6c8cc,
    metalness: 1,
    roughness: 0.27,
    envMapIntensity: 1.2,
    clearcoat: 0.08,
    clearcoatRoughness: 0.4
  });
  this.barrelMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    metalness: 1,
    roughness: 0.32,
    envMapIntensity: 1.18,
    displacementScale: 0.006,
    displacementBias: -0.0045,
    normalScale: new THREE.Vector2(1.15, 1.15),
    aoMapIntensity: 0.85
  });
  this.darkMat = new THREE.MeshStandardMaterial({ color: 0x1b1d21, metalness: 0.7, roughness: 0.55 });
  this.tipMat = new THREE.MeshStandardMaterial({ color: 0xd8c48a, metalness: 1, roughness: 0.22 });
  this.ballMat = new THREE.MeshStandardMaterial({ color: 0x2a2c30, metalness: 1, roughness: 0.18 });

  this._buildPen();
  this.tool = buildTool();
  this.scene.add(this.tool);

  const sparkGeo = new THREE.BufferGeometry();
  this._sparkMax = 220;
  this._sparkPos = new Float32Array(this._sparkMax * 3);
  this._sparkLife = new Float32Array(this._sparkMax);
  this._sparkVel = [];
  sparkGeo.setAttribute("position", new THREE.BufferAttribute(this._sparkPos, 3));
  this.sparks = new THREE.Points(sparkGeo, new THREE.PointsMaterial({
    color: 0xffc56a,
    size: 0.012,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  }));
  this.scene.add(this.sparks);

  const chipGeo = new THREE.BufferGeometry();
  this._chipMax = 160;
  this._chipPos = new Float32Array(this._chipMax * 3);
  this._chipLife = new Float32Array(this._chipMax);
  this._chipVel = [];
  chipGeo.setAttribute("position", new THREE.BufferAttribute(this._chipPos, 3));
  this.chips = new THREE.Points(chipGeo, new THREE.PointsMaterial({
    color: 0xd5dbe2,
    size: 0.009,
    transparent: true,
    opacity: 0.9,
    depthWrite: false
  }));
  this.scene.add(this.chips);

  this._bindRoll();
  this.setPreset("hero");
  this.resize();
  this.ready = true;
  const self = this;
  window.addEventListener("resize", function () { self.resize(); });
};

PenView.prototype._fail = function (msg) {
  const note = document.getElementById("pf-webgl-error");
  if (note) {
    note.hidden = false;
    note.textContent = msg;
  }
};

PenView.prototype._buildPen = function () {
  const hw = this.hardwareMat;
  const segs = 96;

  const nosePts = [
    [0.0032, -0.69],
    [0.0064, -0.678],
    [0.0072, -0.668],
    [0.0088, -0.662],
    [0.0104, -0.648],
    [0.0122, -0.642],
    [0.0146, -0.624],
    [0.0164, -0.616],
    [0.0192, -0.592],
    [0.021, -0.584],
    [0.0248, -0.552],
    [0.0272, -0.544],
    [0.031, -0.512],
    [0.0334, -0.504],
    [0.0372, -0.47],
    [0.0394, -0.462],
    [0.0428, -0.438],
    [0.0446, -0.43]
  ];
  const nose = new THREE.Mesh(lathe(nosePts, segs), hw);
  nose.castShadow = true;
  this.pen.add(nose);
  this.nose = nose;

  const refill = new THREE.Mesh(new THREE.CylinderGeometry(0.0031, 0.0026, 0.028, 16), this.tipMat);
  refill.position.y = -0.704;
  this.pen.add(refill);
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.0034, 18, 14), this.ballMat);
  ball.position.y = -0.72;
  this.pen.add(ball);

  const barrelGeo = new THREE.CylinderGeometry(0.0452, 0.0452, 0.62, 256, 192, false);
  barrelGeo.translate(0, -0.12, 0);
  const barrel = new THREE.Mesh(barrelGeo, this.barrelMat);
  barrel.castShadow = true;
  barrel.receiveShadow = true;
  this.pen.add(barrel);
  this.barrel = barrel;

  const inner = new THREE.Mesh(
    new THREE.CylinderGeometry(0.034, 0.034, 0.60, 48, 1, true),
    this.darkMat
  );
  inner.position.y = -0.12;
  this.pen.add(inner);

  function ring(y, r0, r1, h) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r0, r1, h, 80), hw);
    m.position.y = y;
    m.castShadow = true;
    return m;
  }
  this.pen.add(ring(-0.428, 0.0464, 0.0464, 0.008));
  this.pen.add(ring(0.192, 0.0468, 0.0462, 0.01));
  this.pen.add(ring(0.206, 0.043, 0.043, 0.006));

  const mech = new THREE.Mesh(lathe([
    [0.0438, 0.21],
    [0.0462, 0.214],
    [0.0462, 0.392],
    [0.0448, 0.4],
    [0.0448, 0.418]
  ], segs), hw);
  mech.castShadow = true;
  this.pen.add(mech);

  const slot = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.118, 0.018), this.darkMat);
  slot.position.set(0, 0.312, 0.041);
  this.pen.add(slot);

  const bolt = new THREE.Group();
  const stud = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.028, 24), hw);
  stud.rotation.x = Math.PI / 2;
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.0132, 0.0124, 0.006, 24), hw);
  cap.rotation.x = Math.PI / 2;
  cap.position.z = 0.016;
  const knurl = new THREE.Mesh(new THREE.TorusGeometry(0.0112, 0.0011, 8, 28), hw);
  knurl.position.z = 0.01;
  bolt.add(stud, cap, knurl);
  bolt.position.set(0, 0.292, 0.05);
  this.pen.add(bolt);
  this.bolt = bolt;

  const finial = new THREE.Mesh(lathe([
    [0.0, 0.47],
    [0.018, 0.468],
    [0.036, 0.458],
    [0.0435, 0.446],
    [0.0456, 0.432],
    [0.0456, 0.418],
    [0.0, 0.418]
  ], segs), hw);
  finial.castShadow = true;
  this.pen.add(finial);

  this.clip = buildClip(hw);
  this.pen.add(this.clip);

  this.pen.rotation.z = -Math.PI / 2;
  this.pen.position.y = 0.01;
};

PenView.prototype._bindRoll = function () {
  const self = this;
  const c = this.canvas;
  let rolling = false;
  let lastX = 0;
  c.addEventListener("pointerdown", function (e) {
    if (e.shiftKey || e.button === 2 || e.altKey) {
      rolling = true;
      lastX = e.clientX;
      self.controls.enabled = false;
      c.setPointerCapture(e.pointerId);
    }
  });
  c.addEventListener("pointermove", function (e) {
    if (!rolling) return;
    self.pen.rotateX((e.clientX - lastX) * 0.01);
    lastX = e.clientX;
  });
  function endRoll() {
    rolling = false;
    self.controls.enabled = true;
  }
  c.addEventListener("pointerup", endRoll);
  c.addEventListener("pointercancel", endRoll);
  c.addEventListener("contextmenu", function (e) { e.preventDefault(); });
};

PenView.prototype.resize = function () {
  if (!this.renderer) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const rect = this.canvas.getBoundingClientRect();
  const w = Math.max(320, Math.floor(rect.width));
  const h = Math.max(240, Math.floor(rect.height));
  this.renderer.setPixelRatio(dpr);
  this.renderer.setSize(w, h, false);
  this.camera.aspect = w / h;
  this.camera.updateProjectionMatrix();
  this.cssW = w;
  this.cssH = h;
};

PenView.prototype.setPrompt = function (prompt) {
  this.prompt = prompt || "";
  this._mapsDirty = true;
};

PenView.prototype.setRecipe = function (recipe) {
  this.recipe = R.validateRecipe(recipe);
  this._mapsDirty = true;
};

PenView.prototype.setMill = function (v) {
  this.mill = Math.max(0, Math.min(1, v));
  this._mapsDirty = true;
};

PenView.prototype.setPreset = function (name) {
  const p = PRESETS[name] || PRESETS.hero;
  this.preset = PRESETS[name] ? name : "hero";
  if (!this.camera) return;
  this.camera.position.set(p.pos[0], p.pos[1], p.pos[2]);
  this.controls.target.set(p.target[0], p.target[1], p.target[2]);
  this.controls.autoRotate = !!p.auto && !this.reduced;
  this.controls.update();
};

PenView.prototype.startMill = function () {
  this.milling = true;
  this.mill = this.reduced ? 1 : 0;
  this.cutterU = 0;
  this.stampUntil = 0;
  this.millStarted = performance.now();
  this._mapsDirty = true;
  this._clearParticles();
  if (this.reduced) {
    this.milling = false;
    this.stampUntil = performance.now() + 2200;
  }
  this.ensureLoop();
  if (this.audioOn) this.startAudio();
};

PenView.prototype.ensureLoop = function () {
  if (this.raf || this.failed) return;
  const self = this;
  this.last = performance.now();
  function frame(t) {
    self.raf = requestAnimationFrame(frame);
    self.tick(t);
  }
  this.raf = requestAnimationFrame(frame);
};

PenView.prototype.tick = function (t) {
  const dt = Math.min(0.05, (t - this.last) / 1000);
  this.last = t;
  if (this.milling) {
    const dur = (this.chaos ? 2.1 : 2.7) * 1000;
    this.mill = Math.min(1, (t - (this.millStarted || t)) / dur);
    this.cutterU = this.mill;
    this._spawnMillBits();
    if (this.mill >= 1) {
      this.milling = false;
      this.stampUntil = t + 2400;
      this.stopAudio();
      this._mapsDirty = true;
    } else if (Math.abs(this.mill - this._millBakeAt) > 0.012) {
      this._mapsDirty = true;
    }
  }
  if (!this.milling && !this.controls.autoRotate && !this.reduced) {
    this.pen.rotateX(this.spin * dt * 0.15);
  }
  this._stepParticles(dt);
  this._updateTool(t);
  this.controls.update();
  this.draw(t);
};

PenView.prototype._mapSize = function () {
  const mobile = (this.cssW || 800) < 640;
  return mobile ? { width: 512, height: 256 } : { width: 1024, height: 512 };
};

PenView.prototype._recipeKey = function (size) {
  const r = this.recipe;
  return [r.family, r.depth, r.spacing, r.twist, r.scale, r.voltage, r.twoTone, r.accentVoltage, r.seed, r.finish, this.prompt, size.width, size.height].join("|");
};

PenView.prototype._applyMaps = function () {
  if (!this.ready) return;
  const size = this.milling ? { width: 512, height: 256 } : this._mapSize();
  const key = this._recipeKey(size);
  if (this._bakeKey !== key) {
    this._fullBake = M.bakeMaps(this.recipe, { width: size.width, height: size.height, mill: 1, prompt: this.prompt });
    this._blankBake = M.bakeMaps(this.recipe, { width: size.width, height: size.height, mill: 0, prompt: this.prompt });
    this._bakeKey = key;
  }
  const bake = this.mill >= 0.999 ? this._fullBake : M.compositeMill(this._fullBake, this._blankBake, this.mill);
  this._millBakeAt = this.mill;
  this._mapsDirty = false;

  const dispose = function (tex) { if (tex) tex.dispose(); };
  dispose(this.barrelMat.map);
  dispose(this.barrelMat.normalMap);
  dispose(this.barrelMat.roughnessMap);
  dispose(this.barrelMat.metalnessMap);
  dispose(this.barrelMat.aoMap);
  dispose(this.barrelMat.displacementMap);

  const albedo = textureFromBake(bake, "albedo", THREE.SRGBColorSpace);
  const normal = textureFromBake(bake, "normal");
  const rough = textureFromBake(bake, "roughness");
  const metal = textureFromBake(bake, "metalness");
  const ao = textureFromBake(bake, "ao");
  const disp = textureFromBake(bake, "displacement");

  this.barrelMat.map = albedo;
  this.barrelMat.normalMap = normal;
  this.barrelMat.roughnessMap = rough;
  this.barrelMat.metalnessMap = metal;
  this.barrelMat.aoMap = ao;
  this.barrelMat.displacementMap = disp;
  this.barrelMat.displacementScale = 0.0022 + this.recipe.depth * 0.0036;
  this.barrelMat.displacementBias = -this.barrelMat.displacementScale * 0.72;
  this.barrelMat.needsUpdate = true;

  const mat = bake.material;
  const col = new THREE.Color("rgb(" + mat.land[0] + "," + mat.land[1] + "," + mat.land[2] + ")");
  this.hardwareMat.color.copy(col);
  this.hardwareMat.roughness = mat.roughness;
  this.hardwareMat.metalness = mat.metalness;
  this.hardwareMat.envMapIntensity = mat.env;
  this.barrelMat.color.set(0xffffff);
  this.barrelMat.metalness = 1;
  this.barrelMat.roughness = 1;
};

PenView.prototype._updateTool = function (t) {
  if (!this.tool) return;
  const on = this.milling || this.mill < 1;
  this.tool.visible = on && !this.reduced;
  if (!this.tool.visible) return;
  const x = -0.43 + this.cutterU * 0.62;
  const shake = this.chaos ? Math.sin(t / 28) * 0.004 : 0;
  this.tool.position.set(x, 0.058 + shake, 0.0);
  this.tool.rotation.y = t * 0.04;
  this.tool.userData.glow.intensity = this.chaos ? 1.8 : 0.9;
  if (this.chaos) this.pen.position.y = 0.01 + Math.sin(t / 28) * 0.003;
  else this.pen.position.y = 0.01;
};

PenView.prototype._clearParticles = function () {
  this._sparkLife.fill(0);
  this._chipLife.fill(0);
  this._sparkVel = [];
  this._chipVel = [];
};

PenView.prototype._spawnMillBits = function () {
  const x = -0.43 + this.cutterU * 0.62;
  const nSpark = this.chaos ? 8 : 4;
  const nChip = this.chaos ? 6 : 3;
  let i, idx;
  for (i = 0; i < nSpark; i++) {
    idx = this._sparkLife.findIndex(function (v) { return v <= 0; });
    if (idx < 0) break;
    this._sparkLife[idx] = 0.25 + Math.random() * 0.35;
    this._sparkPos[idx * 3] = x + (Math.random() - 0.5) * 0.02;
    this._sparkPos[idx * 3 + 1] = 0.05 + Math.random() * 0.01;
    this._sparkPos[idx * 3 + 2] = (Math.random() - 0.5) * 0.03;
    this._sparkVel[idx] = {
      x: (Math.random() - 0.2) * 0.35,
      y: 0.12 + Math.random() * 0.28,
      z: (Math.random() - 0.5) * 0.4
    };
  }
  for (i = 0; i < nChip; i++) {
    idx = this._chipLife.findIndex(function (v) { return v <= 0; });
    if (idx < 0) break;
    this._chipLife[idx] = 0.4 + Math.random() * 0.4;
    this._chipPos[idx * 3] = x;
    this._chipPos[idx * 3 + 1] = 0.048;
    this._chipPos[idx * 3 + 2] = (Math.random() - 0.5) * 0.02;
    this._chipVel[idx] = {
      x: 0.08 + Math.random() * 0.18,
      y: 0.08 + Math.random() * 0.16,
      z: (Math.random() - 0.5) * 0.22
    };
  }
};

PenView.prototype._stepParticles = function (dt) {
  let i, v;
  for (i = 0; i < this._sparkMax; i++) {
    if (this._sparkLife[i] <= 0) {
      this._sparkPos[i * 3 + 1] = -10;
      continue;
    }
    this._sparkLife[i] -= dt;
    v = this._sparkVel[i] || { x: 0, y: 0, z: 0 };
    v.y -= 0.9 * dt;
    this._sparkPos[i * 3] += v.x * dt;
    this._sparkPos[i * 3 + 1] += v.y * dt;
    this._sparkPos[i * 3 + 2] += v.z * dt;
  }
  for (i = 0; i < this._chipMax; i++) {
    if (this._chipLife[i] <= 0) {
      this._chipPos[i * 3 + 1] = -10;
      continue;
    }
    this._chipLife[i] -= dt;
    v = this._chipVel[i] || { x: 0, y: 0, z: 0 };
    v.y -= 1.1 * dt;
    this._chipPos[i * 3] += v.x * dt;
    this._chipPos[i * 3 + 1] += v.y * dt;
    this._chipPos[i * 3 + 2] += v.z * dt;
  }
  if (this.sparks) this.sparks.geometry.attributes.position.needsUpdate = true;
  if (this.chips) this.chips.geometry.attributes.position.needsUpdate = true;
};

PenView.prototype.draw = function (t) {
  if (!this.renderer) return;
  if (this._mapsDirty) this._applyMaps();
  this.renderer.render(this.scene, this.camera);
  this._drawHud(t || performance.now());
};

PenView.prototype._drawHud = function (t) {
  const chatter = document.getElementById("pf-mill-hud");
  const stamp = document.getElementById("pf-stamp");
  const level = R.chatterLevel(this.recipe, this.chaos);
  if (chatter) {
    if (this.milling && level) {
      chatter.hidden = false;
      chatter.dataset.level = level;
      chatter.textContent = level === "scream" ? "END MILL SCREAMING" : "TOOL CHATTER!";
    } else chatter.hidden = true;
  }
  if (stamp) {
    if (this.stampUntil && t < this.stampUntil) {
      stamp.hidden = false;
      stamp.textContent = this.recipe.stamp || "GRAIL CERTIFIED";
    } else stamp.hidden = true;
  }
};

PenView.prototype.startAudio = function () {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!this.audio) this.audio = { ctx: new AC() };
    const ctx = this.audio.ctx;
    if (ctx.state === "suspended") ctx.resume();
    this.stopAudio();
    const osc = ctx.createOscillator();
    const noise = ctx.createBufferSource();
    const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * 0.4;
    noise.buffer = buf;
    noise.loop = true;
    const g1 = ctx.createGain();
    const g2 = ctx.createGain();
    g1.gain.value = this.chaos ? 0.045 : 0.03;
    g2.gain.value = this.chaos ? 0.04 : 0.025;
    osc.type = "sawtooth";
    osc.frequency.value = this.chaos ? 210 : 148;
    osc.connect(g1); g1.connect(ctx.destination);
    noise.connect(g2); g2.connect(ctx.destination);
    osc.start(); noise.start();
    this.audio.nodes = [osc, noise];
  } catch (e) {}
};

PenView.prototype.stopAudio = function () {
  if (!this.audio || !this.audio.nodes) return;
  this.audio.nodes.forEach(function (n) { try { n.stop(); } catch (e) {} });
  this.audio.nodes = null;
};

PenView.prototype.snapshot = function () {
  this.draw();
  const snap = document.createElement("canvas");
  snap.width = this.canvas.width;
  snap.height = this.canvas.height;
  snap.getContext("2d").drawImage(this.canvas, 0, 0);
  return snap;
};

PenView.prototype.exportCard = function (meta) {
  const card = document.createElement("canvas");
  card.width = 1200;
  card.height = 760;
  const ctx = card.getContext("2d");
  ctx.fillStyle = "#101114";
  ctx.fillRect(0, 0, 1200, 760);
  ctx.fillStyle = "#f3f0ea";
  ctx.font = "800 40px ui-sans-serif, system-ui, sans-serif";
  ctx.fillText(meta.model || this.recipe.model, 56, 70);
  ctx.font = "700 22px ui-sans-serif, system-ui, sans-serif";
  ctx.fillStyle = "#e07a3d";
  ctx.fillText(this.recipe.price || "$377 + tariffs", 56, 106);
  ctx.fillStyle = "#b7b1a8";
  ctx.font = "500 18px ui-sans-serif, system-ui, sans-serif";
  ctx.fillText((this.recipe.drop || "") + "  ·  " + (meta.prompt || "custom mill"), 56, 136);

  const snap = this.snapshot();
  ctx.drawImage(snap, 30, 150, 1140, 430);

  ctx.save();
  ctx.translate(980, 200);
  ctx.rotate(-0.2);
  ctx.strokeStyle = "#e07a3d";
  ctx.lineWidth = 4;
  ctx.strokeRect(-90, -22, 180, 44);
  ctx.fillStyle = "#e07a3d";
  ctx.font = "800 16px ui-sans-serif, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(this.recipe.stamp || "GRAIL CERTIFIED", 0, 6);
  ctx.restore();

  ctx.fillStyle = "#ece7df";
  ctx.font = "500 20px ui-sans-serif, system-ui, sans-serif";
  wrapText(ctx, this.recipe.note, 56, 630, 1080, 26);
  ctx.fillStyle = "#e07a3d";
  ctx.font = "700 16px ui-sans-serif, system-ui, sans-serif";
  ctx.fillText("machinedpens.github.io/pattern-forge  ·  not a real drop, sadly", 56, 728);
  return card;
};

function wrapText(ctx, text, x, y, max, lh) {
  const words = String(text || "").split(" ");
  let line = "";
  for (let i = 0; i < words.length; i++) {
    const test = line ? line + " " + words[i] : words[i];
    if (ctx.measureText(test).width > max) {
      ctx.fillText(line, x, y);
      line = words[i];
      y += lh;
    } else line = test;
  }
  if (line) ctx.fillText(line, x, y);
}

window.PatternRender = { PenView: PenView, heightAt: M.heightAt, voltageRgb: M.voltageRgb };
window.dispatchEvent(new Event("pattern-render-ready"));

export { PenView };
