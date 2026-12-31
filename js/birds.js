// Bird Strike concept: computer-controlled bird flocks (BS.Birds) and feather bursts (BS.FX).
// Plain script, three.js r128 global THREE. See SPEC.md "Module: js/birds.js".
// Looks: three species (magpie, galah, pelican) built from code as low-poly vertex-coloured
// meshes. Each flock draws as 3 InstancedMesh (bodies, inner wings, outer wings) + 1 marker sprite.
window.BS = window.BS || {};
(function () {
  'use strict';

  // ---- local dials (not in BS.CFG) ----
  var SIDE_RANGE = 160;        // sideways spawn offset, +- metres
  var HEIGHT_RANGE = 40;       // spawn height relative to the plane, +- metres
  var MIN_CLEAR = 25;          // never spawn lower than this above the ground
  var FLY_CLEAR = 10;          // approach keeps at least this far above the ground
  var STAGGER = 2.5;           // seconds between first spawns
  var APPROACH_TURN = 0.95;     // rad/s steering while approaching
  var DIVE_TURN = 0.32;         // rad/s steering once committed to the dive
  var PEEL_TURN = 1.6;         // rad/s when peeling away after a miss
  var MISS_BEHIND = 60;        // metres behind the plane = missed
  var LOST_RANGE = 1500;       // further than this from the plane = give up and respawn
  var SCATTER_TIME = 3;        // seconds a honked flock stays scattered
  var LEAVE_TIME = 4;          // seconds to fly off when the game goes inactive
  var MAX_LEAD = 8;            // cap on intercept look-ahead, seconds
  var HALO_RADIUS = 12;        // marker ring radius (metres) when close
  var HALO_GROW_DIST = 220;    // ring grows with distance beyond this so it reads far away
  var HALO_MAX_SCALE = 3;
  var SELF_LIT = 0x5c5c5c;     // how much of its own colour a bird keeps in shade (grey level)
  var HALO_CALM = 0xfff6dc;    // cream ring while a flock approaches (course rings are yellow)
  var HALO_DIVE = 0xff3b30;    // pulsing red once it commits to the dive
  var FEATHERS = 36;           // feathers per burst
  var BURSTS = 4;              // overlapping bursts supported
  var FEATHER_LIFE = 1.5;      // seconds
  var PUFF_LIFE = 0.5;         // seconds, white impact puff

  // ---- dials for flocks steered by people ----
  var P = {
    // Flying: the plane's own flight controls (BS.Flight.attitude), but every kind of bird has its own speed and agility.
    // No homing: the flock only ever goes where its player points it. speed = cruising, dive = boosting (m/s): cruising
    // just keeps up with the plane (about 75), so a miss is not the end of the chase, and a boost runs it down. turn = how tightly a bank turns.
    // maxBank = the steepest lean (radians), at full stick: they never roll over.
    flyers: [
      { speed: 84, dive: 124, rollRate: 2.4, pitchRate: 1.3, maxPitch: 1, maxBank: 1.15, turn: 4.6 },      // magpie: quick and nimble
      { speed: 81, dive: 120, rollRate: 2.1, pitchRate: 1.15, maxPitch: 1, maxBank: 1.1, turn: 4 },      // galah: the all-rounder
      { speed: 78, dive: 116, rollRate: 1.65, pitchRate: 0.95, maxPitch: 0.9, maxBank: 1, turn: 3.4 }         // pelican: big, slow and steady
    ],
    stick: 8,                    // how quickly the flock takes up the stick
    climbCost: 0.2,              // share of speed lost in a vertical climb, and gained in a dive
    clear: 7,                    // lowest height over the ground, metres
    keepUp: 800, pace: 10, gain: 38,   // chasing within this distance (m): at least this much faster than the plane, cruising and boosting
    slowFrom: 320, slowTo: 120, slowBy: 0.5, trail: 220, trailBy: 24,   // closing in from ahead: starts to ease off at the first distance, fully by the second, by this share
    boostTime: 6, boostRefill: 2.5,    // seconds of boost in a full meter, and seconds to refill it
    boostTurn: 0.85, boostMin: 0.15,   // how much turning is left while boosting; least charge to start
    reach: 3.5, minReach: 21,   // strike radius: share of CFG.hitRadius, and a floor in metres: about as wide as the flock looks
    nearDist: 46,                // passing this close without a strike is a near miss
    past: 25,                    // metres behind the plane = missed
    waitHit: 3, waitReform: 1, waitScatter: 3.5,     // seconds until the next ambush can launch
    safeStart: 3,                // seconds after take-off before a flock may launch
    spotNear: 380, spotFar: 1500, spotSide: 550, spotUp: 15, spotHigh: 95, spotLow: -70,   // the ambush map, metres from the plane
    ceiling: 460,
    furyRate: 0.05, furyNear: 0.3, furyHit: 0.35,
    frenzyTime: 3, frenzySpeed: 1.35, frenzyTurn: 1.7,
    jamTime: 2, jamRange: 480,
    heavyTime: 12, heavyReach: 1.05,
    hitLoss: 2, minBirds: 5, regrow: 5                // birds lost per strike, never fewer than, seconds to regain one
  };

  // Species: one per flock index. Sizes are in model units before `scale`
  // (wing half-span is about 1.5 units, so scale 1 = about 3 m wingspan).
  var SPECIES = [
    { name: 'magpie', scale: 1.0, rowX: 2.7, rowZ: 2.4,
      rateMin: 8.5, rateMax: 11.5, glide: 0.72, amp: 0.80,
      feathers: [0x16181f, 0x16181f, 0xffffff, 0xffffff, 0x3a3f4d] },
    { name: 'galah', scale: 0.95, rowX: 2.6, rowZ: 2.3,
      rateMin: 10, rateMax: 13, glide: 0.80, amp: 0.85,
      feathers: [0xf0718f, 0xf7a3b6, 0xaab2bc, 0x7d8792, 0xffd3dc] },
    { name: 'pelican', scale: 1.32, rowX: 3.3, rowZ: 3.0,
      rateMin: 4.2, rateMax: 5.4, glide: 0.45, amp: 0.62,
      feathers: [0xffffff, 0xffffff, 0xf2f2ee, 0x22252c, 0xffa23a] }
  ];
  var DEFAULT_FEATHERS = [0xffffff, 0xffffff, 0xf0f0f0, 0xa9adb3];

  function cfg(key, fallback) {
    var c = BS.CFG;
    return (c && typeof c[key] === 'number') ? c[key] : fallback;
  }
  function groundAt(x, z) {
    var w = BS.World, h = 0;
    if (w && typeof w.heightAt === 'function') {
      h = w.heightAt(x, z);
      if (!(h > 0)) h = 0;     // sea (negative) and NaN both count as sea level
    }
    return h;
  }
  function rnd(a, b) { return a + Math.random() * (b - a); }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  // Small canvas-generated texture (no external assets). Returns null where there is no DOM.
  function canvasTexture(w, h, draw) {
    var cv, ctx, tex;
    if (typeof document === 'undefined' || !document.createElement) return null;
    cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    ctx = cv.getContext('2d');
    if (!ctx) return null;
    draw(ctx, w, h);
    tex = new THREE.CanvasTexture(cv);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    return tex;
  }

  // Scratch objects shared by the per-frame code (no allocation in the hot loops).
  var _m1 = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _m3 = new THREE.Matrix4();
  var _mb = new THREE.Matrix4();
  var _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3();
  var _q1 = new THREE.Quaternion();
  var _e1 = new THREE.Euler(0, 0, 0, 'YXZ');
  var _c1 = new THREE.Color();

  // =====================================================================================
  // BS.FX: pooled feather bursts (tumbling textured quads + a quick white puff)
  // =====================================================================================
  var fxScene = null;
  var fxSlots = [];
  var fxNext = 0;
  var featherGeo = null, featherTex = null, puffTex = null;

  function drawFeather(ctx, w, h) {
    var g;
    ctx.clearRect(0, 0, w, h);
    // vane: a leaf shape, pointed at the tip, soft edge
    ctx.beginPath();
    ctx.moveTo(w * 0.10, h * 0.50);
    ctx.bezierCurveTo(w * 0.22, h * 0.02, w * 0.72, h * 0.04, w * 0.97, h * 0.50);
    ctx.bezierCurveTo(w * 0.72, h * 0.96, w * 0.22, h * 0.98, w * 0.10, h * 0.50);
    g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(255,255,255,0.80)');
    g.addColorStop(0.5, 'rgba(255,255,255,1)');
    g.addColorStop(1, 'rgba(225,225,225,0.85)');
    ctx.fillStyle = g;
    ctx.shadowColor = 'rgba(255,255,255,0.6)';
    ctx.shadowBlur = 3;
    ctx.fill();
    ctx.shadowBlur = 0;
    // quill and a few barbs, slightly darker so the tint still shows
    ctx.strokeStyle = 'rgba(150,150,150,0.9)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(w * 0.01, h * 0.5); ctx.lineTo(w * 0.93, h * 0.5); ctx.stroke();
    ctx.strokeStyle = 'rgba(170,170,170,0.55)';
    ctx.lineWidth = 1;
    for (var i = 0; i < 5; i++) {
      var x = w * (0.26 + i * 0.13);
      ctx.beginPath(); ctx.moveTo(x, h * 0.5); ctx.lineTo(x + w * 0.09, h * 0.18); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x, h * 0.5); ctx.lineTo(x + w * 0.09, h * 0.82); ctx.stroke();
    }
  }
  function drawPuff(ctx, w, h) {
    var g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.35, 'rgba(255,255,255,0.75)');
    g.addColorStop(0.7, 'rgba(255,255,255,0.22)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }

  function fxInit(scene) {
    var i, j, slot, mat, mesh, pmat, puff;
    if (fxScene) {
      for (i = 0; i < fxSlots.length; i++) {
        fxScene.remove(fxSlots[i].mesh);
        fxScene.remove(fxSlots[i].puff);
        fxSlots[i].mat.dispose();
        fxSlots[i].pmat.dispose();
      }
    }
    fxScene = scene;
    fxSlots.length = 0;
    fxNext = 0;
    if (!featherGeo) {
      featherGeo = new THREE.PlaneGeometry(1, 0.42);
      featherTex = canvasTexture(64, 32, drawFeather);
      puffTex = canvasTexture(64, 64, drawPuff);
    }
    for (i = 0; i < BURSTS; i++) {
      mat = new THREE.MeshBasicMaterial({
        color: 0xffffff, map: featherTex, transparent: true, opacity: 1,
        alphaTest: 0.04, depthWrite: false, side: THREE.DoubleSide
      });
      mesh = new THREE.InstancedMesh(featherGeo, mat, FEATHERS);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.renderOrder = 3;
      for (j = 0; j < FEATHERS; j++) mesh.setColorAt(j, _c1.setHex(0xffffff));
      scene.add(mesh);
      pmat = new THREE.SpriteMaterial({
        color: 0xffffff, map: puffTex, transparent: true, opacity: 0, depthWrite: false
      });
      puff = new THREE.Sprite(pmat);
      puff.visible = false;
      puff.renderOrder = 3;
      scene.add(puff);
      slot = {
        mesh: mesh, mat: mat, puff: puff, pmat: pmat,
        pos: new Float32Array(FEATHERS * 3),
        vel: new Float32Array(FEATHERS * 3),
        axis: new Float32Array(FEATHERS * 3),   // tumble axis (unit)
        ang: new Float32Array(FEATHERS),        // tumble angle
        spin: new Float32Array(FEATHERS),       // tumble rate, rad/s
        size: new Float32Array(FEATHERS),       // feather length, metres
        ph: new Float32Array(FEATHERS),
        pvx: 0, pvy: 0, pvz: 0,
        age: 0, live: false
      };
      for (j = 0; j < FEATHERS; j++) slot.ph[j] = Math.random() * 6.283;
      fxSlots.push(slot);
    }
  }

  function fxWrite(slot, shrink) {
    var j, k, p = slot.pos, ax = slot.axis, s, mesh = slot.mesh;
    for (j = 0; j < FEATHERS; j++) {
      k = j * 3;
      _v1.set(ax[k], ax[k + 1], ax[k + 2]);
      _q1.setFromAxisAngle(_v1, slot.ang[j]);
      s = slot.size[j] * shrink;
      _v2.set(s, s, s);
      _v1.set(p[k], p[k + 1], p[k + 2]);
      _m1.compose(_v1, _q1, _v2);
      mesh.setMatrixAt(j, _m1);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  // Optional vx,vy,vz: drift velocity the whole burst inherits (m/s).
  // Optional flock: flock index (0 magpie, 1 galah, 2 pelican) to colour the feathers, or an
  // array of hex colours. Left out = white and grey.
  function fxFeathers(x, y, z, vx, vy, vz, flock) {
    var slot, j, k, u, a, r, sp, p, v, ax, pal, l;
    if (!fxSlots.length) return;
    slot = fxSlots[fxNext];
    fxNext = (fxNext + 1) % fxSlots.length;
    vx = vx || 0; vy = vy || 0; vz = vz || 0;
    if (flock && flock.length) pal = flock;
    else if (typeof flock === 'number' && flock >= 0) pal = SPECIES[Math.floor(flock) % SPECIES.length].feathers;
    else pal = DEFAULT_FEATHERS;
    p = slot.pos; v = slot.vel; ax = slot.axis;
    for (j = 0; j < FEATHERS; j++) {
      k = j * 3;
      u = Math.random() * 2 - 1;                 // random direction on a sphere
      a = Math.random() * 6.2832;
      r = Math.sqrt(1 - u * u);
      sp = rnd(7, 22);
      v[k] = r * Math.cos(a) * sp + vx;
      v[k + 1] = u * sp + 3 + vy;
      v[k + 2] = r * Math.sin(a) * sp + vz;
      p[k] = x + r * Math.cos(a) * 1.5;
      p[k + 1] = y + u * 1.5;
      p[k + 2] = z + r * Math.sin(a) * 1.5;
      u = Math.random() * 2 - 1;                 // tumble axis
      a = Math.random() * 6.2832;
      r = Math.sqrt(1 - u * u);
      ax[k] = r * Math.cos(a); ax[k + 1] = u; ax[k + 2] = r * Math.sin(a);
      slot.ang[j] = Math.random() * 6.2832;
      l = Math.random();
      slot.spin[j] = (l < 0.5 ? -1 : 1) * rnd(4, 13);
      slot.size[j] = (j % 5 === 0) ? rnd(1.7, 2.3) : rnd(0.8, 1.5);
      slot.mesh.setColorAt(j, _c1.setHex(pal[Math.floor(Math.random() * pal.length) % pal.length]));
    }
    if (slot.mesh.instanceColor) slot.mesh.instanceColor.needsUpdate = true;
    slot.age = 0;
    slot.live = true;
    slot.mat.opacity = 1;
    slot.mesh.visible = true;
    fxWrite(slot, 1);
    slot.pvx = vx; slot.pvy = vy; slot.pvz = vz;
    slot.puff.position.set(x, y, z);
    slot.puff.scale.set(6, 6, 1);
    slot.pmat.opacity = 0.95;
    slot.puff.visible = true;
  }

  function fxUpdate(dt) {
    var i, j, k, slot, p, v, drag, f, pf, ps, n = fxSlots.length;
    if (!(dt > 0)) return;
    for (i = 0; i < n; i++) {
      slot = fxSlots[i];
      if (!slot.live) continue;
      slot.age += dt;
      if (slot.age >= FEATHER_LIFE) {
        slot.live = false;
        slot.mesh.visible = false;
        slot.puff.visible = false;
        continue;
      }
      p = slot.pos; v = slot.vel;
      drag = Math.exp(-3.2 * dt);                // quick puff, then they hang and drift
      for (j = 0; j < FEATHERS; j++) {
        k = j * 3;
        v[k] *= drag; v[k + 2] *= drag;
        v[k + 1] = v[k + 1] * drag - 5.5 * dt;   // settles to a gentle fall
        p[k] += (v[k] + Math.sin(slot.age * 7 + slot.ph[j]) * 2.2) * dt;   // flutter
        p[k + 1] += v[k + 1] * dt;
        p[k + 2] += (v[k + 2] + Math.cos(slot.age * 6 + slot.ph[j]) * 2.2) * dt;
        slot.ang[j] += slot.spin[j] * (0.35 + 0.65 * drag) * dt;
      }
      f = slot.age / FEATHER_LIFE;
      slot.mat.opacity = 1 - f * f;
      fxWrite(slot, 1 - f * f * f * 0.6);
      if (slot.puff.visible) {
        pf = slot.age / PUFF_LIFE;
        if (pf >= 1) slot.puff.visible = false;
        else {
          ps = 6 + 18 * (1 - (1 - pf) * (1 - pf));           // fast out, easing
          slot.puff.scale.set(ps, ps, 1);
          slot.pmat.opacity = 0.95 * (1 - pf) * (1 - pf);
          drag = Math.exp(-3.2 * slot.age);
          slot.puff.position.x += slot.pvx * drag * dt;
          slot.puff.position.y += slot.pvy * drag * dt;
          slot.puff.position.z += slot.pvz * drag * dt;
        }
      }
    }
  }

  function fxReset() {
    for (var i = 0; i < fxSlots.length; i++) {
      fxSlots[i].live = false;
      fxSlots[i].mesh.visible = false;
      fxSlots[i].puff.visible = false;
    }
  }

  BS.FX = { init: fxInit, feathers: fxFeathers, update: fxUpdate, reset: fxReset };

  // =====================================================================================
  // BS.Birds: models
  // =====================================================================================
  var scene = null;
  var flocks = [];
  var hits = [];          // reused return array
  var hitPool = [];       // one reusable event object per flock
  var speciesGeo = [];    // per species: {body, inner, outer}
  var bodyMat = null, wingMat = null, ringTex = null;
  var WING_IN = 0.62;     // inner wing length (shoulder to wrist), model units
  var RING_TEX_R = 92 / 128;   // ring radius as a fraction of half the marker texture

  var api = {};           // becomes BS.Birds
  var playerList = [];    // flock indices steered by people
  var players = {};       // flock index -> live info
  var playerInputs = {};  // flock index -> controls
  var events = [];        // near misses waiting for takeEvent()

  // ---- tiny geometry builder: flat-shaded, vertex-coloured, non-indexed ----
  function tri(B, a, b, c, hex) {
    B.p.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    _c1.setHex(hex);
    B.c.push(_c1.r, _c1.g, _c1.b, _c1.r, _c1.g, _c1.b, _c1.r, _c1.g, _c1.b);
  }
  // Triangle wound to face away from point o. col = hex or function(cx,cy,cz,ny) -> hex.
  function triOut(B, a, b, c, o, col) {
    var ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    var vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    var l = Math.sqrt(nx * nx + ny * ny + nz * nz), mx, my, mz, t, hex;
    if (l < 1e-9) return;
    mx = (a[0] + b[0] + c[0]) / 3; my = (a[1] + b[1] + c[1]) / 3; mz = (a[2] + b[2] + c[2]) / 3;
    if (nx * (mx - o[0]) + ny * (my - o[1]) + nz * (mz - o[2]) < 0) { t = b; b = c; c = t; ny = -ny; }
    hex = (typeof col === 'function') ? col(mx, my, mz, ny / l) : col;
    tri(B, a, b, c, hex);
  }
  // Both faces of a flat triangle (for tails and crests inside a single-sided mesh).
  function flat2(B, a, b, c, hex) { tri(B, a, b, c, hex); tri(B, a, c, b, hex); }
  // Skin a row of elliptical rings [z, rx, ry, cy] along Z.
  function loft(B, rings, sides, col) {
    var i, k, r0, r1, a0, a1, o, p00, p01, p10, p11;
    function pt(r, a) { return [r[1] * Math.cos(a), r[3] + r[2] * Math.sin(a), r[0]]; }
    for (i = 0; i < rings.length - 1; i++) {
      r0 = rings[i]; r1 = rings[i + 1];
      o = [0, (r0[3] + r1[3]) / 2, (r0[0] + r1[0]) / 2];
      for (k = 0; k < sides; k++) {
        a0 = (k + 0.5) / sides * 6.283185307; a1 = (k + 1.5) / sides * 6.283185307;
        p00 = pt(r0, a0); p01 = pt(r0, a1); p10 = pt(r1, a0); p11 = pt(r1, a1);
        triOut(B, p00, p01, p11, o, col);
        triOut(B, p00, p11, p10, o, col);
      }
    }
  }
  // Squashed icosphere.
  function blob(B, detail, cx, cy, cz, rx, ry, rz, col) {
    var g = new THREE.IcosahedronGeometry(1, detail), ng = g.index ? g.toNonIndexed() : g;
    var p = ng.attributes.position.array, i, o = [cx, cy, cz];
    for (i = 0; i < p.length; i += 9) {
      triOut(B,
        [cx + p[i] * rx, cy + p[i + 1] * ry, cz + p[i + 2] * rz],
        [cx + p[i + 3] * rx, cy + p[i + 4] * ry, cz + p[i + 5] * rz],
        [cx + p[i + 6] * rx, cy + p[i + 7] * ry, cz + p[i + 8] * rz], o, col);
    }
    if (ng !== g) ng.dispose();
    g.dispose();
  }
  // Tail fan: three feathers, two rows (base colour and tip colour), lying flat at height y.
  function tail(B, z0, z1, w0, w1, y, baseHex, tipHex) {
    var zm = z0 + (z1 - z0) * 0.62, wm = w0 + (w1 - w0) * 0.62, k, a, b;
    var notch = (z1 - z0) * 0.10;
    for (k = 0; k < 3; k++) {
      a = -1 + k * 2 / 3; b = a + 2 / 3;
      flat2(B, [a * w0, y, z0], [b * w0, y, z0], [b * wm, y, zm], baseHex);
      flat2(B, [a * w0, y, z0], [b * wm, y, zm], [a * wm, y, zm], baseHex);
      flat2(B, [a * wm, y, zm], [b * wm, y, zm], [(a + b) / 2 * w1, y - 0.02, z1], tipHex);
      flat2(B, [a * wm, y, zm], [(a + b) / 2 * w1, y - 0.02, z1], [a * w1, y - 0.02, z1 - notch], tipHex);
      flat2(B, [b * wm, y, zm], [b * w1, y - 0.02, z1 - notch], [(a + b) / 2 * w1, y - 0.02, z1], tipHex);
    }
  }
  function eye(B, side, x, y, z, r, ringHex, pupilHex) {
    blob(B, 0, side * x, y, z, r * 0.55, r, r, ringHex);
    blob(B, 0, side * (x + r * 0.38), y + r * 0.05, z - r * 0.22, r * 0.4, r * 0.55, r * 0.55, pupilHex);
  }
  // Flat wing triangle in the y = 0 plane, facing up. Points are [x, z].
  function wtri(B, a, b, c, hex) {
    var ny = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]);
    if (ny < 0) tri(B, [a[0], 0, a[1]], [c[0], 0, c[1]], [b[0], 0, b[1]], hex);
    else tri(B, [a[0], 0, a[1]], [b[0], 0, b[1]], [c[0], 0, c[1]], hex);
  }
  function wquad(B, a, b, c, d, hex) { wtri(B, a, b, c, hex); wtri(B, a, c, d, hex); }
  function finish(B) {
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(B.p), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(B.c), 3));
    g.computeVertexNormals();
    return g;
  }

  // Right wing, hinge along Z at x = 0, spanning +X. `L` stretches the span (pelican).
  // Colours: cov (leading inner), sec (trailing inner), ocov (leading outer), prim (fingers), bar.
  function buildWings(w, L) {
    var Bi = { p: [], c: [] }, Bo = { p: [], c: [] }, li = WING_IN, m = li / 2;
    // inner: coverts band in front, two broad secondaries behind with a saw-tooth trailing edge
    wquad(Bi, [0, -0.42], [m, -0.44], [m, -0.10], [0, -0.10], w.cov);
    wquad(Bi, [m, -0.44], [li, -0.42], [li, -0.10], [m, -0.10], w.cov);
    wquad(Bi, [0, -0.10], [m, -0.10], [m, 0.12], [0, 0.12], w.bar);
    wquad(Bi, [m, -0.10], [li, -0.10], [li, 0.12], [m, 0.12], w.bar);
    wquad(Bi, [0, 0.12], [m, 0.12], [m, 0.58], [0, 0.50], w.sec);
    wquad(Bi, [m, 0.12], [li, 0.12], [li, 0.57], [m, 0.50], w.sec);
    // outer: hand with three separated finger feathers
    wquad(Bo, [0, -0.42], [0.40 * L, -0.34], [0.40 * L, -0.06], [0, -0.10], w.ocov);
    wquad(Bo, [0, -0.10], [0.40 * L, -0.06], [0.40 * L, 0.12], [0, 0.12], w.obar);
    wtri(Bo, [0.40 * L, -0.34], [0.78 * L, -0.10], [0.40 * L, 0.02], w.prim);
    wquad(Bo, [0, 0.12], [0.40 * L, 0.12], [0.38 * L, 0.52], [0, 0.50], w.prim);
    wtri(Bo, [0.40 * L, 0.00], [0.75 * L, 0.15], [0.40 * L, 0.25], w.prim);
    wtri(Bo, [0.40 * L, 0.20], [0.68 * L, 0.37], [0.39 * L, 0.42], w.prim);
    wtri(Bo, [0.39 * L, 0.36], [0.58 * L, 0.56], [0.38 * L, 0.52], w.prim);
    return { inner: finish(Bi), outer: finish(Bo) };
  }

  function buildMagpie() {
    var B = { p: [], c: [] }, K = 0x16181f, W = 0xffffff, w;
    loft(B, [[0.88, 0, 0, 0.03], [0.72, 0.12, 0.10, 0.03], [0.42, 0.27, 0.24, 0.0],
      [0.05, 0.38, 0.35, -0.03], [-0.32, 0.36, 0.33, -0.01], [-0.58, 0.27, 0.26, 0.07],
      [-0.78, 0.20, 0.20, 0.13]], 8, function (x, y, z, ny) {
      if (ny > 0.3 && z < -0.30) return W;                 // white nape and mantle
      if (ny > 0.3 && z > 0.25) return W;                  // white rump
      if (ny < -0.4 && z > 0.4) return W;                  // white under the tail
      return ny < -0.5 ? 0x23262f : K;
    });
    blob(B, 1, 0, 0.17, -0.80, 0.29, 0.28, 0.31, function (x, y, z) {
      return (z > -0.74 && y > 0.20) ? W : K;              // white back of the head
    });
    loft(B, [[-1.02, 0.105, 0.095, 0.14], [-1.26, 0.062, 0.058, 0.12], [-1.47, 0, 0, 0.10]], 5,
      function (x, y, z) { return z < -1.30 ? 0x2b2e38 : 0xcdd8e4; });
    eye(B, 1, 0.20, 0.25, -0.93, 0.085, 0xf5a83b, 0x0c0c0e);
    eye(B, -1, 0.20, 0.25, -0.93, 0.085, 0xf5a83b, 0x0c0c0e);
    tail(B, 0.66, 1.34, 0.13, 0.40, 0.04, W, K);
    w = buildWings({ cov: W, bar: K, sec: K, ocov: K, obar: K, prim: 0x20232c }, 1);
    return { body: finish(B), inner: w.inner, outer: w.outer, shx: 0.24, shy: 0.13, shz: -0.12 };
  }

  function buildGalah() {
    var B = { p: [], c: [] }, P = 0xf0718f, LP = 0xffd0da, G = 0xa3acb6, DG = 0x6b7480, w;
    loft(B, [[0.86, 0, 0, 0.03], [0.70, 0.13, 0.11, 0.03], [0.42, 0.29, 0.26, 0.0],
      [0.05, 0.41, 0.38, -0.03], [-0.32, 0.39, 0.36, -0.01], [-0.58, 0.29, 0.28, 0.08],
      [-0.76, 0.22, 0.22, 0.14]], 8, function (x, y, z, ny) {
      if (ny > 0.3 && z > 0.42) return 0xd3d8de;           // pale rump
      if (ny > 0.3 && z > -0.45) return G;                 // grey back
      return ny < -0.5 ? 0xe9607f : P;                     // rose-pink front and belly
    });
    blob(B, 1, 0, 0.18, -0.78, 0.31, 0.30, 0.32, function (x, y, z) {
      return y > 0.33 ? LP : P;                            // pale crown
    });
    blob(B, 0, 0, 0.46, -0.70, 0.15, 0.10, 0.27, LP);     // little crest
    loft(B, [[-1.02, 0.13, 0.14, 0.15], [-1.17, 0.09, 0.11, 0.09], [-1.25, 0, 0, -0.06]], 5, 0xf1ead6);
    eye(B, 1, 0.22, 0.25, -0.93, 0.08, 0xffe6ea, 0x2a1414);
    eye(B, -1, 0.22, 0.25, -0.93, 0.08, 0xffe6ea, 0x2a1414);
    tail(B, 0.64, 1.26, 0.14, 0.38, 0.04, G, DG);
    w = buildWings({ cov: 0xb4bcc5, bar: G, sec: 0x8d96a1, ocov: G, obar: 0x8d96a1, prim: DG }, 1);
    return { body: finish(B), inner: w.inner, outer: w.outer, shx: 0.26, shy: 0.14, shz: -0.12 };
  }

  function buildPelican() {
    var B = { p: [], c: [] }, W = 0xfbfbf6, K = 0x22252c, w;
    loft(B, [[0.98, 0, 0, 0.05], [0.84, 0.14, 0.11, 0.05], [0.50, 0.30, 0.26, 0.0],
      [0.05, 0.40, 0.37, -0.04], [-0.38, 0.37, 0.34, 0.0], [-0.66, 0.22, 0.22, 0.12],
      [-0.96, 0.16, 0.16, 0.24]], 8, function (x, y, z, ny) {
      if (ny > 0.3 && z > 0.45) return K;                  // black rump
      return ny < -0.5 ? 0xe9eae4 : W;
    });
    blob(B, 1, 0, 0.28, -1.04, 0.21, 0.20, 0.25, W);
    // the bill: slim orange upper mandible over a deep golden pouch
    loft(B, [[-1.18, 0.10, 0.10, 0.27], [-1.46, 0.10, 0.17, 0.17], [-1.84, 0.08, 0.12, 0.14],
      [-2.10, 0.055, 0.045, 0.16], [-2.20, 0, 0, 0.15]], 6, function (x, y, z, ny) {
      if (z < -2.08) return 0xd9541f;                      // hooked tip
      return ny > 0.2 ? 0xff7f2a : 0xffb238;
    });
    eye(B, 1, 0.155, 0.35, -1.13, 0.07, 0xffd84a, 0x141414);
    eye(B, -1, 0.155, 0.35, -1.13, 0.07, 0xffd84a, 0x141414);
    tail(B, 0.78, 1.22, 0.15, 0.36, 0.06, K, K);
    w = buildWings({ cov: W, bar: W, sec: K, ocov: W, obar: K, prim: K }, 1.12);
    return { body: finish(B), inner: w.inner, outer: w.outer, shx: 0.27, shy: 0.15, shz: -0.10 };
  }

  function drawRing(ctx, w, h) {
    var cx = w / 2, cy = h / 2, r = cx * RING_TEX_R, i, a0, gap = 0.16, q = Math.PI / 2;
    function arcs(width, alpha) {
      ctx.lineWidth = width;
      ctx.strokeStyle = 'rgba(255,255,255,' + alpha + ')';
      for (i = 0; i < 4; i++) {
        a0 = -q + i * q;                                   // gaps at top, right, bottom, left
        ctx.beginPath(); ctx.arc(cx, cy, r, a0 + gap, a0 + q - gap); ctx.stroke();
      }
    }
    ctx.clearRect(0, 0, w, h);
    ctx.lineCap = 'round';
    arcs(24, 0.07); arcs(13, 0.13);
    ctx.lineWidth = 8.5;                                    // dark keyline so it shows over cloud
    ctx.strokeStyle = 'rgba(20,30,50,0.38)';
    for (i = 0; i < 4; i++) {
      a0 = -q + i * q;
      ctx.beginPath(); ctx.arc(cx, cy, r, a0 + gap, a0 + q - gap); ctx.stroke();
    }
    arcs(4.5, 1);
    // small chevron above the ring, pointing down at the flock
    ctx.lineJoin = 'round';
    for (i = 0; i < 2; i++) {
      ctx.lineWidth = i ? 6 : 10;
      ctx.strokeStyle = i ? 'rgba(255,255,255,1)' : 'rgba(20,30,50,0.38)';
      ctx.beginPath();
      ctx.moveTo(cx - 13, cy - r - 12); ctx.lineTo(cx, cy - r + 4); ctx.lineTo(cx + 13, cy - r - 12);
      ctx.stroke();
    }
  }

  // Make the emissive term glow in the bird's own vertex colour, so shaded sides (the pilot mostly
  // sees birds head-on and from below) keep their colour instead of going muddy.
  function selfLit(shader) {
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>',
      '#include <color_fragment>\n\ttotalEmissiveRadiance = emissive * diffuseColor.rgb;');
  }

  function buildGeometry() {
    if (speciesGeo.length) return;
    speciesGeo.push(buildMagpie(), buildGalah(), buildPelican());
    bodyMat = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: SELF_LIT });
    wingMat = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: SELF_LIT, side: THREE.DoubleSide });
    bodyMat.onBeforeCompile = selfLit;
    wingMat.onBeforeCompile = selfLit;
    ringTex = canvasTexture(256, 256, drawRing);
  }

  function instanced(geo, mat, count, group) {
    var m = new THREE.InstancedMesh(geo, mat, count);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;            // instances roam far from the base geometry's bounds
    group.add(m);
    return m;
  }

  function makeFlock(index, size) {
    var si = index % SPECIES.length, sp = SPECIES[si], geo = speciesGeo[si];
    var group = new THREE.Group();
    group.rotation.order = 'YXZ';
    group.visible = false;
    var bodies = instanced(geo.body, bodyMat, size, group);
    var inner = instanced(geo.inner, wingMat, size * 2, group);
    var outer = instanced(geo.outer, wingMat, size * 2, group);
    var haloMat = new THREE.SpriteMaterial({
      color: HALO_CALM, map: ringTex, transparent: true, opacity: 0.7, depthWrite: false, fog: false
    });
    var halo = new THREE.Sprite(haloMat);
    halo.renderOrder = 2;
    group.add(halo);

    var birds = [], i, rank, side, meanZ = 0;
    for (i = 0; i < size; i++) meanZ += Math.ceil(i / 2) * sp.rowZ;
    meanZ /= Math.max(1, size);
    for (i = 0; i < size; i++) {
      rank = Math.ceil(i / 2);                    // V formation, leader at the front
      side = (i % 2 === 1) ? 1 : -1;
      birds.push({
        ox: (i === 0 ? 0 : side * rank * sp.rowX),
        oy: (i === 0 ? 0 : rnd(-0.9, 0.9)),
        oz: rank * sp.rowZ - meanZ,
        phase: Math.random() * 6.283,
        rate: rnd(sp.rateMin, sp.rateMax),
        w1: Math.random() * 6.283, w2: Math.random() * 6.283, w3: Math.random() * 6.283,
        sx: 0, sy: 0, sz: 0, syaw: 0,
        gr: rnd(1.0, 1.6),                        // how often it takes a glide
        fa: 1,                                    // flap amount: 1 flapping, 0 gliding
        roll: 0, tum: 0
      });
    }
    scene.add(group);
    return {
      index: index, group: group, birds: birds, halo: halo, haloMat: haloMat,
      sp: sp, geo: geo, bodies: bodies, inner: inner, outer: outer,
      state: 'waiting', timer: 0, age: 0,
      x: 0, y: 0, z: 0,           // flock centre
      dx: 0, dy: 0, dz: -1,       // unit direction of travel
      speed: 0, spread: 1,
      side: 1,                    // which way it peels after a miss
      hasPrev: false, prx: 0, pry: 0, prz: 0,  // last frame's position relative to the plane
      bank: 0, stoop: 0, pyaw: 0, hasYaw: false,  // looks only
      pl: null,                   // set while a person steers this flock
      net: null                   // set on a remote device (applySnapshot)
    };
  }

  function disposeFlocks() {
    for (var i = 0; i < flocks.length; i++) {
      if (scene) scene.remove(flocks[i].group);
      flocks[i].haloMat.dispose();
      if (flocks[i].bodies.dispose) { flocks[i].bodies.dispose(); flocks[i].inner.dispose(); flocks[i].outer.dispose(); }
    }
    flocks.length = 0;
    hitPool.length = 0;
    hits.length = 0;
  }

  function init(sc) {
    var i, n, size;
    disposeFlocks();
    scene = sc;
    buildGeometry();
    n = Math.max(0, Math.round(cfg('flockCount', 3)));
    size = Math.max(1, Math.round(cfg('flockSize', 7)));
    for (i = 0; i < n; i++) {
      flocks.push(makeFlock(i, size));
      hitPool.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, flock: i, player: false, heavy: false });
    }
    if (playerList.length) { i = playerList.slice(); playerList.length = 0; setPlayers(i); }
    reset();
  }

  function hide(f, state, timer) {
    f.state = state;
    f.timer = timer;
    f.group.visible = false;
    f.hasPrev = false;
  }

  function reset() {
    var i, safe = cfg('safeStart', 5);
    for (i = 0; i < flocks.length; i++) {
      hide(flocks[i], 'waiting', safe + i * STAGGER);
      flocks[i].net = null;
      if (flocks[i].pl) resetPlayer(flocks[i]);
      else { showBirds(flocks[i], flocks[i].birds.length); delete players[i]; }
    }
    events.length = 0;
    api.jamT = 0;
    hits.length = 0;
    fxReset();
  }

  // Turn the flock's direction towards unit vector (tx,ty,tz) by at most maxAng radians.
  function steer(f, tx, ty, tz, maxAng) {
    var dot = f.dx * tx + f.dy * ty + f.dz * tz, ang, k, nx, ny, nz, l;
    if (dot > 0.99999) { f.dx = tx; f.dy = ty; f.dz = tz; return; }
    if (dot < -0.98) { ty += 0.35; dot = -0.98; }           // dead astern: nudge so the blend is defined
    ang = Math.acos(clamp(dot, -1, 1));
    if (ang <= maxAng) { nx = tx; ny = ty; nz = tz; }
    else {
      k = maxAng / ang;
      nx = f.dx + (tx - f.dx) * k;
      ny = f.dy + (ty - f.dy) * k;
      nz = f.dz + (tz - f.dz) * k;
    }
    l = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (l < 1e-6) return;
    f.dx = nx / l; f.dy = ny / l; f.dz = nz / l;
  }

  function spawn(f, s) {
    var hx = Math.sin(s.yaw), hz = -Math.cos(s.yaw);         // plane heading, level
    var rx = Math.cos(s.yaw), rz = Math.sin(s.yaw);          // plane's right, level
    var ahead = cfg('spawnAhead', 620);
    var tries, side, px, pz, py, g, bestX = 0, bestZ = 0, bestY = 0, bestOver = Infinity, over;
    // A few tries so a flock does not start high up on a ridge when there is clear air nearby.
    for (tries = 0; tries < 5; tries++) {
      side = rnd(-SIDE_RANGE, SIDE_RANGE);
      if (tries === 4) side = 0;
      px = s.x + hx * ahead + rx * side;
      pz = s.z + hz * ahead + rz * side;
      g = groundAt(px, pz);
      py = s.y + rnd(-HEIGHT_RANGE, HEIGHT_RANGE);
      over = (g + MIN_CLEAR) - (s.y + HEIGHT_RANGE);         // > 0 means forced above the band
      if (py < g + MIN_CLEAR) py = g + MIN_CLEAR;
      if (over < bestOver) { bestOver = over; bestX = px; bestZ = pz; bestY = py; }
      if (over <= 0) break;
    }
    f.x = bestX; f.y = bestY; f.z = bestZ;
    face(f, s);                                              // start out facing the plane
    f.speed = cfg('birdSpeed', 38);
    f.side = Math.random() < 0.5 ? -1 : 1;
    appear(f);
  }

  function face(f, s) {
    var px = s.x - f.x, py = s.y - f.y, pz = s.z - f.z, l = Math.sqrt(px * px + py * py + pz * pz) || 1;
    f.dx = px / l; f.dy = py / l; f.dz = pz / l;
  }

  // Put a flock in the air at its current position, in tidy formation.
  function appear(f) {
    var i, b;
    f.spread = 1;
    f.age = 0;
    f.state = 'approach';
    f.timer = 0;
    f.hasPrev = false;
    for (i = 0; i < f.birds.length; i++) {
      b = f.birds[i];
      b.roll = 0; b.fa = 1;
    }
    f.bank = 0; f.stoop = 0; f.hasYaw = false;
    f.halo.visible = true;
    f.group.visible = true;
  }

  // Steer towards where the plane will be when the flock (at speed v) can reach it.
  function chase(f, s, pvx, pvy, pvz, v, maxAng) {
    var rx = s.x - f.x, ry = s.y - f.y, rz = s.z - f.z;
    var a = pvx * pvx + pvy * pvy + pvz * pvz - v * v;
    var b = rx * pvx + ry * pvy + rz * pvz;
    var c = rx * rx + ry * ry + rz * rz;
    var tt = -1, disc, sq, tx, ty, tz, l;
    if (Math.abs(a) < 1e-3) {
      if (b < 0) tt = -c / (2 * b);
    } else {
      disc = b * b - a * c;
      if (disc >= 0) {
        sq = Math.sqrt(disc);
        tt = (-b - sq) / a;
        if (tt < 0) tt = (-b + sq) / a;
      }
    }
    if (!(tt >= 0)) tt = Math.sqrt(c) / (v + Math.sqrt(a + v * v) + 1);   // no solution: rough guess
    if (tt > MAX_LEAD) tt = MAX_LEAD;
    tx = rx + pvx * tt; ty = ry + pvy * tt; tz = rz + pvz * tt;
    l = Math.sqrt(tx * tx + ty * ty + tz * tz);
    if (l < 1e-4) return;
    steer(f, tx / l, ty / l, tz / l, maxAng);
  }

  function startScatter(f, s) {
    var ax = f.x - s.x, ay = f.y - s.y, az = f.z - s.z, l, i, b, u, a, r;
    ay += 30;                                                // away from the plane, biased upwards
    l = Math.sqrt(ax * ax + ay * ay + az * az) || 1;
    f.dx = ax / l; f.dy = ay / l; f.dz = az / l;
    f.state = 'scattered';
    f.timer = SCATTER_TIME;
    f.speed = cfg('birdSpeed', 38);
    f.hasPrev = false;
    f.halo.visible = false;
    for (i = 0; i < f.birds.length; i++) {
      b = f.birds[i];
      u = Math.random() * 2 - 1;
      a = Math.random() * 6.2832;
      r = Math.sqrt(1 - u * u);
      b.sx = r * Math.cos(a); b.sy = u * 0.6; b.sz = r * Math.sin(a);
      b.syaw = Math.atan2(-b.sx, -b.sz);
      b.tum = (i % 2 ? 1 : -1) * (1.3 + (i % 3) * 0.45);     // how hard it tumbles
    }
  }

  function startMissed(f, relRight) {
    f.state = 'missed';
    f.timer = cfg('respawn', 4);
    f.speed = cfg('birdSpeed', 38);
    f.hasPrev = false;
    f.halo.visible = false;
    if (relRight > 1) f.side = 1; else if (relRight < -1) f.side = -1;
  }

  function startLeaving(f) {
    f.state = 'leaving';
    f.timer = LEAVE_TIME;
    f.speed = cfg('birdSpeed', 38);
    f.hasPrev = false;
    f.halo.visible = false;
  }

  // m = T(tx,ty,tz) * Ry(ry) * Rz(rz)
  function setTRyRz(m, tx, ty, tz, ry, rz) {
    var c = Math.cos(ry), s = Math.sin(ry), cb = Math.cos(rz), sb = Math.sin(rz);
    m.set(
      c * cb, -c * sb, s, tx,
      sb, cb, 0, ty,
      -s * cb, s * sb, c, tz,
      0, 0, 0, 1);
  }
  // Post-multiply by Rz(PI): turns the right-wing plate into its mirror-image left wing.
  function flipXY(m) {
    var e = m.elements;
    e[0] = -e[0]; e[1] = -e[1]; e[2] = -e[2];
    e[4] = -e[4]; e[5] = -e[5]; e[6] = -e[6];
  }

  // Wing flap, formation wobble, banking and group transform (looks only, no game logic).
  function pose(f, dt, dist) {
    var birds = f.birds, n = birds.length, sp = f.sp, geo = f.geo, sc = sp.scale;
    var i, b, hs, pulse, yaw, d, rate = 0, st, ts, sd, gl, sn, amp, k, side, w;
    var flapIn, flapOut, sweepIn, sweepOut, px, py, pz, wx, rotY, pit, target, lo;
    var diving = f.state === 'dive';
    var scattered = f.state === 'scattered';
    ts = scattered ? (SCATTER_TIME - f.timer) : 0;           // seconds since the horn
    sd = ts * 16;                                             // metres flung outwards so far

    yaw = Math.atan2(f.dx, -f.dz);
    if (f.hasYaw) {
      d = yaw - f.pyaw;
      if (d > Math.PI) d -= 6.283185307; else if (d < -Math.PI) d += 6.283185307;
      rate = d / dt;
    }
    f.pyaw = yaw; f.hasYaw = true;
    k = players[f.index];               // a player's flock banks as one, exactly as it is flown
    f.group.rotation.z = k ? -k.roll : 0;
    f.bank += ((k ? 0 : clamp(rate * 1.3, -0.85, 0.85)) - f.bank) * Math.min(1, 5 * dt);   // lean into turns
    f.stoop += ((diving ? 1 : 0) - f.stoop) * Math.min(1, 3.5 * dt);            // wings tuck in a dive
    st = f.stoop;

    for (i = 0; i < n; i++) {
      b = birds[i];
      // flap in bursts with short glides between (never while diving or scattering)
      gl = (!diving && !scattered && Math.sin(f.age * b.gr + b.w2) > sp.glide) ? 0 : 1;
      b.fa += (gl - b.fa) * Math.min(1, 6 * dt);
      b.phase += b.rate * (diving || scattered ? 1.7 : 1) * (0.2 + 0.8 * b.fa) * dt;
      sn = Math.sin(b.phase);
      amp = sp.amp * b.fa * (1 - 0.72 * st) * (scattered ? 1.15 : 1);
      flapIn = 0.10 + 0.20 * st + sn * amp + (1 - b.fa) * 0.05;
      flapOut = -0.10 - 0.10 * st + Math.sin(b.phase - 1.1) * amp * 0.85;     // outer wing lags
      sweepIn = 0.06 + 0.85 * st;
      sweepOut = 0.10 + 0.75 * st + 0.14 * Math.max(0, Math.cos(b.phase)) * b.fa;  // tips fold on the upstroke
      if (scattered) { k = Math.exp(-1.2 * ts); sweepIn -= 0.3 * k; sweepOut -= 0.1 * k; }  // flare

      wx = Math.cos(f.age * 1.7 + b.w1);                      // sideways drift rate within the flock
      px = b.ox * f.spread + Math.sin(f.age * 1.7 + b.w1) * 0.9 + b.sx * sd;
      py = b.oy * f.spread + Math.sin(f.age * 2.3 + b.w2) * 0.7 - sn * 0.18 * b.fa + b.sy * sd;
      pz = b.oz * f.spread + Math.sin(f.age * 1.3 + b.w3) * 0.8 + b.sz * sd;

      if (scattered) {
        k = Math.min(1, ts * 5);
        rotY = b.syaw * k;
        b.roll = b.tum * Math.exp(-1.1 * ts) * Math.sin(ts * 7 + b.w1);        // tumble, then recover
        pit = 0.6 * Math.exp(-1.6 * ts) + b.sy * 0.5;
      } else {
        rotY = -wx * 0.14;                                     // nose follows its own drift
        target = f.bank * (1 + 0.2 * Math.sin(b.w3)) + wx * 0.22;
        b.roll += (target - b.roll) * Math.min(1, 5 * dt);
        pit = Math.cos(f.age * 2.3 + b.w2) * 0.09;
      }
      _e1.set(pit, rotY, -b.roll);
      _q1.setFromEuler(_e1);
      _v1.set(px, py, pz);
      _v2.set(sc, sc, sc);
      _mb.compose(_v1, _q1, _v2);
      f.bodies.setMatrixAt(i, _mb);

      for (w = 0; w < 2; w++) {
        side = w === 0 ? 1 : -1;
        lo = (side < 0 && scattered) ? 0.25 * Math.sin(ts * 9 + b.w2) * Math.exp(-ts) : 0;  // uneven flail
        setTRyRz(_m1, side * geo.shx, geo.shy, geo.shz, -side * sweepIn, side * (flapIn + lo));
        _m3.multiplyMatrices(_mb, _m1);
        setTRyRz(_m1, side * WING_IN, 0, 0, -side * sweepOut, side * flapOut);
        _m2.multiplyMatrices(_m3, _m1);
        if (side < 0) { flipXY(_m3); flipXY(_m2); }
        f.inner.setMatrixAt(i * 2 + w, _m3);
        f.outer.setMatrixAt(i * 2 + w, _m2);
      }
    }
    f.bodies.instanceMatrix.needsUpdate = true;
    f.inner.instanceMatrix.needsUpdate = true;
    f.outer.instanceMatrix.needsUpdate = true;

    f.group.position.set(f.x, f.y, f.z);
    f.group.rotation.y = -yaw;
    f.group.rotation.x = Math.asin(clamp(f.dy, -1, 1));
    if (f.halo.visible && f.index === api.viewFlock) {
      f.haloMat.opacity = 0;                                  // nobody needs a ring round their own flock
    } else if (f.halo.visible) {
      hs = HALO_RADIUS * clamp(dist / HALO_GROW_DIST, 1, HALO_MAX_SCALE);
      pulse = Math.sin(f.age * (diving ? 14 : 4));
      if (diving) {
        hs *= 0.84 + 0.10 * pulse;                            // tightens and throbs red
        f.haloMat.color.setHex(HALO_DIVE);
        f.haloMat.opacity = (0.78 + 0.22 * pulse) * clamp((dist - 22) / 40, 0, 1);
      } else {
        hs *= 1 + 0.03 * pulse;
        f.haloMat.color.setHex(HALO_CALM);
        f.haloMat.opacity = (0.62 + 0.10 * pulse) * clamp((dist - 22) / 40, 0, 1);
      }
      hs = hs * 2 / RING_TEX_R;
      f.halo.scale.set(hs, hs, 1);
    }
  }

  function update(dt, t, s, active) {
    var n = flocks.length, i, f, g;
    var cp, pfx, pfy, pfz, pvx, pvy, pvz, prx, prz;
    var relx, rely, relz, dist, along, hitR, d2;
    var safe = cfg('safeStart', 5), respawn = cfg('respawn', 4);
    var diveRange = cfg('diveRange', 170);

    hits.length = 0;
    if (!s || !(dt > 0)) return hits;
    if (dt > 0.1) dt = 0.1;

    cp = Math.cos(s.pitch);
    pfx = Math.sin(s.yaw) * cp; pfy = Math.sin(s.pitch); pfz = -Math.cos(s.yaw) * cp;
    pvx = pfx * s.speed; pvy = pfy * s.speed; pvz = pfz * s.speed;
    prx = Math.cos(s.yaw); prz = Math.sin(s.yaw);
    hitR = cfg('hitRadius', 9);

    for (i = 0; i < n; i++) {
      f = flocks[i];
      if (f.pl) { updatePlayer(f, dt, t, s, active, pvx, pvy, pvz); continue; }
      if (!api.computer) { if (f.state !== 'waiting') hide(f, 'waiting', 0); continue; }   // co-op with friends' flocks only

      if (f.state === 'waiting') {
        if (active) {
          f.timer -= dt;
          if (f.timer <= 0 && t >= safe) spawn(f, s);
        }
        if (f.state === 'waiting') continue;
      } else if (f.state === 'hit') {
        f.timer -= dt;
        if (f.timer <= 0) { f.state = 'waiting'; f.timer = 0; }
        continue;
      }

      f.age += dt;

      if (f.state === 'approach' || f.state === 'dive') {
        if (!active) {
          startLeaving(f);
        } else if (f.state === 'approach') {
          chase(f, s, pvx, pvy, pvz, f.speed * api.slow, APPROACH_TURN * dt);
        } else {
          f.speed += (cfg('diveSpeed', 58) - f.speed) * Math.min(1, 4 * dt);
          chase(f, s, pvx, pvy, pvz, f.speed * api.slow, DIVE_TURN * dt);
        }
      }
      if (f.state === 'missed') {
        steer(f, prx * f.side * 0.86, 0.5, prz * f.side * 0.86, PEEL_TURN * dt);
      } else if (f.state === 'leaving') {
        steer(f, f.side * prx * 0.7, 0.7, f.side * prz * 0.7, PEEL_TURN * dt);
      } else if (f.state === 'scattered') {
        f.spread += (2.2 - f.spread) * Math.min(1, 2 * dt);
      }

      along = f.speed * api.slow * dt;
      f.x += f.dx * along;
      f.y += f.dy * along;
      f.z += f.dz * along;

      g = groundAt(f.x, f.z);
      if (f.state === 'dive') { if (f.y < g + 2) f.y = g + 2; }
      else if (f.y < g + FLY_CLEAR) f.y += Math.min(g + FLY_CLEAR - f.y, 60 * dt);

      relx = f.x - s.x; rely = f.y - s.y; relz = f.z - s.z;
      dist = Math.sqrt(relx * relx + rely * rely + relz * relz);

      if (f.state === 'approach' || f.state === 'dive') {
        // swept test: closest pass of the flock centre to the plane during this frame
        d2 = sweep(f, relx, rely, relz);
        if (d2 <= hitR * hitR) {
          strike(f, false, false);
          fxFeathers(f.x, f.y, f.z, pvx * 0.55, pvy * 0.55, pvz * 0.55, f.index);
          hide(f, 'hit', respawn);
          continue;
        }
        along = relx * pfx + rely * pfy + relz * pfz;
        if (along < -MISS_BEHIND) {
          startMissed(f, relx * prx + relz * prz);
        } else if (dist > LOST_RANGE) {
          hide(f, 'waiting', respawn);
          continue;
        } else if (f.state === 'approach' && dist < diveRange) {
          f.state = 'dive';
        }
      } else {
        f.timer -= dt;
        if (f.timer <= 0) {
          // missed and scattered flocks come straight back; a flock that left waits for play to resume
          hide(f, 'waiting', f.state === 'leaving' ? respawn : 0);
          continue;
        }
      }

      pose(f, dt, dist);
    }
    if (playerList.length) refreshJam();
    return hits;
  }

  // Squared distance of the flock centre's closest pass to the plane during this frame.
  function sweep(f, relx, rely, relz) {
    var d2 = relx * relx + rely * rely + relz * relz, ex, ey, ez, el, u, cx, cy, cz;
    if (f.hasPrev) {
      ex = relx - f.prx; ey = rely - f.pry; ez = relz - f.prz;
      el = ex * ex + ey * ey + ez * ez;
      if (el > 1e-9) {
        u = clamp(-(f.prx * ex + f.pry * ey + f.prz * ez) / el, 0, 1);
        cx = f.prx + ex * u; cy = f.pry + ey * u; cz = f.prz + ez * u;
        d2 = cx * cx + cy * cy + cz * cz;
      }
    }
    f.prx = relx; f.pry = rely; f.prz = relz; f.hasPrev = true;
    return d2;
  }

  function strike(f, player, heavy) {
    var ev = hitPool[f.index];
    ev.x = f.x; ev.y = f.y; ev.z = f.z;
    ev.vx = f.dx * f.speed; ev.vy = f.dy * f.speed; ev.vz = f.dz * f.speed;
    ev.player = player; ev.heavy = heavy;
    hits.push(ev);
  }

  // =====================================================================================
  // Flocks steered by people. f.state keeps the names the rest of the game knows (approach,
  // dive, hit, missed, scattered, leaving, waiting); info.phase is the player's own view:
  // pick (choosing a spot) -> fly -> dive -> down (hit, miss or scattered) -> pick.
  // =====================================================================================
  function newInfo(f) {
    return {
      index: f.index, species: f.index % SPECIES.length, phase: 'pick', timer: 0,
      x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: -1, speed: 0, roll: 0,
      birds: f.birds.length, birdsMax: f.birds.length, fury: 0, abilityT: 0, jam: 0,
      queued: false,       // GO pressed, launching as soon as it is allowed
      boost: 1,            // boost meter, 0..1
      why: '',             // how the last pass ended: hit, near, miss, scatter, lost, airport
      block: ''            // why birds are grounded: takeoff, airport, or '' when they may fly
    };
  }
  function newInput() {
    return { x: 0, y: 0, boost: false, ability: false, go: false, reform: false, pickX: 0, pickY: 0, pickH: 0 };
  }
  function newPlayer(f) { return { info: newInfo(f), sx: 0, sy: 0, turn: 1, passed: false, spent: false, grow: 0, near: false,
    att: { roll: 0, pitch: 0, yaw: 0, rollVel: 0, pitchVel: 0, stall: 0, rolling: 0 } }; }

  function resetPlayer(f) {
    var o = f.pl.info, inp = playerInputs[f.index];
    o.phase = 'pick'; o.timer = 0; o.speed = 0; o.birds = o.birdsMax; o.fury = 0.4;
    o.abilityT = 0; o.jam = 0; o.queued = false; o.boost = 1; o.why = ''; o.block = '';
    f.pl.spent = false; f.pl.grow = 0; f.pl.near = false;
    if (inp) { inp.x = 0; inp.y = 0; inp.boost = false; inp.ability = false; inp.go = false; inp.reform = false; }
    showBirds(f, o.birds);
  }

  function showBirds(f, n) { f.bodies.count = n; f.inner.count = n * 2; f.outer.count = n * 2; }

  function setPlayers(list) {
    var want = [], i, k, f, same;
    list = list || [];
    for (i = 0; i < list.length; i++) {
      k = list[i];
      if (typeof k === 'number' && k >= 0 && k === Math.floor(k) && want.indexOf(k) < 0 &&
          (!flocks.length || k < flocks.length)) want.push(k);
    }
    same = want.length === playerList.length;
    for (i = 0; same && i < want.length; i++) if (want[i] !== playerList[i] || !flocks[want[i]] || !flocks[want[i]].pl) same = false;
    if (same) return;
    // someone left: the computer takes the flock back
    for (i = 0; i < flocks.length; i++) {
      f = flocks[i];
      if (f.pl && want.indexOf(i) < 0) {
        f.pl = null;
        showBirds(f, f.birds.length);
        hide(f, 'waiting', cfg('respawn', 4));
      }
    }
    for (k in playerInputs) if (want.indexOf(+k) < 0) delete playerInputs[k];
    for (k in players) if (want.indexOf(+k) < 0) delete players[k];
    playerList.length = 0;
    for (i = 0; i < want.length; i++) {
      k = want[i];
      playerList.push(k);
      if (!playerInputs[k]) playerInputs[k] = newInput();
      f = flocks[k];
      if (f && !f.pl) {
        f.pl = newPlayer(f);
        hide(f, 'waiting', 0);
        resetPlayer(f);
      }
      if (f) players[k] = f.pl.info;
    }
    if (!playerList.length) api.jamT = 0;
  }
  function setPlayer(i) { setPlayers(i >= 0 ? [i] : []); }

  function firstPlayer() {
    var k;
    if (playerList.length) return players[playerList[0]] || null;
    for (k in players) return players[k];                    // a remote device: filled by applySnapshot
    return null;
  }

  // Where a pick on the ambush map (-1..1 each way) sits in the world. Shared with BS.BirdUI so
  // the map, the preview and the real launch agree. Slides off high ridges towards the course.
  // ph -1..1 is the launch height: below, level with or above the plane, never into the ground.
  function spotFor(s, px, py, out, ph) {
    var hx = Math.sin(s.yaw), hz = -Math.cos(s.yaw), rx = Math.cos(s.yaw), rz = Math.sin(s.yaw);
    var side = unit(px) * P.spotSide, ahead = P.spotNear + (unit(py) + 1) / 2 * (P.spotFar - P.spotNear), i, g;
    var h = unit(ph), up = P.spotUp + (h > 0 ? h * (P.spotHigh - P.spotUp) : -h * (P.spotLow - P.spotUp)), clear = h < 0 ? FLY_CLEAR + 2 : MIN_CLEAR;
    for (i = 0; i < 6; i++) {
      out.x = s.x + hx * ahead + rx * side;
      out.z = s.z + hz * ahead + rz * side;
      g = groundAt(out.x, out.z) + clear;
      if (g <= s.y + 70) break;
      side *= 0.7;
    }
    out.y = Math.max(g, s.y + up);
    return out;
  }

  function unit(v) { return typeof v === 'number' && v === v ? clamp(v, -1, 1) : 0; }

  function down(f, why, wait) {
    var o = f.pl.info;
    o.phase = 'down'; o.why = why; o.timer = wait; o.queued = false;
    if (o.species !== 2 || why === 'hit') o.abilityT = 0;    // a pelican keeps its heavy hit until it lands or runs out
  }

  function useAbility(f, s) {
    var o = f.pl.info, dx = f.x - s.x, dy = f.y - s.y, dz = f.z - s.z;
    if (o.fury < 1) return;
    if (o.species === 0) o.abilityT = P.frenzyTime;
    else if (o.species === 1) {
      if (dx * dx + dy * dy + dz * dz > P.jamRange * P.jamRange) return;    // out of earshot: keep the fury
      o.abilityT = P.jamTime; o.jam = P.jamTime;
    } else o.abilityT = P.heavyTime;
    o.fury = 0;
  }

  function refreshJam() {
    var i, j = 0;
    for (i = 0; i < playerList.length; i++) j = Math.max(j, players[playerList[i]].jam);
    api.jamT = j;
  }

  // One step of a flock on its player's stick. q = { sx, sy, turn, att }: shaped and eased like the plane's stick, fine
  // near the centre, and changes of agility (boosting) are eased too, so nothing ever jolts.
  function fly(q, species, ix, iy, turn, speed, dt) {
    var R = P.flyers[species], n = Math.max(1, Math.ceil(dt * 30 - 1e-9)), h = dt / n, k = 1 - Math.exp(-P.stick * h), e = 1 - Math.exp(-4 * h), i, y;
    for (i = 0; i < n; i++) {
      q.sx += (ix * (0.25 + 0.75 * Math.abs(ix)) - q.sx) * k;
      q.sy += (iy * (0.25 + 0.75 * Math.abs(iy)) - q.sy) * k;
      q.turn += (turn - q.turn) * e;
      y = q.sy;                                              // the nose eases into its steepest angle instead of stopping dead
      if (y * q.att.pitch > 0) y *= clamp((R.maxPitch - Math.abs(q.att.pitch)) / 0.3, 0, 1);
      BS.Flight.attitude(q.att, q.sx, y, h, q.turn, R, R.turn * q.turn / Math.max(30, speed), false, 0);
    }
  }

  // Skims the ground instead of digging into it: close to it the nose can only point down so far.
  function pull(f, at, dt) {
    var low = -clamp((f.y - groundAt(f.x, f.z) - P.clear) / 45, 0, 1.5);
    if (at.pitch < low) at.pitch += (low - at.pitch) * (1 - Math.exp(-7 * dt));
  }

  // A friend's phone: the pilot's device flies the flock, so its answer to the thumb is a moment late. The player's own
  // flock therefore turns its nose straight away here, by the same rules, and is nudged to match what comes back.
  // Its position is always the pilot's version, so aiming at the plane stays true.
  var LAGS = 14, LAG_STEP = 0.05, HIST = 64;                 // delays tried (seconds apart), and frames remembered
  function newOwn(w) {
    var q = { sx: 0, sy: 0, turn: 1, t: 0, n: 0, oy: 0, op: 0, or: 0, ey: 0, ep: 0, er: 0, score: [], h: [],
      att: { roll: w.roll || 0, pitch: w.pit, yaw: w.yaw, rollVel: 0, pitchVel: 0, stall: 0, rolling: 0 } }, i;
    for (i = 0; i < LAGS; i++) q.score.push(0);
    for (i = 0; i < HIST; i++) q.h.push({ t: -1, y: 0, p: 0, r: 0 });
    return q;
  }
  function ownStep(q, w, f, o, stick, fresh, dt) {
    var at = q.att, i, j, b, best = null, h, e, ey, ep, er, k;
    if (fresh && q.n) {                                      // which moment of ours is this update about? the delay that fits best over time
      for (i = 0; i < LAGS; i++) {
        h = null;
        for (j = q.n - 1; j >= 0 && j > q.n - HIST; j--) { b = q.h[j % HIST]; h = b; if (b.t <= q.t - i * LAG_STEP) break; }
        ey = wrapPi(w.yaw - h.y - q.oy); ep = w.pit - h.p - q.op; er = wrapPi(w.roll - h.r - q.or);
        q.score[i] = e = q.score[i] * 0.96 + ey * ey + ep * ep + er * er * 0.25;
        if (!best || e < best) { best = e || 1e-12; q.ey = ey; q.ep = ep; q.er = er; }
      }
    }
    fly(q, o.species, unit(stick.x), unit(stick.y), (o.species === 0 && o.abilityT > 0 ? P.frenzyTurn : 1) * (f.state === 'dive' ? P.boostTurn : 1), w.sp, dt);
    pull(f, at, dt);
    q.t += dt;
    k = 1 - Math.exp(-(Math.abs(q.ey) + Math.abs(q.ep) > 0.6 ? 8 : 3) * dt);
    e = q.ey * k; at.yaw += e; q.oy += e; q.ey -= e;
    e = q.ep * k; at.pitch += e; q.op += e; q.ep -= e;
    e = q.er * k; at.roll = wrapPi(at.roll + e); q.or += e; q.er -= e;
    h = q.h[q.n++ % HIST]; h.t = q.t; h.y = at.yaw - q.oy; h.p = at.pitch - q.op; h.r = at.roll - q.or;
    b = Math.cos(at.pitch);
    f.dx = Math.sin(at.yaw) * b; f.dy = Math.sin(at.pitch); f.dz = -Math.cos(at.yaw) * b;
    o.roll = at.roll;
  }

  function updatePlayer(f, dt, t, s, active, pvx, pvy, pvz) {
    var pl = f.pl, o = pl.info, inp = playerInputs[f.index];
    var ix = unit(inp.x), iy = unit(inp.y), boost = !!inp.boost, abil = !!inp.ability, go = !!inp.go, reform = !!inp.reform;
    var fast, turn, at = pl.att, relx, rely, relz, dist, d2, r, along, sp = 0, yaw, pit, cp, g, rw, k;
    inp.ability = false; inp.go = false; inp.reform = false;

    rw = BS.World && BS.World.runway;
    o.block = active ? '' : (rw && s.z < rw.zStart + 1000 ? 'airport' : 'takeoff');
    if (o.abilityT > 0) o.abilityT = Math.max(0, o.abilityT - dt);
    if (o.jam > 0) o.jam = Math.max(0, o.jam - dt);
    if (f.state !== 'dive' && f.state !== 'approach') o.boost = Math.min(1, o.boost + dt / P.boostRefill);
    if (active) o.fury = Math.min(1, o.fury + P.furyRate * dt);
    if (o.birds < o.birdsMax) {
      pl.grow += dt;
      if (pl.grow >= P.regrow) { pl.grow = 0; o.birds++; showBirds(f, o.birds); }
    }

    if (o.phase === 'down') {
      o.timer = Math.max(0, o.timer - dt);
      if (o.timer <= 0) {
        o.phase = 'pick';
        hide(f, 'waiting', 0);
      }
    }
    if (o.phase === 'pick' || o.phase === 'down') {
      if (go) o.queued = true;                               // pressed early: remembered
      if (o.block === 'airport') o.queued = false;
    }
    if (o.phase === 'pick') {
      spotFor(s, inp.pickX, inp.pickY, f, inp.pickH);
      face(f, s);
      o.timer = active ? Math.max(0, P.safeStart - t) : 0;
      if (o.queued && active && o.timer <= 0) {
        o.queued = false; o.phase = 'fly'; o.why = ''; o.timer = 0;
        pl.near = false; pl.passed = false;
        pl.sx = 0; pl.sy = 0; pl.turn = 1;
        pl.att.roll = pl.att.rollVel = pl.att.pitchVel = 0;
        f.speed = P.flyers[o.species].speed;
        appear(f);
      } else {
        copyInfo(f, o);
        return;
      }
    }
    if (f.state === 'hit' || f.state === 'waiting') return;

    f.age += dt;
    relx = f.x - s.x; rely = f.y - s.y; relz = f.z - s.z;

    if (f.state === 'approach' || f.state === 'dive') {
      if (!active) {
        startLeaving(f);
        down(f, o.block, 3);
      } else {
        if (reform) {                                        // the player's call: break off and pick a new spot
          startMissed(f, relx * Math.cos(s.yaw) + relz * Math.sin(s.yaw));
          down(f, 'reform', P.waitReform);
        }
        if (abil) useAbility(f, s);
        // hold to boost: much faster than the plane, but the flock turns less. The meter refills when let go.
        if (!boost) pl.spent = false;                        // run dry: let go before the next one
        if (f.state === 'approach' && boost && !pl.spent && !reform && o.boost >= P.boostMin) { f.state = 'dive'; o.phase = 'dive'; }
        else if (f.state === 'dive' && (!boost || o.boost <= 0)) { pl.spent = boost; f.state = 'approach'; o.phase = 'fly'; }
        fast = o.species === 0 && o.abilityT > 0;
        turn = fast ? P.frenzyTurn : 1;
        if (f.state === 'approach' || f.state === 'dive') {
          k = f.state === 'dive';
          o.boost = clamp(o.boost + (k ? -dt / P.boostTime : dt / P.boostRefill), 0, 1);
          sp = k ? P.flyers[o.species].dive : P.flyers[o.species].speed;
          r = Math.sqrt((f.x - s.x) * (f.x - s.x) + (f.y - s.y) * (f.y - s.y) + (f.z - s.z) * (f.z - s.z));
          along = f.dx * pvx + f.dy * pvy + f.dz * pvz > 0;    // flying the plane's way: chasing it, not meeting it
          // however fast the plane is, a flock chasing it can keep up, and a boost gains on it
          if (along && r < P.keepUp) sp = Math.max(sp, (s.speed || 0) + (k ? P.gain : P.pace));
          sp *= (fast ? P.frenzySpeed : 1) * (1 - P.climbCost * f.dy) * api.slow;
          // ease off close to the plane, so there is time to line up the last part. Coming up from behind, do not rush past
          // it: match its speed and close in steadily. This only ever changes the speed, never where the flock points.
          if (along) { if (r < P.trail) sp = Math.min(sp, (s.speed || 0) + P.trailBy * (k ? 1.5 : 0.5) * (0.6 + r / P.trail)); }
          else sp *= 1 - P.slowBy * clamp((P.slowFrom - r) / (P.slowFrom - P.slowTo), 0, 1);
          if (k) turn *= P.boostTurn;
          at.yaw = Math.atan2(f.dx, -f.dz); at.pitch = Math.asin(clamp(f.dy, -1, 1));
          fly(pl, o.species, ix, iy, turn, f.speed, dt);
          pull(f, at, dt);
          yaw = at.yaw; pit = at.pitch;
          cp = Math.cos(pit);
          f.dx = Math.sin(yaw) * cp; f.dy = Math.sin(pit); f.dz = -Math.cos(yaw) * cp;
        }
        if (sp) f.speed += (sp - f.speed) * (1 - Math.exp(-3 * dt));
      }
    }
    if (f.state !== 'approach' && f.state !== 'dive') at.roll *= Math.exp(-3 * dt);
    if (f.state === 'missed') {
      steer(f, Math.cos(s.yaw) * f.side * 0.86, 0.5, Math.sin(s.yaw) * f.side * 0.86, PEEL_TURN * dt);
    } else if (f.state === 'leaving') {
      steer(f, f.side * Math.cos(s.yaw) * 0.7, 0.7, f.side * Math.sin(s.yaw) * 0.7, PEEL_TURN * dt);
    } else if (f.state === 'scattered') {
      f.timer = Math.max(0, f.timer - dt);
      f.spread += (2.2 - f.spread) * Math.min(1, 2 * dt);
    }

    f.x += f.dx * f.speed * dt;
    f.y += f.dy * f.speed * dt * (f.dy > 0 ? clamp((P.ceiling - f.y) / 50, 0, 1) : 1);      // the climb fades out near the ceiling
    f.z += f.dz * f.speed * dt;
    g = groundAt(f.x, f.z);
    if (f.y < g + P.clear) f.y += Math.max(g + 2 - f.y, (g + P.clear - f.y) * Math.min(1, 6 * dt));
    if (f.y > P.ceiling) f.y = P.ceiling;

    relx = f.x - s.x; rely = f.y - s.y; relz = f.z - s.z;
    dist = Math.sqrt(relx * relx + rely * rely + relz * relz);

    if (f.state === 'approach' || f.state === 'dive') {
      d2 = sweep(f, relx, rely, relz);
      r = Math.max(P.minReach * api.small, cfg('hitRadius', 9) * P.reach) * (0.8 + 0.2 * o.birds / o.birdsMax);
      if (o.species === 2 && o.abilityT > 0) r *= P.heavyReach;
      if (s.decoy) d2 = Infinity;                            // the plane is hidden: nothing there to hit
      if (d2 <= r * r) {
        strike(f, true, o.species === 2 && o.abilityT > 0);
        fxFeathers(f.x, f.y, f.z, pvx * 0.55, pvy * 0.55, pvz * 0.55, f.index);
        o.fury = Math.min(1, o.fury + P.furyHit);
        o.birds = Math.max(Math.min(P.minBirds, o.birdsMax), o.birds - P.hitLoss);
        pl.grow = 0;
        showBirds(f, o.birds);
        hide(f, 'hit', P.waitHit);
        down(f, 'hit', P.waitHit);
        copyInfo(f, o);
        return;
      }
      if (d2 <= P.nearDist * P.nearDist) pl.near = true;
      along = (relx * pvx + rely * pvy + relz * pvz) / (s.speed || 1);
      if (along > 0 && pl.passed) { pl.passed = false; pl.near = false; o.why = ''; }     // the plane came round again
      if (along < -P.past && !pl.passed) {                   // gone past: fly on until the player re-forms
        pl.passed = true;
        if (pl.near) {
          o.fury = Math.min(1, o.fury + P.furyNear);
          if (events.length < 16) events.push({ type: 'near', flock: f.index });
        }
        o.why = pl.near ? 'near' : 'miss';                   // while still flying: the last pass went by
      }
    }
    copyInfo(f, o);
    pose(f, dt, dist);
  }

  function turnBy(f, a, b) {
    var yaw = Math.atan2(f.dx, -f.dz) + a, pit = clamp(Math.asin(clamp(f.dy, -1, 1)) + b, -1.2, 1.2), c = Math.cos(pit);
    f.dx = Math.sin(yaw) * c; f.dy = Math.sin(pit); f.dz = -Math.cos(yaw) * c;
  }

  function copyInfo(f, o) {
    o.x = f.x; o.y = f.y; o.z = f.z; o.dx = f.dx; o.dy = f.dy; o.dz = f.dz;
    o.speed = o.phase === 'pick' ? 0 : f.speed;
    if (f.pl && o === f.pl.info) o.roll = f.pl.att.roll;       // on a friend's phone the roll comes over the network
  }

  function takeEvents() { return events.length ? events.splice(0, events.length) : []; }
  function takeEvent() { return events.length ? events.shift().type : null; }

  // What the computer pilot can see coming. Entries and the array are reused.
  var threatPool = [], threatList = [];
  function threats(s) {
    var i, f, e, dx, dy, dz, hx, hz;
    threatList.length = 0;
    if (!s) return threatList;
    hx = Math.sin(s.yaw); hz = -Math.cos(s.yaw);
    for (i = 0; i < flocks.length; i++) {
      f = flocks[i];
      if (f.state !== 'approach' && f.state !== 'dive') continue;
      dx = f.x - s.x; dy = f.y - s.y; dz = f.z - s.z;
      e = threatPool[threatList.length];
      if (!e) { e = { ahead: 0, side: 0, dist: 0, diving: false, y: 0, flock: 0 }; threatPool.push(e); }
      e.ahead = dx * hx + dz * hz;
      if (e.ahead < -20) continue;
      e.side = dx * -hz + dz * hx;
      e.dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      e.diving = f.state === 'dive'; e.y = f.y; e.flock = i;
      threatList.push(e);
    }
    return threatList;
  }

  // =====================================================================================
  // Co-op: the pilot's device sends snapshot(), the others draw it with applySnapshot().
  // One row per flock: [state, x, y, z, yaw, pitch, speed, birds] and, for a flock steered by
  // a person, also [phase, timer, fury, ability, jam, boost, why, block, queued].
  // =====================================================================================
  var STATES = ['waiting', 'approach', 'dive', 'hit', 'missed', 'scattered', 'leaving'];
  var PHASES = ['pick', 'fly', 'dive', 'down'];
  var WHYS = ['', 'hit', 'near', 'miss', 'scatter', 'lost', 'airport', 'takeoff', 'reform'];
  var BLOCKS = ['', 'takeoff', 'airport'];

  function r1(v) { return Math.round(v * 10) / 10; }
  function r2(v) { return Math.round(v * 100) / 100; }

  function snapshot() {
    var out = [], i, f, o, row;
    for (i = 0; i < flocks.length; i++) {
      f = flocks[i];
      if (!f.pl && (f.state === 'waiting' || f.state === 'hit')) {
        out.push([STATES.indexOf(f.state), r1(f.x), r1(f.y), r1(f.z)]);
        continue;
      }
      row = [STATES.indexOf(f.state), r1(f.x), r1(f.y), r1(f.z), r2(Math.atan2(f.dx, -f.dz)),
        r2(Math.asin(clamp(f.dy, -1, 1))), Math.round(f.pl ? f.speed : f.speed * api.slow), f.bodies.count];
      if (f.pl) {
        o = f.pl.info;
        row.push(PHASES.indexOf(o.phase), r1(o.timer), r2(o.fury), r1(o.abilityT), r1(o.jam), r2(o.boost),
          Math.max(0, WHYS.indexOf(o.why)), BLOCKS.indexOf(o.block), o.queued ? 1 : 0, r3(o.roll));
        row[4] = r3(Math.atan2(f.dx, -f.dz)); row[5] = r3(Math.asin(clamp(f.dy, -1, 1)));   // finer, for the player's own camera
      }
      out.push(row);
    }
    return out;
  }

  // Anything from the network is untrusted: numbers only, inside sane limits.
  function wrapPi(a) { return Math.atan2(Math.sin(a), Math.cos(a)); }
  function r3(v) { return Math.round(v * 1000) / 1000; }
  function num(v, a, b) { return typeof v === 'number' && v === v ? clamp(v, a, b) : (a > 0 ? a : b < 0 ? b : 0); }

  function applySnapshot(snap, dt, plane) {
    var i, f, row, s, st, w, fresh, dx, dy, dz, dist, k, cp, jam = 0, last, o;
    if (!(dt > 0)) dt = 0.001;
    if (dt > 0.1) dt = 0.1;
    if (!snap || !snap.length) return;
    s = plane || (BS.Game && BS.Game.state) || null;
    for (i = 0; i < flocks.length; i++) {
      f = flocks[i]; row = snap[i]; fresh = false;
      if (!row || typeof row.length !== 'number') { if (f.group.visible) hide(f, 'waiting', 0); delete players[i]; continue; }
      w = f.net;
      if (!w) w = f.net = { row: null, st: '', x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: -1, sp: 0, age: 0, birds: f.birds.length, info: null };
      if (row !== w.row) {                                   // a new object: does it say anything new?
        last = w.row; fresh = !last || last.length !== row.length;
        for (k = 0; !fresh && k < row.length; k++) if (row[k] !== last[k]) fresh = true;
        w.row = row;
        if (fresh) {
          w.age = 0;
          w.x = num(row[1], -5000, 5000); w.y = num(row[2], -100, 2000); w.z = num(row[3], -12000, 5000);
          k = num(row[4], -7, 7); cp = num(row[5], -1.57, 1.57);
          // how fast it is turning, to carry the turn on until the next update
          if (last && w.gap > 0.01 && w.gap < 0.4) { w.ry += (clamp(wrapPi(k - w.yaw) / w.gap, -2, 2) - w.ry) * 0.35; w.rp += (clamp((cp - w.pit) / w.gap, -2, 2) - w.rp) * 0.35; }
          else w.ry = w.rp = 0;
          w.yaw = k; w.pit = cp; w.gap = 0;
          w.dx = Math.sin(k) * Math.cos(cp); w.dy = Math.sin(cp); w.dz = -Math.cos(k) * Math.cos(cp);
          w.sp = num(row[6], 0, 200);
          w.birds = row.length > 7 ? Math.round(num(row[7], 1, f.birds.length)) : f.birds.length;
          st = STATES[num(row[0], 0, STATES.length - 1)] || 'waiting';
          if (st !== w.st) changeState(f, w, st, s);
          if (f.bodies.count !== w.birds) showBirds(f, w.birds);
          readInfo(f, w, row);
        }
      }
      w.age += dt; w.gap += dt;
      o = w.info;
      if (o) {                                               // keep the player's timers running between snapshots
        if (o.phase === 'down' || o.phase === 'dive') o.timer = Math.max(0, o.timer - dt);
        o.jam = Math.max(0, o.jam - dt); o.abilityT = Math.max(0, o.abilityT - dt);
        jam = Math.max(jam, o.jam);
      }
      if (f.group.visible) {
        f.age += dt;
        if (w.age < 1) {                                     // dead reckoning, for up to a second of silence
          f.x += w.dx * w.sp * dt; f.y += w.dy * w.sp * dt; f.z += w.dz * w.sp * dt;
        }
        k = Math.min(w.age, 1) * w.sp;
        dx = w.x + w.dx * k - f.x; dy = w.y + w.dy * k - f.y; dz = w.z + w.dz * k - f.z;
        if (dx * dx + dy * dy + dz * dz > 120 * 120) k = 1; else k = 1 - Math.exp(-9 * dt);
        f.x += dx * k; f.y += dy * k; f.z += dz * k;
        st = o && (f.state === 'approach' || f.state === 'dive');
        if (!st || w.age > 1) w.own = null;
        if (st && i === api.viewFlock && w.age <= 1 && BS.BirdUI && BS.BirdUI.stick) {
          if (!w.own) w.own = newOwn(w);
          ownStep(w.own, w, f, o, BS.BirdUI.stick, fresh, dt);
        } else if (st) {   // steered by a person: glide between updates, no steps
          k = Math.min(w.age, 0.12); last = 1 - Math.exp(-12 * dt);
          cp = Math.atan2(f.dx, -f.dz); cp += wrapPi(w.yaw + w.ry * k - cp) * last;
          k = clamp(w.pit + w.rp * k, -1.5, 1.5); fresh = Math.asin(clamp(f.dy, -1, 1)); fresh += (k - fresh) * last;
          f.dx = Math.sin(cp) * Math.cos(fresh); f.dy = Math.sin(fresh); f.dz = -Math.cos(cp) * Math.cos(fresh);
          o.roll = wrapPi(o.roll + wrapPi(w.roll - o.roll) * last);
        } else { steer(f, w.dx, w.dy, w.dz, 3.5 * dt); if (o) o.roll *= Math.exp(-3 * dt); }
        f.speed = w.sp;
        if (f.state === 'scattered') { f.timer = Math.max(0, f.timer - dt); f.spread += (2.2 - f.spread) * Math.min(1, 2 * dt); }
        dist = 400;
        if (s) { dx = f.x - s.x; dy = f.y - s.y; dz = f.z - s.z; dist = Math.sqrt(dx * dx + dy * dy + dz * dz); }
        pose(f, dt, dist);
      }
      if (o) {
        if (o.phase === 'pick' || !f.group.visible) { f.x = w.x; f.y = w.y; f.z = w.z; f.dx = w.dx; f.dy = w.dy; f.dz = w.dz; }
        copyInfo(f, o);
      }
    }
    api.jamT = jam;
  }

  function changeState(f, w, st, s) {
    var was = w.st, air = st !== 'waiting' && st !== 'hit';
    w.st = st;
    if (!air) {
      if (st === 'hit' && was && was !== 'waiting') fxFeathers(w.x, w.y, w.z, w.dx * 10, w.dy * 10, w.dz * 10, f.index);
      hide(f, st, 0);
      return;
    }
    if (!f.group.visible) { f.x = w.x; f.y = w.y; f.z = w.z; f.dx = w.dx; f.dy = w.dy; f.dz = w.dz; appear(f); }
    if (st === 'scattered') { startScatter(f, s || w); f.dx = w.dx; f.dy = w.dy; f.dz = w.dz; }
    f.state = st;
    f.halo.visible = st === 'approach' || st === 'dive';
  }

  function readInfo(f, w, row) {
    var o;
    if (row.length < 17) { w.info = null; if (!f.pl) delete players[f.index]; return; }
    o = w.info || (w.info = newInfo(f));
    players[f.index] = o;
    o.phase = PHASES[num(row[8], 0, 3)] || 'pick';
    o.timer = num(row[9], 0, 30); o.fury = num(row[10], 0, 1); o.abilityT = num(row[11], 0, 30);
    o.jam = num(row[12], 0, 10); o.boost = num(row[13], 0, 1);
    o.why = WHYS[num(row[14], 0, WHYS.length - 1)] || ''; o.block = BLOCKS[num(row[15], 0, 2)] || '';
    o.queued = row[16] === 1; w.roll = num(row[17], -3.2, 3.2);
    o.birds = w.birds;
  }

  function horn(s) {
    var i, f, dx, dy, dz, r = cfg('hornRadius', 260), count = 0;
    if (!s) return 0;
    for (i = 0; i < flocks.length; i++) {
      f = flocks[i];
      if (f.state !== 'approach' && f.state !== 'dive') continue;
      dx = f.x - s.x; dy = f.y - s.y; dz = f.z - s.z;
      if (dx * dx + dy * dy + dz * dz <= r * r) {
        startScatter(f, s);
        if (f.pl) down(f, 'scatter', P.waitScatter);
        count++;
      }
    }
    return count;
  }

  function nearest(s) {
    var i, f, dx, dy, dz, d2, best = Infinity;
    if (!s) return Infinity;
    for (i = 0; i < flocks.length; i++) {
      f = flocks[i];
      if (f.state !== 'approach' && f.state !== 'dive') continue;
      dx = f.x - s.x; dy = f.y - s.y; dz = f.z - s.z;
      d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < best) best = d2;
    }
    return best === Infinity ? Infinity : Math.sqrt(best);
  }

  api.init = init;
  api.reset = reset;
  api.update = update;
  api.horn = horn;
  api.nearest = nearest;
  api.flocks = flocks;               // read-only peek for debugging or a radar: {state,x,y,z,...}
  // flocks steered by people
  api.setPlayers = setPlayers;
  api.setPlayer = setPlayer;
  api.players = players;
  api.computer = true;           // false: flocks nobody steers stay away
  api.playerInputs = playerInputs;
  Object.defineProperty(api, 'player', { enumerable: true, get: firstPlayer });
  Object.defineProperty(api, 'playerInput', { enumerable: true, get: function () { return playerList.length ? playerInputs[playerList[0]] : null; } });
  api.jamT = 0;
  api.takeEvent = takeEvent;
  api.takeEvents = takeEvents;
  api.threats = threats;
  api.spotFor = spotFor;             // (plane, pickX, pickY, out) -> out {x,y,z}
  api.slow = 1;                      // below 1 while the pilot's Slow birds ability is on
  api.small = 1;                     // below 1 while the plane is shrunk: lowers the smallest strike radius too
  api.viewFlock = -1;                // the flock this screen follows: drawn without a marker ring
  api.dials = P;
  // co-op
  api.snapshot = snapshot;
  api.applySnapshot = applySnapshot;
  BS.Birds = api;
})();
