// Bird Strike concept: the air burst shockwave. A shell and a flat ring grow from the plane and stop
// exactly at the burst's range, so the player can see which flocks it reached.
window.BS = window.BS || {};
(function () {
  'use strict';
  var LIFE = 0.75;             // seconds
  var shell = null, ring = null, age = LIFE, range = 1;

  function init(scene) {
    shell = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 3), new THREE.MeshBasicMaterial({
      color: 0xbdf3ff, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
    ring = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 64), new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2;
    shell.renderOrder = ring.renderOrder = 5;
    scene.add(shell); scene.add(ring);
    reset();
  }
  function reset() { age = LIFE; if (shell) shell.visible = ring.visible = false; }
  function burst(s, r) {
    if (!shell) return;
    age = 0; range = r;
    shell.position.set(s.x, s.y, s.z); ring.position.copy(shell.position);
    shell.visible = ring.visible = true;
  }
  function update(dt, s) {
    if (!shell || age >= LIFE) return;
    age += dt;
    if (age >= LIFE) { reset(); return; }
    var u = age / LIFE, e = 1 - (1 - u) * (1 - u) * (1 - u), k = Math.max(1, range * e);
    shell.position.set(s.x, s.y, s.z); ring.position.copy(shell.position);
    shell.scale.set(k, k, k); ring.scale.set(k, k, k);
    shell.material.opacity = 0.28 * (1 - u); ring.material.opacity = 0.9 * (1 - u);
  }
  BS.PowerFX = { init: init, reset: reset, burst: burst, update: update };
})();
