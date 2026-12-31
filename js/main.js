// Bird Strike concept: game loop, rules, scoring and HUD.
// Flight maths lives in plane.js (BS.Flight) so it can be ported to an app later.
(function () {
  'use strict';
  var C = BS.CFG;
  var $ = function (id) { return document.getElementById(id); };
  var renderer, scene, camera, s;
  var mode = 'menu';            // menu | takeoff | fly | rollout | ending | done
  var ROTATE = 48, lastWarn = '', airT = 0;   // lift-off speed (m/s)
  var planeIx = 1, hull = 12, hullMax = 12;
  var baseDrag = C.dragK, baseHit = C.hitRadius, lowF = 0, highF = 0;   // low flying: less drag, harder to hit
  var rollT = 0, shieldT = 0, dodges = 0;   // barrel-roll dodge and ring shield
  var boostT = 0, baseThrust = C.thrust, BOOST_TIME = 4;      // ring power-ups, dealt from a shuffled bag so they keep changing
  var RING_POWER = ['shield', 'boost', 'burst', 'ghost', 'repair', 'slow', 'mini', 'smoke'];   // sent by number in co-op: only add at the end
  var GHOST_POWER = 6, REPAIR = 0.3, SLOW_TIME = 6, SLOW = 0.45, MINI_TIME = 7, MINI = 0.4, SMOKE_TIME = 5, SMOKE_RANGE = 320;
  var slowT = 0, miniT = 0, smokeT = 0, bag = [];
  var SHIELD_TIME = 5, BURST_RANGE = 180, SPIN_TIME = 0.9, spinT = 0, power = null, wantPower = false, closeShaves = 0;
  var POWER_NAME = { shield: 'SHIELD', boost: 'BOOST', burst: 'AIR BURST', ghost: 'GHOST', repair: 'REPAIR', slow: 'SLOW BIRDS', mini: 'MINI PLANE', smoke: 'SMOKE' };
  var role = 'pilot', myFlock = 0, birdScore = 0, nearMiss = 0, myStrikes = 0, myBumps = 0;   // 'birds' = play as a flock against the computer pilot
  var FLOCK_NAMES = ['Seagulls', 'Galahs', 'Pelicans'];
  // Co-op over the network: null = solo, 'pilot' = this device flies and runs the rules while people steer flocks,
  // 'bird' = this device only draws the pilot's flight and sends its thumbs. birdMode() stays solo only.
  var link = null, livery = 0, showLivery = function () {}, mySetup = null, ringHit = [], remote = null;
  var MODES_LIVE = { takeoff: 1, fly: 1, rollout: 1 };
  function birdMode() { return !link && role === 'birds' && BS.BirdUI && BS.Birds.setPlayer && BS.AutoPilot; }
  function birdView() { return link === 'bird' || birdMode(); }          // this screen follows a flock
  function jammed() { var p = BS.Birds.player; return link ? BS.Birds.jamT > 0 : !!(p && p.jam > 0); }
  // the pilot's controls come from the player, or from the computer when the player is a flock
  function pilotInput(dt) { return birdMode() ? BS.AutoPilot.get(s, mode, dt, jammed() || splatT > 0) : BS.Input.get(); }
  function birdInput() {
    if (link === 'pilot') { BS.Net.fillInputs(BS.Birds.playerInputs); return; }
    if (!birdMode()) return;
    var g = BS.BirdUI.get(), pi = BS.Birds.playerInput; if (pi) for (var k in g) pi[k] = g[k];
  }
  var SPLAT_TIME = 7;                                         // seconds the pilot is blinded by a splat
  var landedOn = 'runway', hardLanding = false;
  var skimT = 0, GHOST_TIME = 6;                              // daring flying (under the bridge, skimming) earns invisibility
  var callT = 0;                                              // bird calls get louder and faster as a flock closes in
  var hideT = 0, decoy = null, coverKind = null, bumps = 0;   // cover: birds chase a decoy while the plane is hidden
  var t = 0, score = 0, ringsHit = 0, ringDone = [], hornCd = 0, splatT = 0;
  var bridgeDone = false, underBridge = false, birdHits = 0, smooth = false, endT = 0;
  var toastT = 0, hinted = {}, last = 0, muted = false, splatted = false, grace = 0;
  var input = { x: 0, y: 0, throttle: C.start.throttle, horn: false };

  function safe(fn) { try { return fn(); } catch (e) { /* audio and storage are optional */ } }
  // play a sound if this build of the audio module has it
  function snd(name, a, b) { try { var f = BS.Audio && BS.Audio[name]; if (f) f.call(BS.Audio, a, b); } catch (e) {} }
  var gearWas = true;

  function toast(text, secs) {
    var el = $('toast'); el.textContent = text; el.style.opacity = 1; toastT = secs || 1.6;
  }
  function hint(key, text, secs) { if (birdView()) return; if (!hinted[key]) { hinted[key] = 1; toast(text, secs || 2.4); } }

  function start() {
    var stage = $('stage');
    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    if (BS.World.setupRenderer) BS.World.setupRenderer(renderer);
    stage.appendChild(renderer.domElement);
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(62, 1, 1, 7000);
    BS.World.build(scene);
    BS.PlaneView.build(scene);
    BS.Birds.init(scene);
    BS.FX.init(scene);
    BS.Atmos.init(scene);
    if (BS.Cover) BS.Cover.init(scene);
    if (BS.Obstacles) BS.Obstacles.init(scene);
    if (BS.PowerFX) BS.PowerFX.init(scene);
    if (BS.World.depRunway) C.start.throttle = 0;              // start parked: the pilot pushes the levers
    if (BS.Instruments) { BS.Instruments.init($('instr')); BS.Instruments.setVisible(false); }
    BS.Input.init($('controls'));
    BS.Input.setVisible(false);
    if (BS.BirdUI) { BS.BirdUI.init($('birdui')); BS.BirdUI.setVisible(false); }
    resize();
    window.addEventListener('resize', resize);
    window.addEventListener('orientationchange', function () { setTimeout(resize, 250); });

    $('btnFly').addEventListener('click', begin);
    $('btnAgain').addEventListener('click', function () { if (linkedResult) BS.Net.next(); else begin(); });
    $('btnMenu').addEventListener('click', toMenu);
    var quitT = 0;                                             // two taps, so a stray thumb cannot end a flight
    function calmQuit() { clearTimeout(quitT); $('btnQuit').classList.remove('ask'); $('btnQuit').setAttribute('aria-label', 'Quit to menu'); }
    $('btnQuit').addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    $('btnQuit').addEventListener('click', function () {
      this.blur();
      if (!this.classList.contains('ask')) { this.classList.add('ask'); this.setAttribute('aria-label', 'Tap again to quit'); quitT = setTimeout(calmQuit, 3000); return; }
      calmQuit(); $('toast').style.opacity = 0;
      if (link) BS.Net.leave(); else { endLink(); toMenu(); }
    });
    safe(function () { var v = localStorage.getItem('birdstrike-plane'); if (v !== null) planeIx = +v || 0; });
    safe(function () { livery = +(localStorage.getItem('birdstrike-livery') || 0) || 0; });
    safe(function () { role = localStorage.getItem('birdstrike-role') === 'birds' ? 'birds' : 'pilot'; myFlock = Math.abs(+localStorage.getItem('birdstrike-flock') || 0) % 3 | 0; });
    safe(function () { muted = localStorage.getItem('birdstrike-sound') === 'off'; BS.Input.invert = localStorage.getItem('birdstrike-stick') === 'push'; });
    canBird = !!(BS.BirdUI && BS.Birds.setPlayer && BS.AutoPilot);
    if (!canBird) { role = 'pilot'; $('roles').style.display = 'none'; }
    applyPlane();
    showLivery = function () {
      if (!BS.PlaneView.setLivery) return;
      var n = BS.PlaneView.liveryNames.length;
      livery = ((livery % n) + n) % n; BS.PlaneView.setLivery(livery); paintMenu();
    };
    buildMenus();
    showLivery();
    // ability button: the stored one-use ring power-up
    function press(id, fn) { $(id).addEventListener('pointerdown', function (e) { e.preventDefault(); e.stopPropagation(); fn(); }); }
    press('btnPower', function () { wantPower = true; });
    window.addEventListener('keydown', function (e) { if (birdView()) return; if ((e.code === 'Space' || e.code === 'KeyE') && !e.repeat) wantPower = true; });
    Array.prototype.forEach.call(document.querySelectorAll('button'), function (b) { b.addEventListener('click', function () { snd('click'); }); });
    if (BS.Net && BS.Net.init) BS.Net.init(netHooks()); else $('btnTogether').style.display = 'none';
    resetFlight();
    last = performance.now();
    requestAnimationFrame(frame);
  }

  // ---- menus ---------------------------------------------------------------
  var canBird = true, howRole = 'pilot', calm = false;
  var FLOCK_INFO = [['Frenzy', 'A burst of speed to run it down'], ['Screech', 'Jams the plane\u2019s shield'], ['Heavy hit', 'One strike that does extra damage']];
  var PAINT = [['#F7F7F2', '#E23A2E'], ['#1C2C5E', '#F2B632'], ['#0F8F8C', '#FF8A2A']];
  var HOW = {
    pilot: [['Steer', 'Right thumb. Pull down to climb.'], ['Thrust', 'Left levers. Push up to take off.'], ['Barrel roll', 'Hold the stick right over. Birds cannot hit you mid-roll.'],
      ['Rings', '14 rings, in new spots every match. Each gives a random ability to use once: shield, boost, air burst, ghost, repair, slow birds or mini plane. Smoke joins in when friends are the birds.'], ['Hide', 'Clouds, the bridge and skimming the sea all hide you.'],
      ['Fly low', 'You go faster and birds miss more.'], ['Land', 'Ease the thrust back for the runway.'], ['Keyboard', 'Arrows steer, R and F thrust, Space ability.']],
    birds: [['Ambush', 'Pick your spot and height on the map, then GO.'], ['Steer', 'Right thumb. Pull down to climb.'], ['Boost', 'Hold it to fly much faster, but you turn a little wider. It recharges when you let go.'],
      ['Ability', 'Fury fills as you attack, then powers your flock\u2019s ability.'], ['Re-form', 'Missed? Tap RE-FORM to start a new ambush.']]
  };
  function save(key, v) { safe(function () { localStorage.setItem('birdstrike-' + key, v); }); }
  function press1(el, on) { el.setAttribute('aria-pressed', on ? 'true' : 'false'); }
  function each(id, fn) { Array.prototype.forEach.call($(id).children, fn); }
  function use(id) { return '<svg aria-hidden="true" fill="currentColor"><use href="#' + id + '"/></svg>'; }
  function tile(host, html, fn) { var b = document.createElement('button'); b.className = 'tile'; b.innerHTML = html; b.addEventListener('click', fn); $(host).appendChild(b); }

  function setPlane(i) { planeIx = i; applyPlane(); save('plane', planeIx); resetFlight(); }
  function setRole(r) { role = r; howRole = r; save('role', r); buildPicks(); paintMenu(); }
  function buildPicks() {
    var birds = role === 'birds'; $('picks').textContent = '';
    $('picks').setAttribute('aria-label', birds ? 'Your flock' : 'Your plane');
    if (birds) FLOCK_NAMES.forEach(function (n, i) { tile('picks', use('b-' + i) + n, function () { myFlock = i; save('flock', i); paintMenu(); }); });
    else BS.PLANES.forEach(function (P, i) { tile('picks', use('p-' + i) + P.name, function () { setPlane(i); }); });
  }
  function buildMenus() {
    howRole = role;
    safe(function () { calm = matchMedia('(prefers-reduced-motion: reduce)').matches; });
    $('rolePilot').addEventListener('click', function () { setRole('pilot'); });
    $('roleBirds').addEventListener('click', function () { setRole('birds'); });
    buildPicks();
    if (BS.PlaneView.setLivery) BS.PlaneView.liveryNames.forEach(function (n, i) {
      var c = PAINT[i] || PAINT[0];
      tile('liveries', '<span class="paint" style="background:linear-gradient(' + c[0] + ' 55%,' + c[1] + ' 55%)"></span>' + n.replace('&', 'and'), function () { livery = i; showLivery(); save('livery', i); });
    }); else $('paintRow').style.display = 'none';
    $('btnMute').addEventListener('click', function () { muted = !muted; save('sound', muted ? 'off' : 'on'); safe(function () { BS.Audio.setMuted(muted); }); paintMenu(); });
    $('stickPull').addEventListener('click', function () { BS.Input.invert = false; save('stick', 'pull'); paintMenu(); });
    $('stickPush').addEventListener('click', function () { BS.Input.invert = true; save('stick', 'push'); paintMenu(); });
    $('btnSettings').addEventListener('click', function () { $('menu').style.display = 'none'; $('settings').style.display = 'flex'; showHow(false); $('setClose').focus({ preventScroll: true }); });
    $('setClose').addEventListener('click', closeSettings);
    $('btnHow').addEventListener('click', function () { showHow(true); $('howBack').focus({ preventScroll: true }); });
    $('howBack').addEventListener('click', function () { showHow(false); $('btnHow').focus({ preventScroll: true }); });
    if (!canBird) $('howRoles').style.display = 'none';
    each('howRoles', function (b, i) { b.addEventListener('click', function () { howRole = i ? 'birds' : 'pilot'; showHow(true); }); });
    window.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape' || $('settings').style.display !== 'flex') return;
      if ($('setHow').style.display === 'none') closeSettings(); else $('howBack').click();
    });
  }
  function closeSettings() { $('settings').style.display = 'none'; $('menu').style.display = 'flex'; $('btnSettings').focus({ preventScroll: true }); }
  function showHow(on) {
    $('setMain').style.display = on ? 'none' : ''; $('setHow').style.display = on ? '' : 'none'; $('howBack').style.display = on ? '' : 'none';
    $('setTitle').textContent = on ? 'How to fly' : 'Settings'; $('setCard').classList.toggle('wide', on);
    each('howRoles', function (b, i) { press1(b, (howRole === 'birds') === !!i); });
    $('howBody').innerHTML = HOW[howRole].map(function (h) {
      return '<div><dt>' + h[0] + '</dt><dd>' + (h[0] === 'Steer' && BS.Input.invert ? 'Right thumb. Push up to climb.' : h[1]) + '</dd></div>';
    }).join('');
  }
  // show what is picked, everywhere it is shown
  function paintMenu() {
    var birds = role === 'birds', P = BS.PLANES[planeIx], F = FLOCK_INFO[myFlock];
    $('menu').classList.toggle('birds', birds);
    press1($('rolePilot'), !birds); press1($('roleBirds'), birds);
    each('picks', function (b, i) { press1(b, i === (birds ? myFlock : planeIx)); });
    each('liveries', function (b, i) { press1(b, i === livery); });
    $('facts').innerHTML = birds ? '<div><strong>' + F[0] + '</strong>' + F[1] + '</div>'
      : '<div class="bars">' + ['Speed', 'Agility', 'Hull'].map(function (n, i) {
        var v = P.bars[i]; return '<div role="img" aria-label="' + n + ' ' + v + ' of 3">' + n + '<i>' + [1, 2, 3].map(function (q) { return '<b' + (q <= v ? ' class="on"' : '') + '></b>'; }).join('') + '</i></div>';
      }).join('') + '</div>';
    $('btnFly').textContent = birds ? 'Hunt' : 'Fly';
    $('btnMute').setAttribute('aria-checked', muted ? 'false' : 'true');
    press1($('stickPull'), !BS.Input.invert); press1($('stickPush'), BS.Input.invert);
  }
  function toMenu() { $('result').style.display = 'none'; mode = 'menu'; resetFlight(); layout(); $('menu').style.display = 'flex'; }

  // While a menu is up, slide the picture into the space the menu leaves free.
  var shifted = false;
  function shiftView(x, y) {
    var w = window.innerWidth, h = window.innerHeight;
    camera.setViewOffset(w, h, -x * w, -y * h, w, h); shifted = true;
  }
  function unshift() { if (shifted) { shifted = false; camera.clearViewOffset(); } }
  // Beauty shot of the parked plane, tail towards us and nose towards the course. A chosen flock hovers over it.
  var hover = [];
  function menuCamera(dt, time) {
    var w = window.innerWidth, h = window.innerHeight, tall = w < h, small = h < 480, birds = role === 'birds' && canBird, info = BS.PlaneView.getModelInfo ? BS.PlaneView.getModelInfo() : null;
    var size = 10 + (info ? info.length : 20) * 0.62, a = 0.86 + (calm ? 0 : Math.sin(time * 0.16) * 0.09);
    var span = tall ? 0.84 * w : 0.5 * w, d = Math.min(size * h / (0.76 * span), 95);   // 0.76: 2 x tan of half the 42 degree lens
    if (small) d *= 1.12; if (birds) d *= 1.1;
    camera.up.set(0, 1, 0);
    camera.position.set(s.x + Math.sin(a) * d, s.y + d * 0.17, s.z + Math.cos(a) * d);
    camera.lookAt(s.x, s.y + 1.5, s.z);
    if (camera.fov !== 42) camera.fov = 42;
    if (tall) shiftView(0, birds ? -0.08 : -0.12); else shiftView(0.19, small ? (birds ? 0.03 : -0.02) : 0.03);
    if (!BS.Birds.applySnapshot) return;
    for (var i = 0; i < BS.Birds.flocks.length; i++) hover[i] = birds && i === myFlock ? [1, s.x + 1, s.y + size * (small ? 0.42 : 0.55), s.z - 4, 0.75, 0, 0, 7] : [0, 0, 0, 0];
    BS.Birds.viewFlock = birds ? myFlock : -1;                     // no marker ring round it
    BS.Birds.applySnapshot(hover.slice(), dt, s);
  }

  function layout() {
    var portrait = window.innerWidth < window.innerHeight;
    var flying = mode === 'fly' || mode === 'rollout' || mode === 'takeoff', bv = birdView();
    document.body.classList.toggle('portrait', portrait);
    document.body.classList.toggle('has-instr', !!BS.Instruments && !portrait && !bv);
    if (BS.Instruments) BS.Instruments.setVisible(flying && !portrait && !bv);
  }
  function resize() {
    layout();
    var w = window.innerWidth, h = window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }

  // copy the chosen plane's numbers over the flight dials and swap the model
  function applyPlane() {
    planeIx = ((planeIx % BS.PLANES.length) + BS.PLANES.length) % BS.PLANES.length;
    var P = BS.PLANES[planeIx], k;
    for (k in P) if (typeof P[k] === 'number' && k in C) C[k] = P[k];
    ROTATE = P.rotate; hullMax = P.hull; baseDrag = C.dragK; baseHit = C.hitRadius; baseThrust = C.thrust;
    if (BS.PlaneView.setModel) BS.PlaneView.setModel(planeIx);
    if (BS.PlaneView.getModelInfo && BS.Atmos.setTip) { var m = BS.PlaneView.getModelInfo(); if (m) BS.Atmos.setTip(m.tipX, m.tipY, m.tipZ); }
    paintMenu();
  }

  function resetFlight() {
    s = BS.Flight.createState();
    if (BS.Rings) safe(function () { BS.Rings.deal(link ? BS.Net.matchSeed : Math.floor(Math.random() * 4294967296)); });   // new spots each match
    var dep = BS.World.depRunway;
    if (dep) {                     // parked at the start of the departure runway
      s.x = (dep.x0 + dep.x1) / 2; s.z = dep.zStart - 30; s.y = dep.y + C.wheelHeight;
      s.speed = 0; s.pitch = 0; s.roll = 0; s.yaw = 0; s.throttle = 0; s.onGround = true; s.vy = 0;
    }
    C.dragK = baseDrag; C.hitRadius = baseHit; C.thrust = baseThrust; boostT = 0; lowF = 0; highF = 0;
    rollT = 0; shieldT = 0; dodges = 0; skimT = 0; landedOn = 'runway'; hardLanding = false;
    slowT = 0; miniT = 0; smokeT = 0; powerDials();
    closeShaves = 0; spinT = 0; power = null; wantPower = false; if (BS.PowerFX) BS.PowerFX.reset(); $('abil').style.display = 'none';
    birdScore = 0; nearMiss = 0; myStrikes = 0; myBumps = 0;
    BS.Birds.computer = !link || !!BS.Net.computerBirds;          // co-op: only friends' flocks, unless the pilot adds the rest
    if (link && BS.Birds.setPlayers) BS.Birds.setPlayers(linkFlocks);
    else if (BS.Birds.setPlayer) BS.Birds.setPlayer(birdMode() ? myFlock : -1);
    if (BS.AutoPilot) BS.AutoPilot.reset();
    if (BS.BirdUI) { BS.BirdUI.reset(); if (BS.BirdUI.cameraSnap) BS.BirdUI.cameraSnap(); }
    input.x = 0; input.y = 0; s.gearDown = true; gearWas = true; snd('takeoffRumble', 0); snd('cover', 0);
    airT = 0; lastWarn = ''; hull = hullMax; hideT = 0; decoy = null; coverKind = null; bumps = 0;
    if (BS.Cover) BS.Cover.clear();
    if (BS.Obstacles) BS.Obstacles.reset();
    $('cover').style.display = 'none';
    t = 0; score = 0; ringsHit = 0; hornCd = 0; splatT = 0; birdHits = 0;
    bridgeDone = false; underBridge = false; smooth = false; splatted = false; hinted = {}; grace = 0;
    ringDone = BS.World.rings.map(function () { return false; }); ringHit = ringDone.slice(); remote = null;
    BS.World.reset(); BS.Birds.reset(); BS.PlaneView.reset(); BS.PlaneView.setVisible(true);
    BS.Atmos.reset();
    BS.Input.reset();
    $('splat').style.opacity = 0;
    BS.Chase.snap(camera, s);
    BS.PlaneView.update(s, 0);
  }

  function begin() {
    link = null; linkedResult = false; $('btnSolo').style.display = 'none'; $('btnMenu').style.display = ''; BS.Birds.viewFlock = -1;
    safe(function () { BS.Audio.init(); BS.Audio.setMuted(muted); });
    resetFlight();
    $('menu').style.display = 'none'; $('settings').style.display = 'none'; $('result').style.display = 'none'; unshift();
    $('hud').style.display = 'flex';
    BS.Input.setVisible(!birdMode());
    if (BS.BirdUI) BS.BirdUI.setVisible(birdMode());
    if (birdMode()) { mode = BS.World.depRunway ? 'takeoff' : 'fly'; toast('Pick your ambush spot, then GO', 3); layout(); return; }
    if (BS.World.depRunway) { mode = 'takeoff'; toast('Push the thrust levers up to take off', 3); }
    else { mode = 'fly'; toast('GO! Fly through the rings', 2.2); }
    layout();
  }

  // ---- rules -------------------------------------------------------------
  function engines() { return (s.engL ? 1 : 0) + (s.engR ? 1 : 0); }

  function birdHit(ev) {
    var mine = birdMode() && ev.player, who = link && ev.player ? BS.Net.nameAt(ev.flock) : null, tag = who ? ': ' + who : '';
    function score4(what, pts) { if (mine) birdScore += pts; if (who) BS.Net.credit(ev.flock, what, pts); }
    function tell(type, b) { if (link) BS.Net.event(type, ev.flock, b); }
    if (rollT > 0 || shieldT > 0) {                              // rolled clear, or shielded by a ring
      if (grace <= 0) { grace = 1.2; dodges++; score += 5; snd('whoosh'); toast(rollT > 0 ? 'DODGED! +5' : 'SHIELDED! +5', 1); tell('dodge', rollT > 0 ? 0 : 1); }
      return;
    }
    if (grace > 0) return;          // a short breather after each strike
    grace = 4;
    BS.Chase.shake(2);
    snd('hit', typeof ev.flock === 'number' ? ev.flock % 3 : undefined);
    var side = Math.random() < 0.5 ? -1 : 1;
    BS.Flight.shove(s, side * 9, -6, 0, side * 1.5, -0.3);      // every hit jolts the plane
    var n = engines(), kind = typeof ev.flock === 'number' ? ev.flock % 3 : 0;
    // every hit costs health. Each flock also has a speciality:
    // 0 seagulls knock the plane about, 1 galahs blind the pilot, 2 pelicans hit hardest and can stop an engine
    birdHits++; hull = Math.max(0, hull - (ev.heavy ? C.heavyDamage : C.birdDamage[kind]));
    if (mine) myStrikes++;
    score4('st', 15 + (hull <= 0 ? 40 : 0)); tell('strike', hull);
    if (hull <= 0) return crash('One bird strike too many: the ' + BS.PLANES[planeIx].name + ' could not take any more.');
    var lucky = Math.random() < 0.65;                            // the speciality does not come off every time
    if (kind === 0 && lucky) {
      bumps++;
      BS.Flight.shove(s, side * 38, -30, 0, side * 4, -1.2);
      if (mine) myBumps++; score4('bu', 5); tell('bump');
      snd('bump'); toast('SEAGULL SWOOP!' + tag, 1.2);
    } else if (kind === 1 && lucky) {
      splat(); snd('splat'); toast('SPLAT!' + tag, 1.4);
    } else if (kind === 2 && (ev.heavy || Math.random() < 0.4) && (n === 2 || (n === 1 && Math.random() < 0.25))) {
      var left = n === 2 ? Math.random() < 0.5 : s.engL;
      if (left) s.engL = false; else s.engR = false;
      snd('engineFail'); tell('engine');
      toast(engines() === 0 ? 'BOTH ENGINES OUT: GLIDE!' : (left ? 'LEFT' : 'RIGHT') + ' ENGINE OUT!' + tag, 2.2);
    } else {
      BS.Flight.shove(s, side * 18, -14, 0, side * 2.2, -0.6);
      toast('BIRD STRIKE!' + tag, 1.4);
    }
  }

  // the next ability out of the bag. Smoke only blinds people, and the computer pilot spends its ability at once,
  // so each is skipped when it would do nothing.
  function dealPower() {
    var i, j, k, p;
    for (k = 0; k < 2; k++) {
      for (i = bag.length - 1; i >= 0; i--) {
        p = bag[i];
        if (p === 'smoke' && !birdMode() && !(link && linkFlocks.length)) continue;
        if (p === 'repair' && birdMode() && hull >= hullMax && engines() === 2) continue;
        bag.splice(i, 1); return p;
      }
      bag = RING_POWER.slice();
      for (i = bag.length - 1; i > 0; i--) { j = Math.floor(Math.random() * (i + 1)); p = bag[i]; bag[i] = bag[j]; bag[j] = p; }
    }
    return 'shield';
  }
  // pass the running abilities on to the birds and the plane model
  function powerDials() {
    BS.Birds.slow = slowT > 0 ? SLOW : 1; BS.Birds.small = miniT > 0 ? MINI : 1;
    if (s) s.small = miniT > 0 ? MINI : 1;
  }
  // start the clock of a timed ability: on the pilot's device, and on a friend's when it hears about it
  function startTimed(p) {
    if (p === 'slow') slowT = SLOW_TIME; else if (p === 'mini') miniT = MINI_TIME; else if (p === 'smoke') smokeT = SMOKE_TIME;
  }
  function timedPowers(dt) {
    if (slowT > 0) slowT -= dt; if (miniT > 0) miniT -= dt; if (smokeT > 0) smokeT -= dt;
    if (mode !== 'fly') slowT = miniT = smokeT = 0;
    powerDials();
    if (!BS.PowerFX || !BS.PowerFX.smoke) return;
    var blind = 0, p = smokeT > 0 && birdView() ? (link ? BS.Birds.players[myFlock4] : BS.Birds.player) : null;
    if (p && (p.phase === 'fly' || p.phase === 'dive')) {        // thick up close, thinning out to the edge of its range
      blind = Math.max(0, Math.min(0.94, 1.5 * (1 - Math.hypot(p.x - s.x, p.y - s.y, p.z - s.z) / SMOKE_RANGE)));
    }
    BS.PowerFX.smoke(dt, s, smokeT > 0, blind);
  }

  // spend the stored ring power-up
  function usePower() {
    var p = power; power = null; if (!p) return;
    if (link) BS.Net.event('power', RING_POWER.indexOf(p));
    if (p === 'shield') { shieldT = SHIELD_TIME; toast('SHIELD UP', 1.2); snd('ring'); }
    else if (p === 'boost') { boostT = BOOST_TIME; toast('SPEED BOOST', 1.2); snd('whoosh'); }
    else if (p === 'ghost') { hideT = Math.max(hideT, GHOST_POWER); toast('GHOST: birds cannot see you', 1.4); snd('whoosh'); }
    else if (p === 'repair') {
      var dead = engines() < 2, fix = Math.min(hullMax - hull, Math.ceil(hullMax * REPAIR));
      hull += fix; s.engL = s.engR = true; if (splatT > 0.6) splatT = 0.6;
      toast(dead ? 'REPAIRED: engines back on' : fix ? 'REPAIRED +' + fix : 'ALREADY IN TOP SHAPE', 1.4); snd('ring');
    }
    else if (p === 'slow') { startTimed(p); toast('SLOW BIRDS', 1.2); snd('whoosh'); }
    else if (p === 'mini') { startTimed(p); toast('MINI PLANE: hard to hit', 1.4); snd('whoosh'); }
    else if (p === 'smoke') { startTimed(p); toast('SMOKE SCREEN', 1.2); snd('whoosh'); }
    else {
      var hr = C.hornRadius; C.hornRadius = BURST_RANGE; var blown = BS.Birds.horn(s); C.hornRadius = hr;
      BS.Chase.shake(0.5); snd('whoosh'); toast(blown ? 'AIR BURST x' + blown : 'AIR BURST: none in range', 1.2);
      if (BS.PowerFX) BS.PowerFX.burst(s, BURST_RANGE);
    }
  }
  function abilityUI() {
    var show = !birdView() && mode === 'fly';
    $('abil').style.display = show ? 'block' : 'none';
    if (!show) return;
    var bp = $('btnPower'), name, sub, live = '';
    if (spinT > 0) { name = POWER_NAME[RING_POWER[Math.floor(spinT * 12) % RING_POWER.length]]; sub = '...'; }
    else if (power) { name = POWER_NAME[power]; sub = 'tap to use'; }
    else if (shieldT > 0) { name = Math.ceil(shieldT) + 's'; sub = 'shield'; live = 'shield'; }
    else if (boostT > 0) { name = Math.ceil(boostT) + 's'; sub = 'boost'; live = 'boost'; }
    else if (miniT > 0) { name = Math.ceil(miniT) + 's'; sub = 'mini plane'; live = 'mini'; }
    else if (slowT > 0) { name = Math.ceil(slowT) + 's'; sub = 'slow birds'; live = 'slow'; }
    else if (smokeT > 0) { name = Math.ceil(smokeT) + 's'; sub = 'smoke'; live = 'smoke'; }
    else { name = 'EMPTY'; sub = 'fly through a ring'; }
    bp.classList.toggle('ready', !!power && spinT <= 0); bp.classList.toggle('cool', !power && !live);
    if (bp.firstElementChild.textContent !== name) bp.firstElementChild.textContent = name;
    if (bp.lastElementChild.textContent !== sub) bp.lastElementChild.textContent = sub;
  }

  function splat() {
    var el = $('splat'); el.innerHTML = ''; splatT = SPLAT_TIME; splatted = true;
    if (birdView()) return;                                      // it is the pilot who is blinded, not the birds
    // one blob in each part of the screen, the first right in the middle, with thin gaps left to peek through
    for (var i = 0; i < 11; i++) {
      var b = document.createElement('i'), size = i ? 30 + Math.random() * 22 : 46, c = (i - 1) % 5, r = i > 5 ? 1 : 0;
      b.style.width = size + 'vmin'; b.style.height = size * (0.8 + Math.random() * 0.4) + 'vmin';
      b.style.left = 'calc(' + (i ? 8 + c * 21 + (Math.random() - 0.5) * 10 : 50) + '% - ' + size / 2 + 'vmin)';
      b.style.top = 'calc(' + (i ? 26 + r * 46 + (Math.random() - 0.5) * 16 : 46) + '% - ' + size / 2 + 'vmin)';
      b.style.transform = 'rotate(' + Math.random() * 360 + 'deg)';
      el.appendChild(b);
    }
    el.style.opacity = 0.97;
  }

  function crash(why) {
    if (mode !== 'fly' && mode !== 'rollout' && mode !== 'takeoff') return;
    mode = 'ending'; endT = 1.6;
    BS.PlaneView.explode(scene, s); BS.PlaneView.setVisible(false);
    BS.Chase.shake(2.2);
    safe(function () { BS.Audio.crash(); BS.Audio.stallWarn(false); BS.Audio.engine(0, 0, 0); });
    BS.Atmos.silence(); snd('takeoffRumble', 0);
    finish.pending = { ok: false, why: why };
  }

  function finish(ok, why) {
    mode = 'done'; $('toast').style.opacity = 0;
    BS.Input.setVisible(false);
    if (BS.BirdUI) BS.BirdUI.setVisible(false);
    if (BS.Instruments) BS.Instruments.setVisible(false);
    $('hud').style.display = 'none'; $('warn').style.display = 'none'; $('splat').style.opacity = 0; $('abil').style.display = 'none';
    $('cover').style.display = 'none'; if (BS.Cover) BS.Cover.clear();
    safe(function () { BS.Audio.stopAll(); });
    BS.Atmos.silence(); snd('takeoffRumble', 0); snd('cover', 0); snd(ok ? 'win' : 'lose');
    var S = C.score, rows = [['Rings ' + ringsHit + ' of ' + BS.World.rings.length, ringsHit * S.ring]];
    if (underBridge) rows.push(['Under the bridge', S.bridge]);
    if (ok) {
      rows.push([landedOn === 'grass' ? 'Landed on the grass' : 'Landed on the runway', landedOn === 'grass' ? Math.round(S.landing / 2) : S.landing]);
      if (smooth) rows.push(['Smooth touchdown', S.smooth]);
      var sys = engines() + (splatT <= 0 ? 1 : 0);
      if (sys) rows.push([sys + ' of 3 systems working', sys * S.system]);
      if (hull > 0) rows.push(['Health left: ' + hull + ' of ' + hullMax, Math.ceil(hull / hullMax * 3) * S.system]);
    }
    if (closeShaves) rows.push(['Close shaves: ' + closeShaves, closeShaves * 5]);
    if (dodges) rows.push(['Birds dodged: ' + dodges, dodges * 5]);
    rows.push(['Bird strikes taken', birdHits + (bumps ? ' (+' + bumps + ' bumps)' : '')]);
    if (birdMode()) {
      rows = [['Strikes by your flock: ' + myStrikes, myStrikes * 15], ['Bumps: ' + myBumps, myBumps * 5], ['Near misses: ' + nearMiss, nearMiss * 3]];
      if (!ok) rows.push(['Plane brought down', birdScore - myStrikes * 15 - myBumps * 5 - nearMiss * 3 > 0 ? 40 : 0]);
      rows.push(['Plane health left', hull + ' of ' + hullMax]);
      why = ok ? 'The plane made it to the runway. Ambush it earlier next time.' : 'The plane is down. ' + why;
    }
    if (link === 'pilot') return finishLinked(ok, why, rows);
    var total = 0, html = '';
    rows.forEach(function (r) {
      if (typeof r[1] === 'number') total += r[1];
      html += '<li><span>' + r[0] + '</span><b>' + (typeof r[1] === 'number' ? '+' + r[1] : r[1]) + '</b></li>';
    });
    $('rList').innerHTML = html;
    $('rTitle').textContent = birdMode() ? (ok ? 'IT GOT AWAY' : 'PLANE DOWN!') : (ok ? 'LANDED!' : 'CRASHED');
    $('rTitle').className = (birdMode() ? !ok : ok) ? 'good' : 'bad';
    $('btnAgain').textContent = birdMode() ? 'Hunt again' : 'Fly again';
    $('rWhy').textContent = why;
    var best = total, was = 0;
    safe(function () {
      var key = birdMode() ? 'birdstrike-best-birds' : 'birdstrike-best';
      was = +(localStorage.getItem(key) || 0); best = Math.max(total, was);
      localStorage.setItem(key, best);
    });
    $('rTotal').innerHTML = total + '<small>points</small>'; $('rTotal').style.display = '';
    $('rBest').textContent = total > was ? 'New best on this device' : 'Best on this device: ' + best;
    $('result').style.display = 'flex';
  }

  // ---- co-op -------------------------------------------------------------
  var linkFlocks = [], linkedResult = false;
  function finishLinked(ok, why, rows) {
    var total = 0; rows.forEach(function (r) { if (typeof r[1] === 'number') total += r[1]; });
    showLinked(BS.Net.endFlight({ ok: ok, why: why, total: total, rings: ringsHit, hull: hull, hullMax: hullMax }), true);
    snd(ok ? 'win' : 'lose');
  }
  // the shared result: the same numbers on every screen, titled from this player's side
  function showLinked(R, pilot) {
    endLink(); if (!R) return;
    linkedResult = true; mode = 'done';
    $('rTitle').textContent = R.ok ? (pilot ? 'LANDED!' : 'IT GOT AWAY') : (pilot ? 'BROUGHT DOWN' : 'PLANE DOWN!');
    $('rTitle').className = R.ok === pilot ? 'good' : 'bad';
    $('rWhy').textContent = R.why;
    BS.Net.resultRows(R, $('rList'));
    $('rBest').textContent = 'Everyone gets a turn in the pilot\'s seat.';
    $('btnAgain').textContent = BS.Net.nextLabel(); $('btnSolo').style.display = ''; $('btnMenu').style.display = 'none'; $('rTotal').style.display = 'none';
    $('result').style.display = 'flex';
  }
  // hand the screen back after a linked flight, and put this player's own plane and colours back
  function endLink() {
    link = null; linkFlocks = [];
    if (mySetup) { planeIx = mySetup[0]; livery = mySetup[1]; mySetup = null; applyPlane(); showLivery(); }
    BS.Birds.viewFlock = -1;
    BS.Input.setVisible(false); if (BS.BirdUI) BS.BirdUI.setVisible(false); if (BS.Instruments) BS.Instruments.setVisible(false);
    ['hud', 'warn', 'abil', 'cover'].forEach(function (id) { $(id).style.display = 'none'; });
    $('splat').style.opacity = 0; if (BS.Cover) BS.Cover.clear();
    safe(function () { BS.Audio.stopAll(); }); BS.Atmos.silence(); snd('takeoffRumble', 0); snd('cover', 0);
  }
  function netHooks() {
    return {
      startPilot: function (flocks) {
        begin(); link = 'pilot'; linkFlocks = flocks; resetFlight();
        BS.Input.setVisible(true); if (BS.BirdUI) BS.BirdUI.setVisible(false);
        mode = BS.World.depRunway ? 'takeoff' : 'fly'; toast('Push the thrust levers up to take off', 3); layout();
      },
      startBird: function (flock) {
        mySetup = mySetup || [planeIx, livery];
        begin(); link = 'bird'; linkFlocks = [flock]; myFlock4 = flock; BS.Birds.viewFlock = flock; resetFlight();
        BS.Input.setVisible(false); if (BS.BirdUI) BS.BirdUI.setVisible(true);
        mode = 'takeoff'; toast('Pick your ambush spot, then GO', 3); layout();
      },
      flocks: function (list) { linkFlocks = list; BS.Birds.setPlayers(list); },   // somebody joined, left or came back
      stop: function () { linkedResult = false; $('result').style.display = 'none'; endLink(); mode = 'menu'; resetFlight(); layout(); },
      result: function (R) { showLinked(R, false); snd(R.ok ? 'lose' : 'win'); },
      toast: toast,
      unlock: function () { safe(function () { BS.Audio.init(); BS.Audio.setMuted(muted); }); },
      planeName: function () { return 'Plane: ' + BS.PLANES[planeIx].name; },
      cyclePlane: function () { setPlane((planeIx + 1) % BS.PLANES.length); }
    };
  }
  var myFlock4 = 0, SNAP = { s: null };
  // the pilot's device tells the others what is going on, about 20 times a second
  function shareFlight() {
    if (!BS.Net.pilotDue()) return;
    var i, a = 0, b = 0; for (i = 0; i < ringDone.length; i++) { if (ringDone[i]) a |= 1 << i; if (ringHit[i]) b |= 1 << i; }
    SNAP.s = s; SNAP.mode = mode; SNAP.clock = last / 1000; SNAP.t = t; SNAP.hull = hull; SNAP.hullMax = hullMax; SNAP.score = score; SNAP.passed = a; SNAP.hit = b;
    SNAP.hide = hideT; SNAP.shield = shieldT; SNAP.boost = boostT; SNAP.cover = coverKind; SNAP.plane = planeIx; SNAP.livery = livery;
    BS.Net.sendFlight(SNAP, BS.Birds.snapshot());
  }
  function turnTo(a, b, k) { var d = b - a; return a + Math.atan2(Math.sin(d), Math.cos(d)) * k; }

  // A bird's device: no rules here. Ease the plane towards where the pilot's device says it is now,
  // carrying it along at its last known speed between updates.
  function remoteStep(dt) {
    var f = BS.Net.flight(), i, k, age, dx, dy, dz, W = BS.World;
    if (mode !== 'ending') BS.Net.sendInput(BS.BirdUI ? BS.BirdUI.get() : null);
    if (!f) return;
    if (f.plane !== planeIx || f.livery !== livery) { planeIx = f.plane; livery = f.livery; applyPlane(); showLivery(); }
    age = Math.min(f.age, 0.4); k = f.age < 0.4 ? dt : 0;
    s.x += f.vx * k; s.y += f.vy * k; s.z += f.vz * k;
    dx = f.x + f.vx * age - s.x; dy = f.y + f.vy * age - s.y; dz = f.z + f.vz * age - s.z;
    if (!remote || dx * dx + dy * dy + dz * dz > 14400) {        // first look, or a long silence: jump there
      s.x += dx; s.y += dy; s.z += dz; s.yaw = f.yaw; s.pitch = f.pitch; s.roll = f.roll;
      if (!remote) { remote = { clock: f.clock, passed: 0, first: true }; if (BS.BirdUI && BS.BirdUI.cameraSnap) BS.BirdUI.cameraSnap(); BS.Chase.snap(camera, s); BS.Atmos.reset(); }
    } else { k = 1 - Math.exp(-9 * dt); s.x += dx * k; s.y += dy * k; s.z += dz * k; }
    k = 1 - Math.exp(-14 * dt); age = Math.min(age, 0.12);
    s.yaw = turnTo(s.yaw, f.yaw, k); s.pitch += (f.pitch + f.pitchVel * Math.cos(f.roll) * age - s.pitch) * k; s.roll = turnTo(s.roll, f.roll + f.rollVel * age, k);
    s.speed += (f.speed - s.speed) * k; s.throttle = f.throttle; s.vy = f.vy; s.rollVel = f.rollVel; s.pitchVel = f.pitchVel; s.stall = f.stall;
    s.engL = f.engL; s.engR = f.engR; s.flaps = f.flaps; s.gearDown = f.gearDown; s.onGround = f.onGround; s.rolling = f.rolling ? 1 : 0;
    // obstacle clock: runs on by itself, nudged to the pilot's
    remote.clock += dt; dx = f.clock + Math.min(f.age, 0.4) - remote.clock; remote.clock += Math.abs(dx) > 1 ? dx : dx * Math.min(1, dt * 4);
    t = f.t; hull = f.hull; hullMax = f.hullMax; score = f.score; hideT = f.hide; shieldT = f.shield; boostT = f.boost; coverKind = f.cover;
    birdScore = f.scores[myFlock4] || 0;
    if (f.passed !== remote.passed) {
      for (i = 0, ringsHit = 0; i < W.rings.length; i++) {
        if ((f.passed & 1 << i) && !ringDone[i]) { ringDone[i] = true; W.markRing(i, !!(f.hit & 1 << i)); }
        if (f.hit & 1 << i) ringsHit++;
      }
      remote.passed = f.passed;
    }
    if (f.mode !== mode && f.mode !== 'done') {
      if (f.mode === 'ending' && !remote.first) {
        BS.PlaneView.explode(scene, s); BS.Chase.shake(1); safe(function () { BS.Audio.crash(); });
        safe(function () { BS.Audio.engine(0, 0, 0); }); BS.Atmos.silence(); snd('takeoffRumble', 0);
      } else if (f.mode === 'fly' && !remote.first) toast('AIRBORNE: hunt it down', 2);
      else if (f.mode === 'rollout' && !remote.first) { BS.Atmos.touchdown(s); toast('It is down on the ground', 2); }
      if (f.mode === 'ending') BS.PlaneView.setVisible(false);
      mode = f.mode; layout();
    }
    remote.first = false;
    if (f.birds && BS.Birds.applySnapshot) safe(function () { BS.Birds.applySnapshot(f.birds, dt, s); });
    var ev = BS.Net.events(); if (ev) for (i = 0; i < ev.length; i++) remoteEvent(ev[i]);
    if (mode === 'fly') squawks(dt);
    if (MODES_LIVE[mode]) { safe(function () { BS.Audio.engine(s.speed, s.throttle, engines()); }); snd('takeoffRumble', mode === 'fly' ? 0 : s.speed); }
  }
  // what just happened, told from this flock's side
  function remoteEvent(e) {
    var me = e.a === myFlock4, who = me ? 'YOU' : BS.Net.flockOwner(e.a) || 'Computer birds';
    if (e.type === 'strike') { snd('hit', e.a >= 0 ? e.a % 3 : undefined); BS.Chase.shake(me ? 1 : 0.4); toast(me ? (e.b <= 0 ? 'YOU BROUGHT IT DOWN! +55' : 'STRIKE! +15') : who + ' struck the plane', me ? 1.6 : 1.3); }
    else if (e.type === 'bump') { snd('bump'); toast(me ? 'BUMP! +5' : who + ' bumped the plane', 1.2); }
    else if (e.type === 'dodge') { if (me) { snd('whoosh'); toast(e.b ? 'Its shield held' : 'It rolled clear', 1.2); } }
    else if (e.type === 'near') { if (me) toast('SO CLOSE! +3', 1); }
    else if (e.type === 'engine') snd('engineFail');
    else if (e.type === 'power') { snd('whoosh'); if (RING_POWER[e.a] === 'burst' && BS.PowerFX) BS.PowerFX.burst(s, BURST_RANGE); startTimed(RING_POWER[e.a]); toast(RING_POWER[e.a] === 'slow' ? 'The pilot slowed all the birds' : 'The pilot used ' + (POWER_NAME[RING_POWER[e.a]] || 'a power-up'), 1.2); }
  }

  // Ground roll and lift-off. Kept simple on purpose: accelerate, steer a little, pull back to rotate.
  function takeoffStep(dt) {
    var dep = BS.World.depRunway, inp = pilotInput(dt);
    s.throttle = inp.throttle;
    var acc = inp.throttle * C.thrust * (engines() / 2) - C.dragK * s.speed * s.speed - (inp.throttle < 0.05 ? 3 : 0.3);
    s.speed = Math.max(0, s.speed + acc * dt);
    s.yaw += inp.x * 0.22 * dt * Math.min(1, s.speed / 20);          // nose-wheel steering
    s.x += Math.sin(s.yaw) * s.speed * dt; s.z -= Math.cos(s.yaw) * s.speed * dt;
    s.y = dep.y + C.wheelHeight; s.vy = 0; s.roll = 0; s.onGround = true;
    var pull = inp.y > 0.15;
    var want = (s.speed > ROTATE * 0.85 && pull) ? 0.17 : 0;
    s.pitch += (want - s.pitch) * Math.min(1, dt * 2.2);
    if (s.speed > 3) hint('roll', 'Keep it straight down the runway', 2);
    if (s.speed > ROTATE) hint('rotate', 'Pull back to lift off!', 2.5);
    lastWarn = (s.speed > ROTATE && !pull) ? 'ROTATE: pull back' : '';
    var we = $('warn'); we.style.display = lastWarn ? 'block' : 'none'; if (lastWarn) we.textContent = lastWarn;
    safe(function () { BS.Audio.engine(s.speed, s.throttle, engines()); });
    snd('takeoffRumble', s.speed);
    birdInput(); BS.Birds.update(dt, 0, s, false);
    if (!BS.World.onDepRunway(s.x, s.z)) return crash(s.z < dep.zEnd ? 'You ran out of runway before lifting off.' : 'You veered off the runway on take-off.');
    if (s.speed >= ROTATE && pull && s.pitch > 0.12) {
      mode = 'fly'; s.onGround = false; airT = 0; snd('takeoffRumble', 0);
      toast('AIRBORNE! Fly through the rings', 2.4);
    }
  }

  // funny bird calls, only while a flock is boosting or attacking: the nearest one squawks, louder and more often the closer it gets
  function squawks(dt) {
    var i;
    callT -= dt;
    if (callT <= 0 && BS.Birds.flocks && BS.Audio.squawk) {
      var nf = null, nd = 520, fl = BS.Birds.flocks;
      for (i = 0; i < fl.length; i++) {
        if (fl[i].state !== 'dive') continue;
        var fd = Math.hypot(fl[i].x - s.x, fl[i].y - s.y, fl[i].z - s.z);
        if (fd < nd) { nd = fd; nf = fl[i]; }
      }
      if (nf) {
        var close = 1 - nd / 520;                                // 0 far .. 1 on top of the plane
        safe(function () { BS.Audio.squawk(nf.index % 3, Math.max(0.06, close * close)); });
        callT = 1.1 - 0.85 * close + Math.random() * 0.25;
      } else callT = 0.1;
    }
  }

  function flyStep(dt) {
    var W = BS.World, rw = W.runway, i;
    var inp = pilotInput(dt);
    // stick shaping: finer control near the centre, and eased so the plane never snaps
    var k = Math.min(1, dt * 9), ex = inp.x * (0.25 + 0.75 * Math.abs(inp.x)), ey = inp.y * (0.25 + 0.75 * Math.abs(inp.y));
    input.x += (ex - input.x) * k; input.y += (ey - input.y) * k; input.throttle = inp.throttle; input.direct = birdMode();
    s.throttle = inp.throttle;
    s.flaps = s.z < rw.zStart + 700;
    s.gearDown = s.flaps || airT < 2.5;                          // gear up after take-off, down for landing
    if (s.gearDown !== gearWas) { gearWas = s.gearDown; snd('gear', !s.gearDown); }
    // Low flying pays: near the surface the plane slips through the air faster and the birds
    // struggle to line up a dive. Up high it is exposed and easier to hit.
    var agl = s.y - C.wheelHeight - Math.max(W.heightAt(s.x, s.z), 0);
    lowF = Math.max(0, Math.min(1, (120 - agl) / 95));
    highF = Math.max(0, Math.min(1, (agl - 190) / 140));
    if (boostT > 0) boostT -= dt;
    C.thrust = baseThrust * (boostT > 0 ? 2 : 1);
    C.dragK = baseDrag * (1 - 0.24 * lowF) * (boostT > 0 ? 0.72 : 1);
    C.hitRadius = baseHit * (1 - 0.45 * lowF + 0.4 * highF) * (miniT > 0 ? MINI : 1);
    var prevZ = s.z, prevX = s.x, prevY = s.y;
    BS.Flight.step(s, input, dt);
    t += dt; airT += dt;

    // obstacles: a hit ends the flight, a close pass scores
    var ob = BS.Obstacles && BS.Obstacles.check(prevX, prevY, prevZ, s);
    if (ob && ob.hit) return crash(ob.why);
    if (ob && ob.near) { score += 5; closeShaves++; snd('whoosh'); toast('CLOSE SHAVE! +5', 1); }

    // rings
    for (i = 0; i < W.rings.length; i++) {
      var r = W.rings[i];
      if (!ringDone[i] && prevZ > r.z && s.z <= r.z) {
        ringDone[i] = true; r.passed = true;
        var d = Math.hypot(s.x - r.x, s.y - r.y);
        if (d < r.r) {
          ringsHit++; ringHit[i] = true; score += C.score.ring; W.markRing(i, true);
          if (power) toast('RING +' + C.score.ring + ': use your ' + POWER_NAME[power] + ' first', 1.5);
          else {                                                       // a random ability, kept until the pilot uses it
            power = dealPower(); spinT = SPIN_TIME;
            toast('RING +' + C.score.ring, 1);
          }
          if (birdMode() && ringsHit % 2) usePower();                  // the computer pilot uses one at every other ring, to stay catchable
          safe(function () { BS.Audio.ring(); });
        } else { W.markRing(i, false); snd('ringMiss'); toast('Missed', 0.8); }
      }
    }
    // bridge
    if (!bridgeDone) {
      var b = W.bridgeCheck(prevZ, s.x, s.y, s.z);
      if (b === 'hit') return crash('You flew into the bridge.');
      if (b) {
        bridgeDone = true;
        if (b === 'under') { underBridge = true; score += C.score.bridge; hideT = GHOST_TIME; toast('UNDER THE BRIDGE +' + C.score.bridge + ': INVISIBLE', 1.8); safe(function () { BS.Audio.ring(); }); }
      }
    }
    grace -= dt;
    // free barrel roll: hold the stick over and the plane rolls right round. While it is past
    // knife-edge and still rolling, the birds cannot connect.
    if (shieldT > 0) shieldT -= dt;
    rollT = Math.cos(s.roll) < 0.2 && Math.abs(s.rollVel) > 0.35 ? 1 : 0;
    if (spinT > 0) spinT -= dt;
    if (wantPower && power && spinT <= 0) usePower();
    wantPower = false;
    abilityUI();

    // birds (the airport keeps them off the final approach)
    var birdsOn = s.z > rw.zStart + 450;
    // cover: inside a cloud or under the bridge the birds lose sight of the plane. They keep
    // chasing a decoy that carries on in a straight line from where the plane vanished.
    coverKind = BS.Cover ? BS.Cover.check(s) : null;
    // skimming the surface for a moment also makes the plane vanish from the birds
    if (agl < 9 && !s.flaps && airT > 6) { skimT += dt; if (skimT > 1.2) { hideT = Math.max(hideT, 3); hint('skim', 'Skimming: invisible to birds', 2); } } else skimT = 0;
    if (coverKind) { hideT = Math.max(hideT, 1.1); hint('cover', coverKind === 'cloud' ? 'In the cloud: the birds have lost you' : 'Under cover: the birds have lost you', 2); }
    else hideT -= dt;
    var hidden = hideT > 0, target = s;
    if (hidden) {
      if (!decoy) { decoy = {}; for (var key in s) decoy[key] = s[key]; decoy.roll = 0; decoy.decoy = true; }
      var cp = Math.cos(decoy.pitch);
      decoy.x += Math.sin(decoy.yaw) * cp * decoy.speed * dt; decoy.y += Math.sin(decoy.pitch) * decoy.speed * dt;
      decoy.z -= Math.cos(decoy.yaw) * cp * decoy.speed * dt;
      target = decoy;
    } else decoy = null;
    if (BS.Cover) BS.Cover.update(dt, coverKind);
    snd('cover', coverKind === 'cloud' ? 1 : 0);
    var cv = $('cover'), low = lowF > 0.55 && !s.flaps && airT > 6;
    cv.style.display = hidden || low ? 'block' : 'none';
    cv.textContent = hidden ? (hideT > 1.2 ? 'INVISIBLE ' + Math.ceil(hideT) : 'HIDDEN FROM BIRDS') : 'LOW LEVEL BOOST';
    if (shieldT > 0 && !hidden) { cv.style.display = 'block'; cv.textContent = 'RING SHIELD ' + Math.ceil(shieldT); }
    else if (boostT > 0 && !hidden) { cv.style.display = 'block'; cv.textContent = 'SPEED BOOST ' + Math.ceil(boostT); }
    if (low && airT > 6) hint('low', 'Fly low: faster, and birds miss more', 2.4);
    if (jammed()) { rollT = 0; shieldT = 0; }                    // a galah screech stuns the pilot's defences
    birdInput();
    var hits = BS.Birds.update(dt, t, target, birdsOn);
    if (link && BS.Birds.takeEvents) BS.Birds.takeEvents().forEach(function (e) { if (e.type === 'near' && BS.Net.credit(e.flock, 'ne', 3)) BS.Net.event('near', e.flock); });
    if (birdMode() && BS.Birds.takeEvent) { var pe = BS.Birds.takeEvent(); if (pe === 'near') { nearMiss++; birdScore += 3; } }
    if (!hidden) for (i = 0; i < hits.length; i++) birdHit(hits[i]);
    squawks(dt);

    // course hints
    if (s.z < -2560) hint('bridge', 'Under the bridge for +' + C.score.bridge);
    if (s.z < -3250) hint('valley', 'Follow the valley');
    if (s.z < rw.zStart + 750) hint('land', 'Runway ahead: throttle back', 3);

    // ground, water and landing
    var h = W.heightAt(s.x, s.z), ground = Math.max(h, 0);
    if (s.y - C.wheelHeight <= ground && W.onDepRunway && W.onDepRunway(s.x, s.z)) {
      // a bounce on the departure runway is forgiven: keep the wheels on the surface and carry on
      s.y = ground + C.wheelHeight; if (s.pitch < 0.04) s.pitch = 0.04;
    } else if (s.y - C.wheelHeight <= ground) {
      // Forgiving landings: anywhere on the flat airfield counts (runway or the grass beside it),
      // a firm arrival just bounces the hull, and only a truly violent one ends the flight.
      var onStrip = W.onRunway(s.x, s.z);
      var onField = onStrip || (Math.abs(h - rw.y) < 0.6 && s.z < rw.zStart + 450 && s.z > rw.zEnd - 350 && Math.abs(s.x - (rw.x0 + rw.x1) / 2) < 62);
      if (onField) {
        var sink = -s.vy;
        if (Math.cos(s.roll) < 0) return crash('You landed upside down.');
        if (sink > C.maxSink * 2.4) return crash('That was a dive, not a landing. Ease the nose up before the wheels meet the ground.');
        if (Math.abs(Math.sin(s.roll)) > 0.75) return crash('A wingtip dug in. Level the wings before touchdown.');
        if (s.speed > C.maxLandSpeed * 1.45) return crash('Far too fast to land. Pull the thrust levers back on approach.');
        smooth = onStrip && sink <= C.smoothSink;
        landedOn = onStrip ? 'runway' : 'grass';
        if (sink > C.maxSink && hull > 2) { hull -= 2; hardLanding = true; }
        mode = 'rollout'; s.onGround = true; s.roll *= 0.3;
        BS.Atmos.touchdown(s); BS.Chase.shake(sink * 0.12);
        safe(function () { BS.Audio.land(); BS.Audio.stallWarn(false); }); snd('brake');
        toast(smooth ? 'SMOOTH LANDING!' : hardLanding ? 'HARD LANDING!' : onStrip ? 'TOUCHDOWN!' : 'DOWN ON THE GRASS!', 2);
        return;
      }
      return crash(h <= 0 ? 'You ditched in the sea.' : 'You hit the terrain.');
    }
    // flare assist: close to the airfield and sinking, the nose eases up by itself
    if (s.flaps && agl < 14 && s.vy < -2.5 && Math.abs(h - rw.y) < 0.6) s.pitch += Math.min(0.9, (-s.vy - 2.5) * 0.12) * dt;
    if (s.z < rw.zEnd - 500) return crash('You overshot the runway.');
    if (Math.abs(s.x) > 1550 || s.z > (W.depRunway ? W.depRunway.zStart + 350 : 480)) return crash('You left the course.');
    if (s.y > 520) { s.pitch = Math.min(s.pitch, 0); }

    // warnings and sound
    var warn = '';
    if (s.stall > 0.05) warn = 'STALL: nose down, throttle up';
    else if (Math.abs(s.x) > 1250) warn = 'Turn back towards the course';
    else if (s.flaps && s.speed > C.maxLandSpeed) warn = 'Too fast to land';
    else if (birdsOn && !hidden && BS.Birds.nearest(s) < 380) warn = highF > 0.4 ? 'BIRDS AHEAD: you are exposed up here' : 'BIRDS AHEAD';
    else if (birdsOn && highF > 0.6) warn = 'EXPOSED: birds hit more easily up high';
    if (birdView()) warn = '';
    lastWarn = warn;
    var we = $('warn'); we.style.display = warn ? 'block' : 'none'; if (warn) we.textContent = warn;
    if (s.stall > 0.05) BS.Chase.shake(s.stall * dt * 5);        // stall buffet
    safe(function () { BS.Audio.stallWarn(s.stall > 0.05); BS.Audio.engine(s.speed, s.throttle, engines()); });
  }

  function rolloutStep(dt) {
    var rw = BS.World.runway;
    BS.Flight.rollout(s, rw.y, dt);
    birdInput(); BS.Birds.update(dt, t, s, false);
    safe(function () { BS.Audio.engine(s.speed, 0.1, engines()); });
    snd('takeoffRumble', s.speed);
    if (s.z < rw.zEnd - 330 || Math.abs(BS.World.heightAt(s.x, s.z) - rw.y) > 0.8) return crash('You ran off the end of the airfield.');
    if (s.speed < 1.5) finish(true, landedOn === 'grass' ? 'Down in one piece, on the grass beside the runway.' : hardLanding ? 'A firm arrival, but you walked away.' : 'Wheels down and stopped. Nicely flown.');
  }

  function hud() {
    $('hScore').textContent = birdView() ? birdScore : score;
    $('hRings').textContent = ringsHit + '/' + BS.World.rings.length;
    $('hHull').textContent = hull + '/' + hullMax; $('hHull').style.color = hull <= hullMax * 0.3 ? '#ff7b63' : '';
    $('hSpd').textContent = Math.round(s.speed * 3.6);
    $('hAlt').textContent = Math.max(0, Math.round(s.y - Math.max(BS.World.heightAt(s.x, s.z), 0) - C.wheelHeight));
    $('hEngL').className = 'eng' + (s.engL ? '' : ' dead');
    $('hEngR').className = 'eng' + (s.engR ? '' : ' dead');
    var rw = BS.World.runway, z0 = BS.World.depRunway ? BS.World.depRunway.zStart : C.start.z, p = (z0 - s.z) / (z0 - rw.zStart);
    if (BS.Instruments) BS.Instruments.update(s, { alt: +$('hAlt').textContent, score: score, rings: ringsHit, ringsTotal: BS.World.rings.length, progress: Math.max(0, Math.min(1, p)), hornReady: false, warn: lastWarn, birdsDist: BS.Birds.nearest(s) });
    $('prog').firstElementChild.style.width = Math.max(0, Math.min(1, p)) * 100 + '%';
  }

  function frame(now) {
    requestAnimationFrame(frame);
    var real = (now - last) / 1000, dt = Math.min(0.05, real); last = now;
    if (dt <= 0) return;
    if (BS.Net && BS.Net.tick) BS.Net.tick();
    if (link === 'bird') remoteStep(Math.min(0.25, real));           // follows the pilot's clock, so a slow device must not fall behind
    else if (mode === 'takeoff') takeoffStep(dt);
    else if (mode === 'fly') flyStep(dt);
    else if (mode === 'rollout') rolloutStep(dt);
    else if (mode === 'ending') {
      endT -= dt;
      if (endT <= 0) { var p = finish.pending; finish(p.ok, p.why); }
    }
    if (link === 'pilot') shareFlight();
    timedPowers(dt);
    if (splatT > 0) { splatT -= dt; if (splatT <= 0.6) $('splat').style.opacity = 0; }
    if (toastT > 0) { toastT -= dt; if (toastT <= 0) $('toast').style.opacity = 0; }
    BS.World.update(dt, now / 1000);
    if (BS.Obstacles) BS.Obstacles.update(dt, link === 'bird' && remote ? remote.clock : now / 1000);
    BS.PlaneView.update(s, dt); BS.PlaneView.updateFx(dt);
    BS.FX.update(dt);
    if (BS.PowerFX) BS.PowerFX.update(dt, s);
    BS.Atmos.update(dt, s, mode === 'fly' || mode === 'rollout' || mode === 'takeoff', mode === 'rollout' || mode === 'takeoff');
    if (birdView() && BS.BirdUI && (mode === 'fly' || mode === 'takeoff' || mode === 'rollout' || mode === 'ending')) {
      BS.BirdUI.camera(camera, s, dt);
      var rwz = BS.World.runway, z0b = BS.World.depRunway ? BS.World.depRunway.zStart : C.start.z;
      BS.BirdUI.update(dt, { player: link ? BS.Birds.players[myFlock4] || BS.Birds.player : BS.Birds.player, plane: s, planeHull: hull, planeHullMax: hullMax, score: birdScore, rotate: ROTATE,
        progress: Math.max(0, Math.min(1, (z0b - s.z) / (z0b - rwz.zStart))), cover: hideT > 0 ? (coverKind || 'cloud') : null, species: link ? myFlock4 : myFlock });
    } else if (mode === 'menu') menuCamera(dt, now / 1000);
    else {
      BS.Chase.update(camera, s, dt);
      if (mode === 'done') { if (window.innerWidth < window.innerHeight) shiftView(0, -0.22); else shiftView(0.2, 0); }
      else unshift();
    }
    if (mode === 'fly' || mode === 'rollout' || mode === 'takeoff') hud();
    renderer.render(scene, camera);
  }

  // debug handle for testing and tuning from the console
  BS.Game = { get state() { return s; }, get mode() { return mode; }, get planeIndex() { return planeIx; }, get role() { return role; }, get link() { return link; }, get hull() { return hull; }, get score() { return score; }, get birdScore() { return birdScore; }, give: function (p) { power = p; spinT = 0; }, get powers() { return { held: power, slow: slowT, mini: miniT, smoke: smokeT, hide: hideT }; }, hit: birdHit, begin: begin, crash: crash };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
