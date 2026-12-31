// Bird Strike concept: the flock player's screen (BS.BirdUI).
// Ambush map and GO button, thumb steering, DIVE and ability buttons, plane marker and chase camera.
// Drawing only: the flock itself lives in birds.js, which this file talks to through get() and the
// live info passed to update().
window.BS = window.BS || {};
(function () {
  'use strict';

  // ---- local dials ----
  var JOY = 58;                // px of thumb travel for full steering
  var DEAD = 0.1;
  var WATCH = 1.1;             // seconds the camera stays to watch after a pass, before the map returns
  var CAM_BACK = 62, CAM_UP = 19;
  var MAP_AHEAD = 1640, MAP_BEHIND = 130, MAP_SIDE = 640;      // metres shown on the ambush map
  var GX = 34, GY = 47;        // terrain samples on the map
  var LINED_UP = 0.34;         // radians off the lead point that still counts as lined up
  var NAMES = ['Seagulls', 'Galahs', 'Pelicans'];
  var ABILITY = [
    { name: 'FRENZY', idle: 'speed burst', on: 'faster!' },
    { name: 'SCREECH', idle: 'jams the pilot', on: 'jammed!' },
    { name: 'HEAVY', idle: 'harder strike', on: 'next strike' }
  ];

  var CSS = [
    '#birdui .bu{position:absolute;inset:0;display:none;pointer-events:none;overflow:hidden;font-weight:800;color:#F6F3EA}',
    '.bu *{box-sizing:border-box}',
    '.bu-zone{position:absolute;right:0;top:56px;bottom:0;left:38%;pointer-events:auto;touch-action:none}',
    '.bu-hint{position:absolute;right:calc(34px + env(safe-area-inset-right,0px));bottom:calc(34px + env(safe-area-inset-bottom,0px));width:112px;height:112px;border-radius:50%;border:3px dashed rgba(246,243,234,.6);background:rgba(16,35,63,.25);display:flex;align-items:center;justify-content:center;font-size:13px;letter-spacing:.06em}',
    '.bu-base,.bu-knob{position:absolute;left:0;top:0;border-radius:50%;display:none}',
    '.bu-base{width:132px;height:132px;margin:-66px 0 0 -66px;border:3px solid rgba(246,243,234,.65);background:rgba(16,35,63,.3)}',
    '.bu-knob{width:62px;height:62px;margin:-31px 0 0 -31px;background:#F2B134;border:3px solid rgba(255,255,255,.75)}',
    '.bu-btns{position:absolute;left:calc(18px + env(safe-area-inset-left,0px));bottom:calc(18px + env(safe-area-inset-bottom,0px));display:flex;align-items:flex-end;gap:12px}',
    '.bu-b{position:relative;display:block;pointer-events:auto;touch-action:none;border-radius:50%;padding:0;font-weight:900;line-height:1.05;text-align:center}',
    '.bu-b b{display:block;letter-spacing:.03em}.bu-b i{display:block;font-style:normal;font-size:10px;font-weight:700;margin-top:3px}',
    '.bu-b:active{transform:scale(.94)}',
    '.bu-dive{width:116px;height:116px;background:#D0533A;color:#fff;border:4px solid rgba(255,255,255,.6)}',
    '.bu-dive b{font-size:22px}.bu-dive i{font-size:12px}',
    '.bu-dive.off{background:#5b6675;border-color:rgba(255,255,255,.3)}',
    '.bu-dive.now{background:#ff3b30;border-color:#fff;box-shadow:0 0 0 7px rgba(255,59,48,.4),0 0 26px 8px rgba(255,120,90,.8)}',
    '.bu-abil{width:88px;height:88px;background:#16304f;color:#F6F3EA}',
    '.bu-abil b{font-size:13px}.bu-abil i{font-size:10px;opacity:.9}',
    '.bu-dive svg{position:absolute;inset:-4px;width:calc(100% + 8px);height:calc(100% + 8px)}.bu-dive span{position:relative;display:block}',
    '.bu-abil svg{position:absolute;inset:0;width:100%;height:100%}',
    '.bu-abil span{position:relative;display:block;padding:0 9px}',
    '.bu-abil.ready{background:#3fd0f0;color:#052a36}.bu-abil.on{background:#F2B134;color:#3b2200}',
    '.bu-chip{position:absolute;left:calc(50% + 26px);transform:translateX(-50%);bottom:calc(16px + env(safe-area-inset-bottom,0px));background:rgba(16,35,63,.82);border-radius:14px;padding:8px 14px;font-size:15px;line-height:1.25;text-align:center;max-width:270px;width:max-content}',
    '.bu-chip small{display:block;font-size:12px;font-weight:700;opacity:.8;margin-top:1px}',
    '.bu-chip.hot{background:#D0533A}',
    '.bu-map{position:absolute;left:calc(16px + env(safe-area-inset-left,0px));bottom:calc(16px + env(safe-area-inset-bottom,0px));border-radius:16px;overflow:hidden;border:3px solid rgba(246,243,234,.85);pointer-events:auto;touch-action:none;cursor:crosshair;background:#2E7FAE}',
    '.bu-map canvas{display:block;width:100%;height:100%}',
    '.bu-go{position:absolute;right:calc(26px + env(safe-area-inset-right,0px));bottom:calc(26px + env(safe-area-inset-bottom,0px));width:116px;height:116px;background:#F2B134;color:#10233F;border:4px solid rgba(255,255,255,.75)}',
    '.bu-go b{font-size:34px}.bu-go i{font-size:12px;padding:0 8px}',
    '.bu-hts{position:absolute;right:calc(26px + env(safe-area-inset-right,0px));bottom:calc(152px + env(safe-area-inset-bottom,0px));width:116px;display:grid;gap:4px}',
    '.bu-ht{pointer-events:auto;touch-action:none;height:44px;border-radius:11px;background:rgba(16,35,63,.8);color:#F6F3EA;border:2px solid rgba(246,243,234,.35);font-weight:900;font-size:14px;letter-spacing:.04em;padding:0}',
    '.bu-ht.on{background:#F6F3EA;color:#10233F;border-color:#fff}',
    '.portrait .bu-hts{right:calc(12px + env(safe-area-inset-right,0px));bottom:calc(130px + env(safe-area-inset-bottom,0px));width:92px}',
    '.bu-ref{width:88px;height:88px;background:rgba(16,35,63,.85);color:#F6F3EA;border:3px solid rgba(246,243,234,.5)}.bu-ref b{font-size:12px}.bu-ref i{font-size:10px;padding:0 12px}',
    '.bu-ref.now{background:#F2B134;color:#10233F;border-color:#fff;box-shadow:0 0 0 7px rgba(242,177,52,.35)}',
    '.portrait .bu-ref{position:absolute;left:0;bottom:128px}',
    '.bu-go.wait{background:#16304f;color:#F6F3EA}',
    '.bu-mark{position:absolute;left:0;top:0;width:0;height:0;display:none}',
    '.bu-box{position:absolute;border:3px solid #F2B134;border-radius:12px;left:-26px;top:-26px;width:52px;height:52px;clip-path:polygon(0 0,32% 0,32% 20%,68% 20%,68% 0,100% 0,100% 32%,80% 32%,80% 68%,100% 68%,100% 100%,68% 100%,68% 80%,32% 80%,32% 100%,0 100%,0 68%,20% 68%,20% 32%,0 32%)}',
    '.bu-lab{position:absolute;left:-60px;width:120px;top:32px;text-align:center;font-size:14px;text-shadow:0 1px 3px #10233F,0 0 6px #10233F;white-space:nowrap}',
    '.bu-arrow{position:absolute;left:-18px;top:-18px;width:36px;height:36px;display:none}',
    '.bu-mark.edge .bu-box{display:none}.bu-mark.edge .bu-arrow{display:block}.bu-mark.edge .bu-lab{top:20px}',
    '.bu-mark.hot .bu-box{border-color:#ff3b30}.bu-mark.lost .bu-box{border-color:#cfd8e2;border-style:dashed}',
    '.bu-lead{position:absolute;left:0;top:0;width:0;height:0;display:none}',
    '.bu-lead::after{content:"";position:absolute;left:-9px;top:-9px;width:18px;height:18px;transform:rotate(45deg);border:3px solid #F2B134;background:rgba(16,35,63,.35)}',
    '.bu-lead.hot::after{border-color:#ff3b30;background:#fff}',
    '.bu-aim{position:absolute;left:0;top:0;width:0;height:0;display:none}',
    '.bu-aim::after{content:"";position:absolute;left:-19px;top:-19px;width:38px;height:38px;border-radius:50%;border:3px solid rgba(255,255,255,.9);box-shadow:0 0 0 1px rgba(16,35,63,.5),inset 0 0 0 1px rgba(16,35,63,.5)}',
    '.portrait .bu-hint{right:calc(20px + env(safe-area-inset-right,0px));width:100px;height:100px}',
    '.portrait .bu-zone{left:0;top:130px}',
    '.portrait .bu-chip{left:50%;bottom:calc(160px + env(safe-area-inset-bottom,0px))}',
    '.portrait .bu-go{right:calc(12px + env(safe-area-inset-right,0px));width:92px;height:92px}.portrait .bu-go b{font-size:28px}.portrait .bu-go i{font-size:10px}',
    '@media (max-width:360px){.bu-dive{width:96px;height:96px}.bu-abil{width:76px;height:76px}.bu-btns{gap:8px}.bu-abil b{font-size:11px}}'
  ].join('\n');

  var root = null, el = {}, ctx2d = null, terrain = null, tctx = null, timg = null;
  var visible = false, cur = null, seen = null;
  var out = { x: 0, y: 0, boost: false, ability: false, go: false, reform: false, pickX: 0, pickY: 0, pickH: 0 };
  var pickX = 0, pickY = -0.4, pickH = 0, joyX = 0, joyY = 0, joyId = null, joyL = 0, joyT = 0, mapId = null;
  var boostId = null, pRef = false, pAbil = false, pGo = false, keys = {};
  var phaseWas = '', phaseT = 0, mapT = 0, terrT = 0, terrPose = { x: 0, z: 0 }, mapW = 0, mapH = 0, vw = 0, vh = 0;
  var ghost = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, speed: 0 }, ghostOn = false;
  var cam = null, camMode = '', camFov = 62, snapNext = true, camYaw = 0, camPitch = 0, camBank = 0, camDist = CAM_BACK, camSpeed = 0, camLift = 0;
  var cd = -1, cdShow = 0, cdA = 0, cdV = 0;                   // the launch countdown
  var pos = null, look = null, wantP = null, wantL = null, v = null;
  var spot = { x: 0, y: 0, z: 0 }, lead = { x: 0, y: 0, z: 0, t: 0 };

  function clamp(a, lo, hi) { return a < lo ? lo : a > hi ? hi : a; }
  function dial(k, d) { var D = BS.Birds && BS.Birds.dials; return D && typeof D[k] === 'number' ? D[k] : d; }
  function wrap(a) { return Math.atan2(Math.sin(a), Math.cos(a)); }
  // touch the page only when something changed
  function text(e, t) { if (e._t !== t) { e._t = t; e.textContent = t; } }
  function show(e, on) { if (e._s !== on) { e._s = on; e.style.display = on ? (e._d || 'block') : 'none'; } }
  function cls(e, name, on) { on = !!on; var k = '_c' + name; if (e[k] !== on) { e[k] = on; e.classList.toggle(name, on); } }
  function move(e, x, y) { e.style.transform = 'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0)'; }

  function add(parent, tag, name, html) {
    var e = document.createElement(tag);
    e.className = name;
    if (html) e.innerHTML = html;
    parent.appendChild(e);
    return e;
  }
  function press(e, fn) {
    e.addEventListener('pointerdown', function (ev) { ev.preventDefault(); ev.stopPropagation(); fn(); });
  }

  function init(host) {
    var st;
    if (root || !host) return;
    st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    root = add(host, 'div', 'bu');
    el.fly = add(root, 'div', ''); el.pick = add(root, 'div', '');
    el.aim = add(root, 'div', 'bu-aim'); el.lead = add(root, 'div', 'bu-lead');
    el.mark = add(root, 'div', 'bu-mark', '<div class="bu-box"></div><svg class="bu-arrow" viewBox="-18 -18 36 36"><path d="M16 0L-9 12L-4 0L-9 -12Z" fill="#F2B134" stroke="#10233F" stroke-width="2"/></svg><div class="bu-lab"></div>');
    el.arrow = el.mark.querySelector('path'); el.lab = el.mark.querySelector('.bu-lab');

    // steering: put a thumb down anywhere on the right
    el.zone = add(el.fly, 'div', 'bu-zone');
    el.hint = add(el.fly, 'div', 'bu-hint', 'STEER');
    el.base = add(el.fly, 'div', 'bu-base'); el.knob = add(el.fly, 'div', 'bu-knob');
    el.zone.addEventListener('pointerdown', joyDown);
    el.zone.addEventListener('pointermove', function (e) { if (e.pointerId === joyId) joyMove(e); });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (n) {
      el.zone.addEventListener(n, function (e) { if (e.pointerId === joyId) joyUp(); });
    });

    el.btns = add(el.fly, 'div', 'bu-btns');
    el.dive = add(el.btns, 'button', 'bu-b bu-dive', '<svg viewBox="0 0 116 116"><circle cx="58" cy="58" r="52" fill="none" stroke="rgba(16,35,63,.35)" stroke-width="8"/><circle class="f" cx="58" cy="58" r="52" fill="none" stroke="#FFE08A" stroke-width="8" stroke-dasharray="327 327" transform="rotate(-90 58 58)"/></svg><span><b>BOOST</b><i></i></span>');
    el.meter = el.dive.querySelector('.f');
    el.abil = add(el.btns, 'button', 'bu-b bu-abil', '<svg viewBox="0 0 88 88"><circle cx="44" cy="44" r="40" fill="none" stroke="rgba(255,255,255,.25)" stroke-width="6"/><circle class="f" cx="44" cy="44" r="40" fill="none" stroke="#F2B134" stroke-width="6" stroke-dasharray="0 252" transform="rotate(-90 44 44)"/></svg><span><b></b><i></i></span>');
    el.fury = el.abil.querySelector('.f');
    el.diveSub = el.dive.querySelector('i'); el.abName = el.abil.querySelector('b'); el.abSub = el.abil.querySelector('i');
    el.ref = add(el.btns, 'button', 'bu-b bu-ref', '<b>RE-FORM</b><i>pick a new spot</i>');
    press(el.ref, function () { pRef = true; });
    el.dive.addEventListener('pointerdown', function (e) { e.preventDefault(); e.stopPropagation(); boostId = e.pointerId; try { el.dive.setPointerCapture(e.pointerId); } catch (err) {} });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (n) { el.dive.addEventListener(n, function (e) { if (e.pointerId === boostId) boostId = null; }); });
    press(el.abil, function () { pAbil = true; });

    // ambush map
    el.map = add(el.pick, 'div', 'bu-map');
    el.canvas = add(el.map, 'canvas', '');
    ctx2d = el.canvas.getContext('2d');
    terrain = document.createElement('canvas'); terrain.width = GX; terrain.height = GY;
    tctx = terrain.getContext('2d'); timg = tctx.createImageData(GX, GY);
    // launch height: above, level with or below the plane
    el.hts = add(el.pick, 'div', 'bu-hts');
    el.ht = [['ABOVE', 1], ['LEVEL', 0], ['BELOW', -1]].map(function (d) {
      var b = add(el.hts, 'button', 'bu-ht', d[0]); b._h = d[1];
      press(b, function () { pickH = d[1]; mapT = 0; }); return b;
    });
    el.go = add(el.pick, 'button', 'bu-b bu-go', '<b>GO</b><i></i>');
    el.goBig = el.go.querySelector('b'); el.goSub = el.go.querySelector('i');
    press(el.go, function () { pGo = true; });
    el.map.addEventListener('pointerdown', function (e) {
      e.preventDefault(); e.stopPropagation();
      if (mapId !== null) return;
      mapId = e.pointerId;
      try { el.map.setPointerCapture(e.pointerId); } catch (err) {}
      mapPick(e);
    });
    el.map.addEventListener('pointermove', function (e) { if (e.pointerId === mapId) mapPick(e); });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (n) {
      el.map.addEventListener(n, function (e) { if (e.pointerId === mapId) mapId = null; });
    });

    el.chip = add(root, 'div', 'bu-chip', '<span></span><small></small>');
    el.chipA = el.chip.firstElementChild; el.chipB = el.chip.lastElementChild;

    // Capture phase, so Space and E never reach the pilot's roll and power shortcuts in this mode.
    window.addEventListener('keydown', function (e) { key(e, true); }, true);
    window.addEventListener('keyup', function (e) { key(e, false); }, true);
    window.addEventListener('blur', function () { keys = {}; joyUp(); boostId = null; mapId = null; });
  }

  function key(e, on) {
    var c = e.code, n = e.target && e.target.tagName;
    if (!on) keys[c] = false;
    if (!visible || e.metaKey || e.altKey || e.ctrlKey || n === 'INPUT' || n === 'TEXTAREA') return;
    if (c === 'Space' || c === 'KeyE' || c === 'KeyR' || c === 'Enter' || c === 'NumpadEnter' || /^Arrow|^Key[WASD]$/.test(c)) {
      e.preventDefault(); e.stopImmediatePropagation();
      if (!on) return;
      keys[c] = true;
      if (e.repeat) return;
      if (picking() && c === 'Space') pickH = pickH === 1 ? 0 : pickH === 0 ? -1 : 1;     // cycles the launch height
      else if (c === 'KeyE') pAbil = true;
      else if (c === 'KeyR') pRef = true;
      else if (c === 'Enter' || c === 'NumpadEnter') pGo = true;
    }
  }
  // ---- tilt steering: lean the phone like a steering wheel, tip its top towards you to climb ----
  // Works from which way is up in the phone's own frame, so it is steady in any screen rotation.
  var TILT_X = 0.42, TILT_Y = 0.32, TILT_DEAD = 0.05;        // radians for full steering, and ignored near the middle
  var tilt = { want: false, live: 0, x: 0, y: 0, roll: 0, tip: 0, base: null, asked: false };
  function tiltPossible() { return !window.claude && 'DeviceOrientationEvent' in window && (navigator.maxTouchPoints || 0) > 0; }
  function onTilt(e) {
    if (typeof e.beta !== 'number' || typeof e.gamma !== 'number') return;
    var b = e.beta * Math.PI / 180, g = e.gamma * Math.PI / 180;
    var a = (screen.orientation && typeof screen.orientation.angle === 'number' ? screen.orientation.angle : window.orientation || 0) * Math.PI / 180;
    var ux = -Math.cos(b) * Math.sin(g), uy = Math.sin(b), uz = Math.cos(b) * Math.cos(g), c = Math.cos(a), s = Math.sin(a);
    var right = ux * c - uy * s, up = ux * s + uy * c;
    tilt.roll = Math.atan2(-right, Math.sqrt(up * up + uz * uz)); tilt.tip = Math.atan2(uz, up); tilt.live = performance.now();
    if (tilt.base === null) tilt.base = tilt.tip;
    tilt.x = ease1(tilt.roll, TILT_X); tilt.y = ease1(wrap(tilt.base - tilt.tip), TILT_Y);
  }
  function ease1(v, full) { var n = Math.abs(v); return n < TILT_DEAD ? 0 : clamp((n - TILT_DEAD) / (full - TILT_DEAD), 0, 1) * (v < 0 ? -1 : 1); }
  function setTilt(on) {                                     // call from a click: iPhones ask for permission
    tilt.want = !!on && tiltPossible();
    window.removeEventListener('deviceorientation', onTilt); tilt.live = 0; tilt.x = tilt.y = 0;
    if (tilt.want) window.addEventListener('deviceorientation', onTilt);
  }
  function askTilt() {
    var D = window.DeviceOrientationEvent;
    if (!tilt.want || tilt.asked || !D || typeof D.requestPermission !== 'function') return;
    tilt.asked = true;
    try { D.requestPermission().catch(function () { tilt.asked = false; }); } catch (e) { tilt.asked = false; }
  }
  function tilting() { return tilt.want && performance.now() - tilt.live < 600; }

  function axis(a, b, c, d) { return (keys[a] || keys[b] ? 1 : 0) - (keys[c] || keys[d] ? 1 : 0); }

  function joyDown(e) {
    var r;
    if (joyId !== null || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault(); e.stopPropagation();
    joyId = e.pointerId;
    try { el.zone.setPointerCapture(e.pointerId); } catch (err) {}
    r = root.getBoundingClientRect();
    joyL = e.clientX - r.left; joyT = e.clientY - r.top;
    move(el.base, joyL, joyT); el.base.style.display = 'block'; el.knob.style.display = 'block'; el.hint.style.visibility = 'hidden';
    el.base._x = r.left; el.base._y = r.top;
    joyMove(e);
  }
  function joyMove(e) {
    var dx = e.clientX - el.base._x - joyL, dy = e.clientY - el.base._y - joyT, d = Math.sqrt(dx * dx + dy * dy), n, m;
    if (d > JOY) { dx *= JOY / d; dy *= JOY / d; d = JOY; }
    move(el.knob, joyL + dx, joyT + dy);
    n = d / JOY;
    if (n < DEAD) { joyX = 0; joyY = 0; return; }
    m = (n - DEAD) / (1 - DEAD) / d;
    joyX = dx * m; joyY = dy * m;                            // screen down is positive; get() turns it round
  }
  function joyUp() {
    joyId = null; joyX = 0; joyY = 0;
    if (!root) return;
    el.base.style.display = 'none'; el.knob.style.display = 'none'; el.hint.style.visibility = '';
  }

  // map pixels <-> pick values
  function mapPick(e) {
    var r = el.map.getBoundingClientRect(), n = dial('spotNear', 380), f = dial('spotFar', 1500);
    var side = ((e.clientX - r.left) / r.width * 2 - 1) * MAP_SIDE;
    var ahead = (1 - (e.clientY - r.top) / r.height) * (MAP_AHEAD + MAP_BEHIND) - MAP_BEHIND;
    pickX = clamp(side / dial('spotSide', 300), -1, 1);
    pickY = clamp((ahead - n) / (f - n) * 2 - 1, -1, 1);
    mapT = 0;
  }

  function setVisible(on) {
    visible = !!on;
    if (root) root.style.display = visible ? 'block' : 'none';
    keys = {}; joyUp(); boostId = null; mapId = null; pAbil = pGo = false;
    if (!visible && BS.Birds) BS.Birds.viewFlock = -1;
    if (visible) snapNext = true;
  }
  function reset() {
    pickX = 0; pickY = -0.4; phaseWas = ''; phaseT = 0; ghostOn = false; seen = null; cur = null; camMode = '';
    terrT = 0; mapT = 0; pAbil = pGo = false; joyUp();
  }
  function cameraSnap() { snapNext = true; }

  // Buttons are true for one call only; the same object is reused.
  function get() {
    var kx = axis('ArrowRight', 'KeyD', 'ArrowLeft', 'KeyA'), ky = axis('ArrowDown', 'KeyS', 'ArrowUp', 'KeyW');
    var tl = joyId === null && tilting();                    // a thumb on the stick wins
    out.x = kx || (tl ? tilt.x : joyX);
    out.y = clamp(ky ? -ky : tl ? tilt.y : -joyY, -1, 1);    // birds: up is up, whatever the plane's stick setting
    out.boost = boostId !== null || !!keys.Space; out.ability = pAbil; out.go = pGo; out.reform = pRef;
    out.pickX = pickX; out.pickY = pickY; out.pickH = pickH;
    pAbil = pGo = pRef = false;
    return out;
  }

  function picking() { return !!cur && cur.block !== 'airport' && (cur.phase === 'pick' || (cur.phase === 'down' && phaseT > WATCH)); }
  function follow(p) {                                       // note phase changes as soon as the camera or HUD sees them
    cur = p || null;
    var ph = cur ? cur.phase : '';
    if (ph !== phaseWas) { if (ph === 'fly' && phaseWas !== 'dive') tilt.base = null; phaseWas = ph; phaseT = 0; }
  }

  // =====================================================================================
  // Camera
  // =====================================================================================
  function camera(c, s, dt) {
    var mode, k, d, dx, dz, g, f, fov = 62, portrait = c.aspect < 1, p, sp, cp;
    if (!pos) {
      pos = new THREE.Vector3(); look = new THREE.Vector3(); wantP = new THREE.Vector3(); wantL = new THREE.Vector3(); v = new THREE.Vector3();
    }
    cam = c;
    if (!(dt > 0)) dt = 0;
    follow(cur || (BS.Birds && BS.Birds.player));
    p = cur;
    sp = seen || s;
    if (BS.Game && BS.Game.mode === 'ending') mode = 'end';
    else if (!p || (p.block === 'airport' && (p.phase === 'pick' || p.phase === 'down'))) mode = 'plane';
    else if (picking()) mode = 'spot';
    else if (p.phase === 'down') mode = 'watch';
    else mode = 'chase';

    if (mode === 'end' || mode === 'plane') {                // watch the plane itself
      d = mode === 'end' ? 85 : 62;
      wantP.set(s.x - Math.sin(s.yaw) * d, s.y + d * 0.35, s.z + Math.cos(s.yaw) * d);
      wantL.set(s.x + Math.sin(s.yaw) * 10, s.y + 2, s.z - Math.cos(s.yaw) * 10);
    } else if (mode === 'spot') {                            // the view from the ambush spot, facing the plane
      BS.Birds.spotFor(sp, pickX, pickY, spot, pickH);
      dx = sp.x - spot.x; dz = sp.z - spot.z; d = Math.sqrt(dx * dx + dz * dz) || 1;
      wantP.set(spot.x - dx / d * CAM_BACK, spot.y + CAM_UP, spot.z - dz / d * CAM_BACK);
      // keep the plane clear of the map: higher on upright phones, and to the right of it on wide screens
      wantL.set(sp.x, sp.y - d * (portrait ? 0.3 : 0.12), sp.z);
      if (!portrait) { wantL.x += dz / d * d * 0.1; wantL.z -= dx / d * d * 0.1; }
      fov = 58;
    } else if (mode === 'watch') {
      wantP.copy(pos);
      wantL.set(s.x, s.y, s.z);
    } else {
      f = Math.atan2(p.dx, -p.dz); g = Math.asin(clamp(p.dy, -1, 1));
      if (camMode !== 'chase' || snapNext) { camYaw = f; camPitch = g; camBank = 0; camDist = CAM_BACK; }
      // swings round gently behind the flock and leans with it, like the plane's camera
      camYaw += wrap(f - camYaw) * (1 - Math.exp(-4 * dt)); camPitch += (g * 0.8 - camPitch) * (1 - Math.exp(-3.5 * dt));
      camBank += (Math.sin(p.roll || 0) * 0.35 - camBank) * (1 - Math.exp(-4.5 * dt));
      // closes in and widens with speed, eased twice over so starting or stopping a boost never kicks
      k = p.speed || 0; camSpeed += (k - camSpeed) * (snapNext || camMode !== 'chase' ? 1 : 1 - Math.exp(-4 * dt));
      sp = clamp((camSpeed - 66) / 42, 0, 1);
      camDist += (CAM_BACK * (1 - 0.15 * sp) - camDist) * (1 - Math.exp(-2.5 * dt));
      cp = Math.cos(camPitch);
      d = camDist;
      dx = Math.sin(camYaw) * cp; dz = -Math.cos(camYaw) * cp;
      wantP.set(p.x - dx * d, p.y - Math.sin(camPitch) * d + CAM_UP, p.z - dz * d);
      k = Math.cos(g) * 70;
      wantL.set(p.x + Math.sin(f) * k, p.y + Math.sin(g) * 70 + 5, p.z - Math.cos(f) * k);
      fov = 64 + 10 * sp;
    }

    // cut to a new view, otherwise ease (the chase view is already eased through its angles)
    if (snapNext || mode !== camMode && mode !== 'watch') { pos.copy(wantP); look.copy(wantL); camFov = fov; }
    else {
      pos.lerp(wantP, mode === 'chase' ? 1 : 1 - Math.exp(-8 * dt));
      look.lerp(wantL, mode === 'chase' ? 1 : 1 - Math.exp(-7 * dt));
      if (pos.distanceToSquared(wantP) > 200 * 200) pos.copy(wantP);
      camFov += (fov - camFov) * (1 - Math.exp(-(mode === 'chase' ? 3 : 5) * dt));
    }
    k = snapNext || mode !== camMode;
    snapNext = false; camMode = mode;
    g = 3;
    if (BS.World && BS.World.heightAt) g = Math.max(2, BS.World.heightAt(pos.x, pos.z) + 4);
    c.position.copy(pos);
    // rides smoothly over hills instead of bumping along them, and is never under the ground
    g = Math.max(0, g + 4 - pos.y);
    camLift = k ? g : camLift + (g - camLift) * (1 - Math.exp(-(g > camLift ? 9 : 2.5) * dt));
    c.position.y += Math.max(camLift, g - 4);
    c.up.set(0, 1, 0);
    c.lookAt(look);
    if (mode === 'chase') c.rotateZ(-camBank);
    f = portrait ? Math.min(98, camFov * (1 + 0.35 * (1 - c.aspect))) : camFov;
    if (Math.abs(c.fov - f) > 0.02) { c.fov = f; c.updateProjectionMatrix(); }
    c.updateMatrixWorld();
  }

  // Where a diving flock should point to meet the plane.
  function leadPoint(p, s) {
    var fl = BS.Birds.dials.flyers[p.species], sp = p.phase === 'dive' || p.boost > 0.3 ? fl.dive : fl.speed, cp = Math.cos(s.pitch || 0);
    var vx = Math.sin(s.yaw) * cp * s.speed, vy = Math.sin(s.pitch || 0) * s.speed, vz = -Math.cos(s.yaw) * cp * s.speed;
    var rx = s.x - p.x, ry = s.y - p.y, rz = s.z - p.z;
    var a = vx * vx + vy * vy + vz * vz - sp * sp, b = rx * vx + ry * vy + rz * vz, c = rx * rx + ry * ry + rz * rz;
    var t = -1, q;
    if (Math.abs(a) > 1e-3) { q = b * b - a * c; if (q >= 0) { q = Math.sqrt(q); t = (-b - q) / a; if (t < 0) t = (-b + q) / a; } }
    lead.ok = t >= 0 && t < 12;
    if (!lead.ok) t = Math.min(6, Math.sqrt(c) / (sp + s.speed + 1));
    lead.x = s.x + vx * t; lead.y = s.y + vy * t; lead.z = s.z + vz * t; lead.t = t;
  }

  // Project a world point to the screen into v; v.z < 0 afterwards means it is behind the camera.
  function project(x, y, z) {
    var e = cam.matrixWorldInverse.elements, zc;
    v.set(x, y, z);
    zc = e[2] * x + e[6] * y + e[10] * z + e[14];
    v.project(cam);
    v.x = (v.x + 1) / 2 * vw; v.y = (1 - v.y) / 2 * vh; v.z = -zc;
  }

  // =====================================================================================
  // HUD
  // =====================================================================================
  function update(dt, o) {
    var p, s, dx, dy, dz, dist, lined = false, now = false, onMap, flying, sp, t, portrait, reach;
    if (!root || !visible || !o) return;
    p = o.player; s = o.plane;
    follow(p); phaseT += dt;
    if (BS.Birds) BS.Birds.viewFlock = p ? p.index : -1;
    if (!s) return;

    // While the plane is hidden the flock only knows where it was heading when it vanished.
    if (o.cover) {
      if (!ghostOn) { ghostOn = true; ghost.x = s.x; ghost.y = s.y; ghost.z = s.z; ghost.yaw = s.yaw; ghost.pitch = s.pitch; ghost.speed = s.speed; }
      t = Math.cos(ghost.pitch) * ghost.speed * dt;
      ghost.x += Math.sin(ghost.yaw) * t; ghost.y += Math.sin(ghost.pitch) * ghost.speed * dt; ghost.z -= Math.cos(ghost.yaw) * t;
      seen = ghost;
    } else { ghostOn = false; seen = null; }
    sp = seen || s;

    if (vw !== root.clientWidth || vh !== root.clientHeight || !mapW) resizeMap();
    portrait = vw < vh;
    onMap = picking();
    flying = !!p && (p.phase === 'fly' || p.phase === 'dive');
    if (!flying && joyId !== null) joyUp();
    show(el.fly, flying); show(el.pick, onMap);

    if (onMap) {
      t = 1.1 * dt;                                          // arrow keys nudge the spot
      pickX = clamp(pickX + axis('ArrowRight', 'KeyD', 'ArrowLeft', 'KeyA') * t, -1, 1);
      pickY = clamp(pickY + axis('ArrowUp', 'KeyW', 'ArrowDown', 'KeyS') * t, -1, 1);
      mapT -= dt; terrT -= dt;
      if (mapT <= 0) { mapT = 0.05; drawMap(sp); }
      t = countdown(p, s, o.rotate, dt);                     // seconds, or -1 while nobody can tell yet
      text(el.goBig, t > 0 ? String(t) : p.queued ? 'OK' : t < 0 ? 'WAIT' : 'GO');
      text(el.goSub, p.queued ? 'ready to launch' : t ? 'tap to be ready' : 'launch');
      cls(el.go, 'wait', p.queued || t !== 0);
      for (t = 0; t < el.ht.length; t++) cls(el.ht[t], 'on', el.ht[t]._h === pickH);
    }

    dist = 0;
    if (p && cam) {
      dx = sp.x - p.x; dy = sp.y - p.y; dz = sp.z - p.z;
      dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (flying) {
        leadPoint(p, sp);
        dx = lead.x - p.x; dy = lead.y - p.y; dz = lead.z - p.z;
        t = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
        lined = lead.ok && (dx * p.dx + dy * p.dy + dz * p.dz) / t > Math.cos(LINED_UP);
        reach = dial('boostTime', 3.5) * p.boost * 0.92;
        now = lined && lead.t < reach && !o.cover && p.boost > 0.3;
      }
    }
    if (flying) text(el.hint, tilting() ? 'TILT' : 'STEER');
    if (flying) buttons(p, dist, now, reach);
    markers(p, sp, o.cover, flying, now, onMap, dist);
    chip(p, o, now, lined, onMap, portrait);
  }

  function buttons(p, dist, now, reach) {
    var A = ABILITY[p.species] || ABILITY[0], ready = p.fury >= 1, far = p.species === 1 && dist > dial('jamRange', 480);
    var diving = p.phase === 'dive', q = Math.round(p.fury * 50);
    var gone = p.phase === 'fly' && !!p.why;                 // the plane has gone past
    cls(el.ref, 'now', gone);
    cls(el.dive, 'now', now && !diving); cls(el.dive, 'off', !diving && p.boost < dial('boostMin', 0.15));
    var bq = Math.round(p.boost * 50);
    if (el.meter._q !== bq) { el.meter._q = bq; el.meter.setAttribute('stroke-dasharray', (bq / 50 * 326.7).toFixed(1) + ' 327'); }
    text(el.diveSub, diving ? 'less turning' : now ? 'NOW!' : p.boost < dial('boostMin', 0.15) ? 'recharging' : 'hold');
    text(el.abName, A.name);
    text(el.abSub, p.abilityT > 0 ? A.on : ready ? (far ? 'get closer' : 'tap to use') : A.idle);
    cls(el.abil, 'on', p.abilityT > 0); cls(el.abil, 'ready', ready && !far && p.abilityT <= 0);
    if (el.fury._q !== q) { el.fury._q = q; el.fury.setAttribute('stroke-dasharray', (q / 50 * 251.3).toFixed(1) + ' 252'); }
  }

  function markers(p, sp, cover, flying, now, onMap, dist) {
    var x, y, off, a, mx, top, bot, on = !!p && !!cam && (flying || onMap);
    show(el.mark, on);
    if (!on) { show(el.lead, false); show(el.aim, false); return; }
    project(sp.x, sp.y, sp.z);
    x = v.x; y = v.y; mx = 38; top = 100; bot = vh - 60;
    off = v.z < 1 || x < mx - 20 || x > vw - mx + 20 || y < 40 || y > vh - 20;
    if (off) {
      if (v.z < 1) { x = vw - x; y = vh - y; }
      a = Math.atan2(y - vh / 2, x - vw / 2);
      if (v.z < 1 && Math.abs(Math.cos(a)) < 0.35) a = Math.cos(a) < 0 ? Math.PI * 0.95 : 0.05 * Math.PI;   // straight behind: say "turn", not "look down"
      x = clamp(vw / 2 + Math.cos(a) * vw, mx, vw - mx);
      y = clamp(vh / 2 + Math.sin(a) * vh, top, Math.min(bot, vh * 0.55));
      el.arrow.setAttribute('transform', 'rotate(' + (a * 57.3).toFixed(0) + ')');
    }
    cls(el.mark, 'edge', off); cls(el.mark, 'hot', now); cls(el.mark, 'lost', !!cover);
    move(el.mark, x, y);
    text(el.lab, cover ? 'LAST SEEN' : Math.round(dist / 10) * 10 + ' m');

    on = flying && p.phase === 'fly' && !cover;
    if (on) {
      project(lead.x, lead.y, lead.z);
      on = v.z > 1 && dist > 60;
      if (on) { move(el.lead, v.x, v.y); cls(el.lead, 'hot', now); }
    }
    show(el.lead, on);
    if (on) {
      a = Math.max(60, Math.sqrt((lead.x - p.x) * (lead.x - p.x) + (lead.z - p.z) * (lead.z - p.z)));
      project(p.x + p.dx * a, p.y + p.dy * a, p.z + p.dz * a);
      if (v.z > 1) move(el.aim, v.x, v.y);
    }
    show(el.aim, on);
  }

  // Seconds until the flock may launch: worked out from the plane's take-off run, then from the safe start after it.
  function countdown(p, s, rotate, dt) {
    var est = -1, a;
    if (p.block === 'takeoff') {
      if (dt > 0) {
        a = (s.speed - cdV) / dt; cdV = s.speed;
        if (a > -20 && a < 40) cdA += (a - cdA) * (1 - Math.exp(-1.5 * dt));
      }
      if (cdA > 1 && s.speed > 3) est = Math.max(0, (rotate || 48) - s.speed) / cdA + 0.8 + dial('safeStart', 3);
    } else { cdA = 0; cdV = 0; if (p.block) est = 0; else est = p.timer; }
    if (est < 0) cd = -1;
    else if (cd < 0 || !p.block) cd = est;
    else cd = Math.max(0, cd - dt + (est - cd) * (1 - Math.exp(-2 * dt)));     // steady, even if the pilot eases off
    cdShow = cd < 0 ? -1 : cd > 0.05 ? Math.ceil(cd) : 0;
    return cdShow;
  }

  function chip(p, o, now, lined, onMap, portrait) {
    var a = '', b = '', t, hot = false, W = { hit: 'Contact! Re-forming ahead', near: 'So close! Re-forming ahead',
      miss: 'Missed. Re-forming ahead', scatter: 'Blown apart! Regrouping', reform: 'Re-forming ahead' };
    if (!p) { show(el.chip, false); return; }
    if (p.block === 'airport') { a = 'Airport zone: hunt over'; b = 'Birds are kept away so planes can land safely'; }
    else if (p.phase === 'down') a = W[p.why] || 'Re-forming ahead';
    else if (p.phase === 'pick') {
      if (o.cover) a = 'The plane is hidden. Guess where it comes out';
      else if (cdShow > 0) a = (p.queued ? 'Ready! You launch in ' : 'Birds can launch in ') + cdShow + ' s';
      else if (cdShow < 0) a = 'Waiting for the plane to take off. Pick your spot';
      else a = p.queued ? 'Launching' : 'Drag the map to pick your ambush';
    } else if (p.phase === 'fly' && p.why) a = (p.why === 'near' ? 'So close!' : 'Missed!') + (now ? ' Boost now!' : ' Chase or re-form');
    else if (o.cover) a = 'The plane is hidden: you lost sight of it';
    else if (p.phase === 'dive') { a = 'Boosting!'; hot = true; }
    else if (now) { a = 'Boost now!'; hot = true; }
    else a = lined ? 'Lined up. Hold it...' : 'Put the ring on the diamond';
    if (!b && onMap) { t = Math.round((spot.y - (seen || o.plane).y) / 5) * 5; b = 'Launching ' + (Math.abs(t) < 20 ? 'level with' : Math.abs(t) + ' m ' + (t > 0 ? 'above' : 'below')) + ' the plane'; }
    if (!b) b = (NAMES[p.species] || 'Flock') + ': ' + p.birds + ' of ' + p.birdsMax + ' birds';
    text(el.chipA, a); text(el.chipB, b); cls(el.chip, 'hot', hot);
    // on upright phones the map fills the lower half, so the message sits just above it
    a = portrait && onMap ? (mapH + 30) + 'px' : '';
    if (el.chip._b !== a) { el.chip._b = a; el.chip.style.bottom = a ? 'calc(' + a + ' + env(safe-area-inset-bottom,0px))' : ''; }
    show(el.chip, true);
  }

  // =====================================================================================
  // Ambush map: the plane near the bottom, flying up the map
  // =====================================================================================
  function resizeMap() {
    var portrait, dpr = Math.min(window.devicePixelRatio || 1, 2);
    vw = root.clientWidth; vh = root.clientHeight; portrait = vw < vh;
    mapH = Math.round(clamp(portrait ? vh * 0.42 : vh - 130, 200, 460));
    mapW = Math.round(mapH * 2 * MAP_SIDE / (MAP_AHEAD + MAP_BEHIND));
    if (portrait && mapW > vw - 136) { mapW = vw - 136; mapH = Math.round(mapW * (MAP_AHEAD + MAP_BEHIND) / 2 / MAP_SIDE); }
    el.map.style.width = mapW + 'px'; el.map.style.height = mapH + 'px';
    el.canvas.width = mapW * dpr; el.canvas.height = mapH * dpr;
    ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
    mapT = 0; terrT = 0;
  }
  function mapX(side) { return (side / MAP_SIDE + 1) / 2 * mapW; }
  function mapY(ahead) { return (1 - (ahead + MAP_BEHIND) / (MAP_AHEAD + MAP_BEHIND)) * mapH; }

  function sampleTerrain(s) {
    var i, j, side, ahead, h, k = 0, d = timg.data, hx = Math.sin(s.yaw), hz = -Math.cos(s.yaw), hgt = BS.World && BS.World.heightAt, l, q;
    for (j = 0; j < GY; j++) {
      ahead = (1 - (j + 0.5) / GY) * (MAP_AHEAD + MAP_BEHIND) - MAP_BEHIND;
      for (i = 0; i < GX; i++, k += 4) {
        side = ((i + 0.5) / GX * 2 - 1) * MAP_SIDE;
        h = hgt ? hgt(s.x + hx * ahead - hz * side, s.z + hz * ahead + hx * side) : 0;
        if (!(h > 0)) { d[k] = 46; d[k + 1] = 127; d[k + 2] = 174; }
        else {
          q = clamp((h - s.y + 5) / 70, 0, 1); l = clamp(h / 260, 0, 1);      // brown = higher than the plane
          d[k] = 96 + 60 * q + 30 * l; d[k + 1] = 164 - 62 * q; d[k + 2] = 84 - 14 * q;
        }
        d[k + 3] = 255;
      }
    }
    tctx.putImageData(timg, 0, 0);
    terrPose.x = s.x; terrPose.z = s.z;
  }

  function drawMap(s) {
    var c = ctx2d, hx = Math.sin(s.yaw), hz = -Math.cos(s.yaw), rings = BS.World && BS.World.rings, fl = BS.Birds.flocks, B = BS.World && BS.World.bridge;
    var i, r, dx, dz, x, y, moved, n = dial('spotNear', 380), f = dial('spotFar', 900), sd = dial('spotSide', 300);
    if (terrT <= 0) { terrT = 0.3; sampleTerrain(s); }
    moved = (s.x - terrPose.x) * hx + (s.z - terrPose.z) * hz;
    c.clearRect(0, 0, mapW, mapH);
    c.imageSmoothingEnabled = true;
    c.drawImage(terrain, 0, 0, GX, GY, 0, moved / (MAP_AHEAD + MAP_BEHIND) * mapH, mapW, mapH);
    // the band you may choose from
    c.fillStyle = 'rgba(16,35,63,.32)';
    y = mapY(n) + 8; c.fillRect(0, y, mapW, mapH - y);
    c.setLineDash([6, 6]); c.lineWidth = 2; c.strokeStyle = 'rgba(255,255,255,.55)';
    c.strokeRect(mapX(-sd) - 6, mapY(f) - 8, mapX(sd) - mapX(-sd) + 12, mapY(n) - mapY(f) + 16);
    // where the plane is pointing
    c.strokeStyle = '#fff'; c.beginPath(); c.moveTo(mapX(0), mapY(30)); c.lineTo(mapX(0), 0); c.stroke();
    c.setLineDash([]);
    if (B) {
      c.strokeStyle = '#D0533A'; c.lineWidth = 5; c.beginPath();
      for (i = -1; i <= 1; i += 2) {
        dx = i * B.halfSpan - s.x; dz = B.z - s.z;
        x = mapX(dx * -hz + dz * hx); y = mapY(dx * hx + dz * hz);
        if (i < 0) c.moveTo(x, y); else c.lineTo(x, y);
      }
      c.stroke();
    }
    // rings still to come: the pilot is heading for these
    if (rings) for (i = 0; i < rings.length; i++) {
      r = rings[i]; if (r.passed) continue;
      dx = r.x - s.x; dz = r.z - s.z;
      x = mapX(dx * -hz + dz * hx); y = mapY(dx * hx + dz * hz);
      if (y > mapH || y < 0) continue;
      c.strokeStyle = '#10233F'; c.lineWidth = 7; c.beginPath(); c.arc(x, y, 7, 0, 6.3); c.stroke();
      c.strokeStyle = '#FFD24D'; c.lineWidth = 4; c.beginPath(); c.arc(x, y, 7, 0, 6.3); c.stroke();
    }
    c.fillStyle = '#fff';                                    // other flocks in the air
    if (fl) for (i = 0; i < fl.length; i++) {
      if (cur && i === cur.index || fl[i].state !== 'approach' && fl[i].state !== 'dive') continue;
      dx = fl[i].x - s.x; dz = fl[i].z - s.z;
      c.beginPath(); c.arc(mapX(dx * -hz + dz * hx), mapY(dx * hx + dz * hz), 3.5, 0, 6.3); c.fill();
    }
    // the plane
    c.save(); c.translate(mapX(0), mapY(0));
    c.fillStyle = '#fff'; c.strokeStyle = '#10233F'; c.lineWidth = 2; c.beginPath();
    c.moveTo(0, -15); c.lineTo(3, -5); c.lineTo(15, 3); c.lineTo(15, 6); c.lineTo(3, 3); c.lineTo(2, 10); c.lineTo(6, 14); c.lineTo(-6, 14);
    c.lineTo(-2, 10); c.lineTo(-3, 3); c.lineTo(-15, 6); c.lineTo(-15, 3); c.lineTo(-3, -5); c.closePath();
    c.stroke(); c.fill(); c.restore();
    // the ambush spot (after it has slid off any high ridge)
    BS.Birds.spotFor(s, pickX, pickY, spot, pickH);
    dx = spot.x - s.x; dz = spot.z - s.z;
    x = mapX(dx * -hz + dz * hx); y = mapY(dx * hx + dz * hz);
    c.fillStyle = '#ff3b30'; c.strokeStyle = '#fff'; c.lineWidth = 3;
    c.beginPath(); c.arc(x, y, 14, 0, 6.3); c.fill(); c.stroke();
    c.lineWidth = 3; c.lineCap = 'round'; c.beginPath();
    c.moveTo(x - 8, y - 3); c.quadraticCurveTo(x - 3, y - 5, x, y + 3); c.quadraticCurveTo(x + 3, y - 5, x + 8, y - 3); c.stroke();
  }

  BS.BirdUI = { setTilt: setTilt, askTilt: askTilt, tiltPossible: tiltPossible, init: init, setVisible: setVisible, reset: reset, cameraSnap: cameraSnap, get: get, stick: out, camera: camera, update: update };
})();
