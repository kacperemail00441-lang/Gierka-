/* Low-poly Highway - top-down driving game.
 * Rendering is plain Canvas 2D; every vehicle comes from js/models.js (flat-shaded polygons).
 *
 * World model: the player's car stays at a fixed screen Y (PY) and the world scrolls past.
 * Traffic cars have their own forward speed; on screen they move at (playerSpeed - carSpeed).
 */
(() => {
  'use strict';

  // ---------- constants (tweak freely) ----------
  const W = 480, H = 800;
  const LANES = 4, LANE_W = 70;
  const ROAD_W = LANES * LANE_W, ROAD_X = (W - ROAD_W) / 2;
  const PY = 640;                         // player's fixed screen Y
  const MAX_SPEED = 480, CRUISE = 230, MIN_SPEED = 90;
  const ROW = 80;                         // scenery row height
  const PLAYER = { w: 44, h: 84, hitW: 34, hitH: 74 };
  const SIZE = {
    car:       { w: 44, h: 84 },
    police:    { w: 44, h: 84 },
    ambulance: { w: 48, h: 100 },
    truck:     { w: 52, h: 132 },
    bus:       { w: 54, h: 156 },
  };
  const CAR_COLORS = ['#ef4444', '#22c55e', '#f59e0b', '#a855f7', '#14b8a6', '#e5e7eb', '#fb7185', '#60a5fa', '#84cc16'];
  const PLAYER_COLORS = ['#3b82f6', '#ef4444', '#22c55e', '#f59e0b', '#a855f7', '#e5e7eb'];

  // ---------- helpers ----------
  const $ = id => document.getElementById(id);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rand = (a, b) => a + Math.random() * (b - a);
  const hash = (a, b = 0) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
  const laneX = i => ROAD_X + LANE_W * (i + 0.5);
  const rgb = (c, s) => `rgb(${clamp(Math.round(c[0] * s), 0, 255)},${clamp(Math.round(c[1] * s), 0, 255)},${clamp(Math.round(c[2] * s), 0, 255)})`;

  const canvas = $('game'), ctx = canvas.getContext('2d');
  let scale = 1;
  function resize() {
    const r = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    scale = (r.width / W) * dpr;
    canvas.width = Math.round(W * scale);
    canvas.height = Math.round(H * scale);
  }
  window.addEventListener('resize', resize);

  function poly(pts, fill) {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.fillStyle = fill; ctx.fill();
    ctx.strokeStyle = fill; ctx.lineWidth = 0.8; ctx.stroke(); // hides hairline seams between facets
  }
  function rr(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  // ---------- storage ----------
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } },
  };
  let best = +store.get('lph_best', 0);
  let playerColor = store.get('lph_color', PLAYER_COLORS[0]);

  // ---------- audio (tiny WebAudio synth, no files needed) ----------
  const Sfx = {
    ctx: null, on: store.get('lph_sound', '1') === '1', eng: null,
    init() {
      if (this.ctx) return;
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        this.ctx = new AC();
        const o = this.ctx.createOscillator(), g = this.ctx.createGain(), f = this.ctx.createBiquadFilter();
        o.type = 'sawtooth'; f.type = 'lowpass'; f.frequency.value = 320; g.gain.value = 0;
        o.connect(f); f.connect(g); g.connect(this.ctx.destination); o.start();
        this.eng = { o, g };
      } catch (e) { /* audio unsupported */ }
    },
    update(speed, active) {
      if (!this.eng) return;
      const t = this.ctx.currentTime;
      this.eng.o.frequency.setTargetAtTime(42 + speed * 0.2, t, 0.06);
      this.eng.g.gain.setTargetAtTime(this.on && active ? 0.045 : 0, t, 0.1);
    },
    crash() {
      if (!this.ctx || !this.on) return;
      const c = this.ctx, len = Math.floor(c.sampleRate * 0.6), buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
      const s = c.createBufferSource(), g = c.createGain(); s.buffer = buf; g.gain.value = 0.5;
      s.connect(g); g.connect(c.destination); s.start();
    },
    beep() {
      if (!this.ctx || !this.on) return;
      const c = this.ctx, o = c.createOscillator(), g = c.createGain();
      o.type = 'square'; o.frequency.value = 880; g.gain.setValueAtTime(0.05, c.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.12);
      o.connect(g); g.connect(c.destination); o.start(); o.stop(c.currentTime + 0.13);
    },
    toggle() { this.on = !this.on; store.set('lph_sound', this.on ? '1' : '0'); $('mute').textContent = this.on ? '🔊' : '🔇'; },
  };

  // ---------- input ----------
  const keys = { left: false, right: false, up: false, down: false };
  const KEYMAP = { ArrowLeft: 'left', a: 'left', A: 'left', ArrowRight: 'right', d: 'right', D: 'right', ArrowUp: 'up', w: 'up', W: 'up', ArrowDown: 'down', s: 'down', S: 'down' };
  window.addEventListener('keydown', e => {
    if (KEYMAP[e.key]) { keys[KEYMAP[e.key]] = true; e.preventDefault(); }
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (state === 'menu' || state === 'over') start();
      else if (state === 'pause') state = 'play';
    }
    if (e.key === 'p' || e.key === 'P' || e.key === 'Escape') togglePause();
    if (e.key === 'm' || e.key === 'M') Sfx.toggle();
  });
  window.addEventListener('keyup', e => { if (KEYMAP[e.key]) keys[KEYMAP[e.key]] = false; });
  window.addEventListener('blur', () => { Object.keys(keys).forEach(k => (keys[k] = false)); if (state === 'play') state = 'pause'; });
  document.querySelectorAll('[data-k]').forEach(b => {
    const k = b.dataset.k;
    const set = v => e => { keys[k] = v; e.preventDefault(); };
    b.addEventListener('pointerdown', set(true));
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => b.addEventListener(ev, set(false)));
    b.addEventListener('contextmenu', e => e.preventDefault());
  });
  function togglePause() { if (state === 'play') state = 'pause'; else if (state === 'pause') state = 'play'; }

  // ---------- game state ----------
  let state = 'menu';        // menu | play | pause | crash | over
  let dist = 0, speed = CRUISE, px = laneX(2), vx = 0, prot = 0, spin = 0;
  let bonus = 0, combo = 0, comboT = 0, shake = 0, crashT = 0, time = 0, spawnAcc = 0, spawnGap = 300;
  let cars = [], particles = [], popups = [];

  const score = () => Math.floor(dist / 30) + bonus;

  function resetWorld() {
    dist = 0; speed = CRUISE; px = laneX(2); vx = 0; prot = 0; spin = 0;
    bonus = 0; combo = 0; comboT = 0; shake = 0; crashT = 0; spawnAcc = 0; spawnGap = 300;
    cars = []; particles = []; popups = [];
    for (let i = 0; i < 9; i++) spawnCar(-300 + Math.random() * (PY - 260 + 300), true);
  }

  function start() {
    Sfx.init();
    if (Sfx.ctx && Sfx.ctx.state === 'suspended') Sfx.ctx.resume();
    resetWorld();
    state = 'play';
    $('menu').classList.add('hidden');
    $('over').classList.add('hidden');
  }

  // ---------- traffic ----------
  function laneFree(lane, y, h, ignore) {
    return !cars.some(c => c !== ignore && c.lane === lane && Math.abs(c.y - y) < (c.h + h) / 2 + 90);
  }
  function spawnCar(y0, init) {
    const r = Math.random();
    let type = 'car';
    if (r > 0.93) type = 'ambulance'; else if (r > 0.86) type = 'police'; else if (r > 0.74) type = 'bus'; else if (r > 0.57) type = 'truck';
    const s = SIZE[type];
    const y = y0 !== undefined ? y0 : -s.h / 2 - 30;
    const order = [0, 1, 2, 3].sort(() => Math.random() - 0.5);
    for (const lane of order) {
      if ((type === 'truck' || type === 'bus') && lane < 2) continue;
      if ((type === 'ambulance' || type === 'police') && lane > 1) continue;
      if (!laneFree(lane, y, s.h)) continue;
      if (init && y > PY - 320 && Math.abs(laneX(lane) - px) < LANE_W * 0.9) continue;
      // never wall off the whole road: keep at least one open lane in this band
      let blocked = 0;
      for (let l = 0; l < LANES; l++) if (l !== lane && cars.some(c => c.lane === l && Math.abs(c.y - y) < 220)) blocked++;
      if (blocked > LANES - 2) continue;
      let base = 150 + (LANES - 1 - lane) * 28 + rand(0, 25);
      if (type === 'truck') base = rand(115, 150);
      if (type === 'bus') base = rand(140, 170);
      if (type === 'ambulance' || type === 'police') base = rand(270, 300);
      cars.push({
        type, color: CAR_COLORS[Math.floor(Math.random() * CAR_COLORS.length)],
        lane, x: laneX(lane), y, w: s.w, h: s.h, base, speed: base, nm: false, rot: 0, chT: rand(3, 8),
      });
      return;
    }
  }

  function updateTraffic(dt) {
    cars.sort((a, b) => a.y - b.y); // ahead (small y) first
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      c.speed = c.base;
      for (let j = i - 1; j >= 0; j--) {          // nearest car ahead in my lane -> follow it
        const a = cars[j];
        if (Math.abs(a.x - c.x) < LANE_W * 0.6) {
          if (c.y - a.y - (c.h + a.h) / 2 < 50) c.speed = Math.min(c.speed, a.speed);
          break;
        }
      }
      // occasional lane change
      c.chT -= dt;
      if (c.chT <= 0) {
        c.chT = rand(3, 8);
        if (c.type !== 'ambulance' && Math.random() < 0.3) {
          const t = c.lane + (Math.random() < 0.5 ? -1 : 1);
          const nearPlayer = Math.abs(c.y - PY) < 140 && Math.abs(px - laneX(t)) < LANE_W;
          if (t >= 0 && t < LANES && !nearPlayer && laneFree(t, c.y, c.h, c)) c.lane = t;
        }
      }
      const tx = laneX(c.lane);
      c.x += (tx - c.x) * Math.min(1, dt * 3);
      c.rot = clamp((tx - c.x) * 0.012, -0.25, 0.25);
      c.y += (speed - c.speed) * dt;
    }
    cars = cars.filter(c => c.y < H + 250 && c.y > -600);
    spawnAcc += speed * dt;
    if (spawnAcc >= spawnGap) { spawnAcc = 0; spawnGap = rand(260, 420) / (1 + dist / 40000); spawnCar(); }
  }

  // ---------- effects ----------
  function debris(x, y, color, n) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, v = rand(60, 260);
      particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - speed * 0.3, rot: rand(0, 6), vr: rand(-8, 8), life: rand(0.5, 1.2), s: rand(3, 9), color: Models.shade(color, rand(0.6, 1.3)) });
    }
  }
  function sparks(x, y) {
    for (let i = 0; i < 2; i++) particles.push({ x, y, vx: rand(-40, 40), vy: rand(40, 140), rot: 0, vr: 0, life: 0.3, s: 2.5, color: '#ffd35a' });
  }
  function popup(text, x, y) { popups.push({ text, x, y, t: 0 }); }

  function crash(hit) {
    state = 'crash'; crashT = 0; shake = 18; spin = (Math.random() < 0.5 ? -1 : 1) * rand(2.5, 4.5);
    hit.speed *= 0.5; hit.base *= 0.5;
    debris(px, PY, playerColor, 22); debris(hit.x, hit.y, hit.color, 10);
    Sfx.crash();
    const s = score();
    if (s > best) { best = s; store.set('lph_best', best); }
  }

  // ---------- update ----------
  function update(dt) {
    time += dt;
    if (state === 'pause') return;

    if (state === 'play') {
      const target = keys.up ? MAX_SPEED : keys.down ? MIN_SPEED : CRUISE;
      const rate = keys.up ? 150 : keys.down ? 380 : 90;
      speed += clamp(target - speed, -rate * dt, rate * dt);
      const st = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
      vx += (st * 260 - vx) * Math.min(1, dt * 8);
      px += vx * dt;
      const lo = ROAD_X + 24, hi = ROAD_X + ROAD_W - 24;
      if (px < lo || px > hi) {                    // scraping the barrier
        px = clamp(px, lo, hi); vx = 0;
        speed = Math.max(MIN_SPEED, speed - 160 * dt); shake = Math.max(shake, 2.5);
        sparks(px < W / 2 ? lo - 14 : hi + 14, PY + rand(-30, 30));
      }
      prot = clamp(vx / 260, -1, 1) * 0.18;
    } else if (state === 'menu') {
      speed = CRUISE; prot = 0;
    } else if (state === 'crash') {
      crashT += dt;
      speed *= 1 - Math.min(1, dt * 2.5);
      px = clamp(px + vx * dt, ROAD_X + 18, ROAD_X + ROAD_W - 18); vx *= 1 - Math.min(1, dt * 1.5);
      prot += spin * dt; spin *= 1 - Math.min(1, dt * 2.5);
      if (crashT > 1.1) {
        state = 'over';
        $('finalScore').textContent = score().toLocaleString();
        $('bestScore').textContent = best.toLocaleString();
        $('over').classList.remove('hidden');
      }
    } else if (state === 'over') {
      speed *= 1 - Math.min(1, dt * 2);
    }

    dist += speed * dt;
    updateTraffic(dt);
    comboT = Math.max(0, comboT - dt); if (comboT === 0) combo = 0;

    if (state === 'play') {
      for (const c of cars) {
        const dy = Math.abs(c.y - PY), dx = Math.abs(c.x - px);
        if (dy < (c.h - 10 + PLAYER.hitH) / 2 && dx < (c.w - 8 + PLAYER.hitW) / 2) { crash(c); break; }
        // near miss: squeezed past a car with a hair's breadth to spare
        if (!c.nm && dy < (c.h + PLAYER.h) / 2 - 6 && dx - (c.w + PLAYER.w) / 2 < 14) {
          c.nm = true; combo = comboT > 0 ? combo + 1 : 1; comboT = 2.5;
          const pts = 20 * combo; bonus += pts; Sfx.beep();
          popup(combo > 1 ? `NEAR MISS +${pts}  x${combo}` : `NEAR MISS +${pts}`, px, PY - 70);
        }
      }
    }

    for (const p of particles) { p.x += p.vx * dt; p.y += (p.vy + speed * 0.6) * dt; p.rot += p.vr * dt; p.life -= dt; }
    particles = particles.filter(p => p.life > 0);
    for (const p of popups) { p.t += dt; p.y -= 30 * dt; }
    popups = popups.filter(p => p.t < 1.4);
    shake = Math.max(0, shake - dt * 30);
    Sfx.update(speed, state === 'play');
  }

  // ---------- drawing ----------
  const GREEN = [143, 184, 90];
  function drawGround() {
    ctx.fillStyle = rgb(GREEN, 1); ctx.fillRect(0, 0, W, H);
    const first = Math.floor((dist + PY - H - ROW) / ROW), last = Math.ceil((dist + PY + ROW) / ROW);
    const cw = ROAD_X / 3;
    for (let n = first; n <= last; n++) {
      const top = PY - (n * ROW - dist) - ROW;
      for (let side = 0; side < 2; side++) for (let c = 0; c < 3; c++) {
        const x0 = (side === 0 ? 0 : ROAD_X + ROAD_W) + c * cw;
        const a = 0.86 + hash(n * 7 + c, side + 1) * 0.3, b = 0.86 + hash(n * 7 + c, side + 9) * 0.3;
        poly([[x0 - 0.5, top - 0.5], [x0 + cw + 0.5, top - 0.5], [x0 - 0.5, top + ROW + 0.5]], rgb(GREEN, a));
        poly([[x0 + cw + 0.5, top - 0.5], [x0 + cw + 0.5, top + ROW + 0.5], [x0 - 0.5, top + ROW + 0.5]], rgb(GREEN, b));
      }
    }
  }

  function drawRoad() {
    // asphalt with subtle low-poly patches
    ctx.fillStyle = '#3c414c'; ctx.fillRect(ROAD_X, 0, ROAD_W, H);
    const first = Math.floor((dist + PY - H - ROW) / ROW), last = Math.ceil((dist + PY + ROW) / ROW);
    for (let n = first; n <= last; n++) {
      const top = PY - (n * ROW - dist) - ROW;
      for (let c = 0; c < LANES; c++) {
        const x0 = ROAD_X + c * LANE_W, h = hash(n * 3 + c, 5);
        if (h > 0.5) poly([[x0, top], [x0 + LANE_W, top], [x0, top + ROW]], `rgba(255,255,255,${(h - 0.5) * 0.05})`);
        else poly([[x0 + LANE_W, top], [x0 + LANE_W, top + ROW], [x0, top + ROW]], `rgba(0,0,0,${(0.5 - h) * 0.12})`);
      }
    }
    // edge lines
    ctx.fillStyle = '#f2f2f2';
    ctx.fillRect(ROAD_X + 5, 0, 3, H); ctx.fillRect(ROAD_X + ROAD_W - 8, 0, 3, H);
    // lane dashes (scroll with distance)
    const off = dist % 80;
    for (let i = 1; i < LANES; i++) for (let y = off - 80; y < H; y += 80) ctx.fillRect(ROAD_X + i * LANE_W - 1.5, y, 3, 36);
    // guard rails
    for (const x of [ROAD_X - 10, ROAD_X + ROAD_W + 4]) {
      ctx.fillStyle = 'rgba(0,0,0,.2)'; ctx.fillRect(x + (x < W / 2 ? -3 : 3), 0, 6, H);
      ctx.fillStyle = '#b8c0cb'; ctx.fillRect(x, 0, 6, H);
      ctx.fillStyle = '#7c8591';
      const po = dist % 40;
      for (let y = po - 40; y < H; y += 40) ctx.fillRect(x - 1, y, 8, 4);
    }
  }

  function drawTree(x, y, r, seed) {
    ctx.fillStyle = 'rgba(25,45,20,.22)';
    ctx.beginPath(); ctx.ellipse(x + r * 0.55, y + r * 0.6, r, r * 0.85, 0, 0, 6.283); ctx.fill();
    const base = [78, 148, 62], layers = [[1, 0, 0], [0.6, 0.45, 0.14]];
    for (const [k, rotAdd, lift] of layers) {
      const n = 7, rot = seed * 6.283 + rotAdd, cx = x - lift * r * 0.5, cy = y - lift * r * 0.5;
      for (let i = 0; i < n; i++) {
        const a0 = rot + (i / n) * 6.283, a1 = rot + ((i + 1) / n) * 6.283, am = (a0 + a1) / 2;
        const lit = 0.72 + 0.4 * Math.cos(am + 2.356) + lift * 0.6;
        poly([[cx, cy], [cx + Math.cos(a0) * r * k, cy + Math.sin(a0) * r * k], [cx + Math.cos(a1) * r * k, cy + Math.sin(a1) * r * k]], rgb(base, lit));
      }
    }
  }
  function drawRock(x, y, r, seed) {
    const pts = [];
    for (let i = 0; i < 6; i++) { const a = (i / 6) * 6.283 + seed, rr2 = r * (0.7 + hash(seed * 9, i) * 0.4); pts.push([x + Math.cos(a) * rr2, y + Math.sin(a) * rr2 * 0.8]); }
    for (let i = 0; i < 6; i++) poly([[x - r * 0.1, y - r * 0.1], pts[i], pts[(i + 1) % 6]], rgb([150, 154, 160], 0.7 + 0.45 * Math.cos((i / 6) * 6.283 + 2.4)));
  }
  function drawScenery() {
    const first = Math.floor((dist + PY - H - 100) / ROW), last = Math.ceil((dist + PY + 100) / ROW);
    for (let n = first; n <= last; n++) {
      const sy = PY - (n * ROW - dist);
      for (let side = 0; side < 2; side++) {
        const h = hash(n, side * 5 + 3);
        if (h < 0.55) continue;
        const r = 12 + hash(n, side + 20) * 10, u = hash(n, side + 40);
        const x = side === 0 ? 16 + u * (ROAD_X - 52) : ROAD_X + ROAD_W + 36 + u * (ROAD_X - 52);
        const y = sy + (hash(n, side + 60) - 0.5) * 60;
        if (h > 0.92) drawRock(x, y, r * 0.7, h * 10); else drawTree(x, y, r, h * 7);
      }
    }
  }

  function drawVehicle(type, color, x, y, rot) {
    const s = SIZE[type], sx = s.w / 2.2, sy = s.h / 2;
    ctx.save(); ctx.translate(x, y);
    ctx.save(); ctx.translate(7, 9); ctx.rotate(rot); ctx.fillStyle = 'rgba(0,0,0,.28)'; rr(-s.w / 2, -s.h / 2, s.w, s.h, 9); ctx.fill(); ctx.restore();
    ctx.rotate(rot);
    for (const q of Models.build(type, color, time)) poly(q.p.map(([a, b]) => [a * sx, b * sy]), q.fill);
    ctx.restore();
  }

  function drawGantries() {
    const first = Math.floor((dist + PY - H - 60) / ROW), last = Math.ceil((dist + PY + 60) / ROW);
    const texts = ['EXIT 12  ·  500 m', 'CITY CENTRE  →', 'AIRPORT  ↑  3 km', 'NEXT SERVICES 12 km'];
    for (let n = first; n <= last; n++) {
      if (n <= 0 || n % 30 !== 0) continue;
      const sy = PY - (n * ROW - dist);
      ctx.fillStyle = 'rgba(0,0,0,.22)'; ctx.fillRect(ROAD_X - 2, sy + 10, ROAD_W + 24, 14);
      ctx.fillStyle = '#8b94a1'; ctx.fillRect(ROAD_X - 24, sy - 8, 12, 18); ctx.fillRect(ROAD_X + ROAD_W + 12, sy - 8, 12, 18);
      ctx.fillStyle = '#9aa3b0'; ctx.fillRect(ROAD_X - 12, sy - 5, ROAD_W + 24, 10);
      ctx.fillStyle = '#c1c8d2'; ctx.fillRect(ROAD_X - 12, sy - 5, ROAD_W + 24, 4);
      const pw = 220, ph = 28, x = W / 2 - pw / 2;
      ctx.fillStyle = '#1f6fb5'; ctx.fillRect(x, sy - ph / 2, pw, ph);
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.strokeRect(x + 2, sy - ph / 2 + 2, pw - 4, ph - 4);
      ctx.fillStyle = '#fff'; ctx.font = 'bold 13px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(texts[Math.floor(hash(n) * texts.length)], W / 2, sy + 1);
    }
  }

  function drawParticles() {
    for (const p of particles) {
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.globalAlpha = clamp(p.life / 0.4, 0, 1);
      poly([[0, -p.s], [-p.s * 0.9, p.s * 0.7], [p.s * 0.9, p.s * 0.7]], p.color);
      ctx.restore();
    }
  }

  function drawHUD() {
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = 'rgba(15,18,24,.65)'; rr(12, 12, 150, 56, 10); ctx.fill();
    ctx.fillStyle = '#9fb0c6'; ctx.font = '600 11px system-ui, sans-serif'; ctx.textAlign = 'left';
    ctx.fillText('SCORE', 24, 31); ctx.fillText('BEST', 100, 31);
    ctx.fillStyle = '#fff'; ctx.font = '700 22px system-ui, sans-serif'; ctx.fillText(score().toLocaleString(), 24, 56);
    ctx.fillStyle = '#ffd35a'; ctx.font = '700 16px system-ui, sans-serif'; ctx.fillText(Math.max(best, score()).toLocaleString(), 100, 55);

    ctx.fillStyle = 'rgba(15,18,24,.65)'; rr(W - 132, 12, 120, 56, 10); ctx.fill();
    ctx.fillStyle = '#9fb0c6'; ctx.font = '600 11px system-ui, sans-serif'; ctx.textAlign = 'right'; ctx.fillText('KM/H', W - 24, 31);
    ctx.fillStyle = '#fff'; ctx.font = '700 22px system-ui, sans-serif'; ctx.fillText(Math.round(speed * 0.45), W - 24, 56);
    ctx.fillStyle = 'rgba(255,255,255,.15)'; rr(W - 122, 60, 62, 4, 2); ctx.fill();
    ctx.fillStyle = speed > 400 ? '#ff6b6b' : '#5ad1ff'; rr(W - 122, 60, 62 * (speed / MAX_SPEED), 4, 2); ctx.fill();

    for (const p of popups) {
      ctx.globalAlpha = clamp(1.4 - p.t, 0, 1); ctx.textAlign = 'center';
      ctx.fillStyle = '#fff'; ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = 3; ctx.font = '800 15px system-ui, sans-serif';
      ctx.strokeText(p.text, p.x, p.y); ctx.fillText(p.text, p.x, p.y); ctx.globalAlpha = 1;
    }
    if (state === 'pause') {
      ctx.fillStyle = 'rgba(10,12,16,.6)'; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.font = '800 38px system-ui, sans-serif'; ctx.fillText('PAUSED', W / 2, H / 2);
      ctx.font = '500 15px system-ui, sans-serif'; ctx.fillText('Press P, Esc or Space to resume', W / 2, H / 2 + 30);
    }
  }

  let vignette = null;
  function draw() {
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.save();
    if (shake > 0) ctx.translate(rand(-shake, shake) * 0.4, rand(-shake, shake) * 0.4);
    drawGround(); drawRoad(); drawScenery();

    // speed lines
    if (speed > 330) {
      ctx.strokeStyle = `rgba(255,255,255,${clamp((speed - 330) / 700, 0, 0.2)})`; ctx.lineWidth = 2;
      for (let k = 0; k < 12; k++) {
        const x = hash(k, 3) * W, y = ((dist * 1.5 + k * 97) % (H + 240)) - 120;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + 30 + speed * 0.1); ctx.stroke();
      }
    }
    // vehicles, back to front so tall ones overlap correctly
    for (const c of cars) drawVehicle(c.type, c.color, c.x, c.y, c.rot);
    if (state !== 'over' || true) drawVehicle('car', playerColor, px, PY, prot);
    drawGantries(); drawParticles();
    ctx.restore();

    if (!vignette) {
      vignette = ctx.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, H * 0.75);
      vignette.addColorStop(0, 'rgba(0,0,0,0)'); vignette.addColorStop(1, 'rgba(0,0,0,.35)');
    }
    ctx.fillStyle = vignette; ctx.fillRect(0, 0, W, H);
    if (state !== 'menu') drawHUD();
  }

  // ---------- menu wiring ----------
  const sw = $('swatches');
  PLAYER_COLORS.forEach(c => {
    const b = document.createElement('button');
    b.className = 'swatch' + (c === playerColor ? ' sel' : ''); b.style.background = c; b.setAttribute('aria-label', 'Car colour ' + c);
    b.addEventListener('click', () => {
      playerColor = c; store.set('lph_color', c);
      sw.querySelectorAll('.swatch').forEach(x => x.classList.remove('sel')); b.classList.add('sel');
    });
    sw.appendChild(b);
  });
  $('startBtn').addEventListener('click', start);
  $('againBtn').addEventListener('click', start);
  $('mute').addEventListener('click', () => { Sfx.init(); Sfx.toggle(); });
  $('mute').textContent = Sfx.on ? '🔊' : '🔇';
  document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'play') state = 'pause'; });

  // ---------- main loop ----------
  resize();
  resetWorld();
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    update(dt); draw();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  window.__lph = { start, get state() { return state; }, get score() { return score(); } }; // handy for debugging
})();
