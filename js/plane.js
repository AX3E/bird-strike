// Bird Strike concept: the plane.
//   BS.Flight    - arcade flight model. PURE number maths (no THREE, no DOM) so it ports to an engine.
//   BS.PlaneView - the low-poly twin-prop airliner, prop spin, engine smoke, crash burst.
//   BS.Chase     - chase camera.
window.BS = window.BS || {};

/* =====================================================================================
 * BS.Flight  --  PURE MATHS. Nothing in this block may reference THREE, document or any
 * browser API. It reads BS.CFG and works on a plain state object of numbers/booleans.
 * ===================================================================================== */
(function () {
  'use strict';

  // Local dials (not in config.js)
  var STALL_BAND = 8;         // m/s below stall speed at which the stall is total
  var STALL_NOSE_DROP = 0.9;  // rad/s nose drop at full stall
  var STALL_SINK = 14;        // m/s extra sink at full stall
  var STALL_AUTH_LOSS = 0.6;  // fraction of control authority lost at full stall
  var DEAD_YAW = 0.05;        // rad/s yaw pull towards a dead engine (scaled by throttle)
  var DEAD_ROLL = 0.08;       // rad/s roll drift towards a dead engine
  var PITCH_TRIM = 0.25;      // 1/s return to level with a neutral stick, fading out as the stick is used
  var BANK_NOSE_DROP = 0.04;  // rad/s nose drop with the wings vertical (none when level or upside down)
  var SHOVE_DECAY = 2.5;      // 1/s decay of a bird-hit shove
  var LEVEL_FROM = 1.5, LEVEL_TO = 1.85;    // rad of bank between which wing levelling fades to nothing (about on its side)
  var HOLD_FROM = 1.25, HOLD_TO = 1.65, HOLD_LEVEL = 0.7, HOLD_OVER = 0.88, HOLD_SLOW = 0.8;   // the same for fliers that hold a bank (no freeRoll)
  var LEVEL_STICK = 0.08;     // the wings only level themselves with the stick closer to the centre than this
  var SPIN_IN = 5, SPIN_OUT = 2.5;          // 1/s, how fast a turn blends into a barrel roll and back (s.spin)
  var MIN_SPEED = 8;          // m/s
  var MIN_TURN_SPEED = 30;    // m/s floor used in the turn-rate formula
  var ROLLOUT_DECEL = 9;      // m/s2 braking on the runway
  var MAX_SUBSTEP = 1 / 30;   // s; longer frames are split so the model stays stable
  var MAX_DT = 0.25;          // s; anything longer (tab was asleep) is thrown away

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function smooth(v) { v = clamp(v, 0, 1); return v * v * (3 - 2 * v); }

  function createState() {
    var st = BS.CFG.start;
    return {
      x: st.x, y: st.y, z: st.z,
      yaw: 0, pitch: 0, roll: 0,
      speed: st.speed, vy: 0, throttle: st.throttle,
      engL: true, engR: true,
      stall: 0, flaps: false,
      shoveX: 0, shoveY: 0, shoveZ: 0,
      pitchVel: 0, rollVel: 0, spin: 0,
      onGround: false
    };
  }

  // How the stick moves the nose and the wings. The plane and the flocks people steer share it, so both
  // handle the same way. a = control authority, R = {rollRate, pitchRate, maxPitch}, turnK = turn tightness / speed.
  function attitude(s, ix, iy, dt, a, R, turnK, direct, deadSide) {
    var C = BS.CFG;
    // ---- roll
    // Roll. Two ways to go round:
    //  - s.rolling (set by BS.Flight.barrelRoll): an instant, quick 360 that finishes wings-level.
    //  - with R.freeRoll (the plane), hold the stick over: the plane rolls and keeps rolling. How far the stick is over sets how fast,
    //    and nothing else does: the same rate at every angle, so there is no wall to push through.
    // Letting go levels the wings, but only near upright. Past that the plane stays exactly how the pilot
    // left it, upside down included, and never rights itself.
    // With R.maxBank (the birds) the stick picks a lean, full stick is the steepest, and they never roll over.
    // Left and right only turn them, and up and down only climb or dive, however far they lean.
    var easeR = 1 - Math.exp(-C.response * (1 + (C.stickSnap || 0) * Math.abs(ix)) * dt);
    if (s.rolling) {
      var turnBy = (C.rollSpin || 8) * dt;
      s.roll += s.rolling * turnBy; s.rollLeft -= turnBy; s.rollVel = s.rolling * 1.0;
      if (s.rollLeft <= 0) { s.roll = 0; s.rollVel = 0; s.rolling = 0; }
    } else {
      var free = R.freeRoll, from = free ? LEVEL_FROM : HOLD_FROM, to = free ? LEVEL_TO : HOLD_TO;
      var near = 1 - smooth((Math.abs(s.roll) - from) / (to - from));         // 1 near upright, 0 on its side and beyond
      var level = direct ? 0 : R.maxBank ? 1 / R.maxBank : free ? C.autoLevel * near * (1 - smooth(Math.abs(ix) / LEVEL_STICK))
        : HOLD_LEVEL * near * (1 - smooth((Math.abs(ix) - HOLD_OVER) / (1 - HOLD_OVER)));
      var rate = free || R.maxBank ? 1 : 1 - (1 - HOLD_SLOW) * (1 - near);
      s.rollVel += ((ix * rate - s.roll * level) * R.rollRate * a - s.rollVel) * easeR;
      s.roll += (s.rollVel + deadSide * DEAD_ROLL * near) * dt;
    }
    if (s.roll > Math.PI) s.roll -= 2 * Math.PI; else if (s.roll < -Math.PI) s.roll += 2 * Math.PI;

    // s.spin: 0 = turning, 1 = in a barrel roll. It builds once the plane is past its side and still rolling
    // over, and stays while the roll goes on. The nose then holds straight instead of swinging side to side.
    var fast = smooth((Math.abs(s.rollVel) / (R.rollRate * a) - 0.3) / 0.4), spin = s.spin || 0;
    spin += (fast * smooth((Math.abs(s.roll) - 0.9) / 0.6) * SPIN_IN * (1 - spin) - (1 - fast) * SPIN_OUT * spin) * dt;
    s.spin = R.freeRoll ? clamp(spin, 0, 1) : 0;

    // ---- pitch
    s.pitchVel += (iy * R.pitchRate * a - s.pitchVel) * (1 - Math.exp(-C.response * (1 + (C.stickSnap || 0) * Math.abs(iy)) * dt));
    // The stick works in the plane's own frame: pulling back moves the nose towards the top of the
    // plane. Level, that is a climb; on its side, it is a tight turn; upside down, it is a dive.
    s.pitch += s.pitchVel * (R.maxBank ? 1 : Math.cos(s.roll)) * dt;
    if (!R.maxBank) s.yaw += s.pitchVel * Math.sin(s.roll) / Math.max(0.6, Math.cos(s.pitch)) * dt;
    s.pitch -= s.pitch * PITCH_TRIM * (1 - smooth(Math.abs(iy) / 0.3)) * dt;
    if (!s.rolling) s.pitch -= Math.sin(s.roll) * Math.sin(s.roll) * BANK_NOSE_DROP * (1 - s.spin) * dt;   // nose drops in a bank
    s.pitch -= s.stall * STALL_NOSE_DROP * dt;                 // nose drops in a stall
    if (s.pitch > R.maxPitch) s.pitch = R.maxPitch;
    else if (s.pitch < -R.maxPitch) s.pitch = -R.maxPitch;

    // ---- yaw: coordinated turn from bank, plus the pull of a dead engine
    // turn from bank; fades out between knife-edge and 120 degrees so there is no jolt on the way over
    if (!s.rolling) s.yaw += (1 - s.spin) * clamp(1 + 2 * Math.cos(s.roll), 0, 1) * C.gravity * Math.sin(s.roll) * 1.85 * turnK * dt;
  }

  // One fixed-size integration step.
  function integrate(s, ix, iy, dt, direct) {
    var C = BS.CFG;

    // Control authority: mushy when slow, sharp when fast, mostly gone in a stall.
    // Slower is nimbler: the controls bite harder at low speed (until the stall takes them away),
    // and ease off when fast. Turn radius also shrinks with speed, so slowing down helps dodging.
    // Pulling the thrust back also sharpens the handling (C.idleAgility extra at idle).
    var a = clamp(1.3 - 0.4 * s.speed / C.cruise, 0.85, 1.12) * (1 + (C.idleAgility || 0) * (1 - s.throttle)) * (1 - STALL_AUTH_LOSS * s.stall);

    // Engines
    var engines = (s.engL ? 1 : 0) + (s.engR ? 1 : 0);
    var deadSide = (s.engR ? 0 : 1) - (s.engL ? 0 : 1); // +1 = right engine dead, -1 = left

    attitude(s, ix, iy, dt, a, C, C.turnBoost / (s.speed > MIN_TURN_SPEED ? s.speed : MIN_TURN_SPEED), direct, deadSide);
    s.yaw += deadSide * DEAD_YAW * s.throttle * dt;

    // ---- speed: thrust against drag, trading speed for height through gravity
    var thrustNow = s.throttle * C.thrust * engines / 2;
    var drag = C.dragK * s.speed * s.speed * (s.flaps ? C.flapDragMul : 1);
    s.speed += (thrustNow - drag - C.gravity * Math.sin(s.pitch)) * dt;
    if (s.speed < MIN_SPEED) s.speed = MIN_SPEED;

    // ---- stall
    var vs = s.flaps ? C.stallSpeedFlaps : C.stallSpeed;
    s.stall = clamp((vs - s.speed) / STALL_BAND, 0, 1);

    // ---- position
    if (typeof s.path !== 'number' || s.path !== s.path) s.path = s.pitch;
    s.path += (s.pitch - s.path) * (1 - Math.exp(-(C.pathFollow || 3) * dt));
    var cp = Math.cos(s.path);
    var fx = Math.sin(s.yaw) * cp;
    var fy = Math.sin(s.path);
    var fz = -Math.cos(s.yaw) * cp;
    var dy = (fy * s.speed + s.shoveY - s.stall * STALL_SINK) * dt;
    s.x += (fx * s.speed + s.shoveX) * dt;
    s.y += dy;
    s.z += (fz * s.speed + s.shoveZ) * dt;

    var decay = Math.exp(-SHOVE_DECAY * dt);
    s.shoveX *= decay; s.shoveY *= decay; s.shoveZ *= decay;

    return dy;
  }

  // Advance the airborne plane by dt seconds. input = {x, y, throttle} (may be null).
  // input.direct = true: x is a plain roll rate with no bank holding (the computer pilot holds its own bank).
  function step(s, input, dt) {
    if (!(dt > 0)) return s;
    if (dt > MAX_DT) dt = MAX_DT;
    var ix = 0, iy = 0;
    if (input) {
      ix = clamp(+input.x || 0, -1, 1);
      iy = clamp(+input.y || 0, -1, 1);
      if (typeof input.throttle === 'number' && input.throttle === input.throttle) {
        s.throttle = clamp(input.throttle, 0, 1);
      }
    }
    s.onGround = false;
    var n = Math.ceil(dt / MAX_SUBSTEP - 1e-9);
    if (n < 1) n = 1;
    var h = dt / n, dy = 0;
    for (var i = 0; i < n; i++) dy += integrate(s, ix, iy, h, !!(input && input.direct));
    s.vy = dy / dt;
    return s;
  }

  // Instant barrel roll: dir +1 = to the right, -1 = to the left. Ignored if already rolling.
  function barrelRoll(s, dir) {
    if (s.rolling || s.stall > 0.3) return false;
    s.rolling = dir >= 0 ? 1 : -1;
    s.rollLeft = 2 * Math.PI - s.roll * s.rolling;      // finish exactly wings-level
    return true;
  }

  // A bird hit: push the plane (m/s, decays) and kick its roll/pitch rates (rad/s).
  function shove(s, sx, sy, sz, rollKick, pitchKick) {
    s.shoveX += sx || 0;
    s.shoveY += sy || 0;
    s.shoveZ += sz || 0;
    s.rollVel += rollKick || 0;
    s.pitchVel += pitchKick || 0;
    return s;
  }

  // On the ground after touchdown: wheels pinned to the surface, attitude settles, brakes on.
  function rollout(s, groundY, dt) {
    if (!(dt > 0)) return s;
    if (dt > MAX_DT) dt = MAX_DT;
    var ease = 1 - Math.exp(-5 * dt);
    s.onGround = true;
    s.pitch -= s.pitch * ease;
    s.roll -= s.roll * ease;
    s.pitchVel = 0; s.rollVel = 0; s.spin = 0;
    s.stall = 0;
    s.speed -= ROLLOUT_DECEL * dt;
    if (s.speed < 0) s.speed = 0;
    s.x += Math.sin(s.yaw) * s.speed * dt;
    s.z -= Math.cos(s.yaw) * s.speed * dt;
    s.y = groundY + BS.CFG.wheelHeight;
    s.vy = 0;
    s.shoveX = 0; s.shoveY = 0; s.shoveZ = 0;
    return s;
  }

  BS.Flight = { attitude: attitude, createState: createState, step: step, shove: shove, rollout: rollout, barrelRoll: barrelRoll };
})();
/* ============================ end of BS.Flight (pure maths) ============================ */


/* =====================================================================================
 * BS.PlaneView  --  three.js r128 visuals. THREE is only touched inside functions.
 * Three stylised, generic jet airliners built entirely from code (one is shown at a time):
 *   0 Sprinter  single-aisle twin-jet        1 Voyager  long-haul wide-body twin
 *   2 Titan     double-deck four-engine giant
 * Each has a lofted fuselage, swept tapered wings, turbofans on pylons, a swept tail, moving
 * ailerons / flaps / elevators / rudder, nav lights and three liveries (shared materials).
 * One pooled particle system does engine smoke and fire; the crash burst is pooled too.
 * ===================================================================================== */
(function () {
  'use strict';

  var D2R = Math.PI / 180;
  var FAN_IDLE = 9, FAN_FULL = 34;          // rad/s
  var MAXP = 176;                           // particle pool (smoke + fire)
  var SMOKE_INTERVAL = 0.045;               // s between puffs per dead engine
  var SMOKE_LIFE = 1.9;                     // s
  var DEBRIS = 28, DEBRIS_TRAILS = 5;
  var FLASH_T = 0.32, RING_T = 0.7;
  var AIL_GAIN = 0.2, AIL_MAX = 0.45, ELEV_GAIN = 0.42, ELEV_MAX = 0.45, RUD_GAIN = 0.1;
  var FLAP_DROOP = 0.6;                     // rad
  var BLINK = 1.3;                          // s beacon period
  var WHEEL_BOTTOM = -2.18;                 // matches CFG.wheelHeight for every model

  var LIVERIES = [
    { name: 'Classic', body: 0xf7f7f2, belly: 0xe6e9ee, stripe: 0xe23a2e, tail: 0xe23a2e,
      wing: 0xdfe4ea, nac: 0xffc928, accent: 0xffc928, logo: 0xffffff },
    { name: 'Navy & Gold', body: 0x1c2c5e, belly: 0xeef0f4, stripe: 0xf2b632, tail: 0xf2b632,
      wing: 0xdfe4ea, nac: 0x1c2c5e, accent: 0xf2b632, logo: 0x1c2c5e },
    { name: 'Teal & Orange', body: 0xf5f7f4, belly: 0x0f8f8c, stripe: 0xff8a2a, tail: 0x0f8f8c,
      wing: 0xe6eaee, nac: 0x0f8f8c, accent: 0xff8a2a, logo: 0xff8a2a }
  ];

  /* ------------------------------------------------------------------ the three aircraft
   * Fuselage cross-sections are ellipses (half width W, top T, bottom B about the plane origin).
   * nose/tail tables: [fraction along the taper, top, bottom, width], the last three in units of
   * the full section (-1 = bottom, +1 = top). ang = ring angles in degrees from the top. */
  var ANG12 = [0, 16, 32, 47, 62, 80, 89, 101, 120, 140, 160, 180];
  var TAIL_T = [[0, 1, -1, 1], [0.258, 1, -0.86, 0.93], [0.484, 0.98, -0.58, 0.78], [0.71, 0.94, -0.18, 0.54],
    [0.871, 0.9, 0.22, 0.31], [0.968, 0.85, 0.5, 0.14], [1, 0.72, 0.64, 0.03]];
  var SPECS = [
    {
      name: 'Sprinter', camScale: 0.9, fx: 0.9, radome: 2,
      fus: { z0: -7.6, z1: 8.0, W: 0.95, T: 0.95, B: -0.95, noseLen: 2.6, tailLen: 5.5 },
      nose: [[0, -0.27, -0.33, 0.03], [0.048, -0.06, -0.52, 0.26], [0.17, 0.14, -0.72, 0.52], [0.345, 0.30, -0.87, 0.72],
        [0.517, 0.40, -0.95, 0.85], [0.76, 0.95, -1, 0.96], [1, 1, -1, 1]],
      ang: ANG12, stripeBand: 6,
      glass: function (st, band) { return st === 4 && band <= 3; },
      pillars: [[4, -2.2, 2.2], [4, 30, 34], [4, -34, -30]],
      windows: [{ z0: -4.3, z1: 3.7, step: 0.56, half: 0.13, ta: 65, tb: 78 }],
      doors: [[-5.3, -4.75, 56, 119], [4.0, 4.55, 56, 119]],
      fairing: { sx: 1.07, sy: 0.48, sz: 2.6, y: -0.7, z: -0.65 },
      wing: { b: 6.8, rLE: -2.2, rC: 2.9, tLE: 0.12, tC: 0.85, y0: -0.5, dih: 0.11, curve: 0, tr0: 0.135, tr1: 0.11,
        f: 0.72, n: 2, flap: [0.95, 4.0], ail: [4.12, 6.78], canoes: [1.8, 3.6, 5.3], tip: 'winglet', tipScale: 0.85 },
      engines: [{ x: 2.65, s: 0.88 }],
      stab: { b: 2.8, rLE: 5.75, rC: 1.7, tLE: 6.85, tC: 0.75, y0: 0.65, dih: 0.08, curve: 0, tr0: 0.105, tr1: 0.12, f: 0.68, elev: [0.4, 2.78] },
      fin: { y0: 0.75, h: 3.0, rLE: 4.5, rC: 3.2, tLE: 6.8, tC: 1.35, tr0: 0.095, tr1: 0.11, f: 0.7 },
      gear: { main: [{ x: 1.7, z: 0.4, n: 2, r: 0.4 }], nose: { z: -5.6, r: 0.32 } }
    },
    {
      name: 'Voyager', camScale: 1.1, fx: 1.15, radome: 1,
      fus: { z0: -10.0, z1: 10.6, W: 1.25, T: 1.45, B: -1.05, noseLen: 3.4, tailLen: 7.0 },
      nose: [[0, -0.12, -0.2, 0.03], [0.05, 0.1, -0.45, 0.28], [0.18, 0.36, -0.7, 0.56], [0.36, 0.58, -0.87, 0.77],
        [0.52, 0.72, -0.95, 0.88], [0.76, 0.95, -1, 0.97], [1, 1, -1, 1]],
      ang: ANG12, stripeBand: 6,
      glass: function (st, band) { return st === 4 && band <= 4; },
      pillars: [[4, -1.3, 1.3], [4, 45.5, 48.5], [4, -48.5, -45.5]],
      windows: [{ z0: -5.9, z1: 5.0, step: 0.6, half: 0.14, ta: 63, tb: 75 }],
      doors: [[-6.6, -5.95, 56, 116], [-0.2, 0.4, 56, 116], [5.4, 6.05, 56, 116]],
      fairing: { sx: 1.4, sy: 0.55, sz: 3.5, y: -0.78, z: -0.9 },
      wing: { b: 8.3, rLE: -3.1, rC: 3.7, tLE: 0.75, tC: 1.0, y0: -0.45, dih: 0.03, curve: 0.018, tr0: 0.13, tr1: 0.1,
        f: 0.72, n: 6, flap: [1.3, 5.2], ail: [5.34, 8.27], canoes: [2.3, 4.5, 6.4], tip: 'raked' },
      engines: [{ x: 3.5, s: 1.22 }],
      stab: { b: 3.7, rLE: 7.4, rC: 2.2, tLE: 9.1, tC: 0.85, y0: 0.95, dih: 0.1, curve: 0, tr0: 0.1, tr1: 0.12, f: 0.68, elev: [0.5, 3.68] },
      fin: { y0: 1.25, h: 4.0, rLE: 5.8, rC: 4.1, tLE: 8.9, tC: 1.6, tr0: 0.09, tr1: 0.11, f: 0.7 },
      gear: { main: [{ x: 2.2, z: 0.6, n: 4, r: 0.4 }], nose: { z: -7.2, r: 0.33 } }
    },
    {
      name: 'Titan', camScale: 1.4, fx: 1.5, radome: 1,
      fus: { z0: -11.2, z1: 12.2, W: 1.7, T: 2.7, B: -1.25, noseLen: 3.8, tailLen: 8.4 },
      nose: [[0, -0.42, -0.5, 0.03], [0.05, -0.15, -0.72, 0.27], [0.18, 0.2, -0.88, 0.55], [0.36, 0.55, -0.96, 0.77],
        [0.55, 0.8, -1, 0.9], [0.78, 0.95, -1, 0.97], [1, 1, -1, 1]],
      ang: [0, 16, 32, 46, 60, 74, 86, 97, 106, 122, 140, 160, 180], stripeBand: 7,
      glass: function (st, band) { return (st === 2 && band <= 2) || (st === 3 && band >= 3 && band <= 4); },
      pillars: [[2, -2, 2], [2, 15, 17.5], [2, -17.5, -15]],
      windows: [{ z0: -6.6, z1: 6.2, step: 0.6, half: 0.13, ta: 49, tb: 57 }, { z0: -6.9, z1: 5.2, step: 0.6, half: 0.14, ta: 76, tb: 84 }],
      doors: [[-7.6, -6.95, 71, 104], [-0.25, 0.4, 71, 104], [5.6, 6.25, 71, 104], [-7.3, -6.85, 46, 60]],
      fairing: { sx: 2.0, sy: 0.62, sz: 4.7, y: -1.02, z: -0.9 },
      wing: { b: 11.6, rLE: -4.4, rC: 5.8, tLE: 2.3, tC: 1.5, y0: -0.6, dih: 0.07, curve: 0.004, tr0: 0.14, tr1: 0.1,
        f: 0.72, n: 4, flap: [1.6, 7.0], ail: [7.16, 11.57], canoes: [2.5, 5.85, 9.3], tip: 'winglet', tipScale: 1.5 },
      engines: [{ x: 4.0, s: 1.05 }, { x: 7.7, s: 1.0 }],
      stab: { b: 5.0, rLE: 8.3, rC: 3.0, tLE: 10.7, tC: 1.1, y0: 1.5, dih: 0.1, curve: 0, tr0: 0.1, tr1: 0.12, f: 0.68, elev: [0.7, 4.97] },
      fin: { y0: 2.4, h: 5.2, rLE: 6.2, rC: 5.2, tLE: 10.2, tC: 2.0, tr0: 0.085, tr1: 0.1, f: 0.7 },
      gear: { main: [{ x: 2.9, z: 0.3, n: 4, r: 0.42 }, { x: 1.0, z: 2.3, n: 6, r: 0.42 }], nose: { z: -8.0, r: 0.36 } }
    }
  ];
  var liveryIndex = 0, modelIndex = 1;

  var scene = null, group = null, shadow = null, mats = null;
  var models = [], cur = null;                // cur = the active model record
  var spin = [FAN_FULL, FAN_FULL];
  var flapPos = 0, animT = 0, gearPos = 0;   // gearPos: 0 = down, 1 = retracted
  var tmp = null, tmpColour = null, dummy = null, bufSize = null;

  // particles
  var points = null, pPos = null, pCol = null, pDat = null;
  var pLife = null, pMax = null, pVx = null, pVy = null, pVz = null, pS0 = null, pS1 = null, pKind = null;
  var pNext = 0, pAlive = 0, pDirty = false;
  var smokeTimer = [0, 0], smokeCount = [0, 0], fxAged = false;

  // crash burst
  var fxScene = null, debris = null, flash = null, ring = null;
  var dLife = null, dPos = null, dVel = null, dRot = null, dSpin = null, dSize = null, dTrail = null;
  var debrisLive = false, flashT = 0, ringT = 0, burstGround = 0, burstScale = 1;

  /* ------------------------------------------------------------------ geometry helpers
   * Parts are built as plain triangle soups (arrays of numbers), given normals with a crease
   * angle (smooth where the surface curves, crisp at real edges), then merged per material. */

  function loft(rings) {
    var P = [], n = rings[0].length, i, j, k, c;
    function tri(a, b, d) { P.push(a[0], a[1], a[2], b[0], b[1], b[2], d[0], d[1], d[2]); }
    for (i = 0; i < rings.length - 1; i++) {
      for (j = 0; j < n; j++) {
        var a = rings[i][j], b = rings[i][(j + 1) % n], e = rings[i + 1][j], d = rings[i + 1][(j + 1) % n];
        tri(a, e, b); tri(b, e, d);
      }
    }
    for (k = 0; k < 2; k++) {                       // end caps (fans about the centroid)
      var r = rings[k === 0 ? 0 : rings.length - 1];
      c = [0, 0, 0];
      for (j = 0; j < n; j++) { c[0] += r[j][0] / n; c[1] += r[j][1] / n; c[2] += r[j][2] / n; }
      for (j = 0; j < n; j++) {
        if (k === 0) tri(c, r[j], r[(j + 1) % n]); else tri(c, r[(j + 1) % n], r[j]);
      }
    }
    return orient(P);
  }
  function flip(P) {
    for (var i = 0; i < P.length; i += 9) {
      for (var k = 0; k < 3; k++) { var t = P[i + 3 + k]; P[i + 3 + k] = P[i + 6 + k]; P[i + 6 + k] = t; }
    }
    return P;
  }
  function orient(P) {                               // closed soup: make it face outwards
    var v = 0;
    for (var i = 0; i < P.length; i += 9) {
      v += P[i] * (P[i + 4] * P[i + 8] - P[i + 5] * P[i + 7])
         - P[i + 1] * (P[i + 3] * P[i + 8] - P[i + 5] * P[i + 6])
         + P[i + 2] * (P[i + 3] * P[i + 7] - P[i + 4] * P[i + 6]);
    }
    if (v < 0) flip(P);
    return P;
  }
  function mirror(P) {
    var Q = P.slice();
    for (var i = 0; i < Q.length; i += 3) Q[i] = -Q[i];
    return flip(Q);
  }
  function xform(P, m) {
    var e = m.elements;
    for (var i = 0; i < P.length; i += 3) {
      var x = P[i], y = P[i + 1], z = P[i + 2];
      P[i] = e[0] * x + e[4] * y + e[8] * z + e[12];
      P[i + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
      P[i + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
    }
    return P;
  }
  function crease(P, deg) {
    var nt = P.length / 9, cosA = Math.cos(deg * D2R);
    var FN = new Float32Array(nt * 3), UN = new Float32Array(nt * 3), map = {}, N = new Array(P.length);
    var t, v, i, key, list;
    function keyOf(o) { return Math.round(P[o] * 2000) + '_' + Math.round(P[o + 1] * 2000) + '_' + Math.round(P[o + 2] * 2000); }
    for (t = 0; t < nt; t++) {
      i = t * 9;
      var ax = P[i + 3] - P[i], ay = P[i + 4] - P[i + 1], az = P[i + 5] - P[i + 2];
      var bx = P[i + 6] - P[i], by = P[i + 7] - P[i + 1], bz = P[i + 8] - P[i + 2];
      var nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
      var l = Math.sqrt(nx * nx + ny * ny + nz * nz);
      FN[t * 3] = nx; FN[t * 3 + 1] = ny; FN[t * 3 + 2] = nz;
      if (l > 1e-9) { UN[t * 3] = nx / l; UN[t * 3 + 1] = ny / l; UN[t * 3 + 2] = nz / l; }
      for (v = 0; v < 3; v++) { key = keyOf(i + v * 3); (map[key] || (map[key] = [])).push(t); }
    }
    for (t = 0; t < nt; t++) {
      for (v = 0; v < 3; v++) {
        var o = t * 9 + v * 3;
        list = map[keyOf(o)];
        var sx = 0, sy = 0, sz = 0;
        for (i = 0; i < list.length; i++) {
          var u = list[i];
          if (UN[u * 3] * UN[t * 3] + UN[u * 3 + 1] * UN[t * 3 + 1] + UN[u * 3 + 2] * UN[t * 3 + 2] >= cosA) {
            sx += FN[u * 3]; sy += FN[u * 3 + 1]; sz += FN[u * 3 + 2];
          }
        }
        var len = Math.sqrt(sx * sx + sy * sy + sz * sz);
        if (len > 1e-9) { N[o] = sx / len; N[o + 1] = sy / len; N[o + 2] = sz / len; }
        else { N[o] = 0; N[o + 1] = 1; N[o + 2] = 0; }
      }
    }
    return N;
  }

  // buckets: one merged mesh per material (per model)
  var B = null;
  function bucket(name) { return B[name] || (B[name] = { p: [], n: [] }); }
  function put(name, P, N, pick) {                   // pick(triIndex) -> bucket name / true / falsy
    var nt = P.length / 9;
    for (var t = 0; t < nt; t++) {
      var dest = name;
      if (pick) { var r = pick(t); if (!r) continue; if (r !== true) dest = r; }
      if (!dest) continue;
      var b = bucket(dest);
      for (var k = t * 9; k < t * 9 + 9; k++) { b.p.push(P[k]); b.n.push(N[k]); }
    }
  }
  function putGeo(name, g, x, y, z) {                // a THREE primitive, already rotated/scaled
    if (x || y || z) g.translate(x || 0, y || 0, z || 0);
    var ng = g.index ? g.toNonIndexed() : g, b = bucket(name);
    var pa = ng.attributes.position.array, na = ng.attributes.normal.array;
    for (var i = 0; i < pa.length; i++) { b.p.push(pa[i]); b.n.push(na[i]); }
  }
  function soupGeo(P, N, C) {
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(N), 3));
    if (C) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(C), 3));
    return g;
  }
  // Cylinder lying along Z. rTail is the radius at the +Z (tail) end, rNose at the -Z end.
  function tube(rTail, rNose, len, seg) {
    var g = new THREE.CylinderGeometry(rTail, rNose, len, seg || 10, 1);
    g.rotateX(Math.PI / 2);
    return g;
  }
  function wheel(r, w, seg) {
    var g = new THREE.CylinderGeometry(r, r, w, seg || 12, 1);
    g.rotateZ(Math.PI / 2);
    return g;
  }

  /* ------------------------------------------------------------------ fuselage */
  var S = null, ANG = null, TH = null;               // stations / ring angles of the model being built

  function makeStations(sp) {
    var f = sp.fus, yc = (f.T + f.B) / 2, ry = (f.T - f.B) / 2, out = [], i, t;
    for (i = 0; i < sp.nose.length; i++) {
      t = sp.nose[i];
      out.push([f.z0 + t[0] * f.noseLen, yc + t[1] * ry, yc + t[2] * ry, t[3] * f.W]);
    }
    for (i = 0; i < TAIL_T.length; i++) {
      t = TAIL_T[i];
      out.push([f.z1 - f.tailLen + t[0] * f.tailLen, yc + t[1] * ry, yc + t[2] * ry, t[3] * f.W]);
    }
    return out;
  }
  function fusAt(z, out) {
    var i = 0;
    while (i < S.length - 2 && z > S[i + 1][0]) i++;
    var k = (z - S[i][0]) / (S[i + 1][0] - S[i][0]);
    if (k < 0) k = 0; else if (k > 1) k = 1;
    out[0] = S[i][1] + (S[i + 1][1] - S[i][1]) * k;
    out[1] = S[i][2] + (S[i + 1][2] - S[i][2]) * k;
    out[2] = S[i][3] + (S[i + 1][3] - S[i][3]) * k;
  }
  var fus3 = [0, 0, 0];
  function surfPt(z, deg, off) {                     // point + normal on the fuselage skin
    fusAt(z, fus3);
    var yc = (fus3[0] + fus3[1]) / 2, ry = (fus3[0] - fus3[1]) / 2, w = fus3[2];
    var s = Math.sin(deg * D2R), c = Math.cos(deg * D2R);
    var nx = s / w, ny = c / ry, l = Math.sqrt(nx * nx + ny * ny);
    nx /= l; ny /= l;
    return [w * s + nx * off, yc + ry * c + ny * off, z, nx, ny, 0];
  }
  // a patch lying on the fuselage skin (z0..z1, angle t0..t1 in degrees, + = right side)
  function patch(name, z0, z1, t0, t1, off) {
    var zs = [z0], ts = [t0], i, j, k, b = bucket(name);
    for (i = 0; i < S.length; i++) if (S[i][0] > z0 + 1e-4 && S[i][0] < z1 - 1e-4) zs.push(S[i][0]);
    zs.push(z1);
    var mids = [];
    for (i = 0; i < ANG.length; i++) {
      if (ANG[i] > t0 + 1e-4 && ANG[i] < t1 - 1e-4) mids.push(ANG[i]);
      if (ANG[i] > 0 && -ANG[i] > t0 + 1e-4 && -ANG[i] < t1 - 1e-4) mids.push(-ANG[i]);
    }
    mids.sort(function (a, c) { return a - c; });
    for (i = 0; i < mids.length; i++) ts.push(mids[i]);
    ts.push(t1);
    for (i = 0; i < zs.length - 1; i++) {
      for (j = 0; j < ts.length - 1; j++) {
        var a = surfPt(zs[i], ts[j], off), c = surfPt(zs[i], ts[j + 1], off);
        var d = surfPt(zs[i + 1], ts[j], off), e = surfPt(zs[i + 1], ts[j + 1], off);
        var q = [a, d, c, c, d, e];
        var ux = d[0] - a[0], uy = d[1] - a[1], uz = d[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        var fx = uy * vz - uz * vy, fy = uz * vx - ux * vz;
        if (fx * a[3] + fy * a[4] < 0) q = [a, c, d, c, e, d];        // face outwards
        for (k = 0; k < 6; k++) { b.p.push(q[k][0], q[k][1], q[k][2]); b.n.push(q[k][3], q[k][4], q[k][5]); }
      }
    }
  }

  function buildFuselage(sp) {
    var rings = [], i, j, n = TH.length, nb = ANG.length - 1;
    var sRadome = sp.radome, sTail = sp.nose.length + 2;
    for (i = 0; i < S.length; i++) {
      var yc = (S[i][1] + S[i][2]) / 2, ry = (S[i][1] - S[i][2]) / 2, w = S[i][3], r = [];
      for (j = 0; j < n; j++) r.push([w * Math.sin(TH[j] * D2R), yc + ry * Math.cos(TH[j] * D2R), S[i][0]]);
      rings.push(r);
    }
    var P = loft(rings), N = crease(P, 180), sides = (S.length - 1) * n * 2;
    put(null, P, N, function (t) {
      if (t >= sides) return t < sides + n ? 'dark' : 'tail';
      var q = t >> 1, st = Math.floor(q / n), jj = q % n, band = jj < nb ? jj : n - 1 - jj;
      if (st < sRadome) return 'dark';
      if (sp.glass(st, band)) return 'glass';
      if (st >= sTail) return 'tail';
      if (band === sp.stripeBand) return 'stripe';
      return band > sp.stripeBand ? 'belly' : 'body';
    });

    var k, sg, z;
    for (k = 0; k < sp.pillars.length; k++) {         // windscreen pillars
      var pl = sp.pillars[k];
      patch('body', S[pl[0]][0], S[pl[0] + 1][0], pl[1], pl[2], 0.02);
    }
    for (k = 0; k < sp.windows.length; k++) {         // cabin window rows
      var wr = sp.windows[k];
      for (z = wr.z0; z < wr.z1; z += wr.step) {
        patch('glass', z - wr.half, z + wr.half, wr.ta, wr.tb, 0.02);
        patch('glass', z - wr.half, z + wr.half, -wr.tb, -wr.ta, 0.02);
      }
    }
    for (k = 0; k < sp.doors.length; k++) {           // door outlines with a small window
      for (sg = -1; sg <= 1; sg += 2) {
        var d0 = sp.doors[k][0], d1 = sp.doors[k][1], ta = sp.doors[k][2], tb = sp.doors[k][3], lw = 0.045;
        var la = lw / (sp.fus.T - sp.fus.B) * 2 / D2R;
        var lo = sg > 0 ? ta : -tb, hi = sg > 0 ? tb : -ta;
        patch('dark', d0, d0 + lw, lo, hi, 0.024);
        patch('dark', d1 - lw, d1, lo, hi, 0.024);
        patch('dark', d0, d1, lo, lo + la, 0.024);
        patch('dark', d0, d1, hi - la, hi, 0.024);
        if (tb - ta > 30) patch('glass', d0 + 0.2, d1 - 0.2, sg > 0 ? ta + 9 : -ta - 19, sg > 0 ? ta + 19 : -ta - 9, 0.024);
      }
    }
    var fr = sp.fairing, f = new THREE.SphereGeometry(1, 16, 8);   // wing-to-body fairing
    f.scale(fr.sx, fr.sy, fr.sz);
    f.computeVertexNormals();
    putGeo('belly', f, 0, fr.y, fr.z);
  }

  /* ------------------------------------------------------------------ wing sections */
  var HT = [0, 0, 0.015, 0.32, 0.06, 0.62, 0.18, 0.93, 0.3, 1, 0.45, 0.94, 0.7, 0.6, 1, 0.07];
  function hAt(s) {
    for (var i = 2; i < HT.length; i += 2) {
      if (s <= HT[i]) return HT[i - 1] + (HT[i + 1] - HT[i - 1]) * (s - HT[i - 2]) / (HT[i] - HT[i - 2]);
    }
    return HT[HT.length - 1];
  }
  var UU = [1, 0.7, 0.42, 0.18, 0.06, 0.015, 0, 0.015, 0.06, 0.18, 0.42, 0.7, 1], U_LE = 6;
  // section: {x,y,z (leading edge), c chord, t thickness, f fixed fraction, a thickness-axis angle}
  function secPoint(sec, s, d) {
    var a = sec.a || 0;
    return [sec.x - Math.sin(a) * d, sec.y + Math.cos(a) * d, sec.z + s * sec.c];
  }
  function secRing(sec) {
    var r = [];
    for (var k = 0; k < UU.length; k++) {
      var s = UU[k] * sec.f;
      var d = hAt(s) * sec.t * 0.5 * (k < U_LE ? 1.15 : (k > U_LE ? -0.85 : 0));
      r.push(secPoint(sec, s, d));
    }
    return r;
  }
  function surfRing(sec) {                           // control surface: hinge line back to the trailing edge
    var hh = hAt(sec.f) * sec.t * 0.5;
    return [secPoint(sec, sec.f, hh * 1.15), secPoint(sec, 1, 0.014), secPoint(sec, 1, -0.014), secPoint(sec, sec.f, -hh * 0.85)];
  }
  // wing / tailplane section function from a planform definition (x may be negative = left side)
  function liftFn(d) {
    return function (x) {
      var ax = x < 0 ? -x : x, k = ax / d.b, c = d.rC + (d.tC - d.rC) * k;
      return { x: x, y: d.y0 + d.dih * ax + d.curve * ax * ax, z: d.rLE + (d.tLE - d.rLE) * k, c: c,
        t: c * (d.tr0 + (d.tr1 - d.tr0) * k), f: d.f, a: 0 };
    };
  }
  function finFn(d) {
    return function (y) {
      var k = (y - d.y0) / d.h, c = d.rC + (d.tC - d.rC) * k;
      return { x: 0, y: y, z: d.rLE + (d.tLE - d.rLE) * k, c: c, t: c * (d.tr0 + (d.tr1 - d.tr0) * k), f: d.f, a: -Math.PI / 2 };
    };
  }
  // fixed part of a lifting surface (given rings), with a dark leading-edge strip
  function fixedPart(rings, name, mirrored) {
    var P = loft(rings), n = UU.length, sides = (rings.length - 1) * n * 2;
    if (mirrored) P = P.concat(mirror(P));
    var half = mirrored ? P.length / 18 : P.length / 9;
    put(null, P, crease(P, 72), function (t) {
      var tt = t % half;
      if (tt < sides) { var j = (tt >> 1) % n; if (j >= U_LE - 2 && j <= U_LE + 1) return 'dark'; }
      return name;
    });
  }
  // a hinged surface between two sections; returns the mesh to rotate about x (+ = trailing edge down)
  function hinged(parent, secFn, a, b, material) {
    var sa = secFn(a), sb = secFn(b);
    var P = loft([surfRing(sa), surfRing(sb)]);
    var p0 = secPoint(sa, sa.f, 0), p1 = secPoint(sb, sb.f, 0);
    var X = new THREE.Vector3(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]).normalize();
    var Z = new THREE.Vector3(0, 0, 1); Z.addScaledVector(X, -Z.dot(X)).normalize();
    var Y = new THREE.Vector3().crossVectors(Z, X);
    var m = new THREE.Matrix4().makeBasis(X, Y, Z).setPosition(p0[0], p0[1], p0[2]);
    var holder = new THREE.Group();
    holder.position.set(p0[0], p0[1], p0[2]);
    holder.quaternion.setFromRotationMatrix(m);
    xform(P, new THREE.Matrix4().copy(m).invert());
    var mesh = new THREE.Mesh(soupGeo(P, crease(P, 50)), material);
    holder.add(mesh);
    parent.add(holder);
    return mesh;
  }

  function buildWings(M, sp) {
    var w = sp.wing, wf = liftFn(w), rings = [], i, sg, P;
    for (i = 0; i <= w.n - 1; i++) rings.push(secRing(wf(w.b * i / (w.n - 1))));
    fixedPart(rings, 'wing', true);
    var s0 = wf(w.b);
    s0.f = 1;
    if (w.tip === 'raked') {                          // smoothly raked tip, swept well back
      var e1 = wf(w.b + 0.38), e2 = wf(w.b + 0.72);
      e1.f = 1; e1.z = s0.z + 0.52; e1.c = s0.c * 0.62; e1.t = e1.c * 0.1;
      e2.f = 1; e2.z = s0.z + 1.12; e2.c = s0.c * 0.2; e2.t = e2.c * 0.1;
      P = loft([secRing(s0), secRing(e1), secRing(e2)]);
      P = P.concat(mirror(P));
      put('wing', P, crease(P, 60));
      M.tip = [w.b + 0.72, e2.y, e2.z + e2.c];
      M.navPos = [w.b + 0.5, e1.y + 0.03, e1.z + 0.15];
      M.strobePos = [w.b + 0.72, e2.y + 0.03, e2.z + e2.c];
    } else {                                          // winglet curling up from the tip
      var q = w.tipScale, s1 = wf(w.b + 0.25 * q);
      s1.f = 1; s1.a = 0.35; s1.y += 0.02 * q;
      P = loft([secRing(s0), secRing(s1),
        secRing({ x: s1.x + 0.12 * q, y: s1.y + 0.36 * q, z: s1.z + 0.3 * q, c: s1.c * 0.72, t: 0.085 * q, f: 1, a: 1.15 }),
        secRing({ x: s1.x + 0.17 * q, y: s1.y + 1.0 * q, z: s1.z + 0.8 * q, c: s1.c * 0.42, t: 0.05 * q, f: 1, a: 1.45 })]);
      P = P.concat(mirror(P));
      put('accent', P, crease(P, 60));
      M.tip = [s1.x, s1.y, s1.z + s1.c];
      M.navPos = [s1.x + 0.02, s1.y + 0.02, s1.z + 0.12];
      M.strobePos = [s1.x + 0.17 * q, s1.y + 1.08 * q, s1.z + 0.8 * q + s1.c * 0.42];
    }
    for (i = 0; i < w.canoes.length; i++) {           // flap track fairings under the wing
      for (sg = -1; sg <= 1; sg += 2) {
        var c = wf(w.canoes[i]), g = new THREE.SphereGeometry(1, 8, 6);
        g.scale(0.045 * c.c, 0.05 * c.c, 0.27 * c.c);
        g.computeVertexNormals();
        putGeo('wing', g, sg * w.canoes[i], c.y - c.t * 0.42, c.z + c.c * 0.74);
      }
    }
    M.flapR = hinged(M.group, wf, w.flap[0], w.flap[1], mats.ctrl);
    M.ailR = hinged(M.group, wf, w.ail[0], w.ail[1], mats.ctrl);
    M.flapL = hinged(M.group, wf, -w.flap[1], -w.flap[0], mats.ctrl);
    M.ailL = hinged(M.group, wf, -w.ail[1], -w.ail[0], mats.ctrl);
    return wf;
  }

  function buildTail(M, sp) {
    var fd = sp.fin, ff = finFn(fd), n = UU.length, top = fd.y0 + fd.h;
    var P = loft([secRing(ff(fd.y0 - 0.25)), secRing(ff(fd.y0 + fd.h * 0.5)), secRing(ff(top))]);
    put(null, P, crease(P, 72), function (t) {
      if (t < n * 4) { var j = (t >> 1) % n; if (j >= U_LE - 2 && j <= U_LE + 1) return 'dark'; }
      return 'tail';
    });
    M.rudder = hinged(M.group, ff, fd.y0 + 0.3, top - 0.02, mats.tailCtrl);
    var sd = sp.stab, sf = liftFn(sd);
    fixedPart([secRing(sf(0)), secRing(sf(sd.b))], 'wing', true);
    M.elevR = hinged(M.group, sf, sd.elev[0], sd.elev[1], mats.ctrl);
    M.elevL = hinged(M.group, sf, -sd.elev[1], -sd.elev[0], mats.ctrl);
    // tail logo: a simple gull on both sides of the fin
    var sh = new THREE.Shape(), i, k;
    sh.moveTo(0.62, 0);                                // a swept crescent
    for (i = 1; i <= 20; i++) sh.lineTo(0.62 * Math.cos(i / 20 * Math.PI * 2), 0.62 * Math.sin(i / 20 * Math.PI * 2));
    var hole = new THREE.Path();
    hole.moveTo(0.62, 0.2);
    for (i = 1; i <= 16; i++) hole.lineTo(0.2 + 0.42 * Math.cos(-i / 16 * Math.PI * 2), 0.2 + 0.42 * Math.sin(-i / 16 * Math.PI * 2));
    sh.holes.push(hole);
    var sg = new THREE.ShapeGeometry(sh).toNonIndexed(), pa = sg.attributes.position.array, b = bucket('logo');
    var ls = ff(fd.y0 + fd.h * 0.5), sc = ls.c * 0.4, lx = ls.t * 0.5 * 1.15 + 0.025, lz = ls.z + ls.c * 0.4;
    var lean = (fd.tLE - fd.rLE) / fd.h * 0.25;
    for (k = -1; k <= 1; k += 2) {
      for (i = 0; i < pa.length; i += 3) {
        b.p.push(k * lx, ls.y + pa[i + 1] * sc, lz + pa[i] * sc + pa[i + 1] * sc * lean);
        b.n.push(k, 0, 0);
      }
    }
  }

  /* ------------------------------------------------------------------ engines */
  var NAC = [[-0.04, 0.455], [0, 0.5], [0.14, 0.56], [0.8, 0.61], [1.8, 0.58], [2.7, 0.43]];   // [z from the lip, radius]
  var fanGeo = null;

  function buildEngines(M, sp, wf) {
    var seg = 14, e, i, j, sg;
    var blur = [[], []], blurN = [[], []], hz = [[], []], hzN = [[], []];
    function quad(x, y, z0, z1, w) { return [[x - w, y, z0], [x + w, y, z0], [x + w, y, z1], [x - w, y, z1]]; }
    for (e = 0; e < sp.engines.length; e++) {
      var en = sp.engines[e], q = en.s, w = wf(en.x);
      var ex = en.x, ey = w.y - w.t * 0.45 - 0.72 * q, z0 = w.z - 1.75 * q, zn = z0 + NAC[5][0] * q;
      var rings = [];
      for (i = 0; i < NAC.length; i++) {
        var r = [];
        for (j = 0; j < seg; j++) {
          var a = j / seg * Math.PI * 2;
          r.push([ex + Math.cos(a) * NAC[i][1] * q, ey + Math.sin(a) * NAC[i][1] * q * (i > 1 && i < 5 ? 1.03 : 1), z0 + NAC[i][0] * q]);
        }
        rings.push(r);
      }
      var P = loft(rings), sides = (NAC.length - 1) * seg * 2;
      P = P.concat(mirror(P));
      var half = P.length / 18;
      put(null, P, crease(P, 62), (function (sides, half) {
        return function (t) {
          var tt = t % half;
          if (tt >= sides) return 'dark';               // intake throat and nozzle faces
          return tt < seg * 4 ? 'metal' : 'nac';        // polished intake lip
        };
      })(sides, half));
      var py = loft([quad(ex, ey + 0.42 * q, z0 + 0.4 * q, zn - 0.15 * q, 0.08 * q),
        quad(ex, w.y - w.t * 0.5 - 0.08, w.z + 0.02 * w.c, w.z + 0.5 * w.c, 0.075 * q),
        quad(ex, w.y, w.z + 0.2 * w.c, w.z + 0.55 * w.c, 0.07 * q)]);
      py = py.concat(mirror(py));
      put('nac', py, crease(py, 40));

      for (sg = -1; sg <= 1; sg += 2) {
        var side = sg < 0 ? 0 : 1;                      // 0 = left (s.engL), 1 = right (s.engR)
        putGeo('metal', tube(0.27 * q, 0.31 * q, 0.34 * q, 12), sg * ex, ey, zn + 0.15 * q);
        putGeo('dark', tube(0.02 * q, 0.2 * q, 0.6 * q, 10), sg * ex, ey, zn + 0.52 * q);
        var f = new THREE.Mesh(fanGeo, mats.fan);
        f.position.set(sg * ex, ey, z0 - 0.05 * q);
        f.scale.setScalar(q);
        M.group.add(f);
        M.fans.push(f); M.fanSide.push(side);
        var cg = new THREE.CircleGeometry(0.45 * q, 18).toNonIndexed();
        cg.translate(sg * ex, ey, z0 - 0.065 * q);
        var hg = tube(0.46 * q, 0.3 * q, 3.6 * q, 8).toNonIndexed();
        hg.translate(sg * ex, ey, zn + 0.3 * q + 1.8 * q);
        var ca = cg.attributes.position.array, cn = cg.attributes.normal.array;
        for (i = 0; i < ca.length; i++) { blur[side].push(ca[i]); blurN[side].push(cn[i]); }
        ca = hg.attributes.position.array; cn = hg.attributes.normal.array;
        for (i = 0; i < ca.length; i++) { hz[side].push(ca[i]); hzN[side].push(cn[i]); }
      }
      // the outermost engine on each side is the one that smokes
      M.smoke = [ex, ey + 0.1 * q, zn + 0.2 * q];
      M.hazeZ = zn;
    }
    for (i = 0; i < 2; i++) {
      var bm = new THREE.Mesh(soupGeo(blur[i], blurN[i]), new THREE.MeshBasicMaterial({
        color: 0x767f8c, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide
      }));
      M.group.add(bm);
      M.blur.push(bm);
      var hm = new THREE.Mesh(soupGeo(hz[i], hzN[i]), mats.haze);
      hm.renderOrder = 3;
      M.group.add(hm);
      M.haze.push(hm);
    }
  }
  // fan face (alternating blades) and a spinner with a white swirl, vertex coloured
  function buildFanGeo() {
    var P = [], N = [], C = [], n = 20, R = 0.455, r0 = 0.16, k;
    function v(x, y, z, nx, ny, nz, c) { P.push(x, y, z); N.push(nx, ny, nz); C.push(c[0], c[1], c[2]); }
    var dk = [0.13, 0.15, 0.18], lt = [0.42, 0.46, 0.52], sp = [0.82, 0.84, 0.87], wh = [1, 1, 1];
    for (k = 0; k < n; k++) {
      var a0 = k / n * Math.PI * 2, a1 = (k + 1) / n * Math.PI * 2, col = k % 2 ? lt : dk;
      var c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      v(c0 * r0, s0 * r0, 0, 0, 0, -1, col); v(c1 * R, s1 * R, 0, 0, 0, -1, col); v(c0 * R, s0 * R, 0, 0, 0, -1, col);
      v(c0 * r0, s0 * r0, 0, 0, 0, -1, col); v(c1 * r0, s1 * r0, 0, 0, 0, -1, col); v(c1 * R, s1 * R, 0, 0, 0, -1, col);
      var sc = (k === 0 || k === 1 || k === 10 || k === 11) ? wh : sp;   // swirl marks
      v(0, 0, -0.32, 0, 0, -1, sc); v(c1 * r0 * 1.06, s1 * r0 * 1.06, 0, c1, s1, -0.5, sc); v(c0 * r0 * 1.06, s0 * r0 * 1.06, 0, c0, s0, -0.5, sc);
    }
    return soupGeo(P, N, C);
  }

  /* ------------------------------------------------------------------ gear and lights */
  function bogie(x, z, n, r, topY) {                  // wheel bottoms land on WHEEL_BOTTOM
    var ay = WHEEL_BOTTOM + r, len = topY - ay, k, a, rows = n / 2, gap = 2 * r + 0.08;
    putGeo('metal', new THREE.BoxGeometry(0.15, len, 0.17), x, ay + len / 2, z);
    if (rows > 1) putGeo('metal', new THREE.BoxGeometry(0.13, 0.13, gap * (rows - 1) + 0.1), x, ay, z);
    for (a = 0; a < rows; a++) {
      var wz = z + (a - (rows - 1) / 2) * gap;
      putGeo('metal', wheel(0.07, 0.72 * r / 0.42, 6), x, ay, wz);
      for (k = -1; k <= 1; k += 2) {
        putGeo('dark', wheel(r, 0.22), x + k * 0.25, ay, wz);
        putGeo('metal', wheel(r * 0.48, 0.24, 8), x + k * 0.25, ay, wz);
      }
    }
  }
  function buildGear(sp, wf) {
    var i, sg, k, g = sp.gear;
    for (i = 0; i < g.main.length; i++) {
      var m = g.main[i], w = wf(m.x);
      fusAt(m.z, fus3);
      var topY = m.x > sp.fus.W ? w.y : fus3[1] + 0.25;
      for (sg = -1; sg <= 1; sg += 2) {
        bogie(sg * m.x, m.z, m.n, m.r, topY);
        putGeo('belly', new THREE.BoxGeometry(0.04, 0.6, 0.62), sg * (m.x + 0.12), topY - 0.42, m.z);
      }
    }
    fusAt(g.nose.z, fus3);
    var r = g.nose.r, ay = WHEEL_BOTTOM + r, top = fus3[1] + 0.1;
    putGeo('metal', new THREE.BoxGeometry(0.12, top - ay, 0.13), 0, (top + ay) / 2, g.nose.z);
    putGeo('metal', wheel(0.055, 0.44, 6), 0, ay, g.nose.z);
    for (k = -1; k <= 1; k += 2) {
      putGeo('dark', wheel(r, 0.16), k * 0.15, ay, g.nose.z);
      putGeo('metal', wheel(r * 0.47, 0.18, 8), k * 0.15, ay, g.nose.z);
      putGeo('belly', new THREE.BoxGeometry(0.03, 0.4, 0.7), k * 0.34, fus3[1] - 0.16, g.nose.z);
    }
  }
  function buildLights(M, sp) {
    var P = [], N = [], C = [], f = sp.fus, q = sp.fx;
    function bulb(x, y, z, r, c) {
      var g = new THREE.SphereGeometry(r, 6, 4).toNonIndexed(), pa = g.attributes.position.array, na = g.attributes.normal.array;
      for (var i = 0; i < pa.length; i += 3) {
        P.push(pa[i] + x, pa[i + 1] + y, pa[i + 2] + z); N.push(na[i], na[i + 1], na[i + 2]);
        if (c) C.push(c[0], c[1], c[2]);
      }
    }
    var nv = M.navPos, st = M.strobePos, yc = (f.T + f.B) / 2, ry = (f.T - f.B) / 2;
    bulb(-nv[0], nv[1], nv[2], 0.13 * q, [1, 0.12, 0.1]);        // red, left
    bulb(nv[0], nv[1], nv[2], 0.13 * q, [0.1, 1, 0.3]);          // green, right
    bulb(0, yc + 0.68 * ry, f.z1 + 0.02, 0.11 * q, [1, 1, 1]);   // white, tail
    M.group.add(new THREE.Mesh(soupGeo(P, N, C), mats.lights));
    P = []; N = []; C = null;
    bulb(0, f.T + 0.05, -1.2, 0.19 * q); bulb(0, sp.fairing.y - sp.fairing.sy - 0.03, sp.fairing.z, 0.19 * q);
    M.beacon = new THREE.Mesh(soupGeo(P, N), mats.beacon);
    M.group.add(M.beacon);
    P = []; N = [];
    bulb(-st[0], st[1], st[2], 0.13 * q); bulb(st[0], st[1], st[2], 0.13 * q);
    M.strobe = new THREE.Mesh(soupGeo(P, N), mats.strobe);
    M.group.add(M.strobe);
  }

  function buildModel(index) {
    var sp = SPECS[index];
    var M = { index: index, spec: sp, group: new THREE.Group(), fans: [], fanSide: [], blur: [], haze: [],
      smoke: null, tip: null, navPos: null, strobePos: null, info: null };
    B = {};
    ANG = sp.ang;
    TH = [];
    var k;
    for (k = 0; k < ANG.length; k++) TH.push(ANG[k]);
    for (k = ANG.length - 2; k >= 1; k--) TH.push(-ANG[k]);
    S = makeStations(sp);

    buildFuselage(sp);
    var wf = buildWings(M, sp);
    buildTail(M, sp);
    buildEngines(M, sp, wf);
    // the gear gets its own meshes so it can retract after take-off
    var Bmain = B; B = {};
    buildGear(sp, wf);
    M.gear = new THREE.Group();
    for (var gn in B) M.gear.add(new THREE.Mesh(soupGeo(B[gn].p, B[gn].n), mats[gn]));
    M.group.add(M.gear);
    B = Bmain;
    buildLights(M, sp);

    for (var name in B) {
      var m = new THREE.Mesh(soupGeo(B[name].p, B[name].n), mats[name]);
      m.name = name;
      M.group.add(m);
    }
    B = null;
    M.info = { index: index, name: sp.name, span: Math.round(M.tip[0] * 20) / 10, length: sp.fus.z1 - sp.fus.z0,
      tipX: M.tip[0], tipY: M.tip[1], tipZ: M.tip[2], camScale: sp.camScale };
    M.group.visible = false;
    return M;
  }

  /* ------------------------------------------------------------------ materials / liveries */
  function phong(shine, extra) {
    var p = { color: 0xffffff, shininess: shine, specular: 0x30343a };
    if (extra) for (var k in extra) p[k] = extra[k];
    return new THREE.MeshPhongMaterial(p);
  }
  function makeMaterials() {
    mats = {
      body: phong(45), belly: phong(30), stripe: phong(30), tail: phong(40), wing: phong(30),
      nac: phong(45), accent: phong(40), ctrl: phong(25), tailCtrl: phong(30),
      logo: new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide }),
      glass: phong(110, { color: 0x16304f, specular: 0x9fc4ee }),
      dark: phong(12, { color: 0x262a31, specular: 0x1a1a1a }),
      metal: phong(70, { color: 0xb4bcc6, specular: 0x8a8f96 }),
      fan: new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }),
      haze: new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.05, depthWrite: false }),
      lights: new THREE.MeshBasicMaterial({ vertexColors: true }),
      beacon: new THREE.MeshBasicMaterial({ color: 0xff2a1e }),
      strobe: new THREE.MeshBasicMaterial({ color: 0xffffff })
    };
  }
  function applyLivery() {
    if (!mats) return;
    var L = LIVERIES[liveryIndex];
    mats.body.color.setHex(L.body); mats.belly.color.setHex(L.belly); mats.stripe.color.setHex(L.stripe);
    mats.tail.color.setHex(L.tail); mats.wing.color.setHex(L.wing); mats.nac.color.setHex(L.nac);
    mats.accent.color.setHex(L.accent); mats.logo.color.setHex(L.logo);
    mats.ctrl.color.setHex(L.wing).multiplyScalar(0.84);        // flaps, ailerons, elevators
    mats.tailCtrl.color.setHex(L.tail).multiplyScalar(0.84);    // rudder
  }
  function setLivery(index) {
    var n = LIVERIES.length;
    liveryIndex = ((Math.round(+index || 0) % n) + n) % n;
    applyLivery();
    return liveryIndex;
  }
  function setModel(index) {
    var n = SPECS.length;
    modelIndex = ((Math.round(+index || 0) % n) + n) % n;
    BS.PlaneView.camScale = SPECS[modelIndex].camScale;
    if (models.length) {
      for (var i = 0; i < models.length; i++) models[i].group.visible = i === modelIndex;
      cur = models[modelIndex];
      if (shadow) shadowBase();
    }
    return modelIndex;
  }
  var shadowSX = 1, shadowSY = 1;
  function shadowBase() { shadowSX = cur.info.tipX / 8; shadowSY = cur.info.length / 17.5; }
  function getModelInfo() {
    if (cur) return cur.info;
    var sp = SPECS[modelIndex];                       // before build(): approximate from the spec
    return { index: modelIndex, name: sp.name, span: sp.wing.b * 2 + 0.6, length: sp.fus.z1 - sp.fus.z0,
      tipX: sp.wing.b + 0.3, tipY: sp.wing.y0 + sp.wing.dih * sp.wing.b + sp.wing.curve * sp.wing.b * sp.wing.b,
      tipZ: sp.wing.tLE + sp.wing.tC, camScale: sp.camScale };
  }

  /* ------------------------------------------------------------------ particles (smoke + fire) */
  function ensureTemps() {
    if (tmp) return;
    tmp = new THREE.Vector3(); tmpColour = new THREE.Color(); dummy = new THREE.Object3D(); bufSize = new THREE.Vector2();
  }
  function buildParticles() {
    pPos = new Float32Array(MAXP * 3); pCol = new Float32Array(MAXP * 3); pDat = new Float32Array(MAXP * 3);
    pLife = new Float32Array(MAXP); pMax = new Float32Array(MAXP);
    pVx = new Float32Array(MAXP); pVy = new Float32Array(MAXP); pVz = new Float32Array(MAXP);
    pS0 = new Float32Array(MAXP); pS1 = new Float32Array(MAXP); pKind = new Uint8Array(MAXP);
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pPos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aCol', new THREE.BufferAttribute(pCol, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aDat', new THREE.BufferAttribute(pDat, 3).setUsage(THREE.DynamicDrawUsage));  // size, alpha, glow
    var m = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uScale: { value: 400 } }]),
      vertexShader: [
        'attribute vec3 aCol; attribute vec3 aDat; uniform float uScale;',
        'varying vec3 vCol; varying vec2 vDat;',
        '#include <fog_pars_vertex>',
        'void main() {',
        '  vCol = aCol; vDat = aDat.yz;',
        '  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);',
        '  gl_Position = projectionMatrix * mvPosition;',
        '  gl_PointSize = min(aDat.x * uScale * projectionMatrix[1][1] / max(0.5, -mvPosition.z), uScale * 1.1);',
        '  #include <fog_vertex>',
        '}'].join('\n'),
      fragmentShader: [
        'varying vec3 vCol; varying vec2 vDat;',
        '#include <fog_pars_fragment>',
        'void main() {',
        '  float d = length(gl_PointCoord - 0.5) * 2.0;',
        '  float a = smoothstep(1.0, 0.3, d) * vDat.x;',
        '  if (a < 0.004) discard;',
        '  gl_FragColor = vec4(vCol * (1.2 - 0.45 * gl_PointCoord.y), a);',
        '  #include <fog_fragment>',
        '  gl_FragColor.rgb *= a;',
        '  gl_FragColor.a = a * (1.0 - vDat.y);',
        '}'].join('\n'),
      transparent: true, depthWrite: false, fog: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor
    });
    points = new THREE.Points(g, m);
    points.frustumCulled = false;
    points.renderOrder = 4;
    points.visible = false;
    points.onBeforeRender = function (renderer) {
      renderer.getDrawingBufferSize(bufSize);
      m.uniforms.uScale.value = bufSize.y * 0.5;
    };
    pNext = 0; pAlive = 0;
  }
  // kind: 0 smoke, 1 smoke that starts as flame, 2 fireball
  function spawn(kind, x, y, z, vx, vy, vz, s0, s1, life) {
    var i = pNext;
    pNext = (pNext + 1) % MAXP;
    pPos[i * 3] = x; pPos[i * 3 + 1] = y; pPos[i * 3 + 2] = z;
    pVx[i] = vx; pVy[i] = vy; pVz[i] = vz;
    pS0[i] = s0; pS1[i] = s1; pKind[i] = kind;
    pLife[i] = life; pMax[i] = life;
    pDat[i * 3] = s0; pDat[i * 3 + 1] = 0; pDat[i * 3 + 2] = 0;
    pDirty = true;
    points.visible = true;
  }
  function ageParticles(dt) {
    if (!points || !pDirty) return;
    var alive = 0, damp = Math.exp(-1.6 * dt), i, f, g, h, a, add, r, gr, b, o;
    for (i = 0; i < MAXP; i++) {
      if (pLife[i] <= 0) continue;
      o = i * 3;
      pLife[i] -= dt;
      if (pLife[i] <= 0) { pDat[o] = 0; pDat[o + 1] = 0; continue; }
      alive++;
      f = 1 - pLife[i] / pMax[i];                    // 0 -> 1
      pVx[i] *= damp; pVy[i] = pVy[i] * damp + 1.6 * dt; pVz[i] *= damp;
      pPos[o] += pVx[i] * dt; pPos[o + 1] += pVy[i] * dt; pPos[o + 2] += pVz[i] * dt;
      g = 0.09 + 0.2 * f;
      r = g; gr = g; b = g * 1.06; add = 0;
      a = 0.8 * (1 - f) * (1 - 0.45 * f);
      if (pKind[i] === 0) {
        if (f < 0.08) a *= f / 0.08;
      } else if (pKind[i] === 1) {
        h = 1 - f / 0.24; if (h < 0) h = 0;
        r += (1.0 - r) * h; gr += (0.5 - gr) * h; b += (0.08 - b) * h; add = 0.75 * h;
      } else {
        if (f < 0.25) { h = f / 0.25; r = 1; gr = 0.95 - 0.4 * h; b = 0.65 - 0.55 * h; }
        else if (f < 0.65) { h = (f - 0.25) / 0.4; r = 1 + (0.17 - 1) * h; gr = 0.55 + (0.16 - 0.55) * h; b = 0.1 + (0.16 - 0.1) * h; }
        else { r = 0.17; gr = 0.16; b = 0.16; }
        add = 1 - (f - 0.12) / 0.5; if (add < 0) add = 0; else if (add > 1) add = 1;
        a = 0.95 * (1 - f * f);
      }
      pCol[o] = r; pCol[o + 1] = gr; pCol[o + 2] = b;
      h = 1 - f;
      pDat[o] = pS0[i] + (pS1[i] - pS0[i]) * (1 - h * h);
      pDat[o + 1] = a; pDat[o + 2] = add;
    }
    pDirty = alive > 0;
    pAlive = alive;
    points.visible = alive > 0;
    var at = points.geometry.attributes;
    at.position.needsUpdate = true; at.aCol.needsUpdate = true; at.aDat.needsUpdate = true;
  }
  function clearParticles() {
    if (!points) return;
    for (var i = 0; i < MAXP; i++) { pLife[i] = 0; pDat[i * 3] = 0; pDat[i * 3 + 1] = 0; }
    pAlive = 0; pDirty = false; pNext = 0;
    points.geometry.attributes.aDat.needsUpdate = true;
    points.visible = false;
  }
  function emitSmoke(side, s) {
    var q = cur.spec.fx, e = cur.smoke;
    tmp.set(side === 0 ? -e[0] : e[0], e[1], e[2]);
    cur.group.localToWorld(tmp);
    smokeCount[side]++;
    // every so often the puff starts life as a lick of flame
    var hot = (smokeCount[side] % 5 === 0 || Math.random() < 0.12) ? 1 : 0;
    var carry = 0.18 * s.speed, cp = Math.cos(s.pitch);
    spawn(hot,
      tmp.x + (Math.random() - 0.5) * 0.5, tmp.y + (Math.random() - 0.5) * 0.4, tmp.z + (Math.random() - 0.5) * 0.5,
      Math.sin(s.yaw) * cp * carry + (Math.random() - 0.5) * 3,
      Math.sin(s.pitch) * carry + 0.6 + Math.random() * 2,
      -Math.cos(s.yaw) * cp * carry + (Math.random() - 0.5) * 3,
      (0.9 + Math.random() * 0.5) * q, (4.4 + Math.random() * 2.2) * q, SMOKE_LIFE * (0.8 + Math.random() * 0.4));
  }

  /* ------------------------------------------------------------------ build */
  function build(sc) {
    if (group && group.parent) group.parent.remove(group);
    if (shadow && shadow.parent) shadow.parent.remove(shadow);
    scene = sc;
    ensureTemps();
    if (!group) {                                     // geometry is built once and reused
      group = new THREE.Group();
      group.rotation.order = 'YXZ';
      makeMaterials();
      fanGeo = buildFanGeo();
      for (var mi = 0; mi < SPECS.length; mi++) { models.push(buildModel(mi)); group.add(models[mi].group); }
      applyLivery();

      // plane-shaped shadow on the ground/sea, a height cue for the landing
      var sh = new THREE.Shape(), o = [[0, 8.5], [0.6, 7.8], [1, 6.3], [1, 2.4], [8, -0.2], [8, -1.1], [1, -0.9],
        [1, -5.6], [0.5, -7], [3.2, -7.8], [3.2, -8.6], [0.3, -8.5], [0, -9]], i;
      sh.moveTo(o[0][0], o[0][1]);
      for (i = 1; i < o.length; i++) sh.lineTo(o[i][0], o[i][1]);
      for (i = o.length - 2; i >= 1; i--) sh.lineTo(-o[i][0], o[i][1]);
      shadow = new THREE.Mesh(new THREE.ShapeGeometry(sh), new THREE.MeshBasicMaterial({
        color: 0x000000, transparent: true, opacity: 0.25, depthWrite: false
      }));
      shadow.rotation.order = 'YXZ';
      shadow.rotation.x = -Math.PI / 2;
      shadow.renderOrder = 1;
      buildParticles();
    }
    scene.add(group);
    scene.add(shadow);
    scene.add(points);
    setModel(modelIndex);
    clearParticles();
    smokeTimer[0] = 0; smokeTimer[1] = 0;
    flapPos = 0; gearPos = 0;
    return group;
  }

  /* ------------------------------------------------------------------ per-frame */
  var small = 1;
  function clampAbs(v, m) { return v < -m ? -m : (v > m ? m : v); }

  function update(s, dt) {
    if (!group) return;
    var M = cur;
    group.position.set(s.x, s.y, s.z);
    group.rotation.y = -s.yaw;
    group.rotation.x = s.pitch;
    group.rotation.z = -s.roll;
    small += ((s.small || 1) - small) * (1 - Math.exp(-7 * dt));   // the Mini plane ability shrinks it
    group.scale.setScalar(small);
    group.updateMatrixWorld(true);
    animT += dt;

    // control surfaces
    var k = 1 - Math.exp(-10 * dt);
    flapPos += ((s.flaps ? 1 : 0) - flapPos) * (1 - Math.exp(-2.2 * dt));
    var ail = clampAbs(s.rollVel * AIL_GAIN, AIL_MAX), fl = flapPos * FLAP_DROOP;
    M.ailR.rotation.x += (-ail - M.ailR.rotation.x) * k;      // rolling right: right aileron up
    M.ailL.rotation.x += (ail - M.ailL.rotation.x) * k;
    M.flapL.rotation.x = fl; M.flapR.rotation.x = fl;
    // landing gear: folds up into the belly when s.gearDown is false
    gearPos += ((s.gearDown === false ? 1 : 0) - gearPos) * (1 - Math.exp(-1.5 * dt));
    if (M.gear) { M.gear.scale.y = 1 - 0.9 * gearPos; M.gear.visible = gearPos < 0.96; }
    var el = -clampAbs(s.pitchVel * ELEV_GAIN, ELEV_MAX);     // nose up: elevators up
    M.elevL.rotation.x += (el - M.elevL.rotation.x) * k;
    M.elevR.rotation.x += (el - M.elevR.rotation.x) * k;
    var dead = (s.engR ? 0 : 1) - (s.engL ? 0 : 1);
    var rud = clampAbs(s.rollVel * RUD_GAIN - dead * 0.22, 0.4);  // holds against a dead engine
    M.rudder.rotation.x += (rud - M.rudder.rotation.x) * k;

    // lights
    var ph = (animT % BLINK) / BLINK;
    M.beacon.visible = ph < 0.11;
    M.strobe.visible = (ph > 0.5 && ph < 0.54) || (ph > 0.62 && ph < 0.66);

    // fans: spin with throttle, wind down on a dead engine (engL / engR drive a whole side)
    var ease = 1 - Math.exp(-1.4 * dt), i;
    for (i = 0; i < 2; i++) {
      var alive = i === 0 ? s.engL : s.engR;
      var target = alive ? FAN_IDLE + (FAN_FULL - FAN_IDLE) * s.throttle : 0;
      spin[i] += (target - spin[i]) * ease;
      if (spin[i] < 0.05) spin[i] = 0;
      var blur = spin[i] / FAN_FULL;
      M.blur[i].material.opacity = 0.55 * blur;
      M.blur[i].visible = blur > 0.06;
      M.haze[i].visible = alive && s.throttle > 0.05;

      // smoke (with the odd flicker of flame) from a dead engine
      if (!alive && group.visible) {
        smokeTimer[i] -= dt;
        var guard = 0;
        while (smokeTimer[i] <= 0 && guard++ < 3) { emitSmoke(i, s); smokeTimer[i] += SMOKE_INTERVAL; }
        if (smokeTimer[i] < 0) smokeTimer[i] = 0;
      } else {
        smokeTimer[i] = 0;
      }
    }
    for (i = 0; i < M.fans.length; i++) {
      M.fans[i].rotation.z += spin[M.fanSide[i]] * dt * (M.fanSide[i] === 0 ? 1 : -1);
    }
    mats.haze.opacity = 0.006 + 0.004 * Math.sin(animT * 23) + 0.012 * s.throttle;
    ageParticles(dt);
    fxAged = true;

    // shadow
    if (shadow) {
      var gy = 0;
      if (BS.World && typeof BS.World.heightAt === 'function') {
        gy = BS.World.heightAt(s.x, s.z);
        if (!(gy > 0)) gy = 0;                   // sea surface
      }
      var h = s.y - gy;
      var q = 1 - h / 260; if (q < 0) q = 0; else if (q > 1) q = 1;
      shadow.visible = group.visible && q > 0.02;
      shadow.position.set(s.x, gy + 0.35, s.z);
      shadow.rotation.y = -s.yaw;
      var sc = (0.6 + 0.4 * q) * small, cr = Math.cos(s.roll);
      shadow.scale.set(sc * shadowSX * (0.25 + 0.75 * (cr < 0 ? -cr : cr)), sc * shadowSY, 1);
      shadow.material.opacity = 0.34 * q;
    }
  }

  /* ------------------------------------------------------------------ crash burst */
  function buildBurst(sc) {
    ensureTemps();
    fxScene = sc;
    if (!debris) {
      debris = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.2, 0.7),
        new THREE.MeshLambertMaterial({ color: 0xffffff }), DEBRIS);
      debris.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      debris.frustumCulled = false;
      debris.visible = false;
      dLife = new Float32Array(DEBRIS); dPos = new Float32Array(DEBRIS * 3); dVel = new Float32Array(DEBRIS * 3);
      dRot = new Float32Array(DEBRIS * 3); dSpin = new Float32Array(DEBRIS * 3); dSize = new Float32Array(DEBRIS * 3);
      dTrail = new Float32Array(DEBRIS);
      for (var i = 0; i < DEBRIS; i++) debris.setColorAt(i, tmpColour.setHex(0xffffff));
      flash = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshBasicMaterial({
        color: 0xffe08a, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending
      }));
      flash.visible = false;
      flash.renderOrder = 5;
      var rg = new THREE.RingGeometry(0.72, 1, 30);
      rg.rotateX(-Math.PI / 2);
      ring = new THREE.Mesh(rg, new THREE.MeshBasicMaterial({
        color: 0xffc070, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending
      }));
      ring.visible = false;
      ring.renderOrder = 5;
    }
    sc.add(debris); sc.add(flash); sc.add(ring);
    if (!points) buildParticles();
    if (!points.parent) sc.add(points);
  }

  function explode(sc, s) {
    sc = sc || scene;
    if (!sc) return;
    if (fxScene !== sc || !debris) buildBurst(sc);
    var Q = SPECS[modelIndex].fx;
    burstScale = Q;
    var L = LIVERIES[liveryIndex];
    var fwdX = Math.sin(s.yaw) * s.speed * 0.25, fwdZ = -Math.cos(s.yaw) * s.speed * 0.25;
    var i, o, ang, up, v, c;
    burstGround = 0;
    if (BS.World && typeof BS.World.heightAt === 'function') {
      burstGround = BS.World.heightAt(s.x, s.z);
      if (!(burstGround > 0)) burstGround = 0;
    }
    for (i = 0; i < DEBRIS; i++) {
      o = i * 3;
      ang = Math.random() * Math.PI * 2; up = Math.random(); v = (12 + Math.random() * 30) * (0.7 + 0.3 * Q);
      dVel[o] = Math.cos(ang) * v * (1 - up * 0.5) + fwdX * 1.6;
      dVel[o + 2] = Math.sin(ang) * v * (1 - up * 0.5) + fwdZ * 1.6;
      dVel[o + 1] = 6 + up * 28;
      dPos[o] = s.x; dPos[o + 1] = s.y; dPos[o + 2] = s.z;
      dRot[o] = Math.random() * 6; dRot[o + 1] = Math.random() * 6; dRot[o + 2] = Math.random() * 6;
      dSpin[o] = (Math.random() - 0.5) * 14; dSpin[o + 1] = (Math.random() - 0.5) * 14; dSpin[o + 2] = (Math.random() - 0.5) * 8;
      dSize[o] = (0.7 + Math.random() * 2.2) * Q; dSize[o + 1] = (0.6 + Math.random() * 1.2) * Q; dSize[o + 2] = (0.7 + Math.random() * 1.8) * Q;
      dLife[i] = 1.5 + Math.random() * 1.1;
      dTrail[i] = 0;
      c = i % 7;
      debris.setColorAt(i, tmpColour.setHex(c === 0 ? L.body : c === 1 ? L.tail : c === 2 ? L.wing : c === 3 ? L.nac
        : c === 4 ? 0x2c2e33 : c === 5 ? 0x55595f : L.accent));
    }
    debris.instanceColor.needsUpdate = true;
    debris.visible = true;
    debrisLive = true;

    for (i = 0; i < 18; i++) {                        // fireball
      ang = Math.random() * Math.PI * 2; up = Math.random() * 2 - 0.6; v = (5 + Math.random() * 20) * Q;
      spawn(2, s.x + (Math.random() - 0.5) * 3 * Q, s.y + (Math.random() - 0.5) * 2 * Q, s.z + (Math.random() - 0.5) * 3 * Q,
        Math.cos(ang) * v + fwdX, up * v * 0.6 + 4, Math.sin(ang) * v + fwdZ,
        (3 + Math.random() * 2) * Q, (9 + Math.random() * 6) * Q, 0.75 + Math.random() * 0.7);
    }
    for (i = 0; i < 10; i++) {                        // the smoke that hangs about afterwards
      ang = Math.random() * Math.PI * 2; v = (3 + Math.random() * 8) * Q;
      spawn(0, s.x + (Math.random() - 0.5) * 4 * Q, s.y + Math.random() * 2, s.z + (Math.random() - 0.5) * 4 * Q,
        Math.cos(ang) * v + fwdX * 0.6, 3 + Math.random() * 6, Math.sin(ang) * v + fwdZ * 0.6,
        (4 + Math.random() * 2) * Q, (13 + Math.random() * 7) * Q, 1.8 + Math.random() * 1.1);
    }
    flash.position.set(s.x, s.y, s.z);
    flash.scale.setScalar(3 * Q);
    flash.material.opacity = 1;
    flash.visible = true;
    flashT = FLASH_T;
    ring.position.set(s.x, s.y + 0.5, s.z);
    ring.scale.setScalar(4 * Q);
    ring.material.opacity = 0.9;
    ring.visible = true;
    ringT = RING_T;
  }

  function ageBurst(dt) {
    var i, o, g;
    if (debrisLive) {
      var any = false, d = Math.exp(-0.9 * dt);
      for (i = 0; i < DEBRIS; i++) {
        o = i * 3;
        if (dLife[i] > 0) {
          dLife[i] -= dt;
          dVel[o + 1] -= 22 * dt;
          dVel[o] *= d; dVel[o + 2] *= d;
          dPos[o] += dVel[o] * dt; dPos[o + 1] += dVel[o + 1] * dt; dPos[o + 2] += dVel[o + 2] * dt;
          if (dPos[o + 1] < burstGround + 0.3 && dVel[o + 1] < 0) {   // skip off the ground or the sea
            dPos[o + 1] = burstGround + 0.3;
            dVel[o + 1] *= -0.35; dVel[o] *= 0.6; dVel[o + 2] *= 0.6;
            dSpin[o] *= 0.5; dSpin[o + 1] *= 0.5; dSpin[o + 2] *= 0.5;
          }
          dRot[o] += dSpin[o] * dt; dRot[o + 1] += dSpin[o + 1] * dt; dRot[o + 2] += dSpin[o + 2] * dt;
          if (i < DEBRIS_TRAILS && dLife[i] > 0.5) {                  // a few chunks trail fire
            dTrail[i] -= dt;
            if (dTrail[i] <= 0) {
              dTrail[i] = 0.07;
              spawn(1, dPos[o], dPos[o + 1], dPos[o + 2], 0, 1, 0, 0.9 * burstScale, 3.0 * burstScale, 0.8);
            }
          }
        }
        if (dLife[i] > 0) {
          any = true;
          g = dLife[i] < 0.35 ? dLife[i] / 0.35 : 1;
          dummy.position.set(dPos[o], dPos[o + 1], dPos[o + 2]);
          dummy.rotation.set(dRot[o], dRot[o + 1], dRot[o + 2]);
          dummy.scale.set(dSize[o] * g, dSize[o + 1] * g, dSize[o + 2] * g);
        } else {
          dummy.position.set(0, -500, 0);
          dummy.scale.set(0.0001, 0.0001, 0.0001);
        }
        dummy.updateMatrix();
        debris.setMatrixAt(i, dummy.matrix);
      }
      debris.instanceMatrix.needsUpdate = true;
      if (!any) { debrisLive = false; debris.visible = false; }
    }
    if (flash && flashT > 0) {
      flashT -= dt;
      if (flashT <= 0) flash.visible = false;
      else {
        g = 1 - flashT / FLASH_T;                    // 0 -> 1
        flash.scale.setScalar((3 + g * 24) * burstScale);
        flash.material.opacity = (1 - g) * (1 - g);
      }
    }
    if (ring && ringT > 0) {
      ringT -= dt;
      if (ringT <= 0) ring.visible = false;
      else {
        g = 1 - ringT / RING_T;
        ring.scale.setScalar((4 + (1 - (1 - g) * (1 - g)) * 62) * burstScale);
        ring.material.opacity = 0.9 * (1 - g);
      }
    }
  }

  // Call once per frame (works with or without update() being called in the same frame).
  function updateFx(dt) {
    if (!fxAged) ageParticles(dt);
    fxAged = false;
    ageBurst(dt);
  }

  function reset() {
    var i;
    clearParticles();
    if (debris) { debris.visible = false; debrisLive = false; for (i = 0; i < DEBRIS; i++) dLife[i] = 0; }
    if (flash) flash.visible = false;
    if (ring) ring.visible = false;
    flashT = 0; ringT = 0;
    smokeTimer[0] = 0; smokeTimer[1] = 0; smokeCount[0] = 0; smokeCount[1] = 0;
    spin[0] = FAN_FULL; spin[1] = FAN_FULL;
    flapPos = 0; gearPos = 0;
    for (i = 0; i < models.length; i++) {
      var M = models[i];
      M.ailL.rotation.x = 0; M.ailR.rotation.x = 0; M.flapL.rotation.x = 0; M.flapR.rotation.x = 0;
      M.elevL.rotation.x = 0; M.elevR.rotation.x = 0; M.rudder.rotation.x = 0;
    }
  }

  function setVisible(v) {
    if (group) group.visible = !!v;
    if (shadow && !v) shadow.visible = false;
  }

  var liveryNames = [], modelNames = [], li;
  for (li = 0; li < LIVERIES.length; li++) liveryNames.push(LIVERIES[li].name);
  for (li = 0; li < SPECS.length; li++) modelNames.push(SPECS[li].name);

  BS.PlaneView = {
    build: build, update: update, reset: reset, setVisible: setVisible,
    explode: explode, updateFx: updateFx,
    setLivery: setLivery, liveryNames: liveryNames,
    getLivery: function () { return liveryIndex; },
    setModel: setModel, modelNames: modelNames, getModelInfo: getModelInfo,
    getModel: function () { return modelIndex; },
    camScale: SPECS[modelIndex].camScale,
    getGroup: function () { return group; }
  };
})();


/* =====================================================================================
 * BS.Chase  --  chase camera
 * ===================================================================================== */
(function () {
  'use strict';

  var DIST_BASE = 26, DIST_PER_SPEED = 0.12, HEIGHT = 7;
  var FOV_MIN = 62, FOV_MAX = 82, FOV_V0 = 40, FOV_V1 = 115;
  var BANK_SHARE = 0.35;
  var PITCH_SHARE = 0.55;     // how much of the plane's pitch the camera orbit follows
  var K_YAW = 3.2, K_PITCH = 2.6, K_ROLL = 4.5, K_DIST = 2.5, K_FOV = 2.5;
  var SHAKE_DECAY = 4.5, SHAKE_MAX = 6;
  var MIN_Y = 2, GROUND_CLEAR = 3;

  var yaw = 0, pitch = 0, roll = 0, dist = DIST_BASE, fov = FOV_MIN;
  var shakeAmt = 0, ready = false;
  var look = null;

  function fovFor(speed) {
    var t = (speed - FOV_V0) / (FOV_V1 - FOV_V0);
    if (t < 0) t = 0; else if (t > 1) t = 1;
    return FOV_MIN + (FOV_MAX - FOV_MIN) * t;
  }
  function angDiff(a, b) {            // shortest signed a - b
    var d = (a - b) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2; else if (d < -Math.PI) d += Math.PI * 2;
    return d;
  }

  function place(camera, s) {
    if (!look) look = new THREE.Vector3();
    var cp = Math.cos(pitch);
    var bx = Math.sin(yaw) * cp, by = Math.sin(pitch), bz = -Math.cos(yaw) * cp;
    // the bigger aircraft sit further from the camera (BS.PlaneView.camScale, 1 = standard)
    var cs = (BS.PlaneView && BS.PlaneView.camScale) || 1;
    var cx = s.x - bx * dist * cs;
    var cy = s.y - by * dist * cs + HEIGHT * cs;
    var cz = s.z - bz * dist * cs;

    if (shakeAmt > 0.001) {
      cx += (Math.random() - 0.5) * 2 * shakeAmt;
      cy += (Math.random() - 0.5) * 2 * shakeAmt;
      cz += (Math.random() - 0.5) * 2 * shakeAmt;
    }

    // never under the terrain or the sea
    var floor = MIN_Y;
    if (BS.World && typeof BS.World.heightAt === 'function') {
      var g = BS.World.heightAt(cx, cz) + GROUND_CLEAR;
      if (g > floor) floor = g;
    }
    if (cy < floor) cy = floor;
    camera.position.set(cx, cy, cz);

    // look ahead of the plane along its real heading
    var ahead = 16 + s.speed * 0.12;
    var pc = Math.cos(s.pitch);
    look.set(
      s.x + Math.sin(s.yaw) * pc * ahead,
      s.y + Math.sin(s.pitch) * ahead + 2.5,
      s.z - Math.cos(s.yaw) * pc * ahead
    );
    camera.up.set(0, 1, 0);
    camera.lookAt(look);
    camera.rotateZ(-roll * BANK_SHARE);

    // portrait screens get a wider vertical FOV so the sideways view is not cramped
    var f = fov;
    if (camera.aspect < 1) { f = fov * (1 + 0.35 * (1 - camera.aspect)); if (f > 100) f = 100; }
    if (Math.abs(camera.fov - f) > 0.02) { camera.fov = f; camera.updateProjectionMatrix(); }
  }

  function snap(camera, s) {
    yaw = s.yaw; pitch = s.pitch * PITCH_SHARE; roll = Math.sin(s.roll);
    dist = DIST_BASE + s.speed * DIST_PER_SPEED;
    fov = fovFor(s.speed);
    shakeAmt = 0;
    ready = true;
    place(camera, s);
  }

  function update(camera, s, dt) {
    if (!ready) { snap(camera, s); return; }
    if (!(dt > 0)) dt = 0;
    yaw += angDiff(s.yaw, yaw) * (1 - Math.exp(-K_YAW * dt));
    pitch += (s.pitch * PITCH_SHARE - pitch) * (1 - Math.exp(-K_PITCH * dt));
    // leans into a turn, but stays level in a barrel roll so the spin looks as even as it is
    roll += (Math.sin(s.roll) * (1 - (s.spin || 0)) - roll) * (1 - Math.exp(-K_ROLL * (1 - 0.75 * (s.spin || 0)) * dt));
    dist += (DIST_BASE + s.speed * DIST_PER_SPEED - dist) * (1 - Math.exp(-K_DIST * dt));
    fov += (fovFor(s.speed) - fov) * (1 - Math.exp(-K_FOV * dt));
    shakeAmt *= Math.exp(-SHAKE_DECAY * dt);
    place(camera, s);
  }

  function shake(amount) {
    shakeAmt += amount || 0;
    if (shakeAmt > SHAKE_MAX) shakeAmt = SHAKE_MAX;
  }

  BS.Chase = { update: update, shake: shake, snap: snap };
})();
