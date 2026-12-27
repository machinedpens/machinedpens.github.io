/* Canvas renderer: slim titanium barrel, deep pocket milling, side lever, CNC pass. */
(function (root) {
  "use strict";

  var R = root.PatternRecipe;

  function fade(t) { return t * t * (3 - 2 * t); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function hash2(ix, iy, seed) {
    var n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + (seed | 0);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }
  function noise(x, y, seed) {
    var x0 = Math.floor(x), y0 = Math.floor(y);
    var fx = fade(x - x0), fy = fade(y - y0);
    var a = hash2(x0, y0, seed), b = hash2(x0 + 1, y0, seed);
    var c = hash2(x0, y0 + 1, seed), d = hash2(x0 + 1, y0 + 1, seed);
    return lerp(lerp(a, b, fx), lerp(c, d, fx), fy);
  }
  function fbm(x, y, seed) {
    return noise(x, y, seed) * 0.55 + noise(x * 2.1, y * 2.1, seed + 19) * 0.3 + noise(x * 4.3, y * 4.3, seed + 47) * 0.15;
  }
  function wrap01(v) { v = v - Math.floor(v); return v < 0 ? v + 1 : v; }
  function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }

  /* Height 1 = land (high), 0 = deep pocket. Tuned toward boutique lattice mills. */
  function heightAt(u, v, rec) {
    var s = rec.scale || 1;
    var sp = rec.spacing || 0.42;
    var tw = rec.twist || 0;
    var seed = rec.seed || 1;
    var fam = rec.family;
    var uu = u * (7.5 / s) + v * tw * 2.8;
    var vv = v * (4.2 / s);
    var h = 0.88;

    if (fam === "wave") {
      var helix = uu * 1.15 + vv * 2.4;
      var ribbon = Math.sin(helix * Math.PI * 2);
      var bite = Math.sin((vv * 3.1 + Math.sin(uu * 1.6) * 0.8) * Math.PI * 2);
      h = (ribbon > 0.15 && bite > -0.2) ? 0.1 : 0.9;
    } else if (fam === "guilloche") {
      var twistLine = Math.abs(((uu * 0.55 + vv * 1.8) % 1) - 0.5);
      var cross = Math.abs(((uu * 0.55 - vv * 1.8) % 1) - 0.5);
      h = (twistLine < 0.13 || cross < 0.1) ? 0.12 : 0.9;
    } else if (fam === "cellular") {
      var hx = u * (9 / s) / sp, hy = v * (5.2 / s) / sp;
      var row = Math.floor(hy);
      var ox = hx + (row & 1) * 0.5;
      var cx = ox - Math.floor(ox) - 0.5, cy = hy - row - 0.5;
      var d = Math.max(Math.abs(cx) * 1.15, Math.abs(cx) * 0.55 + Math.abs(cy));
      h = d < 0.33 ? 0.08 : 0.9;
    } else if (fam === "topo") {
      var n = fbm(u * 3.2 / s, v * 2.4 / s, seed);
      var band = (n * (5.5 / sp)) % 1;
      h = band < 0.32 ? 0.12 : 0.88;
    } else if (fam === "dragon") {
      var sx = u * (8 / s) / sp, sy = v * (4.6 / s) / sp;
      var ry = Math.floor(sy);
      var px = sx + (ry & 1) * 0.5;
      var dx = px - Math.floor(px) - 0.5, dy = sy - ry - 0.18;
      h = (dx * dx * 3.1 + dy * dy * 1.8) < 0.2 ? 0.1 : 0.9;
    } else if (fam === "circuit") {
      var col = (u * (6.5 / s) / sp) % 1;
      var rowc = (v * (3.4 / s) / sp) % 1;
      var slot = Math.abs(col - 0.5) < 0.16 && Math.abs(rowc - 0.5) < 0.34;
      var vent = Math.abs(((u * 9 / s) % 1) - 0.5) < 0.07;
      h = (slot || vent) ? 0.1 : 0.9;
    } else if (fam === "craters") {
      h = 0.9;
      for (var i = 0; i < 8; i++) {
        var px2 = hash2(i, 3, seed), py2 = hash2(i, 9, seed + 4);
        var rad = 0.08 + hash2(i, 1, seed + 8) * 0.08;
        var du = wrap01(u) - px2;
        if (du > 0.5) du -= 1; if (du < -0.5) du += 1;
        var dv = wrap01(v) - py2;
        if (dv > 0.5) dv -= 1; if (dv < -0.5) dv += 1;
        var dist = Math.hypot(du * 2.1, dv);
        if (dist < rad) h = Math.min(h, 0.08 + (dist / rad) * 0.3);
      }
    } else {
      var best = 9, second = 9;
      for (var j = 0; j < 7; j++) {
        for (var k = 0; k < 5; k++) {
          var jx = (j + 0.25 + hash2(j, k, seed) * 0.5) / 7;
          var ky = (k + 0.25 + hash2(j, k, seed + 11) * 0.5) / 5;
          var ddu = wrap01(u) - jx; if (ddu > 0.5) ddu -= 1; if (ddu < -0.5) ddu += 1;
          var ddv = wrap01(v) - ky; if (ddv > 0.5) ddv -= 1; if (ddv < -0.5) ddv += 1;
          var dd = ddu * ddu * 2.2 + ddv * ddv;
          if (dd < best) { second = best; best = dd; }
          else if (dd < second) second = dd;
        }
      }
      h = Math.sqrt(best) < 0.11 ? 0.08 : 0.9;
    }
    return clamp01(h);
  }

  function voltageRgb(v) {
    v = R.clamp(v, 0, 110);
    var stops = [
      [0, 198, 200, 204],
      [18, 176, 122, 72],
      [28, 138, 82, 176],
      [42, 38, 86, 188],
      [56, 214, 176, 78],
      [72, 52, 168, 164],
      [92, 62, 150, 84],
      [110, 96, 168, 78]
    ];
    for (var i = 0; i < stops.length - 1; i++) {
      if (v <= stops[i + 1][0]) {
        var t = (v - stops[i][0]) / (stops[i + 1][0] - stops[i][0] || 1);
        return [
          Math.round(lerp(stops[i][1], stops[i + 1][1], t)),
          Math.round(lerp(stops[i][2], stops[i + 1][2], t)),
          Math.round(lerp(stops[i][3], stops[i + 1][3], t))
        ];
      }
    }
    return [198, 200, 204];
  }

  function shadeLand(rgb, light) {
    var spec = Math.pow(Math.max(0, light), 16) * 110;
    var diff = 0.34 + light * 0.7;
    return [
      Math.min(255, rgb[0] * diff + spec),
      Math.min(255, rgb[1] * diff + spec),
      Math.min(255, rgb[2] * diff + spec)
    ];
  }

  function PenView(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.recipe = R.defaultRecipe(1);
    this.rotation = 0.22;
    this.mill = 1;
    this.milling = false;
    this.cutterU = 0;
    this.chips = [];
    this.spin = 0.1;
    this.raf = 0;
    this.last = 0;
    this.dragging = false;
    this.audioOn = false;
    this.audio = null;
    this.chaos = false;
    this.stampUntil = 0;
    this.reduced = false;
    try { this.reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) {}
    this.bind();
    this.resize();
  }

  PenView.prototype.bind = function () {
    var self = this;
    var c = this.canvas;
    var lastX = 0;
    function down(x) { self.dragging = true; lastX = x; self.spin = 0; }
    function move(x) {
      if (!self.dragging) return;
      self.rotation += (x - lastX) * 0.008;
      lastX = x;
    }
    function up() { self.dragging = false; }
    c.addEventListener("pointerdown", function (e) { c.setPointerCapture(e.pointerId); down(e.clientX); });
    c.addEventListener("pointermove", function (e) { move(e.clientX); });
    c.addEventListener("pointerup", up);
    c.addEventListener("pointercancel", up);
    window.addEventListener("resize", function () { self.resize(); });
  };

  PenView.prototype.resize = function () {
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var rect = this.canvas.getBoundingClientRect();
    var w = Math.max(320, Math.floor(rect.width));
    var h = Math.max(220, Math.floor(rect.height));
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.cssW = w;
    this.cssH = h;
  };

  PenView.prototype.setRecipe = function (recipe) {
    this.recipe = R.validateRecipe(recipe);
  };

  PenView.prototype.startMill = function () {
    this.milling = true;
    this.mill = this.reduced ? 1 : 0;
    this.cutterU = 0;
    this.chips = [];
    this.stampUntil = 0;
    if (this.reduced) {
      this.milling = false;
      this.stampUntil = performance.now() + 2200;
    }
    this.ensureLoop();
    if (this.audioOn) this.startAudio();
  };

  PenView.prototype.ensureLoop = function () {
    if (this.raf) return;
    var self = this;
    this.last = performance.now();
    function frame(t) {
      self.raf = requestAnimationFrame(frame);
      self.tick(t);
    }
    this.raf = requestAnimationFrame(frame);
  };

  PenView.prototype.tick = function (t) {
    var dt = Math.min(0.05, (t - this.last) / 1000);
    this.last = t;
    if (!this.dragging) this.rotation += this.spin * dt;
    if (this.milling) {
      this.mill = Math.min(1, this.mill + dt / (this.chaos ? 2.1 : 2.7));
      this.cutterU = this.mill;
      this.spawnChips();
      if (this.mill >= 1) {
        this.milling = false;
        this.stampUntil = t + 2400;
        this.stopAudio();
      }
    }
    this.stepChips(dt);
    this.draw(t);
  };

  PenView.prototype.spawnChips = function () {
    var cap = this.chaos ? 120 : 70;
    if (this.chips.length > cap) return;
    var geo = this.geo();
    var x = geo.x0 + this.cutterU * geo.len;
    var n = this.chaos ? 7 : 3;
    for (var i = 0; i < n; i++) {
      this.chips.push({
        x: x + (Math.random() - 0.5) * 8,
        y: geo.cy + (Math.random() - 0.5) * geo.r * 0.7,
        vx: 50 + Math.random() * (this.chaos ? 160 : 90),
        vy: -50 - Math.random() * (this.chaos ? 140 : 80),
        life: 0.4 + Math.random() * 0.45,
        s: 1.2 + Math.random() * 2.4,
        spark: Math.random() > (this.chaos ? 0.25 : 0.55)
      });
    }
  };

  PenView.prototype.stepChips = function (dt) {
    for (var i = this.chips.length - 1; i >= 0; i--) {
      var p = this.chips[i];
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 240 * dt;
      if (p.life <= 0) this.chips.splice(i, 1);
    }
  };

  PenView.prototype.geo = function () {
    var w = this.cssW, h = this.cssH;
    var len = Math.min(w * 0.76, 700);
    var r = Math.min(h * 0.068, 22);
    var shake = 0;
    if (this.chaos && this.milling) shake = Math.sin(performance.now() / 28) * 1.6;
    return { w: w, h: h, x0: (w - len) / 2 + 36 + shake, len: len, r: r, cy: h * 0.54 + shake * 0.3 };
  };

  PenView.prototype.draw = function (t) {
    var ctx = this.ctx, g = this.geo(), rec = this.recipe;
    var w = g.w, h = g.h;
    ctx.clearRect(0, 0, w, h);

    var dark = document.documentElement.getAttribute("data-mode") === "dark";
    var bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, dark ? "#1c1d20" : "#f7f7f5");
    bg.addColorStop(1, dark ? "#101114" : "#ecece8");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = dark ? "rgba(0,0,0,.45)" : "rgba(40,40,40,.12)";
    ctx.beginPath();
    ctx.ellipse(g.x0 + g.len * 0.46, g.cy + g.r + 22, g.len * 0.4, 10, 0, 0, Math.PI * 2);
    ctx.fill();

    this.drawTip(ctx, g, rec);
    this.drawBarrel(ctx, g, rec);
    this.drawLever(ctx, g, rec);
    this.drawClip(ctx, g, rec);
    if (this.milling || this.mill < 1) this.drawCutter(ctx, g);
    this.drawChips(ctx);
    this.drawHud(ctx, g, rec, t || performance.now());
  };

  PenView.prototype.drawBarrel = function (ctx, g, rec) {
    var imgW = Math.max(2, Math.floor(g.len * 1.4));
    var imgH = Math.max(2, Math.floor(g.r * 2.4));
    var img = ctx.createImageData(imgW, imgH);
    var data = img.data;
    var land = voltageRgb(rec.voltage);
    var pocket = rec.twoTone ? voltageRgb(rec.accentVoltage) : [28, 32, 40];
    var rot = this.rotation;
    var mill = this.mill;
    var depth = rec.depth;

    for (var y = 0; y < imgH; y++) {
      var ny = ((y + 0.5) / imgH) * 2 - 1;
      var nz = Math.sqrt(Math.max(0, 1 - ny * ny));
      var theta = Math.asin(Math.max(-1, Math.min(1, ny)));
      var v = wrap01(theta / Math.PI + 0.5 + rot);
      var lightBase = 0.28 + nz * 0.72;
      for (var x = 0; x < imgW; x++) {
        var u = (x + 0.5) / imgW;
        var carved = u <= mill + 0.002;
        var hgt = carved ? heightAt(u, v, rec) : 0.9;
        var pocketAmt = carved ? clamp01((0.55 - hgt) / 0.45) * depth : 0;
        var hx = carved ? (heightAt(Math.min(1, u + 0.01), v, rec) - hgt) : 0;
        var light = clamp01(lightBase - pocketAmt * 0.7 + hx * 2.2);
        var rgb;
        if (pocketAmt > 0.35) {
          var wall = shadeLand(pocket, 0.25 + light * 0.35);
          rgb = [
            lerp(wall[0], 12, pocketAmt * 0.55),
            lerp(wall[1], 14, pocketAmt * 0.55),
            lerp(wall[2], 18, pocketAmt * 0.55)
          ];
        } else {
          rgb = shadeLand(land, light);
        }
        var i = (y * imgW + x) * 4;
        data[i] = rgb[0]; data[i + 1] = rgb[1]; data[i + 2] = rgb[2]; data[i + 3] = 255;
      }
    }

    ctx.save();
    ctx.beginPath();
    roundBarrel(ctx, g);
    ctx.clip();
    var off = this._barrel || (this._barrel = document.createElement("canvas"));
    off.width = imgW;
    off.height = imgH;
    off.getContext("2d").putImageData(img, 0, 0);
    ctx.drawImage(off, g.x0, g.cy - g.r, g.len, g.r * 2);
    var spec = ctx.createLinearGradient(0, g.cy - g.r, 0, g.cy + g.r);
    spec.addColorStop(0, "rgba(255,255,255,.0)");
    spec.addColorStop(0.22, "rgba(255,255,255,.34)");
    spec.addColorStop(0.4, "rgba(255,255,255,.04)");
    spec.addColorStop(1, "rgba(0,0,0,.32)");
    ctx.fillStyle = spec;
    ctx.fillRect(g.x0, g.cy - g.r, g.len, g.r * 2);
    ctx.restore();

    ctx.strokeStyle = "rgba(30,30,32,.28)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    roundBarrel(ctx, g);
    ctx.stroke();
  };

  function roundBarrel(ctx, g) {
    var x = g.x0, y = g.cy - g.r, w = g.len, h = g.r * 2;
    ctx.moveTo(x, y);
    ctx.lineTo(x + w - 6, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + 6);
    ctx.lineTo(x + w, y + h - 6);
    ctx.quadraticCurveTo(x + w, y + h, x + w - 6, y + h);
    ctx.lineTo(x, y + h);
    ctx.closePath();
  }

  PenView.prototype.drawTip = function (ctx, g, rec) {
    var rgb = voltageRgb(rec.voltage);
    var grd = ctx.createLinearGradient(0, g.cy - g.r, 0, g.cy + g.r);
    grd.addColorStop(0, "rgb(" + Math.min(255, rgb[0] + 20) + "," + Math.min(255, rgb[1] + 20) + "," + Math.min(255, rgb[2] + 20) + ")");
    grd.addColorStop(0.45, "rgb(" + rgb[0] + "," + rgb[1] + "," + rgb[2] + ")");
    grd.addColorStop(1, "rgb(" + Math.max(0, rgb[0] - 40) + "," + Math.max(0, rgb[1] - 40) + "," + Math.max(0, rgb[2] - 40) + ")");
    ctx.fillStyle = grd;
    ctx.beginPath();
    ctx.moveTo(g.x0 + 1, g.cy - g.r);
    ctx.lineTo(g.x0 - g.r * 3.4, g.cy - 2.2);
    ctx.lineTo(g.x0 - g.r * 3.7, g.cy);
    ctx.lineTo(g.x0 - g.r * 3.4, g.cy + 2.2);
    ctx.lineTo(g.x0 + 1, g.cy + g.r);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#1a1a1c";
    ctx.beginPath();
    ctx.ellipse(g.x0 - g.r * 3.7, g.cy, 2.2, 2.6, 0, 0, Math.PI * 2);
    ctx.fill();
  };

  PenView.prototype.drawLever = function (ctx, g, rec) {
    var rgb = voltageRgb(rec.voltage);
    var x = g.x0 + g.len;
    ctx.fillStyle = "rgb(" + rgb[0] + "," + rgb[1] + "," + rgb[2] + ")";
    ctx.fillRect(x - 1, g.cy - g.r, 12, g.r * 2);
    ctx.fillStyle = "rgb(" + Math.max(0, rgb[0] - 30) + "," + Math.max(0, rgb[1] - 30) + "," + Math.max(0, rgb[2] - 30) + ")";
    ctx.beginPath();
    ctx.moveTo(x - 22, g.cy - g.r + 1);
    ctx.lineTo(x + 10, g.cy - g.r + 1);
    ctx.lineTo(x + 14, g.cy - g.r + 7);
    ctx.lineTo(x - 4, g.cy - 1);
    ctx.lineTo(x - 18, g.cy - 1);
    ctx.closePath();
    ctx.fill();
  };

  PenView.prototype.drawClip = function (ctx, g, rec) {
    var rgb = voltageRgb(rec.voltage);
    var x = g.x0 + g.len - 108;
    ctx.strokeStyle = "rgb(" + Math.max(0, rgb[0] - 50) + "," + Math.max(0, rgb[1] - 50) + "," + Math.max(0, rgb[2] - 50) + ")";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(x, g.cy - g.r + 1);
    ctx.lineTo(x + 78, g.cy - g.r + 1);
    ctx.quadraticCurveTo(x + 86, g.cy - g.r + 1, x + 84, g.cy - g.r + 8);
    ctx.stroke();
    ctx.fillStyle = document.documentElement.getAttribute("data-mode") === "dark" ? "#101114" : "#ecece8";
    ctx.beginPath();
    ctx.ellipse(x + 40, g.cy - g.r + 1, 9, 1.8, 0, 0, Math.PI * 2);
    ctx.fill();
  };

  PenView.prototype.drawCutter = function (ctx, g) {
    var x = g.x0 + this.cutterU * g.len;
    var y = g.cy - g.r - 6;
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = "#8a9098";
    ctx.fillRect(-4, -26, 8, 24);
    ctx.fillStyle = "#d5dbe1";
    ctx.beginPath();
    ctx.moveTo(-6, -3);
    ctx.lineTo(6, -3);
    ctx.lineTo(2.5, 11);
    ctx.lineTo(-2.5, 11);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = this.chaos ? "rgba(255,80,40,.95)" : "rgba(255,180,60,.9)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(0, 8, this.chaos ? 9 : 7, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  };

  PenView.prototype.drawChips = function (ctx) {
    for (var i = 0; i < this.chips.length; i++) {
      var p = this.chips[i];
      ctx.globalAlpha = Math.max(0, p.life * 1.6);
      ctx.fillStyle = p.spark ? "#ffb347" : "#d9dde2";
      ctx.fillRect(p.x, p.y, p.s, p.s * 0.6);
    }
    ctx.globalAlpha = 1;
  };

  PenView.prototype.drawHud = function (ctx, g, rec, t) {
    var level = R.chatterLevel(rec, this.chaos);
    if (this.milling && level) {
      ctx.fillStyle = level === "scream" ? "#b42318" : "#c2410c";
      ctx.font = "800 12px ui-sans-serif, system-ui, sans-serif";
      ctx.fillText(level === "scream" ? "END MILL SCREAMING" : "TOOL CHATTER!", 14, 22);
    }
    if (this.stampUntil && t < this.stampUntil) {
      ctx.save();
      ctx.translate(g.w * 0.72, g.h * 0.28);
      ctx.rotate(-0.22);
      ctx.strokeStyle = "#c2410c";
      ctx.lineWidth = 3;
      ctx.strokeRect(-78, -18, 156, 36);
      ctx.fillStyle = "#c2410c";
      ctx.font = "800 13px ui-sans-serif, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(rec.stamp || "GRAIL CERTIFIED", 0, 5);
      ctx.restore();
      ctx.textAlign = "left";
    }
  };

  PenView.prototype.startAudio = function () {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!this.audio) this.audio = { ctx: new AC() };
      var ctx = this.audio.ctx;
      if (ctx.state === "suspended") ctx.resume();
      this.stopAudio();
      var osc = ctx.createOscillator();
      var noise = ctx.createBufferSource();
      var buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      var data = buf.getChannelData(0);
      for (var i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * 0.4;
      noise.buffer = buf;
      noise.loop = true;
      var g1 = ctx.createGain();
      var g2 = ctx.createGain();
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

  PenView.prototype.exportCard = function (meta) {
    var card = document.createElement("canvas");
    card.width = 1200;
    card.height = 760;
    var ctx = card.getContext("2d");
    ctx.fillStyle = "#f4f4f1";
    ctx.fillRect(0, 0, 1200, 760);
    ctx.fillStyle = "#111";
    ctx.font = "800 40px ui-sans-serif, system-ui, sans-serif";
    ctx.fillText(meta.model || this.recipe.model, 56, 70);
    ctx.font = "700 22px ui-sans-serif, system-ui, sans-serif";
    ctx.fillStyle = "#c2410c";
    ctx.fillText(this.recipe.price || "$377 + tariffs", 56, 106);
    ctx.fillStyle = "#555";
    ctx.font = "500 18px ui-sans-serif, system-ui, sans-serif";
    ctx.fillText((this.recipe.drop || "") + "  ·  " + (meta.prompt || "custom mill"), 56, 136);

    var snap = document.createElement("canvas");
    snap.width = this.canvas.width;
    snap.height = this.canvas.height;
    snap.getContext("2d").drawImage(this.canvas, 0, 0);
    ctx.drawImage(snap, 30, 150, 1140, 430);

    ctx.save();
    ctx.translate(980, 200);
    ctx.rotate(-0.2);
    ctx.strokeStyle = "#c2410c";
    ctx.lineWidth = 4;
    ctx.strokeRect(-90, -22, 180, 44);
    ctx.fillStyle = "#c2410c";
    ctx.font = "800 16px ui-sans-serif, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(this.recipe.stamp || "GRAIL CERTIFIED", 0, 6);
    ctx.restore();

    ctx.fillStyle = "#1b1612";
    ctx.font = "500 20px ui-sans-serif, system-ui, sans-serif";
    wrapText(ctx, this.recipe.note, 56, 630, 1080, 26);
    ctx.fillStyle = "#c2410c";
    ctx.font = "700 16px ui-sans-serif, system-ui, sans-serif";
    ctx.fillText("machinedpens.github.io/pattern-forge  ·  not a real drop, sadly", 56, 728);
    return card;
  };

  function wrapText(ctx, text, x, y, max, lh) {
    var words = String(text || "").split(" ");
    var line = "";
    for (var i = 0; i < words.length; i++) {
      var test = line ? line + " " + words[i] : words[i];
      if (ctx.measureText(test).width > max) {
        ctx.fillText(line, x, y);
        line = words[i];
        y += lh;
      } else line = test;
    }
    if (line) ctx.fillText(line, x, y);
  }

  root.PatternRender = { PenView: PenView, heightAt: heightAt, voltageRgb: voltageRgb };
})(typeof window !== "undefined" ? window : globalThis);
