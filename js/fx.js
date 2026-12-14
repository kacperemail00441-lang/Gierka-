/* Low-Poly Highway 3D - driving effects: skid marks, tyre spray, speed lines, wet-road light reflections. */
const FX = (() => {
  'use strict';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  let scene, skids = [], skidI = 0, spray = [], sprayI = 0, refl = [], emitT = 0, sprayT = 0, cv, cx;
  const skidGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const sprayGeo = new THREE.BoxGeometry(1, 1, 1);

  function glowTex() {
    const c = document.createElement('canvas'); c.width = 32; c.height = 128; const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, 0, 128); g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.12, 'rgba(255,255,255,.9)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, 32, 128);
    const h = x.createLinearGradient(0, 0, 32, 0); h.addColorStop(0, 'rgba(0,0,0,1)'); h.addColorStop(0.5, 'rgba(0,0,0,0)'); h.addColorStop(1, 'rgba(0,0,0,1)');
    x.globalCompositeOperation = 'destination-out'; x.fillStyle = h; x.fillRect(0, 0, 32, 128);
    return new THREE.CanvasTexture(c);
  }

  function init(sc) {
    scene = sc;
    for (let i = 0; i < 90; i++) { const m = new THREE.Mesh(skidGeo, new THREE.MeshBasicMaterial({ color: 0x0a0b0d, transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })); m.visible = false; m.renderOrder = 2; scene.add(m); skids.push({ m, life: 0, max: 1 }); }
    for (let i = 0; i < 70; i++) { const m = new THREE.Mesh(sprayGeo, new THREE.MeshBasicMaterial({ color: 0xdbe9f6, transparent: true, opacity: 0, depthWrite: false })); m.visible = false; scene.add(m); spray.push({ m, life: 0, v: new THREE.Vector3(), s: 0.2 }); }
    const tex = glowTex();
    for (let i = 0; i < 26; i++) { const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: tex, color: 0xff2a1a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })); m.visible = false; m.renderOrder = 2; scene.add(m); refl.push(m); }
    cv = document.getElementById('speedfx'); cx = cv && cv.getContext('2d');
  }

  function clear() {
    skids.forEach(s => { s.life = 0; s.m.visible = false; }); spray.forEach(s => { s.life = 0; s.m.visible = false; }); refl.forEach(m => (m.visible = false));
    if (cx) cx.clearRect(0, 0, cv.width, cv.height);
  }

  // ctx: { dt, px, yaw, psi, speed, slip, hbS, braking, env, cars, oppo, playing, camMode, max }
  function update(c) {
    const dt = c.dt, sp = c.speed;
    // existing marks scroll with the world and fade
    for (const s of skids) { if (s.life <= 0) continue; s.life -= dt; s.m.position.z += sp * dt; s.m.material.opacity = clamp(s.life / s.max, 0, 1) * 0.55; if (s.life <= 0 || s.m.position.z > 14) { s.life = 0; s.m.visible = false; } }
    // emit marks from the rear wheels while sliding / handbraking / hard braking
    const sl = Math.abs(c.slip), hard = c.braking && sp > 28 ? 0.6 : 0, str = Math.max(sl > 0.12 ? sl * 2.6 : 0, c.hbS > 0.3 && sp > 13 ? 0.9 : 0, hard);
    emitT += dt;
    if (c.playing && str > 0.25 && emitT > 0.045) {
      emitT = 0; const ch = Math.cos(c.yaw), sh = Math.sin(c.yaw), len = Math.max(0.5, sp * 0.06);
      [-0.8, 0.8].forEach(wx => {
        const s = skids[skidI++ % skids.length]; const lx = wx, lz = 1.45;
        s.m.position.set(c.px + lx * ch + lz * sh, 0.05, -lx * sh + lz * ch); s.m.rotation.y = c.yaw; s.m.scale.set(0.24, 1, len * 1.15);
        s.life = s.max = 6 + str * 4; s.m.visible = true; s.m.material.opacity = 0.5;
      });
    }
    // tyre spray in the wet
    const wet = c.env.rain * Math.max(c.env.puddle, 0.25);
    sprayT += dt;
    if (c.playing && wet > 0.12 && sp > 16 && sprayT > 0.035) {
      sprayT = 0; const ch = Math.cos(c.yaw), sh = Math.sin(c.yaw);
      [-0.8, 0.8].forEach(wx => { for (let k = 0; k < (sp > 35 ? 2 : 1); k++) {
        const p = spray[sprayI++ % spray.length]; const lz = 1.6 + Math.random();
        p.m.position.set(c.px + wx * ch + lz * sh, 0.15, -wx * sh + lz * ch); p.s = 0.14 + Math.random() * 0.2; p.m.scale.setScalar(p.s);
        p.v.set((Math.random() - 0.5) * 3 + wx * 1.6, 1.2 + Math.random() * 2.2 * wet, 1 + Math.random() * 2); p.life = 0.55 + Math.random() * 0.4; p.m.visible = true; p.m.material.opacity = 0.5;
      } });
    }
    for (const p of spray) { if (p.life <= 0) continue; p.life -= dt; p.v.y -= 7 * dt; p.m.position.addScaledVector(p.v, dt); p.m.position.z += sp * dt; p.m.scale.setScalar(p.s * (1 + (0.9 - p.life) * 1.4)); p.m.material.opacity = clamp(p.life, 0, 0.6) * 0.8; if (p.life <= 0 || p.m.position.y < 0.02) { p.life = 0; p.m.visible = false; } }

    // wet-road reflections of lights at night
    const rw = clamp(c.env.rain * 1.2 + c.env.wet * 0.6, 0, 1) * clamp(c.env.night * 1.3 - 0.1, 0, 1);
    let ri = 0;
    if (rw > 0.05) {
      const place = (m, x, z, w, l, col, a) => { m.visible = true; m.position.set(x, 0.055, z); m.scale.set(w, 1, l); m.material.color.setHex(col); m.material.opacity = a; };
      if (c.playing || c.state === 'crash') { const m = refl[ri++]; place(m, c.px, -13, 5.5, 26, 0xfff1cc, 0.22 * rw); }
      const list = []; for (const k of c.cars) if (k.z > -120 && k.z < 12) list.push([k, 0xff2a1a, 0.55]); for (const k of c.oppo) if (k.z > -120 && k.z < 12) list.push([k, 0xffeec0, 0.45]);
      list.sort((a, b) => Math.abs(a[0].z) - Math.abs(b[0].z));
      for (const [k, col, a] of list) {
        if (ri >= refl.length - 1) break; const len = k.mesh.userData.len || 4.5, fade = clamp(1 - Math.abs(k.z) / 120, 0.2, 1);
        place(refl[ri++], k.x - 0.65, k.z + len / 2 + 4.2, 0.75, 9, col, a * rw * fade); if (ri < refl.length) place(refl[ri++], k.x + 0.65, k.z + len / 2 + 4.2, 0.75, 9, col, a * rw * fade);
      }
    }
    for (let i = ri; i < refl.length; i++) refl[i].visible = false;

    // speed lines
    if (cx) {
      const w = cv.clientWidth | 0, h = cv.clientHeight | 0; if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
      cx.clearRect(0, 0, w, h);
      const k = c.playing ? clamp((sp - 36) / (c.max - 36 + 1), 0, 1) : 0;
      if (k > 0.02) {
        const cxp = w / 2, cyp = h * (c.camMode === 2 ? 0.46 : 0.42), R = Math.hypot(w, h) / 2, n = 22 + Math.floor(k * 22), t = performance.now() / 1000;
        cx.lineCap = 'round';
        for (let i = 0; i < n; i++) {
          const a = (i * 2.399963 + Math.floor(t * 9 + i * 1.7) * 0.37) % (Math.PI * 2), ph = (t * (1.6 + (i % 5) * 0.35) + i * 0.173) % 1;
          const r0 = R * (0.38 + 0.5 * ph), r1 = r0 + R * (0.1 + 0.22 * k) * (0.5 + ph);
          cx.strokeStyle = `rgba(255,255,255,${(0.1 + 0.28 * k) * (1 - ph) * 0.9})`; cx.lineWidth = 1 + (i % 3) * 0.8 * (0.6 + k);
          cx.beginPath(); cx.moveTo(cxp + Math.cos(a) * r0, cyp + Math.sin(a) * r0 * 0.8); cx.lineTo(cxp + Math.cos(a) * r1, cyp + Math.sin(a) * r1 * 0.8); cx.stroke();
        }
        const g = cx.createRadialGradient(cxp, cyp, R * 0.45, cxp, cyp, R); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(10,14,22,${0.32 * k})`); cx.fillStyle = g; cx.fillRect(0, 0, w, h);
      }
    }
  }
  return { init, update, clear };
})();
