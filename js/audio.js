/* Procedural audio (WebAudio): engine, wind, rain, SFX and a small generative music loop. No audio files needed. */
const Sound = (() => {
  let ctx = null, master, sfxG, musG, engG, eng1, eng2, engF, windG, windF, rainG, rumbleG, pinkBuf, noiseBuf, lastT = 0;
  const vol = { master: 0.8, music: 0.5, sfx: 0.8, engine: true };
  let musicOn = false, nextT = 0, step = 0, timer = null, night = 0;

  function init() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    ctx = new AC();
    master = ctx.createGain(); sfxG = ctx.createGain(); musG = ctx.createGain(); engG = ctx.createGain();
    sfxG.connect(master); musG.connect(master); engG.connect(master); master.connect(ctx.destination);
    const len = ctx.sampleRate * 2; noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    // engine
    eng1 = ctx.createOscillator(); eng2 = ctx.createOscillator(); engF = ctx.createBiquadFilter(); const eg = ctx.createGain();
    eng1.type = 'sawtooth'; eng2.type = 'square'; engF.type = 'lowpass'; engF.frequency.value = 400; eg.gain.value = 0.5;
    eng1.connect(engF); eng2.connect(engF); engF.connect(eg); eg.connect(engG); eng1.start(); eng2.start(); engG.gain.value = 0;
    // wind + rain (looped noise)
    const nz = (type, f) => { const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true; const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.value = f; const g = ctx.createGain(); g.gain.value = 0; s.connect(fl); fl.connect(g); g.connect(sfxG); s.start(); return { g, fl }; };
    const w = nz('bandpass', 500); windG = w.g; windF = w.fl;
    // rain: soft pink-noise bed (not a hiss) + low body + random droplet patter, see update()
    const pl = ctx.sampleRate * 5; pinkBuf = ctx.createBuffer(1, pl, ctx.sampleRate); const pd = pinkBuf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < pl; i++) { const x = Math.random() * 2 - 1; b0 = 0.99886 * b0 + x * 0.0555179; b1 = 0.99332 * b1 + x * 0.0750759; b2 = 0.969 * b2 + x * 0.153852; b3 = 0.8665 * b3 + x * 0.3104856; b4 = 0.55 * b4 + x * 0.5329522; b5 = -0.7616 * b5 - x * 0.016898; pd[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + x * 0.5362) * 0.11; b6 = x * 0.115926; }
    const pk = (type, f, q) => { const s = ctx.createBufferSource(); s.buffer = pinkBuf; s.loop = true; s.loopStart = Math.random() * 2; const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q; const g = ctx.createGain(); g.gain.value = 0; s.connect(fl); fl.connect(g); g.connect(sfxG); s.start(); return g; };
    rainG = pk('bandpass', 1500, 0.35); rumbleG = pk('lowpass', 380, 0.5);
    applyVolumes();
  }
  function applyVolumes() {
    if (!ctx) return;
    master.gain.value = vol.master; sfxG.gain.value = vol.sfx; musG.gain.value = vol.music * 0.5;
  }
  function set(k, v) { vol[k] = v; applyVolumes(); if (k === 'music') { if (v > 0) startMusic(); } }

  function update(speed, active, env, rpm) {
    if (!ctx) return;
    const t = ctx.currentTime;
    const f0 = rpm ? 22 + rpm * 0.027 : 38 + speed * 2.1;
    eng1.frequency.setTargetAtTime(f0, t, 0.05); eng2.frequency.setTargetAtTime(f0 / 2, t, 0.05);
    engF.frequency.setTargetAtTime(rpm ? 220 + rpm * 0.09 : 260 + speed * 9, t, 0.08);
    engG.gain.setTargetAtTime(vol.engine && active ? 0.07 : 0, t, 0.15);
    windG.gain.setTargetAtTime(Math.min(0.25, speed * speed * 0.00009) * (active ? 1 : 0.4), t, 0.2);
    windF.frequency.setTargetAtTime(350 + speed * 12, t, 0.2);
    const rn = env ? env.rain : 0, dts = Math.min(0.2, Math.max(0, t - lastT)); lastT = t;
    rainG.gain.setTargetAtTime(rn * 0.05, t, 0.8); rumbleG.gain.setTargetAtTime(rn * 0.07, t, 0.8);
    if (rn > 0.05 && dts > 0) {   // individual drops pattering on the roof and road
      let n = rn * dts * 55; n = Math.floor(n) + (Math.random() < n % 1 ? 1 : 0);
      for (let i = 0; i < n; i++) noise(0.03 + Math.random() * 0.03, 0.012 + Math.random() * 0.03, 1800 + Math.random() * 3800, 'bandpass');
    }
    night = env ? env.night : 0;
  }

  function tone(freq, dur, type = 'sine', gain = 0.2, when = 0, dest = sfxG, slideTo) {
    if (!ctx) return; const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + when;
    o.type = type; o.frequency.setValueAtTime(freq, t); if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.05);
  }
  function noise(dur, gain, freq = 1200, type = 'lowpass', dest = sfxG) {
    if (!ctx) return; const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(), t = ctx.currentTime;
    s.buffer = noiseBuf; f.type = type; f.frequency.value = freq; g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(dest); s.start(t, Math.random()); s.stop(t + dur);
  }
  // police siren: one oscillator, wailing between two pitches; level 0..1 is how close/loud it is
  let sirO = null, sirG = null;
  function siren(level) {
    if (!ctx) return;
    if (!sirO) { sirO = ctx.createOscillator(); sirG = ctx.createGain(); const f = ctx.createBiquadFilter(); sirO.type = 'sawtooth'; f.type = 'lowpass'; f.frequency.value = 1800; sirG.gain.value = 0; sirO.connect(f); f.connect(sirG); sirG.connect(sfxG); sirO.start(); }
    const t = ctx.currentTime, ph = (t % 1.6) / 1.6, w = ph < 0.5 ? ph * 2 : 2 - ph * 2;
    sirO.frequency.setTargetAtTime(620 + 520 * w, t, 0.03); sirG.gain.setTargetAtTime(level * 0.05, t, 0.15);
  }
  const fx = {
    busted() { tone(880, 0.25, 'square', 0.12); tone(660, 0.25, 'square', 0.12, 0.2); tone(440, 0.5, 'square', 0.12, 0.4); },
    escape() { [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.18, 'triangle', 0.14, i * 0.08)); },
    coin() { tone(988, 0.09, 'square', 0.07); tone(1319, 0.16, 'square', 0.07, 0.07); },
    near() { tone(660, 0.1, 'triangle', 0.12); tone(990, 0.14, 'triangle', 0.1, 0.08); },
    crash() { noise(0.7, 0.9, 900); tone(120, 0.5, 'sawtooth', 0.25, 0, sfxG, 40); },
    click() { tone(520, 0.05, 'square', 0.05); },
    buy() { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.15, 'triangle', 0.12, i * 0.07)); },
    thunder() { noise(2.2, 0.8, 380); noise(1.2, 0.5, 160); },
    skid() { noise(0.16, 0.1, 1600, 'bandpass'); },
    scrape() { noise(0.12, 0.25, 4000, 'highpass'); },
  };

  // ----- music: lo-fi-ish arpeggio over four chords (A minor feel by day -> darker at night) -----
  const mtof = m => 440 * Math.pow(2, (m - 69) / 12);
  const PROG = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];
  function schedule() {
    if (!ctx || !musicOn) return;
    const bpm = 104, stepDur = 60 / bpm / 2;
    while (nextT < ctx.currentTime + 0.4) {
      const bar = Math.floor(step / 8) % 4, ch = PROG[bar], i = step % 8, when = nextT - ctx.currentTime;
      const note = ch[[0, 1, 2, 1, 2, 1, 2, 1][i] % 3] + (i % 4 === 3 ? 12 : 12);
      tone(mtof(note), 0.22, night > 0.5 ? 'sine' : 'triangle', 0.16, when, musG);
      if (i === 0) { tone(mtof(ch[0] - 24), stepDur * 7, 'sine', 0.3, when, musG); ch.forEach(n => tone(mtof(n), stepDur * 7.5, 'triangle', 0.07, when, musG)); }
      if (i === 4) tone(mtof(ch[0] - 24), stepDur * 3, 'sine', 0.22, when, musG);
      if (i % 2 === 0) noise(0.04, 0.05, 7000, 'highpass', musG);
      nextT += stepDur; step++;
    }
  }
  function startMusic() { if (!ctx || musicOn) return; musicOn = true; nextT = ctx.currentTime + 0.1; timer = setInterval(schedule, 120); }
  function stopMusic() { musicOn = false; clearInterval(timer); }

  return { init, set, vol, update, fx, siren, startMusic, stopMusic, get ready() { return !!ctx; } };
})();
