// Bird Strike concept: the computer pilot used in "Play as birds".
// It flies the course like a decent human: takes off, aims for the rings, goes under the bridge,
// follows the valley and lands. It tries to dodge flocks it can see, but reacts late and
// sometimes not at all, so a well-placed ambush works.
window.BS = window.BS || {};
(function () {
  'use strict';
  var route = [], wi = 0, dodgeT = 0, dodgeDir = 0, dodgeUp = 0, seenT = 0, ignoreT = 0;
  var REACT = 0.45, DODGE_CHANCE = 0.7;         // seconds to notice a flock, and how often it bothers
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  function buildRoute() {
    var W = BS.World, rw = W.runway, i, z;
    route = [];
    for (i = 0; i < W.rings.length; i++) route.push([W.rings[i].x, W.rings[i].y, W.rings[i].z]);
    if (W.route) { for (i = 0; i < W.route.length; i++) route.push(W.route[i]); }
    else {
      if (W.bridge) route.push([0, 40, W.bridge.z]);
      for (z = -3500; z >= -5200; z -= 150) route.push([160 * Math.sin(((z + 3400) / 1800) * 2 * Math.PI), 95, z]);
    }
    var cx = (rw.x0 + rw.x1) / 2;
    route.push([cx, rw.y + 60, rw.zStart + 450], [cx, rw.y + 24, rw.zStart + 150], [cx, rw.y + 4, rw.zStart - 80], [cx, rw.y + 2.2, rw.zStart - 300]);
    route.sort(function (a, b) { return b[2] - a[2]; });
  }

  function reset() { buildRoute(); wi = 0; dodgeT = 0; seenT = 0; ignoreT = 0; }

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
    var w = route[wi], dx = w[0] - s.x, dy = w[1] - s.y, dz = w[2] - s.z, dist = Math.hypot(dx, dz);
    var ye = Math.atan2(dx, -dz) - s.yaw; ye = Math.atan2(Math.sin(ye), Math.cos(ye));
    var rollT = clamp(ye * 2.5, -0.9, 0.9), pitchT = clamp(Math.atan2(dy, dist) * 1.6, -0.45, 0.45);
    var fin = s.z < W.runway.zStart + 600, thr = fin ? (s.speed > C.maxLandSpeed - 14 ? 0.05 : 0.45) : 0.75;

    // look for a flock about to arrive and jink away from it
    if (ignoreT > 0) ignoreT -= dt;
    if (dodgeT > 0) dodgeT -= dt;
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
