// Bird Strike co-op on an ordinary web page: the same small "room" that js/net.js uses inside Claude.
// The host's device is the hub: every guest talks to it, and it passes each player's presence on.
// Two ways to carry the messages, both looking like the same kind of connection to the code below:
//   relay   a small server that passes text between the host and its guests (BS.CFG.relay). Works on mobile data.
//   direct  device to device (WebRTC, through the PeerJS library). Used only when the relay cannot be reached.
// Nothing about the game lives here. BS.RELAY and BS.PEER override the servers, for tests.
window.BS = window.BS || {};
(function () {
  'use strict';
  var PREFIX = 'bstrk3-', MAX_PEERS = 3, MAX_MSG = 8000, MAX_STATE = 4096;
  var SEND_MS = 50, BEAT_MS = 1000, IDLE_MS = 2000, QUIET_MS = 9000, BUSY = 48000, OPEN_MS = 9000;
  var WAIT_HOST = 120000, REJOIN = 60000, KEEP = 300000;     // how long a guest waits for a host whose phone is asleep, and for a lost line
  var NO_ROOM = 4404, FULL = 4403, TAKEN = 4409, HOST_GONE = 4410;          // the relay's close codes
  var libWait = null;

  function lib() {
    if (window.Peer) return Promise.resolve(window.Peer);
    if (!('RTCPeerConnection' in window)) return Promise.reject({ code: 'upstream_error' });
    if (!libWait) libWait = new Promise(function (ok, no) {
      var s = document.createElement('script'); s.src = 'js/peerjs.min.js';
      s.onload = function () { window.Peer ? ok(window.Peer) : no({ code: 'upstream_error' }); };
      s.onerror = function () { libWait = null; no({ code: 'upstream_error' }); };
      document.head.appendChild(s);
    });
    return libWait;
  }
  function relayUrl() { var u = BS.RELAY !== undefined ? BS.RELAY : BS.CFG && BS.CFG.relay; return u || ''; }
  function newId() {
    var a = new Uint32Array(3), i, out = '';
    crypto.getRandomValues(a); for (i = 0; i < 3; i++) out += a[i].toString(36);
    return 'p' + out;
  }
  function now() { return performance.now(); }
  function later(ms) { return new Promise(function (go) { setTimeout(go, ms); }); }
  function plain(o) { return o && typeof o === 'object' && !Array.isArray(o); }
  function goodId(v) { return typeof v === 'string' && /^p[a-z0-9]{6,24}$/.test(v); }
  function merge(to, patch) {
    for (var k in patch) if (Object.prototype.hasOwnProperty.call(patch, k) && k !== '__proto__') { if (patch[k] === null) delete to[k]; else to[k] = patch[k]; }
  }

  // ---- one connection, whichever way it goes: send(text), close(), busy(), and the hooks ondata(text), onclose(code) ----
  function Line(send, close, buffered) {
    var self = this; this.open = true; this.ondata = this.onclose = null;
    this.send = function (m) { if (self.open) try { send(JSON.stringify(m)); } catch (e) {} };
    this.busy = function () { return buffered() > BUSY; };
    this.close = function () { if (!self.open) return; self.open = false; self.ondata = self.onclose = null; try { close(); } catch (e) {} };
    this.gone = function (code) { if (!self.open) return; self.open = false; if (self.onclose) self.onclose(code); };
    this.got = function (raw) { if (self.open && self.ondata) self.ondata(raw); };
  }

  // Each opener resolves to { close(over) } for a host, or a Line for a guest.
  function relayHost(code, key, onLine, onLost) {
    return new Promise(function (ok, no) {
      var url = relayUrl(); if (!url) return no({ code: 'upstream_error' });
      var ws = new WebSocket(url + '/room/' + code + '?host=' + key), lines = {}, up = false, shut = false, to = setTimeout(function () { fail(); }, OPEN_MS);
      function fail(why) { clearTimeout(to); if (up) return; shut = true; try { ws.close(); } catch (e) {} no({ code: why || 'upstream_error' }); }
      function say(t) { if (ws.readyState === 1) ws.send(t); }
      ws.onmessage = function (e) {
        if (typeof e.data !== 'string' || shut) return;
        var kind = e.data[0], g = e.data[1], l = lines[g];
        if (kind === 'r') { up = true; clearTimeout(to); ok({ close: function () { shut = true; say('x'); ws.close(); } }); }
        else if (kind === 'o') {
          if (l) l.gone(0);
          l = lines[g] = new Line(function (t) { say('d' + g + '\n' + t); }, function () { if (lines[g] === l) { delete lines[g]; say('c' + g); } }, function () { return ws.bufferedAmount; });
          onLine(l);
        } else if (l && kind === 'd') l.got(e.data.slice(3));
        else if (l && kind === 'c') { delete lines[g]; l.gone(0); }
      };
      ws.onerror = function () { fail(); };
      ws.onclose = function (e) {
        if (!up) return fail(e.code === TAKEN ? 'taken' : ''); if (shut) return; shut = true;
        for (var g in lines) { lines[g].open = false; }       // the guests are still there: they are only dropped if they stay quiet
        onLost();
      };
    });
  }
  function relayJoin(code) {
    return new Promise(function (ok, no) {
      var url = relayUrl(); if (!url) return no({ code: 'upstream_error' });
      var ws = new WebSocket(url + '/room/' + code), line = null, to = setTimeout(function () { no({ code: 'upstream_error' }); try { ws.close(); } catch (e) {} }, OPEN_MS);
      ws.onmessage = function (e) {
        if (typeof e.data !== 'string') return;
        if (e.data[0] === '=') { if (line) line.got(e.data.slice(1)); return; }
        if (!line) { clearTimeout(to); line = new Line(function (t) { ws.send(t); }, function () { ws.close(); }, function () { return ws.bufferedAmount; }); ok(line); }
        else if (line.onhost) line.onhost(e.data === 'h1');
      };
      ws.onclose = function (e) { clearTimeout(to); if (line) line.gone(e.code); else no({ code: e.code === NO_ROOM ? 'no_room' : e.code === FULL ? 'full' : e.code === HOST_GONE ? 'host_gone' : 'upstream_error' }); };
    });
  }
  function options() { return Object.assign({ debug: 0 }, BS.PEER || {}); }
  function peerLine(c) {
    var l = new Line(function (t) { c.send(t); }, function () { c.close(); }, function () { return c.dataChannel ? c.dataChannel.bufferedAmount : 0; });
    c.on('data', function (d) { if (typeof d === 'string') l.got(d); }); c.on('close', function () { l.gone(0); }); c.on('error', function () { l.gone(0); });
    return l;
  }
  function directHost(code, onLine, onLost) {
    return lib().then(function (Peer) {
      return new Promise(function (ok, no) {
        var p = new Peer(PREFIX + code.toLowerCase(), options()), up = false, to = setTimeout(function () { fail(); }, OPEN_MS);
        function fail(why) { clearTimeout(to); if (up) return; try { p.destroy(); } catch (e) {} no({ code: why || 'upstream_error' }); }
        p.on('open', function () { if (up) return; up = true; clearTimeout(to); ok({ close: function () { p.destroy(); } }); });
        p.on('connection', function (c) { c.on('open', function () { onLine(peerLine(c)); }); });
        p.on('disconnected', function () { if (up) setTimeout(function () { if (!p.destroyed && p.disconnected) try { p.reconnect(); } catch (e) {} }, 1500); });
        p.on('error', function (e) { if (!up) fail(e && e.type === 'unavailable-id' ? 'taken' : ''); else if (p.destroyed) onLost(); });
      });
    });
  }
  function directJoin(code) {
    return lib().then(function (Peer) {
      return new Promise(function (ok, no) {
        var p = new Peer(options()), done = false, to = setTimeout(function () { fail('upstream_error'); }, OPEN_MS);
        function fail(why) { if (done) return; done = true; clearTimeout(to); try { p.destroy(); } catch (e) {} no({ code: why }); }
        p.on('open', function () {
          if (done) return;
          var c = p.connect(PREFIX + code.toLowerCase(), { reliable: true, serialization: 'raw' });
          c.on('open', function () { if (done) return; done = true; clearTimeout(to); var l = peerLine(c), shut = l.close; l.close = function () { shut(); setTimeout(function () { p.destroy(); }, 150); }; ok(l); });
        });
        p.on('error', function (e) { fail(e && e.type === 'peer-unavailable' ? 'no_room' : 'upstream_error'); });
      });
    });
  }

  // ---- the room ----
  // hooks: status('host') while a guest waits for a host that does not answer,
  // end(why) when the room is over for this device.
  function Room(code, hosting, hooks) {
    var id = newId(), states = {}, cbs = [], conns = {}, up = null, room = null, linked = false, left = false, self = this;
    var out = {}, some = false, timer = null, firing = false, lastBeat = now(), lastSent = 0, lastHeard = 0, awayAt = 0, way = '';
    states[id] = {};

    function list() { return Object.keys(states).map(function (k) { return { peer: k, by: null, isMe: k === id, sameTab: k === id, kind: 'viewer', guest: false, presence: states[k], updatedAt: 0 }; }); }
    function fire() {
      if (firing) return; firing = true;
      setTimeout(function () { firing = false; if (left) return; var e = { peers: list(), joined: [], left: [], updated: [] }; cbs.slice().forEach(function (f) { f(e); }); }, 0);
    }
    function read(raw) { if (raw.length > MAX_MSG * 5) return null; try { var m = JSON.parse(raw); return plain(m) ? m : null; } catch (e) { return null; } }
    function hook(name, v) { if (!left && hooks && hooks[name]) hooks[name](v); }

    // what changed since the last send, per player, goes out together
    function queue(who, d) { out[who] = Object.assign(out[who] || {}, d); some = true; if (!timer) timer = setTimeout(flush, SEND_MS); }
    function flush() {
      timer = null; if (left || !some) return;
      var k, w, c, d, any;
      if (hosting) {
        for (k in conns) {                                    // a slow device misses changes, then gets everything at once
          c = conns[k];
          if (c.line.busy()) { c.behind = true; continue; }
          if (c.behind) { c.behind = false; c.line.send({ t: 'all', s: states }); continue; }
          d = {}; any = false; for (w in out) if (w !== k) { d[w] = out[w]; any = true; }
          if (any) c.line.send({ t: 'm', p: d });
        }
      } else {
        if (!linked) return;                                  // everything is sent again on joining
        if (up.busy()) { timer = setTimeout(flush, SEND_MS); return; }
        up.send({ t: 'p', d: out[id] });
      }
      out = {}; some = false; lastSent = now();
    }

    // ---- host ----
    function accept(line) {
      var who = null;
      line.ondata = function (raw) {
        var m = read(raw); if (!m || left) return;
        if (m.t === 'hi') {
          if (who) return line.send({ t: 'all', s: states });
          if (!goodId(m.id) || m.id === id || !plain(m.s) || raw.length > MAX_MSG) return;
          if (!conns[m.id] && Object.keys(conns).length >= MAX_PEERS) return line.send({ t: 'full' });
          if (conns[m.id]) conns[m.id].line.close();          // the same player, back on a new line
          who = m.id; conns[who] = { line: line, at: now(), behind: false }; states[who] = m.s;
          line.send({ t: 'all', s: states }); queue(who, m.s); fire();
        } else if (who && conns[who] && conns[who].line === line) {
          conns[who].at = now();
          if (m.t === 'p' && plain(m.d) && raw.length < MAX_MSG) {   // a device can only speak for itself
            var next = Object.assign({}, states[who]); merge(next, m.d);
            if (JSON.stringify(next).length > MAX_STATE * 2) return;
            states[who] = next; queue(who, m.d); fire();
          } else if (m.t === 'bye') drop(who, line);
        }
      };
      line.onclose = function () { if (who) drop(who, line); };
    }
    function drop(who, line) {
      if (!conns[who] || conns[who].line !== line) return;
      delete conns[who]; delete states[who]; delete out[who]; line.close();
      for (var k in conns) conns[k].line.send({ t: 'gone', id: who });
      fire();
    }
    var key = newId() + newId();                              // ours to take the same room back with, after this phone has slept
    function openRoom(first) {
      return (way === 'direct' ? directHost(code, accept, reopen) : relayHost(code, key, accept, reopen)).catch(function (e) {
        if (!first || left || e.code === 'taken') throw e;
        way = 'direct'; return directHost(code, accept, reopen);
      }).then(function (r) { if (left) { r.close(); throw { code: 'invalid_argument' }; } room = r; way = way || 'relay'; linked = true; });
    }
    function reopen() {                                       // the phone slept or the line dropped
      if (left) return; linked = false; room = null; fire();
      var t0 = now();
      (function again() { if (!left) openRoom(false).then(fire, function (e) { if (e.code === 'taken' || now() - t0 > KEEP) return hook('end', 'host_gone'); setTimeout(again, 1500); }); })();
    }

    // ---- guest ----
    // Resolves once the host has answered on this line. While its phone sleeps the line stays open and we keep knocking.
    function greet(line, patience) {
      return new Promise(function (ok, no) {
        var t0 = now(), told = false, knock = setInterval(hi, 2500);
        function end(f, v) { clearInterval(knock); f(v); }
        function hi() {
          if (left) { line.close(); return end(no, { code: 'invalid_argument' }); }
          if (up !== line && now() - t0 > patience) { line.close(); return end(no, { code: 'no_answer' }); }
          if (!told && now() - t0 > 4000) { told = true; hook('status', 'host'); }
          line.send({ t: 'hi', id: id, s: states[id] });
        }
        line.ondata = function (raw) {
          var m = read(raw), k; if (!m || left) return;
          lastHeard = now();
          if (m.t === 'full') { line.close(); return end(no, { code: 'full' }); }
          if (m.t === 'all' && plain(m.s)) {
            var mine = states[id]; states = {}; for (k in m.s) if (goodId(k) && plain(m.s[k])) states[k] = m.s[k];
            states[id] = mine; up = line;
            if (!linked) { linked = true; awayAt = 0; line.send({ t: 'p', d: mine }); lastSent = now(); end(ok, true); }
            fire();
          } else if (m.t === 'm' && plain(m.p)) {
            for (k in m.p) if (goodId(k) && k !== id && plain(m.p[k])) { states[k] = Object.assign({}, states[k]); merge(states[k], m.p[k]); }
            fire();
          } else if (m.t === 'gone' && goodId(m.id) && m.id !== id) { delete states[m.id]; fire(); }
        };
        line.onhost = function (here) {                       // relay only: the host dropped out, or is back
          if (here) hi(); else if (up === line) { linked = false; awayAt = now(); }
        };
        line.onclose = function (c) {
          if (up === line) return lost(c);
          end(no, { code: c === NO_ROOM ? 'no_room' : c === FULL ? 'full' : c === HOST_GONE ? 'host_gone' : 'upstream_error' });
        };
        hi();
      });
    }
    function findHost(patience) {
      var viaRelay = relayJoin(code).then(function (l) { return greet(l, patience).then(function () { way = 'relay'; }); });
      return viaRelay.catch(function (e) {                    // not on the relay: the host may have had to do without it
        if (left || (e.code !== 'no_room' && e.code !== 'upstream_error')) throw e;
        return directJoin(code).then(function (l) { return greet(l, 15000).then(function () { way = 'direct'; }); }).catch(function (e2) { throw e.code === 'no_room' && relayUrl() ? e : e2; });
      });
    }
    function lost(c) {
      if (left || !up) return;
      linked = false; up = null; awayAt = 0;
      if (c === HOST_GONE) return hook('end', 'host_gone');
      var t0 = now();
      (function again() {
        if (left) return;
        findHost(REJOIN).then(fire, function (e) {
          if (e.code === 'no_room' || e.code === 'host_gone' || e.code === 'full' || now() - t0 > REJOIN) return hook('end', 'host_gone');
          setTimeout(again, 1500);
        });
      })();
    }

    var beat = setInterval(function () {
      var t = now(), k, slept = t - lastBeat > 3000; lastBeat = t;
      if (slept) { lastHeard = t; for (k in conns) conns[k].at = t; }   // this phone was asleep: nobody has been quiet, we were not listening
      if (hosting) for (k in conns) if (t - conns[k].at > QUIET_MS) drop(k, conns[k].line);
      if (t - lastSent > IDLE_MS) { lastSent = t; if (hosting) { for (k in conns) conns[k].line.send({ t: 'k' }); } else if (up) up.send({ t: 'k' }); }
      if (awayAt && t - awayAt > KEEP) { awayAt = 0; return hook('end', 'host_gone'); }
      if (!hosting && up && linked && t - lastHeard > QUIET_MS) { var l = up; lost(0); l.close(); }
    }, BEAT_MS);

    function leave() {
      if (left) return Promise.resolve();
      if (up) { up.send({ t: 'bye' }); up.close(); }
      left = true; clearInterval(beat); clearTimeout(timer); cbs = [];
      if (room) try { room.close(); } catch (e) {}
      return Promise.resolve();
    }
    this.code = code;
    this.leave = leave;
    this.debug = function () { return { hosting: hosting, way: way, linked: linked, conns: Object.keys(conns).length, code: code, id: id }; };
    this.ready = (hosting ? openRoom(true) : findHost(WAIT_HOST)).then(function () {
      return {
        name: code,
        presence: function (patch) {
          var next = Object.assign({}, states[id]); merge(next, patch);
          if (JSON.stringify(next).length > MAX_STATE) return Promise.reject({ code: 'invalid_argument' });
          states[id] = next; queue(id, JSON.parse(JSON.stringify(patch))); fire(); return Promise.resolve();
        },
        peers: list,
        onPeers: function (f) { cbs.push(f); fire(); return function () { cbs = cbs.filter(function (q) { return q !== f; }); }; },
        connected: function () { return linked && !left; },
        leave: leave
      };
    }, function (e) { leave(); throw e; });
  }

  BS.WebRoom = {
    possible: function () { return !window.claude && ('WebSocket' in window || 'RTCPeerConnection' in window); },
    // resolves to the room; cancel by calling BS.WebRoom.last.leave()
    enter: function (code, hosting, hooks) { if (BS.WebRoom.last) BS.WebRoom.last.leave(); var r = BS.WebRoom.last = new Room(code, hosting, hooks); return r.ready; }
  };
})();
