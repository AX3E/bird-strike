// Bird Strike co-op demo: rooms, the lobby, and what the devices tell each other (BS.Net).
// One device is the pilot and runs the whole flight. The others each steer a flock: they send their
// thumb input and draw what the pilot's device says. Everything travels as "presence": one small
// object per device that all the others can read, where only the latest value counts.
//
// My presence object (short keys keep it small):
//   v n c w h  version, nickname, colour, wished-for flock, hidden (tab in the background)
//   y          "ready for the next round" = number of the flight just finished
//   I          bird input  { k flight, x, y, b boost held, a, g, r, px, py, ph }   a/g/r are counters that only go up
//   L          the pilot's lobby claim { r claim number, k flight, p phase, o seating order, f flocks, x next pilot }
//   S B T E R  the pilot's flight: plane and rules, BS.Birds.snapshot(), flock scores, recent events, result
// Whoever holds the claim with the highest r is the pilot. All of it is untrusted, so it is checked on arrival.
window.BS = window.BS || {};
(function () {
  'use strict';
  var VERSION = 3, SEATS = 4, FLOCKS = 3, MAX_BYTES = 3900;
  var LETTERS = 'ACEFHJKMPRTWXY3479', CODE_LEN = 4;            // no O/0, I/1/L, S/5, B/8, Z/2, G/6, U/V, M/N mix-ups
  var PILOT_MS = 48, BIRD_MS = 75, IDLE_MS = 150;              // shortest gap between sends
  var EVENTS = 8;                                             // recent events kept in the presence
  var LOBBY = 0, FLY = 1, END = 2;                            // L.p
  var MODES = ['takeoff', 'fly', 'rollout', 'ending', 'done'], COVER = [null, 'cloud', 'bridge'];
  var FLOCK_NAMES = ['Seagulls', 'Galahs', 'Pelicans'];
  var COLOURS = [['Gold', '#F2B134'], ['Coral', '#FF7A66'], ['Sky', '#5BC0F0'], ['Mint', '#63D69A'], ['Violet', '#B79BFF'], ['Pink', '#FF9CCB']];
  var WEB = !window.claude, WEB_LINK = (BS.CFG && BS.CFG.webLink) || '';
  var NO_ROOM = WEB ? 'This browser cannot connect to other players. Try Safari or Chrome. You can still play solo.' : 'Playing together does not work on this page. You can still play solo.';

  function $(id) { return document.getElementById(id); }
  function nowMs() { return performance.now(); }
  function isInt(v, a, b) { return typeof v === 'number' && v >= a && v <= b && Math.floor(v) === v; }
  function num(v, a, b) { return typeof v === 'number' && v === v ? (v < a ? a : v > b ? b : v) : 0; }
  function r1(v) { return Math.round(v * 10) / 10; }
  function r2(v) { return Math.round(v * 100) / 100; }
  function r3(v) { return Math.round(v * 1000) / 1000; }
  function isId(v) { return typeof v === 'string' && v.length > 0 && v.length <= 128; }
  function cleanText(v, max) {                                // names and messages: printable, short
    if (typeof v !== 'string') return '';
    v = v.slice(0, max * 4).replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '').replace(/\s+/g, ' ').trim();
    return Array.from(v).slice(0, max).join('');
  }
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) {} return null; }

  // ---- transport ----------------------------------------------------------
  // The only part that knows about window.claude. use('room') can take a minute to say no.
  var nsWait = null;
  function capability() {
    var c = window.claude;
    if (!c) return Promise.resolve(BS.WebRoom && BS.WebRoom.possible() ? { web: true } : null);
    if (!c || typeof c.use !== 'function') return Promise.resolve(null);
    if (!nsWait) {
      nsWait = Promise.resolve().then(function () { return c.use('room'); }).then(function (ns) {
        if (!ns) nsWait = null; return ns || null;
      }, function () { nsWait = null; return null; });
    }
    return nsWait;
  }
  function Link(room, onPeers) {
    var off = null, self = this;
    this.list = [];
    function take(list) { if (Array.isArray(list)) { self.list = list; onPeers(list); } }
    try { off = room.onPeers(function (e) { take(e && e.peers); }, function () {}); } catch (e) {}
    this.refresh = function () { try { take(room.peers()); } catch (e) {} };
    this.connected = function () { try { return room.connected() !== false; } catch (e) { return true; } };
    this.send = function (patch) { try { return Promise.resolve(room.presence(patch)); } catch (e) { return Promise.reject(e); } };
    this.leave = function () {
      try { if (typeof off === 'function') off(); } catch (e) {}
      try { var p = room.leave(); if (p && p.catch) p.catch(function () {}); } catch (e) {}
    };
  }

  // ---- state ----------------------------------------------------------------
  var game = null;                       // hooks into main.js, see init()
  var link = null, gen = 0;              // the joined room; gen goes up to cancel anything still pending
  var step = 'off';                      // off | wait | host | join | in
  var view = '', code = '', since = 0, notice = '';
  var me = { id: null, name: '', colour: 0, wish: 0 };
  var mine = {}, dirty = {}, isDirty = false, lastSend = 0, resendAt = 0;
  var members = {};                      // checked peers by id, me included
  var known = null;                      // last lobby claim I followed: { id, L }
  var inFlight = false, asPilot = false, flewAt = 0, flewAs = -1, resultK = -1, wantNext = false, nextAt = 0, missing = 0, notSeated = 0;
  var connLost = 0, connBack = 0, toldLost = false;
  var tally = {}, seen = {}, evs = [], evN = 0, sendN = 0, flockSig = '';
  var F = null, birdN = 0, counts = { k: -1, d: 0, a: 0, g: 0, r: 0 }, sentI = '', evSeen = -1, inbox = [];
  var debug = { sends: 0, maxBytes: 0, errors: 0 };

  // ---- sending ----------------------------------------------------------------
  function put(patch) { for (var k in patch) { if (patch[k] === null) delete mine[k]; else mine[k] = patch[k]; dirty[k] = patch[k]; isDirty = true; } }
  function flush(force) {
    var t = nowMs();
    if (!link) return;
    if (resendAt && t > resendAt) { resendAt = 0; for (var q in mine) dirty[q] = mine[q]; isDirty = true; }
    if (!isDirty) return;
    if (!force && t - lastSend < (inFlight ? (asPilot ? PILOT_MS : BIRD_MS) : IDLE_MS)) return;
    lastSend = t;
    var out = dirty, size = bytes(mine);
    dirty = {}; isDirty = false;
    if (size > MAX_BYTES) { out.B = null; delete mine.B; debug.errors++; }     // never let one oversized part block the rest
    debug.sends++; if (size > debug.maxBytes) debug.maxBytes = size;
    var g = gen;
    link.send(out).catch(function () { if (g === gen) { debug.errors++; resendAt = nowMs() + 700; } });
  }
  function bytes(o) {
    var s = JSON.stringify(o), n = s.length, i;
    for (i = 0; i < s.length; i++) if (s.charCodeAt(i) > 127) n += 2;
    return n;
  }

  // ---- checking what arrives ----------------------------------------------------
  function readClaim(L, owner) {
    if (!L || typeof L !== 'object' || !isInt(L.r, 1, 1e6) || !isInt(L.k, 0, 1e6) || !isInt(L.p, 0, 2)) return null;
    if (!Array.isArray(L.o) || !Array.isArray(L.f) || L.o.length < 1 || L.o.length > SEATS || L.f.length !== L.o.length) return null;
    for (var i = 0; i < L.o.length; i++) {
      if (!isId(L.o[i]) || L.o.indexOf(L.o[i]) !== i || !isInt(L.f[i], -1, FLOCKS - 1)) return null;
      if (L.f[i] >= 0 && L.f.indexOf(L.f[i]) !== i) return null;                 // two people, one flock
    }
    i = L.o.indexOf(owner); if (i < 0 || L.f[i] !== -1) return null;
    return { r: L.r, k: L.k, p: L.p, o: L.o.slice(), f: L.f.slice(), x: isId(L.x) ? L.x : null };
  }
  function readInput(I) {
    if (!I || typeof I !== 'object' || !isInt(I.k, 0, 1e6)) return null;
    return { k: I.k, x: num(I.x, -1, 1), y: num(I.y, -1, 1), b: I.b === 1, a: num(I.a, 0, 1e6), g: num(I.g, 0, 1e6), r: num(I.r, 0, 1e6), ph: num(I.ph, -1, 1), px: num(I.px, -1, 1), py: num(I.py, -1, 1) };
  }
  function readPeer(p) {
    if (!p || p.kind === 'agent' || !isId(p.peer)) return null;
    var q = p.presence;
    if (!q || typeof q !== 'object' || q.v !== VERSION) return null;
    var c = isInt(q.c, 0, COLOURS.length - 1) ? q.c : 0;
    return { id: p.peer, me: p.sameTab === true, name: cleanText(q.n, 12) || COLOURS[c][0], colour: c, wish: isInt(q.w, 0, FLOCKS - 1) ? q.w : 0,
      hid: !!q.h, ready: isInt(q.y, 0, 1e6) ? q.y : -1, I: readInput(q.I), L: readClaim(q.L, p.peer), raw: q };
  }
  function onPeers(list) {
    var out = {}, i, m, id = null;
    for (i = 0; i < list.length && i < 40; i++) {
      if (list[i] && list[i].sameTab === true && isId(list[i].peer)) id = list[i].peer;
      m = readPeer(list[i]); if (m) out[m.id] = m;
    }
    if (id) me.id = id;
    members = out;
  }
  // numbers only, sensibly nested: BS.Birds never sees anything else from another device
  function plainNumbers(v, depth, left) {
    if (v === null || typeof v === 'boolean') return true;
    if (typeof v === 'number') return v === v && Math.abs(v) < 1e6;
    if (typeof v === 'string') return v.length <= 12;
    if (typeof v !== 'object' || depth > 4) return false;
    for (var k in v) if (--left.n < 0 || k === '__proto__' || !plainNumbers(v[k], depth + 1, left)) return false;
    return true;
  }
  function readFlight(m, k) {
    var S = m.raw.S, i, t = nowMs();
    if (!Array.isArray(S) || S.length !== 28 || S[0] !== k || (F && F.k === k && S[1] === F.n)) return;
    for (i = 0; i < S.length; i++) if (typeof S[i] !== 'number' || S[i] !== S[i] || Math.abs(S[i]) > 1e7) return;
    if (!isInt(S[2], 0, 4)) return;
    var old = F && F.k === k ? F : null, f = old || { k: k, vx: 0, vy: 0, vz: 0, scores: {}, birds: null };
    var dt = old ? S[3] - old.clock : 0, x = num(S[5], -9e3, 9e3), y = num(S[6], -100, 5e3), z = num(S[7], -3e4, 9e3);
    if (old && dt > 0.01 && dt < 0.6) {                                          // true speed over the ground, shoves included
      var q = 0.7, sx = (x - f.x) / dt, sy = (y - f.y) / dt, sz = (z - f.z) / dt;
      if (sx * sx + sy * sy + sz * sz < 4e4) { f.vx += (sx - f.vx) * q; f.vy += (sy - f.vy) * q; f.vz += (sz - f.vz) * q; }
    }
    f.n = S[1]; f.mode = MODES[S[2]]; f.clock = S[3]; f.t = S[4]; f.x = x; f.y = y; f.z = z;
    f.yaw = S[8]; f.pitch = S[9]; f.roll = S[10]; f.rollVel = num(S[11], -12, 12); f.pitchVel = num(S[12], -6, 6);
    f.speed = num(S[13], 0, 300); f.throttle = num(S[14], 0, 1);
    var b = S[15] | 0; f.engL = !!(b & 1); f.engR = !!(b & 2); f.flaps = !!(b & 4); f.gearDown = !!(b & 8); f.onGround = !!(b & 16); f.rolling = !!(b & 32);
    f.hull = num(S[16], 0, 99) | 0; f.hullMax = num(S[17], 1, 99) | 0; f.score = num(S[18], 0, 99999) | 0;
    f.passed = S[19] | 0; f.hit = S[20] | 0; f.hide = num(S[21], 0, 60); f.shield = num(S[22], 0, 60); f.boost = num(S[23], 0, 60);
    f.cover = COVER[S[24] | 0] || null; f.plane = num(S[25], 0, 2) | 0; f.livery = num(S[26], 0, 9) | 0; f.stall = num(S[27], 0, 1);
    f.at = t;
    var B = m.raw.B; if (Array.isArray(B) && plainNumbers(B, 0, { n: 400 })) f.birds = B;
    var T = m.raw.T;
    if (Array.isArray(T)) for (i = 0; i < T.length && i < SEATS; i++) if (Array.isArray(T[i]) && isInt(T[i][0], 0, 4)) f.scores[T[i][0]] = num(T[i][1], 0, 99999) | 0;
    F = f;
    // events carry a running number, so each is told once; someone arriving mid-flight skips the old ones
    var E = m.raw.E, top = evSeen, e;
    if (Array.isArray(E)) {
      for (i = 0; i < E.length && i < EVENTS; i++) {
        e = E[i]; if (!Array.isArray(e) || !isInt(e[0], 1, 1e9) || typeof e[1] !== 'string') continue;
        if (evSeen >= 0 && e[0] > evSeen) inbox.push({ type: e[1].slice(0, 12), a: num(e[2], -1, 99), b: num(e[3], -1, 99) });
        if (e[0] > top) top = e[0];
      }
    }
    evSeen = Math.max(top, 0);
  }
  function readResult(R, k) {
    if (!R || typeof R !== 'object' || R.k !== k || !Array.isArray(R.b)) return null;
    var out = { k: k, ok: !!R.ok, why: cleanText(R.w, 160), total: num(R.t, 0, 99999) | 0, rings: num(R.g, 0, 99) | 0, hull: num(R.h, 0, 99) | 0, hullMax: num(R.m, 1, 99) | 0,
      pilotId: isId(R.i) ? R.i : null, pilot: cleanText(R.n, 12) || 'Pilot', colour: isInt(R.c, 0, COLOURS.length - 1) ? R.c : 0, birds: [] };
    for (var i = 0; i < R.b.length && i < 6; i++) {
      var b = R.b[i]; if (!Array.isArray(b) || !isInt(b[3], 0, FLOCKS - 1)) continue;
      out.birds.push({ id: isId(b[0]) ? b[0] : null, name: cleanText(b[1], 12) || 'Bird', colour: isInt(b[2], 0, COLOURS.length - 1) ? b[2] : 0, flock: b[3],
        strikes: num(b[4], 0, 999) | 0, bumps: num(b[5], 0, 999) | 0, near: num(b[6], 0, 999) | 0, score: num(b[7], 0, 99999) | 0 });
    }
    return out;
  }

  // ---- who is the pilot --------------------------------------------------------
  // The highest claim wins; a tie goes to the lower id, so every device picks the same one.
  function leader() {
    var best = null, id, L;
    for (id in members) {
      L = id === me.id ? null : members[id].L;
      if (L && (!best || L.r > best.L.r || (L.r === best.L.r && id < best.id))) best = { id: id, L: L };
    }
    if (mine.L && me.id && (!best || mine.L.r > best.L.r || (mine.L.r === best.L.r && me.id < best.id))) best = { id: me.id, L: mine.L };
    return best;
  }
  function here(id) { return id === me.id || !!members[id]; }
  function nameOf(id) { return id === me.id ? me.name : members[id] ? members[id].name : 'Someone'; }
  function colourOf(id) { return id === me.id ? me.colour : members[id] ? members[id].colour : 0; }
  function wishOf(id) { return id === me.id ? me.wish : members[id] ? members[id].wish : 0; }
  function claimPut(L) { var c = { r: L.r, k: L.k, p: L.p, o: L.o, f: L.f }; if (L.x) c.x = L.x; put({ L: c }); flush(true); }
  function seat(order) {                                          // give everyone but me a flock: keep, then wish, then what is left
    var L = mine.L, f = [], used = {}, i, j, id, was;
    for (i = 0; i < order.length; i++) {
      id = order[i]; f[i] = -1; if (id === me.id) continue;
      was = L ? L.o.indexOf(id) : -1; was = was >= 0 ? L.f[was] : -1;
      if (was >= 0 && !used[was]) { f[i] = was; used[was] = 1; }
    }
    for (i = 0; i < order.length; i++) {
      id = order[i]; if (id === me.id) continue;
      j = wishOf(id);
      if (f[i] !== j && !used[j] && (f[i] < 0 || !inFlight)) { if (f[i] >= 0) delete used[f[i]]; f[i] = j; used[j] = 1; }   // flocks stay put during a flight
      if (f[i] < 0) { for (j = 0; j < FLOCKS && used[j]; j++); f[i] = j; used[j] = 1; }
    }
    return f;
  }
  function claim(r, k, order) {
    order = order.filter(here); if (order.indexOf(me.id) < 0) order.unshift(me.id);
    order = order.slice(0, SEATS); if (order.indexOf(me.id) < 0) order[SEATS - 1] = me.id;
    delete mine.L; put({ S: null, B: null, T: null, E: null, R: null, I: null });
    known = { id: me.id, L: null }; missing = 0; wantNext = false; nextAt = 0;
    claimPut({ r: r, k: k, p: LOBBY, o: order, f: seat(order) });
    known.L = mine.L;
  }
  function dropClaim() { put({ L: null, S: null, B: null, T: null, E: null, R: null }); }
  function steady() { return !connLost && nowMs() - connBack > 3000; }            // peers can only be judged gone on a good connection

  // ---- once a frame, and from a slow timer when the tab is in the background ------
  function tick() {
    if (!link) return;
    var t = nowMs(), up = link.connected();
    if (!up && !connLost) connLost = t;
    if (up && connLost) { connLost = 0; connBack = t; toldLost = false; resendAt = t; }
    if (connLost && t - connLost > 1500 && !toldLost) { toldLost = true; if (inFlight && asPilot) game.toast('Connection lost: the computer has the birds', 2.5); }
    var a = me.id ? leader() : null;

    if (step === 'host') {
      if (a && a.id !== me.id) return enter(newCode(), true);                       // that room is taken
      if (t - since > 1300 && me.id) { step = 'in'; claim(1, 0, [me.id]); show('lobby'); return; }
      else if (t - since > 15000) return quit('Could not open a room. Try again in a moment.');
    } else if (step === 'join') {
      if (a && a.L.o.indexOf(me.id) >= 0) { step = 'in'; known = a; show('lobby'); }
      else if (a && a.L.o.length >= SEATS && t - since > 2500) return quit('Room ' + code + ' is full. It holds four players.');
      else if (!a && t - since > 8000) return quit('Nobody is in room ' + code + '. Check the code, and make sure the host has the game open.');
      else if (t - since > 20000) return quit('Could not join room ' + code + '. Try again in a moment.');
    }
    if (step === 'in') {
      if (a && a.id === me.id) lead(t);
      else {
        if (mine.L) {                                                            // someone else holds a newer claim
          var flew = inFlight && asPilot;
          dropClaim();
          if (flew) { leaveFlight(); say('You were away, so the others carried on.'); show('lobby'); }
        }
        if (a) follow(a, t); else alone(t);
      }
      if (step === 'in') { drawLobby(); drawWait(t); if ($('result').style.display === 'flex') $('btnAgain').textContent = nextLabel(); }
    }
    flush(false);
  }

  // I am the pilot: seat people, hand out flocks, pass the pilot's seat on after a flight
  function lead(t) {
    var L = mine.L, order = L.o, id, i, gone = [], came = [];
    missing = 0; notSeated = 0; known = { id: me.id, L: L };
    if (steady()) order = order.filter(function (q) { if (here(q)) return true; gone.push(q); return false; });
    for (id in members) if (order.indexOf(id) < 0 && id !== me.id && order.length < SEATS) { if (order === L.o) order = order.slice(); order.push(id); came.push(id); }
    var f = seat(order);
    if (order.join() !== L.o.join() || f.join() !== L.f.join()) {
      claimPut({ r: L.r, k: L.k, p: L.p, o: order, f: f, x: L.x }); L = known.L = mine.L;
      if (inFlight) {
        for (i = 0; i < gone.length; i++) game.toast((tally[gone[i]] ? tally[gone[i]].n : 'A player') + ' left: the computer has their flock', 2.4);
        for (i = 0; i < came.length; i++) game.toast(nameOf(came[i]) + ' joined as the ' + FLOCK_NAMES[f[order.indexOf(came[i])]], 2.4);
      }
    }
    if (inFlight) {
      for (i = 0; i < L.o.length; i++) if (L.o[i] !== me.id) row(L.o[i], L.f[i]);
      var list = activeFlocks(), sig = list.join(); if (sig !== flockSig) { flockSig = sig; game.flocks(list); }
    }
    if (L.p === END) {
      for (id in members) if (members[id].ready === L.k && L.o.indexOf(id) >= 0) wantNext = true;
      if (wantNext) {
        var nx = nextPilot(L.o, me.id);
        wantNext = false; nextAt = t;
        put({ R: null, S: null, B: null, T: null, E: null });
        claimPut({ r: L.r, k: L.k, p: LOBBY, o: L.o, f: L.f, x: nx === me.id ? null : nx });
      }
    } else if (L.x && t - nextAt > 5000) {                                         // they did not pick it up: carry on
      say(nameOf(L.x) + ' is not answering, so you fly again.');
      claimPut({ r: L.r, k: L.k, p: L.p, o: L.o, f: L.f });
    }
  }
  function nextPilot(order, from) {
    for (var i = 1, n = order.length, at = order.indexOf(from); i < n; i++) {
      var id = order[(at + i) % n];
      if (id === me.id || (members[id] && !members[id].hid)) return id;
    }
    return from;
  }

  // I follow the pilot
  function follow(a, t) {
    var L = a.L, m = members[a.id], seated = L.o.indexOf(me.id) >= 0;
    if (known && known.id !== a.id && inFlight) { leaveFlight(); say(nameOf(a.id) + ' has taken the pilot\'s seat.'); show('lobby'); }
    var quiet = known && known.id === a.id && known.k === L.k && known.quiet;
    missing = 0; known = { id: a.id, L: L, k: L.k, quiet: quiet };
    if (L.x === me.id && !document.hidden) { claim(L.r + 1, L.k, L.o); say('Your turn to fly.'); return; }
    if (!seated) {                                                              // a lost connection can cost you the seat for a moment
      if (!notSeated) notSeated = t;
      if (steady() && t - notSeated > 6000) quit(L.o.length >= SEATS ? 'Room ' + code + ' is full. It holds four players.' : 'You lost your place in room ' + code + '. Join again.');
      return;
    }
    notSeated = 0;
    if (L.p === FLY) {
      var fl = L.f[L.o.indexOf(me.id)];
      if (!inFlight || fl !== flewAs) {                                          // starting, arriving mid-flight, or re-seated after a drop-out
        flewAs = fl;
        F = null; evSeen = -1; inbox.length = 0; sentI = '';
        if (counts.k !== L.k) counts = { k: L.k, d: 0, a: 0, g: 0, r: 0 };
        inFlight = true; asPilot = false; flewAt = t; show('');
        game.startBird(fl);
      }
      readFlight(m, L.k);
      // a pilot who has been away too long is replaced, in seating order
      var idle = F ? t - F.at : 0;
      if ((m.hid || idle > 5000)) {
        if (!known.quiet) known.quiet = t;
        if (steady() && !document.hidden && t - known.quiet > 25000 + turn(L.o, a.id) * 2000) takeOver(a, 'The pilot\'s device went quiet, so that flight is over.');
      } else known.quiet = 0;
    } else {
      if (L.p === END && inFlight) {
        readFlight(m, L.k);
        var R = readResult(m.raw.R, L.k);
        if (R) { leaveFlight(true); resultK = L.k; game.result(R); }
      } else if (inFlight) { leaveFlight(); say('The pilot ended the flight.'); show('lobby'); }
      if (m.hid) {
        if (!known.quiet) known.quiet = t;
        if (steady() && !document.hidden && t - known.quiet > 60000 + turn(L.o, a.id) * 2000) takeOver(a, nameOf(a.id) + ' has been away, so the next player has the pilot\'s seat.');
      } else known.quiet = 0;
    }
  }
  function takeOver(a, msg) {
    if (inFlight) leaveFlight();
    say(msg); claim(a.L.r + 1, a.L.k, a.L.o); show('lobby');
  }
  function turn(order, from) {                                    // how many seats after the old pilot I sit, 0 = next
    var n = order.length, me0 = order.indexOf(me.id), at = order.indexOf(from), q = 0;
    for (var i = 1; i < n; i++) { var id = order[(at + i) % n]; if (id === me.id) return q; if (here(id)) q++; }
    return me0 < 0 ? n : q;
  }
  // nobody holds the pilot's seat: they closed the game or lost the connection
  function alone(t) {
    if (!steady()) return;
    if (!missing) missing = t;
    if (t - missing < 2500 || !known || !known.L) return;
    if (inFlight) { leaveFlight(); say('The pilot left, so that flight is over.'); show('lobby'); }
    else if (!notice) say('The pilot left the room.');
    if (!document.hidden && t - missing > 2700 + turn(known.L.o, known.id) * 1500) { var r = known.L.r + 1, k = known.L.k, o = known.L.o; claim(r, k, o); }
  }

  function leaveFlight(keep) { inFlight = false; asPilot = false; flockSig = ''; put({ I: null }); wait(false); if (!keep) game.stop(); }

  // ---- the pilot's side of a flight ------------------------------------------------
  function row(id, flock) {
    var q = tally[id] || (tally[id] = { id: id, n: '', c: 0, f: flock, st: 0, bu: 0, ne: 0, sc: 0 });
    if (members[id]) { q.n = members[id].name; q.c = members[id].colour; }
    q.f = flock; return q;
  }
  function activeFlocks() {                                        // flocks with somebody actually at the controls
    var L = mine.L, out = [];
    if (L && !connLost) for (var i = 0; i < L.o.length; i++) if (L.f[i] >= 0 && members[L.o[i]] && !members[L.o[i]].hid) out.push(L.f[i]);
    return out.sort();
  }
  function atFlock(flock) { var L = mine.L, i = L ? L.f.indexOf(flock) : -1; return i >= 0 && activeFlocks().indexOf(flock) >= 0 ? L.o[i] : null; }
  function startFlight() {
    var L = mine.L;
    if (!L || L.p === FLY || L.x || inFlight || !activeFlocks().length) return;
    tally = {}; seen = {}; evs = []; evN = 0; flockSig = '';
    inFlight = true; asPilot = true; wantNext = false;
    put({ R: null, S: null, B: null, T: null, E: [] });
    claimPut({ r: L.r, k: L.k + 1, p: FLY, o: L.o, f: L.f });
    known = { id: me.id, L: mine.L };
    say(''); show(''); flockSig = activeFlocks().join();
    game.startPilot(activeFlocks());
  }
  // copy everyone's thumbs onto their flocks; an action counter that moved = pressed once
  function fillInputs(dest) {
    var L = mine.L; if (!L || !dest) return;
    for (var i = 0; i < L.o.length; i++) {
      var m = members[L.o[i]], e = dest[L.f[i]]; if (!m || !e || L.f[i] < 0) continue;
      var I = m.I && m.I.k === L.k && !m.hid ? m.I : null;
      e.x = I ? I.x : 0; e.y = I ? I.y : 0; if (!I) { e.boost = false; continue; }
      var q = seen[m.id] || (seen[m.id] = { d: 0, a: 0, g: 0, r: 0 });
      e.pickX = I.px; e.pickY = I.py; e.pickH = I.ph;
      e.boost = !!I.b;
      if (I.a > q.a) { q.a = I.a; e.ability = true; }
      if (I.g > q.g) { q.g = I.g; e.go = true; }
      if (I.r > q.r) { q.r = I.r; e.reform = true; }
    }
  }
  // points for the person steering this flock; returns their name, or null if it is the computer's
  function credit(flock, what, points) {
    var id = atFlock(flock); if (!id) return null;
    var q = row(id, flock); q[what]++; q.sc += points; return q.n;
  }
  function event(type, a, b) { if (!asPilot) return; evs.push([++evN, type, a === undefined ? -1 : a, b === undefined ? -1 : b]); if (evs.length > EVENTS) evs.shift(); }
  // f is filled by main.js only when a send is due
  function pilotDue() { return inFlight && asPilot && nowMs() - lastSend >= PILOT_MS; }
  function sendFlight(f, birds) {
    var T = [], id, L = mine.L, s = f.s, roll = Math.atan2(Math.sin(s.roll), Math.cos(s.roll));
    for (id in tally) if (L.o.indexOf(id) >= 0) T.push([tally[id].f, tally[id].sc]);
    put({
      S: [L.k, ++sendN, Math.max(0, MODES.indexOf(f.mode)), r3(f.clock), r2(f.t), r2(s.x), r2(s.y), r2(s.z), r3(s.yaw), r3(s.pitch), r3(roll), r2(s.rolling ? s.rolling * 8.5 : s.rollVel || 0), r2(s.pitchVel || 0),
        r1(s.speed), r2(s.throttle), (s.engL ? 1 : 0) | (s.engR ? 2 : 0) | (s.flaps ? 4 : 0) | (s.gearDown === false ? 0 : 8) | (s.onGround ? 16 : 0) | (s.rolling ? 32 : 0),
        Math.max(0, f.hull), f.hullMax, f.score, f.passed, f.hit, r1(Math.max(0, f.hide)), r1(Math.max(0, f.shield)), r1(Math.max(0, f.boost)), Math.max(0, COVER.indexOf(f.cover)), f.plane, f.livery, r2(s.stall || 0)],
      B: birds, T: T, E: evs.slice()
    });
    flush(true);
  }
  function endFlight(r) {                                         // r: { ok, why, total, rings, hull, hullMax }
    var L = mine.L, b = [], id;
    for (id in tally) b.push(tally[id]);
    b.sort(function (p, q) { return q.sc - p.sc; });
    var R = { k: L.k, ok: r.ok ? 1 : 0, w: r.why, t: r.total, g: r.rings, h: Math.max(0, r.hull), m: r.hullMax, i: me.id, n: me.name, c: me.colour,
      b: b.slice(0, 6).map(function (q) { return [q.id, q.n, q.c, q.f, q.st, q.bu, q.ne, q.sc]; }) };
    inFlight = false; asPilot = false; flockSig = ''; resultK = L.k; wait(false);
    put({ R: R, B: null, S: null, E: null, T: null });
    claimPut({ r: L.r, k: L.k, p: END, o: L.o, f: L.f });
    return readResult(R, L.k);
  }

  // ---- the bird's side -----------------------------------------------------------
  function sendInput(g) {
    if (!inFlight || asPilot || !g) return;
    var act = g.ability || g.go || g.reform;
    if (g.ability) counts.a++; if (g.go) counts.g++; if (g.reform) counts.r++;
    var I = { k: counts.k, x: r2(num(g.x, -1, 1)), y: r2(num(g.y, -1, 1)), b: g.boost ? 1 : 0, a: counts.a, g: counts.g, r: counts.r, px: r2(num(g.pickX, -1, 1)), py: r2(num(g.pickY, -1, 1)), ph: r2(num(g.pickH, -1, 1)) };
    var sig = JSON.stringify(I); if (sig === sentI) return;
    sentI = sig; put({ I: I }); if (act) flush(true);
  }
  function flight() { if (F) F.age = (nowMs() - F.at) / 1000; return F; }

  // ---- panel ------------------------------------------------------------------
  function show(v) { view = v; lobbySig = ''; $('coop').style.display = v ? 'flex' : 'none'; ['coEntry', 'coWait', 'coLobby'].forEach(function (id) { $(id).style.display = 'none'; });
    if (v) { $('result').style.display = 'none'; $(v === 'entry' ? 'coEntry' : v === 'wait' ? 'coWait' : 'coLobby').style.display = ''; }
    if (v === 'lobby') { drawLobby(); } showNotice(); }
  function say(text) { notice = text || ''; showNotice(); }
  function showNotice() { var on = notice && view && view !== 'wait'; $('coNotice').style.display = on ? '' : 'none'; $('coNotice').textContent = notice;
    if (!WEB && WEB_LINK && view === 'entry') {              // friends without Claude can only meet on the web version
      var a = el('a', '', 'Open the web version'); a.href = WEB_LINK; a.target = '_blank'; a.rel = 'noopener'; a.style.color = 'inherit';
      $('coNotice').style.display = ''; $('coNotice').appendChild(document.createTextNode(notice ? ' ' : 'To play with friends on any phone: ')); $('coNotice').appendChild(a);
    } }
  function shareUrl() { return location.href.split('#')[0] + '#' + code; }
  function share() {
    var url = shareUrl(), said = function (t) { return function () { say(t); }; };
    if (navigator.share) { navigator.share({ title: 'Bird Strike', text: 'Play Bird Strike with me', url: url }).catch(function (e) { if (!e || e.name !== 'AbortError') copy(); }); return; }
    copy();
    function copy() { try { navigator.clipboard.writeText(url).then(said('Link copied. Send it to your friends.'), said('Send this link: ' + url)); } catch (e) { say('Send this link: ' + url); } }
  }
  function fromLink() {                                       // opened from a shared link: one tap to join
    var m = WEB && /^#([A-Za-z0-9]{4})$/.exec(location.hash); if (!m || inFlight || link) return;
    open(); $('coCode').value = m[1].toUpperCase(); say('You are invited to room ' + m[1].toUpperCase() + '. Tap Join.');
  }
  function open() { $('menu').style.display = 'none'; say(''); show('entry'); capability(); }          // start asking early: a "no" can take a minute
  function close() { show(''); $('menu').style.display = 'flex'; }
  function reset() {
    gen++; if (link) link.leave(); else if (WEB && BS.WebRoom && BS.WebRoom.last) BS.WebRoom.last.leave();   // still joining
    link = null; step = 'off'; members = {}; me.id = null; mine = {}; dirty = {}; isDirty = false; known = null; resendAt = 0; missing = 0; notSeated = 0;
    connLost = 0; connBack = 0; toldLost = false; wantNext = false; nextAt = 0; resultK = -1; F = null; tally = {}; seen = {}; counts = { k: -1, d: 0, a: 0, g: 0, r: 0 };
  }
  function quit(msg) { var was = inFlight; inFlight = false; asPilot = false; flockSig = ''; wait(false); reset(); game.stop(was); $('menu').style.display = 'none'; show('entry'); say(msg || ''); }

  function newCode() {
    var out = '', a = new Uint32Array(CODE_LEN), i;
    try { crypto.getRandomValues(a); } catch (e) { for (i = 0; i < CODE_LEN; i++) a[i] = Math.random() * 4e9; }
    for (i = 0; i < CODE_LEN; i++) out += LETTERS[a[i] % LETTERS.length];
    return out;
  }
  function enter(c, hosting) {
    reset(); var g = gen; code = c; step = 'wait'; say('');
    $('coWaitText').textContent = hosting ? 'Opening a room\u2026' : 'Joining room ' + c + '\u2026';
    show('wait');
    setTimeout(function () { if (g === gen && step === 'wait') $('coWaitText').textContent = WEB ? 'Still connecting\u2026' : 'Still connecting\u2026 This can take a minute. You need to be signed in to Claude and invited to this page.'; }, 7000);
    capability().then(function (ns) {
      if (g !== gen) return;
      if (!ns) return quit(NO_ROOM);
      return (ns.web ? BS.WebRoom.enter(c, hosting, {
        status: function () { if (g === gen && step === 'wait') $('coWaitText').textContent = 'Found room ' + c + '. Waiting for the host to open the game on their screen\u2026'; },
        end: function () { if (g === gen) quit('The host left, so the room has closed.'); }
      }) : ns.join('birdstrike-' + c.toLowerCase())).then(function (room) {
        if (g !== gen) { try { var p = room.leave(); if (p && p.catch) p.catch(function () {}); } catch (e) {} return; }
        link = new Link(room, onPeers);
        step = hosting ? 'host' : 'join'; since = nowMs();
        put({ v: VERSION, n: me.name, c: me.colour, w: me.wish }); if (document.hidden) put({ h: 1 });
        flush(true); link.refresh();
      });
    }).catch(function (e) {
      if (g !== gen) return;
      var why = e && (e.code || e.name || e.message) + '';
      if (hosting && why === 'taken') return enter(newCode(), true);   // somebody else has that code
      quit(/no_room/.test(why) ? 'No room ' + c + ' is open. Ask the host for their newest link.' : /full/.test(why) ? 'Room ' + c + ' is full.' : /no_answer|host_gone/.test(why) ? 'The host did not answer. Ask them to keep the game open, then try again.' : /not_permitted/.test(why) ? NO_ROOM : /limit/.test(why) ? 'Too many rooms are open just now. Close other copies of the game and try again.' : 'Could not reach the room. Check your internet and try again.');
    });
  }

  function saveMe() {
    me.name = cleanText($('coName').value, 12) || COLOURS[me.colour][0];
    store('birdstrike-nick', cleanText($('coName').value, 12)); store('birdstrike-colour', me.colour);
    game.unlock();
  }
  function submitCode() {
    var c = $('coCode').value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    $('coCode').value = c;
    if (c.length !== CODE_LEN || !(WEB ? /^[A-HJ-NP-Z2-9]+$/ : new RegExp('^[' + LETTERS + ']+$')).test(c)) return say(c ? 'That is not a room code. Codes are ' + CODE_LEN + ' letters and numbers, like K7XR.' : 'Type the code from the host\'s screen first.');
    saveMe(); enter(c, false);
  }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function dot(c) { var d = el('i', 'co-dot'); d.style.background = COLOURS[c][1]; return d; }

  var lobbySig = '', aiBirds = false, aiSent = false;     // may the computer fly the empty seats? The pilot decides, the next pilot inherits it
  function shareAi() { if (aiSent !== aiBirds) { aiSent = aiBirds; put({ ab: aiBirds ? 1 : 0 }); flush(true); } }
  function drawLobby() {
    if (view !== 'lobby' || !known || !known.L) return;
    var L = known.L, lead1 = known.id === me.id, others = activeFlocks().length, i, id, plane = game.planeName(), mineAt = L.o.indexOf(me.id);
    if (lead1) shareAi(); else if (members[known.id]) aiBirds = members[known.id].raw.ab === 1;
    var sig = [code, aiBirds, lead1, L.p, L.x, L.o, L.f, others, plane, !!connLost, me.id, L.o.map(function (q) { return nameOf(q) + colourOf(q) + (members[q] && members[q].hid ? 'h' : ''); })].join('|');
    if (sig === lobbySig) return; lobbySig = sig;
    $('coCodeBig').textContent = code;
    var ul = $('coList'); ul.textContent = '';
    for (i = 0; i < L.o.length; i++) {
      id = L.o[i]; var li = el('li'), who = el('span');
      who.appendChild(dot(colourOf(id))); who.appendChild(el('span', '', nameOf(id) + (id === me.id ? ' (you)' : '')));
      li.appendChild(who); li.appendChild(el('b', '', (L.f[i] < 0 ? 'Pilot' : FLOCK_NAMES[L.f[i]]) + (members[id] && members[id].hid ? ', away' : '')));
      ul.appendChild(li);
    }
    for (; i < SEATS; i++) { li = el('li', 'co-free'); li.appendChild(el('span', '', 'Free seat')); li.appendChild(el('b', '', aiBirds ? 'computer birds' : 'empty')); ul.appendChild(li); }
    var st = $('coStatus');
    if (connLost) st.textContent = 'Connection lost. Trying again\u2026';
    else if (lead1) st.textContent = L.x ? 'Handing the plane to ' + nameOf(L.x) + '\u2026' : others ? 'You are the pilot. Start when everyone is in.' : WEB ? 'Send the link, then come back here while your friends join.' : 'You are the pilot. Read the code out: you need at least one other player.';
    else st.textContent = L.p === LOBBY ? 'Waiting for ' + nameOf(known.id) + ' to start the flight.' : L.p === END ? 'Setting up the next round\u2026' : 'Joining the flight\u2026';
    $('coStart').style.display = lead1 ? '' : 'none'; $('coStart').disabled = !others || !!L.x || !!connLost;
    $('coPlane').style.display = lead1 ? '' : 'none'; $('coPlane').textContent = plane;
    $('coAi').style.display = lead1 && L.o.length < SEATS ? '' : 'none'; $('coAi').textContent = 'Computer birds: ' + (aiBirds ? 'on' : 'off'); $('coAi').setAttribute('aria-pressed', aiBirds);
    $('coFlock').style.display = lead1 || mineAt < 0 ? 'none' : ''; if (mineAt >= 0 && L.f[mineAt] >= 0) $('coFlock').textContent = 'Flock: ' + FLOCK_NAMES[L.f[mineAt]] + (L.o.length < SEATS ? ' (change)' : '');
    $('coFlock').disabled = L.o.length >= SEATS;
  }
  function changeFlock() {
    var L = known && known.L, at = L ? L.o.indexOf(me.id) : -1; if (at < 0 || L.f[at] < 0) return;
    for (var i = 1; i < FLOCKS; i++) { var f = (L.f[at] + i) % FLOCKS; if (L.f.indexOf(f) < 0) { me.wish = f; store('birdstrike-net-flock', f); put({ w: f }); return flush(true); } }
  }
  // birds only: the pilot's device has gone quiet
  var waiting = null;
  function wait(on, text) { var w = on ? text : ''; if (w === waiting) return; waiting = w; $('netWait').style.display = on ? 'flex' : 'none'; $('netWaitText').textContent = w; }
  function drawWait(t) {
    if (!inFlight || asPilot) return wait(false);
    var idle = F ? t - F.at : t - flewAt;
    if (connLost && t - connLost > 1500) wait(true, 'Connection lost. Trying again\u2026');
    else if (idle > 2500) wait(true, 'Waiting for the pilot\u2026');
    else wait(false);
  }
  // after a flight: anyone can move the room on, and the next player in the seating order becomes the pilot
  function next() {
    if (step !== 'in') return close();
    if (known && known.L && known.L.p === END) { if (known.id === me.id) wantNext = true; else { put({ y: known.L.k }); flush(true); } }
    game.unlock(); game.stop(); show('lobby');
  }
  function nextLabel() {
    if (step !== 'in' || !known || !known.L) return 'BACK TO THE LOBBY';
    var id = known.L.p === END ? nextPilot(known.L.o, known.id) : known.id;
    return id === me.id ? 'NEXT ROUND: YOU FLY' : 'NEXT ROUND: ' + nameOf(id).toUpperCase() + ' FLIES';
  }
  function many(n, word, end) { return n + ' ' + word + (n === 1 ? '' : end || 's'); }
  function resultRows(R, ul) {                                      // both sides, safe text only
    function add(c, label, val, head) { var li = el('li', head ? 'co-head' : ''), s = el('span'); if (c >= 0) s.appendChild(dot(c)); s.appendChild(el('span', '', label)); li.appendChild(s); li.appendChild(el('b', '', val)); ul.appendChild(li); }
    ul.textContent = '';
    add(R.colour, 'Pilot: ' + R.pilot + (R.pilotId === me.id ? ' (you)' : ''), R.total + '', true);
    add(-1, 'Rings ' + R.rings + ' of ' + BS.World.rings.length + ', health ' + R.hull + ' of ' + R.hullMax, '');
    var sum = 0; R.birds.forEach(function (b) { sum += b.score; });
    if (R.birds.length > 1) add(-1, 'All birds together', sum + '', true);
    R.birds.forEach(function (b) {
      add(b.colour, FLOCK_NAMES[b.flock] + ': ' + b.name + (b.id === me.id ? ' (you)' : ''), b.score + '', true);
      add(-1, many(b.strikes, 'strike') + ', ' + many(b.bumps, 'bump') + ', ' + many(b.near, 'near miss', 'es'), '');
    });
  }

  function init(hooks) {
    game = hooks;
    var c = +store('birdstrike-colour'); me.colour = isInt(c, 0, COLOURS.length - 1) ? c : 0;
    if (store('birdstrike-colour') === null) me.colour = Math.floor(Math.random() * COLOURS.length);
    c = +store('birdstrike-net-flock'); me.wish = isInt(c, 0, FLOCKS - 1) ? c : 0;
    $('coName').value = cleanText(store('birdstrike-nick') || '', 12);
    function paint() {
      Array.prototype.forEach.call($('coColours').children, function (b, i) { b.setAttribute('aria-pressed', i === me.colour ? 'true' : 'false'); });
      $('coName').placeholder = COLOURS[me.colour][0];
    }
    COLOURS.forEach(function (q, i) {
      var b = el('button', 'co-sw'); b.type = 'button'; b.setAttribute('aria-label', q[0]); b.style.background = q[1];
      b.addEventListener('click', function () { me.colour = i; paint(); }); $('coColours').appendChild(b);
    });
    paint();
    ['coName', 'coCode'].forEach(function (id) {                        // typing must not fly the plane
      ['keydown', 'keyup'].forEach(function (ev) { $(id).addEventListener(ev, function (e) { e.stopPropagation(); if (ev === 'keydown' && e.key === 'Enter') { if (id === 'coCode') submitCode(); else this.blur(); } }); });
    });
    $('coCode').addEventListener('input', function () { this.value = this.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LEN); });
    $('btnTogether').addEventListener('click', open);
    $('coHost').addEventListener('click', function () { saveMe(); enter(newCode(), true); });
    $('coJoin').addEventListener('click', submitCode);
    $('coBack').addEventListener('click', close);
    if (WEB) $('coShare').style.display = ''; $('coShare').addEventListener('click', share);
    window.addEventListener('hashchange', fromLink); setTimeout(fromLink, 0);
    $('coCancel').addEventListener('click', function () { quit(''); });
    $('coLeave').addEventListener('click', function () { quit(''); close(); });
    $('coStart').addEventListener('click', function () { game.unlock(); startFlight(); });
    $('coPlane').addEventListener('click', function () { game.cyclePlane(); drawLobby(); });
    $('coAi').addEventListener('click', function () { aiBirds = !aiBirds; shareAi(); drawLobby(); });
    $('coFlock').addEventListener('click', changeFlock);
    $('netWaitLeave').addEventListener('click', function () { quit('You left the room.'); });
    document.addEventListener('visibilitychange', function () { if (link) { put({ h: document.hidden ? 1 : null }); flush(true); } });
    window.addEventListener('pagehide', function (e) { if (link && !e.persisted) link.leave(); });
    setInterval(function () { if (link && nowMs() - lastTick > 300) tick1(); }, 400);
  }
  var lastTick = 0;
  function tick1() { lastTick = nowMs(); tick(); }

  BS.Net = {
    init: init, tick: tick1, open: open, next: next, nextLabel: nextLabel, resultRows: resultRows,
    leave: function () { quit(''); close(); },
    // pilot
    fillInputs: fillInputs, credit: credit, event: event, pilotDue: pilotDue, sendFlight: sendFlight, endFlight: endFlight,
    nameAt: function (flock) { var id = atFlock(flock); return id ? nameOf(id) : null; },
    // bird
    sendInput: sendInput, flight: flight, events: function () { return inbox.length ? inbox.splice(0) : null; },
    // the same number on every device in the room, and a new one each flight: decides where the rings go
    get matchSeed() {
      var h = 2166136261, str = code + ':' + (known && known.L ? known.L.k : 0), i;
      for (i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
      return h >>> 0;
    },
    get computerBirds() { return aiBirds; },
    flockOwner: function (f) { var L = known && known.L, i = L ? L.f.indexOf(f) : -1; return i >= 0 ? nameOf(L.o[i]) : null; },
    // tests
    debug: debug, get state() { return { step: step, view: view, code: code, id: me.id, notice: notice, known: known, inFlight: inFlight, asPilot: asPilot, members: Object.keys(members).length, mine: mine, tally: tally }; }
  };
})();
