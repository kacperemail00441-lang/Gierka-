# Low-Poly Highway 3D

A 3D low-poly highway driving game that runs in the browser. It uses Three.js, which is bundled in `js/lib/`, so there is no build step and no internet dependency.

## Features
- 3D chase-camera driving on a 4-lane highway with faceted low-poly cars, trucks, buses, police and ambulances
- **Day/night cycle** with sun and moon, stars, sunsets, street lamps and headlights. Cycle length is adjustable, or lock it to day, sunset or night.
- **Weather**: clear, cloudy, rain (with lightning), snow and fog. It changes automatically or you can lock it. Wet and snowy roads reduce grip.
- **First-person cockpit view** with a low-poly interior: steering wheel that turns as you steer, animated arms and hands, working speedometer, tachometer and gear indicator, a centre display (clock and weather), rain-activated wipers, and a gear-change animation where the right hand moves to the shifter. The engine sound follows the revs, so you hear each shift.
- **Realistic traffic lane changes**: cars switch on an amber blinker first, keep going straight for about 2 s, then blend slowly into the new lane. They won't cut in front of you.
- **More realistic driving**: steering ramps in like a real wheel, the car's heading changes at a rate limited by speed and grip (less grip in rain and snow), and the car straightens itself out. A lane change takes about a second of steering instead of a snap. The first-person camera sways and leads into corners.
- **Better rain and snow**: rain falls as fading streaks, with a soft patter instead of a hiss. Puddles with ripples slowly form on the road while it rains and dry out afterwards. In snow, little white drifts build up on the lanes and shoulders and melt away later.
- **A different interior for every car**: a plain sedan cabin (hatchback), a taxi with a fare meter and dash cam, a roomier SUV-style cabin for the pickup (higher seating, tan leather, big dials, grab handles), a sporty cockpit for the GT (low seating, flat-bottom wheel with paddles, shift lights, bonnet vents) and a police cabin with a laptop, siren controller, mic and flashing dash lights.
- **Balanced handling**: quick and agile at cruising speed (a lane change takes about 0.75 s of steering), but increasingly sluggish near top speed. Lift off the gas to manoeuvre through dense traffic.
- **Fairer collisions**: hitboxes match the real car sizes. A light side scrape just pushes you apart, a gentle tap from behind is a bump that matches speeds, and only hard hits crash.
- **Path guide**: a ribbon on the road shows your car's width. It turns amber when something is within about 34 m and red within about 14 m, so you can see whether you fit through a gap. Choose cockpit-only, always or off in settings. Fender ridges on the hood and blind-spot lamps in the mirrors help too.
- **Scenery**: a railway on the left with catenary masts and a low-poly passenger train that passes now and then (either direction, lit up at night), and an opposite carriageway on the right behind a median barrier with oncoming traffic and headlights
- **Accounts and leaderboard**: a loading screen, then pick a unique nickname and get an auto-generated login code (like a password) to log in from any computer or browser. Coins, cars and colours are saved to your account, and there are leaderboards for best score and most coins in a run, showing the car each record was set in. Needs a free Supabase database, see `backend/SETUP.md`. Until it is configured the game runs in a local demo mode.
- **Coins** to pick up (saved in the browser)
- **Garage**: 5 drivable cars with stats, unlocked with coins, with colour choices
- **Main menu**, pause menu, game-over screen, how-to-play
- **Settings**: master, music and SFX volume, engine sound, graphics quality, camera shake, FPS counter, time of day, cycle length, weather, km/h or mph, steering sensitivity, traffic density, reset progress
- Procedural music and sound (WebAudio, no audio files)
- Touch buttons on phones and tablets
- The original 2D top-down version is kept in `classic/`

## Graphics (v3)

- Redesigned low-poly player cars: **Sports GT** (Lamborghini-style wedge), **SUV** (Audi Q5/Q7-style, chrome single-frame grille), **Interceptor** (Charger-style police car with grille, push bar, POLICE decal, light bar), plus refined **Sedan** and **City Taxi**.
- 14 traffic vehicle models: sedan, hatchback, wagon, SUV, pickup truck, van, taxi, sports car, police, ambulance, truck, tanker, container truck and bus.
- Roadside structures: houses, apartment blocks, towers, offices, warehouses, a factory with chimneys, gas stations, billboards, pylons, wind turbines (rotating), silos, water towers and overpass bridges. Building windows light up at night.

## New in v4

- **Police pursuit:** now and then a cop appears behind you (siren, flashing screen edges, HUD gap meter). Keep your lead for 30 s to escape (+600 score, +30 coins); let it catch you and you're busted. In the **Interceptor** you hunt marked speeders instead: stay close behind one for 2.5 s to bust it (+500, +20 coins).
- **Garage:** per-car **Upgrades** (engine, tires, handling - 3 levels each, paid with coins), **Paint** (swatches plus a custom colour picker) and **Wheels** (style and rim colour). Saved locally and in your online profile.
- **Crashes:** slow motion on impact, flying debris and smoke, dented bodywork, then a short **crash replay** (skip with any key or a tap).
- **Effects:** skid marks, tyre spray in the rain, speed lines at high speed, and light reflections on wet roads at night.
- **New truck, tanker, container truck and bus models.**

## Tires and handbrake

Choose **Grip** (stable, the original handling) or **Drift** (loose rear, easy slides) with the Tires switch in the main menu. **Space** is the handbrake: it kicks the tail out and swings the car round, strongest on Drift tires. Touch screens get an HB button.

## Controls
| Action | Keys |
|---|---|
| Steer | ← → or A D |
| Gas / Brake | ↑ ↓ or W S |
| Pause | P or Esc |
| Mute | M |
| Change camera (chase / high / cockpit / hood) | C |

## Run locally
Open `index.html` in a browser, or serve the folder:
```bash
python3 -m http.server 8000   # then open http://localhost:8000
```

## Host on GitHub Pages (free)
1. Create a repo and upload everything in this folder.
2. Settings → Pages → Deploy from a branch → `main` / `(root)` → Save.
3. After about a minute it's live at `https://<you>.github.io/<repo>/`.

## Project layout
```
index.html, style.css     page, menus, HUD
js/vehicles.js            3D low-poly vehicle models (edit or add cars here)
js/cockpit.js             first-person interior, hands, gauges, gear-shift animation
js/world.js               road chunks, terrain, scenery, sky, day/night, weather
js/audio.js               engine, wind, rain, SFX and music
js/game.js                game loop, player, traffic, coins, cameras, UI wiring
js/account.js             loading screen, sign-up / login code, leaderboard screen, cloud save
js/net.js                 server calls (Supabase) with a local demo fallback
js/config.js              your Supabase URL and public key go here
backend/supabase.sql      database tables and functions (run once)
backend/SETUP.md          how to put the game online
js/lib/three.min.js       Three.js r149
classic/                  the original 2D version (open classic/index.html)
assets/models/*.svg       2D vehicle model exports
```

## Online setup
Accounts and the leaderboard need a small free database. Follow `backend/SETUP.md` (about 10 minutes) and fill in `js/config.js`.

## Tweaking
- Car stats and prices: `PLAYER_CARS` in `js/vehicles.js`
- New vehicle: add a builder to `builders` in `js/vehicles.js`
- Weather types and probabilities: `WEATHER` and `pickAuto()` in `js/world.js`
- Difficulty: traffic spawn gaps and speeds in `spawnCar()` in `js/game.js`
