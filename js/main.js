// Bird Strike concept: game loop, rules, scoring and HUD.
// Flight maths lives in plane.js (BS.Flight) so it can be ported to an app later.
(function () {
  'use strict';
  var C = BS.CFG;
  var $ = function (id) { return document.getElementById(id); };
  var renderer, scene, camera, s;
  var mode = 'menu';            // menu | takeoff | fly | rollout | ending | done
  var ROTATE = 48, lastWarn = '', airT = 0;   // lift-off speed (m/s)
  var planeIx = 1, hull = 3, hullMax = 3;
  var baseDrag = C.dragK, baseHit = C.hitRadius, lowF = 0, highF = 0;   // low flying: less drag, harder to hit
  var rollT = 0, shieldT = 0, dodges = 0;   // barrel-roll dodge and ring shield
  var boostT = 0, baseThrust = C.thrust, BOOST_TIME = 4;      // ring power-ups: shield, speed boost, air burst
  var RING_POWER = ['shield', 'boost', 'burst'];
  var SHIELD_TIME = 4, ROLL_CD = 4, rollCd = 0, power = null, wantRoll = false, wantPower = false, closeShaves = 0;
  var POWER_NAME = { shield: 'SHIELD', boost: 'BOOST', burst: 'AIR BURST' };
  var role = 'pilot', myFlock = 0, birdScore = 0, nearMiss = 0, myStrikes = 0, myBumps = 0;   // 'birds' = play as a flock against the computer pilot
  var FLOCK_NAMES = ['Seagulls', 'Galahs', 'Pelicans'];
  function birdMode() { return role === 'birds' && BS.BirdUI && BS.Birds.setPlayer && BS.AutoPilot; }
  function jammed() { var p = BS.Birds.player; return !!(p && p.jam > 0); }
  // the pilot's controls come from the player, or from the computer when the player is a flock
  function pilotInput(dt) { return birdMode() ? BS.AutoPilot.get(s, mode, dt, jammed()) : BS.Input.get(); }
  function birdInput() {
    if (!birdMode()) return;
    var g = BS.BirdUI.get(), pi = BS.Birds.playerInput; if (pi) for (var k in g) pi[k] = g[k];
  }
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
  function hint(key, text, secs) { if (!hinted[key]) { hinted[key] = 1; toast(text, secs || 2.4); } }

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
    if (BS.World.depRunway) C.start.throttle = 0;              // start parked: the pilot pushes the levers
    if (BS.Instruments) { BS.Instruments.init($('instr')); BS.Instruments.setVisible(false); }
    BS.Input.init($('controls'));
    BS.Input.setVisible(false);
    if (BS.BirdUI) { BS.BirdUI.init($('birdui')); BS.BirdUI.setVisible(false); }
    resize();
    window.addEventListener('resize', resize);
    window.addEventListener('orientationchange', function () { setTimeout(resize, 250); });

    $('btnFly').addEventListener('click', begin);
    $('btnAgain').addEventListener('click', begin);
    $('btnInvert').addEventListener('click', function () {
      BS.Input.invert = !BS.Input.invert;
      this.textContent = BS.Input.invert ? 'Stick: push up to climb' : 'Stick: pull down to climb';
    });
    safe(function () { var v = localStorage.getItem('birdstrike-plane'); if (v !== null) planeIx = +v || 0; });
    $('btnPlane').addEventListener('click', function () {
      planeIx = (planeIx + 1) % BS.PLANES.length; applyPlane();
      safe(function () { localStorage.setItem('birdstrike-plane', planeIx); });
      resetFlight();
    });
    applyPlane();
    var livery = 0;
    safe(function () { livery = +(localStorage.getItem('birdstrike-livery') || 0) || 0; });
    function showLivery() {
      if (!BS.PlaneView.setLivery) { $('btnLivery').style.display = 'none'; return; }
      var names = BS.PlaneView.liveryNames || ['Classic', 'Two', 'Three'];
      livery = ((livery % names.length) + names.length) % names.length;
      BS.PlaneView.setLivery(livery);
      $('btnLivery').textContent = 'Colours: ' + names[livery];
    }
    $('btnLivery').addEventListener('click', function () {
      livery++; showLivery();
      safe(function () { localStorage.setItem('birdstrike-livery', livery); });
    });
    showLivery();
    // play as the pilot or as a flock
    safe(function () { role = localStorage.getItem('birdstrike-role') === 'birds' ? 'birds' : 'pilot'; myFlock = (+localStorage.getItem('birdstrike-flock') || 0) % 3; });
    function showRole() {
      var can = !!(BS.BirdUI && BS.Birds.setPlayer && BS.AutoPilot);
      if (!can) role = 'pilot';
      $('btnRole').style.display = can ? '' : 'none';
      $('btnRole').textContent = role === 'birds' ? 'Playing as: Birds' : 'Playing as: Pilot';
      $('btnFlock').style.display = role === 'birds' ? '' : 'none';
      $('btnFlock').textContent = 'Flock: ' + FLOCK_NAMES[myFlock];
      $('btnFly').textContent = role === 'birds' ? 'HUNT' : 'FLY';
      $('howPilot').style.display = role === 'birds' ? 'none' : '';
      $('howBirds').style.display = role === 'birds' ? '' : 'none';
    }
    $('btnRole').addEventListener('click', function () { role = role === 'birds' ? 'pilot' : 'birds'; safe(function () { localStorage.setItem('birdstrike-role', role); }); showRole(); });
    $('btnFlock').addEventListener('click', function () { myFlock = (myFlock + 1) % 3; safe(function () { localStorage.setItem('birdstrike-flock', myFlock); }); showRole(); });
    showRole();
    // ability buttons: instant barrel roll, and the stored ring power-up
    function press(id, fn) { $(id).addEventListener('pointerdown', function (e) { e.preventDefault(); e.stopPropagation(); fn(); }); }
    press('btnRoll', function () { wantRoll = true; }); press('btnPower', function () { wantPower = true; });
    window.addEventListener('keydown', function (e) { if (e.code === 'Space') wantRoll = true; else if (e.code === 'KeyE') wantPower = true; });
    $('btnMute').addEventListener('click', function () {
      muted = !muted; safe(function () { BS.Audio.setMuted(muted); });
      this.textContent = muted ? 'Sound: off' : 'Sound: on';
    });

    Array.prototype.forEach.call(document.querySelectorAll('button'), function (b) { b.addEventListener('click', function () { snd('click'); }); });
    resetFlight();
    last = performance.now();
    requestAnimationFrame(frame);
  }

  function layout() {
    var portrait = window.innerWidth < window.innerHeight;
    var flying = mode === 'fly' || mode === 'rollout' || mode === 'takeoff';
    document.body.classList.toggle('portrait', portrait);
    document.body.classList.toggle('has-instr', !!BS.Instruments && !portrait && !birdMode());
    if (BS.Instruments) BS.Instruments.setVisible(flying && !portrait && !birdMode());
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
    var dots = function (n) { return '\u25CF\u25CF\u25CF'.slice(0, n) + '\u25CB\u25CB\u25CB'.slice(0, 3 - n); };
    $('btnPlane').textContent = 'Plane: ' + P.name;
    $('planeStats').innerHTML = '<b>' + P.blurb + '</b><br>Speed ' + dots(P.bars[0]) + ' &nbsp; Agility ' + dots(P.bars[1]) + ' &nbsp; Hull ' + dots(P.bars[2]) + ' (' + P.hull + ' strikes)';
  }

  function resetFlight() {
    s = BS.Flight.createState();
    var dep = BS.World.depRunway;
    if (dep) {                     // parked at the start of the departure runway
      s.x = (dep.x0 + dep.x1) / 2; s.z = dep.zStart - 30; s.y = dep.y + C.wheelHeight;
      s.speed = 0; s.pitch = 0; s.roll = 0; s.yaw = 0; s.throttle = 0; s.onGround = true; s.vy = 0;
    }
    C.dragK = baseDrag; C.hitRadius = baseHit; C.thrust = baseThrust; boostT = 0; lowF = 0; highF = 0;
    rollT = 0; shieldT = 0; dodges = 0; skimT = 0; landedOn = 'runway'; hardLanding = false;
    closeShaves = 0; rollCd = 0; power = null; wantRoll = false; wantPower = false; $('abil').style.display = 'none';
    birdScore = 0; nearMiss = 0; myStrikes = 0; myBumps = 0;
    if (BS.Birds.setPlayer) BS.Birds.setPlayer(birdMode() ? myFlock : -1);
    if (BS.AutoPilot) BS.AutoPilot.reset();
    if (BS.BirdUI) { BS.BirdUI.reset(); if (BS.BirdUI.cameraSnap) BS.BirdUI.cameraSnap(); }
    input.x = 0; input.y = 0; s.gearDown = true; gearWas = true; snd('takeoffRumble', 0); snd('cover', 0);
    airT = 0; lastWarn = ''; hull = hullMax; hideT = 0; decoy = null; coverKind = null; bumps = 0;
    if (BS.Cover) BS.Cover.clear();
    if (BS.Obstacles) BS.Obstacles.reset();
    $('cover').style.display = 'none';
    t = 0; score = 0; ringsHit = 0; hornCd = 0; splatT = 0; birdHits = 0;
    bridgeDone = false; underBridge = false; smooth = false; splatted = false; hinted = {}; grace = 0;
    ringDone = BS.World.rings.map(function () { return false; });
    BS.World.reset(); BS.Birds.reset(); BS.PlaneView.reset(); BS.PlaneView.setVisible(true);
    BS.Atmos.reset();
    BS.Input.reset();
    $('splat').style.opacity = 0;
    BS.Chase.snap(camera, s);
    BS.PlaneView.update(s, 0);
  }

  function begin() {
    safe(function () { BS.Audio.init(); BS.Audio.setMuted(muted); });
    resetFlight();
    $('menu').style.display = 'none'; $('result').style.display = 'none';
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
    var mine = birdMode() && ev.player;
    if (rollT > 0 || shieldT > 0) {                              // rolled clear, or shielded by a ring
      if (grace <= 0) { grace = 1.2; dodges++; score += 5; snd('whoosh'); toast(rollT > 0 ? 'DODGED! +5' : 'SHIELDED! +5', 1); }
      return;
    }
    if (grace > 0) return;          // a short breather after each strike
    grace = 4;
    BS.Chase.shake(1);
    snd('hit', typeof ev.flock === 'number' ? ev.flock % 3 : undefined);
    var side = Math.random() < 0.5 ? -1 : 1;
    BS.Flight.shove(s, side * 6, -4, 0, side * 1.0, -0.2);      // every hit jolts the plane
    var r = Math.random(), n = engines();
    // each flock has a speciality: 0 magpies shove, 1 galahs splat, 2 pelicans go for an engine
    var kind = typeof ev.flock === 'number' ? ev.flock % 3 : -1;
    if (Math.random() < 0.6) { if (kind === 0) r = 0.8; else if (kind === 1) r = 0.4; else if (kind === 2) r = 0.1; }
    if (kind === 0 && r >= 0.62) {                               // magpie swoop: a hard shove down and sideways
      bumps++;
      BS.Flight.shove(s, side * 20, -18, 0, side * 2.6, -0.9);
      if (mine) { myBumps++; birdScore += 5; }
      snd('bump'); return toast('MAGPIE SWOOP!', 1.2);
    }
    if (r >= 0.62) {                                             // a glancing bump: knocked about, no hull damage
      bumps++;
      BS.Flight.shove(s, side * 16, -12, 0, side * 2.2, -0.6);
      if (mine) { myBumps++; birdScore += 5; }
      snd('bump'); return toast('BUMPED!', 1.2);
    }
    birdHits++; hull--;
    if (mine) { myStrikes++; birdScore += 15 + (hull <= 0 ? 40 : 0); }
    if (hull <= 0) return crash('One bird strike too many: the ' + BS.PLANES[planeIx].name + ' could not take any more.');
    if (r < 0.28 && (n === 2 || (n === 1 && Math.random() < 0.25))) {
      var left = n === 2 ? Math.random() < 0.5 : s.engL;
      if (left) s.engL = false; else s.engR = false;
      snd('engineFail');
      toast(engines() === 0 ? 'BOTH ENGINES OUT: GLIDE!' : (left ? 'LEFT' : 'RIGHT') + ' ENGINE OUT!', 2.2);
    } else if (r < 0.48) {
      splat(); snd('splat'); toast('SPLAT!', 1.4);
    } else {
      BS.Flight.shove(s, side * 10, -8, 0, side * 1.4, -0.4);
      toast('BIRD STRIKE!', 1.4);
    }
  }

  // spend the stored ring power-up
  function usePower() {
    var p = power; power = null; if (!p) return;
    if (p === 'shield') { shieldT = SHIELD_TIME; toast('SHIELD UP', 1.2); snd('ring'); }
    else if (p === 'boost') { boostT = BOOST_TIME; toast('SPEED BOOST', 1.2); snd('whoosh'); }
    else {
      var hr = C.hornRadius; C.hornRadius = 450; var blown = BS.Birds.horn(s); C.hornRadius = hr;
      BS.Chase.shake(0.5); snd('whoosh'); toast('AIR BURST' + (blown ? ' x' + blown : ''), 1.2);
    }
  }
  function abilityUI() {
    var show = !birdMode() && mode === 'fly';
    $('abil').style.display = show ? 'block' : 'none';
    if (!show) return;
    var br = $('btnRoll'), bp = $('btnPower'), W = BS.World, nxt = '';
    br.classList.toggle('cool', rollCd > 0); br.firstElementChild.textContent = rollCd > 0 ? Math.ceil(rollCd) : 'ROLL';
    for (var i = 0; i < W.rings.length; i++) if (!ringDone[i]) { nxt = POWER_NAME[RING_POWER[i % RING_POWER.length]]; break; }
    bp.classList.toggle('ready', !!power); bp.classList.toggle('cool', !power);
    bp.firstElementChild.textContent = power ? POWER_NAME[power] : 'POWER';
    bp.lastElementChild.textContent = power ? 'tap to use' : (nxt ? 'next ring: ' + nxt : 'none left');
  }

  function splat() {
    var el = $('splat'); el.innerHTML = ''; splatT = 5; splatted = true;
    for (var i = 0; i < 6; i++) {
      var b = document.createElement('i'), size = 18 + Math.random() * 24;
      b.style.width = size + 'vmin'; b.style.height = size * (0.8 + Math.random() * 0.4) + 'vmin';
      b.style.left = (10 + Math.random() * 70) + '%'; b.style.top = (12 + Math.random() * 60) + '%';
      b.style.transform = 'rotate(' + Math.random() * 360 + 'deg)';
      el.appendChild(b);
    }
    el.style.opacity = 0.93;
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
    mode = 'done';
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
      if (hull > 0) rows.push(['Hull points left: ' + hull, hull * S.system]);
    }
    if (closeShaves) rows.push(['Close shaves: ' + closeShaves, closeShaves * 5]);
    if (dodges) rows.push(['Birds dodged: ' + dodges, dodges * 5]);
    rows.push(['Bird strikes taken', birdHits + (bumps ? ' (+' + bumps + ' bumps)' : '')]);
    if (birdMode()) {
      rows = [['Strikes by your flock: ' + myStrikes, myStrikes * 15], ['Bumps: ' + myBumps, myBumps * 5], ['Near misses: ' + nearMiss, nearMiss * 3]];
      if (!ok) rows.push(['Plane brought down', birdScore - myStrikes * 15 - myBumps * 5 - nearMiss * 3 > 0 ? 40 : 0]);
      rows.push(['Plane hull left', hull + ' of ' + hullMax]);
      why = ok ? 'The plane made it to the runway. Ambush it earlier next time.' : 'The plane is down. ' + why;
    }
    var total = 0, html = '';
    rows.forEach(function (r) {
      if (typeof r[1] === 'number') total += r[1];
      html += '<li><span>' + r[0] + '</span><b>' + (typeof r[1] === 'number' ? '+' + r[1] : r[1]) + '</b></li>';
    });
    html += '<li><span>Total</span><b>' + total + '</b></li>';
    $('rList').innerHTML = html;
    $('rTitle').textContent = birdMode() ? (ok ? 'IT GOT AWAY' : 'PLANE DOWN!') : (ok ? 'LANDED!' : 'CRASHED');
    $('rTitle').className = (birdMode() ? !ok : ok) ? 'good' : 'bad';
    $('btnAgain').textContent = birdMode() ? 'HUNT AGAIN' : 'FLY AGAIN';
    $('rWhy').textContent = why;
    var best = total;
    safe(function () {
      var key = birdMode() ? 'birdstrike-best-birds' : 'birdstrike-best';
      best = Math.max(total, +(localStorage.getItem(key) || 0));
      localStorage.setItem(key, best);
    });
    $('rBest').textContent = 'Best score on this device: ' + best;
    $('result').style.display = 'flex';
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

  function flyStep(dt) {
    var W = BS.World, rw = W.runway, i;
    var inp = pilotInput(dt);
    // stick shaping: finer control near the centre, and eased so the plane never snaps
    var k = Math.min(1, dt * 9), ex = inp.x * (0.25 + 0.75 * Math.abs(inp.x)), ey = inp.y * (0.25 + 0.75 * Math.abs(inp.y));
    input.x += (ex - input.x) * k; input.y += (ey - input.y) * k; input.throttle = inp.throttle;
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
    C.hitRadius = baseHit * (1 - 0.45 * lowF + 0.4 * highF);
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
          ringsHit++; score += C.score.ring; W.markRing(i, true);
          power = RING_POWER[i % RING_POWER.length];                   // stored until the pilot uses it
          toast('RING +' + C.score.ring + ': ' + POWER_NAME[power] + ' READY', 1.5);
          if (birdMode()) usePower();                                  // the computer pilot uses it straight away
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
    rollT = s.rolling ? 1 : 0;
    rollCd -= dt;
    if ((wantRoll || inp.horn) && rollCd <= 0 && !s.rolling && !jammed()) {       // instant barrel roll
      var rd = Math.abs(inp.x) > 0.15 ? (inp.x > 0 ? 1 : -1) : (Math.sin(s.roll) >= 0 ? 1 : -1);
      if (BS.Flight.barrelRoll(s, rd)) {
        rollCd = ROLL_CD; snd('whoosh');
        BS.Flight.shove(s, Math.cos(s.yaw) * 20 * rd, 0, Math.sin(s.yaw) * 20 * rd, 0, 0);   // and a sidestep
      }
    }
    if (wantPower && power) usePower();
    wantRoll = false; wantPower = false;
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
      if (!decoy) { decoy = {}; for (var key in s) decoy[key] = s[key]; decoy.roll = 0; }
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
    if (birdMode() && BS.Birds.takeEvent) { var pe = BS.Birds.takeEvent(); if (pe === 'near') { nearMiss++; birdScore += 3; } }
    if (!hidden) for (i = 0; i < hits.length; i++) birdHit(hits[i]);
    // funny bird calls: the nearest flock squawks, louder and more often the closer it gets
    callT -= dt;
    if (callT <= 0 && BS.Birds.flocks && BS.Audio.squawk) {
      var nf = null, nd = 520, fl = BS.Birds.flocks;
      for (i = 0; i < fl.length; i++) {
        if (fl[i].state !== 'approach' && fl[i].state !== 'dive') continue;
        var fd = Math.hypot(fl[i].x - s.x, fl[i].y - s.y, fl[i].z - s.z);
        if (fd < nd) { nd = fd; nf = fl[i]; }
      }
      if (nf) {
        var close = 1 - nd / 520;                                // 0 far .. 1 on top of the plane
        safe(function () { BS.Audio.squawk(nf.index % 3, Math.max(0.06, close * close)); });
        callT = 1.1 - 0.85 * close + Math.random() * 0.25;
      } else callT = 0.3;
    }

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
        if (sink > C.maxSink && hull > 1) { hull--; hardLanding = true; }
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
    $('hScore').textContent = birdMode() ? birdScore : score;
    $('hRings').textContent = ringsHit + '/' + BS.World.rings.length;
    var hp = ''; for (var q = 0; q < hullMax; q++) hp += q < hull ? '\u25CF' : '\u25CB';
    $('hHull').textContent = hp; $('hHull').style.color = hull <= 1 ? '#ff7b63' : '';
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
    var dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (dt <= 0) return;
    if (mode === 'takeoff') takeoffStep(dt);
    else if (mode === 'fly') flyStep(dt);
    else if (mode === 'rollout') rolloutStep(dt);
    else if (mode === 'ending') {
      endT -= dt;
      if (endT <= 0) { var p = finish.pending; finish(p.ok, p.why); }
    }
    if (splatT > 0) { splatT -= dt; if (splatT <= 0.6) $('splat').style.opacity = 0; }
    if (toastT > 0) { toastT -= dt; if (toastT <= 0) $('toast').style.opacity = 0; }
    BS.World.update(dt, now / 1000);
    if (BS.Obstacles) BS.Obstacles.update(dt, now / 1000);
    BS.PlaneView.update(s, dt); BS.PlaneView.updateFx(dt);
    BS.FX.update(dt);
    BS.Atmos.update(dt, s, mode === 'fly' || mode === 'rollout' || mode === 'takeoff', mode === 'rollout' || mode === 'takeoff');
    if (birdMode() && (mode === 'fly' || mode === 'takeoff' || mode === 'rollout' || mode === 'ending')) {
      BS.BirdUI.camera(camera, s, dt);
      var rwz = BS.World.runway, z0b = BS.World.depRunway ? BS.World.depRunway.zStart : C.start.z;
      BS.BirdUI.update(dt, { player: BS.Birds.player, plane: s, planeHull: hull, planeHullMax: hullMax, score: birdScore,
        progress: Math.max(0, Math.min(1, (z0b - s.z) / (z0b - rwz.zStart))), cover: hideT > 0 ? (coverKind || 'cloud') : null, species: myFlock });
    } else BS.Chase.update(camera, s, dt);
    if (mode === 'fly' || mode === 'rollout' || mode === 'takeoff') hud();
    renderer.render(scene, camera);
  }

  // debug handle for testing and tuning from the console
  BS.Game = { get state() { return s; }, get mode() { return mode; }, get planeIndex() { return planeIx; }, get role() { return role; }, begin: begin, crash: crash };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
