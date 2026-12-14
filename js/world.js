/* World: endless 3D low-poly highway, sky, day/night cycle, weather. (Three.js r149 global THREE)
 * Player stays at z = 0 and the world scrolls toward the camera (+Z). Travelled distance = World.dist.
 */
const World = (() => {
  const LANES = 4, LANE_W = 3.6, ROAD_HALF = LANES * LANE_W / 2;   // 7.2
  const PAVED = ROAD_HALF + 2.0;                                     // asphalt incl. shoulders
  const BARRIER = ROAD_HALF + 1.2;
  const CHUNK = 60, NCH = 9;
  const laneX = i => (i - (LANES - 1) / 2) * LANE_W;
  const OPP_C = 18.8, OPP_LANES = 3, oppX = i => 15.2 + i * LANE_W;     // opposite carriageway (3 lanes, right of the median)
  const TRACK_X = -(PAVED + 9);                                         // railway on the left

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const hash = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
  function rngFor(seed) { let a = seed | 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  const C = hex => new THREE.Color(hex);
  const mix = (a, b, t) => a.clone().lerp(b, t);

  let renderer, scene, camera, sky, sun, moon, stars, clouds = [], hemi, sunLight, moonLight;
  let chunks = [], rainMesh, rainPos, rainCol, rainVel, RAIN_N = 1500, snowPts, snowPos, snowSeed;
  const NPUD = 9, NSNW = 22;
  const settings = { quality: 'high', timeMode: 'cycle', cycleSecs: 180, weatherMode: 'auto' };
  const env = { t: 0.36, hours: 8.6, night: 0, day: 1, rain: 0, snow: 0, fog: 0, cloud: 0.1, wet: 0, puddle: 0, cover: 0, grip: 1, label: 'Clear', flash: 0 };
  const target = { rain: 0, snow: 0, fog: 0, cloud: 0.1 };
  let weatherName = 'clear', weatherTimer = 40, dist = 0, flashT = 0, lightningTimer = 6;
  const listeners = { thunder: null };

  // ----- materials (shared, recoloured by the environment each frame) -----
  const M = {
    road: new THREE.MeshStandardMaterial({ color: 0x3a3f48, flatShading: true, roughness: 0.92, metalness: 0.0 }),
    ground: new THREE.MeshStandardMaterial({ color: 0x7fae52, flatShading: true, roughness: 1, vertexColors: true }),
    base: new THREE.MeshStandardMaterial({ color: 0x7fae52, roughness: 1 }),
    mark: new THREE.MeshBasicMaterial({ color: 0xf2f2f2 }),
    markY: new THREE.MeshBasicMaterial({ color: 0xf5c518 }),
    barrier: new THREE.MeshStandardMaterial({ color: 0xb9bec7, flatShading: true, roughness: 0.9 }),
    leaf: [0x4f9a3c, 0x5fa845, 0x3f8a46].map(c => new THREE.MeshStandardMaterial({ color: c, flatShading: true, roughness: 0.9 })),
    trunk: new THREE.MeshStandardMaterial({ color: 0x6b4a33, flatShading: true, roughness: 1 }),
    rock: new THREE.MeshStandardMaterial({ color: 0x8b9099, flatShading: true, roughness: 1 }),
    pole: new THREE.MeshStandardMaterial({ color: 0x7c8590, flatShading: true, roughness: 0.6, metalness: 0.4 }),
    lamp: new THREE.MeshStandardMaterial({ color: 0xffc070, emissive: 0xff9a3c, emissiveIntensity: 0, flatShading: true }),
    puddle: new THREE.MeshStandardMaterial({ color: 0x6a7f94, roughness: 0.04, metalness: 0.15, transparent: true, opacity: 0.88, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }),
    snowp: new THREE.MeshStandardMaterial({ color: 0xf3f7ff, roughness: 0.95, flatShading: true }),
    pool: new THREE.MeshBasicMaterial({ color: 0xffd18a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }),
    ballast: new THREE.MeshStandardMaterial({ color: 0x7b7870, flatShading: true, roughness: 1 }),
    rail: new THREE.MeshStandardMaterial({ color: 0xb4bcc7, flatShading: true, roughness: 0.4, metalness: 0.6 }),
    sleeper: new THREE.MeshStandardMaterial({ color: 0x4d4238, flatShading: true, roughness: 1 }),
    wire: new THREE.MeshStandardMaterial({ color: 0x15181d, roughness: 0.6 }),
    cloud: new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.92, fog: false }),
    sunM: new THREE.MeshBasicMaterial({ color: 0xfff2c0, fog: false }),
    moonM: new THREE.MeshBasicMaterial({ color: 0xdfe8ff, fog: false }),
  };
  const signMats = [];

  // ----- geometry helpers -----
  function bake(geo, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1) {
    const g = geo.clone(); g.scale(sx, sy, sz); g.translate(x, y, z); return g.index ? g.toNonIndexed() : g;
  }
  function merge(list) {
    let n = 0; list.forEach(g => n += g.attributes.position.count);
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3); let o = 0;
    list.forEach(g => { pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3); o += g.attributes.position.count; });
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    return out;
  }
  const G = {};
  function buildGeos() {
    G.trunk = merge([bake(new THREE.CylinderGeometry(0.22, 0.34, 1.8, 5), 0, 0.9, 0)]);
    G.pine = merge([
      bake(new THREE.ConeGeometry(2.0, 2.6, 6), 0, 2.4, 0), bake(new THREE.ConeGeometry(1.55, 2.3, 6), 0, 3.7, 0), bake(new THREE.ConeGeometry(1.1, 2.0, 6), 0, 4.9, 0),
    ]);
    G.round = merge([bake(new THREE.IcosahedronGeometry(1.9, 0), 0, 3.3, 0, 1, 1.1, 1), bake(new THREE.IcosahedronGeometry(1.2, 0), 1.2, 2.7, 0.5), bake(new THREE.IcosahedronGeometry(1.1, 0), -1.1, 2.6, -0.4)]);
    G.rock = new THREE.DodecahedronGeometry(1, 0);
    G.pole = new THREE.CylinderGeometry(0.09, 0.12, 8, 5); G.pole.translate(0, 4, 0);
    G.arm = new THREE.BoxGeometry(2.4, 0.12, 0.14); G.head = new THREE.BoxGeometry(0.9, 0.14, 0.4);
    G.pool = new THREE.CircleGeometry(6.5, 12); G.pool.rotateX(-Math.PI / 2);
    G.pud = new THREE.CircleGeometry(1, 9); G.pud.rotateX(-Math.PI / 2);     // puddle: slightly irregular low-poly blob
    { const pa = G.pud.attributes.position, rj = rngFor(31); for (let i = 1; i < pa.count; i++) { const f = 0.78 + rj() * 0.3; pa.setX(i, pa.getX(i) * f); pa.setZ(i, pa.getZ(i) * f); } }
    G.snp = new THREE.CylinderGeometry(1, 1.15, 0.07, 7, 1); G.snp.translate(0, 0.035, 0);
    { const pa = G.snp.attributes.position, rj = rngFor(47); for (let i = 0; i < pa.count; i++) { const f = 0.8 + rj() * 0.35; pa.setX(i, pa.getX(i) * f); pa.setZ(i, pa.getZ(i) * f); } }
    G.ring = new THREE.RingGeometry(0.82, 1, 14); G.ring.rotateX(-Math.PI / 2);
    G.dash = new THREE.BoxGeometry(0.16, 0.02, 3.2);
    G.sleeper = new THREE.BoxGeometry(2.5, 0.1, 0.3); G.mast = new THREE.BoxGeometry(0.24, 6.4, 0.24); G.mastArm = new THREE.BoxGeometry(3.1, 0.12, 0.12); G.wire = new THREE.BoxGeometry(0.035, 0.035, CHUNK);
    G.barrier = (() => { const g = new THREE.BoxGeometry(0.6, 0.85, CHUNK); const p = g.attributes.position; for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) p.setX(i, p.getX(i) * 0.4); g.computeVertexNormals(); return g; })();
    G.cloud = merge([bake(new THREE.IcosahedronGeometry(14, 0), 0, 0, 0, 1.4, 0.7, 1), bake(new THREE.IcosahedronGeometry(11, 0), 18, -2, 3, 1.3, 0.7, 1), bake(new THREE.IcosahedronGeometry(10, 0), -17, -3, -2, 1.3, 0.7, 1)]);
  }

  // ----- terrain height (world coordinates) -----
  function hfun(wx, ws) {
    const d0 = Math.abs(wx) - PAVED, d = Math.abs(wx) - (wx > 0 ? 28 : 31);   // flat out to the far side of the opposite road / railway
    if (d <= 0) return -0.3;
    const m = smooth(0, 16, d);
    const n = Math.sin(wx * 0.09 + ws * 0.047) * 0.55 + Math.sin(wx * 0.21 - ws * 0.083 + 1.3) * 0.3 + Math.sin(ws * 0.031 + wx * 0.05 + 2.1) * 0.45 + 0.9;
    return -0.3 + m * n * 2.6 * (1 + Math.min(1, d0 / 80) * 0.9);
  }

  function makeTerrain(side) {
    const w = 100, cx = side * (PAVED + w / 2);
    let g = new THREE.PlaneGeometry(w, CHUNK, 14, 10); g.rotateX(-Math.PI / 2); g = g.toNonIndexed();
    const lx = new Float32Array(g.attributes.position.count), lz = new Float32Array(lx.length);
    for (let i = 0; i < lx.length; i++) { lx[i] = g.attributes.position.getX(i); lz[i] = g.attributes.position.getZ(i); }
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(lx.length * 3), 3));
    const m = new THREE.Mesh(g, M.ground); m.frustumCulled = false;
    m.userData = { lx, lz, cx }; m.position.x = cx;
    return m;
  }
  function shapeTerrain(m, sC) {
    const { lx, lz, cx } = m.userData, g = m.geometry, p = g.attributes.position, c = g.attributes.color;
    for (let i = 0; i < lx.length; i++) p.setY(i, hfun(cx + lx[i], sC - lz[i]));
    for (let t = 0; t < lx.length; t += 3) {
      const wx = cx + lx[t], ws = sC - lz[t];
      const b = 0.8 + hash(Math.round(wx * 0.37), Math.round(ws * 0.41) + t) * 0.34;
      const hh = clamp((p.getY(t) + p.getY(t + 1) + p.getY(t + 2)) / 3 / 12, 0, 1) * 0.12;
      for (let k = 0; k < 3; k++) c.setXYZ(t + k, b + hh, b + hh, b + hh);
    }
    p.needsUpdate = true; c.needsUpdate = true; g.computeVertexNormals();
  }

  // ----- chunks -----
  const SIGNS = ['EXIT 12  ·  500 m', 'CITY CENTRE  →', 'AIRPORT  ↑  3 km', 'NEXT SERVICES 12 km', 'SOUTH BEACH  ↑  40', 'NO TRUCKS  EXIT ONLY'];
  const signTex = [];
  function makeSignTex(txt) {
    const c = document.createElement('canvas'); c.width = 512; c.height = 128; const x = c.getContext('2d');
    x.fillStyle = '#1f6fb5'; x.fillRect(0, 0, 512, 128); x.strokeStyle = '#fff'; x.lineWidth = 5; x.strokeRect(8, 8, 496, 112);
    x.fillStyle = '#fff'; x.font = 'bold 44px system-ui, Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(txt, 256, 68);
    const t = new THREE.CanvasTexture(c); t.anisotropy = 4; return t;
  }

  function makeChunk() {
    const g = new THREE.Group();
    const road = new THREE.Mesh(new THREE.BoxGeometry(PAVED * 2, 0.3, CHUNK), M.road); road.position.y = -0.15; g.add(road);
    // lane markings
    for (let i = 1; i < LANES; i++) for (let k = 0; k < 6; k++) { const d = new THREE.Mesh(G.dash, i === 2 ? M.markY : M.mark); d.position.set(-ROAD_HALF + i * LANE_W, 0.012, -CHUNK / 2 + 5 + k * 10); g.add(d); }
    [-1, 1].forEach(s => {
      const e = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.02, CHUNK), M.mark); e.position.set(s * (ROAD_HALF - 0.3), 0.012, 0); g.add(e);
      const b = new THREE.Mesh(G.barrier, M.barrier); b.position.set(s * BARRIER, 0.42, 0); g.add(b);
    });
    // opposite carriageway + median barrier
    const opp = new THREE.Mesh(new THREE.BoxGeometry(12.8, 0.3, CHUNK), M.road); opp.position.set(OPP_C, -0.15, 0); g.add(opp);
    [17.0, 20.6].forEach(x => { for (let k = 0; k < 6; k++) { const d = new THREE.Mesh(G.dash, M.mark); d.position.set(x, 0.012, -CHUNK / 2 + 5 + k * 10); g.add(d); } });
    [13.6, 24.0].forEach(x => { const e = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.02, CHUNK), M.mark); e.position.set(x, 0.012, 0); g.add(e); });
    const mb = new THREE.Mesh(G.barrier, M.barrier); mb.position.set(12.0, 0.42, 0); g.add(mb);
    // railway: ballast, rails, sleepers (instanced), catenary masts and wires
    const bal = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.3, CHUNK), M.ballast); bal.position.set(TRACK_X, -0.05, 0); g.add(bal);
    [-0.72, 0.72].forEach(dx => { const r = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.16, CHUNK), M.rail); r.position.set(TRACK_X + dx, 0.18, 0); g.add(r); });
    const sl = new THREE.InstancedMesh(G.sleeper, M.sleeper, 24), mm = new THREE.Matrix4();
    for (let i = 0; i < 24; i++) { mm.setPosition(TRACK_X, 0.13, -CHUNK / 2 + 1.25 + i * 2.5); sl.setMatrixAt(i, mm); } g.add(sl);
    [-15, 15].forEach(z => {
      const pole = new THREE.Mesh(G.mast, M.pole); pole.position.set(TRACK_X - 3.0, 3.2, z); g.add(pole);
      const arm = new THREE.Mesh(G.mastArm, M.pole); arm.position.set(TRACK_X - 1.5, 5.9, z); g.add(arm);
    });
    [5.5, 5.0].forEach(y => { const w = new THREE.Mesh(G.wire, M.wire); w.position.set(TRACK_X, y, 0); g.add(w); });
    // weather patches on the tarmac: puddles (with ripples) and little snow drifts
    const pud = [], snw = [];
    for (let i = 0; i < NPUD; i++) {
      const m = new THREE.Mesh(G.pud, M.puddle); m.position.y = 0.022; m.renderOrder = 1; m.visible = false; g.add(m);
      const rg = new THREE.Mesh(G.ring, new THREE.MeshBasicMaterial({ color: 0xdfeaf5, transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })); rg.position.y = 0.004; rg.userData.ph = Math.random(); m.add(rg);
      const rg2 = rg.clone(); rg2.material = rg.material.clone(); rg2.userData = { ph: Math.random() }; m.add(rg2);
      pud.push(m);
    }
    for (let i = 0; i < NSNW; i++) { const m = new THREE.Mesh(G.snp, M.snowp); m.visible = false; g.add(m); snw.push(m); }
    const tl = makeTerrain(-1), tr = makeTerrain(1); g.add(tl, tr);
    const deco = new THREE.Group(); g.add(deco);
    g.userData = { s0: 0, tl, tr, deco, pud, snw, signs: [] };
    scene.add(g); return g;
  }

  // ----- roadside structures: houses, apartment blocks, offices, warehouses, factory, gas station, billboards, pylons, turbines, silos, overpass -----
  let ST = null;
  function facadeTex(cols, rows, wall, win, litP, seed) {
    const W = cols * 16, H = rows * 16, mk = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c; };
    const a = mk(), b = mk(), x = a.getContext('2d'), e = b.getContext('2d'), rr = rngFor(seed);
    x.fillStyle = wall; x.fillRect(0, 0, W, H); e.fillStyle = '#000'; e.fillRect(0, 0, W, H);
    for (let cI = 0; cI < cols; cI++) for (let rI = 0; rI < rows; rI++) {
      const lit = rr() < litP; x.fillStyle = lit ? '#ffe9a8' : win; x.fillRect(cI * 16 + 3, rI * 16 + 4, 10, 8);
      if (lit) { e.fillStyle = '#ffd37a'; e.fillRect(cI * 16 + 3, rI * 16 + 4, 10, 8); }
    }
    const t = c => { const tx = new THREE.CanvasTexture(c); tx.magFilter = THREE.NearestFilter; tx.anisotropy = 4; return tx; };
    return { map: t(a), emi: t(b) };
  }
  function adTex(txt, bg, fg, sub) {
    const c = document.createElement('canvas'); c.width = 512; c.height = 192; const x = c.getContext('2d');
    x.fillStyle = bg; x.fillRect(0, 0, 512, 192); x.fillStyle = 'rgba(255,255,255,.18)'; x.beginPath(); x.moveTo(0, 192); x.lineTo(150, 0); x.lineTo(260, 0); x.lineTo(110, 192); x.fill();
    x.fillStyle = fg; x.font = '900 74px Arial Black, Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(txt, 256, 88);
    x.font = 'bold 30px Arial, sans-serif'; x.fillText(sub, 256, 152); const t = new THREE.CanvasTexture(c); t.anisotropy = 4; return new THREE.MeshBasicMaterial({ map: t });
  }
  function gableGeo(w, h, d) {   // triangular prism, ridge along z
    const hw = w / 2, hd = d / 2, v = [-hw, 0, -hd, hw, 0, -hd, 0, h, -hd, -hw, 0, hd, hw, 0, hd, 0, h, hd];
    const idx = [0, 2, 1, 3, 4, 5, 0, 3, 5, 0, 5, 2, 1, 2, 5, 1, 5, 4, 0, 1, 4, 0, 4, 3];
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
  }
  function initStruct() {
    const std = (c, o = {}) => new THREE.MeshStandardMaterial(Object.assign({ color: c, flatShading: true, roughness: 0.9 }, o));
    ST = { facades: [], mats: {}, geo: {} };
    const defs = [   // name, cols, rows, wall, window, lit probability, size
      ['apt', 5, 8, '#c9b49a', '#33465c', 0.35, [14, 24, 12]], ['apt2', 6, 9, '#a96f5a', '#2e3e52', 0.3, [16, 28, 13]],
      ['tower', 4, 18, '#5b7fa6', '#223a55', 0.4, [10, 52, 10]], ['tower2', 5, 14, '#9aa5b3', '#2a3a4d', 0.4, [12, 40, 12]],
      ['office', 8, 5, '#b9c0c9', '#2b3a4a', 0.3, [26, 16, 14]], ['ware', 12, 2, '#d8dde3', '#6b7684', 0.0, [32, 8, 16]], ['shop', 4, 2, '#e9e1cf', '#34495e', 0.4, [9, 4, 7]],
    ];
    defs.forEach(([n, c, r, wall, win, lp, sz], i) => {
      const f = facadeTex(c, r, wall, win, lp, 100 + i);
      const mat = new THREE.MeshStandardMaterial({ map: f.map, emissiveMap: f.emi, emissive: 0xffe0a0, emissiveIntensity: 0, flatShading: true, roughness: 0.85 });
      ST.facades.push(mat); ST.mats[n] = mat; ST.geo[n] = new THREE.BoxGeometry(sz[0], sz[1], sz[2]); ST.geo[n].userData = { sz };
    });
    ST.walls = [0xf1e6d0, 0xe8d3b9, 0xcfe0e8, 0xe7c9c0, 0xd9e2c8].map(c => std(c));
    ST.roofs = [std(0xa0432f), std(0x6b7280), std(0x4f6d4a)];
    ST.houseBox = new THREE.BoxGeometry(8, 4.2, 7); ST.gable = gableGeo(9, 3, 7.6); ST.door = new THREE.BoxGeometry(1.1, 2.1, 0.2); ST.win = new THREE.BoxGeometry(1.2, 1.1, 0.2);
    ST.m = { dark: std(0x2b3038), win: std(0x3a5068), concrete: std(0xb9bec6), conc2: std(0x8f969f), metal: std(0x8e98a6, { metalness: 0.2 }), white: std(0xf4f6f8), red: std(0xd9382c), pole: std(0x9aa3ae), roofflat: std(0x585f69), stripeR: std(0xe5483d), stripeW: std(0xf2f2f2), blade: std(0xeef1f4), grass: std(0x7da85a), sign: new THREE.MeshBasicMaterial({ color: 0xffd23f }), canopy: std(0xe8ecef), fence: std(0x6b727c) };
    ST.ads = [adTex('SUNNY BAY', '#1f8fd1', '#fff', 'VISIT THE COAST'), adTex('FUEL UP', '#d9382c', '#fff', 'OPEN 24 HOURS'), adTex('MEGAMART', '#2f9e44', '#fff', 'LOW PRICES EVERY DAY'), adTex('PIXEL PHONE', '#4c3bcf', '#ffd23f', 'THE NEW 9 IS HERE'), adTex('ROAD CAFE', '#8a5a2b', '#fff3d6', 'NEXT EXIT')];
    ST.g = { cyl: new THREE.CylinderGeometry(1, 1, 1, 10), cone: new THREE.ConeGeometry(1, 1, 10), box: new THREE.BoxGeometry(1, 1, 1), pyr: new THREE.ConeGeometry(1, 1, 4, 1, true) };
    ST.g.pyr.rotateY(Math.PI / 4);
  }
  const stMesh = (deco, geo, mat, x, y, z, sx = 1, sy = 1, sz = 1, ry = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.scale.set(sx, sy, sz); m.rotation.y = ry; deco.add(m); return m; };

  function buildStructure(deco, u, type, x, y, z, side, r) {
    const g = ST.g, m = ST.m, face = -side;   // face = direction towards the road
    const box = (mat, w, h, d, px, py, pz, ry = 0) => stMesh(deco, g.box, mat, x + px, y + py, z + pz, w, h, d, ry);
    const found = (w, d, h = 1) => box(m.conc2, w + 1, h + 4, d + 1, 0, -2 + h / 2, 0);
    switch (type) {
      case 'apt': case 'apt2': case 'tower': case 'tower2': case 'office': case 'ware': {
        const sz = ST.geo[type].userData.sz, hs = type === 'ware' ? 1 : 0.85 + r() * 0.35, h = sz[1] * hs;
        found(sz[0], sz[2]); const b = stMesh(deco, ST.geo[type], ST.mats[type], x, y + h / 2, z, 1, hs, 1, type === 'ware' ? Math.PI / 2 : 0); b.rotation.y = type === 'ware' ? Math.PI / 2 : 0;
        const rw = type === 'ware' ? sz[2] : sz[0], rd = type === 'ware' ? sz[0] : sz[2];
        box(m.roofflat, rw + 0.6, 0.5, rd + 0.6, 0, h + 0.2, 0); box(m.dark, 2.2, 1.4, 2.2, rw * 0.15, h + 1.1, 0);
        if (type === 'tower' || type === 'tower2') { box(m.metal, 0.3, 7, 0.3, 0, h + 4, 0); box(m.red, 0.5, 0.5, 0.5, 0, h + 7.5, 0); }
        if (type === 'ware') { for (let i = 0; i < 3; i++) box(m.dark, 4, 4.2, 0.3, -9 + i * 9, 2.1, -rw / 2 + 0.2 + 0 + (side > 0 ? -0.0 : 0.0)); }
        break;
      }
      case 'house': {
        for (let i = 0; i < 3; i++) {
          const hx = (i - 1) * 13 * 0.9, hz = (i % 2) * 6 - 3, wall = ST.walls[Math.floor(r() * ST.walls.length)], roof = ST.roofs[Math.floor(r() * ST.roofs.length)];
          stMesh(deco, ST.houseBox, wall, x + hx, y + 2.1, z + hz); stMesh(deco, ST.gable, roof, x + hx, y + 4.2, z + hz, 1, 1, 1, i % 2 ? 0 : 0);
          stMesh(deco, ST.door, m.dark, x + hx + face * 4.0 * 0 + 0, y + 1.05, z + hz + 3.55); stMesh(deco, ST.win, m.win, x + hx - 2.4, y + 2.4, z + hz + 3.55); stMesh(deco, ST.win, m.win, x + hx + 2.4, y + 2.4, z + hz + 3.55);
          stMesh(deco, g.box, m.conc2, x + hx, y - 1.5, z + hz, 9, 4, 8);
        }
        box(m.grass, 44, 0.3, 24, 0, 0.05, 0); break;
      }
      case 'gas': {
        found(16, 10); box(m.canopy, 15, 0.7, 9, 0, 5.4, 0); box(m.red, 15.1, 0.5, 9.1, 0, 5.0, 0); box(m.white, 15.1, 0.2, 9.1, 0, 5.75, 0);
        [-6, 6].forEach(px => [-3, 3].forEach(pz => box(m.metal, 0.5, 5.2, 0.5, px, 2.6, pz)));
        [-3.5, 3.5].forEach(px => [-1.6, 1.6].forEach(pz => { box(m.red, 0.8, 1.7, 0.6, px, 0.9, pz); box(m.dark, 0.6, 0.5, 0.62, px, 1.4, pz); }));
        box(m.conc2, 15, 0.15, 9, 0, 0.05, 0);
        stMesh(deco, ST.geo.shop, ST.mats.shop, x - face * 12, y + 2, z - 1, 1.1, 1, 1.15); box(m.red, 10.5, 0.5, 8.6, -face * 12, 4.3, -1);
        box(m.pole, 0.5, 11, 0.5, face * 10, 5.5, 8); box(m.sign, 3.4, 2.4, 0.4, face * 10, 11, 8); box(m.red, 3.6, 0.6, 0.5, face * 10, 12.4, 8); break;
      }
      case 'billboard': {
        box(m.pole, 0.5, 9, 0.5, -3.5, 4.5, 0); box(m.pole, 0.5, 9, 0.5, 3.5, 4.5, 0); box(m.dark, 13, 5.6, 0.4, 0, 10.2, -0.3);
        const ad = new THREE.Mesh(new THREE.PlaneGeometry(12.4, 4.9), ST.ads[Math.floor(r() * ST.ads.length)]); ad.position.set(x, y + 10.2, z - 0.05); deco.add(ad); box(m.metal, 13.2, 0.3, 0.9, 0, 13.2, 0);
        deco.children[deco.children.length - 1].rotation.y = 0; ad.rotation.y = 0; break;
      }
      case 'pylon': {
        stMesh(deco, g.pyr, m.pole, x, y + 14, z, 3.4, 28, 3.4); box(m.pole, 14, 0.5, 0.5, 0, 24, 0); box(m.pole, 10, 0.5, 0.5, 0, 19.5, 0);
        [-6.5, 0, 6.5].forEach(px => box(m.white, 0.4, 1.6, 0.4, px, 23, 0)); break;
      }
      case 'turbine': {
        const h = 48; stMesh(deco, g.cyl, m.blade, x, y + h / 2, z, 1.3, h, 1.3); box(m.blade, 2.4, 2.4, 6, 0, h, 0.4);
        const rotor = new THREE.Group(); rotor.position.set(x, y + h, z + 3.6); deco.add(rotor);
        for (let i = 0; i < 3; i++) { const bl = new THREE.Mesh(g.box, m.blade); bl.scale.set(1.4, 26, 0.35); bl.position.set(0, 13 * Math.cos(i * 2.094) , 0); const pv = new THREE.Group(); pv.rotation.z = i * 2.094; bl.position.set(0, 13, 0); pv.add(bl); rotor.add(pv); }
        stMesh(rotor, g.cone, m.red, 0, 0, 0.8, 1.3, 2.4, 1.3).rotation.x = Math.PI / 2; (u.rotors = u.rotors || []).push(rotor); break;
      }
      case 'silo': {
        for (let i = 0; i < 3; i++) { stMesh(deco, g.cyl, m.metal, x + i * 7 - 7, y + 8, z, 3.2, 16, 3.2); stMesh(deco, g.cone, m.dark, x + i * 7 - 7, y + 17.2, z, 3.3, 2.6, 3.3); }
        box(m.conc2, 22, 1.5, 8, 0, -0.2, 0); box(m.metal, 16, 0.6, 0.6, 0, 15.5, 0); break;
      }
      case 'water': {
        [[-1.8, -1.8], [1.8, -1.8], [-1.8, 1.8], [1.8, 1.8]].forEach(([px, pz]) => box(m.metal, 0.5, 15, 0.5, px, 7.5, pz)); box(m.metal, 4.4, 0.4, 0.3, 0, 8, 1.8); box(m.metal, 4.4, 0.4, 0.3, 0, 8, -1.8);
        stMesh(deco, g.cyl, m.white, x, y + 17, z, 4.6, 5, 4.6); stMesh(deco, g.cone, m.red, x, y + 20.8, z, 4.9, 3, 4.9); box(m.red, 9.4, 0.8, 0.3, 0, 17, 4.6 * 0); break;
      }
      case 'factory': {
        found(28, 16); box(m.concrete, 26, 9, 14, 0, 4.5, 0); for (let i = 0; i < 4; i++) { const sa = box(m.roofflat, 6.4, 3, 14, -9.6 + i * 6.4, 10.4, 0); sa.scale.y = 1; }
        [-8, 4].forEach((px, i) => { for (let s = 0; s < 4; s++) stMesh(deco, g.cyl, s % 2 ? m.stripeW : m.stripeR, x + px - 3 - i * 2, y + 20 + s * 5, z - 8, 1.7 - s * 0.1, 5, 1.7 - s * 0.1); });
        box(m.dark, 5, 5, 0.3, 4, 2.5, 7.1); box(m.win, 20, 1.6, 0.3, -1, 6.5, 7.1); break;
      }
    }
  }
  function overpass(deco, lz) {
    ST || initStruct(); const m = ST.m, g = ST.g, B = (mat, w, h, d, x, y, z) => stMesh(deco, g.box, mat, x, y, z, w, h, d);
    B(m.concrete, 62, 0.9, 10, 4, 7.45, lz); B(m.conc2, 62, 0.35, 0.5, 4, 8.1, lz - 4.9); B(m.conc2, 62, 0.35, 0.5, 4, 8.1, lz + 4.9);
    B(m.concrete, 62, 1.2, 0.35, 4, 8.5, lz - 5.05); B(m.concrete, 62, 1.2, 0.35, 4, 8.5, lz + 5.05); B(m.dark, 62, 0.2, 9.5, 4, 7.0, lz);
    [-10.8, 12, 26.6].forEach(x => { B(m.concrete, 1.5, 7.2, 3.2, x, 3.5, lz); B(m.conc2, 2.2, 0.4, 4.2, x, 6.8, lz); });
    [-27.5, 35.5].forEach(x => { B(m.conc2, 3.2, 9, 10, x, 3.4, lz); B(m.conc2, 8, 1.2, 10, x + (x < 0 ? -2 : 2), 0.2, lz); });
    for (let i = -12; i <= 12; i++) { B(m.metal, 0.12, 1.0, 0.12, 4 + i * 2.5, 9.0, lz - 4.9); B(m.metal, 0.12, 1.0, 0.12, 4 + i * 2.5, 9.0, lz + 4.9); }
    [-10, 18].forEach(x => { B(m.pole, 0.3, 4.2, 0.3, x, 9.8, lz - 4.9); B(m.sign, 0.9, 0.3, 0.9, x, 12, lz - 4.9); });
  }
  function addStructures(deco, u, r, k, s0, sC) {
    ST || initStruct(); u.rotors = [];
    const foot = [], slots = { low: 1, medium: 2, high: 3 }[settings.quality] || 2;
    [-1, 1].forEach(side => {
      for (let i = 0; i < slots; i++) {
        if (r() < 0.22) continue;
        const near = i % 2 === 0, ws = s0 + (i + 0.5 + (r() - 0.5) * 0.4) * CHUNK / slots, lz = sC - ws, roll = r();
        let type, x, rad;
        if (near) { x = side * (40 + r() * 8); type = roll < 0.2 ? 'house' : roll < 0.34 ? 'ware' : roll < 0.43 ? 'gas' : roll < 0.58 ? 'billboard' : roll < 0.7 ? 'apt' : roll < 0.8 ? 'pylon' : roll < 0.87 ? 'factory' : roll < 0.93 ? 'water' : 'silo'; }
        else { x = side * (64 + r() * 24); type = roll < 0.28 ? 'tower' : roll < 0.43 ? 'tower2' : roll < 0.6 ? 'apt2' : roll < 0.74 ? 'office' : 'turbine'; }
        if (type === 'gas' && side < 0) type = 'billboard';
        if (type === 'billboard') x = side * (33 + r() * 3);
        if (type === 'pylon') x = side * (36 + r() * 4);
        rad = { house: 24, ware: 20, gas: 16, billboard: 7, apt: 10, pylon: 4, factory: 18, water: 6, silo: 14, tower: 7, tower2: 8, apt2: 11, office: 16, turbine: 5 }[type] || 10;
        const y = hfun(x, s0 + CHUNK / 2) - 0.1, rot = 0;
        buildStructure(deco, u, type, x, Math.max(y, hfun(x - rad * 0.5, ws), hfun(x + rad * 0.5, ws)) , lz, side, r);
        foot.push([x, lz, rad]);
      }
    });
    if (k % 7 === 3 && k % 5 !== 0) overpass(deco, sC - (s0 + 18)), foot.push([0, sC - (s0 + 18), 0]);
    return foot;
  }

  function fillChunk(ch, k) {
    const s0 = k * CHUNK, sC = s0 + CHUNK / 2, u = ch.userData;
    u.s0 = s0; u.k = k;
    shapeTerrain(u.tl, sC); shapeTerrain(u.tr, sC);
    const rw = rngFor(k * 7919 + 1013), roadX = () => (rw() < 0.78 ? (rw() - 0.5) * 13.2 : 14.2 + rw() * 8.6);
    u.pud.forEach(m => { const rr = 1.1 + rw() * 1.5; m.userData = { th: rw() * 0.75, rx: rr, rz: rr * (1.3 + rw() * 1.1) }; m.position.x = roadX(); m.position.z = (rw() - 0.5) * (CHUNK - 6); m.rotation.y = (rw() - 0.5) * 0.3; });
    u.snw.forEach((m, i) => {
      const edge = i < 6, rr = edge ? 0.4 + rw() * 0.3 : 0.6 + rw() * 1.2;
      m.userData = { th: rw() * 0.8, rx: rr, rz: edge ? rr * (2 + rw() * 2.5) : rr * (0.9 + rw() * 0.8) };
      m.position.x = edge ? (i % 2 ? 1 : -1) * (7.55 + rw() * 0.55) : roadX(); m.position.z = (rw() - 0.5) * (CHUNK - 6); m.rotation.y = rw() * 6.28;
    });
    const deco = u.deco; while (deco.children.length) deco.remove(deco.children[0]);
    const r = rngFor(k * 9301 + 49297);
    const perSide = { low: 2, medium: 5, high: 8 }[settings.quality] || 5;
    const foot = addStructures(deco, u, r, k, s0, sC);
    [-1, 1].forEach(side => {
      for (let i = 0; i < perSide; i++) {
        const wx = side * ((side < 0 ? 33 : 30) + r() * (i < 2 ? 12 : 55)), ws = s0 + r() * CHUNK, y = hfun(wx, ws);
        const kind = r(), sc = 0.8 + r() * 0.9, lz = sC - ws;
        if (foot.some(f => (wx - f[0]) * (wx - f[0]) + (lz - f[1]) * (lz - f[1]) < (f[2] + 3) * (f[2] + 3))) continue;
        if (kind > 0.9) { const rk = new THREE.Mesh(G.rock, M.rock); const s = 0.8 + r() * 1.8; rk.scale.set(s, s * 0.7, s * 0.9); rk.rotation.y = r() * 6; rk.position.set(wx, y + 0.2, lz); deco.add(rk); continue; }
        const leaf = M.leaf[Math.floor(r() * 3)];
        const t = new THREE.Mesh(G.trunk, M.trunk), l = new THREE.Mesh(kind > 0.45 ? G.pine : G.round, leaf);
        [t, l].forEach(o => { o.scale.setScalar(sc); o.position.set(wx, y, lz); o.rotation.y = r() * 6; deco.add(o); });
      }
      // street lamps
      for (let j = 0; j < 2; j++) {
        const ws = s0 + 12 + j * 30, lz = sC - ws, x = side * (BARRIER + 0.7);
        const p = new THREE.Mesh(G.pole, M.pole); p.position.set(x, 0, lz); deco.add(p);
        const a = new THREE.Mesh(G.arm, M.pole); a.position.set(x - side * 1.1, 7.95, lz); deco.add(a);
        const h = new THREE.Mesh(G.head, M.lamp); h.position.set(x - side * 2.1, 7.9, lz); deco.add(h);
        const pl = new THREE.Mesh(G.pool, M.pool); pl.position.set(x - side * 4.2, 0.03, lz); deco.add(pl);
        if (side > 0) {
          const a2 = new THREE.Mesh(G.arm, M.pole); a2.position.set(x + 1.1, 7.95, lz); deco.add(a2);
          const h2 = new THREE.Mesh(G.head, M.lamp); h2.position.set(x + 2.1, 7.9, lz); deco.add(h2);
          const p2 = new THREE.Mesh(G.pool, M.pool); p2.position.set(x + 4.6, 0.03, lz); deco.add(p2);
        }
      }
    });
    // gantry sign every 5th chunk
    if (((k % 5) + 5) % 5 === 0) {
      const lz = sC - (s0 + 20 + r() * 20), txt = SIGNS[Math.floor(r() * SIGNS.length)];
      [-1, 1].forEach(s => { const p = new THREE.Mesh(new THREE.BoxGeometry(0.4, 7.6, 0.4), M.pole); p.position.set(s * (PAVED - 0.5), 3.8, lz); deco.add(p); });
      const beam = new THREE.Mesh(new THREE.BoxGeometry(PAVED * 2, 0.5, 0.5), M.pole); beam.position.set(0, 7.5, lz); deco.add(beam);
      let tex = signTex.find(s => s.txt === txt); if (!tex) { tex = { txt, tex: makeSignTex(txt), mat: null }; tex.mat = new THREE.MeshBasicMaterial({ map: tex.tex }); signMats.push(tex.mat); signTex.push(tex); }
      const sg = new THREE.Mesh(new THREE.PlaneGeometry(10.5, 2.6), tex.mat); sg.position.set(0, 5.9, lz + 0.3); deco.add(sg);
    }
  }
  function placeChunks() { chunks.forEach(ch => { ch.position.z = -(ch.userData.s0 + CHUNK / 2 - dist); }); }

  // ----- init -----
  function init(canvas) {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    scene = new THREE.Scene(); scene.background = C(0x8ecbff); scene.fog = new THREE.FogExp2(0x8ecbff, 0.0045);
    camera = new THREE.PerspectiveCamera(64, 1, 0.3, 900); camera.position.set(0, 3.2, 8); scene.add(camera);
    buildGeos();
    hemi = new THREE.HemisphereLight(0xcfe8ff, 0x6a8a4a, 0.6); scene.add(hemi);
    sunLight = new THREE.DirectionalLight(0xffffff, 1); sunLight.position.set(40, 60, -20); scene.add(sunLight);
    moonLight = new THREE.DirectionalLight(0x6f8cff, 0.0); moonLight.position.set(-30, 50, -40); scene.add(moonLight);
    // base plane hides the void
    const base = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), M.base); base.rotation.x = -Math.PI / 2; base.position.y = -2.5; scene.add(base); sky = { base };
    // sky objects follow camera
    const skyG = new THREE.Group(); sky.group = skyG; scene.add(skyG);
    sun = new THREE.Mesh(new THREE.CircleGeometry(26, 20), M.sunM); moon = new THREE.Mesh(new THREE.CircleGeometry(15, 16), M.moonM); skyG.add(sun, moon);
    const sp = new Float32Array(500 * 3), rr = rngFor(7);
    for (let i = 0; i < 500; i++) { const a = rr() * 6.283, e = 0.08 + rr() * 1.3, R = 800; sp[i * 3] = Math.cos(a) * Math.cos(e) * R; sp[i * 3 + 1] = Math.sin(e) * R; sp[i * 3 + 2] = Math.sin(a) * Math.cos(e) * R; }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 2.4, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false })); skyG.add(stars);
    for (let i = 0; i < 9; i++) { const c = new THREE.Mesh(G.cloud, M.cloud); c.userData = { x: (rr() - 0.5) * 900, y: 70 + rr() * 50, z: -150 - rr() * 700, s: 0.8 + rr() * 1.2 }; c.scale.setScalar(c.userData.s); c.renderOrder = -1; skyG.add(c); clouds.push(c); }
    // chunks
    for (let i = 0; i < NCH; i++) { const ch = makeChunk(); chunks.push(ch); fillChunk(ch, i - 1); }
    // weather particles
    // rain: thin camera-facing streaks that fade out toward the tail (instead of 1px hard lines)
    rainPos = new Float32Array(RAIN_N * 12); rainCol = new Float32Array(RAIN_N * 16); rainVel = new Float32Array(RAIN_N * 3);
    for (let i = 0; i < RAIN_N; i++) {
      rainVel[i * 3] = (Math.random() - 0.5) * 0.35; rainVel[i * 3 + 1] = 24 + Math.random() * 14; rainVel[i * 3 + 2] = 0.55 + Math.random() * 0.45;   // sway, fall speed, brightness
      const br = rainVel[i * 3 + 2]; for (let v = 0; v < 4; v++) rainCol.set([1, 1, 1, v < 2 ? 0 : br], i * 16 + v * 4);
      rainPos.set([(Math.random() - 0.5) * 50, Math.random() * 22, -70 + Math.random() * 80], i * 12);   // head start slot, fixed up in the first update
      for (let v = 1; v < 4; v++) rainPos.copyWithin(i * 12 + v * 3, i * 12, i * 12 + 3);
    }
    const ri = new Uint16Array(RAIN_N * 6); for (let i = 0; i < RAIN_N; i++) ri.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 1, i * 4 + 3, i * 4 + 2], i * 6);
    const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.BufferAttribute(rainPos, 3)); rg.setAttribute('color', new THREE.BufferAttribute(rainCol, 4)); rg.setIndex(new THREE.BufferAttribute(ri, 1));
    rainMesh = new THREE.Mesh(rg, new THREE.MeshBasicMaterial({ color: 0xc8d8ea, vertexColors: true, transparent: true, opacity: 0, fog: false, depthWrite: false, side: THREE.DoubleSide }));
    rainMesh.frustumCulled = false; rainMesh.renderOrder = 5; camera.add(rainMesh); rainMesh.position.set(0, -3, 0);
    const SN = 1400; snowPos = new Float32Array(SN * 3); snowSeed = new Float32Array(SN);
    for (let i = 0; i < SN; i++) { snowPos.set([(Math.random() - 0.5) * 50, Math.random() * 22, -70 + Math.random() * 80], i * 3); snowSeed[i] = Math.random() * 6.28; }
    const sng = new THREE.BufferGeometry(); sng.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
    snowPts = new THREE.Points(sng, new THREE.PointsMaterial({ color: 0xffffff, size: 0.5, transparent: true, opacity: 0, depthWrite: false })); snowPts.frustumCulled = false; camera.add(snowPts); snowPts.position.set(0, -3, 0);
    applyQuality(); placeChunks(); resize();
    window.addEventListener('resize', resize);
  }

  function resize() {
    if (!renderer) return;
    const w = window.innerWidth, h = window.innerHeight;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  function rainCount() { return { low: 600, medium: 1000, high: RAIN_N }[settings.quality] || 1000; }
  function applyQuality() {
    const dpr = window.devicePixelRatio || 1;
    renderer.setPixelRatio({ low: 0.75, medium: Math.min(dpr, 1.5), high: Math.min(dpr, 2) }[settings.quality] || 1);
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    chunks.forEach(ch => fillChunk(ch, ch.userData.k));
    rainMesh.geometry.setDrawRange(0, rainCount() * 6);
  }

  // ----- environment -----
  const PAL = {
    dayTop: C(0x7fc4ff), night: C(0x060a1a), twi: C(0xff9a62), grey: C(0x8f98a3),
    leafSnow: C(0xe6eef2), groundSnow: C(0xf2f7ff), groundGrass: C(0x7fae52), groundDusk: C(0x6f8f4d),
    roadDry: C(0x3a3f48), roadWet: C(0x23272e),
  };
  const WEATHER = {
    clear:  { rain: 0, snow: 0, fog: 0,   cloud: 0.12, label: 'Clear' },
    cloudy: { rain: 0, snow: 0, fog: 0,   cloud: 0.85, label: 'Cloudy' },
    rain:   { rain: 1, snow: 0, fog: 0.2, cloud: 1,    label: 'Rain' },
    snow:   { rain: 0, snow: 1, fog: 0.25, cloud: 0.9, label: 'Snow' },
    fog:    { rain: 0, snow: 0, fog: 1,   cloud: 0.6,  label: 'Fog' },
  };
  function setWeather(name) {
    const w = WEATHER[name] || WEATHER.clear; weatherName = name;
    target.rain = w.rain; target.snow = w.snow; target.fog = w.fog; target.cloud = w.cloud; env.label = w.label;
  }
  function pickAuto() {
    const opts = ['clear', 'clear', 'cloudy', 'rain', 'fog', 'snow', 'cloudy']; let n; do { n = opts[Math.floor(Math.random() * opts.length)]; } while (n === weatherName);
    setWeather(n); weatherTimer = 45 + Math.random() * 50;
  }

  function updateEnv(dt, speed) {
    // time of day
    if (settings.timeMode === 'cycle') env.t = (env.t + dt / settings.cycleSecs) % 1;
    else env.t = { day: 0.5, sunset: 0.755, night: 0.02 }[settings.timeMode] ?? env.t;
    env.hours = env.t * 24;
    const e = Math.sin((env.t - 0.25) * Math.PI * 2);             // sun elevation -1..1
    const dayF = smooth(-0.12, 0.35, e), tw = Math.exp(-Math.pow(e / 0.2, 2));
    env.night = 1 - smooth(-0.22, 0.08, e); env.day = dayF;
    // weather
    if (settings.weatherMode === 'auto') { weatherTimer -= dt; if (weatherTimer <= 0) pickAuto(); }
    else if (weatherName !== settings.weatherMode) setWeather(settings.weatherMode);
    const k = 1 - Math.exp(-dt * 0.45);
    env.rain += (target.rain - env.rain) * k; env.snow += (target.snow - env.snow) * k; env.fog += (target.fog - env.fog) * k; env.cloud += (target.cloud - env.cloud) * k;
    env.wet = clamp(env.wet + (env.rain > 0.3 ? dt * 0.4 : -dt * 0.05), 0, 1);
    env.puddle = clamp(env.puddle + (env.rain > 0.3 ? dt * 0.07 * env.rain : -dt * (0.012 + 0.15 * env.snow + 0.05 * env.fog)), 0, 1);
    env.cover = clamp(env.cover + (env.snow > 0.3 ? dt * 0.07 * env.snow : -dt * 0.015), 0, 1);
    env.grip = 1 - 0.18 * env.wet - 0.32 * env.snow;
    const oc = Math.max(env.rain * 0.85, env.snow * 0.7, env.cloud * 0.5, env.fog * 0.5);
    // lightning in heavy rain
    lightningTimer -= dt; flashT = Math.max(0, flashT - dt * 3);
    if (env.rain > 0.8 && lightningTimer <= 0) { flashT = 1; lightningTimer = 6 + Math.random() * 14; if (listeners.thunder) setTimeout(listeners.thunder, 400 + Math.random() * 1200); }
    env.flash = flashT;

    // sky colour
    let skyC = mix(PAL.night, PAL.dayTop, dayF); skyC.lerp(PAL.twi, tw * 0.8 * (1 - oc * 0.6));
    const lum = skyC.r * 0.3 + skyC.g * 0.59 + skyC.b * 0.11, gr = C().setRGB(lum, lum, lum * 1.03);
    skyC.lerp(gr, oc * 0.8).multiplyScalar(1 - oc * 0.3 * dayF).lerp(C(0xdde6ff), flashT * 0.6);
    const fogC = skyC.clone().lerp(C(0xc9d0d8), env.fog * 0.5 * dayF + env.snow * 0.3 * dayF);
    scene.background.copy(fogC); scene.fog.color.copy(fogC);
    scene.fog.density = 0.0042 + env.fog * 0.022 + env.rain * 0.007 + env.snow * 0.01;
    // lights
    const sunI = smooth(-0.1, 0.3, e) * 1.15 * (1 - oc * 0.75);
    sunLight.intensity = sunI; sunLight.color.copy(mix(C(0xff9a58), C(0xfff4e0), smooth(0, 0.5, e)));
    sunLight.position.set(Math.cos((env.t - 0.25) * 6.283) * 60, Math.max(8, Math.sin((env.t - 0.25) * 6.283) * 70), -30);
    moonLight.intensity = env.night * 0.32 * (1 - oc * 0.5);
    hemi.intensity = 0.28 + dayF * 0.5 + env.night * 0.12 + flashT * 1.2 - oc * 0.1;
    hemi.color.copy(mix(C(0x25305a), C(0xcfe8ff), dayF)).lerp(C(0xffb48a), tw * 0.4);
    hemi.groundColor.copy(mix(C(0x161c24), C(0x6a8a4a), dayF));
    // materials
    const snowF = env.snow;
    const gcol = mix(mix(PAL.groundGrass, PAL.groundDusk, tw * 0.5), PAL.groundSnow, snowF);
    M.ground.color.copy(gcol); M.base.color.copy(gcol);
    M.leaf.forEach(m => m.color.copy(m.userData.c || (m.userData.c = m.color.clone())).lerp(PAL.leafSnow, 0)); // keep base
    M.leaf.forEach(m => { const b = m.userData.c; m.color.copy(b).lerp(PAL.leafSnow, snowF * 0.8); });
    M.road.color.copy(mix(PAL.roadDry, PAL.roadWet, env.wet * 0.9)).lerp(C(0xd8dde4), snowF * 0.55); M.road.roughness = lerp(0.92, 0.28, env.wet);
    const nm = 1 - env.night * 0.62; M.mark.color.setRGB(0.95 * nm, 0.95 * nm, 0.95 * nm); M.markY.color.setRGB(0.96 * nm, 0.77 * nm, 0.09 * nm);
    signMats.forEach(m => m.color.setRGB(nm, nm, nm));
    M.lamp.emissiveIntensity = env.night * 2.2; M.pool.opacity = env.night * 0.18 * (1 - env.fog * 0.4);
    // sky objects
    const a = (env.t - 0.25) * Math.PI * 2;
    sun.position.set(Math.cos(a) * 420, Math.sin(a) * 300, -520); moon.position.set(-Math.cos(a) * 420, -Math.sin(a) * 300, -520);
    sun.visible = Math.sin(a) > -0.06 && oc < 0.9; moon.visible = Math.sin(a) < 0.06 && oc < 0.9; sun.lookAt(camera.position); moon.lookAt(camera.position);
    M.sunM.color.copy(mix(C(0xff8a3c), C(0xfff2c0), smooth(0, 0.4, e)));
    stars.material.opacity = clamp(env.night * (1 - oc * 1.1), 0, 1);
    const cc = mix(C(0x2a3350), C(0xffffff), dayF).lerp(C(0xffb48a), tw * 0.4).lerp(PAL.grey, oc * 0.55).multiplyScalar(1 - oc * 0.25 * dayF);
    M.cloud.color.copy(cc);
    clouds.forEach((c, i) => { c.visible = i < 2 + env.cloud * 7.2; c.userData.z += (4 + speed * 0.08) * dt; if (c.userData.z > 100) { c.userData.z = -820; c.userData.x = (Math.random() - 0.5) * 900; } c.position.set(c.userData.x, c.userData.y, c.userData.z); });
    // precipitation
    const camv = camera.position, camY = camera.matrixWorld.elements[13] || camv.y;
    rainMesh.material.opacity = Math.min(1, env.rain * 1.1); rainMesh.visible = env.rain > 0.03;
    rainMesh.material.color.setRGB(0.78, 0.85, 0.93).multiplyScalar(0.3 + 0.7 * dayF + flashT * 0.5);
    rainMesh.position.y = -camY + 0.05; snowPts.position.y = -camY + 0.05;
    if (rainMesh.visible) {
      const n = rainCount(), P = rainPos, V = rainVel, sw = 0.02 + speed * 0.00008, st = 0.05 + speed * 0.0003;
      for (let i = 0; i < n; i++) {
        const j = i * 12, q = i * 3; let x = P[j], y = P[j + 1] - V[q + 1] * dt, z = P[j + 2] + speed * dt;
        if (y < 0 || z > 10) { y = 14 + Math.random() * 10; z = -75 + Math.random() * 30; x = (Math.random() - 0.5) * 52; }
        x += V[q] * dt;
        const fz = Math.min(1, Math.max(0, (-z - 1.5) / 6)) ;      // fade streaks that pass right by the lens
        const vx = V[q] * 1, vy = V[q + 1] * st, vz = speed * st, w = sw * (0.6 + 0.4 * V[q + 2]);
        P[j] = x - w; P[j + 1] = y; P[j + 2] = z; P[j + 3] = x + w; P[j + 4] = y; P[j + 5] = z;
        P[j + 6] = x - w - vx * st; P[j + 7] = y + vy; P[j + 8] = z - vz; P[j + 9] = x + w - vx * st; P[j + 10] = y + vy; P[j + 11] = z - vz;
        // vertices 0/1 = head (bright), 2/3 = tail (transparent)
        const c = i * 16, br = V[q + 2] * fz; rainCol[c + 3] = br; rainCol[c + 7] = br; rainCol[c + 11] = 0; rainCol[c + 15] = 0;
      }
      rainMesh.geometry.attributes.position.needsUpdate = true; rainMesh.geometry.attributes.color.needsUpdate = true;
    }
    // puddles and snow drifts on the tarmac
    const pudOn = env.puddle > 0.01, snwOn = env.cover > 0.01;
    M.puddle.color.copy(scene.fog.color).multiplyScalar(0.55 + 0.35 * dayF).lerp(PAL.roadWet, 0.25); M.puddle.emissive.copy(scene.fog.color).multiplyScalar(0.12 * (1 - env.night * 0.6) + flashT * 0.5);
    chunks.forEach(ch => {
      const u = ch.userData;
      u.pud.forEach(m => {
        const g = pudOn ? smooth(m.userData.th, m.userData.th + 0.22, env.puddle) : 0; m.visible = g > 0.01;
        if (m.visible) {
          m.scale.set(m.userData.rx * g, 1, m.userData.rz * g);
          m.children.forEach(rg => { const ph = (performance.now() / 1400 + rg.userData.ph) % 1, ring = env.rain > 0.2 ? 1 : 0; rg.scale.setScalar(0.12 + ph * 0.88); rg.material.opacity = ring * (1 - ph) * 0.45 * g; });
        }
      });
      u.snw.forEach(m => { const g = snwOn ? smooth(m.userData.th, m.userData.th + 0.25, env.cover) : 0; m.visible = g > 0.01; if (m.visible) m.scale.set(m.userData.rx * g, 0.35 + 0.65 * g, m.userData.rz * g); });
    });
    M.snowp.color.setRGB(0.95, 0.97, 1).multiplyScalar(0.3 + 0.7 * dayF);
    if (ST) { ST.facades.forEach(m => m.emissiveIntensity = env.night * 1.1); const rt = performance.now() / 1000 * 0.9; chunks.forEach(ch => { const rs = ch.userData.rotors; if (rs) rs.forEach(rt0 => { rt0.rotation.z = rt; }); }); }
    if (snowPts.visible) {
      for (let i = 0; i < 1400; i++) {
        const j = i * 3; let y = snowPos[j + 1] - 2.6 * dt, z = snowPos[j + 2] + speed * dt;
        snowPos[j] += Math.sin(env.t * 400 + snowSeed[i] + y) * 0.3 * dt;
        if (y < 0 || z > 12) { y = 20 + Math.random() * 3; z = -70 + Math.random() * 20; snowPos[j] = (Math.random() - 0.5) * 50; }
        snowPos[j + 1] = y; snowPos[j + 2] = z;
      }
      snowPts.geometry.attributes.position.needsUpdate = true;
    }
  }

  function update(dt, speed) {
    dist += speed * dt;
    chunks.forEach(ch => { if (ch.userData.s0 + CHUNK - dist < -28) fillChunk(ch, ch.userData.k + NCH); });
    placeChunks();
    updateEnv(dt, speed); updateTrain(dt, speed);
    sky.group.position.copy(camera.position);
  }


  // ----- train on the left-hand railway (decorative, drives in either direction) -----
  const TR = { cars: 6, clen: 17, gap: 0.7 }; TR.len = TR.cars * (TR.clen + TR.gap);
  const trainMat = {
    cream: new THREE.MeshStandardMaterial({ color: 0xf0eee6, flatShading: true, roughness: 0.6 }),
    orange: new THREE.MeshStandardMaterial({ color: 0xf29a1f, flatShading: true, roughness: 0.6 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x1b2430, flatShading: true, roughness: 0.7 }),
    roof: new THREE.MeshStandardMaterial({ color: 0x8b929c, flatShading: true, roughness: 0.7 }),
    win: new THREE.MeshStandardMaterial({ color: 0x1f2c3b, emissive: 0xffe2a0, emissiveIntensity: 0.1, flatShading: true, roughness: 0.3 }),
    head: new THREE.MeshStandardMaterial({ color: 0xfff3c4, emissive: 0xffe9a0, emissiveIntensity: 0.4, flatShading: true }),
  };
  let train = null; const trainS = { on: false, z: 0, v: 15, dir: 1, timer: 6 };
  function buildTrain() {
    const g = new THREE.Group(), B = (w, h, d, m, x, y, z, p) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); (p || g).add(o); return o; };
    const nose = (zSign, car) => {
      const geo = new THREE.BoxGeometry(3.0, 3.0, 2.6), p = geo.attributes.position;
      for (let i = 0; i < p.count; i++) if (p.getZ(i) * zSign > 0) { p.setX(i, p.getX(i) * 0.84); if (p.getY(i) > 0) p.setY(i, p.getY(i) - 0.55); }
      geo.computeVertexNormals(); const n = new THREE.Mesh(geo, trainMat.cream); n.position.set(0, 2.15, zSign * (TR.clen / 2 + 1.3)); car.add(n);
      B(2.3, 1.0, 0.08, trainMat.win, 0, 2.55, zSign * (TR.clen / 2 + 2.45), car).rotation.x = zSign * -0.0;
      B(3.0, 0.45, 2.6, trainMat.orange, 0, 1.1, zSign * (TR.clen / 2 + 1.3), car).scale.x = 0.9;
      [-0.9, 0.9].forEach(x => B(0.34, 0.2, 0.06, trainMat.head, x, 1.55, zSign * (TR.clen / 2 + 2.6), car));
    };
    for (let i = 0; i < TR.cars; i++) {
      const car = new THREE.Group(); car.position.z = TR.clen / 2 + i * (TR.clen + TR.gap); g.add(car);
      B(3.0, 3.0, TR.clen, trainMat.cream, 0, 2.15, 0, car);
      B(3.02, 0.45, TR.clen, trainMat.orange, 0, 1.1, 0, car); B(3.02, 0.22, TR.clen, trainMat.orange, 0, 3.3, 0, car);
      B(3.04, 0.85, TR.clen - 1.8, trainMat.win, 0, 2.55, 0, car);
      for (let k = -2; k <= 2; k++) B(3.05, 0.9, 0.16, trainMat.cream, 0, 2.55, k * 3.0 + (k > 0 ? 0.4 : -0.4) * 0, car);
      B(2.5, 0.28, TR.clen, trainMat.roof, 0, 3.8, 0, car); B(1.3, 0.3, 3.0, trainMat.roof, 0, 4.0, 3, car); B(1.3, 0.3, 3.0, trainMat.roof, 0, 4.0, -3, car);
      [-1, 1].forEach(s => B(2.3, 0.6, 3.4, trainMat.dark, 0, 0.5, s * (TR.clen / 2 - 3.2), car));
      if (i === 0) nose(-1, car); if (i === TR.cars - 1) nose(1, car);
      if (i === 1 || i === TR.cars - 2) {                       // pantograph touching the contact wire
        const lo = B(0.08, 0.08, 1.5, trainMat.dark, 0, 4.5, 0.5, car); lo.rotation.x = 0.75; const up = B(0.08, 0.08, 1.5, trainMat.dark, 0, 4.85, -0.35, car); up.rotation.x = -0.75;
        B(1.7, 0.06, 0.16, trainMat.dark, 0, 5.05, -0.55, car);
      }
    }
    g.position.set(TRACK_X, 0.15, -9999); g.visible = false; scene.add(g); return g;
  }
  function updateTrain(dt, speed) {
    if (!train) train = buildTrain();
    const T = trainS;
    if (!T.on) {
      T.timer -= dt;
      if (T.timer <= 0) {
        T.on = true; T.dir = T.forceDir || (Math.random() < 0.5 ? 1 : -1); T.forceDir = 0; train.visible = true;
        if (T.dir > 0) { T.v = 11 + Math.random() * 8; T.z = -330; train.rotation.y = 0; }            // same direction (we overtake it)
        else { T.v = 34 + Math.random() * 10; T.z = -480; train.rotation.y = Math.PI; }               // oncoming, flashes past
      }
    } else {
      T.z += T.dir > 0 ? (speed - T.v) * dt : (speed + T.v) * dt;
      train.position.z = T.z;
      const tail = T.dir > 0 ? T.z + TR.len : T.z - TR.len;
      if (tail > 70 || T.z < -700) { T.on = false; train.visible = false; T.timer = 22 + Math.random() * 40; }
    }
    trainMat.win.emissiveIntensity = 0.12 + env.night * 1.5; trainMat.head.emissiveIntensity = 0.4 + env.night * 2.5;
  }

  function setTimeMode() { if (settings.timeMode === 'cycle' && env.night > 0.9) env.t = 0.3; }
  function render() { renderer.render(scene, camera); }

  return {
    init, update, render, resize, applyQuality, setTimeMode, setWeather,
    get scene() { return scene; }, get camera() { return camera; }, get renderer() { return renderer; },
    env, settings, laneX, oppX, OPP_LANES, LANES, trainNow(dir) { trainS.timer = 0; trainS.forceDir = dir; }, trainAt(z) { trainS.z = z; }, LANE_W, ROAD_HALF, BARRIER, listeners,
    get dist() { return dist; }, set dist(v) { dist = v; },
    get weatherName() { return weatherName; },
  };
})();
