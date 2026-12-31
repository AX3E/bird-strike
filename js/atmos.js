// Bird Strike concept: air and wind effects (visual and sound only, no effect on the flight model).
//   wind streaks at speed, wingtip vapour trails, sea spray, tyre smoke and dust, wind noise.
window.BS = window.BS || {};
(function () {
  'use strict';
  var STREAKS = 70, TRAIL = 44, PUFFS = 36;
  var TIP_X = 8.0, TIP_Y = 0.35, TIP_Z = 0.6;       // wingtip position in the plane's own space
  var scene = null, streakGeo, streakPos, streakMat, sx, sy, sz;
  var trails = [], trailMat, trailTimer = 0;
  var puffs = [], puffNext = 0, sprayTimer = 0, dustTimer = 0;
  var wind = null, windOn = false;
  var tmp = null, tmp2 = null;

  function init(sc) {
    scene = sc; tmp = new THREE.Vector3(); tmp2 = new THREE.Vector3();
    // --- wind streaks: short bright lines fixed in the air that the plane rushes past
    streakPos = new Float32Array(STREAKS * 6);
    sx = new Float32Array(STREAKS); sy = new Float32Array(STREAKS); sz = new Float32Array(STREAKS);
    streakGeo = new THREE.BufferGeometry();
    streakGeo.setAttribute('position', new THREE.BufferAttribute(streakPos, 3));
    streakMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, fog: false });
    var lines = new THREE.LineSegments(streakGeo, streakMat);
    lines.frustumCulled = false; lines.renderOrder = 5; scene.add(lines);

    // --- wingtip vapour: two fading ribbons (additive, so black vertices are invisible)
    trailMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
    for (var k = 0; k < 2; k++) {
      var pos = new Float32Array(TRAIL * 2 * 3), col = new Float32Array(TRAIL * 2 * 3), idx = [];
      for (var i = 0; i < TRAIL - 1; i++) { var a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      var g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.setIndex(idx);
      var m = new THREE.Mesh(g, trailMat); m.frustumCulled = false; m.renderOrder = 4; scene.add(m);
      trails.push({ pos: pos, col: col, geo: g, live: false });
    }

    // --- puffs: pooled soft blobs for sea spray, tyre smoke and dust
    var pg = new THREE.IcosahedronGeometry(1, 1);
    for (var p = 0; p < PUFFS; p++) {
      var mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false });
      var mesh = new THREE.Mesh(pg, mat); mesh.visible = false; scene.add(mesh);
      puffs.push({ mesh: mesh, mat: mat, life: 0, max: 1, vx: 0, vy: 0, vz: 0, grow: 1, size: 1, alpha: 0.6 });
    }
    reset();
  }

  function reset() {
    var i;
    for (i = 0; i < STREAKS; i++) sz[i] = 1e9;            // forces a respawn on the next update
    for (i = 0; i < trails.length; i++) { trails[i].live = false; trails[i].col.fill(0); trails[i].geo.attributes.color.needsUpdate = true; }
    for (i = 0; i < puffs.length; i++) { puffs[i].life = 0; puffs[i].mesh.visible = false; }
    if (streakMat) streakMat.opacity = 0;
  }

  function puff(x, y, z, color, size, life, vx, vy, vz, alpha) {
    var p = puffs[puffNext]; puffNext = (puffNext + 1) % PUFFS;
    p.mesh.position.set(x, y, z); p.mat.color.setHex(color); p.size = size; p.max = p.life = life;
    p.vx = vx || 0; p.vy = vy || 0; p.vz = vz || 0; p.grow = 1.8; p.alpha = alpha || 0.6;
    p.mesh.scale.setScalar(size * 0.4); p.mat.opacity = p.alpha; p.mesh.visible = true;
  }

  // forward / right / up of the plane from its angles (same convention as BS.Flight)
  var fx, fy, fz, rx, ry, rz, ux, uy, uz;
  function basis(s) {
    var cy = Math.cos(s.yaw), syw = Math.sin(s.yaw), cp = Math.cos(s.pitch), sp = Math.sin(s.pitch);
    var cr = Math.cos(s.roll), sr = Math.sin(s.roll);
    fx = syw * cp; fy = sp; fz = -cy * cp;
    var r0x = cy, r0z = syw;                               // level right
    var u0x = -syw * sp, u0y = cp, u0z = cy * sp;          // up before roll
    rx = r0x * cr - u0x * sr; ry = -u0y * sr; rz = r0z * cr - u0z * sr;   // right wing drops with +roll
    ux = u0x * cr + r0x * sr; uy = u0y * cr; uz = u0z * cr + r0z * sr;
  }

  function update(dt, s, flying, onGround) {
    if (!scene) return;
    basis(s);
    var i, speed = s.speed;

    // wind streaks
    var want = flying ? Math.max(0, Math.min(1, (speed - 52) / 40)) * 0.5 : 0;
    streakMat.opacity += (want - streakMat.opacity) * Math.min(1, dt * 4);
    if (streakMat.opacity > 0.01) {
      var len = 2 + speed * 0.11;
      for (i = 0; i < STREAKS; i++) {
        var dx = sx[i] - s.x, dy = sy[i] - s.y, dz = sz[i] - s.z;
        var along = dx * fx + dy * fy + dz * fz;
        if (along < -45 || along > 260 || dx * dx + dy * dy + dz * dz > 80000) {
          var a = 90 + Math.random() * 150, side = (Math.random() - 0.5) * 110, up = (Math.random() - 0.4) * 60;
          if (Math.abs(side) < 9 && Math.abs(up) < 7) side += side < 0 ? -12 : 12;   // keep the plane itself clear
          sx[i] = s.x + fx * a + rx * side + ux * up;
          sy[i] = s.y + fy * a + ry * side + uy * up;
          sz[i] = s.z + fz * a + rz * side + uz * up;
        }
        var o = i * 6;
        streakPos[o] = sx[i]; streakPos[o + 1] = sy[i]; streakPos[o + 2] = sz[i];
        streakPos[o + 3] = sx[i] + fx * len; streakPos[o + 4] = sy[i] + fy * len; streakPos[o + 5] = sz[i] + fz * len;
      }
      streakGeo.attributes.position.needsUpdate = true;
    }

    // wingtip vapour: stronger the harder you bank or pull
    var g = flying && !onGround ? Math.max(0, Math.min(1, (Math.abs(Math.sin(s.roll)) - 0.3) * 1.5 + Math.max(0, Math.min(0.6, -1.5 * Math.cos(s.roll))) + Math.abs(s.pitchVel || 0) * 1.4)) : 0;
    g *= Math.max(0, Math.min(1, (speed - 40) / 25));
    trailTimer -= dt;
    var step = trailTimer <= 0; if (step) trailTimer = 0.03;
    var fade = Math.exp(-dt * 1.6);
    for (var k = 0; k < 2; k++) {
      var T = trails[k], sgn = k === 0 ? -1 : 1, P = T.pos, Cc = T.col;
      var tx = s.x + rx * TIP_X * sgn + ux * TIP_Y - fx * TIP_Z;
      var ty = s.y + ry * TIP_X * sgn + uy * TIP_Y - fy * TIP_Z;
      var tz = s.z + rz * TIP_X * sgn + uz * TIP_Y - fz * TIP_Z;
      if (!T.live) { for (i = 0; i < TRAIL * 2; i++) { P[i * 3] = tx; P[i * 3 + 1] = ty; P[i * 3 + 2] = tz; } T.live = true; }
      for (i = 0; i < Cc.length; i++) Cc[i] *= fade;
      if (step) { P.copyWithin(6, 0, (TRAIL - 1) * 6); Cc.copyWithin(6, 0, (TRAIL - 1) * 6); }
      var w = 0.22;                                           // ribbon half width along the wing
      P[0] = tx - rx * w * sgn; P[1] = ty - ry * w * sgn; P[2] = tz - rz * w * sgn;
      P[3] = tx + rx * w * sgn; P[4] = ty + ry * w * sgn; P[5] = tz + rz * w * sgn;
      var c = g * 0.4; Cc[0] = Cc[1] = Cc[2] = Cc[3] = Cc[4] = Cc[5] = c;
      T.geo.attributes.position.needsUpdate = true; T.geo.attributes.color.needsUpdate = true;
    }

    // sea spray when skimming the water
    var ground = BS.World ? BS.World.heightAt(s.x, s.z) : 0;
    sprayTimer -= dt;
    if (flying && !onGround && ground <= 0 && s.y < 24 && sprayTimer <= 0) {
      sprayTimer = 0.035;
      var near = 1 - s.y / 24;
      for (var q = -1; q <= 1; q += 2) {
        puff(s.x + rx * 4 * q - fx * 6, 0.5, s.z + rz * 4 * q - fz * 6, 0xf4fbff, 2.2 + near * 3,
          0.9, rx * 5 * q + fx * speed * 0.15, 5 + near * 6, rz * 5 * q + fz * speed * 0.15, 0.55);
      }
    }
    // dust and tyre smoke while rolling out
    dustTimer -= dt;
    if (onGround && speed > 6 && dustTimer <= 0) {
      dustTimer = 0.06;
      puff(s.x - fx * 3, s.y - 1.8, s.z - fz * 3, 0xd9d4c8, 1.6 + speed * 0.03, 1.1, (Math.random() - 0.5) * 3, 1.5, (Math.random() - 0.5) * 3, 0.4);
    }

    // puffs
    for (i = 0; i < PUFFS; i++) {
      var p = puffs[i]; if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) { p.mesh.visible = false; continue; }
      var t = 1 - p.life / p.max;
      p.mesh.position.x += p.vx * dt; p.mesh.position.y += p.vy * dt; p.mesh.position.z += p.vz * dt;
      p.vy -= 6 * dt * (p.vy > 0 ? 1 : 0.2); p.vx *= 1 - dt; p.vz *= 1 - dt;
      p.mesh.scale.setScalar(p.size * (0.4 + t * p.grow));
      p.mat.opacity = p.alpha * (1 - t) * (1 - t);
    }

    windSound(flying ? speed : 0, s.stall || 0);
  }

  // a burst of white tyre smoke at touchdown
  function touchdown(s) {
    basis(s);
    for (var i = 0; i < 8; i++) {
      var q = i % 2 ? 1 : -1;
      puff(s.x + rx * 3 * q - fx * (1 + i), s.y - 1.9, s.z + rz * 3 * q - fz * (1 + i), 0xeeeeee, 2 + Math.random() * 2, 1.2,
        (Math.random() - 0.5) * 4 - fx * 4, 2 + Math.random() * 2, (Math.random() - 0.5) * 4 - fz * 4, 0.6);
    }
  }

  // wind noise that rises with speed (shares the game's audio output)
  function windSound(speed, stall) {
    try {
      var A = BS.Audio; if (!A || !A.context) return;
      var ctx = A.context(), out = A.output(); if (!ctx || !out) return;
      if (!wind) {
        var len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0), b = 0;
        for (var i = 0; i < len; i++) { b = b * 0.97 + (Math.random() * 2 - 1) * 0.03; d[i] = b * 8; }
        var src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
        var f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 0.6;
        var gn = ctx.createGain(); gn.gain.value = 0;
        src.connect(f); f.connect(gn); gn.connect(out); src.start();
        wind = { f: f, g: gn };
      }
      var v = Math.max(0, Math.min(1, (speed - 30) / 70));
      wind.g.gain.setTargetAtTime(v * v * 0.5 + stall * 0.15, ctx.currentTime, 0.15);
      wind.f.frequency.setTargetAtTime(350 + v * 1300, ctx.currentTime, 0.2);
      windOn = v > 0;
    } catch (e) { /* sound is optional */ }
  }
  function silence() { try { if (wind) wind.g.gain.value = 0; } catch (e) {} }

  function setTip(x, y, z) { if (x) TIP_X = Math.abs(x); if (typeof y === 'number') TIP_Y = y; if (typeof z === 'number') TIP_Z = z; }
  BS.Atmos = { setTip: setTip, init: init, reset: reset, update: update, touchdown: touchdown, puff: puff, silence: silence };
})();
