/* Online backend settings. Leave both empty to run in local demo mode (accounts and leaderboard stay in this browser).
 * To go online, create a free Supabase project, run backend/supabase.sql, then paste your project URL and the
 * public "anon" key here (see backend/SETUP.md). The anon key is meant to be public; the database is locked down by the SQL. */
window.LPH_CONFIG = {
  url: 'https://mqgurxkofckeruzhmlai.supabase.co',   // e.g. 'https://abcdefgh.supabase.co'
  key: 'sb_secret_3bI8-Kmr3y1hh_za-vTpIA_T0GL65u2',   // e.g. 'eyJhbGciOi...' (anon / public key)
};
