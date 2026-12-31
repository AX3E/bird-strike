// Bird Strike concept: cockpit instrument cluster (compact primary flight display on one canvas).
// No dependence on THREE. Everything hangs off BS.Instruments. Purely visual: pointer-events are off.
window.BS = window.BS || {};
(function () {
  'use strict';

  // ---- local dials -------------------------------------------------------------------------
  var SIDE_CLEAR = 218;     // px kept clear each side at the bottom (stick hint on the left, horn + levers on the right)
  var LEVER_CLEAR = 118;    // px kept clear on the right when the panel is lifted above the bottom row
  var LIFT = 188;           // px above the bottom edge when lifted (clears the stick hint and the horn)
  var BIRD_RANGE = 400;     // m, bird radar range
  var MAX_DPR = 2;
  var CYAN = '#5fe3ff', AMBER = '#F2B134', RED = '#ff5d42', GREEN = '#63e08a', WHITE = '#eaf6ff';
  var DIM = 'rgba(234,246,255,.5)', FAINT = 'rgba(234,246,255,.16)', WELL = 'rgba(3,8,18,.55)';
  var FONT = '"Avenir Next Condensed","Arial Narrow","Helvetica Neue",Arial,sans-serif';
  var PI = Math.PI, D2R = PI / 180;

  var CSS = [
    '.bsn-root{position:absolute;left:0;top:0;right:0;bottom:0;overflow:hidden;pointer-events:none}',
    '.bsn-probe{position:absolute;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;',
    'padding:0 env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)}',
    '.bsn-panel{position:absolute;left:0;bottom:0;border-radius:18px;overflow:hidden;pointer-events:none;',
    'background:rgba(9,19,36,.8);border:1px solid rgba(95,227,255,.3);',
    'box-shadow:0 8px 22px rgba(4,10,22,.42),inset 0 1px 0 rgba(255,255,255,.14);transition:border-color .2s}',
    '@supports ((-webkit-backdrop-filter:blur(2px)) or (backdrop-filter:blur(2px))){',
    '.bsn-panel{background:rgba(9,19,36,.56);-webkit-backdrop-filter:blur(10px) saturate(1.3);',
    'backdrop-filter:blur(10px) saturate(1.3)}}',
    '.bsn-panel.bsn-warn{border-color:rgba(242,177,52,.9)}',
    '.bsn-panel.bsn-alert{border-color:rgba(255,93,66,.95)}',
    '.bsn-panel canvas{display:block;position:absolute;left:0;top:0}'
  ].join('');

  // ---- state -------------------------------------------------------------------------------
  var built = false, visible = true, host = null;
  var root, probe, panel, canvas, ctx;
  var lastW = -1, lastH = -1, dpr = 1, hidden = false;
  var PW = 0, PH = 0;                 // panel size in CSS px
  var compact = false, U = 1;         // U = scale unit (1 at a 120 px horizon)
  var L = {};                         // layout boxes, filled by layout()
  var n1L = 0, n1R = 0, lastT = 0, warnCls = '';
  var fonts = {};

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function font(px, weight) {
    var k = (weight || 800) + ':' + px;
    return fonts[k] || (fonts[k] = (weight || 800) + ' ' + px + 'px ' + FONT);
  }
  function cfg(name, dflt) {
    var c = window.BS && BS.CFG;
    return c && typeof c[name] === 'number' ? c[name] : dflt;
  }
  function rrect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function box(x, y, w, h) { return { x: x, y: y, w: w, h: h }; }

  // ---- layout (once, and on resize) ----------------------------------------------------------
  function layout() {
    if (!built) return;
    var W = host.clientWidth || window.innerWidth || 0, H = host.clientHeight || window.innerHeight || 0;
    lastW = window.innerWidth; lastH = window.innerHeight;
    var cs = window.getComputedStyle ? getComputedStyle(probe) : null;
    var iL = cs ? parseFloat(cs.paddingLeft) || 0 : 0, iR = cs ? parseFloat(cs.paddingRight) || 0 : 0,
      iB = cs ? parseFloat(cs.paddingBottom) || 0 : 0;

    var slot = W - iL - iR - 2 * SIDE_CLEAR;        // room between the stick hint and the horn
    var S, cx, bottom = iB + 10;
    hidden = false;
    if (slot >= 3.12 * 88 + 52) {                   // full cluster, bottom centre
      compact = false;
      S = clamp(Math.min((slot - 52) / 3.12, H * 0.27), 88, 150);
      cx = iL + SIDE_CLEAR + slot / 2;
    } else if (slot >= 2.05 * 78 + 28) {            // compact cluster, bottom centre
      compact = true;
      S = clamp(Math.min((slot - 28) / 2.05, H * 0.25), 78, 116);
      cx = iL + SIDE_CLEAR + slot / 2;
    } else if (H >= 560) {                          // narrow portrait: compact, lifted above the bottom row
      compact = true;
      var avail = W - iL - iR - 8 - LEVER_CLEAR;
      S = clamp(Math.min((avail - 28) / 2.05, H * 0.11), 64, 100);
      cx = iL + 8 + avail / 2;
      bottom = iB + LIFT;
      if (avail < 2.05 * 64 + 28) hidden = true;
    } else {
      hidden = true; S = 80; cx = W / 2;            // tiny landscape screen: nowhere safe to sit
    }
    S = Math.round(S);
    U = S / 120;

    var pad = Math.round(compact ? 8 : 10), gap = Math.round(compact ? 4 : 6);
    var x = pad, y = pad;
    if (compact) {
      L.eng = null; L.side = null;
      L.spd = box(x, y, Math.round(S * 0.44), S); x += L.spd.w + gap;
      L.att = box(x, y, S, S); x += S + gap;
      L.alt = box(x, y, Math.round(S * 0.48), S); x += L.alt.w + gap;
      L.vs = box(x, y, Math.round(S * 0.13), S); x += L.vs.w;
      PW = x + pad;
      L.strip = box(pad, y + S + 5, PW - 2 * pad, 17);
      PH = L.strip.y + L.strip.h + 6;
    } else {
      L.strip = null;
      L.eng = box(x, y, Math.round(S * 0.5), S); x += L.eng.w + gap;
      L.spd = box(x, y, Math.round(S * 0.42), S); x += L.spd.w + gap;
      L.att = box(x, y, S, S); x += S + gap;
      L.alt = box(x, y, Math.round(S * 0.46), S); x += L.alt.w + gap;
      L.vs = box(x, y, Math.round(S * 0.12), S); x += L.vs.w + gap + 2;
      L.side = box(x, y, Math.round(S * 0.62), S); x += L.side.w;
      PW = x + pad;
      PH = S + 2 * pad;
    }

    dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
    canvas.width = Math.round(PW * dpr);
    canvas.height = Math.round(PH * dpr);
    canvas.style.width = PW + 'px';
    canvas.style.height = PH + 'px';
    panel.style.width = PW + 'px';
    panel.style.height = PH + 'px';
    panel.style.left = Math.round(cx - PW / 2) + 'px';
    panel.style.bottom = Math.round(bottom) + 'px';
    panel.style.display = hidden ? 'none' : '';
    BS.Instruments.rect = hidden ? null : { left: Math.round(cx - PW / 2), bottom: Math.round(bottom), width: PW, height: PH, compact: compact };
  }

  // ---- drawing -----------------------------------------------------------------------------
  function well(b, r) {
    rrect(b.x, b.y, b.w, b.h, r);
    ctx.fillStyle = WELL;
    ctx.fill();
  }
  function frame(b, r, col) {
    rrect(b.x + 0.5, b.y + 0.5, b.w - 1, b.h - 1, r);
    ctx.strokeStyle = col || 'rgba(95,227,255,.28)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  function drawAttitude(b, s, now) {
    var S = b.w, cx = b.x + S / 2, cy = b.y + S / 2, r = 10 * U;
    var pitch = clamp(+s.pitch || 0, -1.4, 1.4), roll = +s.roll || 0;
    var ppr = S * 1.05;                         // px per radian of pitch
    ctx.save();
    rrect(b.x, b.y, S, S, r);
    ctx.clip();
    ctx.translate(cx, cy);
    ctx.rotate(-roll);                          // right wing down: horizon tips up on the right
    var off = pitch * ppr;
    // sky and ground
    var g = ctx.createLinearGradient(0, off - S, 0, off);
    g.addColorStop(0, '#16467a'); g.addColorStop(1, '#3fa3d8');
    ctx.fillStyle = g;
    ctx.fillRect(-S * 1.6, off - S * 3, S * 3.2, S * 3);
    g = ctx.createLinearGradient(0, off, 0, off + S);
    g.addColorStop(0, '#b0752c'); g.addColorStop(1, '#5a3512');
    ctx.fillStyle = g;
    ctx.fillRect(-S * 1.6, off, S * 3.2, S * 3);
    ctx.fillStyle = '#fff';
    ctx.fillRect(-S * 1.6, off - 0.9, S * 3.2, 1.8);
    // pitch ladder every 10 degrees
    ctx.strokeStyle = 'rgba(255,255,255,.9)';
    ctx.fillStyle = 'rgba(255,255,255,.9)';
    ctx.lineWidth = Math.max(1, 1.3 * U);
    ctx.font = font(Math.max(7, Math.round(8.5 * U)), 700);
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.beginPath();
    for (var d = -60; d <= 60; d += 5) {
      if (d === 0) continue;
      var yy = off - d * D2R * ppr;
      if (yy < -S * 0.42 || yy > S * 0.46) continue;
      var hw = (d % 10 === 0 ? 0.17 : 0.08) * S;
      ctx.moveTo(-hw, yy); ctx.lineTo(hw, yy);
      if (d % 20 === 0 && S >= 84) ctx.fillText(String(Math.abs(d)), hw + 3 * U, yy + 0.5);
    }
    ctx.stroke();
    // bank scale turns with the horizon; the amber pointer below it stays fixed
    var br = S * 0.44;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = Math.max(1, 1.5 * U);
    ctx.beginPath();
    ctx.arc(0, 0, br, -150 * D2R, -30 * D2R);
    var marks = [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60];
    for (var i = 0; i < marks.length; i++) {
      var a = (marks[i] - 90) * D2R, len = (marks[i] % 30 === 0 ? 7 : 4) * U;
      ctx.moveTo(Math.cos(a) * br, Math.sin(a) * br);
      ctx.lineTo(Math.cos(a) * (br - len), Math.sin(a) * (br - len));
    }
    ctx.stroke();
    ctx.restore();

    // fixed parts: bank pointer, aircraft symbol
    ctx.save();
    rrect(b.x, b.y, S, S, r);
    ctx.clip();
    ctx.translate(cx, cy);
    ctx.fillStyle = AMBER;
    ctx.strokeStyle = '#0a1426';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, -br + 8 * U); ctx.lineTo(-5 * U, -br + 16 * U); ctx.lineTo(5 * U, -br + 16 * U);
    ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    for (var pass = 0; pass < 2; pass++) {
      ctx.strokeStyle = pass ? AMBER : '#0a1426';
      ctx.lineWidth = (pass ? 3.4 : 6) * U;
      ctx.beginPath();
      ctx.moveTo(-38 * U, 0); ctx.lineTo(-17 * U, 0); ctx.lineTo(-17 * U, 6 * U);
      ctx.moveTo(38 * U, 0); ctx.lineTo(17 * U, 0); ctx.lineTo(17 * U, 6 * U);
      ctx.stroke();
      ctx.fillStyle = pass ? AMBER : '#0a1426';
      ctx.beginPath();
      ctx.arc(0, 0, (pass ? 2.6 : 4) * U, 0, 2 * PI);
      ctx.fill();
    }
    // stall annunciator
    if ((+s.stall || 0) > 0.05 && (now % 500) < 320) {
      var bw = S * 0.62, bh = 19 * U;
      rrect(-bw / 2, S * 0.2, bw, bh, 4 * U);
      ctx.fillStyle = RED;
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = font(Math.round(13 * U), 900);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('STALL', 0, S * 0.2 + bh / 2 + 0.5);
    }
    ctx.restore();
    frame(b, r);
  }

  // Vertical moving tape. side = -1 puts ticks and the readout notch on the right edge (speed), +1 on the left (altitude).
  function drawTape(b, value, range, minor, major, side, label, colour) {
    var r = 7 * U, cy = b.y + b.h / 2, ppu = b.h / range;
    ctx.save();
    rrect(b.x, b.y, b.w, b.h, r);
    ctx.fillStyle = WELL;
    ctx.fill();
    ctx.clip();
    var edge = side < 0 ? b.x + b.w : b.x, dir = side < 0 ? -1 : 1;
    var v0 = Math.floor((value - range / 2) / minor) * minor, v1 = value + range / 2;
    ctx.strokeStyle = DIM; ctx.fillStyle = 'rgba(234,246,255,.82)';
    ctx.lineWidth = 1;
    ctx.font = font(Math.max(8, Math.round(10 * U)), 700);
    ctx.textBaseline = 'middle';
    ctx.textAlign = side < 0 ? 'right' : 'left';
    ctx.beginPath();
    for (var v = v0; v <= v1; v += minor) {
      if (v < 0) continue;
      var yy = Math.round(cy - (v - value) * ppu) + 0.5, maj = v % major === 0;
      ctx.moveTo(edge, yy); ctx.lineTo(edge + dir * (maj ? 7 : 4) * U, yy);
      if (maj && Math.abs(yy - cy) > 17 * U && yy > b.y + 17 * U) ctx.fillText(String(v), edge + dir * 10 * U, yy);
    }
    ctx.stroke();
    ctx.restore();
    return ppu;
  }
  function tapeReadout(b, text, side, colour, label) {
    var h = Math.round(20 * U), cy = b.y + b.h / 2, x = b.x + 1, w = b.w - 2;
    rrect(x, cy - h / 2, w, h, 4 * U);
    ctx.fillStyle = '#050b16';
    ctx.fill();
    ctx.strokeStyle = colour;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = colour;
    ctx.font = font(Math.max(11, Math.round(15 * U)), 800);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, b.x + b.w / 2, cy + 1);
    // small caption at the top of the tape
    var ch = Math.round(12 * U);
    ctx.fillStyle = 'rgba(5,11,22,.96)';
    ctx.fillRect(b.x, b.y, b.w, ch + 1);
    ctx.fillStyle = CYAN;
    ctx.font = font(Math.max(7, Math.round(8 * U)), 800);
    ctx.fillText(label, b.x + b.w / 2, b.y + ch / 2 + 1);
  }

  function drawSpeed(b, s, now) {
    var kmh = Math.max(0, (+s.speed || 0) * 3.6);
    var vs = (s.flaps ? cfg('stallSpeedFlaps', 28) : cfg('stallSpeed', 34)) * 3.6;
    var vl = cfg('maxLandSpeed', 78) * 3.6;
    var range = 130, r = 7 * U;
    var ppu = drawTape(b, kmh, range, 10, 20, -1);
    var cy = b.y + b.h / 2;
    ctx.save();
    rrect(b.x, b.y, b.w, b.h, r);
    ctx.clip();
    // red stall band on the outer edge, from zero up to the stall speed
    var yS = cy - (vs - kmh) * ppu, y0 = cy + kmh * ppu, bw = 5 * U;
    if (yS < b.y + b.h) {
      ctx.fillStyle = RED;
      ctx.fillRect(b.x, yS, bw, Math.min(y0, b.y + b.h + 2) - yS);
      ctx.fillStyle = 'rgba(5,11,22,.75)';
      for (var yy = yS + 3 * U; yy < Math.min(y0, b.y + b.h); yy += 6 * U) ctx.fillRect(b.x, yy, bw, 2 * U);
      ctx.fillStyle = 'rgba(255,93,66,.16)';
      ctx.fillRect(b.x + bw, yS, b.w - bw, Math.min(y0, b.y + b.h + 2) - yS);
    }
    // amber marker at the maximum landing speed
    var yL = cy - (vl - kmh) * ppu;
    if (yL > b.y - 6 && yL < b.y + b.h + 6) {
      ctx.fillStyle = AMBER;
      ctx.fillRect(b.x, yL - 1, b.w, 2);
      ctx.beginPath();
      ctx.moveTo(b.x, yL - 6 * U); ctx.lineTo(b.x + 8 * U, yL); ctx.lineTo(b.x, yL + 6 * U);
      ctx.closePath();
      ctx.fill();
      var tw = 21 * U, th = 10 * U;
      ctx.fillRect(b.x, yL - th, tw, th);
      ctx.fillStyle = '#06101f';
      ctx.font = font(Math.max(7, Math.round(7.5 * U)), 800);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('LDG', b.x + tw / 2, yL - th / 2 + 0.5);
    }
    ctx.restore();
    var col = WHITE;
    if (kmh < vs + 12) col = (now % 400) < 240 ? RED : '#ffb3a6';
    else if (s.flaps && kmh > vl) col = AMBER;
    tapeReadout(b, String(Math.round(kmh)), -1, col, 'KM/H');
    frame(b, r);
  }

  function drawAlt(b, alt) {
    var range = 170, r = 7 * U;
    var ppu = drawTape(b, alt, range, 10, 50, 1);
    var cy = b.y + b.h / 2, yG = cy + alt * ppu;
    if (yG < b.y + b.h) {                       // the ground comes up from the bottom of the tape
      ctx.save();
      rrect(b.x, b.y, b.w, b.h, r);
      ctx.clip();
      ctx.fillStyle = 'rgba(176,117,44,.85)';
      ctx.fillRect(b.x, yG, b.w, b.y + b.h - yG);
      ctx.strokeStyle = 'rgba(5,11,22,.6)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (var xx = b.x - b.h; xx < b.x + b.w; xx += 7 * U) { ctx.moveTo(xx, b.y + b.h); ctx.lineTo(xx + b.h, b.y); }
      ctx.stroke();
      ctx.fillStyle = WELL;
      ctx.fillRect(b.x, b.y, b.w, Math.max(0, yG - b.y));
      ctx.fillStyle = AMBER;
      ctx.fillRect(b.x, yG - 1, b.w, 2);
      ctx.restore();
      drawTapeTicksOnly(b, alt, range, ppu);
    }
    tapeReadout(b, String(Math.round(alt)), 1, alt < 30 ? AMBER : WHITE, 'ALT M');
    frame(b, r);
  }
  // redraws the altitude scale above the ground block (only needed when the ground is in view)
  function drawTapeTicksOnly(b, value, range, ppu) {
    var cy = b.y + b.h / 2;
    ctx.save();
    rrect(b.x, b.y, b.w, Math.max(0, cy + value * ppu - b.y), 0);
    ctx.clip();
    ctx.strokeStyle = DIM; ctx.fillStyle = 'rgba(234,246,255,.82)';
    ctx.lineWidth = 1;
    ctx.font = font(Math.max(8, Math.round(10 * U)), 700);
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.beginPath();
    for (var v = 0; v <= value + range / 2; v += 10) {
      var yy = Math.round(cy - (v - value) * ppu) + 0.5;
      ctx.moveTo(b.x, yy); ctx.lineTo(b.x + (v % 50 === 0 ? 7 : 4) * U, yy);
      if (v % 50 === 0 && Math.abs(yy - cy) > 17 * U && yy > b.y + 17 * U) ctx.fillText(String(v), b.x + 10 * U, yy);
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawVS(b, vy, flaps) {
    var r = Math.min(6 * U, b.w / 2), cy = b.y + b.h / 2, cx = b.x + b.w / 2;
    well(b, r);
    var half = b.h / 2 - 5 * U, max = 16;
    ctx.strokeStyle = DIM;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (var m = -15; m <= 15; m += 5) {
      var ty = Math.round(cy - (m / max) * half) + 0.5, tw = m === 0 ? b.w : b.w * 0.45;
      ctx.moveTo(b.x + b.w - tw, ty); ctx.lineTo(b.x + b.w, ty);
    }
    ctx.stroke();
    var v = clamp(vy, -max, max), yy = cy - (v / max) * half;
    var hard = vy < -cfg('maxSink', 6);
    ctx.fillStyle = hard ? (flaps ? RED : AMBER) : v >= 0 ? GREEN : CYAN;
    var bw = Math.max(4, b.w * 0.46);
    ctx.fillRect(cx - bw / 2, Math.min(cy, yy), bw, Math.max(1.5, Math.abs(yy - cy)));
    ctx.beginPath();                              // needle head
    ctx.moveTo(b.x + 1, yy); ctx.lineTo(b.x + b.w - 1, yy - 4 * U); ctx.lineTo(b.x + b.w - 1, yy + 4 * U);
    ctx.closePath();
    ctx.fill();
    frame(b, r);
  }

  function drawEngine(cx, cy, rad, n1, alive, label, now) {
    var a0 = 140 * D2R, sweep = 260 * D2R, lw = Math.max(3, 5 * U);
    ctx.lineCap = 'round';
    ctx.lineWidth = lw;
    ctx.strokeStyle = alive ? FAINT : 'rgba(255,93,66,.3)';
    ctx.beginPath();
    ctx.arc(cx, cy, rad, a0, a0 + sweep);
    ctx.stroke();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (alive) {
      var hot = n1 > 0.86, col = hot ? AMBER : CYAN;
      if (n1 > 0.005) {
        ctx.strokeStyle = col;
        ctx.shadowColor = col; ctx.shadowBlur = 6 * U;
        ctx.beginPath();
        ctx.arc(cx, cy, rad, a0, a0 + sweep * clamp(n1, 0, 1));
        ctx.stroke();
        ctx.shadowBlur = 0;
      }
      // climb detent tick
      var ad = a0 + sweep * 0.7;
      ctx.lineCap = 'butt';
      ctx.strokeStyle = WHITE; ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ad) * (rad + lw * 0.9), cy + Math.sin(ad) * (rad + lw * 0.9));
      ctx.lineTo(cx + Math.cos(ad) * (rad - lw * 0.9), cy + Math.sin(ad) * (rad - lw * 0.9));
      ctx.stroke();
      ctx.fillStyle = col;
      ctx.font = font(Math.max(10, Math.round(14 * U)), 800);
      ctx.fillText(String(Math.round(n1 * 100)), cx, cy);
    } else {
      var k = rad * 0.5, on = (now % 700) < 450;
      ctx.strokeStyle = on ? RED : 'rgba(255,93,66,.45)';
      ctx.lineWidth = Math.max(2.5, 3.5 * U);
      ctx.beginPath();
      ctx.moveTo(cx - k, cy - k); ctx.lineTo(cx + k, cy + k);
      ctx.moveTo(cx + k, cy - k); ctx.lineTo(cx - k, cy + k);
      ctx.stroke();
    }
    ctx.lineCap = 'butt';
    ctx.fillStyle = alive ? DIM : RED;
    ctx.font = font(Math.max(7, Math.round(8 * U)), 800);
    ctx.fillText(alive ? label : 'FAIL', cx, cy + rad * 0.86);
  }
  function drawEngines(b, s, now) {
    well(b, 9 * U);
    var rad = Math.min(b.w * 0.36, b.h * 0.19), cx = b.x + b.w / 2;
    drawEngine(cx, b.y + b.h * 0.265, rad, n1L, s.engL !== false, 'ENG 1', now);
    drawEngine(cx, b.y + b.h * 0.755, rad, n1R, s.engR !== false, 'ENG 2', now);
    frame(b, 9 * U);
  }

  function lamp(x, y, w, h, text, on, col, offCol) {
    rrect(x, y, w, h, Math.min(4 * U + 1, h / 2));
    if (on) {
      ctx.fillStyle = col;
      ctx.shadowColor = col; ctx.shadowBlur = 7;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#06101f';
    } else {
      ctx.strokeStyle = 'rgba(234,246,255,.22)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = offCol || 'rgba(234,246,255,.36)';
    }
    ctx.font = font(Math.max(7, Math.round(Math.min(h * 0.62, 9 * U + 1))), 800);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, x + w / 2, y + h / 2 + 0.5);
  }

  // Bird radar fan (range only: the nearer the flock, the nearer the lit band) plus FLAPS / GEAR lamps.
  function drawSide(b, s, info, now) {
    well(b, 9 * U);
    var d = +info.birdsDist, near = d < BIRD_RANGE;
    var cx = b.x + b.w / 2, lampH = Math.round(15 * U), oy = b.y + b.h - lampH - 12 * U - 9 * U;
    var R = Math.min(b.w * 0.56, oy - b.y - 15 * U);
    var a0 = -152 * D2R, a1 = -28 * D2R;
    var band = near ? Math.min(3, Math.floor(d / (BIRD_RANGE / 4))) : -1;
    var hot = near && d < BIRD_RANGE * 0.45, col = hot ? RED : AMBER;
    var blink = hot ? (now % 360) < 220 : true;
    ctx.lineCap = 'round';
    for (var i = 0; i < 4; i++) {
      var rr = R * (0.34 + 0.22 * i), lit = i === band;
      ctx.strokeStyle = lit ? (blink ? col : 'rgba(255,93,66,.4)') : near && i > band ? 'rgba(242,177,52,.26)' : 'rgba(95,227,255,.22)';
      ctx.lineWidth = (lit ? 4.5 : 2) * U;
      if (lit) { ctx.shadowColor = col; ctx.shadowBlur = 8 * U; }
      ctx.beginPath();
      ctx.arc(cx, oy, rr, a0, a1);
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
    // sweeping scan line
    var sw = a0 + (a1 - a0) * (0.5 + 0.5 * Math.sin(now / 520));
    ctx.strokeStyle = near ? 'rgba(242,177,52,.5)' : 'rgba(95,227,255,.4)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(cx, oy); ctx.lineTo(cx + Math.cos(sw) * R, oy + Math.sin(sw) * R);
    ctx.stroke();
    ctx.lineCap = 'butt';
    // own aircraft
    ctx.fillStyle = WHITE;
    ctx.beginPath();
    ctx.moveTo(cx, oy - 7 * U); ctx.lineTo(cx + 2 * U, oy - 1 * U); ctx.lineTo(cx + 8 * U, oy + 2 * U);
    ctx.lineTo(cx + 2 * U, oy + 2 * U); ctx.lineTo(cx + 3 * U, oy + 6 * U); ctx.lineTo(cx - 3 * U, oy + 6 * U);
    ctx.lineTo(cx - 2 * U, oy + 2 * U); ctx.lineTo(cx - 8 * U, oy + 2 * U); ctx.lineTo(cx - 2 * U, oy - 1 * U);
    ctx.closePath();
    ctx.fill();
    // caption
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = font(Math.max(8, Math.round(9.5 * U)), 800);
    var honk = near && info.hornReady && d < cfg('hornRadius', 260);
    if (honk && (now % 600) < 380) { ctx.fillStyle = AMBER; ctx.fillText('HONK!', cx, b.y + 9 * U); }
    else if (near) { ctx.fillStyle = col; ctx.fillText('BIRDS ' + Math.round(d / 10) * 10 + ' M', cx, b.y + 9 * U); }
    else { ctx.fillStyle = DIM; ctx.fillText('BIRDS CLEAR', cx, b.y + 9 * U); }
    // flaps and gear
    var lw = (b.w - 6 * U * 2 - 4 * U) / 2, ly = b.y + b.h - lampH - 6 * U;
    lamp(b.x + 6 * U, ly, lw, lampH, 'FLAPS', !!s.flaps, GREEN);
    lamp(b.x + 6 * U + lw + 4 * U, ly, lw, lampH, 'GEAR', !!(s.flaps || s.onGround), GREEN);
    frame(b, 9 * U);
  }

  // Compact mode: one slim row of lamps under the tapes instead of the engine and radar blocks.
  function drawStrip(b, s, info, now) {
    var d = +info.birdsDist, near = d < BIRD_RANGE, hot = near && d < BIRD_RANGE * 0.45;
    var gap = 4, n = 5, w = (b.w - gap * (n - 1)) / n, x = b.x, blink = (now % 500) < 320;
    var eL = s.engL !== false, eR = s.engR !== false;
    lamp(x, b.y, w, b.h, eL ? 'E1 ' + Math.round(n1L * 100) : 'E1 X', !eL ? blink : n1L > 0.86, !eL ? RED : AMBER, eL ? CYAN : RED); x += w + gap;
    if (eL && n1L <= 0.86) miniBar(x - w - gap, b.y, w, b.h, n1L);
    lamp(x, b.y, w, b.h, eR ? 'E2 ' + Math.round(n1R * 100) : 'E2 X', !eR ? blink : n1R > 0.86, !eR ? RED : AMBER, eR ? CYAN : RED); x += w + gap;
    if (eR && n1R <= 0.86) miniBar(x - w - gap, b.y, w, b.h, n1R);
    lamp(x, b.y, w, b.h, near ? Math.round(d / 10) * 10 + ' M' : 'BIRDS', near && (!hot || (now % 360) < 220), hot ? RED : AMBER); x += w + gap;
    lamp(x, b.y, w, b.h, 'FLAPS', !!s.flaps, GREEN); x += w + gap;
    lamp(x, b.y, w, b.h, 'GEAR', !!(s.flaps || s.onGround), GREEN);
  }
  function miniBar(x, y, w, h, v) {
    ctx.fillStyle = CYAN;
    ctx.fillRect(x + 4, y + h - 3, (w - 8) * clamp(v, 0, 1), 1.5);
  }

  // ---- public API --------------------------------------------------------------------------
  var Instruments = {
    rect: null,       // {left, bottom, width, height, compact} of the panel in CSS px after layout (null when hidden)

    init: function (container) {
      if (built) return;
      host = container || document.body;
      var style = document.createElement('style');
      style.textContent = CSS;
      host.appendChild(style);
      root = document.createElement('div');
      root.className = 'bsn-root';
      probe = document.createElement('div');
      probe.className = 'bsn-probe';
      root.appendChild(probe);
      panel = document.createElement('div');
      panel.className = 'bsn-panel';
      canvas = document.createElement('canvas');
      panel.appendChild(canvas);
      root.appendChild(panel);
      host.appendChild(root);
      ctx = canvas.getContext('2d');
      if (!ctx) return;
      built = true;
      if (!visible) root.style.display = 'none';
      layout();
      window.addEventListener('resize', layout);
      window.addEventListener('orientationchange', function () { setTimeout(layout, 250); });
    },

    update: function (s, info) {
      if (!built || !visible || !s) return;
      if (window.innerWidth !== lastW || window.innerHeight !== lastH) layout();
      if (hidden) return;
      info = info || {};
      var now = (window.performance && performance.now) ? performance.now() : Date.now();
      var dt = lastT ? clamp((now - lastT) / 1000, 0, 0.1) : 0.016;
      lastT = now;
      // engines spool towards the lever position
      var thr = clamp(+s.throttle || 0, 0, 1), k = Math.min(1, dt * 2.6);
      n1L += ((s.engL !== false ? thr : 0) - n1L) * k;
      n1R += ((s.engR !== false ? thr : 0) - n1R) * k;

      // master caution: amber frame for a warning, red for a stall or a dead engine
      var cls = (+s.stall || 0) > 0.05 || s.engL === false || s.engR === false ? 'bsn-alert' : info.warn ? 'bsn-warn' : '';
      if (cls !== warnCls) { warnCls = cls; panel.className = 'bsn-panel' + (cls ? ' ' + cls : ''); }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, PW, PH);
      var alt = Math.max(0, +info.alt || 0);
      if (L.eng) drawEngines(L.eng, s, now);
      drawSpeed(L.spd, s, now);
      drawAttitude(L.att, s, now);
      drawAlt(L.alt, alt);
      drawVS(L.vs, +s.vy || 0, !!s.flaps);
      if (L.side) drawSide(L.side, s, info, now);
      if (L.strip) drawStrip(L.strip, s, info, now);
    },

    setVisible: function (on) {
      visible = !!on;
      if (!built) return;
      root.style.display = visible ? '' : 'none';
      if (visible) { lastT = 0; layout(); }
    }
  };

  BS.Instruments = Instruments;
})();
