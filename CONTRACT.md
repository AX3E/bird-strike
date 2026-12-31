# Bird Strike: module contract for parallel work

Plain ES5-style scripts on window.BS, three.js r128 global THREE, no bundler, no assets: everything is built in code.
Metres, seconds, radians. Course runs towards -z; yaw 0 faces -z; +x is right. Must run at 60 fps on an iPad and a mid-range
phone: merge geometry, no per-frame allocation in hot loops. Match the bright low-poly look and the comment style of the existing files.
Touch first (pointer events, 44px+ targets, safe-area insets, phone portrait and landscape, iPad). Australian spelling in player text.
A finished module must not throw if another module is missing (stubs exist until the owners finish).

File ownership. Edit only your own files. If you need a change elsewhere, put it in your final message.
- BIRDS: js/birds.js, js/birdui.js
- OBSTACLES: js/obstacles.js, js/autopilot.js
- NET: js/net.js, js/main.js, index.html
- Nobody: config, world, plane, input, audio, instruments, atmos, cover.

## BS.Birds (BIRDS owns). Existing API stays unchanged: init reset update(dt,t,s,active)->hits horn nearest flocks
Flock index i has species i % 3: 0 magpie (menu calls it "Seagulls"; keep the index), 1 galah, 2 pelican.
- setPlayers(list): flock indices steered by people, [] = none. setPlayer(i): setPlayers(i < 0 ? [] : [i]).
- playerInputs: object keyed by flock index, each { x, y, dive, ability, go, pickX, pickY }. x/y are -1..1 steering (y>0 climbs; BirdUI applies the pull or push stick setting).
  dive/ability/go are true on the frame pressed; update() consumes and clears them. pickX/pickY -1..1 choose the ambush spot.
- playerInput: the entry of the first player flock (null if none). main.js copies BS.BirdUI.get() onto it each frame.
- players: object keyed by flock index of live info: { index, species, phase: 'pick'|'fly'|'dive'|'down', timer, x,y,z, dx,dy,dz,
  speed, birds, birdsMax, fury 0..1, abilityT, jam } ; player = first one or null. main.js reads player.jam > 0 = pilot defences stunned.
  jam and abilities must work for ANY player flock: also expose jamT (max over players) as BS.Birds.jamT.
- Player flocks: cruise slower than the plane but boost faster than it (so they can chase from behind), ambush from ahead, a miss or strike means re-forming ahead after a short wait.
- hits: the event for a player flock also has player: true. With several players it also has flock (as now).
- takeEvent(): returns 'near' once per near miss by a player flock (else null). takeEvents(): drains [{type:'near', flock}] (use one or the other).
- threats(s): [{ ahead, side, dist, diving, y }] for airborne approaching flocks (metres along / right of the plane heading, y world).
- snapshot(): small JSON-safe array for the network, all flocks: state, position, direction, bird count, player info needed by a remote HUD.
  Whole numbers or 1-2 decimals; all five flocks under 900 bytes of JSON.
- applySnapshot(snap, dt): on a remote device: no simulation, eases flocks towards the snapshot (with dead reckoning), poses and draws them,
  shows feather bursts when a flock changes to 'hit', and fills players for the HUD. Called every frame with the latest snapshot (same object repeats).

## BS.BirdUI (BIRDS owns): the flock player's screen, used by main.js already (read birdMode() uses there)
init(el) setVisible(on) reset() cameraSnap() get() -> same fields as playerInputs entries;
camera(camera, planeState, dt): chase view of the player's flock with the plane always findable (marker / edge arrow);
update(dt, { player, plane, planeHull, planeHullMax, score, progress, cover, species }).
Ambush map (drag to pick, then GO), thumb steering, DIVE button, ability button filled by fury. Keyboard: arrows, Space dive, E ability, Enter go.
Abilities by species: 0 magpie frenzy (short burst of speed and tighter turning), 1 galah screech (jams the pilot's roll/shield briefly),
2 pelican heavy hit (next strike is worse: hits.heavy = true on the event). Keep them short and fair.

## BS.Rings (js/rings.js): deal(seed) moves the rings before each flight. Same seed, same places
Co-op uses BS.Net.matchSeed (room code + flight number), so nothing is sent. Placement uses BS.Obstacles.room, which must never depend on the clock.
World.rings keeps its order (first met first). At most 23 rings: they travel as bits.

## BS.Obstacles (OBSTACLES owns): hooks are already in main.js
init(scene) reset() update(dt, t)  list: read-only array of { kind, x, y, z, r } for tests
check(px, py, pz, s) -> null | { hit: true, why: 'You flew into a wind turbine.' } | { near: true } ; swept from previous position to s.
near fires at most once per obstacle per flight. Reuse one result object.
Moving obstacles must be a pure function of the t passed to update(), via BS.Obstacles.clock (seconds, settable), so devices can be kept in step.

## BS.Net (NET owns): co-op test over the claude.ai page capability `room`
See /home/user/tools/room.md. Pilot device is authoritative. Birds send input, the pilot sends plane, flocks, scores.
