// Bird Strike: every sound is synthesised with WebAudio (no audio files). Every method is a safe
// no-op before BS.Audio.init() or when WebAudio is missing, and nothing here can throw into the game.
//
// PUBLIC API (BS.Audio.*)
//   Setup / mix
//     init([ctx])          Build the graph. Call from a click / touch handler; safe to call again.
//                          Optional ctx (e.g. an OfflineAudioContext) is a test hook only.
//     setMuted(bool)       Mute / unmute everything (including sounds other modules route to output()).
//     stopAll()            Fade out the engine, stall horn, runway rumble and any one-shot still ringing.
//                          Call win() / lose() AFTER stopAll(), not before, or they are cut off.
//     cover(amount)        0..1. Muffles the whole mix (master low-pass) while inside a cloud. Every frame OK.
//     context(), output()  The AudioContext and the node other modules should connect their sounds to.
//   Continuous (call every frame; they only move parameters, never allocate)
//     engine(speed, throttle, engines)  Twin-jet: turbine whine + roar + rumble with slow spool.
//                          speed m/s, throttle 0..1, engines 0..2 (1 = thin with uneven surge, 0 = silent).
//     takeoffRumble(speed) Runway rumble with tyre thumps that quicken with speed. 0 stops it.
//     stallWarn(on)        Stall horn: harsh two-reed tone beeping while on.
//   One-shots
//     ring()               Rising chime with a sparkle tail (through a ring / under the bridge).
//     ringMiss()           Short soft "dud".
//     hit([kind])          Meaty thud plus a squawk. kind as squawk(); omitted = a random bird.
//     squawk(kind, [vol])  0 seagull ("keeeow" or laughing "ha-ha-ha"), 1 cockatoo/galah (raspy "RAAAK" that
//                          cracks), 2 duck/pelican ("quack", "quack-quack" or a deep honk); other = random pick.
//                          vol 0..1 (default 1): 0.05 faint and distant, 1 in your face. Under 0.7 s, different
//                          every call; fine to call a few times a second.
//     whoosh()             A flock flashing past.
//     splat()              Wet windscreen splat.
//     bump()               Lighter knock.
//     engineFail()         Bang followed by a spool-down whine.
//     gear(up)             Servo whirr ending in a clunk. up = true rises in pitch, false falls.
//     flaps()              Short whirr.
//     land()               Tyre chirps plus a thump.
//     brake()              Soft rumble fading out (roll-out).
//     crash()              Big cartoon boom with a debris tail.
//     lose()               Short descending "wah-wah" sting.
//     win()                Cheerful five-note fanfare.
//     click()              Tiny UI tick.
//     warn()               Two-tone "birds ahead" alert (caller rate-limits).
//     horn()               Two-tone honk (kept for compatibility).
//   Test hook: _stats() -> { started, ended, live } counts of one-shot sources.
window.BS = window.BS || {};
(function () {
  'use strict';

  // ---- local dials -------------------------------------------------------------------------
  var MASTER = 0.5;         // overall volume (before the limiter)
  var ENGINE_VOL = 0.2;     // engine bus level
  var SFX_VOL = 1.4;        // one-shot bus level
  var STALL_VOL = 0.26;
  var RUMBLE_VOL = 0.28;    // runway rumble at full speed
  var TICK = 0.04;          // s, minimum gap between continuous-parameter updates
  var CEIL = 0.86;          // absolute output ceiling of the soft clipper
  var COVER_OPEN = 18000, COVER_SHUT = 650;   // Hz, master low-pass outside / deep inside a cloud

  var ctx = null, master = null, sfx = null, muted = false;
  var echoIn = null, crunchIn = null, sendOut = null, coverLP = null;
  var eng = null, stall = null, roll = null;
  var stallOn = false;
  var noiseBuf = null, brownBuf = null;
  var live = [];            // one-shot sources still playing
  var started = 0, ended = 0;
  var lastEng = -1, lastEngines = -1, lastThr = 0;
  var lastRoll = -1, rollOn = false;
  var lastCover = -1, coverAmt = 0;
  var unlockBound = false, external = false;

  function cruise() {
    var c = window.BS && BS.CFG;
    return c && c.cruise > 0 ? c.cruise : 75;
  }
  function ok() { return !!(ctx && master && sfx); }
  function clamp01(v) { return isFinite(v) ? Math.min(1, Math.max(0, v)) : 0; }
  function resume() {
    try {
      if (ctx && !external && ctx.state !== 'running' && ctx.resume) {
        var p = ctx.resume();
        if (p && p.catch) p.catch(function () {});
      }
    } catch (e) {}
  }
  function safe(fn) {
    return function (a, b, c) {
      try { return fn(a, b, c); } catch (e) { /* audio must never break the game */ }
    };
  }

  // ---- one-shot building blocks --------------------------------------------------------------
  function track(src, t0, dur, offset) {
    live.push(src);
    started++;
    src.onended = function () {
      ended++;
      var i = live.indexOf(src);
      if (i >= 0) live.splice(i, 1);
    };
    if (offset) src.start(t0, offset); else src.start(t0);
    src.stop(t0 + dur + 0.05);
  }
  // attack / exponential decay envelope
  function env(g, t0, dur, vol, attack) {
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + (attack || 0.008));
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  }
  // attack / hold / release envelope
  function envHold(g, t0, dur, vol, attack, release) {
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + attack);
    g.gain.setValueAtTime(vol, t0 + dur - release);
    g.gain.linearRampToValueAtTime(0.0001, t0 + dur);
  }
  // a per-effect output gain into the one-shot bus, optionally also feeding the echo
  function bus(vol, echoAmt) {
    var g = ctx.createGain();
    g.gain.value = vol;
    g.connect(sfx);
    if (echoAmt && echoIn) {
      var e = ctx.createGain();
      e.gain.value = echoAmt;
      g.connect(e); e.connect(echoIn);
    }
    return g;
  }
  function filter(type, freq, q, dest) {
    var f = ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q || 0.7;
    f.connect(dest || sfx);
    return f;
  }
  function tone(type, f0, f1, t0, dur, vol, attack, dest) {
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t0);
    if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
    env(g, t0, dur, vol, attack);
    o.connect(g);
    g.connect(dest || sfx);
    track(o, t0, dur);
    return o;
  }
  // filtered noise burst; returns the filter so callers can add their own sweeps
  function noise(t0, dur, vol, type, f0, f1, q, attack, dest, hold) {
    if (!noiseBuf) return null;
    var s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noiseBuf;
    s.loop = true;
    f.type = type;
    f.Q.value = q || 0.7;
    f.frequency.setValueAtTime(f0, t0);
    if (f1 && f1 !== f0) f.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
    if (hold) envHold(g, t0, dur, vol, attack || 0.01, hold); else env(g, t0, dur, vol, attack);
    s.connect(f);
    f.connect(g);
    g.connect(dest || sfx);
    track(s, t0, dur, Math.random() * 1.2);
    return f;
  }
  // one oscillator playing a string of gliding notes: segs = [[f0, f1, dur, gap, level], ...]
  function voice(type, segs, t0, vol, dest, mult) {
    var o = ctx.createOscillator(), g = ctx.createGain(), t = t0, m = mult || 1;
    o.type = type;
    g.gain.setValueAtTime(0.0001, t0);
    for (var i = 0; i < segs.length; i++) {
      var sg = segs[i], dur = sg[2], v = vol * (sg[4] || 1);
      var a = Math.min(0.015, dur * 0.3), r = Math.min(0.04, dur * 0.4);
      o.frequency.setValueAtTime(sg[0] * m, t);
      if (sg[1] !== sg[0]) o.frequency.exponentialRampToValueAtTime(sg[1] * m, t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(v, t + a);
      g.gain.setValueAtTime(v, t + dur - r);
      g.gain.linearRampToValueAtTime(0.0001, t + dur);
      t += dur + (sg[3] || 0);
    }
    o.connect(g);
    g.connect(dest || sfx);
    track(o, t0, t - t0);
    return o;
  }
  function segsLen(segs) {
    var t = 0;
    for (var i = 0; i < segs.length; i++) t += segs[i][2] + (segs[i][3] || 0);
    return t;
  }
  // an LFO into any AudioParam for the life of a one-shot (vibrato, tremolo, roughness)
  function lfo(param, type, rate, depth, t0, dur) {
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.value = rate;
    g.gain.value = depth;
    o.connect(g); g.connect(param);
    track(o, t0, dur);
    o._g = g;
    return o;
  }

  // ---- the permanent graph -----------------------------------------------------------------
  function clipCurve() {
    // linear up to 0.6, then a smooth knee that can never exceed CEIL
    var n = 4097, c = new Float32Array(n), k = 0.6, room = CEIL - k;
    for (var i = 0; i < n; i++) {
      var x = (i / (n - 1)) * 2 - 1, a = Math.abs(x);
      var y = a <= k ? a : k + room * (1 - Math.exp(-(a - k) / room));
      c[i] = x < 0 ? -y : y;
    }
    return c;
  }
  function driveCurve(amount) {
    var n = 1025, c = new Float32Array(n);
    for (var i = 0; i < n; i++) {
      var x = (i / (n - 1)) * 2 - 1;
      c[i] = Math.tanh(amount * x) / Math.tanh(amount);
    }
    return c;
  }
  function loop(buf, rate) {
    var s = ctx.createBufferSource();
    s.buffer = buf; s.loop = true;
    if (rate) s.playbackRate.value = rate;
    s.start();
    return s;
  }
  function gainNode(v, dest) {
    var g = ctx.createGain();
    g.gain.value = v;
    if (dest) g.connect(dest);
    return g;
  }
  function oscNode(type, f, dest) {
    var o = ctx.createOscillator();
    o.type = type; o.frequency.value = f;
    if (dest) o.connect(dest);
    o.start();
    return o;
  }

  // Echo send (a short feedback delay that gives chimes and fanfares a tail) and crunch send (soft
  // distortion for booms). Rebuilt by stopAll() so old tails can be faded without muting new sounds.
  function buildSends() {
    sendOut = gainNode(1, master);
    try {
      echoIn = ctx.createGain();
      var dl = ctx.createDelay(0.5), fb = ctx.createGain(), dlp = ctx.createBiquadFilter();
      dl.delayTime.value = 0.13;
      fb.gain.value = 0.34;
      dlp.type = 'lowpass'; dlp.frequency.value = 4200;
      echoIn.connect(dl); dl.connect(dlp); dlp.connect(fb); fb.connect(dl);
      dlp.connect(gainNode(0.6, sendOut));
    } catch (e) { echoIn = null; }
    try {
      crunchIn = ctx.createGain();
      var sh = ctx.createWaveShaper(), clp = ctx.createBiquadFilter();
      sh.curve = driveCurve(4);
      clp.type = 'lowpass'; clp.frequency.value = 2600;
      crunchIn.connect(sh); sh.connect(clp);
      clp.connect(gainNode(0.5 * SFX_VOL, sendOut));
    } catch (e) { crunchIn = null; }
  }

  function buildGraph(given) {
    if (given) {
      ctx = given;
    } else {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
    }
    external = !!given;
    var sr = ctx.sampleRate, i;

    // master -> cloud-cover low-pass -> compressor -> soft clipper (hard ceiling) -> speakers
    master = ctx.createGain();
    master.gain.value = muted ? 0 : MASTER;
    coverLP = ctx.createBiquadFilter();
    coverLP.type = 'lowpass'; coverLP.frequency.value = COVER_OPEN; coverLP.Q.value = 0.5;
    master.connect(coverLP);
    var tail = coverLP;
    try {
      var comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -9; comp.knee.value = 8; comp.ratio.value = 5;
      comp.attack.value = 0.004; comp.release.value = 0.16;
      tail.connect(comp);
      tail = comp;
    } catch (e) {}
    try {
      var clip = ctx.createWaveShaper();
      clip.curve = clipCurve();
      tail.connect(clip);
      tail = clip;
    } catch (e) {}
    tail.connect(ctx.destination);

    sfx = gainNode(SFX_VOL, master);

    // shared noise: white for hiss and bursts, brown for rumbles
    var len = Math.floor(sr * 1.5);
    noiseBuf = ctx.createBuffer(1, len, sr);
    var d = noiseBuf.getChannelData(0);
    for (i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    // brown noise, generated a little long and cross-faded so its loop point cannot thump
    len = Math.floor(sr * 2.5);
    var xf = Math.floor(sr * 0.05), raw = new Float32Array(len + xf), b = 0;
    for (i = 0; i < len + xf; i++) { b = b * 0.985 + (Math.random() * 2 - 1) * 0.06; raw[i] = b; }
    brownBuf = ctx.createBuffer(1, len, sr);
    d = brownBuf.getChannelData(0);
    for (i = 0; i < len; i++) d[i] = raw[i];
    for (i = 0; i < xf; i++) { var w = i / xf; d[i] = raw[i] * w + raw[len + i] * (1 - w); }

    buildSends();

    // ---- jet engines: whine (three partials) + roar (band of white noise) + rumble (brown noise)
    var white = loop(noiseBuf), brown = loop(brownBuf);
    var surgeG = gainNode(1, master);                 // uneven surge on one engine
    var engBus = gainNode(ENGINE_VOL, surgeG);
    var whLP = ctx.createBiquadFilter();
    whLP.type = 'lowpass'; whLP.frequency.value = 3200; whLP.Q.value = 0.5;
    var whG = gainNode(0, engBus);
    whLP.connect(whG);
    var w1G = gainNode(0.5, whLP), w2G = gainNode(0.5, whLP), w3G = gainNode(0.35, whLP);
    var w1 = oscNode('sine', 700, w1G), w2 = oscNode('sine', 706, w2G), w3 = oscNode('triangle', 350, w3G);
    var roarHP = ctx.createBiquadFilter(), roarLP = ctx.createBiquadFilter();
    roarHP.type = 'highpass'; roarHP.frequency.value = 150; roarHP.Q.value = 0.5;
    roarLP.type = 'lowpass'; roarLP.frequency.value = 500; roarLP.Q.value = 0.5;
    var roarG = gainNode(0, engBus);
    white.connect(roarHP); roarHP.connect(roarLP); roarLP.connect(roarG);
    var rumLP = ctx.createBiquadFilter();
    rumLP.type = 'lowpass'; rumLP.frequency.value = 140; rumLP.Q.value = 0.7;
    var rumHP = ctx.createBiquadFilter();
    rumHP.type = 'highpass'; rumHP.frequency.value = 55; rumHP.Q.value = 0.6;   // no wasted sub-bass
    var rumG = gainNode(0, engBus);
    brown.connect(rumHP); rumHP.connect(rumLP); rumLP.connect(rumG);
    // two slow LFOs at unrelated rates make the surge feel uneven; depth is 0 with both engines
    var surgeAmt = gainNode(0, surgeG.gain), surgeBend = gainNode(0, w1.detune);
    var s1 = oscNode('sine', 0.63, surgeAmt), s2 = oscNode('sine', 1.71, surgeAmt);
    s1.connect(surgeBend); s2.connect(surgeBend);
    eng = { w1: w1, w2: w2, w3: w3, w2G: w2G, whG: whG, roarLP: roarLP, roarG: roarG, rumG: rumG,
            surgeAmt: surgeAmt, surgeBend: surgeBend };

    // ---- stall horn: two detuned reeds through a nasal band, gated by a square LFO
    var sg = gainNode(0, master);
    var sbp = ctx.createBiquadFilter();
    sbp.type = 'bandpass'; sbp.frequency.value = 900; sbp.Q.value = 0.8;
    var gate = gainNode(0.5, sbp);
    sbp.connect(sg);
    oscNode('square', 410, gate);
    oscNode('sawtooth', 523, gainNode(0.6, gate));
    var slAmt = gainNode(0.5, gate.gain);
    oscNode('square', 5.5, slAmt);
    stall = { gain: sg };
    stallOn = false;

    // ---- runway roll: brown rumble plus a 60 Hz thump gated by a falling-ramp LFO
    var rollG = gainNode(0, master);
    var trLP = ctx.createBiquadFilter();
    trLP.type = 'lowpass'; trLP.frequency.value = 170; trLP.Q.value = 0.8;
    brown.connect(trLP); trLP.connect(gainNode(2.2, rollG));
    var thLP = ctx.createBiquadFilter();
    thLP.type = 'lowpass'; thLP.frequency.value = 210; thLP.Q.value = 0.7;
    thLP.connect(gainNode(0.55, rollG));
    var thGate = gainNode(0.5, thLP);
    oscNode('triangle', 64, thGate);
    var thAmt = gainNode(-0.5, thGate.gain);          // inverted saw: jump up, fall away
    var thLfo = oscNode('sawtooth', 3, thAmt);
    roll = { gain: rollG, lfo: thLfo };
    rollOn = false;

    lastEng = -1; lastEngines = -1; lastThr = 0; lastRoll = -1; lastCover = -1; coverAmt = 0;
    live = []; started = 0; ended = 0;
    return true;
  }

  function bindUnlock() {
    if (unlockBound) return;
    unlockBound = true;
    // iOS suspends or interrupts the context after a phone call, tab switch or screen lock.
    var again = function () { if (ctx && ctx.state !== 'running') resume(); };
    window.addEventListener('touchend', again, true);
    window.addEventListener('pointerup', again, true);
    window.addEventListener('keydown', again, true);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) again(); });
  }

  // ---- bird voices ---------------------------------------------------------------------------
  function vary(p) { return 1 + (Math.random() * 2 - 1) * p; }
  // One oscillator singing a string of cries. notes = [[fStart, fPeak, fEnd, dur, gap, level], ...]:
  // each cry snaps up from fStart to fPeak in `rise` seconds, then glides to fEnd.
  function cry(type, notes, t0, vol, dest, rise) {
    var o = ctx.createOscillator(), g = ctx.createGain(), t = t0;
    o.type = type;
    g.gain.setValueAtTime(0.0001, t0);
    for (var i = 0; i < notes.length; i++) {
      var n = notes[i], dur = n[3], v = vol * (n[5] || 1), up = Math.min(rise, dur * 0.35);
      o.frequency.setValueAtTime(n[0], t);
      o.frequency.exponentialRampToValueAtTime(n[1], t + up);
      o.frequency.exponentialRampToValueAtTime(n[2], t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(v, t + Math.min(0.012, dur * 0.2));
      g.gain.setValueAtTime(v, t + dur * 0.55);
      g.gain.linearRampToValueAtTime(0.0001, t + dur);
      t += dur + (n[4] || 0);
    }
    o.connect(g);
    g.connect(dest);
    track(o, t0, t - t0);
    return o;
  }
  // pitch by pm, timing by lm, never longer than maxLen seconds in total
  function shaped(notes, pm, lm, maxLen) {
    var len = 0, i, out = [];
    for (i = 0; i < notes.length; i++) len += notes[i][3] + (notes[i][4] || 0);
    if (len * lm > maxLen) lm = maxLen / len;
    for (i = 0; i < notes.length; i++) {
      var n = notes[i];
      out.push([n[0] * pm, n[1] * pm, n[2] * pm, n[3] * lm, (n[4] || 0) * lm, n[5] || 1]);
    }
    out.len = len * lm;
    return out;
  }
  // a nasal throat: two band-pass formants in parallel; returns the node to sing into
  function throat(out, f1, q1, f2, q2, mix2) {
    var inp = ctx.createGain();
    inp.connect(filter('bandpass', f1, q1, out));
    inp.connect(filter('bandpass', f2, q2, gainNode(mix2, out)));
    return inp;
  }

  // Classic comedy birds. Each call differs a little (pitch +-8%, length +-15%) and sometimes picks a
  // different phrase, so a chattering flock never loops. Longest call is under 0.7 s; at most four
  // sources each, all self-stopping.
  function squawkAt(kind, t, level) {
    var out, o, notes, th, i, pm = vary(0.08), lm = vary(0.15);
    if (level <= 0.001) return;
    if (kind !== 0 && kind !== 1 && kind !== 2) kind = Math.floor(Math.random() * 3);
    if (kind === 0) {
      // SEAGULL: the seaside "keeeow", or about half the time the laughing "ha-ha-ha-ha"
      if (Math.random() < 0.5) {
        notes = [[1050, 2050, 1150, 0.5, 0]];
        if (Math.random() < 0.4) notes = [[1000, 1900, 1500, 0.13, 0.03, 0.9], [1050, 2100, 1100, 0.38, 0]];   // "kee-yow"
      } else {
        notes = [];
        var n = 4 + Math.floor(Math.random() * 3), d = 0.115, top = 1950;
        for (i = 0; i < n; i++) {                           // yelps get quicker and sag in pitch
          notes.push([top * 0.6, top, top * 0.66, d, d * 0.28, 1 - i * 0.05]);
          d *= 0.88; top *= 0.955;
        }
      }
      notes = shaped(notes, pm, lm, 0.66);
      out = bus(0.72 * level);
      th = throat(out, 1500 * pm, 3.5, 2900 * pm, 5, 0.7);
      o = cry('sawtooth', notes, t, 0.9, th, 0.045);
      lfo(o.detune, 'triangle', 21 * vary(0.25), 28, t, notes.len);             // pitch jitter, in cents
      noise(t, notes.len, 0.1, 'bandpass', 2600 * pm, 2000 * pm, 2, 0.02, out, 0.05);   // breath
      return;
    }
    if (kind === 1) {
      // COCKATOO / GALAH: an abrupt, ragged "RAAAK" that cracks upward part-way through
      notes = Math.random() < 0.6 ?
        [[2500, 2950, 2650, 0.2, 0.012], [3650, 4150, 3200, 0.17, 0, 0.85]] :
        [[2700, 3100, 2500, 0.14, 0.012], [3800, 4200, 3500, 0.08, 0.012, 0.85], [2900, 3200, 2300, 0.15, 0, 0.95]];
      notes = shaped(notes, pm, lm, 0.6);
      out = bus(0.56 * level);
      th = throat(out, 3000 * pm, 1.6, 4300 * pm, 3, 0.6);
      var rasp = gainNode(0.5, th);
      lfo(rasp.gain, 'square', 68 * vary(0.2), 0.5, t, notes.len);              // full-depth rasp (AM)
      lfo(rasp.gain, 'sawtooth', 11 * vary(0.3), 0.22, t, notes.len);           // ragged wobble
      cry('square', notes, t, 0.9, rasp, 0.006);
      noise(t, notes.len, 0.45, 'bandpass', 3300 * pm, 2800 * pm, 1.5, 0.004, out, 0.04);
      return;
    }
    // DUCK / PELICAN: a punchy "QUACK", a "quack-quack", or now and then a deep honk
    var r = Math.random();
    if (r < 0.18) {
      notes = shaped([[150, 175, 108, 0.34, 0]], pm, lm, 0.6);
      out = bus(1.7 * level);
      th = throat(out, 470 * pm, 2, 1150 * pm, 3, 0.5);
    } else {
      notes = r < 0.6 ? [[300, 415, 255, 0.17, 0]] :
        [[300, 420, 270, 0.13, 0.055], [290, 400, 245, 0.16, 0, 0.95]];
      if (r > 0.88) notes.push([280, 385, 235, 0.14, 0, 0.9]), notes[1][4] = 0.05;   // quack-quack-quack
      notes = shaped(notes, pm, lm, 0.6);
      out = bus(1.7 * level);
      th = throat(out, 1250 * pm, 3, 2300 * pm, 4, 0.5);
    }
    th.connect(gainNode(0.12, out));                                           // a little reedy body
    cry('sawtooth', notes, t, 0.9, th, 0.03);
  }
  // 0..1 volume -> gain. Slightly gentler than linear so a distant call stays audible under the engine.
  function loud(v) {
    v = v === undefined || v === null ? 1 : clamp01(v);
    return Math.pow(v, 0.8);
  }

  function thud(t, level) {
    var out = bus(level);
    tone('sine', 160, 40, t, 0.36, 1.0, 0.004, out);
    tone('triangle', 82, 46, t, 0.26, 0.5, 0.004, out);
    noise(t, 0.16, 0.9, 'lowpass', 1300, 240, 0.7, 0.003, out);
    if (crunchIn) tone('sine', 120, 50, t, 0.14, 0.5, 0.003, crunchIn);
  }

  function servo(t, dur, f0, f1, vol) {
    var out = bus(vol);
    var bp = filter('bandpass', (f0 + f1) * 1.5, 1.2, out);
    var g = ctx.createGain(), o = ctx.createOscillator(), o2 = ctx.createOscillator();
    envHold(g, t, dur, 0.8, 0.05, 0.07);
    g.connect(bp);
    o.type = 'sawtooth'; o2.type = 'square';
    // spin up quickly, hold the travel pitch, wind down at the end
    o.frequency.setValueAtTime(f0 * 0.6, t);
    o.frequency.exponentialRampToValueAtTime(f0, t + 0.08);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur - 0.08);
    o.frequency.exponentialRampToValueAtTime(f1 * 0.6, t + dur);
    o2.frequency.setValueAtTime(f0 * 1.2, t);
    o2.frequency.exponentialRampToValueAtTime(f0 * 2.01, t + 0.08);
    o2.frequency.exponentialRampToValueAtTime(f1 * 2.01, t + dur - 0.08);
    o2.frequency.exponentialRampToValueAtTime(f1 * 1.2, t + dur);
    o.connect(g);
    o2.connect(gainNode(0.4, g));
    track(o, t, dur); track(o2, t, dur);
    lfo(g.gain, 'sawtooth', 57, 0.22, t, dur);       // motor buzz
    noise(t, dur, 0.1, 'bandpass', 2400, 2400, 1.5, 0.04, out, 0.06);
  }

  var Audio = {
    init: function (given) {
      try {
        var useGiven = !!(given && typeof given.createGain === 'function' && typeof given.sampleRate === 'number');
        if (!ctx || (useGiven && given !== ctx)) {
          if (!buildGraph(useGiven ? given : null)) { ctx = null; master = null; sfx = null; return false; }
          if (!external) bindUnlock();
        }
        resume();
        return true;
      } catch (e) {
        ctx = null; master = null; sfx = null; eng = null; stall = null; roll = null;
        return false;
      }
    },

    engine: safe(function (speed, throttle, engines) {
      if (!ok() || !eng) return;
      var now = ctx.currentTime;
      engines = engines === undefined ? 2 : Math.max(0, Math.min(2, engines | 0));
      if (engines === lastEngines && now - lastEng < TICK && now >= lastEng) return;
      lastEng = now;
      speed = isFinite(speed) ? Math.max(0, speed) : 0;
      throttle = clamp01(throttle);

      var sp = Math.min(speed / cruise(), 1.4);
      var n1 = 0.22 + 0.78 * throttle;                    // fan speed: idle is not zero
      var up = throttle >= lastThr - 0.001;
      var tc = up ? 0.75 : 1.15;                          // spool up / down time constants, s
      lastThr = throttle;

      var whF = 430 + 1050 * n1 + 60 * Math.min(sp, 1);
      var whV = 0.05 + 0.07 * n1;
      var roarV = 0.1 + 0.62 * n1 * n1 + 0.2 * Math.min(sp, 1.2);
      var roarF = 380 + 1500 * n1 + 520 * sp;
      var rumV = 0.5 + 0.9 * n1;
      var w2V = 0.5, surge = 0, bend = 0;

      if (engines <= 0) {
        whV = 0; roarV = 0; rumV = 0; tc = 0.25;
      } else if (engines < 2) {
        // one engine out: thinner (less roar and rumble, one whine) with a slow uneven surge
        w2V = 0; roarV *= 0.6; rumV *= 0.35; whV *= 0.9; roarF *= 1.1;
        surge = 0.25; bend = 30;
      }
      if (engines !== lastEngines) {
        eng.w2G.gain.setTargetAtTime(w2V, now, 0.3);
        eng.surgeAmt.gain.setTargetAtTime(surge, now, 0.4);
        eng.surgeBend.gain.setTargetAtTime(bend, now, 0.4);
        lastEngines = engines;
      }
      eng.w1.frequency.setTargetAtTime(whF, now, tc);
      eng.w2.frequency.setTargetAtTime(whF * 1.012, now, tc * 1.15);   // engines never quite match
      eng.w3.frequency.setTargetAtTime(whF * 0.5, now, tc);
      eng.whG.gain.setTargetAtTime(whV, now, tc);
      eng.roarLP.frequency.setTargetAtTime(roarF, now, tc);
      eng.roarG.gain.setTargetAtTime(roarV, now, tc * 0.8);
      eng.rumG.gain.setTargetAtTime(rumV, now, tc * 0.8);
    }),

    takeoffRumble: safe(function (speed) {
      if (!ok() || !roll) return;
      speed = isFinite(speed) ? Math.min(200, Math.max(0, speed)) : 0;
      var on = speed > 0.5, now = ctx.currentTime;
      if (!on && !rollOn) return;
      if (on === rollOn && now - lastRoll < TICK && now >= lastRoll) return;
      lastRoll = now; rollOn = on;
      var v = Math.min(1, speed / 70);
      roll.gain.gain.setTargetAtTime(on ? RUMBLE_VOL * (0.3 + 0.7 * v) : 0, now, on ? 0.12 : 0.08);
      if (on) roll.lfo.frequency.setTargetAtTime(1.5 + speed * 0.17, now, 0.15);
    }),

    stallWarn: safe(function (on) {
      on = !!on;
      if (!ok() || !stall || on === stallOn) return;
      stallOn = on;
      stall.gain.gain.setTargetAtTime(on ? STALL_VOL : 0, ctx.currentTime, 0.015);
    }),

    cover: safe(function (amount) {
      if (!ok() || !coverLP) return;
      amount = clamp01(amount);
      var now = ctx.currentTime;
      if (Math.abs(amount - coverAmt) < 0.01) return;
      var edge = (amount === 0 || amount === 1);
      if (!edge && now - lastCover < TICK && now >= lastCover) return;
      lastCover = now; coverAmt = amount;
      coverLP.frequency.setTargetAtTime(COVER_OPEN * Math.pow(COVER_SHUT / COVER_OPEN, amount), now, 0.22);
    }),

    horn: safe(function () {
      if (!ok()) return;
      resume();
      var t = ctx.currentTime, dur = 0.55;
      var g = bus(0.6), f = filter('lowpass', 1700, 1.2, g);
      envHold(g, t, dur, 0.3, 0.025, 0.09);
      var freqs = [311, 392];
      for (var i = 0; i < freqs.length; i++) {
        var o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(freqs[i] * 0.96, t);
        o.frequency.linearRampToValueAtTime(freqs[i], t + 0.06);
        o.connect(f);
        track(o, t, dur);
      }
    }),

    ring: safe(function () {
      if (!ok()) return;
      var t = ctx.currentTime, out = bus(0.75, 0.45), i;
      var notes = [1047, 1319, 1568, 2093];               // C6 E6 G6 C7
      for (i = 0; i < notes.length; i++) {
        var last = i === notes.length - 1, tn = t + i * 0.07;
        tone('sine', notes[i], 0, tn, last ? 0.7 : 0.4, 0.45, 0.005, out);
        tone('triangle', notes[i] * 2, 0, tn, last ? 0.3 : 0.18, 0.12, 0.004, out);
        tone('sine', notes[i] * 3.01, 0, tn, 0.09, 0.07, 0.003, out);   // glassy strike
      }
      // sparkle tail: quick high pings scattered after the last note
      var sp = [3136, 4186, 3520, 5274, 4699, 6272];
      for (i = 0; i < sp.length; i++) {
        tone('sine', sp[i], 0, t + 0.3 + i * 0.055 + Math.random() * 0.02, 0.16, 0.16 * (1 - i * 0.11), 0.003, out);
      }
    }),

    ringMiss: safe(function () {
      if (!ok()) return;
      var t = ctx.currentTime, out = bus(1.2);
      tone('sine', 233, 150, t, 0.2, 0.7, 0.012, out);
      tone('triangle', 175, 112, t + 0.01, 0.17, 0.45, 0.012, out);
      noise(t, 0.09, 0.22, 'lowpass', 600, 250, 0.7, 0.01, out);
    }),

    hit: safe(function (kind) {
      if (!ok()) return;
      var t = ctx.currentTime;
      thud(t, 1.3);
      squawkAt(typeof kind === 'number' ? (kind | 0) : -1, t + 0.05, 0.85);
    }),

    squawk: safe(function (kind, volume) {
      if (!ok()) return;
      squawkAt(typeof kind === 'number' ? (kind | 0) : -1, ctx.currentTime, loud(volume));
    }),

    whoosh: safe(function () {
      if (!ok()) return;
      var t = ctx.currentTime, dur = 0.55, out = bus(1.1);
      var s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      s.buffer = noiseBuf; s.loop = true;
      f.type = 'bandpass'; f.Q.value = 1.3;
      f.frequency.setValueAtTime(350, t);
      f.frequency.exponentialRampToValueAtTime(2400, t + dur * 0.45);
      f.frequency.exponentialRampToValueAtTime(500, t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.9, t + dur * 0.42);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      s.connect(f); f.connect(g); g.connect(out);
      track(s, t, dur, Math.random());
      lfo(g.gain, 'sine', 19, 0.22, t, dur);              // wing flutter
      tone('sine', 300, 760, t, dur * 0.5, 0.12, dur * 0.4, out);   // a little doppler hint
    }),

    splat: safe(function () {
      if (!ok()) return;
      var t = ctx.currentTime, out = bus(1.6), i;
      noise(t, 0.2, 0.9, 'lowpass', 2600, 300, 1.2, 0.003, out);
      tone('sine', 190, 55, t, 0.16, 0.8, 0.003, out);
      // squelch: resonant sweeps downward, then a few rising droplets
      var f = noise(t + 0.02, 0.3, 0.7, 'bandpass', 1500, 260, 7, 0.01, out);
      if (f) f.Q.setValueAtTime(7, t);
      for (i = 0; i < 4; i++) {
        var td = t + 0.1 + i * 0.055 + Math.random() * 0.02, fd = 380 + Math.random() * 500;
        tone('sine', fd, fd * 2.3, td, 0.05, 0.22, 0.004, out);
      }
    }),

    bump: safe(function () {
      if (!ok()) return;
      var t = ctx.currentTime, out = bus(1.6);
      tone('sine', 230, 105, t, 0.14, 0.8, 0.003, out);
      tone('triangle', 460, 210, t, 0.05, 0.25, 0.002, out);
      noise(t, 0.04, 0.3, 'lowpass', 1500, 500, 0.7, 0.002, out);
    }),

    engineFail: safe(function () {
      if (!ok()) return;
      var t = ctx.currentTime, out = bus(1.25, 0.1);
      // bang
      noise(t, 0.3, 1.0, 'lowpass', 3500, 220, 0.8, 0.002, out);
      tone('sine', 130, 34, t, 0.32, 1.0, 0.003, out);
      if (crunchIn) tone('square', 90, 40, t, 0.2, 0.5, 0.002, crunchIn);
      noise(t + 0.06, 0.12, 0.4, 'bandpass', 1800, 900, 2, 0.003, out);   // backfire pop
      // spool-down: a whine sliding to nothing with its breath of noise
      var t1 = t + 0.12, dur = 1.9;
      var lp = filter('lowpass', 2600, 0.6, out);
      var g = gainNode(0.0001, lp), o = ctx.createOscillator(), o2 = ctx.createOscillator();
      g.gain.setValueAtTime(0.0001, t1);
      g.gain.linearRampToValueAtTime(0.3, t1 + 0.08);
      g.gain.exponentialRampToValueAtTime(0.0001, t1 + dur);
      o.type = 'sawtooth'; o2.type = 'sine';
      o.frequency.setValueAtTime(1500, t1); o.frequency.exponentialRampToValueAtTime(110, t1 + dur);
      o2.frequency.setValueAtTime(2260, t1); o2.frequency.exponentialRampToValueAtTime(160, t1 + dur);
      o.connect(gainNode(0.45, g)); o2.connect(g);
      track(o, t1, dur); track(o2, t1, dur);
      lfo(g.gain, 'sine', 9, 0.06, t1, dur);              // a dying flutter
      noise(t1, dur * 0.8, 0.3, 'bandpass', 2200, 250, 0.9, 0.05, out);
    }),

    gear: safe(function (up) {
      if (!ok()) return;
      var t = ctx.currentTime, dur = 0.95;
      if (up) servo(t, dur, 150, 235, 0.3); else servo(t, dur, 235, 150, 0.3);
      // clunk as the leg locks
      var tc = t + dur - 0.02, out = bus(0.8);
      tone('sine', up ? 150 : 120, 48, tc, 0.16, 0.9, 0.003, out);
      tone('square', 310, 140, tc, 0.05, 0.16, 0.002, out);
      noise(tc, 0.06, 0.5, 'lowpass', 1800, 400, 0.9, 0.002, out);
      if (!up) noise(tc + 0.07, 0.05, 0.25, 'lowpass', 1200, 400, 0.9, 0.002, out);   // second latch
    }),

    flaps: safe(function () {
      if (!ok()) return;
      servo(ctx.currentTime, 0.45, 330, 365, 0.25);
    }),

    land: safe(function () {
      if (!ok()) return;
      var t = ctx.currentTime, out = bus(1.7);
      noise(t, 0.2, 1.6, 'bandpass', 2800, 1500, 7, 0.004, out);
      tone('sawtooth', 2300, 1300, t, 0.1, 0.1, 0.004, out);
      noise(t + 0.1, 0.22, 1.2, 'bandpass', 2500, 1300, 7, 0.004, out);
      tone('sawtooth', 2000, 1150, t + 0.09, 0.1, 0.07, 0.004, out);
      tone('sine', 95, 44, t, 0.32, 0.9, 0.004, out);
      noise(t, 0.2, 0.5, 'lowpass', 500, 120, 0.7, 0.004, out);
    }),

    brake: safe(function () {
      if (!ok()) return;
      var t = ctx.currentTime, dur = 1.6, out = bus(0.8);
      noise(t, dur, 0.9, 'lowpass', 420, 90, 0.8, 0.12, out);
      noise(t, dur * 0.7, 0.12, 'bandpass', 1900, 900, 1.5, 0.15, out);   // faint reverser hiss
      var o = tone('sine', 62, 38, t, dur, 0.35, 0.1, out);
      lfo(o.frequency, 'sine', 11, 4, t, dur);
    }),

    crash: safe(function () {
      if (!ok()) return;
      var t = ctx.currentTime, out = bus(1.0, 0.15), i;
      noise(t, 1.4, 1.0, 'lowpass', 3400, 140, 0.6, 0.004, out);
      noise(t, 0.25, 0.6, 'highpass', 1800, 900, 0.7, 0.002, out);
      tone('sine', 105, 26, t, 1.0, 1.0, 0.005, out);
      tone('triangle', 62, 33, t + 0.02, 0.6, 0.5, 0.005, out);
      if (crunchIn) {
        tone('sawtooth', 70, 30, t, 0.45, 0.6, 0.003, crunchIn);
        noise(t, 0.35, 0.5, 'lowpass', 900, 200, 0.7, 0.003, crunchIn);
      }
      tone('sine', 420, 60, t, 0.3, 0.3, 0.003, out);     // cartoon "pow" drop
      // debris: bits clattering down, getting quieter and sparser
      var td = t + 0.28;
      for (i = 0; i < 10; i++) {
        td += 0.07 + Math.random() * 0.12 + i * 0.012;
        var f = 700 + Math.random() * 3300, v = 0.4 * (1 - i / 12);
        noise(td, 0.07, v, 'bandpass', f, f * 0.7, 6, 0.002, out);
        if (i % 3 === 0) tone('triangle', f * 0.5, f * 0.35, td, 0.09, v * 0.4, 0.002, out);
      }
    }),

    lose: safe(function () {
      if (!ok()) return;
      var t = ctx.currentTime, out = bus(0.55, 0.15), i;
      var segs = [[311, 302, 0.26, 0.04], [294, 285, 0.26, 0.04], [277, 268, 0.26, 0.04], [262, 220, 0.62, 0]];
      var len = segsLen(segs);
      var wah = filter('lowpass', 500, 4, out), tn = t;
      for (i = 0; i < segs.length; i++) {                   // each note opens then closes: "wah"
        var d = segs[i][2];
        wah.frequency.setValueAtTime(420, tn);
        wah.frequency.exponentialRampToValueAtTime(1700, tn + d * 0.3);
        wah.frequency.exponentialRampToValueAtTime(380, tn + d);
        tn += d + (segs[i][3] || 0);
      }
      var o = voice('sawtooth', segs, t, 0.6, wah);
      voice('square', segs, t, 0.2, wah, 0.5);
      lfo(o.frequency, 'sine', 6, 5, t + len - 0.6, 0.6);  // sad wobble on the last note
    }),

    win: safe(function () {
      if (!ok()) return;
      var t = ctx.currentTime, out = bus(0.55, 0.35);
      var lp = filter('lowpass', 4200, 0.7, out);
      var segs = [[523, 523, 0.1, 0.02], [659, 659, 0.1, 0.02], [784, 784, 0.1, 0.02],
                  [1047, 1047, 0.2, 0.04], [1319, 1319, 0.55, 0]];        // C5 E5 G5 C6 E6
      voice('square', segs, t, 0.3, lp);
      voice('sawtooth', segs, t, 0.25, lp, 1.003);
      voice('triangle', segs, t, 0.4, out, 0.5);
      // final chord under the last note, with a sparkle on top
      var tl = t + segsLen(segs) - 0.55;
      tone('triangle', 523, 0, tl, 0.6, 0.3, 0.01, out);
      tone('triangle', 784, 0, tl, 0.6, 0.3, 0.01, out);
      tone('sine', 2637, 0, tl + 0.05, 0.3, 0.12, 0.004, out);
      tone('sine', 3136, 0, tl + 0.12, 0.3, 0.1, 0.004, out);
      noise(tl, 0.25, 0.1, 'highpass', 6000, 6000, 0.7, 0.004, out);       // cymbal-ish splash
    }),

    click: safe(function () {
      if (!ok()) return;
      resume();
      var t = ctx.currentTime, out = bus(1.5);
      tone('sine', 1900, 1300, t, 0.045, 0.6, 0.002, out);
      tone('triangle', 950, 700, t, 0.025, 0.3, 0.002, out);
    }),

    warn: safe(function () {
      if (!ok()) return;
      var t = ctx.currentTime, out = bus(0.55);
      var lp = filter('lowpass', 3000, 0.7, out);
      var segs = [[988, 988, 0.13, 0.03], [740, 740, 0.17, 0]];            // B5 then F#5
      voice('square', segs, t, 0.4, lp);
      voice('sine', segs, t, 0.5, out);
    }),

    setMuted: safe(function (m) {
      muted = !!m;
      if (!ctx || !master) return;
      master.gain.setTargetAtTime(muted ? 0 : MASTER, ctx.currentTime, 0.02);
    }),

    stopAll: safe(function () {
      if (!ok()) return;
      var t = ctx.currentTime, i;
      if (eng) {
        var ps = [eng.whG.gain, eng.roarG.gain, eng.rumG.gain];
        for (i = 0; i < ps.length; i++) { ps[i].cancelScheduledValues(t); ps[i].setTargetAtTime(0, t, 0.04); }
      }
      if (stall) {
        stallOn = false;
        stall.gain.gain.cancelScheduledValues(t);
        stall.gain.gain.setTargetAtTime(0, t, 0.015);
      }
      if (roll) {
        rollOn = false; lastRoll = -1;
        roll.gain.gain.cancelScheduledValues(t);
        roll.gain.gain.setTargetAtTime(0, t, 0.03);
      }
      lastEng = -1; lastEngines = -1; lastThr = 0;
      // fade the old one-shot bus instead of cutting it dead (no click), and give new sounds a fresh one
      var oldBus = sfx, oldSend = sendOut, old = live.slice();
      live.length = 0;
      sfx = gainNode(SFX_VOL, master);
      buildSends();
      oldBus.gain.setTargetAtTime(0, t, 0.012);
      if (oldSend) oldSend.gain.setTargetAtTime(0, t, 0.012);
      for (i = 0; i < old.length; i++) {
        try { old[i].stop(t + 0.08); } catch (e) {}
      }
      if (typeof setTimeout === 'function') {
        setTimeout(function () { try { oldBus.disconnect(); if (oldSend) oldSend.disconnect(); } catch (e) {} }, 400);
      }
    })
  };

  // shared access for other modules that add their own sounds (e.g. wind in atmos.js)
  Audio.context = function () { return ctx; };
  Audio.output = function () { return master; };
  // test hook: how many one-shot sources were started, have ended, and are still playing
  Audio._stats = function () { return { started: started, ended: ended, live: live.length }; };

  BS.Audio = Audio;
})();
