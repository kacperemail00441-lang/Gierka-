/* Account UI: loading screen, sign-up / login with an auto-generated code, cloud save, run submission and the leaderboard screen.
 * game.js hands over a small api via Account.init(). */
const Account = (() => {
  const $ = id => document.getElementById(id);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let api = null, user = null, guest = false, pushT = null, lastPushed = '', boardKind = 'score', busy = false;
  const MSG = {
    taken: 'That nickname is already taken.', invalid: 'Use 3-16 characters: letters, numbers, spaces and _ . -',
    network: "Can't reach the server. Check your connection and try again.", server: 'The server had a problem. Try again in a moment.',
    badcode: "That code wasn't found. Check it and try again.",
    nosetup: 'The server database is not set up yet (run backend/supabase.sql in Supabase).',
    badkey: 'The server rejected the game key (check url and key in js/config.js).',
  };
  const errText = e => (MSG[e] || MSG.server) + (Net.lastError && e !== 'invalid' && e !== 'taken' && e !== 'badcode' ? ' [' + Net.lastError + ']' : '');

  // ---------- loading screen ----------
  function prog(f, msg) { $('lFill').style.width = Math.round(f * 100) + '%'; if (msg) $('lMsg').textContent = msg; }
  function hideLoading() { const l = $('loading'); l.classList.add('done'); setTimeout(() => l.classList.add('hidden'), 600); }

  async function boot() {
    const t0 = performance.now();
    prog(0.3, 'Building the road...'); await sleep(250);
    prog(0.55, Net.mode === 'cloud' ? 'Connecting to the server...' : 'Starting...');
    const online = await Net.ping();
    let target = 'menu';
    const sess = Net.getSession();
    if (sess) {
      prog(0.8, 'Signing in as ' + sess.nick + '...');
      const r = await Net.login(sess.code);
      if (r.ok) { user = { nick: r.nick, code: sess.code, online: true }; applyLogin(r, true); }
      else if (r.error === 'network') user = { nick: sess.nick, code: sess.code, online: false };     // offline: keep playing, sync later
      else { Net.clearSession(); target = 'account'; }
    } else target = 'account';
    prog(1, 'Ready!'); const wait = 1300 - (performance.now() - t0); if (wait > 0) await sleep(wait);
    renderAcct(); hideLoading();
    if (target === 'account') openAccount(online); else { api.show('menu'); if (user) Net.flushPending(); }
  }

  // ---------- account chip on the menu ----------
  function renderAcct() {
    const a = $('acct'); a.textContent = '';
    if (user) {
      const w = document.createElement('span'); w.className = 'who'; w.textContent = '\u{1F464} ' + user.nick + (user.online ? '' : ' (offline)'); a.appendChild(w);
      const b = document.createElement('button'); b.className = 'mini'; b.textContent = 'Log out'; b.onclick = logout; a.appendChild(b);
    } else {
      const b = document.createElement('button'); b.className = 'mini on'; b.textContent = 'Log in / Sign up'; b.onclick = () => openAccount(true); a.appendChild(b);
    }
    document.querySelectorAll('.needsAcct').forEach(e => e.classList.toggle('hidden', !!user));
  }

  // ---------- account screen ----------
  function setTab(t) {
    $('tNew').classList.toggle('on', t === 'new'); $('tCode').classList.toggle('on', t === 'code');
    $('paneNew').classList.toggle('hidden', t !== 'new'); $('paneCode').classList.toggle('hidden', t !== 'code');
    $('aErr').textContent = ''; $('aErr2').textContent = ''; setTimeout(() => $(t === 'new' ? 'aNick' : 'aCode').focus(), 50);
  }
  function openAccount(online = true) {
    api.show('account'); setTab('new'); $('aNick').value = ''; $('aCode').value = '';
    $('aNet').textContent = Net.mode === 'local' ? 'Demo mode: no online server is set up yet, so accounts and the leaderboard only exist in this browser.' : (online ? '' : "Can't reach the server right now." + (Net.lastError ? ' [' + Net.lastError + ']' : ''));
  }
  async function create() {
    if (busy) return; const nick = $('aNick').value.trim().replace(/\s+/g, ' '), err = $('aErr');
    if (!Net.NICK_RE.test(nick)) { err.textContent = MSG.invalid; return; }
    busy = true; $('aCreate').disabled = true; err.textContent = 'Creating...';
    const r = await Net.createAccount(nick); busy = false; $('aCreate').disabled = false;
    if (!r.ok) { err.textContent = errText(r.error); return; }
    err.textContent = ''; Net.setSession({ nick: r.nick, code: r.code }); user = { nick: r.nick, code: r.code, online: true }; guest = false;
    await Net.saveProfile(r.code, api.getProfile()); lastPushed = JSON.stringify(api.getProfile());      // a brand new account keeps the progress you already have
    $('cNick').textContent = r.nick; $('cCode').textContent = r.code; $('cOk').checked = false; $('cGo').disabled = true; api.show('codeBox');
  }
  async function loginWithCode() {
    if (busy) return; const code = Net.normCode($('aCode').value), err = $('aErr2');
    if (code.length !== 16) { err.textContent = 'The code has 16 characters (XXXX-XXXX-XXXX-XXXX).'; return; }
    busy = true; $('aLogin').disabled = true; err.textContent = 'Logging in...';
    const r = await Net.login(code); busy = false; $('aLogin').disabled = false;
    if (!r.ok) { err.textContent = errText(r.error); return; }
    const pretty = code.match(/.{4}/g).join('-'); Net.setSession({ nick: r.nick, code: pretty }); user = { nick: r.nick, code: pretty, online: true }; guest = false;
    applyLogin(r, false); renderAcct(); api.show('menu');
  }
  function applyLogin(r, quiet) {
    if (r.data) { api.applyProfile(r.data, r.best_score); lastPushed = JSON.stringify(api.getProfile()); }
    else { api.applyProfile(null, r.best_score); push(true); }
    user.bs = r.best_score; user.bc = r.best_coins;
  }
  async function logout() {
    if (!confirm('Log out of ' + user.nick + '? Your progress is saved online. You will need your code to log back in.')) return;
    await flush(); Net.clearSession(); user = null; api.resetProgress(); renderAcct(); openAccount(true);
  }

  // ---------- cloud save ----------
  function dirty() { if (!user || !user.online) return; clearTimeout(pushT); pushT = setTimeout(() => flush(), 2500); }
  async function flush(keepalive) {
    if (!user) return; clearTimeout(pushT); const d = api.getProfile(), s = JSON.stringify(d); if (s === lastPushed) return;
    const r = await Net.saveProfile(user.code, d, keepalive); if (r.ok) { lastPushed = s; user.online = true; }
    else if (r.error === 'network') user.online = false;
  }
  const push = () => { lastPushed = ''; return flush(); };
  addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(true); });
  addEventListener('pagehide', () => flush(true));

  // ---------- runs ----------
  async function reportRun(run) {
    const el = $('oNet'); el.className = 'oNet';
    if (!user) { el.textContent = 'Log in to put your scores on the leaderboard.'; return; }
    el.textContent = 'Saving your score...';
    const r = await Net.submitRun(run);
    if (r.ok) {
      user.bs = r.best_score; user.bc = r.best_coins; user.rs = r.rank_score; user.rc = r.rank_coins;
      el.textContent = (r.new_score ? '★ New personal best! ' : '') + 'Score board: #' + r.rank_score + '  ·  Coins board: #' + r.rank_coins + (r.new_coins && !r.new_score ? '  ★ coin record!' : '');
      el.classList.toggle('good', r.new_score || r.new_coins);
    } else el.textContent = r.error === 'network' ? "Offline - your score will be uploaded when you're back online." : r.error === 'implausible' ? 'This run could not be verified, so it was not added.' : 'Could not save your score.';
  }

  // ---------- leaderboard ----------
  async function openBoard(kind) {
    if (kind) boardKind = kind; api.show('board');
    $('bTabScore').classList.toggle('on', boardKind === 'score'); $('bTabCoins').classList.toggle('on', boardKind === 'coins');
    const box = $('bRows'); box.textContent = ''; const msg = t => { const p = document.createElement('p'); p.className = 'hint c'; p.textContent = t; box.appendChild(p); };
    $('bHead').textContent = boardKind === 'score' ? 'Best score' : 'Most coins in one run';
    $('bMode').textContent = Net.mode === 'local' ? 'Demo mode: only players on this browser appear here.' : '';
    msg('Loading...');
    const my = ++reqId, r = await Net.leaderboard(boardKind, 50); if (my !== reqId) return; box.textContent = '';
    if (!r.ok) { msg(errText(r.error)); return; }
    if (!r.rows.length) { msg('No scores yet - be the first!'); return; }
    r.rows.forEach(row => {
      const d = document.createElement('div'), me = user && user.nick.toLowerCase() === String(row.nick).toLowerCase(); d.className = 'row' + (me ? ' me' : '');
      const cell = (cls, txt) => { const s = document.createElement('span'); s.className = cls; s.textContent = txt; d.appendChild(s); return s; };
      cell('rk', row.rank <= 3 ? ['\u{1F947}', '\u{1F948}', '\u{1F949}'][row.rank - 1] : '#' + row.rank);
      cell('nm', row.nick + (me ? '  (you)' : '')); cell('car', api.carName(row.car)); cell('val', Number(row.value).toLocaleString());
      box.appendChild(d);
    });
    if (user && user.rs && !r.rows.some(x => String(x.nick).toLowerCase() === user.nick.toLowerCase())) {
      const p = document.createElement('p'); p.className = 'hint c'; const rk = boardKind === 'score' ? user.rs : user.rc, v = boardKind === 'score' ? user.bs : user.bc;
      p.textContent = 'You: #' + rk + ' with ' + Number(v).toLocaleString(); box.appendChild(p);
    }
  }
  let reqId = 0;

  // ---------- wiring ----------
  function init(a) {
    api = a;
    $('tNew').onclick = () => setTab('new'); $('tCode').onclick = () => setTab('code');
    $('aCreate').onclick = create; $('aLogin').onclick = loginWithCode;
    $('aGuest').onclick = () => { guest = true; renderAcct(); api.show('menu'); };
    $('aNick').addEventListener('keydown', e => { if (e.key === 'Enter') create(); });
    $('aCode').addEventListener('keydown', e => { if (e.key === 'Enter') loginWithCode(); });
    $('aCode').addEventListener('input', () => { const n = Net.normCode($('aCode').value).slice(0, 16); $('aCode').value = (n.match(/.{1,4}/g) || []).join('-'); });
    $('cOk').onchange = () => { $('cGo').disabled = !$('cOk').checked; };
    $('cGo').onclick = () => { renderAcct(); api.show('menu'); api.refresh(); };
    $('cCopy').onclick = async () => { const t = $('cCode').textContent; try { await navigator.clipboard.writeText(t); $('cCopy').textContent = 'Copied!'; } catch (e) { const r = document.createRange(); r.selectNodeContents($('cCode')); const s = getSelection(); s.removeAllRanges(); s.addRange(r); $('cCopy').textContent = 'Press Ctrl+C'; } setTimeout(() => { $('cCopy').textContent = 'Copy code'; }, 2000); };
    $('cSave').onclick = () => {
      const txt = 'Low-Poly Highway 3D\nNickname: ' + $('cNick').textContent + '\nLogin code: ' + $('cCode').textContent + '\nKeep this code private - anyone with it can log in as you.\n';
      const a2 = document.createElement('a'); a2.href = URL.createObjectURL(new Blob([txt], { type: 'text/plain' })); a2.download = 'lowpoly-highway-login-code.txt'; a2.click(); setTimeout(() => URL.revokeObjectURL(a2.href), 2000);
    };
    $('bTabScore').onclick = () => openBoard('score'); $('bTabCoins').onclick = () => openBoard('coins'); $('bRefresh').onclick = () => openBoard();
    renderAcct();
  }
  return { init, boot, prog, dirty, flush, reportRun, openBoard, get user() { return user; }, get loggedIn() { return !!user; } };
})();
