/* Network layer: accounts, cloud save and leaderboard.
 * cloud mode  -> calls the Supabase functions from backend/supabase.sql
 * local mode  -> same API stored in this browser only (used when js/config.js is empty, so the game still works)
 * Every call resolves to an object with ok:true/false (error: 'network' | 'taken' | 'invalid' | 'badcode' | ...); never throws. */
const Net = (() => {
  const cfg = window.LPH_CONFIG || {};
  const cloud = !!(cfg.url && cfg.key);
  const K_SESS = 'lph_account', K_PEND = 'lph_pending', K_DB = 'lph_localdb';
  const jget = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  const jset = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } };
  const CARS = ['car', 'taxi', 'pickup', 'sports', 'police'];
  const NICK_RE = /^[A-Za-z0-9_. -]{3,16}$/;
  const normCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

  // New Supabase keys (sb_publishable_...) are not JWTs: they must go only in the apikey header. Sending one as
  // "Authorization: Bearer" makes every call fail with 401, so the Bearer header is only added for legacy eyJ... keys.
  const KEY = String(cfg.key || '').trim(), URL_ = String(cfg.url || '').trim().replace(/\/+$/, '').replace(/\/rest\/v1$/, '');
  const HEAD = { apikey: KEY, 'Content-Type': 'application/json' };
  if (/^eyJ/.test(KEY)) HEAD.Authorization = 'Bearer ' + KEY;
  let lastErr = '';   // technical detail of the last failure, shown under the error message

  async function rpc(fn, args, keepalive) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 9000);
    try {
      const r = await fetch(URL_ + '/rest/v1/rpc/' + fn, { method: 'POST', keepalive: !!keepalive, signal: ctl.signal, headers: HEAD, body: JSON.stringify(args) });
      const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch (e) { /* not json */ }
      if (!r.ok) {
        const code = j && j.code || '', m = j && (j.message || j.msg || j.error) || txt.slice(0, 120);
        lastErr = 'HTTP ' + r.status + (code ? ' ' + code : '') + (m ? ': ' + m : '');
        console.warn('[Net] ' + fn + ' failed -> ' + lastErr);
        if (r.status === 404 || code === 'PGRST202' || code === '42883') return { ok: false, error: 'nosetup' };
        if (r.status === 401 || r.status === 403) return { ok: false, error: 'badkey' };
        return { ok: false, error: 'server' };
      }
      lastErr = '';
      return j && typeof j === 'object' ? j : { ok: false, error: 'server' };
    } catch (e) { lastErr = String(e && e.message || e); console.warn('[Net] ' + fn + ' network error -> ' + lastErr); return { ok: false, error: 'network' }; }
    finally { clearTimeout(t); }
  }

  // ----- local demo backend (same behaviour as the SQL functions) -----
  const db = () => jget(K_DB, { players: [] });
  function newCode() { const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', b = new Uint8Array(16); crypto.getRandomValues(b); const s = Array.from(b, x => A[x % 32]).join(''); return s.match(/.{4}/g).join('-'); }
  const local = {
    async create_account({ p_nick }) {
      const n = String(p_nick || '').trim(), d = db();
      if (!NICK_RE.test(n) || /  /.test(n)) return { ok: false, error: 'invalid' };
      if (d.players.some(p => p.nick.toLowerCase() === n.toLowerCase())) return { ok: false, error: 'taken' };
      const code = newCode(); d.players.push({ nick: n, code: normCode(code), data: null, bs: 0, bsc: null, bc: 0, bcc: null, t: Date.now() }); jset(K_DB, d); return { ok: true, nick: n, code };
    },
    async login({ p_code }) { const p = db().players.find(x => x.code === normCode(p_code)); return p ? { ok: true, nick: p.nick, data: p.data, best_score: p.bs, best_coins: p.bc } : { ok: false, error: 'badcode' }; },
    async save_profile({ p_code, p_data }) { const d = db(), p = d.players.find(x => x.code === normCode(p_code)); if (!p) return { ok: false, error: 'badcode' }; p.data = p_data; jset(K_DB, d); return { ok: true }; },
    async submit_run({ p_code, p_score, p_coins, p_car, p_secs }) {
      const d = db(), p = d.players.find(x => x.code === normCode(p_code)); if (!p) return { ok: false, error: 'badcode' };
      if (!CARS.includes(p_car) || p_score < 0 || p_coins < 0 || p_secs < 1 || p_score > p_secs * 60 + 300 || p_coins > p_secs * 3 + 10) return { ok: false, error: 'implausible' };
      const ns = p_score > p.bs, nc = p_coins > p.bc; if (ns) { p.bs = p_score; p.bsc = p_car; } if (nc) { p.bc = p_coins; p.bcc = p_car; } jset(K_DB, d);
      return { ok: true, new_score: ns, new_coins: nc, best_score: p.bs, best_coins: p.bc, rank_score: d.players.filter(x => x.bs > p.bs).length + 1, rank_coins: d.players.filter(x => x.bc > p.bc).length + 1 };
    },
    async leaderboard({ p_kind, p_limit }) {
      const k = p_kind === 'coins' ? ['bc', 'bcc'] : ['bs', 'bsc'];
      const rows = db().players.filter(p => p[k[0]] > 0).sort((a, b) => b[k[0]] - a[k[0]] || a.t - b.t).slice(0, p_limit || 50).map((p, i) => ({ rank: i + 1, nick: p.nick, value: p[k[0]], car: p[k[1]] }));
      return { ok: true, rows };
    },
  };
  const call = (fn, args, keepalive) => cloud ? rpc(fn, args, keepalive) : local[fn](args);

  // ----- session (the login code stays in this browser so you don't have to type it every time) -----
  const getSession = () => { const s = jget(K_SESS, null); return s && s.code && s.nick ? s : null; };
  const setSession = s => jset(K_SESS, s);
  const clearSession = () => { try { localStorage.removeItem(K_SESS); } catch (e) { /* ignore */ } };

  // runs that couldn't be sent (offline) are kept and sent next time
  async function flushPending() {
    const s = getSession(); if (!s) return;
    let list = jget(K_PEND, []).filter(r => r.nick === s.nick); const other = jget(K_PEND, []).filter(r => r.nick !== s.nick);
    const left = [];
    for (const r of list) { const res = await call('submit_run', { p_code: s.code, p_score: r.score, p_coins: r.coins, p_car: r.car, p_secs: r.secs }); if (!res.ok && res.error === 'network') left.push(r); }
    jset(K_PEND, other.concat(left.slice(-20)));
  }

  return {
    mode: cloud ? 'cloud' : 'local', get lastError() { return lastErr; }, NICK_RE, normCode, getSession, setSession, clearSession,
    ping: async () => cloud ? (await rpc('leaderboard', { p_kind: 'score', p_limit: 1 })).ok : true,
    createAccount: nick => call('create_account', { p_nick: nick }),
    login: code => call('login', { p_code: code }),
    saveProfile: (code, data, keepalive) => call('save_profile', { p_code: code, p_data: data }, keepalive),
    async submitRun(run) {
      const s = getSession(); if (!s) return { ok: false, error: 'nosession' };
      const res = await call('submit_run', { p_code: s.code, p_score: run.score, p_coins: run.coins, p_car: run.car, p_secs: run.secs });
      if (!res.ok && res.error === 'network') { const l = jget(K_PEND, []); l.push({ nick: s.nick, ...run }); jset(K_PEND, l.slice(-20)); }
      else if (res.ok) flushPending();
      return res;
    },
    flushPending,
    leaderboard: (kind, limit = 50) => call('leaderboard', { p_kind: kind, p_limit: limit }),
  };
})();
