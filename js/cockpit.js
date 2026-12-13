/* First-person cockpit: low-poly interiors (one per car type), steering wheel that turns with the car, animated arms/hands,
 * working gauges (speedo, tacho, gear), centre display, wipers, and a right-hand gear-change animation.
 * Interiors: sedan (hatchback + taxi), suv (pickup), sports, police. Car-local space: x right, y up, front = -Z. Driver sits on the left.
 * (Three.js r149 global THREE)
 */
const Cockpit = (() => {
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const sstep = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

  // these are re-pointed per car (setCar); arms keep references to SH_L / SH_R so they are mutated in place
  const EYE = V(-0.42, 1.17, 0.05), WHEEL_C = V(-0.42, 0.86, -0.42), SH_L = V(-0.64, 0.98, 0.14), SH_R = V(-0.2, 0.98, 0.14), KNOB_BASE = V(-0.07, 0.77, -0.42);
  let WHEEL_TILT = -0.5, WHEEL_R = 0.185, STICK_LEN = 0.14;
  const M4 = new THREE.Matrix4();

  const mat = (c, o = {}) => new THREE.MeshStandardMaterial(Object.assign({ color: c, flatShading: true, roughness: 0.85, metalness: 0.05 }, o));
  const MT = {
    dark: mat(0x15181d), black: mat(0x0b0c0e), plastic: mat(0x3a404a), metal: mat(0xaab2bd, { metalness: 0.6, roughness: 0.35 }),
    skin: mat(0xc99070, { roughness: 0.7 }), sleeve: mat(0x2b3c58), cuff: mat(0xe9edf2), watch: mat(0x22262d, { metalness: 0.5 }),
    trim: mat(0x3b82f6), body: mat(0x3b82f6, { roughness: 0.45, metalness: 0.25 }), mirror: mat(0xb9c4d0, { metalness: 0.8, roughness: 0.2 }),
    wiper: mat(0x0e1013), glow: new THREE.MeshBasicMaterial({ color: 0xfff1c9 }),
  };

  // ---------- per-car configuration ----------
  // Y shifts everything that sits at "dash height" (SUV sits higher, sports car lower).
  const KIND = { car: 'sedan', taxi: 'taxi', pickup: 'suv', sports: 'sports', police: 'police' };
  const CFG = {
    sedan:  { Y: 0,     roofX: 0,    R: 0.185, tilt: -0.5,  stick: 0.14, screen: [0.36, 0.22], cluS: 1,    pillar: 0.035, rake: 0.915, wheel: 'sedan',
              pal: { top: 0x24282f, low: 0x3c424c, seat: 0x4c5565, seat2: 0x394050, carpet: 0x25272b, ins: 0xa7afba, liner: 0x9aa1ab }, dial: { face: '#0c0e12', ring: '#2b323c', tick: '#e8edf3', num: '#e8edf3', label: '#7e8a99', needle: 0xff5a1f } },
    suv:    { Y: 0.12,  roofX: 0.06, R: 0.19,  tilt: -0.5, stick: 0.17, screen: [0.44, 0.27], cluS: 1.1,  pillar: 0.055, rake: 0.8, wheel: 'suv',
              pal: { top: 0x2c2a27, low: 0x5b4836, seat: 0x93704a, seat2: 0x6e5236, carpet: 0x2a2622, ins: 0x4a3322, liner: 0xb7a68c }, dial: { face: '#14110d', ring: '#7a5430', tick: '#f3e6cf', num: '#f3e6cf', label: '#b49a73', needle: 0xff9a1f } },
    sports: { Y: -0.12, roofX: 0,    R: 0.17,  tilt: -0.62, stick: 0.105, screen: [0.3, 0.17], cluS: 1.08, pillar: 0.03,  rake: 1.1, wheel: 'sport',
              pal: { top: 0x121317, low: 0x1b1c21, seat: 0x1b1c20, seat2: 0x101114, carpet: 0x0e0e10, ins: 0x2a2d33, liner: 0x17181c }, dial: { face: '#07080a', ring: '#a8101e', tick: '#ffffff', num: '#ffd23f', label: '#9aa0a8', needle: 0xff2b2b } },
    police: { Y: 0,     roofX: 0,    R: 0.185, tilt: -0.5,  stick: 0.14, screen: [0.36, 0.23], cluS: 1,    pillar: 0.04,  rake: 0.915, wheel: 'police',
              pal: { top: 0x16191f, low: 0x2a2f38, seat: 0x1d2025, seat2: 0x14161a, carpet: 0x1a1c20, ins: 0x6a737f, liner: 0x7e8590 }, dial: { face: '#070b14', ring: '#1d3f86', tick: '#cfe3ff', num: '#cfe3ff', label: '#7b93b8', needle: 0x38b6ff } },
  };
  CFG.taxi = Object.assign({}, CFG.sedan, { wheel: 'sedan', pal: { top: 0x2a2a2a, low: 0x5a5444, seat: 0x7a735f, seat2: 0x5d574a, carpet: 0x2b2a26, ins: 0xc8b24a, liner: 0xb9b19a } });

  let root, S, wheelG, rim, stickG, knob, shaftM, needleS, needleT, gearMat, gearCtx, gearTex, dispCtx, dispTex, dispKey = '';
  let dialS, dialT, dialUnit = '', clu, dsp, dspFace, curKind = '', cfg = CFG.sedan, accent = 0x3b82f6, dialTh = CFG.sedan.dial, kindName = 'sedan';
  let light, arms = [], wipers = [], wiperPhase = 0; const blind = {};
  let fx = { bar: [], leds: [], shift: [], meter: null };
  const shiftS = { t: 9, dur: 0.95, from: 2, to: 2 };
  let knobXZ = { x: 0, z: 0 };
  let wheelAng = 0, fare = 3.2, meterKey = '';

  const orient = (obj, from, to, up = V(0, 1, 0)) => { M4.lookAt(to, from, up); obj.quaternion.setFromRotationMatrix(M4); };
  function bar(p1, p2, thick, material, parent = S) {
    const g = new THREE.BoxGeometry(thick, thick, 1); g.translate(0, 0, 0.5);
    const m = new THREE.Mesh(g, material); m.position.copy(p1); orient(m, p1, p2); m.scale.z = p1.distanceTo(p2); parent.add(m); return m;
  }
  const box = (w, h, d, material, x, y, z, parent = S) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material); m.position.set(x, y, z); parent.add(m); return m; };
  // tapered box: the top face is scaled in x / z, giving soft, chamfered low-poly shapes (seats, dash pads, armrests)
  function tbox(w, h, d, material, x, y, z, sx = 0.86, sz = 0.9, parent = S) {
    const g = new THREE.BoxGeometry(w, h, d), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) { p.setX(i, p.getX(i) * sx); p.setZ(i, p.getZ(i) * sz); }
    const m = new THREE.Mesh(g, material); m.position.set(x, y, z); parent.add(m); return m;
  }
  const cyl = (r1, r2, h, material, x, y, z, parent = S, seg = 8, axis = 'y') => {
    const g = new THREE.CylinderGeometry(r1, r2, h, seg); if (axis === 'z') g.rotateX(Math.PI / 2); if (axis === 'x') g.rotateZ(Math.PI / 2);
    const m = new THREE.Mesh(g, material); m.position.set(x, y, z); parent.add(m); return m;
  };

  // ---------- dial textures ----------
  function dialTexture(kind, unit, th = dialTh) {
    const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d'), R = 120;
    x.fillStyle = th.face; x.beginPath(); x.arc(128, 128, 126, 0, 6.2832); x.fill();
    x.strokeStyle = th.ring; x.lineWidth = 8; x.beginPath(); x.arc(128, 128, 121, 0, 6.2832); x.stroke();
    const spec = kind === 'speed' ? (unit === 'mph' ? { max: 160, minor: 10, major: 20, label: 'MPH' } : { max: 240, minor: 10, major: 20, label: 'KM/H' }) : { max: 8, minor: 0.5, major: 1, label: 'x1000 RPM' };
    const pos = (f, r) => { const a = (-135 + f * 270) * Math.PI / 180; return [128 + Math.sin(a) * r, 128 - Math.cos(a) * r]; };
    for (let v = 0; v <= spec.max + 1e-6; v += spec.minor) {
      const f = v / spec.max, major = Math.abs(v / spec.major - Math.round(v / spec.major)) < 1e-6, red = kind === 'rpm' && v >= 7;
      const [x1, y1] = pos(f, R), [x2, y2] = pos(f, R - (major ? 16 : 8));
      x.strokeStyle = red ? '#ff4d4d' : th.tick; x.lineWidth = major ? 4 : 2; x.beginPath(); x.moveTo(x1, y1); x.lineTo(x2, y2); x.stroke();
      if (major && (kind === 'rpm' || Math.round(v / spec.major) % 2 === 0)) { const [tx, ty] = pos(f, R - 34); x.fillStyle = red ? '#ff6b6b' : th.num; x.font = 'bold 20px system-ui, Arial'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(String(Math.round(v)), tx, ty); }
    }
    x.fillStyle = th.label; x.font = 'bold 15px system-ui, Arial'; x.textAlign = 'center'; x.fillText(spec.label, 128, 188);
    const t = new THREE.CanvasTexture(c); t.anisotropy = 4; return t;
  }
  function makeDial(kind, x, parent) {
    const g = new THREE.Group(); g.position.set(x, 0, 0.052); parent.add(g);
    const face = new THREE.Mesh(new THREE.CircleGeometry(0.075, 24), new THREE.MeshBasicMaterial({ map: dialTexture(kind, 'kmh'), color: 0xdddddd }));
    g.add(face);
    const ng = new THREE.Group(); ng.position.z = 0.003; g.add(ng);
    const nGeo = new THREE.BoxGeometry(0.006, 0.07, 0.003); nGeo.translate(0, 0.024, 0);
    const nm = new THREE.MeshBasicMaterial({ color: 0xff5a1f }); ng.add(new THREE.Mesh(nGeo, nm));
    ng.add(new THREE.Mesh(new THREE.CircleGeometry(0.01, 8), new THREE.MeshBasicMaterial({ color: 0x20242b })));
    return { face, needle: ng, nm };
  }
  function gearCanvas(g) {
    gearCtx.clearRect(0, 0, 64, 64); gearCtx.fillStyle = '#0c0e12'; gearCtx.fillRect(0, 0, 64, 64);
    gearCtx.fillStyle = '#7fdcff'; gearCtx.font = 'bold 44px system-ui, Arial'; gearCtx.textAlign = 'center'; gearCtx.textBaseline = 'middle'; gearCtx.fillText(String(g), 32, 36); gearTex.needsUpdate = true;
  }

  // ---------- hands / arms ----------
  function makeHand(side) {      // fingers point +Z, back of hand +Y, thumb on +X for left hand / -X for right hand
    const h = new THREE.Group();
    box(0.088, 0.03, 0.09, MT.skin, 0, 0, 0.045, h);
    box(0.092, 0.034, 0.03, MT.skin, 0, 0.002, 0.08, h);       // knuckles
    [[-0.032, 0.05], [-0.011, 0.056], [0.011, 0.053], [0.032, 0.044]].forEach(([fx, len]) => {
      const f1 = new THREE.Group(); f1.position.set(fx, 0, 0.09); f1.rotation.x = 0.35; h.add(f1);
      box(0.018, 0.021, len, MT.skin, 0, 0, len / 2, f1);
      const f2 = new THREE.Group(); f2.position.set(0, 0, len); f2.rotation.x = 1.15; f1.add(f2);
      box(0.017, 0.019, 0.034, MT.skin, 0, 0, 0.017, f2);
    });
    const tx = side === 'L' ? 0.05 : -0.05, th = new THREE.Group(); th.position.set(tx, -0.004, 0.03); th.rotation.y = side === 'L' ? -0.45 : 0.45; th.rotation.x = 0.5; h.add(th);
    box(0.021, 0.021, 0.05, MT.skin, 0, 0, 0.025, th);
    return h;
  }
  function makeArm(side) {
    const upper = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 1).translate(0, 0, 0.5), MT.sleeve);
    const lower = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.082, 1).translate(0, 0, 0.5), MT.sleeve);
    const cuff = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.088, 0.035).translate(0, 0, 0.0), MT.cuff);
    const wrist = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.05, 1).translate(0, 0, 0.5), MT.skin);
    const hand = makeHand(side); root.add(upper, lower, cuff, wrist, hand);
    if (side === 'L') { const w = new THREE.Mesh(new THREE.BoxGeometry(0.066, 0.034, 0.03), MT.watch); w.position.set(0, 0.03, 0.0); wrist.add(w); w.position.z = 0.35; }
    return { side, upper, lower, cuff, wrist, hand, sh: side === 'L' ? SH_L : SH_R, rollBase: side === 'L' ? 0.7 : -0.7 };
  }
  const _e = V(0, 0, 0), _d = V(0, 0, 0), _pole = V(0, 0, 0), _t = V(0, 0, 0);
  const L1 = 0.31, L2 = 0.31;
  function solveArm(a, wrist, aimDir, roll) {
    const sh = a.sh; _d.copy(wrist).sub(sh); let dist = clamp(_d.length(), 0.12, L1 + L2 - 0.004); _d.normalize();
    const along = (L1 * L1 - L2 * L2 + dist * dist) / (2 * dist), h = Math.sqrt(Math.max(0, L1 * L1 - along * along));
    _pole.set(a.side === 'L' ? -0.55 : 0.5, -1, 0.25); _pole.addScaledVector(_d, -_pole.dot(_d)).normalize();
    _e.copy(sh).addScaledVector(_d, along).addScaledVector(_pole, h);
    const wr = _t.copy(sh).addScaledVector(_d, dist);           // wrist actually reached (clamped)
    a.upper.position.copy(sh); orient(a.upper, sh, _e); a.upper.scale.z = sh.distanceTo(_e);
    a.lower.position.copy(_e); orient(a.lower, _e, wr); const ll = _e.distanceTo(wr); a.lower.scale.z = ll * 0.74;
    a.cuff.position.copy(_e).addScaledVector(_d.copy(wr).sub(_e).normalize(), ll * 0.74); a.cuff.quaternion.copy(a.lower.quaternion);
    a.wrist.position.copy(a.cuff.position); a.wrist.quaternion.copy(a.lower.quaternion); a.wrist.scale.z = ll * 0.26 + 0.01;
    a.hand.position.copy(wr); const tgt = _d.copy(wr).add(aimDir); orient(a.hand, wr, tgt);
    a.hand.rotateZ(roll);
  }

  // ---------- gear-change choreography ----------
  const gearXZ = g => g <= 0 ? { x: 0, z: 0 } : { x: [-0.038, 0, 0.038][(g - 1) >> 1], z: g % 2 ? -0.04 : 0.04 };
  function shiftPose(t) {      // returns {w: hand weight (0 wheel .. 1 knob), x, z}
    const u = t / shiftS.dur, A = gearXZ(shiftS.from), B = gearXZ(shiftS.to);
    let w = u < 0.2 ? sstep(u / 0.2) : u < 0.8 ? 1 : 1 - sstep((u - 0.8) / 0.2), x, z;
    if (u < 0.2) { x = A.x; z = A.z; }
    else if (u < 0.35) { const k = sstep((u - 0.2) / 0.15); x = A.x; z = lerp(A.z, 0, k); }
    else if (u < 0.5) { const k = sstep((u - 0.35) / 0.15); x = lerp(A.x, B.x, k); z = 0; }
    else if (u < 0.65) { const k = sstep((u - 0.5) / 0.15); x = B.x; z = lerp(0, B.z, k); }
    else { x = B.x; z = B.z; }
    return { w, x, z };
  }

  // ---------- interior pieces ----------
  function vent(x, y, z, w, h, P, parent = S) {
    box(w + 0.02, h + 0.02, 0.03, MT.black, x, y, z, parent);
    const n = Math.max(3, Math.round(h / 0.011));
    for (let i = 0; i < n; i++) box(w - 0.01, 0.0045, 0.012, P.ins, x, y - h / 2 + (i + 0.6) * h / n, z + 0.012, parent).rotation.x = -0.25;
  }
  function knobAt(x, y, z, r, material, parent = S) {
    const k = cyl(r, r * 1.05, 0.022, material, x, y, z, parent, 8, 'z'); box(0.004, r * 1.5, 0.004, MT.glow, x, y + r * 0.5, z + 0.012, parent).material = MT.glow; return k;
  }
  function seatMesh(x, P, kind) {            // passenger seat (the driver's one is behind the camera)
    const Y = cfg.Y, sp = kind === 'sports', big = kind === 'suv';
    const g = new THREE.Group(); g.position.set(x, 0, 0); S.add(g);
    tbox(0.46, 0.11, 0.62, P.seat, 0, 0.56 + Y, 0.2, 0.92, 0.92, g);                              // cushion
    [-1, 1].forEach(s => { tbox(sp ? 0.1 : 0.06, sp ? 0.17 : 0.12, 0.6, P.seat2, s * (sp ? 0.2 : 0.21), 0.6 + Y, 0.2, 0.7, 0.9, g); });   // cushion bolsters
    const back = new THREE.Group(); back.position.set(0, 0.6 + Y, 0.5); back.rotation.x = sp ? 0.22 : 0.14; g.add(back);
    tbox(0.46, big ? 0.72 : 0.64, 0.13, P.seat, 0, 0.3, 0, 0.92, 0.85, back);
    [-1, 1].forEach(s => { const b = tbox(sp ? 0.11 : 0.07, sp ? 0.58 : 0.5, 0.17, P.seat2, s * (sp ? 0.2 : 0.205), 0.3, -0.03, 0.75, 0.9, back); });
    [-1, 1].forEach(s => box(0.012, big ? 0.58 : 0.48, 0.006, MT.trim, s * 0.09, 0.3, -0.07, back));      // contrast stitching
    tbox(sp ? 0.3 : 0.24, sp ? 0.26 : 0.2, 0.1, P.seat, 0, big ? 0.78 : 0.72, sp ? 0.0 : 0.02, 0.85, 0.85, back);   // head restraint
    if (sp) box(0.2, 0.03, 0.006, MT.trim, 0, 0.7, -0.05, back);
    return g;
  }

  // ---------- build the static interior for one car type ----------
  function buildStatic(kind) {
    const c = cfg, Y = c.Y, P = {}, p = c.pal;
    Object.keys(p).forEach(k => { P[k] = mat(p[k], k === 'ins' ? { metalness: kind === 'suv' ? 0.05 : 0.45, roughness: 0.45 } : {}); });
    P.liner.side = THREE.DoubleSide;
    const roofY = 1.55 + Y + c.roofX, hoodY = 0.9 + Y;
    box(1.9, 0.05, 2.6, P.carpet, 0, 0.22, -0.1);                                       // floor

    // ----- dash -----
    const slab = tbox(2.0, 0.13, 0.62, P.top, 0, 0.8 + Y, -0.76, 0.97, 0.88); slab.rotation.x = 0.1;
    box(2.0, 0.5 + Y, 0.12, MT.dark, 0, 0.62 + Y / 2, -1.04);                            // cowl
    box(1.96, 0.1, 0.03, P.low, 0, 0.735 + Y, -0.455);                                    // two-tone lower dash face
    box(1.9, 0.016, 0.02, MT.trim, 0, 0.865 + Y, -0.48);                                  // accent stitching line along the dash edge
    box(1.9, 0.012, 0.016, P.ins, 0, 0.723 + Y, -0.442);                                  // bright strip under it
    vent(-0.82, 0.8 + Y, -0.455, 0.2, 0.05, P); vent(0.8, 0.8 + Y, -0.455, 0.2, 0.05, P);
    box(0.62, 0.01, 0.01, MT.black, 0.5, 0.765 + Y, -0.452);                              // glove-box seam
    [-1, 1].forEach(s => { tbox(0.34, 0.03, 0.1, MT.dark, s * 0.78, 0.875 + Y, -0.99, 0.9, 0.8); });   // defrost vents at the windscreen base
    // centre stack
    const stack = tbox(0.37, 0.24, 0.13, P.low, 0.1, 0.8 + Y, -0.52, 0.94, 0.9); stack.rotation.x = -0.05;
    vent(0.1, 0.885 + Y, -0.455, 0.22, 0.035, P);
    [-0.1, 0, 0.1].forEach(dx => knobAt(0.1 + dx, 0.76 + Y, -0.452, 0.021, P.ins));
    for (let i = 0; i < 5; i++) box(0.04, 0.016, 0.012, i === 1 ? MT.trim : MT.black, 0.0 + i * 0.05, 0.815 + Y, -0.455);
    box(0.3, 0.018, 0.014, MT.black, 0.1, 0.845 + Y, -0.455);                              // media slot

    // ----- cluster bezel (never covers the dials) -----
    const bz = c.cluS; const bezel = new THREE.Group(); bezel.position.copy(clu.position); bezel.rotation.x = clu.rotation.x; bezel.scale.setScalar(bz); S.add(bezel);
    box(0.52, 0.012, 0.02, P.ins, 0, -0.103, 0.05, bezel); box(0.52, 0.012, 0.02, P.ins, 0, 0.103, 0.05, bezel);
    [-1, 1].forEach(s => box(0.012, 0.2, 0.02, P.ins, s * 0.256, 0, 0.05, bezel));
    for (let i = 0; i < 4; i++) box(0.022, 0.012, 0.004, [0x2fd35a, 0xff9d00, 0xff3d3d, 0x4aa8ff][i] === 0 ? MT.black : MT.black, -0.06 + i * 0.04, 0.075, 0.056, bezel);

    // ----- doors, pillars, mirrors -----
    [-1, 1].forEach(s => {
      box(0.07, 0.5 + Y, 1.7, P.low, s * 0.99, 0.66 + Y / 2, -0.05);
      tbox(0.12, 0.06, 0.62, P.top, s * 0.925, 0.945 + Y, 0.12, 0.85, 0.85);                 // armrest
      box(0.012, 0.16, 1.0, P.ins, s * 0.951, 0.74 + Y, -0.12);                               // door-card insert
      cyl(0.075, 0.075, 0.014, MT.black, s * 0.951, 0.6 + Y, -0.5, S, 8, 'x');                // speaker
      box(0.03, 0.03, 0.2, P.ins, s * 0.94, 0.86 + Y, 0.25);                                  // handle
      bar(V(s * 0.96, 0.92 + Y, -0.98), V(s * 0.96, 0.92 + Y, 0.7), 0.07, MT.dark);          // belt-line rail
      bar(V(s * 1.0, 0.9 + Y, -1.0), V(s * (0.9 - c.roofX), roofY - 0.02, -0.2), c.pillar, MT.dark);   // A pillar
      bar(V(s * 1.0, 0.92 + Y, 0.5), V(s * 0.93, roofY - 0.02, 0.62), 0.09, MT.dark);       // B pillar
      box(0.1, 0.1, 0.2, MT.body, s * 1.07, 0.99 + Y, -0.8);                                  // side mirror
      const mp = box(0.015, 0.085, 0.15, MT.mirror, s * 1.02, 0.99 + Y, -0.76); mp.rotation.y = -s * 0.5;
      bar(V(s * 0.99, 0.95 + Y, -0.82), V(s * 1.05, 0.97 + Y, -0.8), 0.025, MT.dark);
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.03, 0.03), new THREE.MeshBasicMaterial({ color: 0x3a2600 })); lamp.position.set(s * 1.0, 1.035 + Y, -0.71); S.add(lamp); blind[s < 0 ? 'L' : 'R'] = lamp;
    });
    [0, 1, 2, 3].forEach(i => box(0.022, 0.012, 0.03, MT.black, -0.9, 0.972 + Y, -0.16 + i * 0.045));   // window switches on the driver's armrest

    // ----- roof -----
    bar(V(-0.9, roofY, -0.2), V(0.9, roofY, -0.2), 0.06, MT.dark);                          // windscreen header
    box(1.9, 0.03, 1.0, P.liner, 0, roofY, 0.3);                                            // headliner
    box(0.2, 0.022, 0.1, MT.glow, 0, roofY - 0.02, 0.0);                                    // dome lamp
    [-1, 1].forEach(s => { const v = tbox(0.4, 0.025, 0.24, P.liner, s * 0.42, roofY - 0.05, -0.1, 0.9, 0.9); v.rotation.x = -0.12; });   // sun visors
    box(0.3, 0.09, 0.03, MT.dark, -0.1, roofY - 0.1, -0.3); box(0.27, 0.07, 0.01, MT.mirror, -0.1, roofY - 0.1, -0.285); bar(V(-0.1, roofY - 0.05, -0.27), V(-0.1, roofY - 0.1, -0.3), 0.02, MT.dark);   // rear-view mirror

    // ----- seats, hood, wipers -----
    seatMesh(0.5, P, kind);
    const hood = box(1.55, 0.05, 1.5, MT.body, 0, hoodY, -1.8); hood.rotation.x = -0.07;
    [-1, 1].forEach(sd => { box(0.17, 0.08, 1.45, MT.body, sd * 0.885, hoodY + 0.055, -1.8).rotation.x = -0.07; });     // raised fenders = visible width of the car
    const wsg = new THREE.Group(); wsg.position.set(0, 0.93 + Y, -1.02); wsg.rotation.x = c.rake; S.add(wsg); wipers = [];
    [-0.42, 0.34].forEach(px => { const pv = new THREE.Group(); pv.position.set(px, 0.06, 0.004); wsg.add(pv); pv.add(new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.016, 0.01).translate(0.36, 0, 0), MT.wiper)); wipers.push(pv); });

    // ================= per-car character =================
    const console = tbox(0.3, 0.585 + Y, 1.1, P.low, -0.04, 0.19 + (0.585 + Y) / 2, -0.1, 0.92, 0.96);
    [-1, 1].forEach(sd => box(0.012, 0.014, 1.1, MT.trim, -0.04 + sd * 0.14, 0.782 + Y, -0.1));   // thin accent inlays instead of a slab
    const top = 0.79 + Y;
    if (kind === 'sedan' || kind === 'taxi') {
      tbox(0.28, 0.06, 0.34, P.top, -0.04, top + 0.015, 0.22, 0.9, 0.9);                      // armrest lid
      [-0.07, 0.07].forEach(x => box(0.07, 0.01, 0.07, MT.black, -0.04 + x, top + 0.005, -0.02));   // cup holders
    }
    if (kind === 'taxi') {                                                                    // fare meter + dash cam + licence card
      const mt = new THREE.Group(); mt.position.set(0.5, 0.94 + Y, -0.93); mt.rotation.x = -0.35; S.add(mt);
      tbox(0.2, 0.09, 0.1, MT.dark, 0, 0, 0, 0.9, 0.9, mt);
      const cv = document.createElement('canvas'); cv.width = 128; cv.height = 48; const ctx = cv.getContext('2d'), tex = new THREE.CanvasTexture(cv);
      const face = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.06), new THREE.MeshBasicMaterial({ map: tex })); face.position.set(0, 0.0, 0.052); mt.add(face);
      fx.meter = { ctx, tex }; meterKey = '';
      box(0.05, 0.035, 0.06, MT.black, 0.05, roofY - 0.17, -0.27); cyl(0.012, 0.012, 0.01, MT.glow, 0.05, roofY - 0.17, -0.3, S, 6, 'z');   // dash cam
      box(0.08, 0.1, 0.004, mat(0xf5c518), 0.12, roofY - 0.17, -0.285);                        // licence card hanging from the mirror
      cyl(0.0, 0.016, 0.04, mat(0x33c46a), -0.16, roofY - 0.17, -0.285, S, 6);                  // air freshener tree
    }
    if (kind === 'suv') {
      // chunky horizontal dash rib + wood-look insert, big roof grab handles, overhead console, rugged console
      box(1.7, 0.035, 0.02, P.ins, -0.1, 0.835 + Y, -0.452);
      tbox(0.5, 0.025, 0.12, P.ins, 0.62, 0.88 + Y, -0.62, 0.95, 0.9);
      [-1, 1].forEach(s => { bar(V(s * 0.93, roofY - 0.02, -0.05), V(s * 0.93, roofY - 0.02, 0.35), 0.035, MT.dark); box(0.03, 0.05, 0.03, MT.dark, s * 0.93, roofY - 0.035, -0.05); box(0.03, 0.05, 0.03, MT.dark, s * 0.93, roofY - 0.035, 0.35); });
      tbox(0.34, 0.07, 0.24, P.liner, 0, roofY - 0.05, -0.1, 0.85, 0.85);                      // overhead console
      box(0.2, 0.03, 0.08, MT.black, 0, roofY - 0.092, -0.1);                                   // sunglasses holder
      tbox(0.32, 0.12, 0.5, P.top, -0.04, top + 0.06, 0.2, 0.9, 0.9);                           // big armrest box
      [-0.09, 0.09].forEach(x => box(0.08, 0.012, 0.08, MT.black, -0.04 + x, top + 0.005, -0.05));
      const tc = new THREE.Group(); tc.position.set(0.04, top, -0.3); S.add(tc);              // 4x4 transfer-case lever
      cyl(0.01, 0.012, 0.11, MT.metal, 0, 0.055, 0, tc, 6); tbox(0.03, 0.04, 0.03, MT.dark, 0, 0.12, 0, 0.9, 0.9, tc);
      box(0.1, 0.012, 0.1, MT.black, 0.04, top + 0.005, -0.3);
      [-0.1, 0.1].forEach(dx => knobAt(0.1 + dx, 0.945 + Y, -0.45, 0.03, MT.dark));          // two big dials (HVAC) on the stack's top edge
    }
    if (kind === 'sports') {
      // carbon dash insert, red start button, aluminium bits, bonnet power-bulge with vents, short sporty shift boot
      tbox(0.56, 0.02, 0.1, MT.black, 0.6, 0.865 + Y, -0.62, 0.96, 0.9);
      for (let i = 0; i < 4; i++) box(0.56, 0.003, 0.008, P.ins, 0.6, 0.878 + Y, -0.66 + i * 0.03);
      cyl(0.022, 0.022, 0.016, mat(0xd01a1a, { roughness: 0.4 }), -0.185, 0.835 + Y, -0.456, S, 10, 'z'); box(0.04, 0.008, 0.01, MT.glow, -0.185, 0.835 + Y, -0.447);
      tbox(0.5, 0.045, 1.0, MT.body, 0, hoodY + 0.045, -1.75, 0.8, 0.9).rotation.x = -0.07;
      [-1, 1].forEach(s => { const v = box(0.16, 0.012, 0.36, MT.black, s * 0.14, hoodY + 0.09, -1.55); v.rotation.x = -0.07; for (let i = 0; i < 4; i++) box(0.16, 0.014, 0.012, P.ins, s * 0.14, hoodY + 0.097 - i * 0.003, -1.67 + i * 0.09).rotation.x = -0.07; });
      tbox(0.3, 0.1, 0.9, P.low, -0.04, top - 0.015, 0.0, 0.8, 0.9);                          // raised tunnel
      box(0.1, 0.022, 0.1, MT.black, -0.07, top + 0.012, -0.42);
      [-1, 1].forEach(s => tbox(0.05, 0.07, 0.8, MT.trim, -0.04 + s * 0.13, top - 0.02, 0.0, 0.7, 0.9));   // accent bolsters beside the tunnel
    }
    if (kind === 'police') {
      // laptop (dsp), mic + coil cord, siren controller, lightbar LEDs on the dash, spotlight handle, shotgun rack, cage
      const sc = new THREE.Group(); sc.position.set(0.1, 0.8 + Y, -0.455); S.add(sc);
      box(0.34, 0.075, 0.02, MT.black, 0, 0.065, 0.0, sc); box(0.34, 0.05, 0.016, MT.black, 0, -0.04, 0.0, sc);
      for (let i = 0; i < 8; i++) { const on = i % 3 === 0; box(0.022, 0.03, 0.012, on ? mat(0x2a2f38) : mat(0x2a2f38), -0.14 + i * 0.04, 0.065, 0.014, sc); const m = new THREE.MeshBasicMaterial({ color: 0x331111 }); fx.leds.push(m); const l = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.006, 0.004), m); l.position.set(-0.14 + i * 0.04, 0.085, 0.022); sc.add(l); }
      for (let i = 0; i < 4; i++) knobAt(-0.12 + i * 0.08, -0.04, 0.015, 0.016, P.ins, sc);
      // lightbar LEDs along the base of the windscreen
      const lb = new THREE.Group(); lb.position.set(0, 0.885 + Y, -0.97); S.add(lb); fx.bar = [];
      for (let i = 0; i < 10; i++) { const red = i < 5, m = new THREE.MeshBasicMaterial({ color: red ? 0x400000 : 0x000840 }); m.userData = { red }; fx.bar.push(m); const l = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.018, 0.03), m); l.position.set(-0.4 + i * 0.09, 0, 0); lb.add(l); }
      box(0.85, 0.03, 0.05, MT.black, 0, -0.01, 0.0, lb);
      // radio mic on a hook + coiled cord
      box(0.06, 0.03, 0.03, MT.black, 0.34, 0.9 + Y, -0.98); const mic = tbox(0.045, 0.1, 0.03, MT.dark, 0.34, 0.83 + Y, -0.93, 0.8, 0.8); mic.rotation.x = 0.2; box(0.03, 0.02, 0.004, MT.metal, 0.34, 0.85 + Y, -0.914);
      for (let i = 0; i < 6; i++) box(0.012, 0.012, 0.03, MT.black, 0.26 + (i % 2) * 0.01, 0.8 + Y - i * 0.0, -0.93 + 0.0, S).position.set(0.3 - i * 0.012, 0.88 + Y - i * 0.008 - (i % 2) * 0.008, -0.94 + i * 0.012);
      // spotlight handle on the A pillar
      cyl(0.02, 0.02, 0.1, MT.dark, -0.9, 1.1 + Y, -0.55, S, 6); box(0.05, 0.03, 0.05, MT.metal, -0.9, 1.15 + Y, -0.55);
      // shotgun rack between the seats + cage behind
      const rk = new THREE.Group(); rk.position.set(0.2, 0.8 + Y, 0.05); S.add(rk);
      box(0.12, 0.28, 0.05, MT.dark, 0, 0.4, 0.0, rk); box(0.06, 0.04, 0.3, MT.dark, 0, 0.78, 0.0, rk);
      cyl(0.016, 0.016, 0.7, MT.metal, 0, 0.78, 0.05, rk, 6); cyl(0.022, 0.022, 0.3, mat(0x3d2b1c), 0, 0.22, 0.05, rk, 6);     // barrel + stock
      box(0.04, 0.12, 0.05, mat(0x3d2b1c), 0, 0.52, 0.05, rk);
      for (let i = 0; i < 9; i++) box(0.012, 0.9, 0.012, MT.metal, -0.8 + i * 0.2, 1.0 + Y, 0.75);                              // prisoner cage
      box(1.9, 0.02, 0.02, MT.metal, 0, 0.6 + Y, 0.75); box(1.9, 0.02, 0.02, MT.metal, 0, 1.45 + Y, 0.75);
      tbox(0.22, 0.12, 0.05, MT.black, 0.0, roofY - 0.1, 0.12, 0.9, 0.9);                    // overhead switch box
    }
  }

  // wheel rim (rotating group): rebuilt per car
  function buildWheel(style) {
    while (rim.children.length) { const o = rim.children.pop(); o.traverse(m => m.geometry && m.geometry.dispose()); }
    const R = WHEEL_R, L = mat(style === 'sport' ? 0x15161a : 0x2c313a, { roughness: style === 'sport' ? 0.95 : 0.8 }), add = (w, h, d, m, x, y, z) => box(w, h, d, m, x, y, z, rim);
    if (style === 'sport') {
      const gap = 1.15, rimM = new THREE.Mesh(new THREE.TorusGeometry(R, 0.024, 6, 20, Math.PI * 2 - gap), L); rimM.rotation.z = -Math.PI / 2 + gap / 2; rim.add(rimM);
      add(2 * R * Math.sin(gap / 2), 0.044, 0.034, L, 0, -R * Math.cos(gap / 2), 0);                           // flat bottom
      [-1, 1].forEach(s => { add(0.04, 0.1, 0.044, L, s * R, 0, 0); add(0.07, 0.012, 0.016, MT.plastic, s * (R * 0.55), 0, 0); });   // thick grips + side spokes
      add(0.02, 0.14, 0.016, MT.plastic, 0, -0.07, 0); add(0.024, 0.05, 0.02, MT.trim, 0, R, 0.0);               // bottom spoke + red top marker
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.056, 0.03, 8).rotateX(Math.PI / 2), MT.dark); hub.position.z = 0.01; rim.add(hub);
      add(0.03, 0.03, 0.008, mat(0xd01a1a), 0.0, 0.0, 0.028);                                                // button
      [-1, 1].forEach(s => add(0.03, 0.03, 0.01, MT.metal, s * 0.07, 0.03, 0.03));
    } else {
      const big = style === 'suv', tube = big ? 0.027 : 0.021;
      rim.add(new THREE.Mesh(new THREE.TorusGeometry(R, tube, 6, 18), L));
      add(R * 1.82, big ? 0.045 : 0.035, 0.016, MT.plastic, 0, 0, 0);
      if (big) { [-1, 1].forEach(s => { const sp = add(0.04, 0.17, 0.016, MT.plastic, s * 0.07, -0.095, 0); sp.rotation.z = s * 0.45; }); [-1, 1].forEach(s => add(0.05, 0.025, 0.012, MT.metal, s * 0.12, 0.0, 0.01)); }
      else add(0.035, 0.17, 0.016, MT.plastic, 0, -0.095, 0);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(big ? 0.062 : 0.052, big ? 0.062 : 0.052, 0.03, big ? 8 : 10).rotateX(Math.PI / 2), MT.dark); hub.position.z = 0.01; rim.add(hub);
      if (style === 'police') add(0.04, 0.04, 0.01, mat(0xd9b24a, { metalness: 0.7, roughness: 0.35 }), 0, 0, 0.028);   // badge on the horn pad
      else add(0.03, 0.03, 0.01, MT.metal, 0, 0, 0.028);
      add(0.022, 0.05, 0.012, MT.trim, 0, R, 0.0);                                                           // 12 o'clock marker
    }
  }
  function buildPaddles() {
    while (wheelG.userData.pad && wheelG.userData.pad.length) wheelG.remove(wheelG.userData.pad.pop());
    wheelG.userData.pad = [];
    if (cfg.wheel !== 'sport') return;
    [-1, 1].forEach(s => { const p = tbox(0.016, 0.11, 0.03, MT.metal, s * 0.11, 0.02, -0.075, 0.8, 0.8, wheelG); p.rotation.z = s * 0.1; wheelG.userData.pad.push(p); });
  }

  function clearGroup(g) { while (g.children.length) { const o = g.children.pop(); o.traverse(m => { if (m.geometry) m.geometry.dispose(); }); } }

  function setCar(id) {
    const kind = KIND[id] || 'sedan'; if (kind === curKind) return; curKind = kind; kindName = kind;
    cfg = CFG[kind]; const Y = cfg.Y;
    EYE.set(-0.42, 1.17 + Y, 0.05); WHEEL_C.set(-0.42, 0.86 + Y - (kind === 'suv' ? 0.035 : 0), -0.42 + (kind === 'sports' ? 0.02 : 0)); WHEEL_TILT = cfg.tilt; WHEEL_R = cfg.R; STICK_LEN = cfg.stick;
    SH_L.set(-0.64, 0.98 + Y, 0.14); SH_R.set(-0.2, 0.98 + Y, 0.14); KNOB_BASE.set(kind === 'sports' ? -0.07 : -0.07, 0.775 + Y + (kind === 'suv' ? 0.0 : 0), -0.42);
    wheelG.position.copy(WHEEL_C); wheelG.rotation.x = WHEEL_TILT; wheelG.updateMatrix();
    clu.position.set(WHEEL_C.x, 0.985 + Y, -0.665); clu.scale.setScalar(cfg.cluS); clu.updateMatrix();
    // dial theme
    dialTh = cfg.dial; [dialS, dialT].forEach((d, i) => { d.nm.color.setHex(cfg.dial.needle); const t = dialTexture(i ? 'rpm' : 'speed', dialUnit || 'kmh', dialTh); d.face.material.map.dispose(); d.face.material.map = t; d.face.material.needsUpdate = true; });
    // centre screen (laptop for police)
    const [sw, sh] = cfg.screen; clearGroup(dsp);
    if (kind === 'police') { dsp.position.set(0.28, 1.0 + Y, -0.66); dsp.rotation.x = -0.28; } else { dsp.position.set(0.1, 0.99 + Y + (kind === 'suv' ? 0.02 : 0), -0.8); dsp.rotation.x = kind === 'sports' ? -0.22 : -0.3; }
    box(sw, sh, 0.05, MT.dark, 0, 0, 0, dsp);
    dspFace = new THREE.Mesh(new THREE.PlaneGeometry(sw - 0.04, sh - 0.06), new THREE.MeshBasicMaterial({ map: dispTex })); dspFace.position.z = 0.027; dsp.add(dspFace); dispKey = '';
    fx = { bar: [], leds: [], shift: [], meter: null };
    // static interior
    clearGroup(S); buildStatic(kind);
    if (kind === 'police') {   // laptop keyboard base on its mount arm
      const lap = new THREE.Group(); lap.position.set(0.28, 0.9 + Y, -0.52); S.add(lap);
      tbox(0.38, 0.03, 0.26, MT.dark, 0, 0, 0, 0.95, 0.95, lap); for (let r = 0; r < 4; r++) box(0.32, 0.006, 0.03, MT.plastic, 0, 0.02, -0.07 + r * 0.045, lap);
      box(0.05, 0.22, 0.05, MT.dark, 0, -0.12, 0.02, lap); box(0.14, 0.02, 0.14, MT.dark, 0, -0.23, 0.04, lap);
    }
    // wheel + shifter styling
    buildWheel(cfg.wheel); buildPaddles(); stickG.position.copy(KNOB_BASE);
    clearGroup(stickG); const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, STICK_LEN, 6).translate(0, STICK_LEN / 2, 0), MT.metal); stickG.add(shaft);
    if (kind === 'sports') { knob = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6), MT.metal); box(0.012, 0.01, 0.05, MT.trim, 0, 0.0, 0.0, knob); }
    else if (kind === 'suv') knob = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.036, 0.075, 8), MT.dark);
    else knob = new THREE.Mesh(new THREE.IcosahedronGeometry(0.03, 0), MT.dark);
    knob.position.y = STICK_LEN + 0.02; stickG.add(knob);
    const boot = kind === 'sports' ? tbox(0.11, 0.035, 0.11, MT.black, 0, 0.0, 0, 0.75, 0.75, stickG) : box(0.1, 0.02, 0.1, MT.dark, 0, 0.005, 0, stickG);
    boot.position.y = 0.01; applyAccent(); dispKey = '';
  }
  function applyAccent() { MT.body.color.setHex(accent); MT.trim.color.setHex(kindName === 'taxi' ? 0xf5c518 : kindName === 'police' ? 0x2f6bff : kindName === 'sports' ? 0xe01e2d : accent); }

  // ---------- build ----------
  function init(scene) {
    root = new THREE.Group(); root.visible = false; scene.add(root);
    light = new THREE.PointLight(0xffe2b4, 0, 3.2, 1.6); scene.add(light);
    S = new THREE.Group(); root.add(S);
    // instrument cluster (dials are fixed here; bezel and theme change per car)
    clu = new THREE.Group(); clu.position.set(-0.42, 0.985, -0.665); clu.rotation.x = -0.26; root.add(clu); clu.matrixAutoUpdate = true;
    box(0.5, 0.2, 0.1, MT.dark, 0, 0, 0, clu);
    dialS = makeDial('speed', -0.15, clu); dialT = makeDial('rpm', 0.15, clu); needleS = dialS.needle; needleT = dialT.needle;
    const gc = document.createElement('canvas'); gc.width = gc.height = 64; gearCtx = gc.getContext('2d'); gearTex = new THREE.CanvasTexture(gc); gearMat = new THREE.MeshBasicMaterial({ map: gearTex });
    const gp = new THREE.Mesh(new THREE.PlaneGeometry(0.06, 0.06), gearMat); gp.position.set(0, 0, 0.052); clu.add(gp); gearCanvas(2);
    // centre display
    const dc = document.createElement('canvas'); dc.width = 256; dc.height = 128; dispCtx = dc.getContext('2d'); dispTex = new THREE.CanvasTexture(dc);
    dsp = new THREE.Group(); root.add(dsp);
    // steering wheel + column
    wheelG = new THREE.Group(); root.add(wheelG); rim = new THREE.Group(); wheelG.add(rim);
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.35, 8).rotateX(Math.PI / 2), MT.dark); col.position.z = -0.18; wheelG.add(col);
    // gear stick
    stickG = new THREE.Group(); root.add(stickG);
    arms = [makeArm('L'), makeArm('R')];
    dialUnit = 'kmh'; setCar('car');
    return root;
  }

  function setUnit(u) {
    if (u === dialUnit) return; dialUnit = u;
    const t = dialTexture('speed', u, dialTh); dialS.face.material.map.dispose(); dialS.face.material.map = t; dialS.face.material.needsUpdate = true;
  }
  function setAccent(hex) { accent = hex; applyAccent(); }
  function shift(from, to) { shiftS.from = from; shiftS.to = to; shiftS.t = 0; gearCanvas(to); }
  function seek(t) { shiftS.t = t; }
  function setGear(g) { gearCanvas(g); shiftS.from = shiftS.to = g; shiftS.t = 9; }

  function drawDisplay(hours, label, kmh) {
    const hh = Math.floor(hours), mm = Math.floor((hours - hh) * 60), key = hh + ':' + mm + label + kindName;
    if (key === dispKey) return; dispKey = key; const x = dispCtx, pol = kindName === 'police', spt = kindName === 'sports';
    x.fillStyle = pol ? '#06101c' : spt ? '#0a0a0c' : '#0b1622'; x.fillRect(0, 0, 256, 128);
    if (pol) { x.fillStyle = '#1d3f86'; x.fillRect(0, 0, 256, 26); x.fillStyle = '#e8f4ff'; x.font = 'bold 18px system-ui, Arial'; x.textAlign = 'left'; x.textBaseline = 'middle'; x.fillText('MDT  UNIT 12  ON PATROL', 8, 14); }
    x.fillStyle = spt ? '#ffd23f' : '#e8f4ff'; x.font = 'bold ' + (pol ? 44 : 52) + 'px system-ui, Arial'; x.textAlign = 'left'; x.textBaseline = 'middle';
    x.fillText(String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0'), 14, pol ? 62 : 42);
    x.fillStyle = spt ? '#ff5a5a' : '#7fdcff'; x.font = 'bold 24px system-ui, Arial'; x.fillText(label.toUpperCase(), 14, pol ? 104 : 96); dispTex.needsUpdate = true;
  }
  function drawMeter(f) {
    if (!fx.meter) return; const key = f.toFixed(1); if (key === meterKey) return; meterKey = key; const x = fx.meter.ctx;
    x.fillStyle = '#120a02'; x.fillRect(0, 0, 128, 48); x.fillStyle = '#ff9d1f'; x.font = 'bold 12px system-ui, Arial'; x.textAlign = 'left'; x.textBaseline = 'middle'; x.fillText('FARE', 6, 9);
    x.font = 'bold 30px system-ui, Arial'; x.textAlign = 'right'; x.fillText(key, 120, 31); fx.meter.tex.needsUpdate = true;
  }

  // ---------- per-frame ----------
  const _w = V(0, 0, 0), _p = V(0, 0, 0), _k = V(0, 0, 0), _aim = V(0, 0, 0), _back = V(0, 0, 0);
  const C_RED = new THREE.Color(0xff3030), C_BLUE = new THREE.Color(0x3060ff), C_WARM = new THREE.Color(0xffe2b4);
  function update(dt, time, c) {
    // c: { target (Object3D to follow), steer (-1..1), speed (m/s), rpm, gear, night, hours, label, rain, unit, maxKmh }
    root.position.copy(c.target.position); root.quaternion.copy(c.target.quaternion);
    light.position.copy(root.localToWorld(V(-0.1, 1.25 + cfg.Y, -0.25)));
    if (kindName === 'police') { const ph = Math.floor(time * 4) % 2; light.color.copy(ph ? C_RED : C_BLUE); light.intensity = 0.28 + c.night * 0.7; } else { light.color.copy(C_WARM); light.intensity = c.night * 0.9; }
    setUnit(c.unit);
    // wheel
    const want = clamp(c.steer, -1, 1) * 1.45;
    wheelAng += (want - wheelAng) * Math.min(1, dt * 9); rim.rotation.z = -wheelAng;
    // gauges
    const u = c.unit === 'mph' ? 2.237 : 3.6, smax = c.unit === 'mph' ? 160 : 240;
    needleS.rotation.z = (135 - clamp(c.speed * u / smax, 0, 1.02) * 270) * Math.PI / 180;
    needleT.rotation.z = (135 - clamp(c.rpm / 8000, 0, 1.02) * 270) * Math.PI / 180;
    drawDisplay(c.hours, c.label, c.speed * 3.6);
    if (fx.meter) { fare += c.speed * dt * 0.0016; drawMeter(fare); }
    if (fx.bar.length) { const ph = Math.floor(time * 5) % 2, sub = Math.floor(time * 10) % 2; fx.bar.forEach((m, i) => { const on = m.userData.red ? ph === 0 : ph === 1; m.color.setHex(on ? (m.userData.red ? (sub || i % 2 ? 0xff2020 : 0x801010) : (sub || i % 2 ? 0x3a6bff : 0x1a2a80)) : (m.userData.red ? 0x400000 : 0x000840)); }); }
    if (fx.leds.length) fx.leds.forEach((m, i) => m.color.setHex(Math.floor(time * 3 + i * 0.7) % 3 === 0 ? 0xff3030 : (i % 2 ? 0x33ff66 : 0x331111)));
    blind.L.material.color.setHex(c.blindL ? 0xffa800 : 0x3a2600); blind.R.material.color.setHex(c.blindR ? 0xffa800 : 0x3a2600);
    // gear stick follows the shifting hand
    shiftS.t += dt; const sp = shiftS.t < shiftS.dur ? shiftPose(shiftS.t) : { w: 0, x: gearXZ(shiftS.to).x, z: gearXZ(shiftS.to).z };
    knobXZ.x = sp.x; knobXZ.z = sp.z + Math.sin(time * 40) * 0.0008 * clamp(c.speed / 60, 0, 1);
    stickG.rotation.z = -knobXZ.x / STICK_LEN * 1.0; stickG.rotation.x = knobXZ.z / STICK_LEN * 1.0;
    _k.set(KNOB_BASE.x + knobXZ.x, KNOB_BASE.y + STICK_LEN + 0.025, KNOB_BASE.z + knobXZ.z);
    // wipers: sweep while it rains, otherwise finish the current sweep and park
    const TAU = Math.PI * 2, wsp = dt * (c.rain > 0.7 ? 4.4 : 2.8);
    if (c.rain > 0.25) wiperPhase += wsp; else wiperPhase = Math.min(Math.ceil(wiperPhase / TAU - 1e-6) * TAU, wiperPhase + wsp);
    const sw = (1 - Math.cos(wiperPhase)) * 0.5;
    wipers.forEach(w => { w.rotation.z = 0.03 + sw * 1.25; });
    // arms
    arms.forEach(a => {
      const left = a.side === 'L';
      // rim-local polar angle: rim turns clockwise (negative z) when steering right; hands slide only part of the way
      const ang = (left ? Math.PI - 0.12 : 0.12) - wheelAng * 0.62;
      _p.set(Math.cos(ang) * WHEEL_R, Math.sin(ang) * WHEEL_R, 0.004).applyMatrix4(wheelG.matrix);
      let w = 0; if (!left) w = sp.w;
      _back.copy(a.sh).sub(_p).normalize();
      if (!left && w > 0) {
        _p.lerp(_k, w);
        _back.copy(a.sh).sub(_p).normalize();
      }
      _w.copy(_p).addScaledVector(_back, 0.085);
      _aim.copy(_back).multiplyScalar(-1); _aim.y -= left ? 0.05 : 0.05 + w * 0.5;
      const roll = left ? 0.75 - wheelAng * 0.25 : -0.75 - wheelAng * 0.25;
      solveArm(a, _w, _aim, left ? roll : lerp(roll, -0.1, w));
    });
  }

  // camera rig: eye position & forward point, both in world space
  const _eye = V(0, 0, 0), _fw = V(0, 0, 0);
  function eyeRig(sway, look) {
    root.updateMatrixWorld();
    _eye.set(EYE.x + sway, EYE.y, EYE.z); root.localToWorld(_eye);
    _fw.set(EYE.x + sway + look * 2.4, EYE.y - 0.55, -9); root.localToWorld(_fw);
    return { eye: _eye, target: _fw, up: V(0, 1, 0).applyQuaternion(root.quaternion) };
  }

  const debug = () => ({ kind: curKind, wheelAng, shift: { ...shiftS }, arms: arms.map(a => ({ s: a.side, hand: a.hand.position.toArray().map(v => +v.toFixed(3)), vis: a.hand.visible, upper: a.upper.scale.z })), knob: knobXZ });
  return { init, update, shift, seek, debug, setGear, setAccent, setCar, setUnit, eyeRig, get group() { return root; }, set visible(v) { if (root.visible !== v) root.visible = v; }, get visible() { return root.visible; } };
})();
