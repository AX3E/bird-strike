// Bird Strike concept: flight-deck thumb controls (floating sidestick, twin thrust levers, horn) plus keyboard.
// No dependence on THREE. Everything hangs off BS.Input.
window.BS = window.BS || {};
(function () {
  'use strict';

  // ---- local dials -------------------------------------------------------------------------
  var JOY_RADIUS = 60;      // px, stick travel
  var DEAD_ZONE = 0.08;     // fraction of travel ignored around centre
  var KEY_EASE = 7;         // 1/s, how quickly keys push the virtual stick over
  var KEY_THR_RATE = 0.6;   // throttle change per second while a throttle key is held
  var HANDLE_H = 34;        // px, thrust lever cap height
  var HUD_STRIP = 70;       // px kept clear at the top for the HUD

  var HORN_C = 232.5;       // px, circumference of the horn cooldown ring (r = 37)
  var DETENTS = [['IDLE', 0], ['CLB', 0.7], ['TOGA', 1]];
  var CYAN = '#5fe3ff', AMBER = '#F2B134';

  var CSS = [
    '.bsi-root{position:absolute;left:0;top:0;right:0;bottom:0;overflow:hidden;pointer-events:none;',
    'touch-action:none;-webkit-user-select:none;-moz-user-select:none;user-select:none;',
    '-webkit-touch-callout:none;-webkit-tap-highlight-color:rgba(0,0,0,0);',
    'font-family:"Avenir Next Condensed","Arial Narrow","Helvetica Neue",Arial,sans-serif;color:#eaf6ff}',
    '.bsi-root *{box-sizing:border-box;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}',
    '.bsi-zone{position:absolute;right:0;bottom:0;width:55%;top:25%;top:max(25%,' + HUD_STRIP + 'px);',
    'pointer-events:auto;touch-action:none}',

    // shared dark glass (solid fallback first, lighter tint where blur is available)
    '.bsi-glass{background:rgba(9,19,36,.8);border:1px solid rgba(95,227,255,.3);',
    'box-shadow:0 8px 22px rgba(4,10,22,.42),inset 0 1px 0 rgba(255,255,255,.14)}',
    '@supports ((-webkit-backdrop-filter:blur(2px)) or (backdrop-filter:blur(2px))){',
    '.bsi-glass{background:rgba(9,19,36,.56);-webkit-backdrop-filter:blur(10px) saturate(1.3);',
    'backdrop-filter:blur(10px) saturate(1.3)}}',

    // ---- sidestick ----
    '.bsi-hint{position:absolute;right:34px;bottom:34px;',
    'right:calc(env(safe-area-inset-right,0px) + 34px);bottom:calc(env(safe-area-inset-bottom,0px) + 34px);',
    'width:124px;height:124px;transition:opacity .2s;pointer-events:none;',
    '-webkit-animation:bsi-breathe 2.6s ease-in-out infinite;animation:bsi-breathe 2.6s ease-in-out infinite}',
    '.bsi-hint .bsi-ring{opacity:.8}',
    '.bsi-hint .bsi-ghost{position:absolute;left:50%;top:50%;width:46px;height:46px;margin:-23px 0 0 -23px;',
    'border-radius:50%;border:1.5px solid rgba(95,227,255,.6);',
    'background:radial-gradient(circle at 36% 30%,rgba(255,255,255,.4),rgba(95,227,255,.14) 55%,rgba(9,19,36,.3))}',
    '.bsi-base{position:absolute;left:0;top:0;width:0;height:0;display:none;pointer-events:none}',
    '.bsi-ring{position:absolute;left:50%;top:50%;width:180px;height:180px;margin:-90px 0 0 -90px;',
    'overflow:visible;pointer-events:none}',
    '.bsi-base .bsi-ring{left:0;top:0}',
    '.bsi-ring text{font-size:10px;font-weight:800;letter-spacing:1.6px;fill:#eaf6ff;',
    'paint-order:stroke;stroke:rgba(6,14,28,.75);stroke-width:2.6px;stroke-linejoin:round}',
    '.bsi-trail{position:absolute;left:0;top:0;width:60px;height:42px;margin-top:-21px;display:none;',
    'pointer-events:none;border-radius:21px;-webkit-transform-origin:0 50%;transform-origin:0 50%;',
    'box-shadow:0 0 16px rgba(95,227,255,.45);',
    'background:linear-gradient(to right,rgba(95,227,255,0),rgba(95,227,255,.38) 40%,rgba(140,238,255,.9))}',
    '.bsi-knob{position:absolute;left:0;top:0;width:62px;height:62px;margin:-31px 0 0 -31px;border-radius:50%;',
    'display:none;pointer-events:none;border:2px solid ' + CYAN + ';',
    'background:radial-gradient(circle at 34% 27%,#fff 0,#c5d5e6 13%,#5d7490 40%,#22344f 70%,#0c1830 100%);',
    'box-shadow:0 6px 12px rgba(4,10,22,.55),0 0 16px rgba(95,227,255,.6),',
    'inset 0 -6px 10px rgba(4,10,22,.55),inset 0 2px 3px rgba(255,255,255,.5)}',
    '.bsi-knob:after{content:"";position:absolute;left:50%;top:50%;width:22px;height:22px;margin:-11px 0 0 -11px;',
    'border-radius:50%;border:2px solid rgba(95,227,255,.75);background:rgba(8,18,36,.5);',
    'box-shadow:inset 0 2px 3px rgba(0,0,0,.55)}',

    // ---- thrust lever quadrant ----
    '.bsi-thr{position:absolute;left:14px;bottom:22px;',
    'left:calc(env(safe-area-inset-left,0px) + 14px);bottom:calc(env(safe-area-inset-bottom,0px) + 22px);',
    'width:96px;height:46%;min-height:176px;max-height:400px;pointer-events:auto;touch-action:none;cursor:pointer;',
    'border-radius:20px;transition:border-color .15s}',
    '.bsi-thr.bsi-act{border-color:rgba(95,227,255,.85)}',
    '.bsi-glow{position:absolute;left:-1px;top:-1px;right:-1px;bottom:-1px;border-radius:20px;pointer-events:none;',
    'opacity:0;box-shadow:0 0 24px 3px rgba(242,177,52,.7),inset 0 0 20px rgba(242,177,52,.3)}',
    '.bsi-read{position:absolute;left:0;right:0;top:8px;height:38px;text-align:center;pointer-events:none}',
    '.bsi-pct{font-size:25px;line-height:25px;font-weight:800;letter-spacing:.5px;color:' + CYAN + ';',
    'font-variant-numeric:tabular-nums;text-shadow:0 0 10px rgba(95,227,255,.6)}',
    '.bsi-pct small{font-size:11px;font-weight:700;margin-left:1px;opacity:.75}',
    '.bsi-mode{font-size:9px;line-height:11px;font-weight:800;letter-spacing:2px;opacity:.72;margin-top:1px}',
    '.bsi-track{position:absolute;left:0;right:0;top:54px;bottom:12px;pointer-events:none}',
    '.bsi-rail{position:absolute;left:0;right:0;top:' + (HANDLE_H / 2) + 'px;bottom:' + (HANDLE_H / 2) + 'px}',
    '.bsi-slot{position:absolute;top:-7px;bottom:-7px;width:12px;border-radius:6px;overflow:hidden;',
    'background:#050b16;box-shadow:inset 0 2px 4px #000,0 1px 0 rgba(255,255,255,.14)}',
    '.bsi-slot-l{right:38px}.bsi-slot-r{right:13px}',
    '.bsi-fill{position:absolute;left:2px;right:2px;top:7px;bottom:7px;border-radius:3px;',
    'background:linear-gradient(to top,#2bc9f5 0,#5fe3ff 42%,#F2B134 74%,#ff6a3d 100%)}',
    '.bsi-fill:after{content:"";position:absolute;left:0;top:0;right:0;bottom:0;',
    'background:repeating-linear-gradient(to top,rgba(5,11,22,0) 0,rgba(5,11,22,0) 4px,rgba(5,11,22,.85) 4px,rgba(5,11,22,.85) 6px)}',
    '.bsi-det{position:absolute;left:8px;right:63px;height:12px;margin-bottom:-6px;font-size:8.5px;line-height:12px;',
    'font-weight:800;letter-spacing:.6px;color:rgba(234,246,255,.6);white-space:nowrap;transition:color .15s}',
    '.bsi-det:after{content:"";position:absolute;right:-7px;top:5px;width:6px;height:2px;border-radius:1px;',
    'background:currentColor}',
    '.bsi-det.bsi-on{color:' + AMBER + ';text-shadow:0 0 8px rgba(242,177,52,.8)}',
    '.bsi-carrier{position:absolute;left:0;right:0;top:0;height:100%}',
    '.bsi-handle{position:absolute;right:8px;top:-' + (HANDLE_H / 2) + 'px;width:47px;height:' + HANDLE_H + 'px;',
    'transition:transform .12s,-webkit-transform .12s}',
    '.bsi-act .bsi-handle{-webkit-transform:scale(1.07);transform:scale(1.07)}',
    '.bsi-handle:before{content:"";position:absolute;left:14px;right:14px;top:50%;height:8px;margin-top:-4px;',
    'background:linear-gradient(#93a5ba,#33455e);box-shadow:0 2px 3px rgba(0,0,0,.5)}',
    '.bsi-cap{position:absolute;top:0;width:22px;height:100%;border-radius:8px;border:1px solid rgba(6,14,28,.9);',
    'background:linear-gradient(to bottom,#f6fbff 0,#b9c7d8 16%,#63788f 50%,#2b3d57 84%,#142238 100%);',
    'box-shadow:0 5px 9px rgba(0,0,0,.55),inset 0 1px 0 rgba(255,255,255,.75),0 0 10px rgba(95,227,255,.3)}',
    '.bsi-cap:after{content:"";position:absolute;left:5px;right:5px;top:50%;height:4px;margin-top:-2px;',
    'border-radius:2px;background:' + CYAN + ';box-shadow:0 0 7px ' + CYAN + '}',
    '.bsi-cap-l{left:0}.bsi-cap-r{right:0}',
    '.bsi-hot .bsi-cap:after{background:' + AMBER + ';box-shadow:0 0 9px ' + AMBER + '}',
    '.bsi-hot .bsi-pct{color:' + AMBER + ';text-shadow:0 0 12px rgba(242,177,52,.75)}',

    // ---- horn ----
    '.bsi-horn{position:absolute;right:122px;bottom:26px;',
    'right:calc(env(safe-area-inset-right,0px) + 122px);bottom:calc(env(safe-area-inset-bottom,0px) + 26px);',
    'width:84px;height:84px;border-radius:50%;pointer-events:auto;touch-action:none;cursor:pointer;',
    'background:radial-gradient(circle at 50% 28%,#40546f,#15233a 62%,#0a1426);',
    'border:1px solid rgba(95,227,255,.35);',
    'box-shadow:0 7px 16px rgba(4,10,22,.5),inset 0 1px 0 rgba(255,255,255,.3);',
    'transition:transform .09s,-webkit-transform .09s}',
    '.bsi-horn:before{content:"";position:absolute;left:-7px;top:-7px;right:-7px;bottom:-7px;border-radius:50%;',
    'border:2px solid rgba(242,177,52,.8);box-shadow:0 0 16px rgba(242,177,52,.6);pointer-events:none;',
    '-webkit-animation:bsi-ready 1.7s ease-out infinite;animation:bsi-ready 1.7s ease-out infinite}',
    '.bsi-dome{position:absolute;left:9px;top:9px;right:9px;bottom:9px;border-radius:50%;pointer-events:none;',
    'background:radial-gradient(circle at 38% 26%,#ffeeb0 0,#f8c244 34%,#F2B134 56%,#b56d12 100%);',
    'box-shadow:0 0 18px rgba(242,177,52,.75),inset 0 -6px 10px rgba(105,50,0,.5),inset 0 3px 4px rgba(255,255,255,.65);',
    'transition:opacity .2s,-webkit-filter .2s,filter .2s}',
    '.bsi-ico{position:absolute;left:50%;top:50%;width:42px;height:42px;margin:-25px 0 0 -21px;pointer-events:none}',
    '.bsi-horn-t{position:absolute;left:0;right:0;bottom:16px;text-align:center;font-size:9px;font-weight:800;',
    'letter-spacing:1.8px;color:#10233F;pointer-events:none}',
    '.bsi-cd{position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;',
    '-webkit-transform:rotate(-90deg);transform:rotate(-90deg)}',
    '.bsi-horn.bsi-down{-webkit-transform:scale(.9);transform:scale(.9)}',
    '.bsi-horn.bsi-down .bsi-dome{box-shadow:0 0 30px 6px rgba(255,214,110,.95),inset 0 4px 10px rgba(105,50,0,.6)}',
    '.bsi-horn.bsi-cool:before{display:none}',
    '.bsi-horn.bsi-cool .bsi-dome{opacity:.4;-webkit-filter:grayscale(.75);filter:grayscale(.75);box-shadow:none}',
    '.bsi-horn.bsi-cool .bsi-horn-t{color:#eaf6ff;opacity:.75}',

    '@-webkit-keyframes bsi-breathe{0%,100%{opacity:.5;-webkit-transform:scale(.96)}50%{opacity:1;-webkit-transform:scale(1.03)}}',
    '@keyframes bsi-breathe{0%,100%{opacity:.5;transform:scale(.96)}50%{opacity:1;transform:scale(1.03)}}',
    '@-webkit-keyframes bsi-ready{0%{opacity:.95;-webkit-transform:scale(.9)}75%,100%{opacity:0;-webkit-transform:scale(1.14)}}',
    '@keyframes bsi-ready{0%{opacity:.95;transform:scale(.9)}75%,100%{opacity:0;transform:scale(1.14)}}',
    '@media (prefers-reduced-motion:reduce){.bsi-hint,.bsi-horn:before{-webkit-animation:none;animation:none}}'
  ].join('');

  // Sidestick ring: pitch/roll tick marks, chevrons and the DIVE / CLIMB hints (drawn 1:1, centre at 0,0).
  function ringSvg(withGlow) {
    var p = ['<svg class="bsi-ring" viewBox="-90 -90 180 180" aria-hidden="true">',
      '<circle r="61" fill="rgba(9,19,36,.4)" stroke="rgba(95,227,255,.55)" stroke-width="1.5"/>',
      '<circle r="34" fill="none" stroke="rgba(234,246,255,.2)" stroke-width="1" stroke-dasharray="2 5"/>'];
    for (var a = 0; a < 360; a += 15) {
      var card = a % 90 === 0, mid = a % 45 === 0;
      var r0 = card ? 47 : mid ? 52 : 56, c = Math.cos(a * Math.PI / 180), sn = Math.sin(a * Math.PI / 180);
      p.push('<line x1="' + (c * r0).toFixed(1) + '" y1="' + (sn * r0).toFixed(1) + '" x2="' + (c * 61).toFixed(1) +
        '" y2="' + (sn * 61).toFixed(1) + '" stroke="' + (card ? CYAN : 'rgba(234,246,255,.6)') +
        '" stroke-width="' + (card ? 2.5 : 1.2) + '" stroke-linecap="round"/>');
    }
    if (withGlow) {
      p.push('<g class="bsi-arc" opacity="0"><path d="M 39.2 -46.7 A 61 61 0 0 1 39.2 46.7" fill="none" stroke="' + CYAN +
        '" stroke-width="5" stroke-linecap="round"/><path d="M 42.4 -50.6 A 66 66 0 0 1 42.4 50.6" fill="none" ' +
        'stroke="rgba(95,227,255,.4)" stroke-width="10" stroke-linecap="round"/></g>');
    }
    p.push('<path d="M -7 -67 L 0 -75 L 7 -67" fill="none" stroke="' + AMBER + '" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
      '<path d="M -7 67 L 0 75 L 7 67" fill="none" stroke="' + AMBER + '" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
      '<path d="M -67 -6 L -74 0 L -67 6 M 67 -6 L 74 0 L 67 6" fill="none" stroke="rgba(234,246,255,.6)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
      '<text class="bsi-tt" x="0" y="-79" text-anchor="middle"></text>',
      '<text class="bsi-tb" x="0" y="88" text-anchor="middle"></text>',
      '</svg>');
    return p.join('');
  }
  var HORN_SVG = '<svg class="bsi-ico" viewBox="0 0 48 48" aria-hidden="true">' +
    '<path d="M24 9a15 15 0 1 0 14.2 10" fill="none" stroke="#3b2200" stroke-width="5" stroke-linecap="round"/>' +
    '<path d="M30 4l10 6-9 7z" fill="#3b2200"/></svg>';
  var CD_SVG = '<svg class="bsi-cd" viewBox="0 0 84 84" aria-hidden="true">' +
    '<circle cx="42" cy="42" r="37" fill="none" stroke="rgba(5,11,22,.7)" stroke-width="5"/>' +
    '<circle class="bsi-cd-arc" cx="42" cy="42" r="37" fill="none" stroke="' + CYAN + '" stroke-width="3.5" ' +
    'stroke-linecap="round" stroke-dasharray="' + HORN_C + '" stroke-dashoffset="0" opacity="0"/></svg>';

  // ---- state -------------------------------------------------------------------------------
  var built = false, visible = true;
  var root, zone, hint, base, knob, trail, arc, thr, rail, fillL, fillR, carrier, glow, pctNum, modeEl,
    hornBtn, hornArc, detEls = [], hintTexts = [];
  var shownPct = -1, shownDet = -2, shownHot = null, shownInv = null;

  var joyId = null, joyBX = 0, joyBY = 0, joyX = 0, joyY = 0, rootL = 0, rootT = 0;
  var thrId = null, hornId = null;
  var throttle = 0.7, shownThr = -1, shownCd = -1;
  var hornPending = false;
  var keys = { l: false, r: false, u: false, d: false, tu: false, td: false };
  var keyX = 0, keyY = 0, lastT = 0;
  var out = { x: 0, y: 0, throttle: 0.7, horn: false };

  function startThrottle() {
    var c = window.BS && BS.CFG && BS.CFG.start;
    return c && typeof c.throttle === 'number' ? c.throttle : 0.7;
  }
  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function el(cls, parent) {
    var e = document.createElement('div');
    e.className = cls;
    if (parent) parent.appendChild(e);
    return e;
  }
  function place(e, x, y) {
    var t = 'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0)';
    e.style.webkitTransform = t;
    e.style.transform = t;
  }
  function stop(e) { if (e.cancelable) e.preventDefault(); }
  function buzz(ms) {
    try { if (navigator.vibrate) navigator.vibrate(ms); } catch (err) {}
  }
  // UP = dive / DOWN = climb on the stick ring, flipped when the stick is inverted
  function showInvert() {
    if (!built || Input.invert === shownInv) return;
    shownInv = Input.invert;
    for (var i = 0; i < hintTexts.length; i += 2) {
      hintTexts[i].textContent = shownInv ? 'CLIMB' : 'DIVE';
      hintTexts[i + 1].textContent = shownInv ? 'DIVE' : 'CLIMB';
    }
  }
  function capture(target, e) {
    try { if (target.setPointerCapture) target.setPointerCapture(e.pointerId); } catch (err) {}
  }
  function isPrimary(e) { return e.pointerType !== 'mouse' || e.button === 0; }

  // ---- joystick ----------------------------------------------------------------------------
  function joyMove(e) {
    var dx = e.clientX - rootL - joyBX, dy = e.clientY - rootT - joyBY;
    var d = Math.sqrt(dx * dx + dy * dy);
    if (d > JOY_RADIUS) { dx *= JOY_RADIUS / d; dy *= JOY_RADIUS / d; d = JOY_RADIUS; }
    place(knob, joyBX + dx, joyBY + dy);
    var n = d / JOY_RADIUS;
    // glow trail and rim highlight in the push direction
    var ang = Math.atan2(dy, dx), tr = 'translate3d(' + joyBX.toFixed(1) + 'px,' + joyBY.toFixed(1) + 'px,0) rotate(' +
      ang.toFixed(3) + 'rad) scaleX(' + Math.max(0.02, n).toFixed(3) + ')';
    trail.style.webkitTransform = tr;
    trail.style.transform = tr;
    trail.style.opacity = n.toFixed(2);
    arc.setAttribute('transform', 'rotate(' + (ang * 180 / Math.PI).toFixed(1) + ')');
    arc.setAttribute('opacity', (n < DEAD_ZONE ? 0 : n).toFixed(2));
    if (n < DEAD_ZONE || d === 0) { joyX = 0; joyY = 0; return; }
    var m = (n - DEAD_ZONE) / (1 - DEAD_ZONE) / d;
    joyX = dx * m;
    joyY = dy * m;            // screen down = stick pulled back = nose up
  }
  function joyDown(e) {
    if (joyId !== null || !isPrimary(e)) return;
    stop(e);
    joyId = e.pointerId;
    capture(zone, e);
    var r = root.getBoundingClientRect();
    rootL = r.left; rootT = r.top;
    joyBX = e.clientX - rootL; joyBY = e.clientY - rootT;
    place(base, joyBX, joyBY);
    showInvert();
    base.style.display = 'block';
    trail.style.display = 'block';
    knob.style.display = 'block';
    hint.style.visibility = 'hidden';
    joyMove(e);
  }
  function joyRelease() {
    joyId = null; joyX = 0; joyY = 0;
    if (!built) return;
    base.style.display = 'none';
    trail.style.display = 'none';
    knob.style.display = 'none';
    hint.style.visibility = '';
  }

  // ---- throttle ----------------------------------------------------------------------------
  function detentAt(q) {
    return q <= 0.02 ? 0 : (q >= 0.675 && q <= 0.725) ? 1 : q >= 0.98 ? 2 : -1;
  }
  function showThrottle() {
    if (!built) return;
    var q = Math.round(throttle * 500) / 500;
    if (q === shownThr) return;
    shownThr = q;
    var up = ((1 - q) * 100).toFixed(1) + '%';
    var tr = 'translate3d(0,' + up + ',0)', clip = 'inset(' + up + ' 0 0 0)';
    carrier.style.webkitTransform = tr;
    carrier.style.transform = tr;
    fillL.style.webkitClipPath = fillR.style.webkitClipPath = clip;
    fillL.style.clipPath = fillR.style.clipPath = clip;
    glow.style.opacity = (q * q).toFixed(2);
    var pct = Math.round(q * 100);
    if (pct !== shownPct) { shownPct = pct; pctNum.textContent = pct; }
    var hot = q > 0.86;
    if (hot !== shownHot) { shownHot = hot; thr.classList[hot ? 'add' : 'remove']('bsi-hot'); }
    var d = detentAt(q);
    if (d !== shownDet) {
      shownDet = d;
      for (var i = 0; i < detEls.length; i++) detEls[i].classList[i === d ? 'add' : 'remove']('bsi-on');
      modeEl.textContent = d < 0 ? 'THRUST' : DETENTS[d][0];
    }
  }
  function thrFromPointer(e) {
    var r = rail.getBoundingClientRect();
    if (r.height <= 0) return;
    var was = shownDet;
    throttle = clamp01(1 - (e.clientY - r.top) / r.height);
    showThrottle();
    if (shownDet !== was && shownDet >= 0) buzz(8);      // little click into a detent
  }
  function thrRelease() {
    thrId = null;
    if (built) thr.classList.remove('bsi-act');
  }

  // ---- horn --------------------------------------------------------------------------------
  function hornRelease() {
    hornId = null;
    if (built) hornBtn.classList.remove('bsi-down');
  }

  // ---- keyboard ----------------------------------------------------------------------------
  function keyName(e) {
    var c = e.code;
    if (!c) {
      var k = (e.key || '').toLowerCase();
      c = k === 'arrowleft' || k === 'left' ? 'ArrowLeft' : k === 'arrowright' || k === 'right' ? 'ArrowRight'
        : k === 'arrowup' || k === 'up' ? 'ArrowUp' : k === 'arrowdown' || k === 'down' ? 'ArrowDown'
        : k === ' ' || k === 'spacebar' ? 'Space' : k === 'shift' ? 'ShiftLeft' : k === 'control' ? 'ControlLeft'
        : k.length === 1 ? 'Key' + k.toUpperCase() : '';
    }
    switch (c) {
      case 'ArrowLeft': case 'KeyA': return 'l';
      case 'ArrowRight': case 'KeyD': return 'r';
      case 'ArrowUp': case 'KeyW': return 'u';       // stick forward = nose down
      case 'ArrowDown': case 'KeyS': return 'd';     // stick back = nose up
      case 'ShiftLeft': case 'ShiftRight': case 'KeyR': return 'tu';
      case 'ControlLeft': case 'ControlRight': case 'KeyF': return 'td';
      case 'Space': return 'horn';
    }
    return '';
  }
  function typing(e) {
    var t = e.target, n = t && t.tagName;
    return n === 'INPUT' || n === 'TEXTAREA' || n === 'SELECT' || (t && t.isContentEditable);
  }
  function onKeyDown(e) {
    if (typing(e) || e.metaKey || e.altKey) return;
    var k = keyName(e);
    if (!k) return;
    if (k === 'horn') {
      if (!visible) return;                  // leave Space alone on menus
      if (!e.repeat) hornPending = true;
      stop(e);
      return;
    }
    keys[k] = true;
    if (visible && (k === 'l' || k === 'r' || k === 'u' || k === 'd') && !e.ctrlKey) stop(e);
  }
  function onKeyUp(e) {
    var k = keyName(e);
    if (k && k !== 'horn') keys[k] = false;
  }
  function clearKeys() {
    keys.l = keys.r = keys.u = keys.d = keys.tu = keys.td = false;
  }

  // ---- public API --------------------------------------------------------------------------
  var Input = {
    invert: false,

    init: function (container) {
      if (built) return;
      container = container || document.body;
      throttle = clamp01(startThrottle());

      var style = document.createElement('style');
      style.textContent = CSS;
      container.appendChild(style);

      root = el('bsi-root', container);
      zone = el('bsi-zone', root);
      hint = el('bsi-hint', root);
      hint.innerHTML = ringSvg(false) + '<div class="bsi-ghost"></div>';
      base = el('bsi-base', root);
      base.innerHTML = ringSvg(true);
      arc = base.querySelector('.bsi-arc');
      trail = el('bsi-trail', root);
      knob = el('bsi-knob', root);
      hintTexts = [hint.querySelector('.bsi-tt'), hint.querySelector('.bsi-tb'),
        base.querySelector('.bsi-tt'), base.querySelector('.bsi-tb')];

      hornBtn = el('bsi-horn', root);
      el('bsi-dome', hornBtn).innerHTML = HORN_SVG;
      el('bsi-horn-t', hornBtn).textContent = 'ROLL';
      hornBtn.insertAdjacentHTML('beforeend', CD_SVG);
      hornArc = hornBtn.querySelector('.bsi-cd-arc');

      // thrust lever quadrant: two levers that move as one
      thr = el('bsi-thr bsi-glass', root);
      glow = el('bsi-glow', thr);
      var read = el('bsi-read', thr), pctEl = el('bsi-pct', read);
      pctNum = document.createElement('span');
      pctEl.appendChild(pctNum);
      pctEl.appendChild(document.createElement('small')).textContent = '%';
      modeEl = el('bsi-mode', read);
      rail = el('bsi-rail', el('bsi-track', thr));
      fillL = el('bsi-fill', el('bsi-slot bsi-slot-l', rail));
      fillR = el('bsi-fill', el('bsi-slot bsi-slot-r', rail));
      detEls = [];
      for (var di = 0; di < DETENTS.length; di++) {
        var de = el('bsi-det', rail);
        de.textContent = DETENTS[di][0];
        de.style.bottom = (DETENTS[di][1] * 100) + '%';
        detEls.push(de);
      }
      carrier = el('bsi-carrier', rail);
      var handle = el('bsi-handle', carrier);
      el('bsi-cap bsi-cap-l', handle);
      el('bsi-cap bsi-cap-r', handle);
      built = true;
      showThrottle();
      showInvert();

      // joystick
      zone.addEventListener('pointerdown', joyDown);
      zone.addEventListener('pointermove', function (e) {
        if (e.pointerId !== joyId) return;
        stop(e);
        joyMove(e);
      });
      var joyEnd = function (e) { if (e.pointerId === joyId) joyRelease(); };
      zone.addEventListener('pointerup', joyEnd);
      zone.addEventListener('pointercancel', joyEnd);
      zone.addEventListener('lostpointercapture', joyEnd);

      // throttle
      thr.addEventListener('pointerdown', function (e) {
        if (thrId !== null || !isPrimary(e)) return;
        stop(e);
        thrId = e.pointerId;
        capture(thr, e);
        thr.classList.add('bsi-act');
        thrFromPointer(e);
      });
      thr.addEventListener('pointermove', function (e) {
        if (e.pointerId !== thrId) return;
        stop(e);
        thrFromPointer(e);
      });
      var thrEnd = function (e) { if (e.pointerId === thrId) thrRelease(); };
      thr.addEventListener('pointerup', thrEnd);
      thr.addEventListener('pointercancel', thrEnd);
      thr.addEventListener('lostpointercapture', thrEnd);

      // horn
      hornBtn.addEventListener('pointerdown', function (e) {
        if (hornId !== null || !isPrimary(e)) return;
        stop(e);
        hornId = e.pointerId;
        capture(hornBtn, e);
        hornPending = true;
        hornBtn.classList.add('bsi-down');
        buzz(shownCd > 0 ? 12 : 35);
      });
      var hornEnd = function (e) { if (e.pointerId === hornId) hornRelease(); };
      hornBtn.addEventListener('pointerup', hornEnd);
      hornBtn.addEventListener('pointercancel', hornEnd);
      hornBtn.addEventListener('lostpointercapture', hornEnd);

      // stop scrolling, pinch zoom, double-tap zoom, callouts and context menus on the controls
      var ctrls = [zone, thr, hornBtn], evs = ['touchstart', 'touchmove', 'touchend', 'contextmenu', 'dblclick',
        'gesturestart', 'gesturechange', 'selectstart', 'dragstart'];
      for (var i = 0; i < ctrls.length; i++) {
        for (var j = 0; j < evs.length; j++) ctrls[i].addEventListener(evs[j], stop, { passive: false });
      }

      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      window.addEventListener('blur', clearKeys);
      document.addEventListener('visibilitychange', function () { if (document.hidden) clearKeys(); });
    },

    // Returns the SAME object every call (no per-frame garbage); copy it if you need to keep it.
    get: function () {
      var now = (window.performance && performance.now) ? performance.now() : Date.now();
      var dt = lastT ? (now - lastT) / 1000 : 0.016;
      lastT = now;
      if (dt > 0.1) dt = 0.1; else if (dt < 0) dt = 0;

      var tx = (keys.r ? 1 : 0) - (keys.l ? 1 : 0);
      var ty = (keys.d ? 1 : 0) - (keys.u ? 1 : 0);
      var k = 1 - Math.exp(-KEY_EASE * dt);
      keyX += (tx - keyX) * k;
      keyY += (ty - keyY) * k;
      if (tx === 0 && keyX < 0.01 && keyX > -0.01) keyX = 0;
      if (ty === 0 && keyY < 0.01 && keyY > -0.01) keyY = 0;

      var dThr = (keys.tu ? 1 : 0) - (keys.td ? 1 : 0);
      if (dThr !== 0 && thrId === null) {
        throttle = clamp01(throttle + dThr * KEY_THR_RATE * dt);
        showThrottle();
      }

      if (Input.invert !== shownInv) showInvert();
      var x, y;
      if (joyId !== null) { x = joyX; y = joyY; } else { x = keyX; y = keyY; }   // touch wins
      if (Input.invert && y !== 0) y = -y;
      out.x = x;
      out.y = y;
      out.throttle = throttle;
      out.horn = hornPending;
      hornPending = false;
      return out;
    },

    // fraction = how much of the cooldown is still to run: 1 just used, 0 ready.
    setHornCooldown: function (fraction) {
      if (!built) return;
      var q = Math.round(clamp01(+fraction || 0) * 120);
      if (q === shownCd) return;
      shownCd = q;
      // the ring refills clockwise as the horn recharges
      hornArc.setAttribute('stroke-dashoffset', (HORN_C * q / 120).toFixed(1));
      if (q === 0) {
        hornArc.setAttribute('opacity', '0');
        hornBtn.classList.remove('bsi-cool');
      } else {
        hornArc.setAttribute('opacity', '1');
        hornBtn.classList.add('bsi-cool');
      }
    },

    setVisible: function (on) {
      visible = !!on;
      if (!built) return;
      root.style.display = visible ? '' : 'none';
      showInvert();
      if (!visible) { joyRelease(); thrRelease(); hornRelease(); hornPending = false; }
    },

    reset: function () {
      throttle = clamp01(startThrottle());
      joyRelease();
      thrRelease();
      hornRelease();
      hornPending = false;
      clearKeys();
      showInvert();
      keyX = 0; keyY = 0; lastT = 0;
      out.x = 0; out.y = 0; out.throttle = throttle; out.horn = false;
      showThrottle();
      Input.setHornCooldown(0);
    }
  };

  BS.Input = Input;
})();
