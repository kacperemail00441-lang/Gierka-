/* Low-Poly Highway 3D - game logic: state machine, player, traffic, coins, cameras, UI wiring. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rand = (a, b) => a + Math.random() * (b - a);
  const lerp = (a, b, t) => a + (b - a) * t;

  // ---------------- save data & settings ----------------
  const DEFAULT_SAVE = {
    coins: 0, best: 0, owned: ['car'], car: 'car', colors: {}, up: {}, wheel: {},
    s: { master: 0.8, music: 0.4, sfx: 0.8, engine: true, quality: 'high', shake: true, fps: false, time: 'cycle', cycle: 180, weather: 'auto', unit: 'kmh', steer: 1, traffic: 1, cam: 0, guide: 'cockpit', tires: 'grip' },
  };
  let save = JSON.parse(JSON.stringify(DEFAULT_SAVE));
  try { const raw = JSON.parse(localStorage.getItem('lph3d') || 'null'); if (raw) { save = Object.assign(save, raw); save.s = Object.assign({}, DEFAULT_SAVE.s, raw.s || {}); } } catch (e) { /* ignore */ }
  const persist = () => { try { localStorage.setItem('lph3d', JSON.stringify(save)); } catch (e) { /* ignore */ } if (typeof Account !== 'undefined') Account.dirty(); };
  if (matchMedia('(pointer: coarse)').matches && !localStorage.getItem('lph3d')) save.s.quality = 'medium';

  const SWATCHES = [0x3b82f6, 0xef4444, 0x22c55e, 0xf59e0b, 0xa855f7, 0xe5e7eb, 0x14b8a6, 0x1f2937];
  const FIXED_COLOR = { taxi: true, police: true };
  const TRAFFIC_COLORS = [0xef4444, 0x22c55e, 0xf59e0b, 0xa855f7, 0x14b8a6, 0xe5e7eb, 0xfb7185, 0x60a5fa, 0x84cc16, 0x9ca3af];
  const BUS_COLORS = [0xf5b82e, 0x2f80ed, 0xe5484d];
  const TRUCK_COLORS = [0x22c55e, 0xe5e7eb, 0x3b82f6, 0xef4444, 0xf59e0b];

  // ---------------- engine setup ----------------
  const canvas = $('gl');
  World.init(canvas);
  const { scene, camera, env } = World;
  const LANES = World.LANES, laneX = World.laneX;
  World.listeners.thunder = () => Sound.fx.thunder();
  Cockpit.init(scene); FX.init(scene);

  const pool = {};
  function acquire(type, color, opt) {
    const key = type + '|' + color + (opt && (opt.wheel || opt.rim !== undefined) ? '|' + (opt.wheel || '') + '|' + (opt.rim === undefined ? '' : opt.rim) : ''); const arr = pool[key] || (pool[key] = []);
    let g = arr.pop(); if (!g) { g = Vehicles.create(type, color, opt); g.userData.key = key; }
    g.visible = true; scene.add(g); return g;
  }
  function release(g) { g.children.filter(k => k.material === markerMat).forEach(k => g.remove(k)); if (g.userData.dmg) { g.userData.dmg.forEach(f => f()); g.userData.dmg = null; } scene.remove(g); (pool[g.userData.key] || (pool[g.userData.key] = [])).push(g); }

  // ---------------- state ----------------
  let state = 'menu';            // menu | garage | play | pause | crash | over
  let backTo = 'menu';
  let time = 0, runT = 0, runDist = 0, bonus = 0, runCoins = 0, combo = 0, comboT = 0, shake = 0, crashT = 0;
  let speed = 14, px = laneX(1), vx = 0, yaw = 0, spin = 0, camMode = 0;
  let psi = 0, steerSm = 0, rollS = 0, prevVx = 0, latAcc = 0, camYaw = 0, headX = 0, headLook = 0;   // heading, smoothed steering, camera smoothing
  let cars = [], coins = [], debris = [], spawnAcc = 0, spawnGap = 50, coinAcc = 0, braking = false;
  const keys = { left: false, right: false, up: false, down: false, hand: false };
  let slip = 0, hbT = 0, smokeAcc = 0, hbS = 0;
  // crash replay: ring buffer of the last few seconds
  let rec = [], recT = 0, replayT = 0, replayDone = false, crashInfo = null, crashSmoke = 0;
  let player = null, playerDef = Vehicles.PLAYER_CARS[0], garageIdx = 0;
  const GEAR_UP = [12, 20.5, 29.5, 40.5, 52.5], GEAR_TOP = [13.5, 22.5, 32, 44, 57, 74];
  let gear = 2, shiftCd = 0, rpmS = 1200;
  const CAM_NAMES = ['Chase camera', 'High camera', 'Cockpit view', 'Hood camera'];
  function gearForSpeed(v) { let g = 1; while (g < 6 && v > GEAR_UP[g - 1]) g++; return g; }
  function updateGear(dt) {
    shiftCd = Math.max(0, shiftCd - dt);
    if (shiftCd === 0) {
      let g = gear;
      if (g < 6 && speed > GEAR_UP[g - 1]) g++; else if (g > 1 && speed < GEAR_UP[g - 2] - 3.5) g--;
      if (g !== gear) { Cockpit.shift(gear, g); gear = g; shiftCd = 1.0; }
    }
    const target = 1100 + clamp(speed / GEAR_TOP[gear - 1], 0, 1.05) * 6200;
    rpmS += (target - rpmS) * Math.min(1, dt * (shiftCd > 0.65 ? 3.5 : 9));
  }
  const headlight = new THREE.SpotLight(0xfff0cc, 0, 70, 0.7, 0.55, 1); let god = false; scene.add(headlight, headlight.target);

  const score = () => Math.floor(runDist / 10) + bonus;
  const colorOf = id => save.colors[id] ?? SWATCHES[0];
  // upgrades (levels 0-3) and wheel choices are stored per car
  const UPS = [['engine', 'Engine', [120, 260, 450], 'More top speed and acceleration'], ['tires', 'Tires', [100, 220, 380], 'More grip in corners, rain and snow'], ['handling', 'Handling', [100, 220, 380], 'Quicker, more precise steering']];
  const upLvl = (id, k) => Math.max(0, Math.min(3, ((save.up[id] || {})[k]) | 0));
  const buildOpt = id => { const w = save.wheel[id] || {}; return { wheel: w.style, rim: w.rim }; };
  const pStat = { max: 52, acc: 1, grip: 1, steer: 1 };
  function recalcStats(def) {
    const e = upLvl(def.id, 'engine'), t = upLvl(def.id, 'tires'), h = upLvl(def.id, 'handling');
    pStat.max = def.max * (1 + 0.045 * e); pStat.acc = 1 + 0.1 * e; pStat.grip = 1 + 0.06 * t; pStat.steer = 1 + 0.07 * h;
  }

  function setPlayer(id) {
    const def = Vehicles.PLAYER_CARS.find(c => c.id === id) || Vehicles.PLAYER_CARS[0];
    if (player) release(player);
    playerDef = def; player = acquire(def.id, FIXED_COLOR[def.id] ? 0 : colorOf(def.id), buildOpt(def.id)); recalcStats(def);
    Cockpit.setCar(def.id);
    Cockpit.setAccent(def.id === 'taxi' ? 0xf5c518 : def.id === 'police' ? 0x1b2a4a : colorOf(def.id));
  }

  // ---------------- traffic ----------------
  function laneFree(lane, z, len, ignore, pad = 26) {
    return !cars.some(c => c !== ignore && (c.lane === lane || c.toLane === lane) && Math.abs(c.z - z) < (c.len + len) / 2 + pad);
  }
  // traffic mix (weights); heavy vehicles stay in the right-hand lanes, emergency vehicles in the fast lanes
  const MIX = [['car', 18], ['hatch', 12], ['wagon', 6], ['suv', 12], ['ptruck', 6], ['van', 6], ['taxi', 6], ['sports', 2], ['truck', 5], ['tanker', 2], ['container', 3], ['bus', 6], ['police', 4], ['ambulance', 2]];
  const MIX_SUM = MIX.reduce((a, m) => a + m[1], 0);
  const isHeavy = t => t === 'truck' || t === 'bus' || t === 'tanker' || t === 'container';
  const pickType = () => { let r = Math.random() * MIX_SUM; for (const m of MIX) { r -= m[1]; if (r <= 0) return m[0]; } return 'car'; };
  const colorFor = t => isHeavy(t) ? (t === 'bus' ? BUS_COLORS : TRUCK_COLORS)[Math.floor(Math.random() * (t === 'bus' ? BUS_COLORS : TRUCK_COLORS).length)] : (t === 'taxi' || t === 'police' || t === 'ambulance') ? 0 : TRAFFIC_COLORS[Math.floor(Math.random() * TRAFFIC_COLORS.length)];
  function spawnCar(zOver) {
    const type = pickType();
    const z = zOver !== undefined ? zOver : -(300 + rand(0, 40));
    const lanes = [0, 1, 2, 3].sort(() => Math.random() - 0.5);
    for (const lane of lanes) {
      if (isHeavy(type) && lane < 2) continue;
      if ((type === 'ambulance' || type === 'police') && lane > 1) continue;
      const len = Vehicles.LEN[type];
      if (!laneFree(lane, z, len, null, 30)) continue;
      let occupied = 0; for (let l = 0; l < LANES; l++) if (l !== lane && cars.some(c => c.lane === l && Math.abs(c.z - z) < 70)) occupied++;
      if (occupied > LANES - 2) continue;
      let base = 15 + (LANES - 1 - lane) * 2.6 + rand(0, 3);
      if (type === 'truck' || type === 'tanker' || type === 'container') base = rand(13, 16); if (type === 'bus') base = rand(14, 17); if (type === 'van') base += 1; if (type === 'sports') base += 5; if (type === 'ambulance' || type === 'police') base = rand(31, 36);
      const mesh = acquire(type, colorFor(type));
      const c = { type, mesh, lane, x: laneX(lane), z, len: mesh.userData.len, wid: mesh.userData.wid, base, speed: base, nm: false, chT: rand(4, 10), st: 'idle', toLane: null, sig: 0, t: 0, dur: 3, fromX: 0, dir: 0, latV: 0 };
      mesh.position.set(c.x, 0, z); mesh.rotation.set(0, 0, 0); if (mesh.userData.ind) { mesh.userData.ind.L.emissiveIntensity = 0.05; mesh.userData.ind.R.emissiveIntensity = 0.05; } cars.push(c);
      return;
    }
  }
  // Lane change: idle -> signal (blinker, car keeps going straight) -> change (slow smooth blend) -> idle
  function laneOk(c, t) {
    if (t < 0 || t >= LANES || c.type === 'ambulance' || c.type === 'police') return false;
    if (Math.abs(c.z) < 26 && Math.abs(px - laneX(t)) < World.LANE_W * 1.15) return false;   // never cut off the player
    return laneFree(t, c.z, c.len, c, 14);
  }
  function laneChange(c, dt) {
    if (c.st === 'idle') {
      c.chT -= dt;
      if (c.speed < c.base - 0.5 && c.chT > 1.2) c.chT = 1.2;          // stuck behind a slower car: try to overtake soon
      if (c.chT <= 0) {
        c.chT = rand(6, 12);
        if (Math.random() < 0.5) {
          const t = c.lane + (Math.random() < 0.5 ? -1 : 1);
          if (laneOk(c, t)) { c.st = 'signal'; c.toLane = t; c.sig = rand(1.5, 2.1); c.dir = Math.sign(laneX(t) - laneX(c.lane)); }
        }
      }
    } else if (c.st === 'signal') {
      c.sig -= dt;
      if (c.sig <= 0) {
        if (laneOk(c, c.toLane)) { c.st = 'change'; c.t = 0; c.dur = rand(2.6, 3.4); c.fromX = c.x; }
        else { c.st = 'idle'; c.toLane = null; c.dir = 0; }
      }
    } else {
      c.t += dt; const p = clamp(c.t / c.dur, 0, 1), e = p * p * (3 - 2 * p);
      const nx = lerp(c.fromX, laneX(c.toLane), e); c.latV = dt > 0 ? (nx - c.x) / dt : 0; c.x = nx;
      if (p >= 1) { c.lane = c.toLane; c.toLane = null; c.st = 'idle'; c.dir = 0; c.latV = 0; c.chT = rand(6, 12); }
    }
  }
  function updateTraffic(dt) {
    cars.sort((a, b) => a.z - b.z);                          // ahead (more negative) first
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i]; c.speed = c.base;
      for (let j = i - 1; j >= 0; j--) {
        const a = cars[j];
        if (Math.abs(a.x - c.x) < 2) { if (c.z - a.z - (c.len + a.len) / 2 < 16) c.speed = Math.min(c.speed, a.speed); break; }
      }
      if (c.z > 0 && Math.abs(c.x - px) < 2.2 && c.z - (c.len + 4.4) / 2 < 22) c.speed = Math.min(c.speed, Math.max(speed, 8));   // tailgate instead of ploughing into you
      laneChange(c, dt);
      c.z += (speed - c.speed) * dt;
      const m = c.mesh; m.position.set(c.x, 0, c.z); m.rotation.y = -clamp(Math.atan2(c.latV, Math.max(8, c.speed)), -0.2, 0.2);
      const ind = m.userData.ind;
      if (ind && c.z > -220) { const on = (c.st === 'signal' || c.st === 'change') && Math.floor(time * 3) % 2 === 0; ind.L.emissiveIntensity = on && c.dir < 0 ? 3 : 0.05; ind.R.emissiveIntensity = on && c.dir > 0 ? 3 : 0.05; }
    }
    for (let i = cars.length - 1; i >= 0; i--) { const c = cars[i]; if (c.z > 30 || c.z < -480) { release(c.mesh); cars.splice(i, 1); } }
    if (state === 'play' || state === 'crash') {
      spawnAcc += speed * dt;
      if (spawnAcc >= spawnGap) { spawnAcc = 0; spawnGap = rand(32, 62) / (save.s.traffic * (1 + Math.min(0.7, runDist / 12000))); spawnCar(); }
    }
  }

  // ---------------- oncoming traffic (opposite carriageway, scenery only - separated by the median barrier) ----------------
  let oppo = [], oppAcc = 0, oppGap = 60;
  const OPP_SPEED = [29, 25, 21];                 // lane 0 (next to the median) is the fast lane
  function spawnOpp(zOver) {
    const lane = Math.floor(rand(0, World.OPP_LANES)), r = Math.random();
    let type = pickType(); if (type === 'ambulance') type = 'car';
    if (isHeavy(type) && lane === 0) type = 'suv';
    const z = zOver !== undefined ? zOver : -(340 + rand(0, 60));
    if (oppo.some(c => c.lane === lane && Math.abs(c.z - z) < 48)) return;
    const mesh = acquire(type, colorFor(type)); mesh.rotation.set(0, Math.PI, 0);
    oppo.push({ mesh, lane, type, x: World.oppX(lane), z, speed: OPP_SPEED[lane] });
    mesh.position.set(World.oppX(lane), 0, z);
  }
  function updateOppo(dt) {
    for (const c of oppo) {
      c.z += (speed + c.speed) * dt; c.mesh.position.z = c.z;
      if (c.z > -190 && c.z < 30) { const ud = c.mesh.userData; if (ud.lights) ud.lights[0].emissiveIntensity = 0.35 + env.night * 1.8; if (ud.beams) ud.beams[0].opacity = env.night * 0.06 + env.fog * 0.02; if (ud.flash) flash(ud); }
    }
    for (let i = oppo.length - 1; i >= 0; i--) if (oppo[i].z > 40) { release(oppo[i].mesh); oppo.splice(i, 1); }
    if (state === 'play' || state === 'crash' || state === 'menu') {
      oppAcc += (speed + 25) * dt;
      if (oppAcc >= oppGap) { oppAcc = 0; oppGap = rand(60, 130) / save.s.traffic; spawnOpp(); }
    }
  }

  // ---------------- coins ----------------
  const coinGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.14, 10); coinGeo.rotateX(Math.PI / 2);
  const coinMat = new THREE.MeshStandardMaterial({ color: 0xffd23f, emissive: 0xffa800, emissiveIntensity: 0.6, flatShading: true, metalness: 0.6, roughness: 0.35 });
  for (let i = 0; i < 48; i++) { const m = new THREE.Mesh(coinGeo, coinMat); m.visible = false; scene.add(m); coins.push({ m, x: 0, z: 0, on: false, ph: 0 }); }
  function addCoin(x, z) { const c = coins.find(k => !k.on); if (!c) return; c.on = true; c.x = x; c.z = z; c.ph = Math.random() * 6; c.m.visible = true; c.m.position.set(x, 1.1, z); }
  function spawnCoins() {
    const z0 = -(290 + rand(0, 40)), lane = Math.floor(rand(0, LANES)), n = 4 + Math.floor(rand(0, 5)), pat = Math.random();
    if (pat < 0.55) for (let i = 0; i < n; i++) addCoin(laneX(lane), z0 - i * 5);
    else if (pat < 0.85) { let l = lane; for (let i = 0; i < n + 2; i++) { if (i % 3 === 0 && i) l = clamp(l + (Math.random() < 0.5 ? -1 : 1), 0, LANES - 1); addCoin(laneX(l), z0 - i * 5); } }
    else for (let i = 0; i < 4; i++) for (let l = 0; l < LANES; l += 3) addCoin(laneX(l) + (l === 0 ? 0 : 0), z0 - i * 6);
  }
  function updateCoins(dt) {
    if (state === 'play' || state === 'crash') { coinAcc += speed * dt; if (coinAcc > 200) { coinAcc = rand(0, 80); spawnCoins(); } }
    for (const c of coins) {
      if (!c.on) continue;
      c.z += speed * dt; c.ph += dt * 3.2;
      c.m.position.set(c.x, 1.1 + Math.sin(c.ph) * 0.12, c.z); c.m.rotation.y = c.ph;
      if (state === 'play' && Math.abs(c.z) < 2.2 && Math.abs(c.x - px) < 1.6) {
        c.on = false; c.m.visible = false; runCoins++; save.coins++; Sound.fx.coin(); pop('+1', 'gold', true); updateWallet();
      } else if (c.z > 20) { c.on = false; c.m.visible = false; }
    }
  }

  // ---------------- debris / sparks ----------------
  const debGeo = new THREE.BoxGeometry(0.28, 0.18, 0.34);
  for (let i = 0; i < 40; i++) { const m = new THREE.Mesh(debGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, flatShading: true })); m.visible = false; scene.add(m); debris.push({ m, v: new THREE.Vector3(), life: 0, spin: new THREE.Vector3() }); }
  function burst(x, y, z, color, n, power = 8) {
    for (let i = 0; i < n; i++) {
      const d = debris.find(k => k.life <= 0); if (!d) return;
      d.life = rand(0.6, 1.4); d.m.visible = true; d.m.position.set(x, y, z); d.m.material.color.setHex(color); d.m.material.emissive.setHex(color === 0xffb030 ? 0xff7a00 : 0x000000);
      d.v.set(rand(-1, 1) * power, rand(2, power), rand(-1, 1) * power - speed * 0.2); d.spin.set(rand(-9, 9), rand(-9, 9), rand(-9, 9)); d.m.scale.setScalar(color === 0xffb030 ? 0.35 : rand(0.7, 1.6));
    }
  }
  function updateDebris(dt) {
    for (const d of debris) {
      if (d.life <= 0) continue; d.life -= dt;
      d.v.y -= 22 * dt; d.m.position.addScaledVector(d.v, dt); d.m.position.z += speed * dt;
      if (d.m.position.y < 0.1) { d.m.position.y = 0.1; d.v.y *= -0.35; d.v.x *= 0.7; }
      d.m.rotation.x += d.spin.x * dt; d.m.rotation.y += d.spin.y * dt;
      if (d.life <= 0) d.m.visible = false;
    }
  }

  // ---------------- police pursuit (normal cars) / speeder hunt (Interceptor) ----------------
  const PUR_DUR = 30;
  let pur = null, purCd = 35, spd = null, spdCd = 14, overReason = '';
  const markerGeo = new THREE.ConeGeometry(0.45, 0.9, 4); markerGeo.rotateX(Math.PI);
  const markerMat = new THREE.MeshStandardMaterial({ color: 0xff3b3b, emissive: 0xff1a1a, emissiveIntensity: 1.2, flatShading: true });
  function hidePursuitUI() { $('pursuit').classList.add('hidden'); $('sirenFx').style.opacity = 0; Sound.siren(0); }
  function endChase() {
    if (pur) { release(pur.mesh); pur = null; }
    if (spd) { if (spd.c.mesh && spd.marker) spd.c.mesh.remove(spd.marker); spd.c.speeder = false; spd = null; }
    purCd = rand(25, 45); spdCd = 12; hidePursuitUI();
  }
  function bust() { overReason = 'busted'; state = 'crash'; crashT = 0; crashInfo = null; shake = 0.5; spin = 0; vx = 0; pur.busted = true; Sound.fx.busted(); pop('BUSTED!', 'bad'); $('touch').classList.add('hidden'); }
  function reward(pts, coins, msg) { bonus += pts; runCoins += coins; save.coins += coins; updateWallet(); Sound.fx.escape(); pop(`${msg}  +${pts}${coins ? '  +' + coins + '●' : ''}`, 'gold'); }
  function updateChase(dt) {
    const pu = $('pursuit');
    if (state === 'crash' && pur && pur.busted) { pur.gap = Math.max(3.5, pur.gap - 8 * dt); pur.mesh.position.set(pur.x, 0, pur.gap); if (pur.mesh.userData.flash) flash(pur.mesh.userData); return; }
    if (state !== 'play') { if (state !== 'crash' && state !== 'replay') { Sound.siren(0); } return; }
    // --- pursuit: a cop appears behind you; hold your lead for 30 s ---
    if (playerDef.id !== 'police') {
      if (!pur) { purCd -= dt; if (purCd <= 0 && runT > 20 && speed > 24) { const m = acquire('police', 0); m.rotation.set(0, 0, 0); pur = { mesh: m, gap: 80, t: 0, x: px }; m.position.set(px, 0, pur.gap); pop('🚨 POLICE PURSUIT!', 'bad'); } }
      else {
        pur.t += dt; const vc = 30 + Math.min(15, pur.t * 0.5) + Math.sin(pur.t * 1.7) * 1.4;
        pur.gap = Math.min(160, pur.gap + (speed - vc) * dt); pur.x += (px - pur.x) * Math.min(1, dt * 1.4);
        pur.mesh.position.set(pur.x, 0, pur.gap); pur.mesh.rotation.y = -clamp((px - pur.x) * 0.08, -0.15, 0.15); pur.mesh.visible = pur.gap < 170; if (pur.mesh.userData.flash) flash(pur.mesh.userData);
        pu.classList.remove('hidden', 'chase'); setText('pTxt', '🚨 PURSUIT'); setText('pSub', `${Math.max(0, Math.ceil(PUR_DUR - pur.t))} s · ${Math.round(pur.gap)} m`); $('pFill').style.width = clamp(pur.gap / 110, 0.03, 1) * 100 + '%';
        Sound.siren(clamp(1 - pur.gap / 170, 0.1, 1));
        $('sirenFx').style.opacity = pur.gap < 55 ? (0.15 + 0.5 * (1 - pur.gap / 55)) * (0.55 + 0.45 * Math.sin(time * 14)) : 0;
        if (pur.gap < 6) bust();
        else if (pur.t >= PUR_DUR || pur.gap > 150) { reward(600, 30, 'ESCAPED!'); endChase(); }
      }
    } else {
      // --- Interceptor: hunt marked speeders; stay close behind one for 2.5 s ---
      if (!spd) {
        spdCd -= dt;
        if (spdCd <= 0) {
          const pool = cars.filter(c => !isHeavy(c.type) && c.type !== 'police' && c.type !== 'ambulance' && c.z < -90 && c.z > -260);
          if (pool.length) { const c = pool[Math.floor(Math.random() * pool.length)]; c.speeder = true; c.base = rand(33, 37); const mk = new THREE.Mesh(markerGeo, markerMat); mk.position.y = 2.7; c.mesh.add(mk); spd = { c, prog: 0, marker: mk, t: 0 }; pop('🚓 SPEEDER AHEAD!', 'bad'); }
          else spdCd = 3;
        }
      } else {
        const c = spd.c; spd.t += dt; spd.marker.position.y = 2.7 + Math.sin(time * 6) * 0.15; spd.marker.rotation.y += dt * 3;
        const dz = -c.z, near = dz > 2 && dz < 16 && Math.abs(c.x - px) < 2.6;
        spd.prog = clamp(spd.prog + (near ? dt / 2.5 : -dt * 0.45), 0, 1);
        pu.classList.remove('hidden'); pu.classList.add('chase'); setText('pTxt', '🚓 SPEEDER'); setText('pSub', dz > 0 ? `${Math.round(dz)} m ahead` : 'passed!'); $('pFill').style.width = Math.max(3, spd.prog * 100) + '%';
        Sound.siren(near ? 0.5 : 0.25);
        if (spd.prog >= 1) { c.base = 0; reward(500, 20, 'BUSTED!'); c.speeder = false; c.mesh.remove(spd.marker); spd = null; spdCd = rand(16, 26); hidePursuitUI(); }
        else if (!cars.includes(c) || c.z > 25 || c.z < -330) { pop('Speeder got away…', 'bad'); c.speeder = false; c.mesh.remove(spd.marker); spd = null; spdCd = rand(10, 16); hidePursuitUI(); }
      }
    }
  }

  // ---------------- path guide: shows the car's width ahead and warns when a vehicle is in the corridor ----------------
  const guideState = { blindL: false, blindR: false };
  const guide = new THREE.Group(); guide.visible = false; scene.add(guide);
  function ribbonGeo(a0, a1) {
    const g = new THREE.PlaneGeometry(1, 1, 1, 1); g.rotateX(-Math.PI / 2); g.translate(0, 0, -0.5);
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array([1, 1, 1, a1, 1, 1, 1, a1, 1, 1, 1, a0, 1, 1, 1, a0]), 4)); return g;
  }
  const gMat = () => new THREE.MeshBasicMaterial({ color: 0x58ff9a, transparent: true, vertexColors: true, depthWrite: false, fog: false, side: THREE.DoubleSide });
  const gFill = new THREE.Mesh(ribbonGeo(0.55, 0.12), gMat()), gEdgeL = new THREE.Mesh(ribbonGeo(1, 0.25), gMat()), gEdgeR = new THREE.Mesh(ribbonGeo(1, 0.25), gMat());
  const gCap = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.5).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xff3b3b, transparent: true, opacity: 0.8, depthWrite: false, fog: false }));
  [gFill, gEdgeL, gEdgeR, gCap].forEach(m => { m.renderOrder = 3; guide.add(m); });
  const C_OK = new THREE.Color(0x58ff9a), C_WARN = new THREE.Color(0xffb830), C_BAD = new THREE.Color(0xff3b3b), _gc = new THREE.Color();
  function updateGuide(hazard, hazardCar, pw, pl) {
    const mode = S.guide, show = state === 'play' && (mode === 'always' || (mode === 'cockpit' && camMode === 2));
    guide.visible = show; if (!show) return;
    const L = clamp(hazardCar ? hazard : 48, 0.5, 48), wide = pw + 0.04;
    const col = !hazardCar ? C_OK : hazard < 14 ? C_BAD : hazard < 34 ? C_WARN : C_OK;
    _gc.copy(col); [gFill, gEdgeL, gEdgeR].forEach(m => m.material.color.copy(_gc));
    guide.position.set(px, 0.07, -pl / 2); guide.rotation.y = -psi;
    gFill.scale.set(wide, 1, L); gEdgeL.scale.set(0.14, 1, L); gEdgeR.scale.set(0.14, 1, L); gEdgeL.position.x = -wide / 2; gEdgeR.position.x = wide / 2;
    gCap.visible = !!hazardCar && hazard < 48; gCap.position.set(0, 0, -L); gCap.scale.set(wide + 0.3, 1, 1); gCap.material.opacity = 0.5 + 0.3 * Math.sin(time * 14) * (hazard < 14 ? 1 : 0);
  }

  // ---------------- HUD helpers ----------------
  function pop(text, cls, quiet) {
    const box = $('pop'); if (quiet) { [...box.children].filter(x => x.classList.contains('gold')).forEach(x => x.remove()); }
    const d = document.createElement('div'); d.textContent = text; if (cls) d.className = cls; box.appendChild(d); setTimeout(() => d.remove(), 1100);
  }
  function updateWallet() { document.querySelectorAll('.walletN').forEach(e => (e.textContent = save.coins.toLocaleString())); $('hCoins').textContent = runCoins; persist(); }
  const hudCache = {};
  function setText(id, v) { if (hudCache[id] !== v) { hudCache[id] = v; $(id).textContent = v; } }
  function fmtTime(h) { const hh = Math.floor(h), mm = Math.floor((h - hh) * 60); return String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0'); }
  function updateHUD() {
    const u = save.s.unit === 'mph' ? 2.237 : 3.6;
    setText('hScore', score().toLocaleString()); setText('hBest', Math.max(save.best, score()).toLocaleString());
    setText('hSpeed', String(Math.round(speed * u))); setText('hUnit', save.s.unit === 'mph' ? 'MPH' : 'KM/H');
    $('hBar').style.width = Math.round(clamp(speed / pStat.max, 0, 1) * 100) + '%';
    const wIcon = { Clear: '', Cloudy: '☁', Rain: '🌧', Snow: '❄', Fog: '🌫' }[env.label] || '';
    const tIcon = env.night > 0.6 ? '🌙' : (env.day < 0.85 ? '🌅' : '☀');
    setText('hClock', `${tIcon} ${fmtTime(env.hours)} · ${env.label} ${wIcon}`.trim());
  }

  // ---------------- game flow ----------------
  function clearRun() {
    endChase(); overReason = ''; FX.clear(); rec = []; recT = 0; crashInfo = null; $('replayTag').classList.add('hidden'); cars.forEach(c => release(c.mesh)); cars = []; oppo.forEach(c => release(c.mesh)); oppo = []; oppAcc = 0; coins.forEach(c => { c.on = false; c.m.visible = false; }); debris.forEach(d => { d.life = 0; d.m.visible = false; });
    runT = 0; runDist = 0; bonus = 0; runCoins = 0; combo = 0; comboT = 0; shake = 0; crashT = 0; spawnAcc = 0; coinAcc = 0; spawnGap = 30; vx = 0; yaw = 0; slip = 0; hbS = 0; keys.hand = false; spin = 0; psi = 0; steerSm = 0; rollS = 0; latAcc = 0; prevVx = 0; camYaw = 0; headX = 0; headLook = 0; $('pop').innerHTML = '';
  }
  function start() {
    Sound.init(); if (save.s.music > 0) Sound.startMusic();
    clearRun(); setPlayer(save.car); px = laneX(1); speed = 20; camMode = S.cam | 0; gear = gearForSpeed(speed); rpmS = 1500; Cockpit.setGear(gear); shiftCd = 0.5;
    snapCam = true; state = 'play'; showScreen(null); $('hud').classList.remove('hidden'); if (matchMedia('(pointer: coarse)').matches) $('touch').classList.remove('hidden');
    for (let i = 0; i < 14; i++) spawnCar(-(60 + i * 19 + rand(0, 12)));
    for (let i = 0; i < 9; i++) spawnOpp(-(30 + i * 38 + rand(0, 20)));
    for (let i = 0; i < 2; i++) { spawnCoins(); }
    World.setTimeMode(); updateWallet();
  }
  function toMenu() {
    clearRun(); setPlayer(save.car); px = laneX(1); speed = 14; state = 'menu'; showScreen('menu'); $('hud').classList.add('hidden'); $('touch').classList.add('hidden');
    $('mBest').textContent = save.best.toLocaleString(); updateWallet();
  }
  // ---- crash damage: push vertices in around the impact point and add a little jitter; restore() undoes it (cars are pooled) ----
  const hash3 = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };
  function dent(g, ix, iz, R, depth) {
    const dx = -ix, dz = -iz, dl = Math.hypot(dx, dz) || 1, restores = [];
    g.traverse(o => {
      if (!o.isMesh || o.material.transparent || o === g.userData.shadow || !o.geometry.attributes.position) return;
      const a = o.geometry.attributes.position, copy = a.array.slice();
      for (let i = 0; i < a.count; i++) {
        const x = a.getX(i), y = a.getY(i), z = a.getZ(i), d = Math.hypot(x - ix, z - iz), w = Math.max(0, 1 - d / R);
        if (w <= 0 || y < 0.28) continue;
        const j = (hash3(Math.round(x * 20), Math.round(y * 20), Math.round(z * 20)) - 0.5) * 0.16 * w, k = w * w * (3 - 2 * w);
        a.setXYZ(i, x + dx / dl * depth * k + j, y - 0.05 * k + j * 0.5, z + dz / dl * depth * k + j);
      }
      a.needsUpdate = true; restores.push(() => { a.array.set(copy); a.needsUpdate = true; });
    });
    g.userData.dmg = (g.userData.dmg || []).concat(restores);
  }
  function applyDamage(info) {
    if (!info) return;
    const pl = info.pl, hit = info.hit;
    dent(player, info.pix, info.piz, 2.0, 0.45); if (hit && hit.mesh) dent(hit.mesh, info.hix, info.hiz, 2.0, 0.4);
    player.userData.crushed = true;
  }
  function undoDamage() { [player, ...(crashInfo && crashInfo.hit ? [crashInfo.hit.mesh] : [])].forEach(m => { if (m && m.userData.dmg) { m.userData.dmg.forEach(f => f()); m.userData.dmg = null; } }); }
  function record(dt) {
    recT += dt;
    rec.push({ t: recT, px, yaw, roll: rollS, speed, cars: cars.map(c => [c.mesh, c.x, c.z, c.mesh.rotation.y]), oppo: oppo.map(c => [c.mesh, c.z]) });
    while (rec.length > 2 && rec[rec.length - 1].t - rec[0].t > 4.2) rec.shift();
  }
  function startReplay() {
    if (rec.length < 20 || !crashInfo) { gameOver(); return; }
    undoDamage(); state = 'replay'; replayT = rec[0].t; replayDone = false; crashInfo.applied = false; debris.forEach(d => { d.life = 0; d.m.visible = false; }); FX.clear();
    $('hud').classList.add('hidden'); $('replayTag').classList.remove('hidden'); $('touch').classList.add('hidden'); player.visible = true; Cockpit.visible = false; camMode0 = camMode;
  }
  let camMode0 = 0;
  function replayUpdate(dt) {
    replayT += dt * 0.85;
    let i = 0; while (i < rec.length - 1 && rec[i + 1].t <= replayT) i++;
    const f = rec[i]; px = f.px; yaw = f.yaw; speed = f.speed;
    player.position.set(f.px, 0, 0); player.rotation.set(0, f.yaw, f.roll);
    f.cars.forEach(([m, x, z, ry]) => { m.position.set(x, 0, z); m.rotation.y = ry; }); f.oppo.forEach(([m, z]) => { m.position.z = z; });
    if (!crashInfo.applied && i >= crashInfo.frame) { crashInfo.applied = true; applyDamage(crashInfo); burst(px, 0.8, 0, colorOf(playerDef.id), 16, 9); burst(crashInfo.hit.x, 0.8, crashInfo.hit.z, 0xd0d4da, 8, 7); Sound.fx.crash(); }
    World.update(dt, f.speed); updateDebris(dt);
    if (crashInfo.applied && time % 0.1 < dt) burst(px, 0.9, 0, 0x9aa0a8, 1, 2.4);
    if (replayT >= rec[rec.length - 1].t + 0.4) endReplay();
    time += dt;
    updateCamera(dt); Sound.update(f.speed * 0.4, false, env, 1100);
  }
  function endReplay() { if (state !== 'replay') return; $('replayTag').classList.add('hidden'); gameOver(); }
  function crash(hit) {
    state = 'crash'; crashT = 0; shake = 1; spin = (Math.random() < 0.5 ? -1 : 1) * rand(3, 5.5); vx = (px < hit.x ? -1 : 1) * rand(3, 7);
    hit.base *= 0.4; hit.speed *= 0.4;
    const pl = (player && player.userData.len) || 4.4, pw = (player && player.userData.wid) || 1.9;
    const ahead = hit.z < 0, side = clamp((hit.x - px) / 1.2, -1, 1);
    crashInfo = { hit, frame: rec.length, applied: true, pix: side * pw * 0.3, piz: ahead ? -pl / 2 : pl / 2, hix: -side * hit.wid * 0.3, hiz: ahead ? hit.len / 2 : -hit.len / 2 };
    applyDamage(crashInfo); crashSmoke = 2.2;
    const pc = FIXED_COLOR[playerDef.id] ? (playerDef.id === 'taxi' ? 0xf5c518 : 0xeef1f5) : colorOf(playerDef.id);
    burst(px, 0.8, 0, pc, 22, 10); burst(px, 0.8, 0, 0x1a1d22, 10, 9); burst(px, 0.9, 0, 0xffb030, 14, 8); burst(hit.x, 0.8, hit.z, 0xd0d4da, 10, 7); burst(hit.x, 0.8, hit.z, 0xffb030, 8, 7);
    Sound.fx.crash(); if (navigator.vibrate) { try { navigator.vibrate(150); } catch (e) { /* ignore */ } }
    $('touch').classList.add('hidden');
  }
  function gameOver() {
    state = 'over'; hidePursuitUI(); $('oTitle').textContent = overReason === 'busted' ? 'Busted!' : 'Crashed!'; const s = score(); const isNew = s > save.best; if (isNew) save.best = s; persist();
    $('oScore').textContent = s.toLocaleString(); $('oCoins').textContent = runCoins; $('oBest').textContent = save.best.toLocaleString();
    $('oNew').classList.toggle('hidden', !isNew); showScreen('over'); $('hud').classList.add('hidden');
    Account.reportRun({ score: s, coins: runCoins, car: playerDef.id, secs: Math.max(1, Math.round(runT)) });
  }
  function pause() { if (state !== 'play') return; Sound.siren(0); state = 'pause'; showScreen('pause'); }
  function resume() { if (state !== 'pause') return; snapCam = true; state = 'play'; showScreen(null); }

  // ---------------- update ----------------
  function update(dt) {
    time += dt;
    const menuLike = state === 'menu' || state === 'garage';
    if (state === 'pause') return;
    if (state === 'replay') { replayUpdate(dt); return; }

    if (state === 'play') {
      const maxS = pStat.max, grip = env.grip * pStat.grip;
      const target = keys.up ? maxS : keys.down ? 10 : Math.min(maxS, 26 + Math.min(9, runDist / 2500));
      braking = keys.down && speed > 11;
      const acc = keys.up ? 9 * pStat.acc * (0.6 + 0.4 * grip) : keys.down ? 24 * grip : 5;
      speed += clamp(target - speed, -acc * dt, (keys.up ? 9 * pStat.acc : 5) * dt);
      const st = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
      // Steering model: the wheel ramps in/out like a real one; the car's heading follows it at a yaw rate limited by
      // tyre grip and speed (so you can't snap across lanes), and sideways motion comes from heading * speed.
      steerSm += (st - steerSm) * Math.min(1, dt * (st !== 0 ? 6.5 : 7.5));
      const sp = Math.max(speed, 6);
      // sharp at city/cruise speed, progressively sluggish near top speed -> you have to lift off to thread through traffic
      // Tires: 'grip' = the stable model; 'drift' = low rear grip -> bigger heading swings, slow to straighten, body slides past the travel direction
      const drift = S.tires === 'drift';
      hbS += ((keys.hand ? 1 : 0) - hbS) * Math.min(1, dt * 5);                       // handbrake ramps in/out, no sudden jump
      const psiMax = 0.50 / (1 + Math.pow(sp / 30, 2.4)) * S.steer * playerDef.steer * pStat.steer * (0.7 + 0.3 * grip) * (drift ? 1.08 : 1) * (1 + 0.12 * hbS);
      const psiT = steerSm * psiMax;
      const yr = (11.5 * grip * (0.75 + 0.5 * playerDef.handling)) / sp * (drift ? 0.95 : 1) * (1 + 0.3 * hbS);   // max yaw rate, rad/s
      const rate = Math.abs(psiT) < Math.abs(psi) ? yr * (drift ? 0.9 : 1.5) : yr;     // self-aligning when unwinding (drift: a bit lazier)
      // body slip angle: how far the nose points past the direction of travel (kept modest and smoothed)
      const dirS = Math.sign(steerSm) || Math.sign(psi) || 1, fast = clamp((speed - 16) / 18, 0, 1);
      let slipT = drift ? clamp(steerSm * 0.3, -0.3, 0.3) * fast : 0;
      slipT += hbS * dirS * (drift ? 0.3 : 0.2) * fast * (Math.abs(steerSm) > 0.1 || Math.abs(psi) > 0.04 ? 1 : 0.3);
      slip += (slipT - slip) * Math.min(1, dt * (drift ? 2.4 : 3));
      // sliding scrubs speed: the more sideways, the more you lose, and there is a soft ceiling while sliding
      const sl = Math.abs(slip);
      if (sl > 0.02) {
        // like a racing game: sliding costs some speed, but staying on the throttle holds the drift; a tap of handbrake barely slows you
        const hold = keys.up ? 0.75 : 1;
        speed -= (sl * speed * 1.0 * hold + hbS * 3) * dt;
        const cap = pStat.max * 0.8; if (speed > cap) speed -= (speed - cap) * Math.min(1, sl * 4) * dt * 2;
        speed = Math.max(14, speed);
      }
      if (sl > 0.14 && speed > 14) {
        smokeAcc += dt; if (smokeAcc > 0.06) { smokeAcc = 0; burst(px, 0.25, 2.0, 0xe6e8ec, 1, 2.2); }
        if (time - hbT > 0.2) { hbT = time; Sound.fx.skid && Sound.fx.skid(); }
      }
      psi += clamp(psiT - psi, -rate * dt, rate * dt);
      vx = speed * Math.sin(psi);
      px += vx * dt;
      speed = Math.max(10, speed - Math.abs(psi) * speed * 0.25 * dt);                  // a little scrub while turning
      const lim = 7.05;
      if (Math.abs(px) > lim) {
        const side = Math.sign(px); px = side * lim; psi = -side * 0.03; steerSm *= 0.3; vx = 0; speed = Math.max(12, speed - 14 * dt); shake = Math.max(shake, 0.25);
        if (Math.random() < 0.5) { burst(px + side * 0.95, 0.4, rand(-1.5, 1.5), 0xffb030, 1, 3); } if (time % 0.2 < dt) Sound.fx.scrape();
      }
      yaw = lerp(yaw, -(psi + slip), Math.min(1, dt * 10));
    } else if (state === 'crash') {
      crashT += dt; steerSm *= 1 - Math.min(1, dt * 2); speed *= 1 - Math.min(1, dt * 1.8); px = clamp(px + vx * dt, -7.0, 7.0); vx *= 1 - Math.min(1, dt * 1.2); yaw += spin * dt; spin *= 1 - Math.min(1, dt * 1.6);
      if (crashSmoke > 0) { crashSmoke -= dt; if (time % 0.09 < dt) burst(px, 0.7, 0, 0x8d949c, 1, 2.2); }
      if (crashT > 1.5) startReplay();
    } else if (state === 'over') { speed *= 1 - Math.min(1, dt * 2); }
    else if (menuLike) { speed = lerp(speed, 14, Math.min(1, dt)); }

    if (state === 'play' || state === 'crash') updateGear(dt);
    runDist += (state === 'play' ? speed * dt : 0); if (state === 'play') runT += dt;
    World.update(dt, speed);
    updateTraffic(dt); updateOppo(dt); updateCoins(dt); updateDebris(dt);
    comboT = Math.max(0, comboT - dt); if (comboT === 0) combo = 0;

    // player mesh
    if (player) {
      player.position.set(px, 0, 0);
      rollS += (clamp(vx * 0.012, -0.12, 0.12) - rollS) * Math.min(1, dt * 6);
      player.rotation.set(0, yaw, rollS * (state === 'crash' ? 3 : 1));
      if (menuLike) { player.position.set(state === 'garage' ? 0 : laneX(1), 0, 0); player.rotation.set(0, 0, 0); }
      const ud = player.userData, nightL = env.night;
      if (ud.lights) ud.lights[0].emissiveIntensity = 0.35 + nightL * 1.8 + (env.rain > 0.4 ? 0.6 : 0);
      if (ud.tails) ud.tails[0].emissiveIntensity = 0.5 + nightL * 0.7 + (braking ? 2.4 : 0);
      if (ud.beams) ud.beams[0].opacity = nightL * 0.07 + env.fog * 0.03;
      headlight.intensity = nightL * 2.3 + env.fog * 0.4; headlight.position.set(px, 1.0, -1.8); headlight.target.position.set(px + Math.sin(-yaw) * 10, 0, -32);
      if (ud.flash) flash(ud);
    }
    // cockpit (first-person interior)
    const inCockpit = camMode === 2 && !menuLike;
    Cockpit.visible = inCockpit;
    if (inCockpit && player) {
      Cockpit.update(dt, time, { target: player, steer: state === 'crash' ? clamp(yaw * 0.4, -1, 1) : steerSm, speed, rpm: rpmS, gear, night: env.night, hours: env.hours, label: env.label, rain: env.rain, unit: S.unit, blindL: guideState.blindL, blindR: guideState.blindR });
    }
    // traffic lights / emergency lights
    for (const c of cars) {
      const ud = c.mesh.userData;
      if (c.z > -170 && c.z < 20) {
        if (ud.lights) ud.lights[0].emissiveIntensity = 0.35 + env.night * 1.8;
        if (ud.tails) ud.tails[0].emissiveIntensity = 0.5 + env.night * 0.7;
        if (ud.beams) ud.beams[0].opacity = env.night * 0.06 + env.fog * 0.02;
      }
      if (ud.flash) flash(ud);
    }

    // collisions & near misses (hitboxes = the real vehicle dimensions, minus a small forgiveness margin)
    let blindL = false, blindR = false, hazard = 99, hazardCar = null;
    const pl = (player && player.userData.len) || 4.4, pw = (player && player.userData.wid) || 1.9, M = 0.05;
    for (const c of cars) {
      const dzs = c.z, dz = Math.abs(dzs), dxs = c.x - px, dx = Math.abs(dxs);
      const sumHX = (c.wid + pw) / 2 - M, sumHZ = (c.len + pl) / 2 - 2 * M;
      // blind-spot lamps (cars alongside, within ~7 m and one lane over)
      if (dz < 7 + c.len / 2 && dx > 1.5 && dx < 5.4) { if (dxs < 0) blindL = true; else blindR = true; }
      // closest car in my corridor (used by the path guide)
      if (dzs < 0) { const off = Math.abs(c.x - (px + Math.tan(psi) * -dzs)), gap = -dzs - (c.len + pl) / 2; if (off < (c.wid + pw) / 2 - 0.02 && gap < hazard) { hazard = Math.max(0, gap); hazardCar = c; } }
      if (state !== 'play') continue;
      const penX = sumHX - dx, penZ = sumHZ - dz;
      if (penX > 0 && penZ > 0 && !god) {
        const closing = c.z < 0 ? speed - c.speed : c.speed - speed;
        if (penX < penZ && penX < 0.3) {                    // side-swipe: scrape and get pushed apart instead of crashing
          if ((c.gT || 0) <= 0) { Sound.fx.scrape(); burst(px + Math.sign(dxs) * pw / 2, 0.5, rand(-1.5, 1.5), 0xffb030, 4, 4); shake = Math.max(shake, 0.5); speed = Math.max(10, speed - 2.5); comboT = 0; c.gT = 0.35; }
          px -= Math.sign(dxs) * Math.min(penX + 0.02, 0.18); psi += -Math.sign(dxs) * 0.012; steerSm *= 0.6;
        } else if (penZ <= penX && closing < 5.5) {        // gentle tap from behind / front: bump, match speeds
          if ((c.gT || 0) <= 0) { Sound.fx.scrape(); shake = Math.max(shake, 0.6); c.gT = 0.5; }
          if (c.z < 0) speed = Math.max(8, Math.min(speed, c.speed - 0.5)); else c.speed = Math.max(c.speed, speed + 0.5);
        } else { crash(c); break; }
      } else if (!c.nm && dz < sumHZ + M && dx < (c.wid + pw) / 2 + 0.55) {
        c.nm = true; combo = comboT > 0 ? combo + 1 : 1; comboT = 3; const pts = 20 * combo; bonus += pts; Sound.fx.near();
        pop(combo > 1 ? `NEAR MISS +${pts}  ×${combo}` : `NEAR MISS +${pts}`);
      }
      if (c.gT > 0) c.gT -= dt;
    }
    updateGuide(hazard, hazardCar, pw, pl);
    guideState.blindL = blindL; guideState.blindR = blindR;
    shake = Math.max(0, shake - dt * 1.6);
    latAcc += ((dt > 0 ? (vx - prevVx) / dt : 0) - latAcc) * Math.min(1, dt * 6); prevVx = vx;
    updateChase(dt);
    if (state === 'play' || state === 'crash') record(dt);
    FX.update({ dt, px, yaw, psi, speed, slip, hbS, braking, env, cars, oppo, playing: state === 'play', state, camMode, max: pStat.max });
    updateCamera(dt);
    Sound.update(speed, state === 'play', env, rpmS);
    if (state === 'play' || state === 'crash') updateHUD();
  }
  function flash(ud) { const on = Math.floor(time * 7) % 2 === 0; ud.flash.forEach(f => { f.red.emissiveIntensity = on ? 1.8 : 0.1; f.blue.emissiveIntensity = on ? 0.1 : 1.8; }); }

  // ---------------- camera ----------------
  const camPos = new THREE.Vector3(), camLook = new THREE.Vector3(0, 1, -10);
  let orbit = 0.9, snapCam = false;
  function updateCamera(dt) {
    const sf = clamp(speed / 60, 0, 1);
    let tx, ty, tz, lx, ly, lz, fov;
    if (state === 'menu') {
      orbit = 0.95 + Math.sin(time * 0.25) * 0.35;
      const cx = laneX(1), r = 8.2;
      tx = cx + Math.sin(orbit) * r; ty = 2.4; tz = Math.cos(orbit) * r;
      const rx = Math.cos(orbit), rz = -Math.sin(orbit), off = innerWidth > 760 ? -2.6 : 0;
      lx = cx + rx * off; ly = 0.9; lz = rz * off; fov = 55;
      camera.position.lerp(new THREE.Vector3(tx, ty, tz), Math.min(1, dt * 3)); camLook.lerp(new THREE.Vector3(lx, ly, lz), Math.min(1, dt * 3)); camera.fov = lerp(camera.fov, fov, 0.1);
    } else if (state === 'replay') {
      orbit += dt * 0.35; const r = 9 + Math.sin(orbit * 0.7) * 1.5, ang = 0.9 + Math.sin(orbit * 0.6) * 0.6;
      camera.up.set(0, 1, 0); camera.near = 0.3;
      camera.position.lerp(new THREE.Vector3(px + Math.sin(ang) * r, 2.4, -3 + Math.cos(ang) * r * 0.9), Math.min(1, dt * 3)); camLook.lerp(new THREE.Vector3(px, 0.8, -1), Math.min(1, dt * 5)); camera.fov = lerp(camera.fov, 55, 0.1);
    } else if (state === 'garage') {
      orbit += dt * 0.5; const r = 8.2;
      camera.position.lerp(new THREE.Vector3(Math.sin(orbit) * r, 2.5, Math.cos(orbit) * r), Math.min(1, dt * 4)); camLook.lerp(new THREE.Vector3(0, innerHeight > innerWidth ? -0.55 : -1.0, 0), Math.min(1, dt * 4)); camera.fov = lerp(camera.fov, 50, 0.1);
    } else {
      const cam = camMode;
      if (cam === 2) {
        // first person: camera rigidly attached to the driver's head, with a little head sway/look into corners
        // head sways with lateral acceleration, the gaze leads into the turn, and the view lags the car's heading slightly
        camYaw += (yaw - camYaw) * Math.min(1, dt * 5);
        headX += (clamp(-latAcc * 0.012, -0.07, 0.07) - headX) * Math.min(1, dt * 4);
        headLook += (clamp(steerSm, -1, 1) * 0.5 - headLook) * Math.min(1, dt * 2.6);
        const rig = Cockpit.eyeRig(headX, headLook - Math.sin(camYaw - yaw) * 9 / 2.4);
        camera.position.copy(rig.eye); camera.up.copy(rig.up); camera.lookAt(rig.target);
        camera.position.y += Math.sin(time * 57) * 0.0012 * sf + Math.sin(time * 23) * 0.0008 * sf;
        camera.fov = lerp(snapCam ? 76 : camera.fov, 76 + sf * 9, Math.min(1, dt * 3)); snapCam = false; camera.near = 0.08;
        camLook.copy(rig.target);
      } else {
        camera.up.set(0, 1, 0); camera.near = 0.3;
        if (cam === 0) { tx = px * 0.6; ty = 3.0 + sf * 0.6; tz = 8.4 - sf * 1.2; lx = px * 0.75; ly = 1.2; lz = -16; fov = 62 + sf * 16; }
        else if (cam === 1) { tx = px * 0.5; ty = 6.4; tz = 12; lx = px * 0.7; ly = 0.6; lz = -14; fov = 60 + sf * 14; }
        else { tx = px; ty = 1.05; tz = -0.4; lx = px; ly = 1.0; lz = -22; fov = 70 + sf * 14; }
        const k = snapCam ? 1 : Math.min(1, dt * (cam === 3 ? 30 : 7)); if (snapCam) { camera.fov = fov; snapCam = false; }
        camera.position.x = lerp(camera.position.x, tx, k); camera.position.y = lerp(camera.position.y, ty, k); camera.position.z = lerp(camera.position.z, tz, k);
        camLook.x = lerp(camLook.x, lx, k); camLook.y = lerp(camLook.y, ly, k); camLook.z = lerp(camLook.z, lz, k);
        camera.fov = lerp(camera.fov, fov, Math.min(1, dt * 3));
      }
    }
    if (state === 'menu' || state === 'garage') { camera.up.set(0, 1, 0); camera.near = 0.3; }
    if (state !== 'menu' && state !== 'garage' && player) player.visible = camMode < 2 || state === 'replay' || state === 'crash';
    if (save.s.shake && shake > 0) { camera.position.x += rand(-1, 1) * shake * 0.35; camera.position.y += rand(-1, 1) * shake * 0.25; }
    if (!(camMode === 2 && state !== 'menu' && state !== 'garage')) {
      camera.lookAt(camLook);
      if (state === 'play' || state === 'crash') camera.rotation.z = lerp(camera.rotation.z, -vx * 0.004, 0.2);
    } else if (save.s.shake && shake > 0) camera.lookAt(camLook);
    camera.updateProjectionMatrix();
  }

  // ---------------- screens ----------------
  const SCREENS = ['menu', 'how', 'garage', 'settings', 'pause', 'over', 'account', 'codeBox', 'board'];
  function showScreen(id) { SCREENS.forEach(s => $(s).classList.toggle('hidden', s !== id)); }

  let gTab = 'paint';
  const hex = c => '#' + (c >>> 0).toString(16).padStart(6, '0');
  function renderGarage() {
    const def = Vehicles.PLAYER_CARS[garageIdx], owned = save.owned.includes(def.id);
    $('gName').textContent = def.name + (owned ? '' : '  🔒');
    const e = upLvl(def.id, 'engine'), t = upLvl(def.id, 'tires'), h = upLvl(def.id, 'handling');
    $('gSpeed').style.width = Math.min(100, (def.speed + 0.035 * e) * 100) + '%'; $('gHand').style.width = Math.min(100, (def.handling + 0.03 * (t + h)) * 100) + '%';
    document.querySelectorAll('#gTabs [data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === gTab));
    const pane = $('gPane'); pane.innerHTML = '';
    const mk = (tag, cls, txt) => { const n = document.createElement(tag); if (cls) n.className = cls; if (txt !== undefined) n.textContent = txt; return n; };
    if (gTab === 'paint') {
      if (FIXED_COLOR[def.id]) pane.appendChild(mk('small', '', 'This car keeps its factory livery.'));
      else {
        const sw = mk('div', 'swatches'); SWATCHES.forEach(c => {
          const b = mk('button', 'swatch' + (colorOf(def.id) === c ? ' sel' : '')); b.style.background = hex(c); b.setAttribute('aria-label', 'colour');
          b.onclick = () => { save.colors[def.id] = c; persist(); previewCar(); renderGarage(); Sound.fx.click(); }; sw.appendChild(b);
        });
        const inp = mk('input'); inp.type = 'color'; inp.value = hex(colorOf(def.id)); inp.title = 'Custom colour';
        inp.onchange = () => { save.colors[def.id] = parseInt(inp.value.slice(1), 16); persist(); previewCar(); renderGarage(); };
        sw.appendChild(inp); pane.appendChild(sw);
      }
    } else if (gTab === 'wheels') {
      const w = save.wheel[def.id] || {}, row = mk('div', 'opts');
      [['', 'Stock'], ['sport', 'Sport'], ['std', '5-spoke'], ['steel', 'Steel']].forEach(([v, n]) => { const b = mk('button', (w.style || '') === v ? 'sel' : '', n); b.onclick = () => { setWheel(def.id, { style: v || undefined }); }; row.appendChild(b); });
      pane.appendChild(row);
      const sw = mk('div', 'swatches'); [undefined, 0xf5f5f5, 0x15181c, 0xd4af37, 0xe5484d, 0x2f7fd6, 0x22c55e, 0xff8a00].forEach(c => {
        const b = mk('button', 'swatch' + (w.rim === c ? ' sel' : '')); b.style.background = c === undefined ? 'conic-gradient(#c3cad4,#6f7782,#c3cad4)' : hex(c); b.setAttribute('aria-label', 'rim colour');
        b.onclick = () => setWheel(def.id, { rim: c }); sw.appendChild(b);
      }); pane.appendChild(sw);
    } else {
      if (!owned) pane.appendChild(mk('small', '', 'Buy this car to upgrade it.'));
      else UPS.forEach(([k, name, prices, tip]) => {
        const lv = upLvl(def.id, k), row = mk('div', 'upRow'); row.title = tip; row.appendChild(mk('span', 'nm', name));
        const pips = mk('div', 'pips'); for (let i = 0; i < 3; i++) pips.appendChild(mk('i', i < lv ? 'on' : '')); row.appendChild(pips);
        const b = mk('button', '', lv >= 3 ? 'MAX' : `+ ${prices[lv]} ●`); b.disabled = lv >= 3 || save.coins < prices[lv];
        b.onclick = () => { if (lv >= 3 || save.coins < prices[lv]) return; save.coins -= prices[lv]; (save.up[def.id] = save.up[def.id] || {})[k] = lv + 1; Sound.fx.buy(); persist(); updateWallet(); recalcStats(def); renderGarage(); };
        row.appendChild(b); pane.appendChild(row);
      });
    }
    const btn = $('gAction');
    if (owned) { const sel = save.car === def.id; btn.textContent = sel ? 'Selected ✓' : 'Select'; btn.disabled = sel; }
    else { btn.textContent = `Buy · ${def.price} ●`; btn.disabled = save.coins < def.price; }
  }
  function setWheel(id, patch) {
    const w = Object.assign({}, save.wheel[id] || {}, patch); Object.keys(w).forEach(k => w[k] === undefined && delete w[k]);
    if (Object.keys(w).length) save.wheel[id] = w; else delete save.wheel[id];
    persist(); previewCar(); renderGarage(); Sound.fx.click();
  }
  document.querySelectorAll('#gTabs [data-tab]').forEach(b => b.addEventListener('click', () => { gTab = b.dataset.tab; Sound.fx.click(); renderGarage(); }));
  function previewCar() {
    const def = Vehicles.PLAYER_CARS[garageIdx];
    if (player) release(player); playerDef = def; player = acquire(def.id, FIXED_COLOR[def.id] ? 0 : colorOf(def.id), buildOpt(def.id)); player.visible = true; recalcStats(def);
  }
  function openGarage() { garageIdx = Math.max(0, Vehicles.PLAYER_CARS.findIndex(c => c.id === save.car)); state = 'garage'; showScreen('garage'); previewCar(); renderGarage(); updateWallet(); }
  function closeGarage() { setPlayer(save.car); toMenuFrom(); }
  function toMenuFrom() { state = 'menu'; showScreen('menu'); }

  // settings
  const S = save.s;
  const bindings = [
    ['sMaster', 'master', 'range', v => Sound.set('master', v)], ['sMusic', 'music', 'range', v => { Sound.set('music', v); if (v > 0 && Sound.ready) Sound.startMusic(); }], ['sSfx', 'sfx', 'range', v => Sound.set('sfx', v)],
    ['sEngine', 'engine', 'check', v => Sound.set('engine', v)], ['sQuality', 'quality', 'sel', v => { World.settings.quality = v; World.applyQuality(); }],
    ['sCam', 'cam', 'selnum', v => { camMode = v | 0; }], ['sGuide', 'guide', 'sel'], ['sShake', 'shake', 'check'], ['sFps', 'fps', 'check', v => $('fps').classList.toggle('hidden', !v)],
    ['sTime', 'time', 'sel', v => { World.settings.timeMode = v; World.setTimeMode(); }], ['sCycle', 'cycle', 'range', v => { World.settings.cycleSecs = v; $('sCycleV').textContent = fmtCycle(v); }],
    ['sWeather', 'weather', 'sel', v => { World.settings.weatherMode = v; }], ['sUnit', 'unit', 'sel'], ['sSteer', 'steer', 'range'], ['sTraffic', 'traffic', 'selnum'],
  ];
  function fmtCycle(v) { return v >= 60 ? (v / 60).toFixed(v % 60 ? 1 : 0) + ' min' : v + ' s'; }
  const TIRE_HINT = { grip: 'Stable, precise handling.', drift: 'Loose rear - slide through lanes. Space = handbrake.' };
  function syncTires() {
    document.querySelectorAll('#tireSeg [data-tire]').forEach(b => b.classList.toggle('on', b.dataset.tire === S.tires));
    $('tireHint').textContent = TIRE_HINT[S.tires] || '';
  }
  document.querySelectorAll('#tireSeg [data-tire]').forEach(b => b.addEventListener('click', () => { S.tires = b.dataset.tire; syncTires(); persist(); }));
  function applyAllSettings() {
    if (S.tires !== 'drift') S.tires = 'grip';
    syncTires();
    bindings.forEach(([id, key, type, fn]) => {
      const el = $(id); if (type === 'check') el.checked = !!S[key]; else el.value = S[key];
      if (fn) fn(S[key]);
    });
  }
  bindings.forEach(([id, key, type, fn]) => {
    const el = $(id);
    el.addEventListener(type === 'check' ? 'change' : 'input', () => {
      S[key] = type === 'check' ? el.checked : (type === 'range' || type === 'selnum') ? parseFloat(el.value) : el.value;
      if (fn) fn(S[key]); persist();
    });
  });

  // ---------------- input ----------------
  const KEYMAP = { ArrowLeft: 'left', a: 'left', A: 'left', ArrowRight: 'right', d: 'right', D: 'right', ArrowUp: 'up', w: 'up', W: 'up', ArrowDown: 'down', s: 'down', S: 'down', ' ': 'hand' };
  addEventListener('keydown', e => {
    if (state === 'replay') { e.preventDefault(); endReplay(); return; }
    if (e.target && /INPUT|SELECT/.test(e.target.tagName) && e.key !== 'Escape') return;
    if (KEYMAP[e.key] && (e.key !== ' ' || (state === 'play' && !e.repeat))) { keys[KEYMAP[e.key]] = true; e.preventDefault(); }
    if (e.key === ' ' || e.key === 'Enter') { if (state === 'menu' && !$('menu').classList.contains('hidden')) { e.preventDefault(); start(); } else if (state === 'over') { e.preventDefault(); start(); } else if (state === 'replay') { e.preventDefault(); endReplay(); } else if (state === 'pause') resume(); }
    if (e.key === 'p' || e.key === 'P' || e.key === 'Escape') { if (state === 'play') pause(); else if (state === 'pause') resume(); }
    if (e.key === 'm' || e.key === 'M') { const on = Sound.vol.master > 0; S.master = on ? 0 : 0.8; $('sMaster').value = S.master; Sound.set('master', S.master); persist(); }
    if ((e.key === 'c' || e.key === 'C') && (state === 'play' || state === 'pause')) { camMode = (camMode + 1) % 4; S.cam = camMode; $('sCam').value = camMode; snapCam = true; persist(); pop(CAM_NAMES[camMode], 'cam'); }
  });
  addEventListener('keyup', e => { if (KEYMAP[e.key]) keys[KEYMAP[e.key]] = false; });
  addEventListener('blur', () => { Object.keys(keys).forEach(k => (keys[k] = false)); pause(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  document.querySelectorAll('[data-k]').forEach(b => {
    const k = b.dataset.k, set = v => e => { keys[k] = v; e.preventDefault(); };
    b.addEventListener('pointerdown', set(true)); ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => b.addEventListener(ev, set(false)));
    b.addEventListener('contextmenu', e => e.preventDefault());
  });

  // ---------------- buttons ----------------
  const click = (id, fn) => $(id).addEventListener('click', () => { Sound.init(); Sound.fx.click(); fn(); });
  click('bPlay', start); click('bGarage', () => { backTo = 'menu'; openGarage(); }); click('bSettings', () => { backTo = 'menu'; showScreen('settings'); }); click('bHow', () => { backTo = 'menu'; showScreen('how'); });
  click('bBoard', () => { backTo = 'menu'; Account.openBoard('score'); }); click('oBoard', () => { backTo = 'over'; Account.openBoard('score'); });
  document.querySelectorAll('[data-back]').forEach(b => b.addEventListener('click', () => {
    Sound.fx.click();
    if (state === 'garage') closeGarage(); else if (backTo === 'pause') showScreen('pause'); else if (backTo === 'over') showScreen('over'); else showScreen('menu');
  }));
  click('gPrev', () => { garageIdx = (garageIdx + Vehicles.PLAYER_CARS.length - 1) % Vehicles.PLAYER_CARS.length; previewCar(); renderGarage(); });
  click('gNext', () => { garageIdx = (garageIdx + 1) % Vehicles.PLAYER_CARS.length; previewCar(); renderGarage(); });
  $('gAction').addEventListener('click', () => {
    const def = Vehicles.PLAYER_CARS[garageIdx];
    if (!save.owned.includes(def.id)) { if (save.coins < def.price) return; save.coins -= def.price; save.owned.push(def.id); Sound.fx.buy(); }
    save.car = def.id; persist(); updateWallet(); renderGarage();
  });
  click('pResume', resume); click('pRestart', start); click('pSettings', () => { backTo = 'pause'; showScreen('settings'); }); click('pMenu', toMenu);
  click('oAgain', start); click('oGarage', () => { backTo = 'menu'; clearRun(); openGarage(); }); click('oMenu', toMenu);
  click('pauseBtn', pause); $('replayTag').addEventListener('click', endReplay);
  click('sReset', async () => {
    if (!confirm('Reset coins, cars, best score and settings?' + (Account.loggedIn ? ' Your online progress is reset too (leaderboard records stay).' : ''))) return;
    save.coins = 0; save.best = 0; save.owned = ['car']; save.car = 'car'; save.colors = {}; save.up = {}; save.wheel = {}; persist(); await Account.flush(); localStorage.removeItem('lph3d'); location.reload();
  });

  // ---------------- main loop ----------------
  applyAllSettings(); World.setTimeMode();
  setPlayer(save.car); toMenu();
  // ---- accounts: cloud save, leaderboard ----
  const refreshMenu = () => { setPlayer(save.car); $('mBest').textContent = save.best.toLocaleString(); updateWallet(); };
  Account.init({
    show: showScreen, refresh: refreshMenu, carName: id => (Vehicles.PLAYER_CARS.find(c => c.id === id) || { name: id || '-' }).name,
    getProfile: () => ({ coins: save.coins, best: save.best, owned: save.owned.slice(), car: save.car, colors: Object.assign({}, save.colors), up: JSON.parse(JSON.stringify(save.up)), wheel: JSON.parse(JSON.stringify(save.wheel)) }),
    applyProfile(d, bestServer) {
      const ids = Vehicles.PLAYER_CARS.map(c => c.id);
      if (d && typeof d === 'object') {
        if (Number.isFinite(d.coins) && d.coins >= 0) save.coins = Math.floor(d.coins);
        if (Array.isArray(d.owned)) save.owned = Array.from(new Set(['car'].concat(d.owned.filter(x => ids.includes(x)))));
        save.car = ids.includes(d.car) && save.owned.includes(d.car) ? d.car : 'car';
        if (d.colors && typeof d.colors === 'object') save.colors = Object.fromEntries(Object.entries(d.colors).filter(([k, v]) => ids.includes(k) && Number.isFinite(v)));
        save.up = {}; if (d.up && typeof d.up === 'object') for (const id of ids) { const u = d.up[id]; if (u && typeof u === 'object') save.up[id] = { engine: Math.max(0, Math.min(3, u.engine | 0)), tires: Math.max(0, Math.min(3, u.tires | 0)), handling: Math.max(0, Math.min(3, u.handling | 0)) }; }
        save.wheel = {}; if (d.wheel && typeof d.wheel === 'object') for (const id of ids) { const w = d.wheel[id]; if (w && typeof w === 'object') { const o = {}; if (['sport', 'std', 'steel'].includes(w.style)) o.style = w.style; if (Number.isFinite(w.rim)) o.rim = w.rim; if (Object.keys(o).length) save.wheel[id] = o; } }
        save.best = Math.max(d.best | 0, bestServer | 0);
      } else save.best = Math.max(save.best, bestServer | 0);
      persist(); refreshMenu();
    },
    resetProgress() { save.coins = 0; save.best = 0; save.owned = ['car']; save.car = 'car'; save.colors = {}; save.up = {}; save.wheel = {}; persist(); refreshMenu(); },
  });
  Account.prog(0.1, 'Loading...'); Account.boot();
  let last = performance.now(), fpsAcc = 0, fpsN = 0;
  function frame(now) {
    const raw = (now - last) / 1000; last = now; const dt = Math.min(0.05, raw);
    const ts = state === 'crash' && crashInfo ? (crashT < 0.25 ? 0.22 : Math.min(1, 0.22 + (crashT - 0.25) * 1.2)) : 1;   // slow motion on impact
    update(dt * ts); World.render();
    if (S.fps) { fpsAcc += raw; fpsN++; if (fpsAcc > 0.5) { $('fps').textContent = Math.round(fpsN / fpsAcc) + ' fps'; fpsAcc = 0; fpsN = 0; } }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  window.__game = { chase: { set purCd(v) { purCd = v; }, set spdCd(v) { spdCd = v; }, get pur() { return pur; }, get spd() { return spd; } }, get runT() { return runT; }, set runT(v) { runT = v; }, gameOver, showType: (t, c, sc) => { if (player) release(player); player = acquire(t, c); player.visible = true; player.scale.setScalar(sc || 1); }, gameOver0: 0, get px() { return px; }, get vx() { return vx; }, get psi() { return psi; }, get speedMs() { return speed; }, set god(v) { god = v; }, start, get state() { return state; }, get score() { return score(); }, World, save, setPlayer, keys, cars: () => cars, openGarage, cheat: n => { save.coins += n; updateWallet(); } };
})();
