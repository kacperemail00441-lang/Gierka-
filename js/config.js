/* Online backend settings. Leave both empty to run in local demo mode (accounts and leaderboard stay in this browser).
 * To go online, create a free Supabase project, run backend/supabase.sql, then paste your project URL and the
 * public "anon" key here (see backend/SETUP.md). The anon key is meant to be public; the database is locked down by the SQL. */
window.LPH_CONFIG = {
  url: '',   // e.g. 'https://abcdefgh.supabase.co'
  key: '',   // e.g. 'eyJhbGciOi...' (anon / public key)
};
