/* 3D low-poly vehicle builders (Three.js r149, global THREE).
 * Vehicles face -Z (front = -Z), origin at ground level, centred on the vehicle.
 * Vehicles.create(type, colorHex) -> THREE.Group with userData:
 *   { len, wid, lights:[materials], tails:[materials], beams:[meshes], flash:[{m,a,b}] }
 */
const Vehicles = (() => {
  const matCache = {};
  const std = (color, o = {}) => {
    const k = color + JSON.stringify(o);
    return matCache[k] || (matCache[k] = new THREE.MeshStandardMaterial(Object.assign({ color, flatShading: true, roughness: 0.75, metalness: 0.05 }, o)));
  };
  const GLASS = () => std(0x27323f, { roughness: 0.25, metalness: 0.4 });
  const TIRE = () => std(0x14161a, { roughness: 1 });

  // box whose top can be pinched (top width / front / back scale) -> faceted car silhouette
  function tbox(w, h, l, top = 1, front = 1, back = 1) {
    const g = new THREE.BoxGeometry(w, h, l);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      if (p.getY(i) > 0) {
        p.setX(i, p.getX(i) * top);
        p.setZ(i, p.getZ(i) * (p.getZ(i) < 0 ? front : back));
      }
    }
    g.computeVertexNormals();
    return g;
  }
  const mesh = (geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); return m; };

  function wheel(r, w) {
    const g = new THREE.CylinderGeometry(r, r, w, 8);
    g.rotateZ(Math.PI / 2);
    return g;
  }

  function addWheels(grp, xs, zs, r = 0.36, w = 0.3) {
    const geo = wheel(r, w), hub = wheel(r * 0.55, w + 0.02);
    const list = [];
    xs.forEach(x => zs.forEach(z => {
      const m = mesh(geo, TIRE(), x, r, z); grp.add(m);
      grp.add(mesh(hub, std(0xb7bec9, { metalness: 0.5, roughness: 0.4 }), x + Math.sign(x) * 0.02, r, z));
      list.push(m);
    }));
    grp.userData.wheels = list;
  }

  function lightsFor(grp, wid, front, rear, y, opts = {}) {
    const hm = new THREE.MeshStandardMaterial({ color: 0xfff3c4, emissive: 0xffe9a0, emissiveIntensity: 0.35, flatShading: true });
    const tm = new THREE.MeshStandardMaterial({ color: 0x7a0f0f, emissive: 0xff2020, emissiveIntensity: 0.5, flatShading: true });
    const hg = new THREE.BoxGeometry(wid * 0.2, 0.14, 0.06);
    const spread = wid * 0.34;
    [-1, 1].forEach(s => {
      grp.add(mesh(hg, hm, s * spread, y, front));
      grp.add(mesh(hg, tm, s * spread, y, rear));
    });
    grp.userData.lights = [hm]; grp.userData.tails = [tm];
    // amber turn indicators at all four corners (toggled by the game for lane changes)
    const mkInd = () => new THREE.MeshStandardMaterial({ color: 0x8a4a00, emissive: 0xff8c00, emissiveIntensity: 0.05, flatShading: true });
    const indL = mkInd(), indR = mkInd(), ig = new THREE.BoxGeometry(Math.max(0.2, wid * 0.1), 0.13, 0.06), ix = wid / 2 - Math.max(0.2, wid * 0.1) / 2 - 0.02;
    [[-1, indL], [1, indR]].forEach(([s, m]) => { grp.add(mesh(ig, m, s * ix, y + 0.01, front - 0.02)); grp.add(mesh(ig, m, s * ix, y + 0.01, rear + 0.02)); });
    grp.userData.ind = { L: indL, R: indR };
    // night light cones (toggled by the world); additive, no depth write
    const cone = new THREE.ConeGeometry(wid * 0.55, 16, 12, 1, true);
    cone.rotateX(-Math.PI / 2); cone.translate(0, 0, -8);
    const bm = new THREE.MeshBasicMaterial({ color: 0xfff1c0, transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const beam = new THREE.Mesh(cone, bm); beam.position.set(0, y - 0.1, front); beam.scale.set(1, 0.5, 1);
    grp.add(beam);
    grp.userData.beams = [bm];
  }

  function shadowBlob(grp, w, l) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w * 1.12, l * 1.04), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.22, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.position.y = 0.04; m.renderOrder = 1;
    grp.add(m); grp.userData.shadow = m;
  }

  // generic passenger-car silhouette. opts tune the profile
  function carBody(color, o = {}) {
    const L = o.len || 4.3, W = o.wid || 1.9, g = new THREE.Group();
    const body = std(color), glass = GLASS();
    const lowH = o.lowH || 0.62, lowY = (o.clear || 0.3) + lowH / 2;
    g.add(mesh(tbox(W, lowH, L, 0.94, 0.86, 0.94), body, 0, lowY, 0));
    const cabH = o.cabH || 0.55, cabL = L * (o.cabRatio || 0.52), cabZ = o.cabZ === undefined ? L * 0.08 : o.cabZ;
    const cabY = lowY + lowH / 2 + cabH / 2 - 0.02;
    g.add(mesh(tbox(W * 0.92, cabH, cabL, 0.78, o.windF || 0.62, o.windB || 0.85), glass, 0, cabY, cabZ));
    g.add(mesh(tbox(W * 0.74, 0.07, cabL * 0.58, 1, 1, 1), o.roof ? std(o.roof) : body, 0, cabY + cabH / 2 + 0.02, cabZ + L * 0.015));
    addWheels(g, [-W / 2 + 0.05, W / 2 - 0.05], [-L * 0.31, L * 0.3], o.wr || 0.36);
    lightsFor(g, W, -L / 2, L / 2, lowY + 0.04);
    shadowBlob(g, W, L);
    g.userData.len = L; g.userData.wid = W;
    return { g, lowY, cabY, cabH, L, W, cabZ };
  }

  const builders = {
    car(c) { return carBody(c).g; },

    sports(c) {
      const r = carBody(c, { len: 4.4, wid: 1.98, lowH: 0.5, clear: 0.22, cabH: 0.42, cabRatio: 0.42, cabZ: 0.35, windF: 0.5, windB: 0.7, roof: 0x15171b, wr: 0.34 });
      // spoiler + stripes
      r.g.add(mesh(new THREE.BoxGeometry(r.W * 0.85, 0.06, 0.34), std(0x15171b), 0, r.lowY + 0.5, r.L / 2 - 0.1));
      [-0.55, 0.55].forEach(x => r.g.add(mesh(new THREE.BoxGeometry(0.06, 0.2, 0.06), std(0x15171b), x, r.lowY + 0.38, r.L / 2 - 0.12)));
      r.g.add(mesh(new THREE.BoxGeometry(0.34, 0.012, r.L * 0.96), std(0xf4f4f4), 0, r.lowY + 0.255, 0));
      return r.g;
    },

    pickup(c) {
      const L = 5.0, W = 2.0, g = new THREE.Group(), body = std(c);
      g.add(mesh(tbox(W, 0.7, L, 0.96, 0.9, 1), body, 0, 0.75, 0));
      g.add(mesh(tbox(W * 0.92, 0.6, 1.7, 0.8, 0.62, 0.95), GLASS(), 0, 1.38, -0.7));
      g.add(mesh(tbox(W * 0.74, 0.07, 1.1, 1, 1, 1), body, 0, 1.7, -0.68));
      // open bed
      g.add(mesh(new THREE.BoxGeometry(W - 0.2, 0.4, 0.08), body, 0, 1.3, 1.1));
      [-1, 1].forEach(s => g.add(mesh(new THREE.BoxGeometry(0.08, 0.35, 1.7), body, s * (W / 2 - 0.1), 1.28, 1.7)));
      g.add(mesh(new THREE.BoxGeometry(W - 0.2, 0.08, 0.08), body, 0, 1.3, 2.46));
      addWheels(g, [-W / 2 + 0.05, W / 2 - 0.05], [-1.6, 1.5], 0.45, 0.36);
      lightsFor(g, W, -L / 2, L / 2, 0.95);
      shadowBlob(g, W, L);
      g.userData.len = L; g.userData.wid = W;
      return g;
    },

    taxi(c) {
      const r = carBody(0xf5c518, { len: 4.5, wid: 1.9, cabH: 0.6 });
      r.g.add(mesh(new THREE.BoxGeometry(0.62, 0.2, 0.3), std(0xfff7c2, { emissive: 0xffe066, emissiveIntensity: 0.5 }), 0, r.cabY + r.cabH / 2 + 0.16, r.cabZ));
      [-1, 1].forEach(s => r.g.add(mesh(new THREE.BoxGeometry(0.02, 0.1, 1.2), std(0x15171b), s * (r.W / 2 - 0.12), r.lowY + 0.02, 0)));
      return r.g;
    },

    police(c) {
      const r = carBody(0x15181d, { len: 4.5, wid: 1.95, roof: 0xf2f4f7 });
      r.g.add(mesh(new THREE.BoxGeometry(r.W * 0.9, 0.22, 0.04), std(0xf2f4f7), 0, r.lowY + 0.02, -0.2));
      addBar(r.g, r.cabY + r.cabH / 2 + 0.1, r.cabZ, 0.8);
      return r.g;
    },

    ambulance(c) {
      const L = 5.6, W = 2.1, g = new THREE.Group(), white = std(0xf4f6f8);
      g.add(mesh(tbox(W, 0.7, L, 1, 0.9, 1), white, 0, 0.7, 0));
      g.add(mesh(tbox(W, 1.05, 3.5, 0.97, 1, 1), white, 0, 1.5, 0.95));
      g.add(mesh(tbox(W * 0.95, 0.55, 1.4, 0.78, 0.6, 1), GLASS(), 0, 1.35, -1.55));
      [-1, 1].forEach(s => {
        g.add(mesh(new THREE.BoxGeometry(0.03, 0.2, L * 0.96), std(0xd33a3a), s * (W / 2 + 0.01), 1.0, 0));
        g.add(mesh(new THREE.BoxGeometry(0.03, 0.5, 0.12), std(0x2f7fd6), s * (W / 2 + 0.04), 1.7, 1.2));
        g.add(mesh(new THREE.BoxGeometry(0.03, 0.12, 0.5), std(0x2f7fd6), s * (W / 2 + 0.04), 1.7, 1.2));
      });
      addWheels(g, [-W / 2 + 0.05, W / 2 - 0.05], [-1.7, 1.6], 0.4, 0.32);
      lightsFor(g, W, -L / 2, L / 2, 0.85);
      addBar(g, 2.05, -1.2, 0.9);
      shadowBlob(g, W, L);
      g.userData.len = L; g.userData.wid = W;
      return g;
    },

    truck(c) {
      const L = 10.5, W = 2.55, g = new THREE.Group(), cab = std(0xe9edf2);
      g.add(mesh(tbox(W, 1.6, 2.4, 0.95, 0.88, 1), cab, 0, 1.4, -4.0));
      g.add(mesh(tbox(W * 0.9, 0.55, 0.1, 0.95, 1, 1), GLASS(), 0, 1.78, -5.17));
      g.add(mesh(new THREE.BoxGeometry(W, 0.35, L), std(0x2a2e35), 0, 0.5, 0));
      g.add(mesh(new THREE.BoxGeometry(W, 2.7, 7.4), std(c), 0, 2.15, 1.4));
      g.add(mesh(new THREE.BoxGeometry(0.06, 2.7, 7.42), std(c, { color: new THREE.Color(c).multiplyScalar(1.3) }), 0, 2.15, 1.4));
      addWheels(g, [-W / 2 + 0.05, W / 2 - 0.05], [-3.8, 2.4, 3.8], 0.5, 0.4);
      lightsFor(g, W, -5.2, 5.25, 0.8);
      shadowBlob(g, W, L);
      g.userData.len = L; g.userData.wid = W;
      return g;
    },

    bus(c) {
      const L = 11.5, W = 2.6, g = new THREE.Group(), body = std(c);
      g.add(mesh(tbox(W, 2.7, L, 0.97, 0.97, 1), body, 0, 1.75, 0));
      const gl = GLASS();
      g.add(mesh(new THREE.BoxGeometry(W * 0.9, 0.9, 0.08), gl, 0, 2.1, -L / 2 + 0.02));
      [-1, 1].forEach(s => {
        for (let i = 0; i < 6; i++) g.add(mesh(new THREE.BoxGeometry(0.05, 0.85, 1.4), gl, s * (W / 2 - 0.02), 2.15, -4.2 + i * 1.65));
      });
      g.add(mesh(new THREE.BoxGeometry(W * 0.7, 0.1, L * 0.5), std(0xffffff), 0, 3.12, 0.5));
      addWheels(g, [-W / 2 + 0.05, W / 2 - 0.05], [-3.6, 3.3], 0.5, 0.4);
      lightsFor(g, W, -L / 2, L / 2, 0.75);
      shadowBlob(g, W, L);
      g.userData.len = L; g.userData.wid = W;
      return g;
    },
  };

  // flashing red/blue light bar
  function addBar(g, y, z, w) {
    const red = new THREE.MeshStandardMaterial({ color: 0xff2222, emissive: 0xff1111, emissiveIntensity: 1, flatShading: true });
    const blue = new THREE.MeshStandardMaterial({ color: 0x2255ff, emissive: 0x2244ff, emissiveIntensity: 1, flatShading: true });
    g.add(mesh(new THREE.BoxGeometry(w / 2, 0.14, 0.26), red, -w / 4, y, z));
    g.add(mesh(new THREE.BoxGeometry(w / 2, 0.14, 0.26), blue, w / 4, y, z));
    (g.userData.flash = g.userData.flash || []).push({ red, blue });
  }

  // vehicle stats shown in the garage (player cars)
  const PLAYER_CARS = [
    { id: 'car',    name: 'Hatchback',   price: 0,    speed: 0.50, handling: 0.60, max: 52, steer: 1.00 },
    { id: 'taxi',   name: 'City Taxi',   price: 250,  speed: 0.58, handling: 0.62, max: 55, steer: 1.04 },
    { id: 'pickup', name: 'Pickup',      price: 500,  speed: 0.62, handling: 0.50, max: 57, steer: 0.92 },
    { id: 'sports', name: 'Sports GT',   price: 1000, speed: 0.90, handling: 0.88, max: 68, steer: 1.20 },
    { id: 'police', name: 'Interceptor', price: 1800, speed: 0.80, handling: 0.80, max: 64, steer: 1.14 },
  ];

  function create(type, color = 0x3b82f6) {
    const g = builders[type](color);
    g.traverse(o => { if (o.isMesh) o.matrixAutoUpdate = true; });
    return g;
  }

  return { create, PLAYER_CARS, TYPES: Object.keys(builders) };
})();
