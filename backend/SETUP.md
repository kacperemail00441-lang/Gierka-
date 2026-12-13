# Going online: accounts + leaderboard (about 10 minutes, free)

GitHub Pages only hosts static files, so the accounts and the leaderboard need a small database. This project uses
[Supabase](https://supabase.com) (free tier, PostgreSQL). The game talks to it with plain `fetch`, so there is no build step.

Until you do this, the game runs in **demo mode**: accounts and the leaderboard work, but only inside one browser.

## Steps
1. Create a free project at supabase.com (pick any region near your players).
2. Open **SQL Editor -> New query**, paste the whole of [`backend/supabase.sql`](supabase.sql) and press **Run**.
3. Open **Project Settings -> API Keys** (or **Data API**) and copy the **Project URL** and the public key:
   either the new **publishable** key (`sb_publishable_...`) or the legacy **anon public** key (`eyJ...`). Both work.
   Never use the **secret** / `service_role` key here.
4. Paste both into [`js/config.js`](../js/config.js):
   ```js
   window.LPH_CONFIG = { url: 'https://xxxx.supabase.co', key: 'eyJ...anon key...' };
   ```
5. Commit and push. GitHub Pages serves the new `config.js` and the game is online.

The anon key is *meant* to be public. It can only call the five functions in the SQL file; the `players` table itself
cannot be read or written directly (row-level security is on and no table access is granted).

## How it works
| Function | What it does |
|---|---|
| `create_account(nick)` | Checks the nickname is free (case-insensitive), generates a random 16-character code on the server, stores only its SHA-256 hash, returns the code once. |
| `login(code)` | Returns the nickname and the cloud save (coins, cars, colours, best score). |
| `save_profile(code, data)` | Cloud save, sent a few seconds after anything changes. |
| `submit_run(code, score, coins, car, seconds)` | Keeps the personal best score and best coins (and the car they were set in) and returns your ranks. |
| `leaderboard('score' or 'coins')` | Top 50: rank, nickname, result, car. |

## Good to know
* **Lost codes can't be recovered** (only the hash is stored). To let someone reset, delete their row in the Table Editor.
* **Cheating:** the game runs in the player's browser, so scores can't be made tamper-proof. `submit_run` rejects impossible
  values (score or coins too high for the run time) and unknown cars, which stops casual edits. To remove a bad entry, delete
  or edit the row in **Table Editor -> players**.
* Nicknames are limited to 3-16 letters, numbers, spaces and `_ . -`. There is no profanity filter, so check the table now and then.
* The free tier pauses projects after a week of no traffic; open the dashboard and press "Restore" if that ever happens.
