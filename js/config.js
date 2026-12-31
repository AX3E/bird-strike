// Bird Strike concept: shared namespace and every tuning dial in one place.
window.BS = window.BS || {};
BS.CFG = {
  relay: 'wss://bird-relay.ashtonb911.workers.dev',   // passes co-op messages on; source in relay/
  webLink: 'https://ax3e.github.io/bird-strike/',   // where anyone can join friends without Claude
  // flight
  gravity: 9.81, thrust: 9, dragK: 0.00112, flapDragMul: 1.6,
  cruise: 75, stallSpeed: 34, stallSpeedFlaps: 28,
  rollRate: 1.3, pitchRate: 0.7, maxPitch: 0.7,
  autoLevel: 0.7, turnBoost: 1.5, response: 5, stickSnap: 0.5, pathFollow: 3.2, rollSpin: 8.5, overBankRate: 0.8,
  start: { x: 0, y: 95, z: 250, speed: 70, throttle: 0.7 },
  // birds
  flockCount: 5, flockSize: 11, birdSpeed: 30, diveSpeed: 44, diveRange: 240,
  hitRadius: 7, respawn: 12, spawnAhead: 620, safeStart: 8,
  hornRadius: 260, hornCooldown: 10,
  // landing
  maxSink: 8, smoothSink: 3.5, maxLandSpeed: 78, idleAgility: 0.25, wheelHeight: 2.2,
  // scoring
  // health points a bird hit costs, by flock (seagulls, galahs, pelicans); heavy = a pelican's heavy hit
  birdDamage: [2, 1, 3], heavyDamage: 5,
  score: { ring: 10, bridge: 20, landing: 50, smooth: 25, system: 10 }
};

// Three planes: smaller is faster and more agile but takes fewer bird strikes.
// The chosen plane's numbers are copied over the matching BS.CFG dials before each flight.
BS.PLANES = [
  { name: 'Sprinter', blurb: 'Single-aisle twin: fast and nimble, but fragile', hull: 8, bars: [3, 3, 1],
    thrust: 11.5, dragK: 0.00105, cruise: 85, rollRate: 1.6, pitchRate: 0.82,
    stallSpeed: 37, stallSpeedFlaps: 31, maxLandSpeed: 84, rotate: 52, hitRadius: 6 },
  { name: 'Voyager', blurb: 'Long-haul wide-body twin: the all-rounder', hull: 12, bars: [2, 2, 2],
    thrust: 9, dragK: 0.00112, cruise: 75, rollRate: 1.3, pitchRate: 0.7,
    stallSpeed: 34, stallSpeedFlaps: 28, maxLandSpeed: 78, rotate: 48, hitRadius: 7 },
  { name: 'Titan', blurb: 'Double-deck four-engine giant: slow, but tough', hull: 18, bars: [1, 1, 3],
    thrust: 7.4, dragK: 0.00118, cruise: 68, rollRate: 1.02, pitchRate: 0.57,
    stallSpeed: 31, stallSpeedFlaps: 26, maxLandSpeed: 72, rotate: 45, hitRadius: 9 }
];
