// Bird Strike concept: the world (sky, sea, terrain, rings, bridge, airfields).
// Plain script, three.js r128 global THREE. Everything hangs off BS.World.
// Collision is pure maths (heightAt, bridgeCheck, onRunway); all meshes are decoration.
window.BS = window.BS || {};
(function () {
  'use strict';

  // ---------------------------------------------------------------- dials
  var SEA = -8;                 // sea floor height over open water
  var BASE = 10;                // flat land / runway height
  var TX0 = -1600, TX1 = 1600;  // terrain mesh extent in x
  var TZ0 = 1500, TZ1 = -7700;  // terrain mesh extent in z (runs towards -z)
  var NX = 90, NZ = 258;        // terrain segments (about 35.6 m cells)
  var TWO_PI = Math.PI * 2;

  // Look. Colours are authored in display space: the renderer stays in linear
  // output with no tone mapping (see setupRenderer), so what is typed is what shows.
  var COL = {
    zenith: 0x2a78d8, skyMid: 0x63b4f2, horizon: 0xcfe7f5,
    sunDisc: 0xfff6d8, sunGlow: 0xffd9a0,
    deep: 0x0f5da6, mid: 0x1687c2, shallow: 0x45cfc9, lagoon: 0x9eeadb, foam: 0xffffff,
    sandWet: 0xdcc98e, sand: 0xf0dfa2, dune: 0xc9d27c,
    grassLo: 0x86d255, grassHi: 0x3f9440, meadow: 0xc4d85c, forest: 0x2f7f3c,
    rock: 0xa09ea2, rockWarm: 0xb3a288, peak: 0xe9edf2,
    gold: 0xffcc22, goldHot: 0xfff3a8, goldGlow: 0xffb830,
    hit: 0x3df07a, miss: 0x6f757c,
    bridge: 0xe0452c, bridgeDark: 0xa82a1c, deck: 0x3f444d, concrete: 0xcfcabd,
    runway: 0x30333a, shoulder: 0x565c58, taxi: 0x454a52, apron: 0x8b9096,
    mark: 0xf6f6f0, markYellow: 0xf2c531
  };
  // Direction TO the sun: ahead and to the left of the course, 42 degrees up.
  var SUN = { x: -0.478, y: 0.669, z: -0.569 };
  var LIGHT = { hemiSky: 0xcfe4ff, hemiGround: 0x8a9a70, hemi: 0.5, key: 0xfff0d2, keyI: 0.66, fill: 0xbfd8ff, fillI: 0.36 };
  var FOG_NEAR = 700, FOG_FAR = 4500;

  // Islands: gaussian bumps [x, z, peak above sea floor, sigma]. All sit well
  // clear of the ring corridor (x -260..180, z 300..-3000).
  var ISLANDS = [
    [1000, -300, 110, 150],
    [-1100, -900, 150, 170],
    [950, -1500, 90, 130],
    [-1000, -2100, 120, 150],
    [1150, -2500, 140, 160],
    [-1250, 100, 70, 120]
  ];
  // Precompute 1/(2 sigma^2) and a cutoff radius squared for each island.
  for (var ii = 0; ii < ISLANDS.length; ii++) {
    var isl = ISLANDS[ii];
    isl[4] = 1 / (2 * isl[3] * isl[3]);
    isl[5] = 14 * isl[3] * isl[3];
  }

  // How many rings, and somewhere to put them until js/rings.js deals the first match.
  var RING_DEFS = [];
  for (var rd = 0; rd < 14; rd++) RING_DEFS.push(rd < 8 ? [0, 95, -350 - rd * 320] : [valleyCentre(-3340 - (rd - 8) * 344), 110, -3340 - (rd - 8) * 344]);
  var RING_R = 30;

  // ---------------------------------------------------------------- maths
  function sstep(t) { // smoothstep on an already normalised value
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    return t * t * (3 - 2 * t);
  }
  function noise(x, z) { // cheap deterministic noise, roughly -1.5..1.5
    return Math.sin(x * 0.011 + z * 0.007) * Math.cos(z * 0.013 - x * 0.005) +
      0.5 * Math.sin(x * 0.031 + 1.3) * Math.sin(z * 0.027 + 0.7);
  }
  function valleyCentre(z) {
    if (z > -3400 || z < -5200) return 0;
    return 160 * Math.sin(((z + 3400) / 1800) * TWO_PI);
  }

  // Ground height. Pure maths, no THREE, no allocation.
  function heightAt(x, z) {
    var ax = x < 0 ? -x : x;

    // ---- open sea with a few islands
    if (z > -3100) {
      // departure island: a flat-topped headland carrying the take-off strip.
      // Only exists for z > 290, so nothing changes for z < 280.
      if (z > 290 && ax < 330) {
        var dm = sstep((z - 295 - 4 * (1 + Math.sin(x * 0.03))) / 90);
        if (z > 1280) dm *= 1 - sstep((z - 1290 - 12 * Math.sin(x * 0.021)) / 90);
        if (ax > 190) dm *= 1 - sstep((ax - 200 - 14 * Math.sin(z * 0.013 + (x > 0 ? 0 : 2))) / 95);
        if (dm > 0) {
          var dh = BASE;
          if (x < -125) { // low dunes on the western side only, clear of the strip
            var dn = 5 + 6 * noise(x * 3, z * 3);
            if (dn > 0) dh += dn * sstep((-x - 125) / 50);
          }
          return SEA + (dh - SEA) * dm;
        }
      }
      var h = SEA;
      if (ax > 450) {
        for (var i = 0; i < ISLANDS.length; i++) {
          var I = ISLANDS[i];
          var dx = x - I[0], dz = z - I[1];
          var d2 = dx * dx + dz * dz;
          if (d2 < I[5]) h += I[2] * Math.exp(-d2 * I[4]);
        }
      }
      return h;
    }

    // ---- mainland mask: wobbly coast, tapering to sea at the sides and far end
    var m = sstep((-3140 - z - 40 * Math.sin(x * 0.0045 + 1)) / 220);
    if (ax > 1300) m *= 1 - sstep((ax - 1300) / 260);
    if (z < -7400) m *= 1 - sstep((-7400 - z) / 250);
    if (m <= 0) return SEA;

    var lh = BASE;
    // fo: 1 through the valley, fading to 0 between z -5100 and -5500
    var fo = z > -5100 ? 1 : (z < -5500 ? 0 : 1 - sstep((-5100 - z) / 400));

    if (fo > 0) {
      var fi = sstep((-3300 - z) / 300);
      if (fi > 0) {
        var d = x - valleyCentre(z);
        if (d < 0) d = -d;
        if (d > 110) {
          var ridge = sstep((d - 110) / 310) * (230 + 30 * noise(x, z));
          if (d > 600) ridge *= 1 - 0.45 * sstep((d - 600) / 700);
          lh += ridge * fi * fo;
        }
      }
    }
    if (fo < 1 && ax > 300) {
      var hill = 22 + 20 * noise(x * 1.7, z * 1.7);
      if (hill > 0) lh += hill * sstep((ax - 300) / 350) * (1 - fo);
    }
    return SEA + (lh - SEA) * m;
  }

  // ---------------------------------------------------------------- batching
  // Merges many small coloured primitives into one non-indexed geometry so the
  // whole lot costs a single draw call. Build-time only.
  var _m4 = null, _p = null, _q = null, _s = null, _e = null, _c = null, _c2 = null;
  function tmp() {
    if (_m4) return;
    _m4 = new THREE.Matrix4(); _p = new THREE.Vector3(); _q = new THREE.Quaternion();
    _s = new THREE.Vector3(); _e = new THREE.Euler(); _c = new THREE.Color(); _c2 = new THREE.Color();
  }
  // Lightweight geometry record: flat array of triangle corners plus its y range.
  function G(arr) {
    var y0 = 1e9, y1 = -1e9;
    for (var i = 1; i < arr.length; i += 3) { if (arr[i] < y0) y0 = arr[i]; if (arr[i] > y1) y1 = arr[i]; }
    return { a: arr, y0: y0, y1: y1 };
  }
  function fromThree(geo) {
    var g = geo.index ? geo.toNonIndexed() : geo;
    var a = new Float32Array(g.attributes.position.array);
    if (g !== geo) g.dispose();
    geo.dispose();
    return G(a);
  }
  function coneGeo(n) { // n side triangles, apex at y 0.5, base radius 1 at y -0.5, open base
    var a = [];
    for (var k = 0; k < n; k++) {
      var a0 = k / n * TWO_PI, a1 = (k + 1) / n * TWO_PI;
      a.push(0, 0.5, 0, Math.cos(a1), -0.5, Math.sin(a1), Math.cos(a0), -0.5, Math.sin(a0));
    }
    return G(a);
  }
  function triOut(a, x1, y1, z1, x2, y2, z2, x3, y3, z3, ox, oy, oz) { // wound to face away from o
    var ux = x2 - x1, uy = y2 - y1, uz = z2 - z1, vx = x3 - x1, vy = y3 - y1, vz = z3 - z1;
    var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (nx * (x1 - ox) + ny * (y1 - oy) + nz * (z1 - oz) >= 0) a.push(x1, y1, z1, x2, y2, z2, x3, y3, z3);
    else a.push(x1, y1, z1, x3, y3, z3, x2, y2, z2);
  }
  function roofGeo() { // gable roof prism: ridge along z at y 0.5, eaves at y -0.5
    var a = [], o = [0, -0.2, 0];
    function t(p, q, r) { triOut(a, p[0], p[1], p[2], q[0], q[1], q[2], r[0], r[1], r[2], o[0], o[1], o[2]); }
    var A = [-0.5, -0.5, -0.5], B = [0.5, -0.5, -0.5], C = [0, 0.5, -0.5];
    var D = [-0.5, -0.5, 0.5], E = [0.5, -0.5, 0.5], F = [0, 0.5, 0.5];
    t(A, C, F); t(A, F, D); t(B, E, F); t(B, F, C); t(A, B, C); t(D, F, E);
    return G(a);
  }
  function goreGeo(profile, n) { // one of n gores of a surface of revolution (profile = [r, y] pairs)
    var a = [], a0 = 0, a1 = TWO_PI / n;
    for (var k = 0; k < profile.length - 1; k++) {
      var r0 = profile[k][0], y0 = profile[k][1], r1 = profile[k + 1][0], y1 = profile[k + 1][1];
      var ym = (y0 + y1) / 2;
      if (r0 > 0) triOut(a, r0 * Math.cos(a0), y0, r0 * Math.sin(a0), r0 * Math.cos(a1), y0, r0 * Math.sin(a1), r1 * Math.cos(a0), y1, r1 * Math.sin(a0), 0, ym, 0);
      if (r1 > 0) triOut(a, r0 * Math.cos(a1), y0, r0 * Math.sin(a1), r1 * Math.cos(a1), y1, r1 * Math.sin(a1), r1 * Math.cos(a0), y1, r1 * Math.sin(a0), 0, ym, 0);
    }
    return G(a);
  }

  function Batch() { this.pos = []; this.col = []; }
  // hexTop (optional) gives a vertical gradient from hex at the bottom of the
  // primitive to hexTop at its top; shade (optional) multiplies the colour.
  Batch.prototype.add = function (geo, hex, x, y, z, rx, ry, rz, sx, sy, sz, hexTop, shade) {
    tmp();
    _p.set(x || 0, y || 0, z || 0);
    _e.set(rx || 0, ry || 0, rz || 0);
    _q.setFromEuler(_e);
    _s.set(sx === undefined ? 1 : sx, sy === undefined ? 1 : sy, sz === undefined ? 1 : sz);
    _m4.compose(_p, _q, _s);
    var e = _m4.elements;
    _c.setHex(hex);
    var k = shade === undefined ? 1 : shade;
    var grad = hexTop !== undefined && hexTop !== null && geo.y1 > geo.y0;
    if (grad) _c2.setHex(hexTop);
    var a = geo.a, y0 = geo.y0, inv = grad ? 1 / (geo.y1 - geo.y0) : 0;
    var pos = this.pos, col = this.col;
    for (var i = 0; i < a.length; i += 3) {
      var vx = a[i], vy = a[i + 1], vz = a[i + 2];
      pos.push(e[0] * vx + e[4] * vy + e[8] * vz + e[12],
        e[1] * vx + e[5] * vy + e[9] * vz + e[13],
        e[2] * vx + e[6] * vy + e[10] * vz + e[14]);
      if (grad) {
        var t = (vy - y0) * inv;
        col.push((_c.r + (_c2.r - _c.r) * t) * k, (_c.g + (_c2.g - _c.g) * t) * k, (_c.b + (_c2.b - _c.b) * t) * k);
      } else col.push(_c.r * k, _c.g * k, _c.b * k);
    }
  };
  // Copies another batch in, turned about y by ry, scaled by s and moved to x,y,z.
  Batch.prototype.addBatch = function (o, x, y, z, ry, s) {
    var c = Math.cos(ry || 0), sn = Math.sin(ry || 0), k = s === undefined ? 1 : s;
    var p = o.pos, pos = this.pos;
    for (var i = 0; i < p.length; i += 3) {
      var vx = p[i] * k, vy = p[i + 1] * k, vz = p[i + 2] * k;
      pos.push(x + vx * c + vz * sn, y + vy, z - vx * sn + vz * c);
    }
    Array.prototype.push.apply(this.col, o.col);
  };
  Batch.prototype.tris = function () { return this.pos.length / 9; };
  Batch.prototype.geometry = function () {
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.col), 3));
    g.computeVertexNormals(); // non-indexed, so this gives flat faces
    g.computeBoundingSphere();
    return g;
  };
  Batch.prototype.mesh = function (unlit, opts) {
    var o = { vertexColors: true };
    if (opts) for (var k in opts) o[k] = opts[k];
    var mat = unlit ? new THREE.MeshBasicMaterial(o) : new THREE.MeshLambertMaterial(o);
    return new THREE.Mesh(this.geometry(), mat);
  };
  function makeRng(seed) { // small deterministic generator for decoration
    var s = seed >>> 0;
    return function () {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  // Shared primitive shapes, made once per build().
  var P = null;
  function makePrims() {
    P = {
      box: fromThree(new THREE.BoxGeometry(1, 1, 1)),
      cyl: fromThree(new THREE.CylinderGeometry(1, 1, 1, 8)),
      cyl6: fromThree(new THREE.CylinderGeometry(1, 1, 1, 6)),
      taper: fromThree(new THREE.CylinderGeometry(0.72, 1, 1, 8)),
      flare: fromThree(new THREE.CylinderGeometry(1, 0.78, 1, 8)),
      ico0: fromThree(new THREE.IcosahedronGeometry(1, 0)),
      ico1: fromThree(new THREE.IcosahedronGeometry(1, 1)),
      cone4: coneGeo(4), cone6: coneGeo(6), cone8: coneGeo(8),
      roof: roofGeo(),
      plate: G([-0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5]),
      gore: goreGeo([[0.16, -1.0], [0.52, -0.62], [0.9, -0.12], [1.0, 0.3], [0.86, 0.68], [0.5, 0.93], [0, 1.0]], 10),
      frond: G([0, 0, 0, 0.5, 0.05, -0.16, 0.5, 0.05, 0.16, 0.5, 0.05, -0.16, 1, -0.38, 0, 0.5, 0.05, 0.16])
    };
  }

  // ---------------------------------------------------------------- state
  var root = null;
  var rings = [];
  var blinkers = [];   // meshes toggled in update
  var strobes = [];    // approach lights, sequenced
  var waterMat = null, skyMat = null;
  var nextMark = null, balloons = null;
  var H = null;        // terrain grid heights (for the shoreline map and draped decals)
  var stats = { tris: 0, meshes: 0, buildMs: 0 };

  var bridge = { z: -2900, deckY0: 62, deckY1: 70, towerX: 130, towerHalf: 9, towerTop: 165, halfSpan: 430 };
  var runway = { x0: -30, x1: 30, zStart: -6000, zEnd: -6900, y: BASE };
  var depRunway = { x0: -30, x1: 30, zStart: 1150, zEnd: 450, y: BASE };

  function addMesh(m) { root.add(m); return m; }

  // ---------------------------------------------------------------- light and sky
  function buildLights(scene) {
    scene.background = new THREE.Color(COL.horizon);
    scene.fog = new THREE.Fog(COL.horizon, FOG_NEAR, FOG_FAR);
    root.add(new THREE.HemisphereLight(LIGHT.hemiSky, LIGHT.hemiGround, LIGHT.hemi));
    var sun = new THREE.DirectionalLight(LIGHT.key, LIGHT.keyI);   // warm key
    sun.position.set(SUN.x, SUN.y, SUN.z);
    root.add(sun);
    var fill = new THREE.DirectionalLight(LIGHT.fill, LIGHT.fillI); // cool fill from behind the pilot
    fill.position.set(0.6, 0.35, 0.72);
    root.add(fill);
  }

  // Gradient dome with a sun. The vertex shader drops the camera translation, so
  // the dome follows whatever camera renders it and never meets the far plane.
  function buildSky() {
    skyMat = new THREE.ShaderMaterial({
      uniforms: {
        uZenith: { value: new THREE.Color(COL.zenith) }, uMid: { value: new THREE.Color(COL.skyMid) },
        uHorizon: { value: new THREE.Color(COL.horizon) }, uSunCol: { value: new THREE.Color(COL.sunDisc) },
        uGlow: { value: new THREE.Color(COL.sunGlow) }, uSun: { value: new THREE.Vector3(SUN.x, SUN.y, SUN.z).normalize() }
      },
      vertexShader: [
        'varying vec3 vDir;',
        'void main(){',
        '  vDir = position;',
        '  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);',
        '  p.z = p.w * 0.9999;',
        '  gl_Position = p;',
        '}'].join('\n'),
      fragmentShader: [
        'uniform vec3 uZenith; uniform vec3 uMid; uniform vec3 uHorizon; uniform vec3 uSunCol; uniform vec3 uGlow; uniform vec3 uSun;',
        'varying vec3 vDir;',
        'void main(){',
        '  vec3 d = normalize(vDir);',
        '  float h = max(d.y, 0.0);',
        '  vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.26, h));',
        '  col = mix(col, uZenith, smoothstep(0.16, 0.8, h));',
        '  float s = max(dot(d, uSun), 0.0);',
        '  float s2 = s * s; float s8 = s2 * s2 * s2 * s2;',
        '  col += uGlow * (0.20 * s8 + 0.45 * pow(s, 90.0));',       // wide warm haze and tight glow
        '  col = mix(col, uSunCol, smoothstep(0.9990, 0.9996, s));', // disc
        '  col += uSunCol * 0.6 * pow(s, 900.0);',
        '  gl_FragColor = vec4(col, 1.0);',
        '}'].join('\n'),
      side: THREE.BackSide, depthTest: false, depthWrite: false, fog: false
    });
    skyMat.toneMapped = false;
    var sky = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 8), skyMat);
    sky.frustumCulled = false;
    sky.renderOrder = -1000;
    addMesh(sky);
  }

  // ---------------------------------------------------------------- small generated textures
  function noiseTexture() { // 128 px tileable value noise, two independent channels
    var N = 128, data = new Uint8Array(N * N * 4), rnd = makeRng(1337);
    function layer(period) {
      var g = new Float32Array(period * period), i;
      for (i = 0; i < g.length; i++) g[i] = rnd();
      return function (u, v) {
        var x = u * period, y = v * period;
        var x0 = Math.floor(x), y0 = Math.floor(y);
        var fx = x - x0, fy = y - y0;
        fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
        var xa = x0 % period, xb = (x0 + 1) % period, ya = y0 % period, yb = (y0 + 1) % period;
        var a = g[ya * period + xa], b = g[ya * period + xb], c = g[yb * period + xa], d = g[yb * period + xb];
        return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
      };
    }
    var L = [layer(4), layer(8), layer(16), layer(4), layer(8), layer(16)];
    for (var j = 0; j < N; j++) {
      for (var i = 0; i < N; i++) {
        var u = i / N, v = j / N, o = (j * N + i) * 4;
        data[o] = 255 * (0.5 * L[0](u, v) + 0.32 * L[1](u, v) + 0.18 * L[2](u, v));
        data[o + 1] = 255 * (0.5 * L[3](u, v) + 0.32 * L[4](u, v) + 0.18 * L[5](u, v));
        data[o + 2] = 128; data[o + 3] = 255;
      }
    }
    var t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true; t.needsUpdate = true;
    return t;
  }
  function glowTexture(peak, width, inner) { // soft ring of light; radius 1 = edge of the quad
    var N = 128, data = new Uint8Array(N * N * 4);
    for (var j = 0; j < N; j++) {
      for (var i = 0; i < N; i++) {
        var x = (i + 0.5) / N * 2 - 1, y = (j + 0.5) / N * 2 - 1, r = Math.sqrt(x * x + y * y);
        var k = (r - peak) / width, a = Math.exp(-k * k);
        if (r < peak) a = Math.max(a, inner * (0.25 + 0.75 * (r / peak) * (r / peak)));
        a *= 1 - sstep((r - 0.86) / 0.14);
        var o = (j * N + i) * 4;
        data[o] = data[o + 1] = data[o + 2] = 255; data[o + 3] = Math.round(255 * Math.min(1, a));
      }
    }
    var t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
    return t;
  }

  // ---------------------------------------------------------------- terrain grid helpers
  var DXc = (TX1 - TX0) / NX, DZc = (TZ0 - TZ1) / NZ; // cell size (both positive)
  function meshH(x, z) { // height of the drawn terrain mesh (same triangle split as buildTerrain)
    var gx = (x - TX0) / DXc, gz = (TZ0 - z) / DZc;
    if (gx < 0) gx = 0; else if (gx > NX - 0.001) gx = NX - 0.001;
    if (gz < 0) gz = 0; else if (gz > NZ - 0.001) gz = NZ - 0.001;
    var i = Math.floor(gx), j = Math.floor(gz), u = gx - i, v = gz - j, c = NX + 1;
    var a = H[j * c + i], b = H[j * c + i + 1], cc = H[(j + 1) * c + i], d = H[(j + 1) * c + i + 1];
    if (u + v <= 1) return a + (b - a) * u + (cc - a) * v;
    return d + (cc - d) * (1 - u) + (b - d) * (1 - v);
  }
  var SHX = SUN.x / Math.sqrt(SUN.x * SUN.x + SUN.z * SUN.z), SHZ = SUN.z / Math.sqrt(SUN.x * SUN.x + SUN.z * SUN.z);
  var SHT = SUN.y / Math.sqrt(SUN.x * SUN.x + SUN.z * SUN.z);
  var SH_STEPS = [18, 40, 68, 100, 140, 190, 250, 320];
  function sunShade(x, h, z) { // 0 = open to the sun, 1 = fully behind terrain
    var occ = 0;
    for (var k = 0; k < SH_STEPS.length; k++) {
      var t = SH_STEPS[k];
      var g = heightAt(x + SHX * t, z + SHZ * t) - (h + 1.5 + t * SHT);
      if (g > 0) { g /= t * 0.22; if (g > occ) occ = g; if (occ >= 1) return 1; }
    }
    return occ;
  }
  function litAt(x, z) { // brightness multiplier for decoration standing at x,z
    return 1 - 0.34 * sunShade(x, heightAt(x, z) + 4, z);
  }

  // ---------------------------------------------------------------- water
  function buildWater() {
    // shoreline map: R = how shallow (0 deep .. 0.5 waterline .. 1 dry), from the drawn mesh
    var W = 512, Hh = 1024, data = new Uint8Array(W * Hh);
    for (var j = 0; j < Hh; j++) {
      var z = TZ0 - (j + 0.5) / Hh * (TZ0 - TZ1);
      for (var i = 0; i < W; i++) {
        var x = TX0 + (i + 0.5) / W * (TX1 - TX0);
        var v = (meshH(x, z) - SEA) / (-2 * SEA);
        data[j * W + i] = v <= 0 ? 0 : (v >= 1 ? 255 : Math.round(v * 255));
      }
    }
    var depth = new THREE.DataTexture(data, W, Hh, THREE.LuminanceFormat);
    depth.magFilter = depth.minFilter = THREE.LinearFilter;
    depth.wrapS = depth.wrapT = THREE.ClampToEdgeWrapping;
    depth.needsUpdate = true;

    var uni = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      uTime: { value: 0 }, uPhase: { value: 0 },
      uOrigin: { value: new THREE.Vector2(TX0, TZ0) },
      uInv: { value: new THREE.Vector2(1 / (TX1 - TX0), -1 / (TZ0 - TZ1)) },
      uDeep: { value: new THREE.Color(COL.deep) }, uMid: { value: new THREE.Color(COL.mid) },
      uShallow: { value: new THREE.Color(COL.shallow) }, uLagoon: { value: new THREE.Color(COL.lagoon) },
      uSky: { value: new THREE.Color(COL.horizon) }, uSkyHi: { value: new THREE.Color(COL.skyMid) },
      uSunCol: { value: new THREE.Color(COL.sunDisc) },
      uSun: { value: new THREE.Vector3(SUN.x, SUN.y, SUN.z).normalize() }
    }]);
    uni.tDepth = { value: depth };
    uni.tNoise = { value: noiseTexture() };
    waterMat = new THREE.ShaderMaterial({
      uniforms: uni, fog: true,
      vertexShader: [
        'varying vec3 vW;',
        '#include <fog_pars_vertex>',
        'void main(){',
        '  vec4 wp = modelMatrix * vec4(position, 1.0);',
        '  vW = wp.xyz;',
        '  vec4 mvPosition = viewMatrix * wp;',
        '  gl_Position = projectionMatrix * mvPosition;',
        '  #include <fog_vertex>',
        '}'].join('\n'),
      fragmentShader: [
        'uniform sampler2D tDepth; uniform sampler2D tNoise;',
        'uniform float uTime; uniform float uPhase; uniform vec2 uOrigin; uniform vec2 uInv;',
        'uniform vec3 uDeep; uniform vec3 uMid; uniform vec3 uShallow; uniform vec3 uLagoon;',
        'uniform vec3 uSky; uniform vec3 uSkyHi; uniform vec3 uSunCol; uniform vec3 uSun;',
        'varying vec3 vW;',
        '#include <common>',
        '#include <fog_pars_fragment>',
        'void main(){',
        '  vec2 p = vW.xz;',
        '  float d = texture2D(tDepth, (p - uOrigin) * uInv).r;',
        '  vec3 V = cameraPosition - vW; float dist = length(V); V /= dist;',
        '  vec4 n1 = texture2D(tNoise, p * 0.0035 + vec2(uTime * 0.012, uTime * 0.008));',
        '  vec4 n2 = texture2D(tNoise, p * 0.0130 + vec2(-uTime * 0.020, uTime * 0.015));',
        '  vec4 n3 = texture2D(tNoise, p * 0.0007 + vec2(uTime * 0.002, 0.0));',
        '  vec4 n4 = texture2D(tNoise, p * 0.0470 + vec2(uTime * 0.030, -uTime * 0.021));',
        '  float near = 1.0 - smoothstep(250.0, 1400.0, dist);',
        '  vec2 w = (n1.rg - 0.5) * 0.7 + (n2.rg - 0.5) * 0.7 + (n4.rg - 0.5) * 0.9 * near;',
        '  float amp = 0.22 + 0.30 * near;',
        '  vec3 N = normalize(vec3(w.x * amp, 1.0, w.y * amp));',
        // depth tint: deep blue offshore, turquoise shallows, pale lagoon at the beach
        '  vec3 col = mix(uDeep, uMid, smoothstep(0.0, 0.16, d) * 0.85 + (n3.r - 0.35) * 0.55);',
        '  col = mix(col, uShallow, smoothstep(0.10, 0.36, d));',
        '  col = mix(col, uLagoon, smoothstep(0.33, 0.50, d) * 0.8);',
        '  col *= 0.93 + 0.14 * n1.g;',
        // sky reflection at grazing angles
        '  float fres = pow(1.0 - max(dot(V, N), 0.0), 4.0);',
        '  vec3 R = reflect(-V, N);',
        '  col = mix(col, mix(uSky, uSkyHi, clamp(R.y * 2.2, 0.0, 1.0)), fres * 0.6);',
        // moving highlights: fine wavelets nearby, hard glitter towards the sun
        '  float crest = smoothstep(0.30, 0.46, n2.r * n4.g) * near;',
        '  col += vec3(0.16, 0.20, 0.20) * crest;',
        '  float sd = max(dot(R, uSun), 0.0);',
        '  col += uSunCol * (pow(sd, 260.0) * 1.0 + pow(sd, 24.0) * 0.10);',
        // surf: wave lines rolling in over the shallows and a foam fringe on the beach
        '  float roll = sin(d * 95.0 + uPhase + n1.r * 5.0);',
        '  float lines = smoothstep(0.82, 0.98, roll) * smoothstep(0.24, 0.40, d) * (0.35 + 0.5 * n2.r);',
        '  float foam = smoothstep(0.445, 0.485, d + (n2.g - 0.5) * 0.07 + 0.012 * roll);',
        '  col = mix(col, vec3(1.0), clamp(max(foam * 0.92, lines * 0.6), 0.0, 1.0));',
        '  gl_FragColor = vec4(col, 1.0);',
        '  #include <fog_fragment>',
        '}'].join('\n')
    });
    waterMat.toneMapped = false;
    var g = new THREE.PlaneGeometry(24000, 24000, 1, 1);
    g.rotateX(-Math.PI / 2);
    var w = new THREE.Mesh(g, waterMat);
    w.position.set(0, 0, -3600);
    w.frustumCulled = false;
    addMesh(w);
  }

  // ---------------------------------------------------------------- terrain
  var FIELD_COLS = [0x9bd65c, 0x72c04c, 0xdccb62, 0xb9d66a, 0xa8905a, 0x5aaa46, 0xcfdc72, 0x86c85a];
  function buildTerrain() {
    var cols = NX + 1, rows = NZ + 1;
    var dx = DXc, dz = -DZc;
    H = new Float32Array(cols * rows);
    var SHD = new Float32Array(cols * rows); // baked light per grid vertex (shadow and openness)
    var SHB = new Float32Array(cols * rows); // how much of that is sun shadow (for a blue tint)
    var i, j;
    for (j = 0; j < rows; j++) {
      for (i = 0; i < cols; i++) H[j * cols + i] = heightAt(TX0 + i * dx, TZ0 + j * dz);
    }
    var AOX = [1, 0.7, 0, -0.7, -1, -0.7, 0, 0.7], AOZ = [0, 0.7, 1, 0.7, 0, -0.7, -1, -0.7];
    for (j = 0; j < rows; j++) {
      for (i = 0; i < cols; i++) {
        var hh = H[j * cols + i], k = j * cols + i;
        if (hh < -3) { SHD[k] = 1; continue; }
        var px = TX0 + i * dx, pz = TZ0 + j * dz, avg = 0;
        for (var q = 0; q < 8; q++) avg += heightAt(px + AOX[q] * 85, pz + AOZ[q] * 85);
        avg = avg / 8 - hh;                                  // >0 in a hollow, <0 on a crest
        var ao = avg > 0 ? 1 - Math.min(0.28, avg / 85 * 0.9) : 1 + Math.min(0.10, -avg / 85 * 0.5);
        var sh = sunShade(px, hh, pz);
        SHD[k] = ao; SHB[k] = sh;
      }
    }
    var pos = [], col = [], vk = [];
    var cWet = new THREE.Color(COL.sandWet), cSand = new THREE.Color(COL.sand), cDune = new THREE.Color(COL.dune),
      cLo = new THREE.Color(COL.grassLo), cHi = new THREE.Color(COL.grassHi), cMeadow = new THREE.Color(COL.meadow),
      cForest = new THREE.Color(COL.forest), cRock = new THREE.Color(COL.rock), cWarm = new THREE.Color(COL.rockWarm),
      cTop = new THREE.Color(COL.peak), cLawn = new THREE.Color(0x84cc58), c = new THREE.Color(), c2 = new THREE.Color();

    function tri(ci, cj, x1, y1, z1, k1, x2, y2, z2, k2, x3, y3, z3, k3) {
      if (y1 < 0 && y2 < 0 && y3 < 0) return; // hidden under the water plane
      var ux = x2 - x1, uy = y2 - y1, uz = z2 - z1;
      var vx = x3 - x1, vy = y3 - y1, vz = z3 - z1;
      var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      var slope = ny / Math.sqrt(nx * nx + ny * ny + nz * nz);
      var h = (y1 + y2 + y3) / 3;
      var cx = (x1 + x2 + x3) / 3, cz = (z1 + z2 + z3) / 3;
      var jit = 0.5 + 0.5 * Math.sin(cx * 12.9898 + cz * 78.233); // 0..1 face jitter
      var cjit = 0.5 + 0.5 * Math.sin(ci * 12.9898 + cj * 78.233);    // same for both halves of a cell
      var n = noise(cx * 2.1 + 40, cz * 2.1 - 70), n2 = noise(cx * 5.3 - 200, cz * 5.3 + 90);
      var acx = cx < 0 ? -cx : cx;
      if (h < 0.9) c.copy(cWet);
      else if (h < 4.2 + 1.6 * jit) c.copy(cSand);
      else if (h < 6.8 + 2 * jit) c.copy(cSand).lerp(cDune, 0.75);
      else {
        var t = h / 170 + 0.16 * n; if (t < 0) t = 0; else if (t > 1) t = 1;
        c.copy(cLo).lerp(cHi, t);
        if (n2 > 0.45) c.lerp(cMeadow, Math.min(0.45, (n2 - 0.45) * 0.9));
        else if (n2 < -0.5) c.lerp(cForest, Math.min(0.4, (-0.5 - n2) * 0.8));
        var flatLand = slope > 0.985;
        var onArr = cz < -5480 && acx < 320 && (acx < 115 || (cz < -5930 && cz > -6960));
        var onDep = cz > 380 && cz < 1260 && acx < 200;
        if (flatLand && (onArr || onDep)) c.copy(cLawn);          // mown airfield grass
        else if (flatLand && cz < -5380 && h < 42) {             // farm patchwork on the plain
          var fid = (ci >> 2) * 31 + Math.floor(cj / 3) * 17;
          c2.setHex(FIELD_COLS[((fid * 2654435761) >>> 8) % FIELD_COLS.length]);
          c.lerp(c2, 0.82);
        }
        var steep = sstep((0.715 - slope) / 0.08);
        if (h < 26) steep *= h / 26;
        var high = sstep((h - 150 - 34 * n) / 75);
        var r = steep > high ? steep : high;
        if (r > 0) { c2.copy(cRock).lerp(cWarm, jit * 0.7); c.lerp(c2, r); }
        var pk = sstep((h - 226 - 12 * n) / 26);
        if (pk > 0) c.lerp(cTop, pk * (0.55 + 0.45 * slope));
      }
      var kf = slope > 0.985 ? 0.97 + 0.06 * cjit : 0.96 + 0.08 * jit;
      pos.push(x1, y1, z1, x2, y2, z2, x3, y3, z3);
      var ks = [k1, k2, k3];
      vk.push(k1, k2, k3);
      for (var m = 0; m < 3; m++) {
        var a = SHD[ks[m]] * kf, s = SHB[ks[m]];
        col.push(c.r * a * (1 - 0.36 * s), c.g * a * (1 - 0.30 * s), c.b * a * (1 - 0.20 * s));
      }
    }

    for (j = 0; j < NZ; j++) {
      var z0 = TZ0 + j * dz, z1 = z0 + dz;
      for (i = 0; i < NX; i++) {
        var x0 = TX0 + i * dx, x1 = x0 + dx;
        var ka = j * cols + i, kb = ka + 1, kc = ka + cols, kd = kc + 1;
        var a = H[ka], b = H[kb], cc = H[kc], d = H[kd];
        if (a < 0 && b < 0 && cc < 0 && d < 0) continue;
        tri(i, j, x0, a, z0, ka, x1, b, z0, kb, x0, cc, z1, kc);
        tri(i, j, x1, b, z0, kb, x1, d, z1, kd, x0, cc, z1, kc);
      }
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3));
    g.computeVertexNormals();
    // soften the facets: blend each flat face normal half-way to the smooth surface normal
    var na = g.attributes.normal.array;
    for (i = 0; i < vk.length; i++) {
      var gk = vk[i], gi = gk % cols, gj = (gk - gi) / cols;
      var hl = H[gj * cols + (gi > 0 ? gi - 1 : gi)], hr = H[gj * cols + (gi < NX ? gi + 1 : gi)];
      var hu = H[(gj > 0 ? gj - 1 : gj) * cols + gi], hd = H[(gj < NZ ? gj + 1 : gj) * cols + gi];
      var sx = -(hr - hl) / (2 * dx), sz = -(hd - hu) / (2 * dz), sl = 1 / Math.sqrt(sx * sx + 1 + sz * sz);
      var bx = na[i * 3] + sx * sl, by = na[i * 3 + 1] + sl, bz = na[i * 3 + 2] + sz * sl;
      var bl = 1 / Math.sqrt(bx * bx + by * by + bz * bz);
      na[i * 3] = bx * bl; na[i * 3 + 1] = by * bl; na[i * 3 + 2] = bz * bl;
    }
    g.computeBoundingSphere();
    var mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true }));
    mesh.frustumCulled = false; // one long strip, always partly in view
    addMesh(mesh);
  }

  // ---------------------------------------------------------------- trees, rocks, bushes
  function plant(b, type, x, y, z, s, spin, k, rnd) {
    if (type === 0) {            // pine: two stacked cones
      b.add(P.cone6, 0x1c5a34, x, y + 6.2 * s, z, 0, spin, 0, 5 * s, 10.5 * s, 5 * s, 0x358c44, k);
      b.add(P.cone6, 0x2a7a3c, x, y + 12.2 * s, z, 0, spin + 0.5, 0, 3.5 * s, 9.5 * s, 3.5 * s, 0x58b257, k);
    } else if (type === 1) {     // broadleaf: trunk and one or two leafy blobs
      b.add(P.cone4, 0x6b4c30, x, y + 3 * s, z, 0, spin, 0, 1.0 * s, 7 * s, 1.0 * s, 0x86623e, k);
      b.add(P.ico0, 0x2c8238, x, y + 8.6 * s, z, spin, spin * 2, 0, 5.4 * s, 4.6 * s, 5.4 * s, 0x8ad65c, k);
      if (rnd() < 0.45) b.add(P.ico0, 0x338c3c, x + 3 * s * Math.cos(spin), y + 11.5 * s, z + 3 * s * Math.sin(spin), spin * 3, spin, 0, 3.6 * s, 3.2 * s, 3.6 * s, 0x9be066, k);
    } else if (type === 2) {     // palm: leaning trunk and a fan of fronds
      var lean = 0.16, tx = x + Math.cos(spin) * 1.6 * s, tz = z - Math.sin(spin) * 1.6 * s;
      b.add(P.cone4, 0x8a6a42, x + Math.cos(spin) * 0.8 * s, y + 4.6 * s, z - Math.sin(spin) * 0.8 * s, 0, spin, -lean, 0.55 * s, 9.6 * s, 0.55 * s, 0xa9865a, k);
      for (var f = 0; f < 6; f++) b.add(P.frond, f % 2 ? 0x3f9a3c : 0x57b648, tx, y + 9.2 * s, tz, 0, spin + f * 1.047, 0, 5.6 * s, 5.6 * s, 5.6 * s, null, k);
    } else if (type === 3) {     // bush
      b.add(P.ico0, 0x2f8238, x, y + 0.9 * s, z, spin, spin, 0, 2.8 * s, 1.9 * s, 2.8 * s, 0x7ccc56, k);
    } else {                     // rock
      b.add(P.ico0, 0x7c7b80, x, y + 0.2 * s, z, spin, spin * 2, spin * 3, 3.2 * s, 2.2 * s, 2.6 * s, 0xa9a6a4, k);
    }
  }

  function buildTrees() {
    var rnd = makeRng(4711);
    var zones = [new Batch(), new Batch(), new Batch()];
    var count = 0, tries = 0, MAXT = 1170;
    while (count < MAXT && tries < 30000) {
      tries++;
      var x = TX0 + 60 + rnd() * (TX1 - TX0 - 120);
      var z = TZ0 - 60 + rnd() * (TZ1 - TZ0 + 120);
      var size = 0.72 + rnd() * 0.75, spin = rnd() * TWO_PI, pick = rnd();
      var ax = x < 0 ? -x : x;
      var sea = z > -3100, dep = sea && z > 280 && ax < 340;
      if (sea && !dep && ax < 450) continue;
      var h = heightAt(x, z);
      if (h < 2.5 || h > 158) continue;
      var slope = Math.abs(heightAt(x + 10, z) - h) + Math.abs(heightAt(x, z + 10) - h);
      if (slope > 11) continue;
      var type;
      if (dep) {
        if (ax < 128) continue;                                              // clear climb-out
        if (x > 60 && x < 215 && z > 740 && z < 1180) continue;              // apron and buildings
        type = h < 8.5 ? 2 : (pick < 0.5 ? 1 : (pick < 0.8 ? 2 : 3));
        if (h < 9 && pick > 0.6) continue;
      } else if (sea) {                                                      // islands
        if (noise(x * 3.1 + 9, z * 3.1) < -0.55 && pick > 0.3) continue;
        type = h < 9 ? 2 : (h > 55 ? 0 : (pick < 0.62 ? 1 : (pick < 0.85 ? 0 : 3)));
        if (h < 9 && pick > 0.55) continue;
      } else {
        if (z < -5300 && ax < 210) continue;                                 // approach and airfield
        if (z < -5880 && z > -7020 && ax < 340) continue;
        if (h < 9.9) { if (pick > 0.25) continue; type = 2; }                // coast
        else if (h < 12 && z > -5450) {                                      // valley floor: bushes only
          var dc = x - valleyCentre(z); if (dc < 0) dc = -dc;
          if (dc < 42 || pick > 0.5) continue;
          type = 3; size *= 1.2;
        } else {
          var dens = 0.42 + 0.5 * noise(x * 3.1 + 9, z * 3.1);
          if (z < -5450) dens -= (h < 14 ? 0.3 : 0.12); else dens += 0.3;                             // keep the farmland open
          if (rnd() > dens) continue;
          type = h > 70 ? 0 : (h > 34 ? (pick < 0.6 ? 0 : 1) : (pick < 0.68 ? 1 : (pick < 0.9 ? 0 : 3)));
        }
      }
      var k = litAt(x, z) * (0.92 + 0.16 * rnd());
      plant(zones[sea ? 0 : (z > -5300 ? 1 : 2)], type, x, h - 0.6, z, size, spin, k, rnd);
      count++;
    }
    // rocks: beaches and steep faces
    var rocks = 0;
    for (tries = 0; tries < 9000 && rocks < 150; tries++) {
      var rx = TX0 + 60 + rnd() * (TX1 - TX0 - 120), rz = TZ0 - 60 + rnd() * (TZ1 - TZ0 + 120);
      var rh = heightAt(rx, rz);
      if (rh < -1.5 || rh > 200) continue;
      var arx = rx < 0 ? -rx : rx;
      if (rz > 280 && arx < 130) continue;
      if (rz < -5300 && arx < 330) continue;
      var rs = Math.abs(heightAt(rx + 10, rz) - rh) + Math.abs(heightAt(rx, rz + 10) - rh);
      var beach = rh < 3.5;
      if (!beach && rs < 9) continue;
      if (beach && rnd() > 0.5) continue;
      plant(zones[rz > -3100 ? 0 : (rz > -5300 ? 1 : 2)], 4, rx, rh, rz, (beach ? 0.7 : 0.9) + rnd() * 1.1, rnd() * TWO_PI, litAt(rx, rz), rnd);
      rocks++;
    }
    for (var i = 0; i < zones.length; i++) {
      if (zones[i].pos.length) addMesh(zones[i].mesh(false, { side: THREE.DoubleSide }));
    }
  }

  // ---------------------------------------------------------------- clouds and balloons
  function buildClouds() {
    var rnd = makeRng(90210);
    var sph = P.ico1.a, pos = [], col = [];
    var sl = Math.sqrt(SUN.x * SUN.x + SUN.y * SUN.y + SUN.z * SUN.z);
    function puff(cx, cy, cz, rx, ry, rz, baseY, topY) {
      for (var i = 0; i < sph.length; i += 3) {
        var nx = sph[i], ny = sph[i + 1], nz = sph[i + 2];
        var y = cy + ny * ry, under = 0;
        if (y < baseY) { y = baseY; under = 1; }
        pos.push(cx + nx * rx, y, cz + nz * rz);
        var l = 0.5 + 0.5 * (nx * SUN.x + ny * SUN.y + nz * SUN.z) / sl;
        var f = 0.42 * l + 0.28 * (0.5 + 0.5 * ny) + 0.42 * (y - baseY) / (topY - baseY);
        if (under) f *= 0.35;
        f = sstep(f * 1.25 - 0.08);
        col.push(0.60 + 0.40 * f, 0.70 + 0.30 * f, 0.86 + 0.14 * f);
      }
    }
    function cloud(cx, cy, cz, size, n, squash) {
      var topY = cy + size * 1.25 * squash, baseY = cy - size * 0.22 * squash;
      for (var k = 0; k < n; k++) {
        var t = n > 1 ? k / (n - 1) - 0.5 : 0;                // -0.5..0.5 along the cloud
        var bell = 1 - 3.2 * t * t;                           // big in the middle
        var r = size * (0.45 + 0.55 * bell) * (0.8 + 0.4 * rnd());
        var ox = t * size * 2.6 + (rnd() - 0.5) * size * 0.3;
        var oz = (rnd() - 0.5) * size * 0.9;
        var oy = r * 0.42 * squash + (rnd() - 0.5) * size * 0.12;
        puff(cx + ox, cy + oy, cz + oz, r, r * 0.78 * squash, r * 0.9, baseY, topY);
        if (bell > 0.6 && rnd() < 0.45) {                      // a tower on top of the core
          var r2 = r * 0.62;
          puff(cx + ox + (rnd() - 0.5) * r, cy + oy + r * 0.62 * squash, cz + oz + (rnd() - 0.5) * r * 0.6, r2, r2 * 0.8 * squash, r2, baseY, topY);
        }
      }
    }
    var n;
    // flanking cumulus beside the course, above anything the pilot needs to see
    for (n = 0; n < 13; n++) {
      var side = (n % 2) ? 1 : -1;
      cloud(side * (420 + rnd() * 950), 330 + rnd() * 150, 1100 - n * 690 - rnd() * 260, 46 + rnd() * 30, 4 + Math.floor(rnd() * 2), 1);
    }
    // big banks out towards the horizon
    for (n = 0; n < 8; n++) {
      var s2 = (n % 2) ? 1 : -1;
      cloud(s2 * (1900 + rnd() * 1300), 300 + rnd() * 260, 1200 - n * 1150 - rnd() * 500, 120 + rnd() * 70, 4, 0.9);
    }
    // a thin high layer overhead
    for (n = 0; n < 6; n++) {
      cloud((rnd() - 0.5) * 2600, 720 + rnd() * 160, 600 - n * 1500 - rnd() * 600, 95 + rnd() * 50, 3, 0.42);
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3));
    g.computeBoundingSphere();
    var mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true }));
    mesh.frustumCulled = false;
    addMesh(mesh);
  }

  function buildBalloons() {
    var defs = [ // x, y, z, size, colour A, colour B : all far off to the sides
      [-720, 250, -700, 1.0, 0xf0483a, 0xfff3d6], [860, 330, -1850, 1.15, 0x2f8fe8, 0xffd23a],
      [-930, 400, -3700, 1.2, 0xff9a1f, 0x7a3fd0], [820, 430, -4700, 1.1, 0x35c46a, 0xfff3d6],
      [-640, 230, -6250, 1.0, 0xe83f7a, 0x3fc6e8], [690, 210, 180, 0.95, 0xffd23a, 0xe0452c]
    ];
    var b = new Batch();
    for (var i = 0; i < defs.length; i++) {
      var d = defs[i], s = d[3], one = new Batch();
      for (var k = 0; k < 10; k++) one.add(P.gore, k % 2 ? d[4] : d[5], 0, 0, 0, 0, k * TWO_PI / 10, 0, 21, 25, 21, null, 0.84 + 0.16 * Math.cos(k * TWO_PI / 10 - 2.3));
      one.add(P.cyl, 0x4a3a2a, 0, -25.5, 0, 0, 0, 0, 3.6, 1.4, 3.6);
      one.add(P.box, 0x9a6a3a, 0, -35, 0, 0, 0, 0, 5, 4.2, 5, 0xc08a4c);
      for (k = 0; k < 4; k++) one.add(P.box, 0x3a3028, (k < 2 ? -2.3 : 2.3), -29.5, (k % 2 ? -2.3 : 2.3), 0, 0, 0, 0.25, 8, 0.25);
      b.addBatch(one, d[0], d[1], d[2], i * 1.3, s);
    }
    balloons = addMesh(b.mesh(false));
  }

  // ---------------------------------------------------------------- flat decals draped on the terrain mesh
  function drapeTri(b, x1, z1, x2, z2, x3, z3, hex, off) {
    tmp(); _c.setHex(hex);
    var y1 = meshH(x1, z1) + off, y2 = meshH(x2, z2) + off, y3 = meshH(x3, z3) + off;
    var ny = (z2 - z1) * (x3 - x1) - (x2 - x1) * (z3 - z1);
    if (ny >= 0) b.pos.push(x1, y1, z1, x2, y2, z2, x3, y3, z3); else b.pos.push(x1, y1, z1, x3, y3, z3, x2, y2, z2);
    b.col.push(_c.r, _c.g, _c.b, _c.r, _c.g, _c.b, _c.r, _c.g, _c.b);
  }
  function buildRiver(ground) {
    var prev = null, step = 14;
    for (var z = -3160; z >= -5246; z -= step) {
      var cx = valleyCentre(z), dxdz = (valleyCentre(z - 4) - valleyCentre(z + 4)) / -8;
      var l = Math.sqrt(1 + dxdz * dxdz), px = 1 / l, pz = -dxdz / l;       // across the flow
      var w = 11 + 3 * Math.sin(z * 0.013) + (z > -3420 ? (z + 3420) * 0.06 : 0); // half width, wider at the mouth
      var cur = { z: z, x: cx, px: px, pz: pz, w: w, ok: meshH(cx, z) > 0.6 };
      if (prev && prev.ok && cur.ok) {
        var o, hw0, hw1, hex, off;
        for (o = 0; o < 2; o++) {
          hw0 = prev.w + (o ? 0 : 6); hw1 = cur.w + (o ? 0 : 6);
          hex = o ? ((Math.round(z / step) % 2) ? 0x4bb4de : 0x55bde4) : 0xcdd08a; off = o ? 0.5 : 0.3;
          var ax = prev.x - prev.px * hw0, az = prev.z - prev.pz * hw0, bx = prev.x + prev.px * hw0, bz = prev.z + prev.pz * hw0;
          var cx2 = cur.x - cur.px * hw1, cz2 = cur.z - cur.pz * hw1, dx = cur.x + cur.px * hw1, dz = cur.z + cur.pz * hw1;
          drapeTri(ground, ax, az, bx, bz, cx2, cz2, hex, off);
          drapeTri(ground, bx, bz, dx, dz, cx2, cz2, hex, off);
        }
      }
      prev = cur;
    }
    // a pond where the river rises, just before the plain opens out
    for (var k = 0; k < 14; k++) {
      var a0 = k / 14 * TWO_PI, a1 = (k + 1) / 14 * TWO_PI;
      drapeTri(ground, 0, -5275, 50 * Math.cos(a0), -5275 + 40 * Math.sin(a0), 50 * Math.cos(a1), -5275 + 40 * Math.sin(a1), 0xcdd08a, 0.3);
      drapeTri(ground, 0, -5275, 43 * Math.cos(a0), -5275 + 33 * Math.sin(a0), 43 * Math.cos(a1), -5275 + 33 * Math.sin(a1), k % 2 ? 0x4bb4de : 0x55bde4, 0.5);
    }
  }

  // ---------------------------------------------------------------- scenery props
  var WALLS = [0xf4ead2, 0xf7d9b0, 0xe9eef2, 0xf2c9a2, 0xd9e6c8], ROOFS = [0xc8452f, 0x8a4a32, 0x3f6fae, 0xd0662a, 0x566a78];
  function house(b, x, z, ry, s, wi, ri) {
    var y = Math.min(heightAt(x, z), heightAt(x + 4, z + 4), heightAt(x - 4, z - 4)) - 0.4, k = litAt(x, z), one = new Batch();
    one.add(P.box, WALLS[wi % WALLS.length], 0, 2.6, 0, 0, 0, 0, 9, 5.2, 7, null, k);
    one.add(P.roof, ROOFS[ri % ROOFS.length], 0, 6.8, 0, 0, Math.PI / 2, 0, 8.2, 3.4, 10.2, null, k);
    one.add(P.box, 0x8a6a4a, 2.2, 8, 1.2, 0, 0, 0, 1, 2.4, 1, null, k);
    one.add(P.box, 0x5a4634, -1.5, 1.2, 3.55, 0, 0, 0, 1.4, 2.4, 0.2, null, k);
    one.add(P.box, 0x3f6f9a, 2, 2.8, 3.55, 0, 0, 0, 1.6, 1.4, 0.2, null, k);
    b.addBatch(one, x, y, z, ry, s);
  }
  function boat(b, x, z, ry, sailHex) {
    var one = new Batch();
    one.add(P.box, 0xf4f1e8, 0, 0.7, 0, 0, 0, 0, 9, 1.6, 3, 0xffffff);
    one.add(P.cone4, 0xf4f1e8, 5.6, 0.7, 0, 0, Math.PI / 4, -Math.PI / 2, 1.1, 2.4, 2.1);
    one.add(P.box, 0x2c5f9e, 0, 1.56, 0, 0, 0, 0, 9.1, 0.25, 3.1);
    one.add(P.box, 0x6a5240, 0.6, 7.5, 0, 0, 0, 0, 0.3, 13, 0.3);
    one.add(P.roof, sailHex, -1.6, 7.6, 0, 0, 0, 0, 4.6, 10.5, 0.16);
    one.add(P.roof, 0xffffff, 2.5, 6.6, 0, 0, 0, 0, 3.0, 8.5, 0.16);
    b.addBatch(one, x, 0, z, ry, 1.25);
  }
  // A small parked airliner, nose towards local -z. About 16 m long.
  function parkedPlane(b, x, y, z, ry, hex, s) {
    var one = new Batch(), HP = Math.PI / 2;
    one.add(P.cyl, 0xf6f6f2, 0, 2.3, 0, HP, 0, 0, 1.35, 11, 1.35);
    one.add(P.cone8, 0xf6f6f2, 0, 2.3, -6.9, -HP, 0, 0, 1.35, 2.8, 1.35);
    one.add(P.cone8, 0xf6f6f2, 0, 2.6, 7.6, HP, 0, 0, 1.3, 4.4, 1.05);
    one.add(P.box, 0x1f2f46, 0, 2.75, -5.6, 0, 0, 0, 2.3, 0.6, 1.3);           // windscreen
    one.add(P.box, hex, 0, 2.3, 0.2, 0, 0, 0, 2.76, 0.42, 10.6);                // cheat line
    one.add(P.box, 0xe9e9e4, 0, 1.75, -0.4, 0, 0, 0, 17, 0.32, 2.6);            // wing
    one.add(P.box, hex, 8.2, 2.25, -0.2, 0, 0, 0, 0.25, 1.1, 1.6);
    one.add(P.box, hex, -8.2, 2.25, -0.2, 0, 0, 0, 0.25, 1.1, 1.6);
    one.add(P.box, 0xe9e9e4, 0, 3.0, 8.3, 0, 0, 0, 6.2, 0.22, 1.6);             // tailplane
    one.add(P.box, hex, 0, 4.7, 8.3, 0.32, 0, 0, 0.3, 3.8, 2.2);                // fin
    one.add(P.cyl, 0x8a8f98, 3.3, 1.2, -1.0, HP, 0, 0, 0.62, 2.6, 0.62);
    one.add(P.cyl, 0x8a8f98, -3.3, 1.2, -1.0, HP, 0, 0, 0.62, 2.6, 0.62);
    one.add(P.box, 0x23252a, 0, 0.5, -4.6, 0, 0, 0, 0.4, 1.0, 0.8);
    one.add(P.box, 0x23252a, 2.2, 0.5, 0.4, 0, 0, 0, 0.5, 1.0, 0.9);
    one.add(P.box, 0x23252a, -2.2, 0.5, 0.4, 0, 0, 0, 0.5, 1.0, 0.9);
    b.addBatch(one, x, y, z, ry, s === undefined ? 1 : s);
  }
  function controlTower(b, x, y, z, s) {
    b.add(P.taper, 0xdcd8cc, x, y + 13 * s, z, 0, 0, 0, 4.6 * s, 26 * s, 4.6 * s, 0xf6f4ee);
    b.add(P.cyl, 0xb9b5aa, x, y + 26.6 * s, z, 0, 0, 0, 6.6 * s, 1.2 * s, 6.6 * s);
    b.add(P.flare, 0x1f6fb4, x, y + 29.9 * s, z, 0, 0, 0, 7.2 * s, 5.4 * s, 7.2 * s, 0x6fc4f2);
    b.add(P.cyl, 0xe0452c, x, y + 33.3 * s, z, 0, 0, 0, 8 * s, 1.4 * s, 8 * s);
    b.add(P.cone8, 0xc23a26, x, y + 35 * s, z, 0, 0, 0, 6 * s, 2 * s, 6 * s);
    b.add(P.cyl6, 0x8a8d92, x, y + 39.5 * s, z, 0, 0, 0, 0.4 * s, 7 * s, 0.4 * s);
    b.add(P.box, 0xcfcabd, x, y + 3 * s, z + 8 * s, 0, 0, 0, 12 * s, 6 * s, 9 * s);
    b.add(P.box, 0x566a78, x, y + 6.3 * s, z + 8 * s, 0, 0, 0, 13 * s, 0.7 * s, 10 * s);
    var lamp = new THREE.Mesh(new THREE.SphereGeometry(1.4 * s, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff3020 }));
    lamp.position.set(x, y + 43.5 * s, z);
    addMesh(lamp);
    blinkers.push({ mesh: lamp, period: 1.1, on: 0.45, phase: 0.2 + x * 0.01 });
  }
  // Hangar with a barrel roof. The door faces +x when face = 1, -x when face = -1.
  function hangar(b, x, y, z, w, d, hex, face) {
    b.add(P.box, 0xc4c8ce, x, y + 5, z, 0, 0, 0, w, 10, d, 0xdfe2e6);
    b.add(P.cyl, hex, x, y + 10, z, 0, 0, Math.PI / 2, 5.5, w, d / 2);
    b.add(P.box, 0x4d535c, x + face * (w / 2 + 0.15), y + 4.4, z, 0, 0, 0, 0.5, 8.8, d * 0.72, 0x6a717c);
    b.add(P.box, 0xf2c531, x + face * (w / 2 + 0.2), y + 9.4, z, 0, 0, 0, 0.5, 0.7, d * 0.72);
  }
  function terminal(b, x, y, z, len, face) { // long along z, glass towards face (x direction)
    b.add(P.box, 0xe9e5da, x, y + 4.5, z, 0, 0, 0, 22, 9, len, 0xf7f5ee);
    b.add(P.box, 0x1f6fb4, x + face * 11.1, y + 4.8, z, 0, 0, 0, 0.5, 4.6, len - 6, 0x7fcdf5);
    b.add(P.box, 0xe0452c, x, y + 9.5, z, 0, 0, 0, 24, 1.0, len + 2);
    b.add(P.box, 0xd6d2c6, x + face * 15, y + 6.4, z, 0, 0, 0, 8, 0.5, len * 0.6);   // canopy
    b.add(P.box, 0xbfc4cc, x - face * 3, y + 11.4, z - len * 0.2, 0, 0, 0, 6, 2.8, 8);
  }
  function windsock(b, x, y, z) {
    b.add(P.cyl6, 0xeeeeee, x, y + 5, z, 0, 0, 0, 0.3, 10, 0.3);
    b.add(P.cone6, 0xff7a1a, x + 3.4, y + 9.5, z - 1.2, 0, 0.35, -Math.PI / 2 - 0.2, 1.2, 7, 1.2, 0xffffff);
  }

  function buildScenery(deco) {
    var i, rnd = makeRng(777);
    // fishing village on the eastern island near the start, facing the course
    for (i = 0; i < 9; i++) {
      var a = 2.3 + i * 0.26 + rnd() * 0.1, r = 235 + rnd() * 50;
      house(deco, 1000 + Math.cos(a) * r, -300 + Math.sin(a) * r, -a + Math.PI / 2 + (rnd() - 0.5) * 0.5, 1.5, i, i + 1);
    }
    deco.add(P.box, 0x8a6a4a, 652, 1.4, -262, 0, 0.25, 0, 56, 0.8, 5, 0xa9865a);        // jetty
    for (i = 0; i < 5; i++) deco.add(P.box, 0x6a5240, 630 + i * 11, -1, -256 - i * 2.8, 0, 0, 0, 1, 5, 1);
    // hamlets either side of the valley mouth and near the arrival airfield
    var spots = [[330, -3370], [372, -3392], [420, -3368], [-360, -3380], [-410, -3362], [-455, -3392],
      [215, -5640], [250, -5672], [232, -5716], [-228, -5660], [-262, -5700], [270, -7090], [-250, -7120], [-286, -7080]];
    for (i = 0; i < spots.length; i++) house(deco, spots[i][0], spots[i][1], rnd() * TWO_PI, 1.5, i + 2, i);
    // lighthouse on the little western island beside the start
    var lx = -1250, lz = 100, ly = heightAt(lx, lz) - 1;
    for (i = 0; i < 4; i++) deco.add(P.cyl, i % 2 ? 0xe0452c : 0xf6f4ee, lx, ly + 3.6 + i * 7.2, lz, 0, 0, 0, 4.6 - i * 0.5, 7.2, 4.6 - i * 0.5, i % 2 ? 0xf06a50 : 0xffffff);
    deco.add(P.cyl, 0x3a3f48, lx, ly + 29.2, lz, 0, 0, 0, 4.2, 0.8, 4.2);
    deco.add(P.cyl6, 0xfff2a8, lx, ly + 31.4, lz, 0, 0, 0, 2.1, 3.6, 2.1);
    deco.add(P.cone8, 0xc23a26, lx, ly + 34.6, lz, 0, 0, 0, 3.2, 2.8, 3.2);
    house(deco, lx + 16, lz + 8, 0.4, 1.3, 0, 0);
    var lamp = new THREE.Mesh(new THREE.SphereGeometry(3.2, 8, 6), new THREE.MeshBasicMaterial({ color: 0xfff6c0, fog: false }));
    lamp.position.set(lx, ly + 31.4, lz);
    addMesh(lamp);
    blinkers.push({ mesh: lamp, period: 2.6, on: 0.5, phase: 0 });
    // sailing boats, all outside the ring corridor
    var boats = [[-430, 60, 0xff5a3a], [390, -560, 0x2f8fe8], [-540, -1380, 0xffd23a], [470, -1940, 0xff5a3a],
      [-400, -2330, 0x35c46a], [560, -2640, 0xffd23a], [600, -300, 0xff5a3a], [-610, -3010, 0x2f8fe8], [330, 230, 0xffd23a]];
    for (i = 0; i < boats.length; i++) boat(deco, boats[i][0], boats[i][1], rnd() * TWO_PI, boats[i][2]);
  }

  // ---------------------------------------------------------------- rings
  var RING_GLOW = 2 * RING_R / 0.55;   // glow quad size that puts its bright band on the torus
  var cGold = null, cHot = null;
  function buildRings() {
    cGold = new THREE.Color(COL.gold); cHot = new THREE.Color(COL.goldHot);
    var torus = new THREE.TorusGeometry(RING_R, 3.0, 8, 36);
    // bake a soft bevel: bright inner rim and upper arc, darker outer rim
    var p = torus.attributes.position, cols = new Float32Array(p.count * 3);
    for (var v = 0; v < p.count; v++) {
      var x = p.getX(v), y = p.getY(v), rad = Math.sqrt(x * x + y * y);
      var k = 0.90 - 0.16 * (rad - RING_R) / 3.0 + 0.08 * (y / rad);
      cols[v * 3] = Math.min(1, k + 0.06); cols[v * 3 + 1] = Math.min(1, k); cols[v * 3 + 2] = Math.min(1, k * 0.9);
    }
    torus.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    var quad = new THREE.PlaneGeometry(1, 1);
    var glowTex = glowTexture(0.55, 0.12, 0.2);
    for (var i = 0; i < RING_DEFS.length; i++) {
      var d = RING_DEFS[i];
      var mat = new THREE.MeshBasicMaterial({ color: COL.gold, vertexColors: true, transparent: true });
      var mesh = new THREE.Mesh(torus, mat); // torus axis is Z, so it faces along the course
      mesh.position.set(d[0], d[1], d[2]);
      var glowMat = new THREE.MeshBasicMaterial({
        map: glowTex, color: COL.goldGlow, transparent: true, opacity: 0.5,
        blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide
      });
      var glow = new THREE.Mesh(quad, glowMat);
      glow.position.set(d[0], d[1], d[2]);
      glow.scale.set(RING_GLOW, RING_GLOW, 1);
      glow.renderOrder = 5;
      addMesh(mesh); addMesh(glow);
      var rg = rings[i];
      if (!rg) { rg = { x: d[0], y: d[1], z: d[2], r: RING_R, passed: false, state: 0 }; rings.push(rg); }
      rg.mesh = mesh; rg.glow = glow; rg.burst = -1;
      paintRing(rg, rg.state || 0);
    }
    // one shared "fly here" marker that closes in on the next ring
    nextMark = new THREE.Mesh(quad, new THREE.MeshBasicMaterial({
      map: glowTexture(0.72, 0.05, 0), color: 0xffc640, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide
    }));
    nextMark.renderOrder = 6;
    addMesh(nextMark);
  }

  function paintRing(rg, state) { // 0 = live gold, 1 = hit green, 2 = missed grey
    rg.state = state;
    rg.burst = -1;
    var mat = rg.mesh.material, gm = rg.glow.material;
    if (state === 1) {
      mat.color.setHex(COL.hit); mat.opacity = 1;
      rg.glow.visible = true; gm.color.setHex(0x22e85a); gm.opacity = 0.75;
      rg.burst = 0;
    } else if (state === 2) {
      mat.color.setHex(COL.miss); mat.opacity = 0.5;
      rg.glow.visible = false;
    } else {
      mat.color.setHex(COL.gold); mat.opacity = 1;
      rg.glow.visible = true; gm.color.setHex(COL.goldGlow); gm.opacity = 0.5;
    }
    rg.glow.scale.set(RING_GLOW, RING_GLOW, 1);
    rg.mesh.scale.set(1, 1, 1);
  }

  // ---------------------------------------------------------------- bridge
  function buildBridge() {
    var B = bridge, b = new Batch(), box = P.box;
    var z = B.z, half = 9;                // deck half-width along z
    var deckMid = (B.deckY0 + B.deckY1) / 2, deckH = B.deckY1 - B.deckY0;
    var floor = SEA - 2, span = B.halfSpan * 2, legZ = half + 2;
    var s, i, x;
    var CON = COL.concrete, CON2 = 0xa8a394;

    // deck: box girder dressed as a truss, road with lane lines, kerbs, rails and lamps
    b.add(box, COL.bridgeDark, 0, deckMid, z, 0, 0, 0, span, deckH, half * 2, COL.bridge);
    b.add(box, COL.deck, 0, B.deckY1 + 0.2, z, 0, 0, 0, span, 0.5, half * 2 - 3.4);
    for (x = -B.halfSpan + 8; x < B.halfSpan - 8; x += 16) b.add(box, 0xf1f1ea, x, B.deckY1 + 0.5, z, 0, 0, 0, 8, 0.24, 0.45);
    var diag = Math.atan2(deckH - 2.2, 20), dlen = Math.sqrt(400 + (deckH - 2.2) * (deckH - 2.2));
    for (s = -1; s <= 1; s += 2) {
      var fz = z + s * (half + 0.12);
      b.add(box, 0xf2553a, 0, B.deckY1 - 0.6, fz, 0, 0, 0, span, 1.2, 0.5);
      b.add(box, 0xf2553a, 0, B.deckY0 + 0.6, fz, 0, 0, 0, span, 1.2, 0.5);
      for (i = 0; i < span / 20; i++) {
        b.add(box, 0xf2553a, -B.halfSpan + 10 + i * 20, deckMid, fz, 0, 0, (i % 2 ? 1 : -1) * diag, dlen, 0.9, 0.4);
      }
      b.add(box, 0x9a9da3, 0, B.deckY1 + 0.3, z + s * (half - 1.0), 0, 0, 0, span, 0.6, 2.0);   // footpath
      b.add(box, COL.bridgeDark, 0, B.deckY1 + 1.7, z + s * (half - 0.2), 0, 0, 0, span, 0.35, 0.35); // rail
      b.add(box, COL.bridgeDark, 0, B.deckY1 + 1.0, z + s * (half - 0.2), 0, 0, 0, span, 0.2, 0.2);
      for (x = -B.halfSpan + 21.5; x < B.halfSpan; x += 86) {
        if (Math.abs(Math.abs(x) - B.towerX) < 12) continue;
        b.add(box, 0x5a5f68, x, B.deckY1 + 4.2, z + s * (half - 0.4), 0, 0, 0, 0.35, 7.6, 0.35);
        b.add(box, 0xfff2b0, x, B.deckY1 + 8, z + s * (half - 1.4), 0, 0, 0, 0.8, 0.4, 2.2);
      }
    }

    // towers: two tapering legs with portal beams and cross-bracing, on a concrete footing
    var secs = [[B.deckY0, 100, 13.5, 6.6], [100, 135, 12, 6.0], [135, B.towerTop, 10.5, 5.4]];
    var beams = [30, 54, 88, 114, 140, B.towerTop - 4.5];
    var panels = [[7, 27.5], [32.5, 51.5], [90.5, 111.5], [116.5, 137.5], [142.5, B.towerTop - 7]];
    for (s = -1; s <= 1; s += 2) {
      var tx = s * B.towerX;
      for (i = -1; i <= 1; i += 2) {
        var lz = z + i * legZ;
        b.add(box, COL.bridgeDark, tx, (floor + B.deckY0) / 2, lz, 0, 0, 0, 15, B.deckY0 - floor, 7.2, COL.bridge);
        for (var q = 0; q < secs.length; q++) {
          var S = secs[q];
          b.add(box, q % 2 ? 0xd13f28 : COL.bridge, tx, (S[0] + S[1]) / 2, lz, 0, 0, 0, S[2], S[1] - S[0], S[3], 0xf2553a);
          b.add(box, COL.bridgeDark, tx, S[1] - 0.6, lz, 0, 0, 0, S[2] + 1.4, 1.2, S[3] + 1.2);   // collar
        }
        b.add(P.cone4, COL.bridgeDark, tx, B.towerTop + 5.5, lz, 0, Math.PI / 4, 0, 5, 5, 4);
      }
      for (i = 0; i < beams.length; i++) {
        b.add(box, COL.bridgeDark, tx, beams[i], z, 0, 0, 0, i < 2 ? 11 : 9, i < 2 ? 5 : 4, legZ * 2);
      }
      for (i = 0; i < panels.length; i++) {
        var dy = panels[i][1] - panels[i][0], dzz = legZ * 2 - 6, bl = Math.sqrt(dy * dy + dzz * dzz), ba = Math.atan2(dy, dzz);
        b.add(box, 0xf2553a, tx, (panels[i][0] + panels[i][1]) / 2, z, ba, 0, 0, 1.5, 1.5, bl);
        b.add(box, 0xf2553a, tx, (panels[i][0] + panels[i][1]) / 2, z, -ba, 0, 0, 1.5, 1.5, bl);
      }
      b.add(box, COL.bridge, tx, B.towerTop + 1.5, z, 0, 0, 0, 13, 3, legZ * 2 + 9);
      b.add(box, CON2, tx, floor + (5 - floor) / 2, z, 0, 0, 0, 26, 5 - floor, legZ * 2 + 24, CON);
      b.add(box, 0x7f7a6c, tx, 0.4, z, 0, 0, 0, 27, 1.6, legZ * 2 + 25);
    }
    // piers under the side spans
    var piers = [-330, -230, 230, 330];
    for (i = 0; i < piers.length; i++) {
      for (s = -1; s <= 1; s += 2) b.add(box, CON2, piers[i], floor + (B.deckY0 - floor) / 2, z + s * 5.5, 0, 0, 0, 5, B.deckY0 - floor, 4.5, CON);
      b.add(box, CON, piers[i], B.deckY0 - 1.5, z, 0, 0, 0, 7, 3, half * 2 - 1);
      b.add(box, CON, piers[i], 30, z, 0, 0, 0, 3.4, 3, 11);
      b.add(box, 0x7f7a6c, piers[i], floor + (3 - floor) / 2, z, 0, 0, 0, 11, 3 - floor, 21);
    }
    // anchorages, then decorative approach ramps down to a low causeway (outside halfSpan)
    var rampEnd = 900, rampLen = rampEnd - (B.halfSpan + 34), drop = deckMid - 4.5;
    var rl = Math.sqrt(rampLen * rampLen + drop * drop), ra = Math.atan2(drop, rampLen);
    for (s = -1; s <= 1; s += 2) {
      var axx = s * (B.halfSpan + 17);
      b.add(box, CON2, axx, floor + (B.deckY1 + 6 - floor) / 2, z, 0, 0, 0, 34, B.deckY1 + 6 - floor, 32, CON);
      b.add(box, CON, axx, B.deckY1 + 8.5, z + legZ, 0, 0, 0, 20, 5, 6);
      b.add(box, CON, axx, B.deckY1 + 8.5, z - legZ, 0, 0, 0, 20, 5, 6);
      b.add(box, 0x7f7a6c, axx, 0.4, z, 0, 0, 0, 36, 1.6, 34);
      var rcx = s * (B.halfSpan + 34 + rampLen / 2), rcy = (deckMid + 4.5) / 2;
      b.add(box, CON2, rcx, rcy, z, 0, 0, -s * ra, rl, 4.4, 15, CON);
      b.add(box, COL.deck, rcx, rcy + 2.4, z, 0, 0, -s * ra, rl, 0.5, 12);
      for (i = 1; i <= 6; i++) {
        var pxr = B.halfSpan + 34 + i * 62, pyr = deckMid - drop * (i * 62 / rampLen) - 2.5;
        b.add(box, CON2, s * pxr, floor + (pyr - floor) / 2, z, 0, 0, 0, 5, pyr - floor, 11, CON);
      }
      b.add(box, 0x8f8b80, s * (rampEnd + 372), 1.2, z, 0, 0, 0, 760, 9.6, 28, 0xb9b4a6);
      b.add(box, COL.deck, s * (rampEnd + 372), 6.2, z, 0, 0, 0, 760, 0.5, 12);
    }

    // main cables (one each side of the deck) with hangers
    var topY = B.towerTop - 1, sagY = B.deckY1 + 9, endY = B.deckY1 + 4;
    function cableY(px) {
      var ax = px < 0 ? -px : px, t;
      if (ax <= B.towerX) { t = ax / B.towerX; return sagY + (topY - sagY) * t * t; }
      t = (B.halfSpan - ax) / (B.halfSpan - B.towerX);
      return endY + (topY - endY) * t * t;
    }
    var stepX = 10, nSeg = Math.round(span / stepX);
    for (s = -1; s <= 1; s += 2) {
      var cz = z + s * legZ;
      for (i = 0; i < nSeg; i++) {
        var xa = -B.halfSpan + i * stepX, xb = xa + stepX;
        var ya = cableY(xa), yb = cableY(xb);
        var len = Math.sqrt(stepX * stepX + (yb - ya) * (yb - ya));
        b.add(box, 0xf2553a, (xa + xb) / 2, (ya + yb) / 2, cz, 0, 0, Math.atan2(yb - ya, stepX), len + 0.5, 1.5, 1.5);
        if (i > 0 && i % 2 === 1 && Math.abs(Math.abs(xa) - B.towerX) > 12) {
          var hy = ya - B.deckY1;
          if (hy > 2) b.add(box, COL.bridgeDark, xa, B.deckY1 + hy / 2, cz, 0, 0, 0, 0.55, hy, 0.55);
        }
      }
    }
    addMesh(b.mesh(false));

    // red aircraft-warning beacons on the tower tops
    var lamp = new THREE.SphereGeometry(2.4, 8, 6);
    for (s = -1; s <= 1; s += 2) {
      var beacon = new THREE.Mesh(lamp, new THREE.MeshBasicMaterial({ color: 0xff3020, fog: false }));
      beacon.position.set(s * B.towerX, B.towerTop + 9.5, z);
      addMesh(beacon);
      blinkers.push({ mesh: beacon, period: 1.4, on: 0.5, phase: s > 0 ? 0 : 0.7 });
    }
  }

  // ---------------------------------------------------------------- runways and airfields
  var SEGS = { '1': 'bc', '3': 'abgcd', '6': 'afgedc', '8': 'abcdefg' };
  function digit(m, ch, cx, z0, f, y) { // f = 1: read flying towards -z; f = -1: read flying towards +z
    var W = 5.2, Hh = 19, th = 1.5, segs = SEGS[ch], k;
    for (k = 0; k < segs.length; k++) {
      var c = segs.charAt(k), u = 0, v = 0, hor = false;
      if (c === 'a') { v = 1; hor = true; } else if (c === 'd') { v = 0; hor = true; } else if (c === 'g') { v = 0.5; hor = true; }
      else if (c === 'b') { u = 0.5; v = 0.75; } else if (c === 'c') { u = 0.5; v = 0.25; }
      else if (c === 'e') { u = -0.5; v = 0.25; } else { u = -0.5; v = 0.75; }
      if (hor) m.add(P.plate, COL.mark, cx, y, z0 - f * v * Hh, 0, 0, 0, W + th, 1, th * 1.4);
      else m.add(P.plate, COL.mark, cx + f * u * W, y, z0 - f * v * Hh, 0, 0, 0, th, 1, Hh / 2 + th * 1.4);
    }
  }
  // Tarmac, paint and lights for one strip. R.zStart is the end the pilot meets first.
  function airstrip(R, ground, paint, L, num0, num1) {
    var box = P.box, plate = P.plate;
    var w = R.x1 - R.x0, len = R.zStart - R.zEnd;
    var cx = (R.x0 + R.x1) / 2, cz = (R.zStart + R.zEnd) / 2, y = R.y, my = y + 0.38;
    var i, s, e, d;
    ground.add(box, COL.shoulder, cx, y + 0.08, cz, 0, 0, 0, w + 16, 0.16, len + 70);
    ground.add(box, COL.runway, cx, y + 0.15, cz, 0, 0, 0, w, 0.3, len);
    ground.add(plate, 0x3a3d45, cx, y + 0.32, cz, 0, 0, 0, w * 0.42, 1, len - 40);           // worn centre strip
    for (d = 75; d < len - 100; d += 60) paint.add(plate, COL.mark, cx, my, R.zStart - d - 15, 0, 0, 0, 1.3, 1, 30);
    for (s = -1; s <= 1; s += 2) paint.add(plate, COL.mark, cx + s * (w / 2 - 1.6), my, cz, 0, 0, 0, 1.0, 1, len - 6);
    for (e = 0; e < 2; e++) {
      var f = e ? -1 : 1, z0 = e ? R.zEnd : R.zStart;           // z of a mark = z0 - f * distance from this end
      ground.add(plate, 0x1f2126, cx, y + 0.33, z0 - f * 250, 0, 0, 0, 22, 1, 260);           // tyre rubber
      for (i = 0; i < 12; i++) {                                 // threshold piano keys
        paint.add(plate, COL.mark, cx + f * ((i - 5.5) * 4.3 + (i < 6 ? -1.6 : 1.6)), my, z0 - f * 21, 0, 0, 0, 2.5, 1, 30);
      }
      var num = e ? num1 : num0;
      digit(paint, num.charAt(0), cx - f * 5.2, z0 - f * 42, f, my);
      digit(paint, num.charAt(1), cx + f * 5.2, z0 - f * 42, f, my);
      var marks = [[150, 3], [300, 0], [450, 2], [600, 1]];
      for (i = 0; i < marks.length; i++) {
        d = marks[i][0];
        if (d > len / 2 - 40) continue;
        for (s = -1; s <= 1; s += 2) {
          if (marks[i][1] === 0) paint.add(plate, COL.mark, cx + s * 12, my, z0 - f * d, 0, 0, 0, 8, 1, 46);   // aiming point
          else for (var q = 0; q < marks[i][1]; q++) paint.add(plate, COL.mark, cx + s * (9 + q * 3.4), my, z0 - f * d, 0, 0, 0, 1.9, 1, 23);
        }
      }
    }
    // edge lights, green threshold where the pilot arrives, red at the far end
    for (d = 0; d <= len + 0.1; d += 30) {
      for (s = -1; s <= 1; s += 2) L.add(box, 0xfff6c8, cx + s * (w / 2 + 2.6), y + 0.9, R.zStart - d, 0, 0, 0, 1.3, 1.3, 1.3);
    }
    for (i = 0; i < 12; i++) {
      var lx = R.x0 + (i + 0.5) * (w / 12);
      L.add(P.cone4, 0x35ff6a, lx, y + 0.9, R.zStart + 4, 0, 0, 0, 1.3, 1.6, 1.3);
      L.add(P.cone4, 0xff3a2a, lx, y + 0.9, R.zEnd - 4, 0, 0, 0, 1.3, 1.6, 1.3);
    }
  }
  function taxi(ground, paint, x, z, sx, sz, y) { // a taxiway slab with a yellow centreline along its long side
    ground.add(P.box, COL.taxi, x, y + 0.12, z, 0, 0, 0, sx, 0.24, sz);
    if (sx > sz) paint.add(P.plate, COL.markYellow, x, y + 0.36, z, 0, 0, 0, sx - 2, 1, 0.6);
    else paint.add(P.plate, COL.markYellow, x, y + 0.36, z, 0, 0, 0, 0.6, 1, sz - 2);
  }
  function apron(ground, paint, x, z, sx, sz, y) {
    ground.add(P.box, COL.apron, x, y + 0.11, z, 0, 0, 0, sx, 0.22, sz);
    for (var s = -1; s <= 1; s += 2) {
      paint.add(P.plate, COL.markYellow, x + s * (sx / 2 - 2), y + 0.36, z, 0, 0, 0, 0.5, 1, sz - 4);
      paint.add(P.plate, COL.markYellow, x, y + 0.36, z + s * (sz / 2 - 2), 0, 0, 0, sx - 4, 1, 0.5);
    }
  }

  function buildAirfields(ground, paint, deco, L) {
    var R = runway, y = R.y, i, s, box = P.box;
    airstrip(R, ground, paint, L, '36', '18');
    // ---- arrival airfield: parallel taxiway and apron to the east, hangars to the west
    taxi(ground, paint, 84, -6450, 16, 840, y);
    var links = [-6040, -6450, -6860];
    for (i = 0; i < links.length; i++) taxi(ground, paint, 57, links[i], 54, 16, y);
    apron(ground, paint, 150, -6360, 116, 190, y);
    terminal(deco, 224, y, -6360, 120, -1);
    controlTower(deco, 114, y, -6212, 1);
    parkedPlane(deco, 176, y + 0.25, -6300, -Math.PI / 2, 0xe0452c, 1.6);
    parkedPlane(deco, 176, y + 0.25, -6350, -Math.PI / 2, 0x2f8fe8, 1.6);
    parkedPlane(deco, 176, y + 0.25, -6400, -Math.PI / 2, 0x35a45a, 1.6);
    parkedPlane(deco, 124, y + 0.25, -6425, 0.5, 0xf2b134, 1.3);
    for (i = 0; i < 3; i++) paint.add(P.plate, COL.markYellow, 166, y + 0.36, -6300 - i * 50, 0, 0, 0, 44, 1, 0.5);
    deco.add(P.cyl, 0xf2f0ea, 232, y + 4, -6226, 0, 0, 0, 5.5, 8, 5.5, 0xffffff);
    deco.add(P.cyl, 0xf2f0ea, 246, y + 4, -6226, 0, 0, 0, 5.5, 8, 5.5, 0xffffff);
    apron(ground, paint, -96, -6318, 68, 124, y);
    taxi(ground, paint, -46, -6318, 32, 16, y);
    hangar(deco, -152, y, -6290, 44, 46, 0x3f7fc4, 1);
    hangar(deco, -152, y, -6346, 44, 46, 0xe0802c, 1);
    parkedPlane(deco, -98, y + 0.25, -6350, -Math.PI / 2, 0x7a3fd0, 1.3);
    windsock(deco, 50, y, -6040);
    windsock(deco, -50, y, -6860);
    // PAPI beside the touchdown zone: two white, two red
    for (i = 0; i < 4; i++) L.add(box, i < 2 ? 0xffffff : 0xff3020, -41 - i * 3.6, y + 1.0, R.zStart - 300, 0, 0, 0, 2.2, 1.4, 1.4);
    // approach lights: centreline bars every 30 m, a wide crossbar at 150 m and 300 m
    for (var d = 30; d <= 420; d += 30) {
      var wide = (d === 150 || d === 300) ? 6 : 2;
      for (i = -wide; i <= wide; i++) L.add(box, d > 300 ? 0xffd9a0 : 0xfff6d8, i * 3.2, y + 0.8, R.zStart + d, 0, 0, 0, 1.2, 1.2, 1.2);
    }
    // running "rabbit" strobes leading in to the threshold
    var strobeGeo = new THREE.BoxGeometry(3.4, 2.4, 3.4);
    for (i = 0; i < 6; i++) {
      var sm = new THREE.Mesh(strobeGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }));
      sm.position.set(0, y + 2.2, R.zStart + 75 + (5 - i) * 60);
      addMesh(sm);
      strobes.push(sm);
    }

    // ---- departure airfield on its own island
    var D = depRunway, dy = D.y;
    airstrip(D, ground, paint, L, '36', '18');
    taxi(ground, paint, 78, 989, 16, 294, dy);
    taxi(ground, paint, 52, 1120, 44, 16, dy);
    taxi(ground, paint, 52, 850, 44, 16, dy);
    apron(ground, paint, 126, 925, 80, 150, dy);
    terminal(deco, 176, dy, 925, 78, -1);
    controlTower(deco, 104, dy, 800, 0.82);
    parkedPlane(deco, 134, dy + 0.25, 890, -Math.PI / 2, 0x2f8fe8, 1.45);
    parkedPlane(deco, 134, dy + 0.25, 952, -Math.PI / 2, 0xe0452c, 1.45);
    apron(ground, paint, -68, 760, 44, 60, dy);
    taxi(ground, paint, -38, 760, 16, 16, dy);
    hangar(deco, -106, dy, 760, 32, 44, 0x3f7fc4, 1);
    parkedPlane(deco, -74, dy + 0.25, 772, -Math.PI / 2, 0xf2b134, 1.0);
    windsock(deco, 48, dy, 1104);
    windsock(deco, -48, dy, 520);
  }

  // ---------------------------------------------------------------- public API
  // Renderer-wide look. Every colour in the game (world, plane, birds, effects) is
  // authored in display space, so output stays linear with no tone mapping; the
  // light rig above is balanced to peak at about 1.0 on sunlit upward faces.
  function setupRenderer(renderer) {
    if (!renderer) return;
    renderer.outputEncoding = THREE.LinearEncoding;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.toneMappingExposure = 1;
    renderer.physicallyCorrectLights = false;
    renderer.shadowMap.enabled = false;
    renderer.sortObjects = true;
    renderer.setClearColor(COL.horizon, 1);
  }

  function build(scene) {
    var t0 = Date.now();
    if (root && root.parent) root.parent.remove(root);
    root = new THREE.Group();
    root.name = 'BSWorld';
    blinkers.length = 0;
    strobes.length = 0;
    makePrims();
    buildLights(scene);
    buildSky();
    buildTerrain();
    buildWater();
    buildTrees();
    buildClouds();
    buildBalloons();
    var ground = new Batch(), paint = new Batch(), deco = new Batch(), lights = new Batch();
    buildRiver(ground);
    buildScenery(deco);
    buildAirfields(ground, paint, deco, lights);
    addMesh(ground.mesh(false, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
    addMesh(paint.mesh(false, { polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
    addMesh(deco.mesh(false));
    addMesh(lights.mesh(true));
    buildBridge();
    buildRings();
    P = null; H = null;
    scene.add(root);
    var tris = 0, meshes = 0;
    root.traverse(function (o) {
      if (o.isMesh) { meshes++; tris += o.geometry.index ? o.geometry.index.count / 3 : o.geometry.attributes.position.count / 3; }
    });
    stats.tris = Math.round(tris); stats.meshes = meshes; stats.buildMs = Date.now() - t0;
    return root;
  }

  function markRing(i, hit) {
    var rg = rings[i];
    if (!rg) return;
    rg.passed = true;
    if (rg.mesh) paintRing(rg, hit ? 1 : 2);
  }

  // Move the rings: list of [x, y, z], one for each ring, in the order they are met.
  function placeRings(list) {
    for (var i = 0; i < rings.length && i < list.length; i++) {
      var rg = rings[i], d = list[i];
      rg.x = d[0]; rg.y = d[1]; rg.z = d[2];
      if (rg.mesh) { rg.mesh.position.set(d[0], d[1], d[2]); rg.glow.position.set(d[0], d[1], d[2]); }
    }
  }

  function reset() {
    for (var i = 0; i < rings.length; i++) {
      rings[i].passed = false;
      if (rings[i].mesh) paintRing(rings[i], 0);
    }
  }

  function update(dt, t) {
    var i, next = -1;
    for (i = 0; i < rings.length; i++) if (!rings[i].passed) { next = i; break; }
    for (i = 0; i < rings.length; i++) {
      var rg = rings[i];
      if (!rg.glow || rg.state === 2) continue;
      var gm = rg.glow.material, gs;
      if (rg.state === 1) {                       // hit: green flash that swells and fades to a ghost
        if (rg.burst >= 0) {
          rg.burst += dt;
          var u = rg.burst / 0.7;
          if (u >= 1) { u = 1; rg.burst = -1; }
          var ease = 1 - (1 - u) * (1 - u);
          gs = RING_GLOW * (1 + 0.8 * ease);
          rg.glow.scale.set(gs, gs, 1);
          gm.opacity = 0.75 - 0.55 * u;
          var ms = 1 + 0.16 * Math.sin(Math.PI * u);
          rg.mesh.scale.set(ms, ms, ms);
          rg.mesh.material.opacity = 1 - 0.55 * u;
        } else {
          rg.glow.scale.set(RING_GLOW, RING_GLOW, 1);
          gm.opacity = 0.2;
        }
        continue;
      }
      var isNext = i === next;
      var p = 0.5 + 0.5 * Math.sin(t * (isNext ? 5.2 : 2.6) + i * 0.9);
      gs = RING_GLOW * (1 + (isNext ? 0.08 : 0.03) * p);
      rg.glow.scale.set(gs, gs, 1);
      gm.opacity = isNext ? 0.42 + 0.20 * p : 0.26 + 0.08 * p;
      rg.mesh.material.color.copy(cGold);
      if (isNext) rg.mesh.material.color.lerp(cHot, 0.2 + 0.5 * p); else rg.mesh.material.color.multiplyScalar(0.9);
      var rs = isNext ? 1 + 0.03 * p : 1;
      rg.mesh.scale.set(rs, rs, rs);
    }
    if (nextMark) {
      if (next >= 0 && rings[next].mesh) {
        var nr = rings[next], c = (t * 0.85) % 1;
        var ns = RING_R * 2 / 0.72 * (1.9 - 0.9 * c);
        nextMark.visible = true;
        nextMark.position.set(nr.x, nr.y, nr.z);
        nextMark.scale.set(ns, ns, 1);
        nextMark.material.opacity = c < 0.8 ? c * 0.6 : (1 - c) * 2.4;
      } else nextMark.visible = false;
    }
    for (i = 0; i < blinkers.length; i++) {
      var bl = blinkers[i];
      var ph = (t + bl.phase) % bl.period;
      bl.mesh.visible = ph < bl.on;
    }
    if (strobes.length) {
      var idx = Math.floor((t % 1.2) / 0.12); // 6 flashes then a pause
      for (i = 0; i < strobes.length; i++) strobes[i].visible = (i === idx);
    }
    if (waterMat) {
      waterMat.uniforms.uTime.value = t % 1000;           // every scroll speed is a whole number of tiles per 1000 s
      waterMat.uniforms.uPhase.value = (t * 1.5) % TWO_PI;
    }
    if (balloons) balloons.position.y = 5 * Math.sin(t * 0.35);
  }

  // Evaluated when the plane crosses the bridge plane between prevZ and z.
  function bridgeCheck(prevZ, x, y, z) {
    var B = bridge;
    if (!((prevZ > B.z && z <= B.z) || (prevZ < B.z && z >= B.z))) return null;
    var ax = x < 0 ? -x : x;
    if (ax > B.halfSpan) return null;
    var dt = ax - B.towerX;
    if (dt < 0) dt = -dt;
    if (dt < B.towerHalf && y < B.towerTop) return 'hit';
    if (y >= B.deckY0 && y <= B.deckY1) return 'hit';
    if (y > B.deckY1) return 'over';
    if (ax < B.towerX - B.towerHalf) return 'under';
    return null; // under a side span: no collision, no bonus
  }

  function onRunway(x, z) {
    return x >= runway.x0 && x <= runway.x1 && z <= runway.zStart && z >= runway.zEnd;
  }
  function onDepRunway(x, z) {
    return x >= depRunway.x0 && x <= depRunway.x1 && z <= depRunway.zStart && z >= depRunway.zEnd;
  }

  // Ring data exists before build() so other modules can read positions early.
  for (var r = 0; r < RING_DEFS.length; r++) {
    rings.push({ x: RING_DEFS[r][0], y: RING_DEFS[r][1], z: RING_DEFS[r][2], r: RING_R, passed: false, mesh: null, glow: null, state: 0, burst: -1 });
  }

  BS.World = {
    heightAt: heightAt,
    setupRenderer: setupRenderer,
    build: build,
    rings: rings,
    ringR: RING_R,
    placeRings: placeRings,
    markRing: markRing,
    bridge: bridge,
    bridgeCheck: bridgeCheck,
    runway: runway,
    onRunway: onRunway,
    depRunway: depRunway,
    onDepRunway: onDepRunway,
    reset: reset,
    update: update,
    stats: stats
  };
})();
