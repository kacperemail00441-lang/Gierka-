/* 3D low-poly vehicle builders (Three.js r149, global THREE).
 * Vehicles face -Z (front = -Z), origin at ground level, centred on the vehicle.
 * Vehicles.create(type, colorHex) -> THREE.Group with userData:
 *   { len, wid, lights:[materials], tails:[materials], ind:{L,R}, beams:[materials], flash:[{red,blue}], shadow }
 *
 * Bodies are lofted from cross-sections (hull + cabin) so each car gets a real silhouette: wedge nose, long hood, tapered roof,
 * wheel-arch cut-outs. Small details are collected in a "bag" and merged per material to keep draw calls low.
 */
const Vehicles = (() => {
  const matCache = {};
  const std = (color, o = {}) => {
    const k = color + JSON.stringify(o);
    return matCache[k] || (matCache[k] = new THREE.MeshStandardMaterial(Object.assign({ color, flatShading: true, roughness: 0.75, metalness: 0.05 }, o)));
  };
  const GLASS = () => std(0x2a3f55, { roughness: 0.15, metalness: 0.2 });
  const TIRE = () => std(0x131519, { roughness: 1 });
  const DARK = () => std(0x0e1013, { roughness: 0.9 });
  const CHROME = () => std(0xdfe5ec, { roughness: 0.3, metalness: 0.15 });
  const RIM = () => std(0xc3cad4, { roughness: 0.4, metalness: 0.15 });
  let OPT = {};   // per-build options (player wheel style / rim colour)
  const paint = c => std(c, { roughness: 0.45, metalness: 0.12 });
  const mesh = (geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); return m; };

  // ---------- merged detail bag ----------
  const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
  class Bag {
    constructor(g) { this.g = g; this.map = new Map(); }
    add(mat, geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
      _e.set(rx, ry, rz, 'YXZ'); _q.setFromEuler(_e); _m4.compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz));
      let g = geo.index ? geo.toNonIndexed() : geo.clone(); g.applyMatrix4(_m4);
      if (!this.map.has(mat)) this.map.set(mat, []); this.map.get(mat).push(g);
    }
    box(mat, w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) { this.add(mat, new THREE.BoxGeometry(w, h, d), x, y, z, rx, ry, rz); }
    cyl(mat, r1, r2, h, x, y, z, axis = 'y', seg = 8, rx = 0, ry = 0, rz = 0) {
      const g = new THREE.CylinderGeometry(r1, r2, h, seg); if (axis === 'x') g.rotateZ(Math.PI / 2); else if (axis === 'z') g.rotateX(Math.PI / 2); this.add(mat, g, x, y, z, rx, ry, rz);
    }
    sym(fn) { fn(1); fn(-1); }
    flush() {
      this.map.forEach((list, mat) => {
        let n = 0; list.forEach(g => { n += g.attributes.position.count; });
        const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3); let o = 0;
        list.forEach(g => { if (!g.attributes.normal) g.computeVertexNormals(); pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3); o += g.attributes.position.count; g.dispose(); });
        const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
        this.g.add(new THREE.Mesh(geo, mat));
      });
      this.map.clear();
    }
  }

  // ---------- lofted hulls ----------
  // section: { z, y0 (bottom), wb (half-width at bottom), w (half-width at the shoulder), y2 (top), wt (half-width at top), top: 'p'|'g' (material of the top face towards the next section), fs (shoulder height fraction) }
  const S = (z, y0, wb, w, y2, wt, top = 'p') => ({ z, y0, wb, w, y2, wt, top });
  function sampleSec(secs, z) {
    let a = secs[0], b = secs[secs.length - 1];
    for (let i = 0; i < secs.length - 1; i++) if (z >= secs[i].z && z <= secs[i + 1].z) { a = secs[i]; b = secs[i + 1]; break; }
    const t = b.z === a.z ? 0 : clampN((z - a.z) / (b.z - a.z), 0, 1), l = (p, q) => p + (q - p) * t;
    return { z, y0: l(a.y0, b.y0), wb: l(a.wb, b.wb), w: l(a.w, b.w), y2: l(a.y2, b.y2), wt: l(a.wt, b.wt), top: a.top };
  }
  const clampN = (v, a, b) => Math.max(a, Math.min(b, v));
  // raise the bottom edge around each wheel so the tyre shows in a wheel-arch notch
  function withArches(secs, zcs, r) {
    let out = secs.map(s => Object.assign({}, s));
    zcs.forEach(zc => {
      const k = [[-1.5, 0], [-1.0, 1], [1.0, 1], [1.5, 0]].map(([m, up]) => {
        const s = sampleSec(out, zc + m * r); if (up) s.y0 = Math.max(s.y0, Math.min(2 * r + 0.06, s.y2 - 0.16)); return s;
      });
      out = out.filter(s => Math.abs(s.z - zc) > 1.5 * r + 1e-4).concat(k).sort((a, b) => a.z - b.z);
    });
    return out;
  }
  function loft(secs, mats, fs = 0.5, capMat = 0) {
    const rings = secs.map(s => { const ym = s.y0 + (s.y2 - s.y0) * (s.fs === undefined ? fs : s.fs); return [[-s.wb, s.y0, s.z], [s.wb, s.y0, s.z], [s.w, ym, s.z], [s.wt, s.y2, s.z], [-s.wt, s.y2, s.z], [-s.w, ym, s.z]]; });
    const groups = [[], [], []];
    const tri = (gi, a, b, c, out) => {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      if (nx * out[0] + ny * out[1] + nz * out[2] < 0) [b, c] = [c, b];
      groups[gi].push(a, b, c);
    };
    const cen = (a, b, c, d) => [(a[0] + b[0] + c[0] + (d ? d[0] : 0)) / (d ? 4 : 3), (a[1] + b[1] + c[1] + (d ? d[1] : 0)) / (d ? 4 : 3), (a[2] + b[2] + c[2] + (d ? d[2] : 0)) / (d ? 4 : 3)];
    for (let i = 0; i < secs.length - 1; i++) {
      const A = rings[i], B = rings[i + 1], cy = (secs[i].y0 + secs[i].y2) / 2;
      [[1, 2], [2, 3], [3, 4], [4, 5], [5, 0]].forEach(([p, q]) => {
        const isTop = p === 3, gi = isTop ? (secs[i].top === 'g' ? 1 : 2) : 0, c = cen(A[p], A[q], B[q], B[p]), out = [c[0], c[1] - cy, 0];
        tri(gi, A[p], A[q], B[q], out); tri(gi, A[p], B[q], B[p], out);
      });
    }
    [[0, -1], [rings.length - 1, 1]].forEach(([ri, dz]) => { const R = rings[ri]; for (let k = 1; k < 5; k++) tri(capMat, R[0], R[k], R[k + 1], [0, 0, dz]); });
    const pos = []; const geo = new THREE.BufferGeometry(); let start = 0;
    groups.forEach((g, gi) => { g.forEach(v => pos.push(v[0], v[1], v[2])); geo.addGroup(start, g.length, gi); start += g.length; });
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.computeVertexNormals();
    return new THREE.Mesh(geo, mats);
  }

  // ---------- shared car pieces ----------
  function wheels(B, o) {   // o: { r, w, x, zs:[...], style, caliper, rearW }
    const { r, w, x, zs } = o, style = OPT.wheel || o.style || 'std', spokes = style === 'sport' ? 10 : style === 'steel' ? 0 : 5;
    const tire = new THREE.CylinderGeometry(r, r, w, 12).rotateZ(Math.PI / 2), disc = new THREE.CylinderGeometry(r * (style === 'steel' ? 0.66 : 0.72), r * (style === 'steel' ? 0.66 : 0.72), w + 0.03, spokes > 5 ? 10 : 8).rotateZ(Math.PI / 2);
    const sp = new THREE.BoxGeometry(0.02, r * 1.06, r * 0.13), cap = new THREE.CylinderGeometry(r * 0.16, r * 0.16, w + 0.06, 6).rotateZ(Math.PI / 2);
    const caliperM = std(0xd01a1a, { roughness: 0.5 });
    zs.forEach((z, zi) => [-1, 1].forEach(s => {
      const ww = o.rearW && zi === zs.length - 1 ? o.rearW : w;
      B.add(TIRE(), tire, s * x, r, z, 0, 0, 0, 1, 1, 1); B.add(OPT.rim !== undefined ? std(OPT.rim, { metalness: 0.15, roughness: 0.4 }) : style === 'steel' ? std(0x8a919b, { metalness: 0.15, roughness: 0.5 }) : RIM(), disc, s * (x + 0.005), r, z);
      for (let k = 0; k < spokes; k++) B.add(DARK(), sp, s * (x + s * (ww / 2 + 0.0)), r, z, (k / spokes) * Math.PI, 0, 0);
      B.add(style === 'steel' ? std(0xdfe5ec, { metalness: 0.15, roughness: 0.3 }) : DARK(), cap, s * x, r, z);
      if (o.caliper) B.box(caliperM, 0.06, r * 0.5, r * 0.34, s * (x - s * (ww / 2 - 0.1)), r + r * 0.34, z + r * 0.25);
    }));
    // dark wheel-well fill so the arch notch reads as a cavity
    const inner = x - w / 2 - 0.03; [zs[0], zs[zs.length - 1]].forEach(z => { const top = o.hull ? Math.min(2 * r + 0.04, sampleSec(o.hull, z).y2 - 0.18) : r * 1.9; B.box(DARK(), inner * 2, top - 0.02, r * 2.6, 0, (top + 0.02) / 2, z); });
  }
  function lamps(g, B, o) {   // o: { head:[[x,y,z,w,h,d,ry]], tail:[...], ind:[...], beamY, front }
    const hm = new THREE.MeshStandardMaterial({ color: 0xfff3c4, emissive: 0xffe9a0, emissiveIntensity: 0.35, flatShading: true });
    const tm = new THREE.MeshStandardMaterial({ color: 0x7a0f0f, emissive: 0xff2020, emissiveIntensity: 0.5, flatShading: true });
    const mkInd = () => new THREE.MeshStandardMaterial({ color: 0x8a4a00, emissive: 0xff8c00, emissiveIntensity: 0.05, flatShading: true });
    const indL = mkInd(), indR = mkInd();
    const put = (list, mat, matR) => (list || []).forEach(([x, y, z, w, h, d, ry = 0, rx = 0]) => {
      if (x === 0) B.box(mat, w, h, d, 0, y, z, rx, ry, 0); else { B.box(matR ? matR[0] : mat, w, h, d, -x, y, z, rx, -ry, 0); B.box(matR ? matR[1] : mat, w, h, d, x, y, z, rx, ry, 0); }
    });
    put(o.head, hm); put(o.tail, tm); put(o.ind, null, [indL, indR]);
    g.userData.lights = [hm]; g.userData.tails = [tm]; g.userData.ind = { L: indL, R: indR };
    const cone = new THREE.ConeGeometry((o.W || 1.9) * 0.55, 16, 12, 1, true); cone.rotateX(-Math.PI / 2); cone.translate(0, 0, -8);
    const bm = new THREE.MeshBasicMaterial({ color: 0xfff1c0, transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const beam = new THREE.Mesh(cone, bm); beam.position.set(0, o.beamY || 0.6, o.front); beam.scale.set(1, 0.5, 1); g.add(beam); g.userData.beams = [bm];
  }
  function shadowBlob(grp, w, l) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w * 1.12, l * 1.04), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.24, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.position.y = 0.04; m.renderOrder = 1; grp.add(m); grp.userData.shadow = m;
  }
  const plate = (B, z, y, rear) => { B.box(std(0xf2f0e6), 0.5, 0.12, 0.02, 0, y, z); };
  // mirror: stalk from the cabin side (half-width cw) out to a housing
  const mirror = (B, mat, s, y, z, cw) => { B.box(mat, .14, .04, .07, s * (cw + .05), y - .04, z); B.box(mat, .09, .12, .2, s * (cw + .13), y, z); B.box(DARK(), .02, .09, .16, s * (cw + .13), y, z - .1); };
  function finish(g, B, L, W) { B.flush(); shadowBlob(g, W, L); g.userData.len = L; g.userData.wid = W; return g; }

  // generic 3-box body: hull + cabin (+ optional roof colour)
  function carMeshes(g, secs, cabin, color, o = {}) {
    const body = paint(color), glass = GLASS(), roof = o.roof ? paint(o.roof) : body;
    g.add(loft(secs, [body, body, body], o.fs));
    g.add(loft(cabin, [glass, glass, roof], 0.35, 2));
    return body;
  }
  const arches = (secs, zs, r) => withArches(secs, zs, r);

  // ---------- builders ----------
  const topY = (hull, z) => sampleSec(hull, z).y2;
  // half-width of a lofted body at height y (so side details sit ON the surface)
  const sideX = (secs, z, y, fs = 0.5) => { const p = sampleSec(secs, z), ym = p.y0 + fs * (p.y2 - p.y0); return y <= ym ? p.wb + (p.w - p.wb) * clampN((y - p.y0) / Math.max(ym - p.y0, 1e-4), 0, 1) : p.w + (p.wt - p.w) * clampN((y - ym) / Math.max(p.y2 - ym, 1e-4), 0, 1); };
  const carbonM = () => std(0x15181c, { roughness: 0.55 });
  const builders = {
    // compact hatchback (traffic)
    hatch(c) {
      const L = 3.95, W = 1.8, g = new THREE.Group(), B = new Bag(g), r = 0.33, zs = [-1.28, 1.2];
      const hull = arches([S(-1.98, .32, .74, .82, .62, .7), S(-1.9, .27, .8, .88, .76, .74), S(-1.4, .25, .84, .9, .82, .74), S(-0.6, .25, .85, .9, .86, .76), S(0.8, .25, .85, .9, .88, .78), S(1.6, .25, .84, .88, .9, .76), S(1.9, .28, .78, .86, .88, .72), S(1.98, .32, .74, .82, .84, .7)], zs, r);
      const cab = [S(-0.62, .84, .74, .76, .88, .7, 'g'), S(0.0, .86, .74, .75, 1.4, .56, 'p'), S(1.35, .86, .74, .75, 1.4, .56, 'g'), S(1.9, .86, .72, .73, .98, .62)];
      const body = carMeshes(g, hull, cab, c);
      lamps(g, B, { W, front: -L / 2, beamY: .62, head: [[.56, .66, -2.0, .36, .12, .05, .1]], tail: [[.6, .72, 2.0, .3, .16, .04]], ind: [[.74, .56, -1.99, .1, .07, .04], [.74, .62, 2.0, .1, .1, .04]] });
      B.box(DARK(), 0.7, 0.2, 0.05, 0, .5, -2.0); B.box(DARK(), 1.3, .1, 0.05, 0, .36, -1.99); plate(B, -2.02, .36); plate(B, 2.01, .5);
      B.sym(s => mirror(B, body, s, .98, -.55, .74)); B.box(DARK(), 0.18, .05, .16, 0, 1.46, 1.3);
      wheels(B, { r, w: .24, x: .78, zs, hull });
      return finish(g, B, L, W);
    },

    // sedan (player's default car, taxi base, traffic)
    car(c, o = {}) {
      const L = 4.5, W = 1.88, g = new THREE.Group(), B = new Bag(g), r = 0.35, zs = [-1.42, 1.38];
      const hull = arches([S(-2.25, .34, .84, .9, .7, .8), S(-2.17, .27, .9, .95, .8, .86), S(-1.7, .25, .9, .95, .84, .82), S(-.8, .25, .9, .95, .9, .78), S(.2, .25, .9, .95, .92, .8), S(1.55, .25, .9, .95, .95, .8), S(2.1, .27, .88, .94, .92, .8), S(2.25, .34, .84, .9, .8, .76)], zs, r);
      const cab = [S(-.85, .9, .76, .78, .93, .72, 'g'), S(-.1, .92, .76, .78, 1.42, .58, 'p'), S(1.0, .92, .76, .78, 1.44, .58, 'g'), S(1.62, .92, .74, .76, .97, .66)];
      const body = carMeshes(g, hull, cab, c, o);
      lamps(g, B, { W, front: -L / 2, beamY: .66, head: [[.6, .6, -2.27, .46, .13, .05, .1], [.6, .5, -2.27, .4, .04, .04, .1]], tail: [[.6, .68, 2.27, .5, .15, .04, -.08]], ind: [[.8, .45, -2.26, .12, .07, .04], [.8, .5, 2.27, .12, .07, .04]] });
      B.box(DARK(), .72, .2, .06, 0, .55, -2.27); B.box(CHROME(), .74, .03, .06, 0, .66, -2.275); B.box(DARK(), 1.4, .12, .06, 0, .4, -2.27); B.box(CHROME(), .1, .1, .02, 0, .55, -2.31);
      B.box(DARK(), 1.4, .1, .05, 0, .4, 2.27); plate(B, -2.3, .4); plate(B, 2.3, .6);
      B.sym(s => { mirror(B, body, s, 1.0, -.55, .78); B.box(CHROME(), .02, .03, .24, s * .79, .98, .4); B.box(CHROME(), .02, .03, .24, s * .79, .98, -.4); B.cyl(CHROME(), .04, .04, .12, s * .55, .36, 2.3, 'z', 6); });
      wheels(B, { r, w: .26, x: .78, zs, hull });
      return finish(g, B, L, W);
    },

    wagon(c) {
      const L = 4.7, W = 1.86, g = new THREE.Group(), B = new Bag(g), r = 0.35, zs = [-1.5, 1.45];
      const hull = arches([S(-2.35, .34, .84, .9, .7, .8), S(-2.27, .27, .9, .95, .8, .86), S(-1.8, .25, .9, .95, .84, .82), S(-.9, .25, .9, .95, .9, .78), S(.3, .25, .9, .95, .93, .8), S(1.9, .25, .9, .95, .98, .82), S(2.28, .3, .86, .92, .96, .8), S(2.35, .36, .82, .88, .88, .76)], zs, r);
      const cab = [S(-.95, .94, .76, .78, .97, .72, 'g'), S(-.2, .96, .76, .78, 1.46, .58, 'p'), S(1.85, .96, .76, .78, 1.46, .58, 'g'), S(2.25, .96, .74, .76, 1.0, .64)];
      const body = carMeshes(g, hull, cab, c);
      lamps(g, B, { W, front: -L / 2, beamY: .66, head: [[.6, .6, -2.37, .46, .13, .05, .1]], tail: [[.7, .8, 2.37, .16, .4, .04]], ind: [[.8, .45, -2.36, .12, .07, .04], [.8, .5, 2.37, .12, .07, .04]] });
      B.box(DARK(), .72, .2, .06, 0, .55, -2.37); B.box(CHROME(), .74, .03, .06, 0, .66, -2.375); B.box(DARK(), 1.4, .12, .06, 0, .4, -2.37); B.box(DARK(), 1.4, .1, .05, 0, .4, 2.37);
      B.sym(s => { mirror(B, body, s, 1.02, -.7, .78); B.box(std(0x20252c), .05, .05, 2.6, s * .6, 1.5, .8); }); plate(B, -2.4, .4); plate(B, 2.4, .6);
      wheels(B, { r, w: .26, x: .78, zs, hull });
      return finish(g, B, L, W);
    },

    // Audi Q5/Q7 style SUV (player's "pickup" slot) and traffic SUV
    suv(c) {
      const L = 4.9, W = 2.0, g = new THREE.Group(), B = new Bag(g), r = 0.42, zs = [-1.58, 1.5];
      const hull = arches([S(-2.46, .44, .88, .95, .92, .85), S(-2.37, .34, .93, .99, 1.0, .9), S(-1.85, .34, .95, 1.0, 1.04, .9), S(-.9, .34, .95, 1.0, 1.1, .9), S(.5, .34, .95, 1.0, 1.12, .9), S(2.0, .34, .95, 1.0, 1.14, .9), S(2.38, .36, .93, .99, 1.1, .9), S(2.46, .44, .88, .95, 1.0, .85)], zs, r);
      const cab = [S(-.98, 1.07, .84, .86, 1.12, .8, 'g'), S(-.15, 1.08, .84, .86, 1.75, .66, 'p'), S(1.7, 1.08, .84, .86, 1.77, .66, 'g'), S(2.3, 1.08, .82, .84, 1.28, .72)];
      const body = carMeshes(g, hull, cab, c, { cap: true });
      // Audi single-frame grille: chrome frame, dark mesh, vertical bars (all flush on the nose face z=-2.46)
      const zf = -2.48;
      B.box(DARK(), .84, .4, .05, 0, .7, zf); B.box(CHROME(), .9, .035, .06, 0, .91, zf - .005); B.box(CHROME(), .9, .035, .06, 0, .5, zf - .005); B.sym(s => B.box(CHROME(), .035, .44, .06, s * .44, .7, zf - .005));
      for (let i = -3; i <= 3; i++) B.box(CHROME(), .02, .36, .06, i * .11, .7, zf - .012);
      B.box(DARK(), 1.55, .16, .05, 0, .4, zf); B.box(std(0x8d96a2, { metalness: .15, roughness: .5 }), 1.2, .05, .06, 0, .31, zf - .005);
      lamps(g, B, { W, front: -L / 2, beamY: .8, head: [[.68, .84, zf, .34, .1, .05], [.68, .77, zf - .005, .34, .03, .05]], tail: [[.68, .9, 2.48, .42, .13, .04], [0, .94, 2.49, .8, .03, .03]], ind: [[.82, .62, zf, .1, .07, .04], [.82, .66, 2.48, .1, .08, .04]] });
      B.box(DARK(), 1.5, .2, .05, 0, .55, 2.48); B.sym(s => B.cyl(CHROME(), .045, .045, .12, s * .55, .44, 2.52, 'z', 6)); plate(B, -2.5, .46); plate(B, 2.5, .72);
      B.sym(s => { mirror(B, body, s, 1.12, -.78, .84); B.box(std(0x20252c, { metalness: .1 }), .045, .04, 2.2, s * .6, 1.78, .45); B.box(CHROME(), .02, .03, 1.6, s * .84, 1.09, .5); B.box(DARK(), .05, .1, 2.3, s * .965, .38, -.05); });
      B.box(std(0x20252c), 1.3, .04, .3, 0, 1.74, 1.88, .3);
      wheels(B, { r, w: .3, x: .84, zs, style: 'sport', hull });
      return finish(g, B, L, W);
    },

    // Lamborghini-style wedge supercar
    sports(c) {
      const L = 4.84, W = 2.04, g = new THREE.Group(), B = new Bag(g), r = 0.35, zs = [-1.52, 1.5], carbon = carbonM();
      const hull = arches([
        S(-2.42, .15, .72, .8, .42, .68), S(-2.3, .14, .88, .95, .46, .76), S(-1.9, .14, .94, 1.0, .58, .8), S(-1.5, .14, .96, 1.015, .72, .82),
        S(-.6, .14, .97, 1.02, .82, .8), S(.5, .14, .97, 1.02, .88, .76), S(1.25, .14, .97, 1.02, .93, .7), S(2.0, .14, .94, 1.0, .9, .68), S(2.28, .16, .9, .96, .84, .64), S(2.42, .22, .8, .88, .74, .6)], zs, r);
      const cab = [S(-.6, .82, .76, .78, .86, .72, 'g'), S(.25, .84, .76, .78, 1.13, .5, 'p'), S(.9, .88, .76, .78, 1.1, .5, 'p'), S(1.5, .9, .75, .77, .95, .62)];
      const body = carMeshes(g, hull, cab, c, { cap: true });
      // nose: splitter, black lower intake and corner vents on the front face
      B.box(carbon, 1.7, .04, .5, 0, .12, -2.2); B.box(DARK(), 1.0, .12, .05, 0, .28, -2.445); B.sym(s => { B.box(DARK(), .4, .09, .05, s * .6, .26, -2.435); B.box(DARK(), .1, .16, .05, s * .27, .3, -2.445); });
      // headlight housings + lens + Y-shaped DRLs on the sloping hood corners
      B.sym(s => { B.box(DARK(), .6, .03, .34, s * .52, .515, -2.12, -.28, s * -.45); B.box(carbon, .3, .02, .05, s * .2, .52, -2.28, -.28, s * .3); });
      lamps(g, B, { W, front: -L / 2, beamY: .52, head: [[.52, .535, -2.12, .46, .035, .22, -.45, -.28], [.33, .5, -2.3, .26, .025, .04, -.3, -.28], [.68, .56, -1.98, .14, .025, .04, -.8, -.28]], tail: [[.52, .64, 2.44, .56, .07, .04, -.05], [.2, .6, 2.45, .2, .05, .03]], ind: [[.78, .42, -2.36, .12, .05, .04], [.84, .5, 2.2, .1, .05, .04]] });
      // black side blades behind the doors + door shut lines
      B.sym(s => { B.box(DARK(), .07, .3, 1.2, s * 1.0, .52, .75, -.2); B.box(DARK(), .07, .14, .55, s * .985, .32, -.8); B.box(carbon, .05, .06, 1.9, s * .985, .17, .1); B.box(DARK(), .012, .32, .02, s * 1.012, .6, -.15); });
      // engine cover louvres
      for (let i = 0; i < 6; i++) { const z = 1.55 + i * .1; B.box(DARK(), .7, .012, .05, 0, topY(hull, z) + .006, z); }
      // rear: dark lower panel, diffuser with fins, hex exhausts, big wing
      B.box(DARK(), 1.4, .3, .05, 0, .42, 2.435); B.box(carbon, 1.5, .1, .35, 0, .2, 2.3); for (let i = -3; i <= 3; i++) B.box(carbon, .03, .14, .3, i * .22, .24, 2.32);
      B.sym(s => { B.cyl(std(0x8a9099, { roughness: .4 }), .095, .095, .1, s * .2, .5, 2.47, 'z', 6); B.cyl(DARK(), .07, .07, .12, s * .2, .5, 2.49, 'z', 6); });
      B.sym(s => { B.box(carbon, .05, .3, .09, s * .34, 1.05, 2.15); B.box(carbon, .05, .26, .5, s * .97, 1.19, 2.25); });
      B.box(carbon, 1.95, .04, .46, 0, 1.2, 2.25, .06); B.box(carbon, 1.1, .02, .2, 0, 1.15, 2.1);
      B.sym(s => mirror(B, body, s, .93, -.5, .78)); plate(B, 2.44, .36);
      wheels(B, { r, w: .3, rearW: .38, x: .8, zs, style: 'sport', caliper: true, hull });
      return finish(g, B, L, W);
    },

    // taxi: yellow sedan with roof sign + checker band
    taxi(c) {
      const g = builders.car(0xf5c518); const B = new Bag(g), sign = std(0xfff7c2, { emissive: 0xffe066, emissiveIntensity: 0.5 });
      B.box(sign, .62, .18, .26, 0, 1.55, .1); B.box(DARK(), .64, .03, .28, 0, 1.45, .1); B.box(std(0x15171b), .5, .05, .3, 0, 1.65, .1);
      const cv = document.createElement('canvas'); cv.width = 128; cv.height = 8; const x = cv.getContext('2d'); for (let i = 0; i < 16; i++) { x.fillStyle = i % 2 ? '#111' : '#f5c518'; x.fillRect(i * 8, 0, 8, 4); x.fillStyle = i % 2 ? '#f5c518' : '#111'; x.fillRect(i * 8, 4, 8, 4); }
      const t = new THREE.CanvasTexture(cv); t.magFilter = THREE.NearestFilter; const chk = new THREE.MeshBasicMaterial({ map: t });
      [-1, 1].forEach(s => { const m = new THREE.Mesh(new THREE.PlaneGeometry(3.0, 0.1), chk); m.position.set(s * .945, .64, .15); m.rotation.y = s * Math.PI / 2; g.add(m); });
      B.flush(); return g;
    },

    // Dodge-Charger-style police interceptor
    police(c) {
      const L = 5.0, W = 1.95, g = new THREE.Group(), B = new Bag(g), r = 0.37, zs = [-1.6, 1.55], white = paint(0xf2f4f7);
      const hull = arches([S(-2.5, .36, .84, .92, .74, .8), S(-2.4, .27, .92, .97, .84, .86), S(-1.8, .25, .93, .98, .92, .86), S(-.9, .25, .94, .98, .97, .86), S(-.1, .25, .94, .98, 1.0, .86), S(1.0, .25, .94, .98, 1.02, .88), S(2.2, .25, .93, .98, 1.02, .88), S(2.42, .3, .9, .95, .98, .84), S(2.5, .38, .84, .92, .92, .78)], zs, r);
      const cab = [S(-.6, .98, .8, .82, 1.02, .76, 'g'), S(.2, .99, .8, .82, 1.42, .66, 'p'), S(1.15, .99, .8, .82, 1.42, .66, 'g'), S(2.0, .99, .78, .8, 1.06, .72)];
      const body = carMeshes(g, hull, cab, 0x15181d, { roof: 0xf2f4f7 });
      // grille: two dark openings with chrome bars, wide black lower intake, low push bar
      const zf = -2.52;
      B.sym(s => { B.box(DARK(), .46, .2, .05, s * .3, .6, zf); for (let i = 0; i < 3; i++) B.box(CHROME(), .44, .022, .06, s * .3, .53 + i * .07, zf - .005); });
      B.box(CHROME(), .14, .08, .06, 0, .62, zf - .01); B.box(DARK(), 1.5, .14, .05, 0, .42, zf);
      B.sym(s => B.box(DARK(), .09, .3, .09, s * .45, .46, -2.56)); B.box(DARK(), 1.2, .08, .09, 0, .34, -2.56); B.box(DARK(), 1.2, .06, .09, 0, .5, -2.56);
      lamps(g, B, { W, front: -L / 2, beamY: .75, head: [[.68, .66, zf, .3, .1, .05], [.68, .58, zf - .005, .3, .03, .05]], tail: [[0, .84, 2.52, 1.4, .07, .04], [.68, .7, 2.52, .24, .1, .04]], ind: [[.84, .46, zf, .1, .07, .04], [.84, .5, 2.52, .1, .07, .04]] });
      // white doors, black belt stripe, hood scoop, antenna
      B.sym(s => { B.box(white, .02, .44, 1.0, s * .985, .62, -.0); B.box(white, .02, .44, 1.0, s * .985, .62, 1.12); B.box(DARK(), .02, .05, 2.4, s * .935, .87, .55); });
      B.box(DARK(), .5, .04, .6, 0, topY(hull, -1.35) + .02, -1.35, -.05); 
      B.sym(s => { mirror(B, body, s, 1.08, -.5, .8); B.cyl(CHROME(), .03, .03, .1, s * .5, .4, 2.55, 'z', 6); });
      B.box(DARK(), .025, .45, .025, .5, 1.62, 1.7); plate(B, 2.54, .6); plate(B, -2.53, .38);
      const dec = document.createElement('canvas'); dec.width = 256; dec.height = 48; const dx = dec.getContext('2d'); dx.clearRect(0, 0, 256, 48); dx.fillStyle = '#10151c'; dx.font = '900 40px Arial Black, Arial, sans-serif'; dx.textAlign = 'center'; dx.textBaseline = 'middle'; dx.fillText('POLICE', 128, 26);
      const dm = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(dec), transparent: true }); [-1, 1].forEach(s => { const m = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.3), dm); m.position.set(s * .999, .64, .55); m.rotation.y = s * Math.PI / 2; g.add(m); });
      wheels(B, { r, w: .27, x: .8, zs, style: 'steel', hull });
      addBar(g, 1.52, .55, .9);
      return finish(g, B, L, W);
    },

    // proper pickup truck (traffic)
    ptruck(c) {
      const L = 5.4, W = 2.0, g = new THREE.Group(), B = new Bag(g), r = 0.44, zs = [-1.7, 1.55], body = paint(c);
      const hull = arches([S(-2.7, .46, .9, .96, .98, .88), S(-2.62, .36, .93, .99, 1.04, .9), S(-2.0, .34, .95, 1.0, 1.1, .9), S(-1.0, .34, .95, 1.0, 1.14, .9), S(0.45, .34, .95, 1.0, 1.15, .92), S(.5, .34, .95, 1.0, .8, .92), S(2.62, .34, .95, 1.0, .8, .92), S(2.7, .42, .9, .96, .78, .88)], zs, r);
      g.add(loft(hull, [body, body, body]));
      const cab = [S(-1.05, 1.13, .84, .86, 1.18, .8, 'g'), S(-.35, 1.14, .84, .86, 1.78, .66, 'p'), S(.25, 1.14, .84, .86, 1.78, .66, 'g'), S(.5, 1.14, .84, .86, 1.2, .78)];
      g.add(loft(cab, [GLASS(), GLASS(), body], 0.35, 2));
      const zf = -2.72;
      B.box(DARK(), .74, .34, .05, 0, .7, zf); B.box(CHROME(), .8, .05, .06, 0, .9, zf - .005); B.box(CHROME(), .8, .05, .06, 0, .52, zf - .005); B.box(DARK(), 1.6, .14, .05, 0, .42, zf);
      lamps(g, B, { W, front: -L / 2, beamY: .85, head: [[.68, .88, zf, .36, .12, .05]], tail: [[.84, .98, 2.72, .12, .26, .04]], ind: [[.8, .6, zf, .1, .07, .04], [.84, .62, 2.72, .1, .08, .04]] });
      // open bed: floor, sides, tailgate
      B.box(DARK(), W - .15, .06, 2.1, 0, 1.02, 1.6); B.box(body, W - .08, .42, .08, 0, 1.3, .6); B.box(body, W - .08, .4, .08, 0, 1.28, 2.66);
      B.sym(s => B.box(body, .08, .38, 2.1, s * (W / 2 - .05), 1.27, 1.6)); B.box(CHROME(), 1.5, .04, .04, 0, 1.5, 2.7);
      B.box(DARK(), 1.9, .12, .1, 0, .6, 2.72); B.sym(s => { mirror(B, body, s, 1.3, -.95, .84); B.box(DARK(), .05, .1, 2.4, s * .965, .38, -.1); });
      plate(B, -2.74, .42); plate(B, 2.75, .62);
      wheels(B, { r, w: .32, x: .86, zs, style: 'std', hull });
      return finish(g, B, L, W);
    },

    // delivery van
    van(c) {
      const L = 5.2, W = 2.0, g = new THREE.Group(), B = new Bag(g), r = 0.38, zs = [-1.55, 1.5], body = paint(c);
      const hull = arches([S(-2.6, .46, .9, .96, .95, .88), S(-2.5, .36, .93, .99, 1.0, .9), S(-1.9, .34, .95, 1.0, 1.04, .9), S(-1.3, .34, .95, 1.0, 1.55, .94, 'g'), S(-.9, .34, .96, 1.0, 2.15, .94, 'p'), S(2.5, .34, .96, 1.0, 2.2, .94), S(2.6, .4, .92, .98, 2.1, .9)], zs, r);
      g.add(loft(hull, [body, GLASS(), body]));
      B.sym(s => { B.box(GLASS(), .04, .55, 1.0, s * .98, 1.65, -.65); B.box(DARK(), .05, .08, 2.8, s * .965, .4, .3); B.box(CHROME(), .02, .03, 1.6, s * .995, 1.05, .6); });
      const zf = -2.62;
      B.box(DARK(), .8, .28, .05, 0, .66, zf); B.box(CHROME(), .86, .04, .06, 0, .82, zf - .005); B.box(DARK(), 1.6, .14, .05, 0, .42, zf); B.box(std(0xe9edf2), .4, .06, .06, 0, .66, zf - .01);
      lamps(g, B, { W, front: -L / 2, beamY: .75, head: [[.72, .84, zf, .36, .12, .05]], tail: [[.9, 1.0, 2.62, .12, .5, .04], [.9, 1.7, 2.62, .12, .12, .04]], ind: [[.82, .6, zf, .1, .07, .04], [.9, .6, 2.62, .1, .1, .04]] });
      B.box(DARK(), 1.7, .12, .1, 0, .52, 2.64); B.sym(s => mirror(B, body, s, 1.5, -1.1, .96)); B.box(std(0xc9ced6), .02, 1.6, .02, 0, 1.4, 2.61); B.box(std(0xc9ced6), 1.8, .02, .02, 0, 1.3, 2.61);
      B.sym(s => B.box(std(0x20252c), .04, .04, 2.2, s * .65, 2.22, .6));
      plate(B, -2.64, .42); plate(B, 2.64, .65);
      wheels(B, { r, w: .27, x: .84, zs, style: 'steel', hull });
      return finish(g, B, L, W);
    },

    ambulance(c) {
      const L = 5.6, W = 2.1, g = new THREE.Group(), B = new Bag(g), r = 0.4, zs = [-1.7, 1.6], white = paint(0xf4f6f8);
      const hull = arches([S(-2.8, .46, .96, 1.02, .92, .92), S(-2.7, .38, .98, 1.04, 1.0, .92), S(-2.1, .36, 1.0, 1.05, 1.08, .94), S(-1.5, .36, 1.0, 1.05, 1.5, .96, 'g'), S(-1.1, .36, 1.0, 1.05, 2.0, .98), S(.1, .36, 1.0, 1.05, 2.4, 1.0), S(2.7, .36, 1.0, 1.05, 2.4, 1.0), S(2.8, .42, .96, 1.02, 2.2, .96)], zs, r);
      g.add(loft(hull, [white, GLASS(), white]));
      B.sym(s => B.box(GLASS(), .04, .55, 1.0, s * 1.03, 1.65, -1.2));
      const red = std(0xd33a3a);
      B.sym(s => { B.box(red, .03, .22, 5.4, s * 1.06, 1.1, 0); B.box(std(0x2f7fd6), .03, .6, .14, s * 1.07, 1.85, 1.1); B.box(std(0x2f7fd6), .03, .14, .6, s * 1.07, 1.85, 1.1); mirror(B, white, s, 1.5, -1.5, 1.02); });
      const zf = -2.82;
      B.box(DARK(), .9, .3, .05, 0, .68, zf); B.box(CHROME(), .96, .04, .06, 0, .86, zf - .005); B.box(DARK(), 1.7, .14, .05, 0, .46, zf);
      lamps(g, B, { W, front: -L / 2, beamY: .8, head: [[.78, .82, zf, .36, .12, .05]], tail: [[.94, 1.1, 2.82, .12, .6, .04]], ind: [[.88, .64, zf, .1, .07, .04], [.94, .62, 2.82, .1, .1, .04]] });
      B.box(red, .9, .16, .04, 0, 2.2, 2.82); B.box(std(0xffffff), .9, .5, .02, 0, 1.7, 2.83); B.box(red, .5, .1, .03, 0, 1.7, 2.84); B.box(red, .1, .5, .03, 0, 1.7, 2.84);
      wheels(B, { r, w: .3, x: .88, zs, style: 'steel', hull }); addBar(g, 2.5, -1.0, .9);
      return finish(g, B, L, W);
    },

    // box truck
    truck(c) { return truckBuild(c, 'box'); },
    tanker(c) { return truckBuild(c, 'tank'); },
    container(c) { return truckBuild(c, 'cont'); },

    // city bus
    bus(c) {
      const L = 11.5, W = 2.6, g = new THREE.Group(), B = new Bag(g), r = 0.5, zs = [-3.6, 3.3], body = paint(c), gl = GLASS(), white = std(0xf4f6f8, { roughness: .5 });
      const hull = arches([S(-5.75, .42, 1.22, 1.28, 2.9, 1.2), S(-5.67, .34, 1.28, 1.3, 2.92, 1.25), S(5.67, .34, 1.28, 1.3, 2.92, 1.25), S(5.75, .42, 1.22, 1.28, 2.9, 1.2)], zs, r);
      g.add(loft(hull, [body, body, body], .5));
      const zf = -5.78;
      B.box(gl, 2.3, 1.2, .05, 0, 2.15, zf); B.box(DARK(), 2.4, .08, .06, 0, 2.77, zf); B.box(DARK(), 2.4, .06, .06, 0, 1.54, zf);
      B.box(std(0x20252c), 1.5, .2, .06, 0, 2.7, zf - .02); B.box(std(0xffb020, { emissive: 0xff9000, emissiveIntensity: .8 }), 1.3, .12, .04, 0, 2.7, zf - .05);
      B.box(white, 2.5, .3, .06, 0, 1.3, zf); B.box(DARK(), 1.0, .22, .06, 0, .9, zf); B.box(DARK(), 2.5, .22, .14, 0, .52, zf - .04); B.box(CHROME(), .14, .12, .04, 0, 1.3, zf - .04);
      // side glazing: two window bands + front/middle doors, livery stripe, roof AC
      B.sym(s => {
        for (let i = 0; i < 5; i++) B.box(gl, .05, 1.0, 1.45, s * (sideX(hull, -3 + i * 1.7, 2.3) + .02), 2.3, -3.0 + i * 1.7 + .1);
        B.box(gl, .05, 1.65, .9, s * (sideX(hull, -5.0, 1.7) + .02), 1.7, -4.9); B.box(DARK(), .06, 1.7, .05, s * (sideX(hull, -4.45, 1.7) + .02), 1.7, -4.45); B.box(DARK(), .06, 1.7, .05, s * (sideX(hull, -5.45, 1.7) + .02), 1.7, -5.45);
        B.box(gl, .05, 1.65, .9, s * (sideX(hull, 0.9, 1.7) + .02), 1.7, 1.0);
        B.box(white, .03, .22, 11.2, s * (sideX(hull, 0, 1.05) + .01), 1.05, 0); B.box(DARK(), .03, .09, 11.2, s * (sideX(hull, 0, 1.55) + .01), 1.55, 0);
        mirror(B, body, s, 1.95, -5.45, 1.28); B.box(DARK(), .04, .5, .3, s * (sideX(hull, 4.2, .6) + .02), .75, 4.55);
      });
      B.box(white, 2.2, .22, 5.2, 0, 3.0, .6, 0); B.box(std(0x20252c), 1.8, .12, 2.2, 0, 3.13, 1.2); B.box(DARK(), 1.6, .1, 1.0, 0, 3.1, -2.4);
      B.box(gl, 2.0, .9, .05, 0, 2.2, 5.78); B.box(DARK(), 2.1, .06, .06, 0, 2.68, 5.78); B.box(DARK(), 2.2, .6, .06, 0, 1.0, 5.78);
      for (let i = 0; i < 4; i++) B.box(std(0x2a2e35), 1.9, .04, .07, 0, .85 + i * .12, 5.8);
      lamps(g, B, { W, front: -L / 2, beamY: .85, head: [[.98, .8, zf - .01, .4, .2, .05]], tail: [[1.0, 1.2, 5.78, .22, .45, .04], [1.0, .55, 5.79, .22, .12, .04]], ind: [[1.05, .98, zf - .01, .16, .1, .05], [1.1, 1.65, 5.78, .14, .1, .04]] });
      plate(B, 5.8, .62); B.box(std(0xd4d9df), .8, .2, .05, 0, 2.95, 5.8);
      wheels(B, { r, w: .4, x: 1.1, zs, style: 'steel', hull });
      return finish(g, B, L, W);
    },
  };

  function truckBuild(c, kind) {
    const L = 10.5, W = 2.55, g = new THREE.Group(), B = new Bag(g), r = 0.5, cabC = paint(0xeef1f5), col = paint(c), steel = std(0xdfe5ec, { metalness: .15, roughness: .35 });
    const cab = arches([S(-5.25, .5, 1.2, 1.25, 2.2, 1.15), S(-5.1, .5, 1.25, 1.27, 2.45, 1.1), S(-3.0, .5, 1.25, 1.27, 2.55, 1.1), S(-2.9, .5, 1.25, 1.27, 2.55, 1.1)], [-3.8], r);
    g.add(loft(cab, [cabC, cabC, cabC], .4, 0));
    const zf = -5.27, fx = (z, y) => sideX(cab, z, y, .4);
    // windscreen, roof spoiler, visor
    B.box(GLASS(), 2.3, .95, .05, 0, 1.85, zf); B.box(DARK(), 2.4, .06, .06, 0, 2.36, zf); B.box(DARK(), 2.4, .06, .06, 0, 1.36, zf);
    B.box(cabC, 2.2, .5, 1.3, 0, 2.78, -3.5, -.2); B.sym(s => B.box(cabC, .05, .5, 1.2, s * 1.1, 2.7, -3.45, -.2));
    // doors: glass, shut lines, handle, step
    B.sym(s => {
      B.box(GLASS(), .05, .8, 1.35, s * (fx(-4.2, 1.9) + .02), 1.9, -4.2); B.box(DARK(), .05, 1.7, .04, s * (fx(-3.45, 1.4) + .015), 1.4, -3.45); B.box(DARK(), .05, 1.7, .04, s * (fx(-4.95, 1.4) + .015), 1.4, -4.95);
      B.box(DARK(), .05, .06, .3, s * (fx(-3.7, 1.25) + .03), 1.25, -3.7); B.box(DARK(), .5, .08, .45, s * 1.27, .52, -4.6);
      B.box(std(0x20252c), .06, .75, .24, s * 1.4, 1.95, -5.0); B.box(DARK(), .3, .05, .06, s * 1.28, 1.97, -5.0);      // mirror arm + housing
      B.cyl(steel, .06, .06, 2.2, s * 1.3, 1.85, -2.98, 'y', 6);   // exhaust stack behind the cab
      B.cyl(steel, .33, .33, 1.4, s * 1.12, .72, -2.0, 'z', 10);   // fuel tank
    });
    // front: grille with chrome frame, big headlights, bumper
    B.box(DARK(), 1.5, .62, .05, 0, 1.0, zf); B.box(CHROME(), 1.62, .05, .06, 0, 1.34, zf - .005); B.box(CHROME(), 1.62, .05, .06, 0, .66, zf - .005);
    for (let i = 0; i < 4; i++) B.box(CHROME(), 1.5, .035, .06, 0, .82 + i * .14, zf - .01); B.box(CHROME(), .2, .16, .05, 0, 1.0, zf - .03);
    B.box(DARK(), 2.4, .24, .24, 0, .5, -5.38); B.box(steel, 2.4, .05, .26, 0, .64, -5.38);
    lamps(g, B, { W, front: -5.25, beamY: 1.0, head: [[.98, 1.0, zf, .44, .26, .05], [.98, .84, zf, .4, .05, .05]], tail: [[1.0, .9, 5.3, .3, .22, .04]], ind: [[.98, .72, zf, .2, .1, .05], [1.1, .9, 5.3, .14, .1, .04]] });
    // chassis + wheel arches/fenders + mud flaps
    B.box(std(0x2a2e35), W - .3, .35, L - 1.2, 0, .62, .6);
    B.sym(s => { [2.4, 3.8].forEach(z => { B.box(DARK(), .55, .07, 1.5, s * 1.03, 1.08, z); B.box(DARK(), .05, .5, .5, s * 1.1, .5, z + .85); }); B.box(DARK(), .5, .07, 1.5, s * 1.02, 1.12, -3.8); });
    if (kind === 'box') {
      B.box(col, W, 2.7, 7.4, 0, 2.15, 1.4); B.box(std(0xffffff), W + .02, .22, 7.42, 0, 3.4, 1.4); B.box(DARK(), W - .1, .08, 7.2, 0, 3.52, 1.4);
      for (let i = 0; i < 7; i++) B.box(std(0xffffff, { color: new THREE.Color(c).multiplyScalar(1.25) }), W + .02, 2.55, .05, 0, 2.1, -1.8 + i * 1.2);
      B.sym(s => { B.box(std(0xd9382c), .03, .08, 7.2, s * (W / 2 + .01), 1.0, 1.4); B.box(std(0xf4f4f4), .03, .08, 3.0, s * (W / 2 + .012), 1.0, 1.4); });
      B.box(DARK(), W - .15, 2.45, .06, 0, 2.15, 5.12); B.box(CHROME(), .05, 2.45, .08, 0, 2.15, 5.15); B.sym(s => { B.cyl(steel, .04, .04, 2.3, s * .85, 2.15, 5.17, 'y', 6); B.box(DARK(), .12, .3, .1, s * .12, 2.1, 5.18); });
    } else if (kind === 'tank') {
      const cy = new THREE.CylinderGeometry(1.15, 1.15, 7.2, 14).rotateX(Math.PI / 2); B.add(std(0xdfe5ec, { metalness: .15, roughness: .4 }), cy, 0, 2.15, 1.4, 0, 0, 0, 1.08, 1, 1);
      B.box(DARK(), 1.0, .1, 1.6, 0, 3.4, 1.4); B.box(steel, 1.4, .06, 6.4, 0, 3.45, 1.4); B.cyl(steel, .35, .35, .22, 0, 3.55, .2, 'y', 8); B.cyl(steel, .35, .35, .22, 0, 3.55, 2.6, 'y', 8);
      [-1.6, 4.4].forEach(z => B.box(col, 2.45, .4, .2, 0, 2.15, z)); B.cyl(col, 1.16, 1.16, .6, 0, 2.15, 4.9, 'z', 14);
      for (let i = 0; i < 4; i++) B.cyl(steel, 1.17, 1.17, .08, 0, 2.15, -1 + i * 2.1, 'z', 14);
      B.box(col, 2.4, .5, 7.2, 0, 1.05, 1.4); B.box(std(0xff8a00), .6, .6, .05, 0, 2.1, 5.22, 0, 0, Math.PI / 4); B.box(DARK(), 1.4, .1, .4, 0, 1.3, 5.2); B.sym(s => B.box(steel, .06, 1.6, .06, s * .9, 2.0, 5.3));
    } else {
      const cc = std(c, { roughness: .6 });
      B.box(cc, W - .1, 2.6, 6.6, 0, 2.15, 1.5); for (let i = 0; i < 16; i++) B.box(std(0xffffff, { color: new THREE.Color(c).multiplyScalar(.8) }), W - .02, 2.5, .08, 0, 2.15, -1.7 + i * .45);
      B.box(DARK(), W - .02, .1, 6.7, 0, 3.5, 1.5);
      [-1.8, 4.8].forEach(z => [-1, 1].forEach(sx => { B.box(DARK(), .16, .16, .16, sx * (W / 2 - .05), 3.45, z); B.box(DARK(), .16, .16, .16, sx * (W / 2 - .05), .88, z); }));
      B.sym(s => { B.cyl(steel, .035, .035, 2.4, s * .45, 2.15, 4.85, 'y', 6); B.cyl(steel, .035, .035, 2.4, s * .85, 2.15, 4.85, 'y', 6); B.cyl(steel, .035, .035, 2.4, s * 1.05, 2.15, 4.85, 'y', 6); });
    }
    B.box(DARK(), 2.4, .3, .1, 0, .7, 5.3); B.box(steel, 2.3, .06, .1, 0, .88, 5.35); plate(B, 5.36, .7);
    wheels(B, { r, w: .4, x: 1.02, zs: [-3.8, 2.4, 3.8], style: 'steel' });
    return finish(g, B, L, W);
  }
  builders.pickup = builders.suv;

  // flashing red/blue light bar
  function addBar(g, y, z, w) {
    const red = new THREE.MeshStandardMaterial({ color: 0xff2222, emissive: 0xff1111, emissiveIntensity: 1, flatShading: true });
    const blue = new THREE.MeshStandardMaterial({ color: 0x2255ff, emissive: 0x2244ff, emissiveIntensity: 1, flatShading: true });
    const base = mesh(new THREE.BoxGeometry(w + 0.1, 0.05, 0.34), DARK(), 0, y - 0.08, z); g.add(base);
    g.add(mesh(new THREE.BoxGeometry(w / 2, 0.12, 0.26), red, -w / 4, y, z));
    g.add(mesh(new THREE.BoxGeometry(w / 2, 0.12, 0.26), blue, w / 4, y, z));
    (g.userData.flash = g.userData.flash || []).push({ red, blue });
  }

  // vehicle stats shown in the garage (player cars)
  const PLAYER_CARS = [
    { id: 'car',    name: 'Sedan',       price: 0,    speed: 0.50, handling: 0.60, max: 52, steer: 1.00 },
    { id: 'taxi',   name: 'City Taxi',   price: 250,  speed: 0.58, handling: 0.62, max: 55, steer: 1.04 },
    { id: 'pickup', name: 'SUV',         price: 500,  speed: 0.62, handling: 0.50, max: 57, steer: 0.92 },
    { id: 'sports', name: 'Sports GT',   price: 1000, speed: 0.90, handling: 0.88, max: 68, steer: 1.20 },
    { id: 'police', name: 'Interceptor', price: 1800, speed: 0.80, handling: 0.80, max: 64, steer: 1.14 },
  ];
  // body length used when spawning traffic (so cars are placed with the right gaps)
  const LEN = { car: 4.5, hatch: 3.95, wagon: 4.7, suv: 4.9, pickup: 4.9, ptruck: 5.4, van: 5.2, taxi: 4.5, police: 5.0, ambulance: 5.6, truck: 10.5, tanker: 10.5, container: 10.5, bus: 11.5, sports: 4.6 };

  function create(type, color = 0x3b82f6, opt) {
    OPT = opt || {};
    let g; try { g = builders[type](color); } finally { OPT = {}; }
    g.traverse(o => { if (o.isMesh) o.matrixAutoUpdate = true; });
    return g;
  }

  return { create, PLAYER_CARS, LEN, TYPES: Object.keys(builders) };
})();
