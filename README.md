# Low-Poly Highway

A tiny 2D top-down highway driving game with flat-shaded low-poly vehicles. Plain HTML + Canvas + JS: no build step, no dependencies.

## Play locally
Open `index.html` in a browser. Or serve the folder:

```bash
python3 -m http.server 8000   # then open http://localhost:8000
```

## Controls
| Action | Keys | Touch |
|---|---|---|
| Steer | ← → / A D | ◀ ▶ buttons |
| Gas / Brake | ↑ ↓ / W S | ▲ ▼ buttons |
| Pause / Sound | P or Esc / M | |

Squeeze past traffic for **near-miss** bonuses (they chain into combos). Hitting a car ends the run; the barrier only slows you.

## Host it on GitHub Pages (free)
1. Create a new repo on GitHub (e.g. `lowpoly-highway`).
2. Upload everything in this folder (or `git init && git add . && git commit -m "game" && git remote add origin <url> && git push -u origin main`).
3. Repo **Settings → Pages → Build and deployment → Source: Deploy from a branch → `main` / `/ (root)` → Save**.
4. After ~1 minute your game is live at `https://<your-username>.github.io/lowpoly-highway/`.

## Project layout
```
index.html          page + menus
style.css           UI styling
js/models.js        low-poly vehicle models (polygon lists) - edit to change/add vehicles
js/game.js          game loop, traffic AI, drawing, audio, input
assets/models/*.svg exported vehicle models (car, truck, bus, ambulance, police, sheet)
tools/export-svgs.js  regenerates the SVGs:  node tools/export-svgs.js
```

## Tweaking
- Difficulty / feel: constants at the top of `js/game.js` (`MAX_SPEED`, `CRUISE`, `LANES`, traffic `spawnGap`).
- New vehicle: add a `case` in `Models.build()` (polygons in a -1..1 box, front is up), add its size to `SIZE` in `game.js` and `tools/export-svgs.js`, then spawn it in `spawnCar()`.
- Ideas: day/night + headlights, rain, coins/fuel, tunnels and exits like the Simpligon screenshots, a leaderboard, 3D-ish perspective mode with three.js.
