/* Procedural milling height fields and PBR map bakers for the 3D Pattern Forge pen.
   Works in the browser (window.PatternMaps) and in Node tests (module.exports). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.PatternMaps = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function fade(t) { return t * t * (3 - 2 * t); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  function wrap01(v) { v = v - Math.floor(v); return v < 0 ? v + 1 : v; }
  function smoothstep(e0, e1, x) {
    var t = clamp01((x - e0) / (e1 - e0 || 1));
    return t * t * (3 - 2 * t);
  }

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

  function pocket(land, floor, edge0, edge1, d) {
    return lerp(floor, land, smoothstep(edge0, edge1, d));
  }

  /* Height 1 = satin land, 0 = deep milled pocket. Walls are chamfered so normals read as CNC. */
  function heightAt(u, v, rec) {
    var s = rec.scale || 1;
    var sp = rec.spacing || 0.42;
    var tw = rec.twist || 0;
    var seed = rec.seed || 1;
    var fam = rec.family;
    var uu = u * (7.5 / s) + v * tw * 2.8;
    var vv = v * (4.2 / s);
    var h = 0.92;
    var i, j, k;

    if (fam === "wave") {
      var helix = uu * 1.15 + vv * 2.4;
      var ribbon = Math.sin(helix * Math.PI * 2);
      var bite = Math.sin((vv * 3.1 + Math.sin(uu * 1.6) * 0.8) * Math.PI * 2);
      var groove = Math.min(ribbon - 0.08, bite + 0.28);
      h = pocket(0.94, 0.08, -0.18, 0.16, groove);
    } else if (fam === "guilloche") {
      var twistLine = Math.abs(((uu * 0.55 + vv * 1.8) % 1) - 0.5);
      var cross = Math.abs(((uu * 0.55 - vv * 1.8) % 1) - 0.5);
      var dFlute = Math.min(twistLine / 0.16, cross / 0.13);
      h = pocket(0.93, 0.1, 0.72, 1.05, dFlute);
    } else if (fam === "cellular") {
      var hx = u * (9 / s) / sp, hy = v * (5.2 / s) / sp;
      var row = Math.floor(hy);
      var ox = hx + (row & 1) * 0.5;
      var cx = ox - Math.floor(ox) - 0.5, cy = hy - row - 0.5;
      var dHex = Math.max(Math.abs(cx) * 1.15, Math.abs(cx) * 0.55 + Math.abs(cy));
      h = pocket(0.93, 0.06, 0.28, 0.38, dHex);
    } else if (fam === "topo") {
      var n = fbm(u * 3.2 / s, v * 2.4 / s, seed);
      var band = (n * (5.5 / sp)) % 1;
      var ridge = Math.abs(band - 0.5);
      h = pocket(0.92, 0.1, 0.16, 0.28, ridge);
    } else if (fam === "dragon") {
      var sx = u * (8 / s) / sp, sy = v * (4.6 / s) / sp;
      var ry = Math.floor(sy);
      var px = sx + (ry & 1) * 0.5;
      var dx = px - Math.floor(px) - 0.5, dy = sy - ry - 0.18;
      var dSc = Math.sqrt(dx * dx * 3.1 + dy * dy * 1.8);
      h = pocket(0.93, 0.08, 0.34, 0.48, dSc);
    } else if (fam === "circuit") {
      var col = (u * (6.5 / s) / sp) % 1;
      var rowc = (v * (3.4 / s) / sp) % 1;
      var slot = Math.abs(col - 0.5) < 0.16 && Math.abs(rowc - 0.5) < 0.34;
      var vent = Math.abs(((u * 9 / s) % 1) - 0.5) < 0.07;
      var dSlot = slot ? 0 : Math.min(Math.abs(Math.abs(col - 0.5) - 0.16), 0.2);
      var dVent = vent ? 0 : Math.abs(Math.abs(((u * 9 / s) % 1) - 0.5) - 0.07);
      h = pocket(0.93, 0.07, 0.0, 0.045, Math.min(dSlot, dVent));
    } else if (fam === "craters") {
      h = 0.93;
      for (i = 0; i < 8; i++) {
        var px2 = hash2(i, 3, seed), py2 = hash2(i, 9, seed + 4);
        var rad = 0.08 + hash2(i, 1, seed + 8) * 0.08;
        var du = wrap01(u) - px2;
        if (du > 0.5) du -= 1; if (du < -0.5) du += 1;
        var dv = wrap01(v) - py2;
        if (dv > 0.5) dv -= 1; if (dv < -0.5) dv += 1;
        var dist = Math.hypot(du * 2.1, dv);
        var crater = pocket(0.93, 0.07 + (dist / rad) * 0.22, rad * 0.72, rad * 1.08, dist);
        if (crater < h) h = crater;
      }
    } else {
      var best = 9, second = 9;
      for (j = 0; j < 7; j++) {
        for (k = 0; k < 5; k++) {
          var jx = (j + 0.25 + hash2(j, k, seed) * 0.5) / 7;
          var ky = (k + 0.25 + hash2(j, k, seed + 11) * 0.5) / 5;
          var ddu = wrap01(u) - jx; if (ddu > 0.5) ddu -= 1; if (ddu < -0.5) ddu += 1;
          var ddv = wrap01(v) - ky; if (ddv > 0.5) ddv -= 1; if (ddv < -0.5) ddv += 1;
          var dd = ddu * ddu * 2.2 + ddv * ddv;
          if (dd < best) { second = best; best = dd; }
          else if (dd < second) second = dd;
        }
      }
      var edge = Math.sqrt(second) - Math.sqrt(best);
      h = pocket(0.93, 0.07, 0.018, 0.055, edge);
    }

    var lathe = 0.012 * Math.sin(u * 420 + seed) + 0.006 * Math.sin(u * 97);
    if (h > 0.72) h = clamp01(h + lathe);
    else h = clamp01(h + lathe * 0.25);
    return h;
  }

  function voltageRgb(v) {
    v = Math.max(0, Math.min(110, Number(v) || 0));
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

  function materialFromRecipe(rec, prompt) {
    rec = rec || {};
    var text = String(prompt || "").toLowerCase();
    var finish = rec.finish || "raw";
    var voltage = rec.voltage != null ? rec.voltage : 0;
    var land = voltageRgb(voltage);
    var metalness = 1;
    var roughness = 0.28;
    var env = 1.15;
    var name = "Grade 5 titanium";

    if (/zirconium|black zirconium|\bzr\b/.test(text)) {
      land = [72, 74, 78];
      roughness = 0.34;
      name = "zirconium";
    } else if (/copper/.test(text) && !/bronze/.test(text)) {
      land = [184, 108, 72];
      roughness = 0.26;
      name = "copper";
    } else if (/stonewash|stone-wash|tumbled/.test(text)) {
      land = [176, 178, 182];
      roughness = 0.46;
      name = "stonewashed titanium";
    } else if (finish === "bronze" || voltage >= 12 && voltage < 24) {
      land = voltageRgb(18);
      roughness = 0.3;
      name = "bronze";
    } else if (finish === "gold" || voltage >= 50 && voltage < 64) {
      land = [212, 176, 86];
      roughness = 0.24;
      name = "brass-gold anodize";
    } else if (finish !== "raw" || voltage >= 12) {
      land = voltageRgb(voltage);
      roughness = 0.22;
      metalness = 0.92;
      name = finish + " anodize";
    }

    return {
      name: name,
      land: land,
      metalness: metalness,
      roughness: roughness,
      env: env,
      grooveMetal: rec.twoTone ? 0.78 : 0.62,
      grooveRough: rec.twoTone ? 0.48 : 0.7
    };
  }

  function blankHeight(u, seed) {
    return clamp01(0.9 + 0.018 * Math.sin(u * 380 + seed) + 0.008 * Math.sin(u * 91));
  }

  function bakeMaps(rec, opts) {
    opts = opts || {};
    var w = opts.width || 1024;
    var h = opts.height || 512;
    var mill = opts.mill == null ? 1 : clamp01(opts.mill);
    var prompt = opts.prompt || "";
    var mat = materialFromRecipe(rec, prompt);
    var land = mat.land;
    var pocketRgb = rec.twoTone ? voltageRgb(rec.accentVoltage) : [22, 24, 28];
    var depth = rec.depth == null ? 0.7 : rec.depth;
    var seed = rec.seed || 1;
    var n = w * h;
    var height = new Float32Array(n);
    var albedo = new Uint8ClampedArray(n * 4);
    var normal = new Uint8ClampedArray(n * 4);
    var rough = new Uint8ClampedArray(n * 4);
    var metal = new Uint8ClampedArray(n * 4);
    var ao = new Uint8ClampedArray(n * 4);
    var disp = new Uint8ClampedArray(n * 4);
    var x, y, i, u, v, hgt, carved, pocketAmt, wall;

    /* CylinderGeometry UVs: texture U wraps the barrel, texture V is 1 at the
       tip-side/bottom after our bake. Pattern u is length, pattern v is around. */
    for (y = 0; y < h; y++) {
      u = (y + 0.5) / h;
      for (x = 0; x < w; x++) {
        v = (x + 0.5) / w;
        carved = mill >= 0.999 || u <= mill + 0.0015;
        hgt = carved ? heightAt(u, v, rec) : blankHeight(u, seed);
        if (carved && mill < 0.999 && u > mill - 0.03) {
          var blend = clamp01((mill - u) / 0.03);
          hgt = lerp(blankHeight(u, seed), hgt, blend);
        }
        height[y * w + x] = hgt;
      }
    }

    function H(ix, iy) {
      if (ix < 0) ix += w; else if (ix >= w) ix -= w;
      if (iy < 0) iy = 0; else if (iy >= h) iy = h - 1;
      return height[iy * w + ix];
    }

    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        i = y * w + x;
        hgt = height[i];
        pocketAmt = clamp01((0.62 - hgt) / 0.5) * depth;
        wall = clamp01((0.78 - hgt) / 0.28);

        var dx = (H(x + 1, y) - H(x - 1, y)) * (18 + depth * 22);
        var dy = (H(x, y + 1) - H(x, y - 1)) * (18 + depth * 22);
        /* Canvas Y grows with pattern length; flip so lighting matches the mesh. */
        dy = -dy;
        var nx = -dx, ny = -dy, nz = 1;
        var inv = 1 / Math.hypot(nx, ny, nz);
        nx *= inv; ny *= inv; nz *= inv;

        var occ = 1;
        occ -= pocketAmt * 0.55;
        occ -= clamp01((H(x + 2, y) + H(x - 2, y) + H(x, y + 2) + H(x, y - 2)) * 0.25 - hgt) * 0.8;
        occ = clamp01(occ);

        var rgb, rgh, met;
        if (pocketAmt > 0.22) {
          var shade = 0.42 + hgt * 0.35;
          rgb = [
            pocketRgb[0] * shade,
            pocketRgb[1] * shade,
            pocketRgb[2] * shade
          ];
          rgh = mat.grooveRough;
          met = mat.grooveMetal;
        } else if (wall > 0.2) {
          rgb = [
            lerp(land[0], pocketRgb[0] * 0.55, wall * 0.7),
            lerp(land[1], pocketRgb[1] * 0.55, wall * 0.7),
            lerp(land[2], pocketRgb[2] * 0.55, wall * 0.7)
          ];
          rgh = lerp(mat.roughness, mat.grooveRough, wall);
          met = lerp(mat.metalness, mat.grooveMetal, wall);
        } else {
          rgb = land;
          rgh = mat.roughness + 0.04 * Math.sin((x / w) * 380);
          met = mat.metalness;
        }

        var p = i * 4;
        albedo[p] = rgb[0]; albedo[p + 1] = rgb[1]; albedo[p + 2] = rgb[2]; albedo[p + 3] = 255;
        normal[p] = (nx * 0.5 + 0.5) * 255;
        normal[p + 1] = (ny * 0.5 + 0.5) * 255;
        normal[p + 2] = (nz * 0.5 + 0.5) * 255;
        normal[p + 3] = 255;
        var rv = Math.round(clamp01(rgh) * 255);
        rough[p] = rv; rough[p + 1] = rv; rough[p + 2] = rv; rough[p + 3] = 255;
        var mv = Math.round(clamp01(met) * 255);
        metal[p] = mv; metal[p + 1] = mv; metal[p + 2] = mv; metal[p + 3] = 255;
        var av = Math.round(occ * 255);
        ao[p] = av; ao[p + 1] = av; ao[p + 2] = av; ao[p + 3] = 255;
        var dv = Math.round(clamp01(hgt) * 255);
        disp[p] = dv; disp[p + 1] = dv; disp[p + 2] = dv; disp[p + 3] = 255;
      }
    }

    return {
      width: w,
      height: h,
      material: mat,
      heightField: height,
      albedo: albedo,
      normal: normal,
      roughness: rough,
      metalness: metal,
      ao: ao,
      displacement: disp
    };
  }

  function compositeMill(full, blank, mill) {
    mill = clamp01(mill);
    var w = full.width, h = full.height;
    var keys = ["albedo", "normal", "roughness", "metalness", "ao", "displacement"];
    var out = {
      width: w,
      height: h,
      material: full.material,
      heightField: full.heightField,
      albedo: new Uint8ClampedArray(full.albedo.length),
      normal: new Uint8ClampedArray(full.normal.length),
      roughness: new Uint8ClampedArray(full.roughness.length),
      metalness: new Uint8ClampedArray(full.metalness.length),
      ao: new Uint8ClampedArray(full.ao.length),
      displacement: new Uint8ClampedArray(full.displacement.length)
    };
    var y, x, u, i, k, key, src;
    for (y = 0; y < h; y++) {
      u = (y + 0.5) / h;
      src = u <= mill ? full : blank;
      for (x = 0; x < w; x++) {
        i = (y * w + x) * 4;
        for (k = 0; k < keys.length; k++) {
          key = keys[k];
          out[key][i] = src[key][i];
          out[key][i + 1] = src[key][i + 1];
          out[key][i + 2] = src[key][i + 2];
          out[key][i + 3] = 255;
        }
      }
    }
    return out;
  }

  return {
    heightAt: heightAt,
    voltageRgb: voltageRgb,
    materialFromRecipe: materialFromRecipe,
    bakeMaps: bakeMaps,
    compositeMill: compositeMill,
    blankHeight: blankHeight
  };
});
