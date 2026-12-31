// Bird Strike concept: the computer pilot used in "Play as birds".
// It flies the course like a decent human: takes off, aims for the rings, goes under the bridge,
// follows the valley and lands. It tries to dodge flocks it can see, but reacts late and
// sometimes not at all, so a well-placed ambush works.
window.BS = window.BS || {};
(function () {
  'use strict';
  var route = [], wi = 0, dodgeT = 0, dodgeDir = 0, dodgeUp = 0, seenT = 0, ignoreT = 0;
  var planT = 0, steer = 0, dodgeLook = 0;                     // look-ahead: how far (rad) to bend the course to stay clear
  var REACT = 0.9, DODGE_CHANCE = 0.3;         // seconds to notice a flock, and how often it bothers
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  function buildRoute() {
    var W = BS.World, rw = W.runway, i, z;
    route = [];
    for (i = 0; i < W.rings.length; i++) route.push([W.rings[i].x, W.rings[i].y, W.rings[i].z]);
    if (W.route) { for (i = 0; i < W.route.length; i++) route.push(W.route[i]); }
    else {
      if (W.bridge) route.push([0, 40, W.bridge.z]);
      for (z = -3500; z >= -5200; z -= 150) if (!nearRing(z)) route.push([160 * Math.sin(((z + 3400) / 1800) * 2 * Math.PI), 95, z]);
    }
    var cx = (rw.x0 + rw.x1) / 2;
    route.push([cx, rw.y + 60, rw.zStart + 450], [cx, rw.y + 24, rw.zStart + 150], [cx, rw.y + 4, rw.zStart - 80], [cx, rw.y + 2.2, rw.zStart - 300]);
    route.sort(function (a, b) { return b[2] - a[2]; });
  }

  function nearRing(z) { for (var i = 0, R = BS.World.rings; i < R.length; i++) if (Math.abs(R[i].z - z) < 130) return true; return false; }

  function reset() { buildRoute(); wi = 0; dodgeT = 0; seenT = 0; ignoreT = 0; planT = 0; steer = 0; }

  // How bad is it to turn onto this heading? Flies the turn in the head for the next few seconds and
  // adds up how close it comes to obstacles, bridge towers and rising ground. 0 = nothing in the way.
  var LOOK = 5.5, LOOK_DT = 0.5, ROOM = 34;
  function danger(s, heading, wy, wdist) {
    var W = BS.World, O = BS.Obstacles, B = W.bridge, x = s.x, y = s.y, z = s.z, yaw = s.yaw, bad = 0;
    var climb = clamp((wy - s.y) / Math.max(wdist, 60), -0.25, 0.2), maxTurn = 17 / Math.max(s.speed, 30);
    for (var t = LOOK_DT; t <= LOOK; t += LOOK_DT) {
      var d = Math.atan2(Math.sin(heading - yaw), Math.cos(heading - yaw)), m = maxTurn * LOOK_DT * (t < 1 ? 0.5 : 1);   // rolling in takes a moment
      yaw += clamp(d, -m, m);
      x += (Math.sin(yaw) * s.speed + s.shoveX * Math.exp(-2.5 * t)) * LOOK_DT; z -= Math.cos(yaw) * s.speed * LOOK_DT;
      if (t * s.speed < wdist) y += climb * s.speed * LOOK_DT;
      var near = O && O.clearance ? O.clearance(x, y, z) : 200;
      if (B && Math.abs(z - B.z) < 40) near = Math.min(near, Math.abs(Math.abs(x) - B.towerX) - B.towerHalf);
      near = Math.min(near, (y - W.heightAt(x, z)) * 1.6);                        // hillsides; low flat ground is fine
      if (near < ROOM) bad += (1 - near / ROOM) * (near < 14 ? 4 : 1) * (1.4 - t / LOOK);
    }
    return bad;
  }
  // Pick the smallest bend away from the wanted heading that keeps the way ahead clear.
  function plan(s, want, wy, wdist) {
    var best = danger(s, want, wy, wdist), pick = 0;
    if (best > 0) {
      for (var k = 1; k <= 7; k++) {
        for (var side = -1; side <= 1; side += 2) {
          var a = side * k * 0.12, c = danger(s, want + a, wy, wdist) + k * 0.12 + (a * steer < 0 ? 0.25 : 0);   // no dithering
          if (c < best) { best = c; pick = a; }
        }
      }
    }
    steer = pick;
  }

  // Returns the same shape as BS.Input.get(). jammed = true stops it dodging (galah screech).
  function get(s, mode, dt, jammed) {
    var C = BS.CFG, W = BS.World;
    if (!route.length) buildRoute();
    if (mode === 'takeoff') {
      var dep = W.depRunway, mid = dep ? (dep.x0 + dep.x1) / 2 : 0;
      var rot = (BS.PLANES && BS.Game && BS.PLANES[BS.Game.planeIndex] ? BS.PLANES[BS.Game.planeIndex].rotate : 48);
      return { x: clamp(-s.yaw * 3 - (s.x - mid) * 0.05, -1, 1), y: s.speed > rot ? 0.8 : 0, throttle: 1, horn: false };
    }
    while (wi < route.length - 1 && s.z < route[wi][2] + 25) wi++;
    // knocked well off line? Let this ring go and settle for the next, rather than wrench round among the obstacles
    while (wi < route.length - 5 && Math.abs(route[wi][0] - s.x) > 30 + 0.45 * (s.z - route[wi][2]) && s.z > W.bridge.z + 100 && route[wi + 1][2] > W.bridge.z - 1) wi++;
    var w = route[wi], dx = w[0] - s.x, dy = w[1] - s.y, dz = w[2] - s.z, dist = Math.hypot(dx, dz);
    var fin = s.z < W.runway.zStart + 600;
    planT -= dt;
    if (fin) steer = 0;
    else if (planT <= 0) { planT = 0.2; plan(s, Math.atan2(dx, -dz), w[1], dist); }
    var ye = Math.atan2(dx, -dz) + steer - s.yaw; ye = Math.atan2(Math.sin(ye), Math.cos(ye));
    var rollT = clamp(ye * 2.5, -0.9, 0.9), pitchT = clamp(Math.atan2(dy, dist) * 1.6, -0.45, 0.45);
    var thr = fin ? (s.speed > C.maxLandSpeed - 14 ? 0.05 : 0.45) : 0.75;

    if (!fin && Math.abs(ye) > 0.3) thr = s.speed > C.cruise * 0.92 ? 0.25 : 0.7;   // ease off for the tight turns

    // look for a flock about to arrive and jink away from it
    if (ignoreT > 0) ignoreT -= dt;
    if (dodgeT > 0) {
      dodgeT -= dt; dodgeLook -= dt;
      if (dodgeLook <= 0) { dodgeLook = 0.15; if (danger(s, s.yaw + dodgeDir * 0.35, s.y, 1) > 0.8) { dodgeT = 0; ignoreT = 0.8; planT = 0; } }   // a wall is worse than a bird
    }
    else if (!fin && !jammed && BS.Birds.threats) {
      var th = BS.Birds.threats(s), worst = null, i;
      for (i = 0; i < th.length; i++) {
        var t = th[i];
        if (t.ahead > 20 && t.ahead < 330 && Math.abs(t.side) < 75 && (t.diving || t.dist < 210)) { if (!worst || t.dist < worst.dist) worst = t; }
      }
      if (worst && ignoreT <= 0) {
        seenT += dt;
        if (seenT > REACT) {
          seenT = 0;
          if (Math.random() < DODGE_CHANCE) {
            dodgeT = 1.3; dodgeDir = worst.side >= 0 ? -1 : 1; dodgeUp = (worst.y > s.y) ? -1 : 1;
            // never jink into something solid: try the other way, or sit tight
            if (danger(s, s.yaw + dodgeDir * 0.45, s.y, 1) > 1) { dodgeDir = -dodgeDir; if (danger(s, s.yaw + dodgeDir * 0.45, s.y, 1) > 1) dodgeT = 0; }
          } else ignoreT = 1.6;                      // did not spot this one in time
        }
      } else seenT = 0;
    }
    if (dodgeT > 0) {
      rollT = dodgeDir * 0.95;
      var agl = s.y - Math.max(W.heightAt(s.x, s.z), 0);
      pitchT = clamp(dodgeUp * 0.22, agl < 45 ? 0.05 : -0.3, 0.3);
      thr = 0.9;
    }
    var roll = Math.atan2(Math.sin(s.roll), Math.cos(s.roll));
    return {
      x: clamp((rollT - roll) * 2.2, -1, 1),
      y: clamp((pitchT - s.pitch) * 4 + 0.25 * (1 - Math.cos(roll)), -1, 1),
      throttle: thr, horn: false
    };
  }

  BS.AutoPilot = { reset: reset, get: get };
})();
