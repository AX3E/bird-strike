// Bird Strike concept: how ring abilities look. The smoke screen's trail and the murk it puts on a bird
// player's screen, and the air burst shockwave. A shell and a flat ring grow from the plane and stop
// exactly at the burst's range, so the player can see which flocks it reached.
window.BS = window.BS || {};
(function () {
  'use strict';
  var LIFE = 0.75;             // seconds
  var PUFFS = 40, PUFF_LIFE = 2.6, PUFF_GAP = 0.065, puffs = null, puff = [], puffN = 0, puffT = 0, puffing = false, murk = null, murkNow = 0, dummy = null;
  var shell = null, ring = null, age = LIFE, range = 1;

  function init(scene) {
    shell = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 3), new THREE.MeshBasicMaterial({
      color: 0xbdf3ff, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
    ring = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 64), new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2;
    shell.renderOrder = ring.renderOrder = 5;
    scene.add(shell); scene.add(ring);
    puffs = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshLambertMaterial({
      color: 0x8b929c, emissive: 0x3c4148, transparent: true, opacity: 0.55, depthWrite: false }), PUFFS);
    puffs.frustumCulled = false; puffs.renderOrder = 4; dummy = new THREE.Object3D();
    for (var i = 0; i < PUFFS; i++) puff.push({ x: 0, y: 0, z: 0, age: PUFF_LIFE, size: 1 });
    scene.add(puffs);
    murk = document.createElement('div');
    murk.style.cssText = 'position:fixed;inset:0;pointer-events:none;opacity:0;background:radial-gradient(circle at 50% 50%,rgba(112,118,128,.9),rgba(70,75,84,.98))';
    document.body.insertBefore(murk, document.getElementById('hud'));
    reset();
  }
  function hideBurst() { age = LIFE; if (shell) shell.visible = ring.visible = false; }
  function reset() {
    hideBurst(); puffT = 0; puffing = false; murkNow = 0;
    for (var i = 0; i < puff.length; i++) puff[i].age = PUFF_LIFE;
    if (puffs) puffs.visible = false; if (murk) murk.style.opacity = 0;
  }
  // the smoke screen: on = the plane is laying smoke, blind 0..1 = how thick it is for the flock on this screen
  function smoke(dt, s, on, blind) {
    var i, q, u, k, any = false;
    if (!puffs) return;
    if (on && !puffing) puffT = 0;
    puffing = on;
    if (on) {
      puffT -= dt;
      if (puffT <= 0) {
        puffT = PUFF_GAP; i = puffN % 2 ? 1 : -1; q = puff[puffN++ % PUFFS];     // one trail off each wing, so the pilot can still see the plane
        u = i * (9 + Math.random() * 4);
        q.x = s.x - Math.sin(s.yaw) * 8 + Math.cos(s.yaw) * u; q.y = s.y - 3 + (Math.random() - 0.5) * 3; q.z = s.z + Math.cos(s.yaw) * 8 + Math.sin(s.yaw) * u;
        q.age = 0; q.size = 9 + Math.random() * 6;
      }
    }
    for (i = 0; i < PUFFS; i++) {
      q = puff[i]; u = q.age / PUFF_LIFE; k = 0.0001;
      if (u < 1) { any = true; q.age += dt; k = q.size * (0.12 + 1.6 * u) * Math.min(1, (1 - u) * 3) + 0.0001; }
      dummy.position.set(q.x, q.y, q.z); dummy.scale.setScalar(k); dummy.updateMatrix(); puffs.setMatrixAt(i, dummy.matrix);
    }
    puffs.visible = any; if (any) puffs.instanceMatrix.needsUpdate = true;
    if (blind > 0 || murkNow > 0) {
      murkNow += (blind - murkNow) * (1 - Math.exp(-(blind > murkNow ? 7 : 1.6) * dt));
      if (murkNow < 0.01 && !blind) murkNow = 0;
      murk.style.opacity = murkNow.toFixed(3);
    }
  }
  function burst(s, r) {
    if (!shell) return;
    age = 0; range = r;
    shell.position.set(s.x, s.y, s.z); ring.position.copy(shell.position);
    shell.visible = ring.visible = true;
  }
  function update(dt, s) {
    if (!shell || age >= LIFE) return;
    age += dt;
    if (age >= LIFE) { hideBurst(); return; }
    var u = age / LIFE, e = 1 - (1 - u) * (1 - u) * (1 - u), k = Math.max(1, range * e);
    shell.position.set(s.x, s.y, s.z); ring.position.copy(shell.position);
    shell.scale.set(k, k, k); ring.scale.set(k, k, k);
    shell.material.opacity = 0.28 * (1 - u); ring.material.opacity = 0.9 * (1 - u);
  }
  BS.PowerFX = { init: init, reset: reset, burst: burst, update: update, smoke: smoke };
})();
