// Bird Strike concept: cover. Flying through a cover cloud or under the bridge hides the plane
// from the birds for a moment. Clouds here are gameplay objects (separate from scenery clouds).
window.BS = window.BS || {};
(function () {
  'use strict';
  function cx(z) { return 160 * Math.sin(((z + 3400) / 1800) * 2 * Math.PI); }   // valley centreline
    // Big, thick cloud banks set well off the direct line: cover costs a real detour.
  var CLOUDS = [
    [440, 135, -480, 150], [-500, 145, -1020, 160], [420, 125, -1620, 150], [-580, 150, -2120, 160],
    [470, 135, -2620, 150], [-430, 150, -3080, 140], [cx(-4250), 345, -4250, 150], [430, 150, -5350, 140]
  ];

  var zones = [], mesh = null, mist = null, mistNow = 0, seed = 7;
  function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }

  function init(scene) {
    var base = new THREE.IcosahedronGeometry(1, 1);
    var src = base.attributes.position.array, out = [], m = new THREE.Matrix4(), v = new THREE.Vector3();
    var q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(), p = new THREE.Vector3();
    zones.length = 0;
    for (var i = 0; i < CLOUDS.length; i++) {
      var c = CLOUDS[i]; zones.push({ x: c[0], y: c[1], z: c[2], r: c[3] });
      for (var k = 0; k < 18; k++) {
        var a = rnd() * Math.PI * 2, d = k === 0 ? 0 : c[3] * (0.25 + rnd() * 0.6), r = c[3] * (k === 0 ? 0.66 : 0.3 + rnd() * 0.3);
        p.set(c[0] + Math.cos(a) * d, c[1] + (rnd() - 0.5) * c[3] * 0.4, c[2] + Math.sin(a) * d);
        e.set(rnd() * 3, rnd() * 3, 0); q.setFromEuler(e); sc.set(r, r * 0.68, r);
        m.compose(p, q, sc);
        for (var j = 0; j < src.length; j += 3) { v.set(src[j], src[j + 1], src[j + 2]).applyMatrix4(m); out.push(v.x, v.y, v.z); }
      }
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
    g.computeVertexNormals();
    var mat = new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0x9fb2c4, emissiveIntensity: 0.5, transparent: true, opacity: 0.97, depthWrite: true, side: THREE.FrontSide });
    mesh = new THREE.Mesh(g, mat); mesh.renderOrder = 3; scene.add(mesh);
    mist = document.createElement('div');
    mist.style.cssText = 'position:fixed;inset:0;pointer-events:none;opacity:0;background:radial-gradient(circle at 50% 55%,rgba(255,255,255,.72),rgba(236,243,250,.96))';
    document.body.insertBefore(mist, document.getElementById('hud'));
  }

  // 'cloud' | 'bridge' | null. depth (0..1) says how far inside a cloud the plane is.
  var depth = 0;
  function check(s) {
    depth = 0;
    for (var i = 0; i < zones.length; i++) {
      var c = zones[i], dz = s.z - c.z; if (dz > c.r || dz < -c.r) continue;
      var dx = s.x - c.x, dy = (s.y - c.y) * 1.35, d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < c.r * c.r) { depth = Math.min(1, (1 - Math.sqrt(d2) / c.r) * 2.2); return 'cloud'; }
    }
    var B = BS.World && BS.World.bridge;
    if (B && Math.abs(s.z - B.z) < 55 && s.y < B.deckY0 && Math.abs(s.x) < B.halfSpan) return 'bridge';
    return null;
  }
  function update(dt, kind) {
    var want = kind === 'cloud' ? 0.5 + depth * 0.45 : 0;
    mistNow += (want - mistNow) * Math.min(1, dt * 6);
    if (mist) mist.style.opacity = mistNow < 0.01 ? 0 : mistNow;
  }
  function clear() { mistNow = 0; if (mist) mist.style.opacity = 0; }

  BS.Cover = { init: init, check: check, update: update, clear: clear, zones: zones };
})();
