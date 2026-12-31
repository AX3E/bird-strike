// Bird Strike co-op on an ordinary web page: the same small "room" that js/net.js uses inside Claude,
// built on direct connections between devices (WebRTC, through the PeerJS library).
// The first device in is the hub: everyone connects to it and it passes each player's presence on.
// If the hub goes away, the others open the next hub ("generation") and meet there.
// Nothing about the game lives here. BS.PEER may hold PeerJS options (a broker of our own, or tests).
window.BS = window.BS || {};
(function () {
  'use strict';
  var PREFIX = 'bstrk2-', GENS = 5, MAX_PEERS = 8, MAX_MSG = 8000, MAX_STATE = 4096;
  var SEND_MS = 33, BEAT_MS = 1000, QUIET_MS = 9000, BUSY = 48000, OPEN_MS = 9000, FIND_MS = 12000;
  var libWait = null;

  function lib() {
    if (window.Peer) return Promise.resolve(window.Peer);
    if (!libWait) libWait = new Promise(function (ok, no) {
      var s = document.createElement('script'); s.src = 'js/peerjs.min.js';
      s.onload = function () { window.Peer ? ok(window.Peer) : no({ code: 'upstream_error' }); };
      s.onerror = function () { libWait = null; no({ code: 'upstream_error' }); };
      document.head.appendChild(s);
    });
    return libWait;
  }
  function newId() {
    var a = new Uint32Array(3), i, out = '';
    crypto.getRandomValues(a); for (i = 0; i < 3; i++) out += a[i].toString(36);
    return 'p' + out;
  }
  function plain(o) { return o && typeof o === 'object' && !Array.isArray(o); }
  function goodId(v) { return typeof v === 'string' && /^p[a-z0-9]{6,24}$/.test(v); }
  function merge(to, patch) {
    for (var k in patch) if (Object.prototype.hasOwnProperty.call(patch, k) && k !== '__proto__') { if (patch[k] === null) delete to[k]; else to[k] = patch[k]; }
  }

  // guest: this device was given a code, so somebody must already be there. It never opens the room itself.
  function Room(name, Peer, guest) {
    var id = newId(), states = {}, cbs = [], peer = null, hub = false, up = null, conns = {}, gen = 0, left = false, run = 0;
    var dirty = null, timer = null, beat = null, firing = false, linked = false, hadOthers = false, lastHeard = 0, ready = null, probe = 0;
    states[id] = {};

    function list() {
      return Object.keys(states).map(function (k) { return { peer: k, by: null, isMe: k === id, sameTab: k === id, kind: 'viewer', guest: false, presence: states[k], updatedAt: 0 }; });
    }
    function fire() {
      if (firing) return; firing = true;
      setTimeout(function () { firing = false; if (left) return; var e = { peers: list(), joined: [], left: [], updated: [] }; cbs.slice().forEach(function (f) { f(e); }); }, 0);
    }
    function send(c, m) { try { if (c && c.open) c.send(JSON.stringify(m)); } catch (e) {} }
    function busy(c) { var d = c.dataChannel; return !!d && d.bufferedAmount > BUSY; }
    function read(raw) {
      if (typeof raw !== 'string' || raw.length > MAX_MSG * MAX_PEERS) return null;
      try { var m = JSON.parse(raw); return plain(m) ? m : null; } catch (e) { return null; }
    }
    function toAll(m, not) {                                 // a slow device misses patches, then gets everything at once
      for (var k in conns) { var c = conns[k]; if (k === not) continue; if (busy(c.c)) c.behind = true; else if (c.behind) { c.behind = false; send(c.c, { t: 'all', s: states }); } else send(c.c, m); }
    }

    // ---- hub ----
    function accept(c) {
      var who = null, at = run;
      c.on('data', function (raw) {
        var m = read(raw); if (!m || left || at !== run) return;
        if (m.t === 'hi') {
          if (who || !goodId(m.id) || m.id === id || !plain(m.s)) return;
          if (!conns[m.id] && Object.keys(conns).length >= MAX_PEERS) { send(c, { t: 'full' }); return; }
          if (conns[m.id]) { try { conns[m.id].c.close(); } catch (e) {} }
          who = m.id; conns[who] = { c: c, at: performance.now(), behind: false };
          states[who] = m.s; hadOthers = true;
          send(c, { t: 'all', s: states }); toAll({ t: 'p', id: who, d: m.s }, who); fire();
        } else if (who && conns[who] && conns[who].c === c) {
          conns[who].at = performance.now();
          if (m.t === 'p' && plain(m.d) && raw.length < MAX_MSG) {   // a device can only speak for itself
            var next = Object.assign({}, states[who]); merge(next, m.d);
            if (JSON.stringify(next).length > MAX_STATE * 2) return;
            states[who] = next; toAll({ t: 'p', id: who, d: m.d }, who); fire();
          } else if (m.t === 'bye') drop(who, c);
        }
      });
      c.on('close', function () { if (who && at === run) drop(who, c); });
      c.on('error', function () { if (who && at === run) drop(who, c); });
    }
    function drop(who, c) {
      if (!conns[who] || conns[who].c !== c) return;
      delete conns[who]; delete states[who]; try { c.close(); } catch (e) {}
      toAll({ t: 'gone', id: who }); fire();
    }

    // ---- finding each other ----
    function closePeer() { run++; if (peer) { try { peer.destroy(); } catch (e) {} } peer = null; up = null; conns = {}; hub = false; linked = false; }
    function options() { return Object.assign({ debug: 0 }, BS.PEER || {}); }
    function hubId(g) { return PREFIX + name + '-' + g; }
    // resolves true if this device is now the hub, false if somebody already is
    function claim(g) {
      return new Promise(function (ok, no) {
        closePeer(); var at = run, p = peer = new Peer(hubId(g), options()), done = false;
        var to = setTimeout(function () { end(no, { code: 'upstream_error' }); }, OPEN_MS);
        function end(f, v) { if (done) return; done = true; clearTimeout(to); f(v); }
        p.on('open', function () { if (at !== run) return; hub = true; linked = true; gen = g; end(ok, true); });
        p.on('connection', function (c) { if (at === run) accept(c); });
        p.on('disconnected', function () { if (at === run && !left && hub) setTimeout(function () { if (at === run && !p.destroyed && p.disconnected) try { p.reconnect(); } catch (e) {} }, 1500); });
        p.on('error', function (e) { if (at !== run) return; if (e && e.type === 'unavailable-id') end(ok, false); else end(no, { code: 'upstream_error' }); });
      });
    }
    // resolves true when connected to that hub, 'absent' if nobody has that address, 'blocked' if somebody has
    // it but no direct connection opened (their network or ours forbids it, or their game is asleep)
    function call(g) {
      return new Promise(function (ok, no) {
        closePeer(); var at = run, p = peer = new Peer(options()), done = false;
        var to = setTimeout(function () { end(ok, reached ? 'blocked' : 'absent'); }, OPEN_MS), reached = false;
        function end(f, v) { if (done) return; done = true; clearTimeout(to); f(v); }
        p.on('open', function () {
          if (at !== run) return;
          reached = true;                                    // we got as far as calling them
          var c = p.connect(hubId(g), { reliable: true, serialization: 'raw' });
          c.on('open', function () { if (at === run) send(c, { t: 'hi', id: id, s: states[id] }); });
          c.on('data', function (raw) {
            var m = read(raw), k; if (!m || at !== run || left) return;
            lastHeard = performance.now();
            if (m.t === 'full') return end(no, { code: 'limit_reached' });
            if (m.t === 'all' && plain(m.s)) {
              var mine = states[id]; states = {}; for (k in m.s) if (goodId(k) && plain(m.s[k])) states[k] = m.s[k];
              states[id] = mine; up = c; gen = g; linked = true; send(c, { t: 'p', id: id, d: mine }); fire(); end(ok, true);
            } else if (m.t === 'p' && goodId(m.id) && m.id !== id && plain(m.d)) { states[m.id] = Object.assign({}, states[m.id]); merge(states[m.id], m.d); fire(); }
            else if (m.t === 'gone' && goodId(m.id) && m.id !== id) { delete states[m.id]; fire(); }
          });
          c.on('close', function () { if (at === run) { end(ok, 'blocked'); lost(); } });
          c.on('error', function () { if (at === run) end(ok, 'blocked'); });
        });
        p.on('error', function (e) { if (at !== run) return; if (e && e.type === 'peer-unavailable') end(ok, 'absent'); else if (!up) end(no, { code: 'upstream_error' }); });
      });
    }
    // Join whoever is there, or become the hub of the first free generation.
    function settle(from) {
      var g = from, tries = 0;
      function step() {
        if (left) return Promise.reject({ code: 'invalid_argument' });
        if (++tries > 12) return Promise.reject({ code: 'upstream_error' });
        return claim(g).then(function (mine) {
          if (mine) return true;
          return call(g).then(function (ok) {
            if (ok === true) return true;
            g = g % GENS + 1;                                // that hub is asleep or gone: try the next one
            return new Promise(function (go) { setTimeout(go, 150 + Math.random() * 350); }).then(step);
          });
        });
      }
      return step();
    }
    // A guest looks for the host at every address the room may have moved to, and says what went wrong if it cannot get in.
    function find() {
      var t0 = performance.now(), g = 1, blocked = 0;
      function step() {
        if (left) return Promise.reject({ code: 'invalid_argument' });
        return call(g).then(function (r) {
          if (r === true) return true;
          if (r === 'blocked' && ++blocked >= 2) throw { code: 'blocked' };
          if (r !== 'blocked') g = g % GENS + 1;              // blocked: try the same address once more
          if (performance.now() - t0 > FIND_MS) throw { code: blocked ? 'blocked' : 'nobody' };
          return new Promise(function (go) { setTimeout(go, 250); }).then(step);
        });
      }
      return step();
    }
    function lost() {
      if (left || !linked || hub) return;
      linked = false; up = null;
      var k, order = Object.keys(states).sort(), wait = order.indexOf(id) * 250;   // not all at once
      for (k in states) if (k !== id) delete states[k];
      fire();
      setTimeout(again, wait);
      function again() { if (left || linked) return; settle(gen).then(fire, function () { setTimeout(again, 2500); }); }
    }
    beat = setInterval(function () {
      var t = performance.now(), k;
      if (hub) {
        for (k in conns) if (t - conns[k].at > QUIET_MS) drop(k, conns[k].c);
        toAll({ t: 'k' });
        // everyone has gone: perhaps this device slept and they moved to the next hub
        if (hadOthers && !Object.keys(conns).length && !document.hidden && t - probe > 6000) { probe = t; lookAhead(); }
      } else if (up) { send(up, { t: 'k' }); if (t - lastHeard > QUIET_MS) { var c = up; run++; try { c.close(); } catch (e) {} lost(); } }
    }, BEAT_MS);
    function lookAhead() {
      var at = run, q = new Peer(options()), g = gen % GENS + 1, c = null, over = false;
      function end(found) { if (over) return; over = true; try { q.destroy(); } catch (e) {} if (found && !left && at === run && !Object.keys(conns).length) { hadOthers = false; hub = false; linked = false; fire(); settle(g).then(fire, function () { settle(g).then(fire, function () {}); }); } }
      q.on('open', function () { c = q.connect(hubId(g), { reliable: true, serialization: 'raw' }); c.on('open', function () { end(true); }); });
      q.on('error', function () { end(false); });
      setTimeout(function () { end(false); }, 4500);
    }

    function flush() {
      timer = null; if (left || !dirty) return;
      var d = dirty; dirty = null;
      if (hub) toAll({ t: 'p', id: id, d: d }); else if (up) { if (busy(up)) { dirty = Object.assign(d, dirty || {}); timer = setTimeout(flush, SEND_MS); } else send(up, { t: 'p', id: id, d: d }); }
    }
    function leave() {
      if (left) return Promise.resolve();
      if (up) send(up, { t: 'bye' });
      left = true; clearInterval(beat); cbs = []; document.removeEventListener('visibilitychange', wake);
      var p = peer; run++; setTimeout(function () { try { if (p) p.destroy(); } catch (e) {} }, 120);
      return Promise.resolve();
    }
    // back from another app: a phone may have dropped the line to the broker, and friends need it to find us
    function wake() { if (!document.hidden && !left && hub && peer && peer.disconnected && !peer.destroyed) try { peer.reconnect(); } catch (e) {} }
    document.addEventListener('visibilitychange', wake);
    ready = (guest ? find() : settle(1)).then(function () {
      return {
        name: name,
        presence: function (patch) {
          var next = Object.assign({}, states[id]); merge(next, patch);
          if (JSON.stringify(next).length > MAX_STATE) return Promise.reject({ code: 'invalid_argument' });
          states[id] = next; dirty = Object.assign(dirty || {}, JSON.parse(JSON.stringify(patch)));
          if (!timer) timer = setTimeout(flush, SEND_MS);
          fire(); return Promise.resolve();
        },
        peers: list,
        onPeers: function (f) { cbs.push(f); fire(); return function () { cbs = cbs.filter(function (q) { return q !== f; }); }; },
        connected: function () { return linked && !left; },
        leave: leave
      };
    }, function (e) { left = true; clearInterval(beat); document.removeEventListener('visibilitychange', wake); closePeer(); throw e; });
    this.ready = ready;
    this.debug = function () { return { hub: hub, gen: gen, linked: linked, conns: Object.keys(conns).length, id: id }; };
  }

  BS.WebRoom = {
    possible: function () { return !window.claude && 'RTCPeerConnection' in window; },
    use: function () { return lib().then(function (Peer) { return { join: function (name, opts) { var r = new Room(name, Peer, !!(opts && opts.guest)); BS.WebRoom.last = r; return r.ready; } }; }); }
  };
})();
