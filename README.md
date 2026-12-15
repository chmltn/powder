# Powder

Built in two hours at [AI Build Night: Create 3D Games](https://luma.com/nfljizzw) (Madison AI Studio).

An endless, third-person downhill snowboarding proof of concept in the browser: low-poly, flat-shaded, dusk palette.
Plain ES modules and Three.js 0.170 from a CDN (importmap). No build step, no npm.

## Run

```sh
cd powder
python3 -m http.server 5320
# open http://localhost:5320/
```

All paths are relative, so it also works when served under a subpath such as `/powder/`.

## Controls

| Key | Action |
| --- | --- |
| A / D or Left / Right | Carve (the board has a heading and turning bleeds a little speed). In the air: spin |
| W / Up | Tuck: accelerate, higher top speed |
| S / Down | Brake |
| Space | Hold to crouch and charge, release to jump. Holding a charge as you leave a kicker lip pops you higher. In the air: release, then hold to backflip |
| Shift or E (in the air) | Grab the board. Indy by default; hold W for a Nose grab, S for a Tail grab, A/D for a Mute grab. Hold at least 0.2 s; longer = more points. Let go before landing, or it's a "Late" grab worth half |
| R | Restart (new random world) |
| Space or click (crash screen) | Stats reveal one at a time: the first press finishes the current step, a second skips to the end. Once it's all shown, Space rides again. R restarts any time |
| P or Tab (title / crash screen) | Open the Mountain Log: your runs on a mountain, lifetime stats, personal bests, every achievement. Esc closes |

Land with the board roughly upright (flips near a full turn, spins near a multiple of 180) to score and get a speed boost.
Otherwise you crash. Trees and rocks are crashes too (you can jump over rocks).
If you're on the snow below `TUNING.stallSpeed` for `TUNING.stallTime` seconds, the run ends ("Ran out of speed").

## World seed

Every run uses a new random seed, shown in the bottom-right corner. `?seed=1234` in the URL pins it.

## Debugging

`window.game` exposes `player` (live state), `TUNING` (speeds, gravity, turn rate, jump power, trick rewards, camera),
`WORLD` (grade, corridor, chunking), `BIOMES`, `SECTIONS` and `restart(seed?)`.

## Code map

- `src/config.js`: `TUNING`, `WORLD`, `BIOMES` (palette and density) and `SECTIONS` (stretches of the run with density overrides and hand-placed `items`; the hook for scripted teaching segments)
- `src/terrain.js`: analytic `heightAt(x, z)` (grade, noise, rollers, banks, kickers), seeded hashing, recycled chunk meshes
- `src/world.js`: per-chunk spawning of trees, rocks, kickers and orb lines/arcs from config data; collisions and pickups
- `src/player.js`: rider physics, tricks, landing judgement, stall, primitive model
- `src/camera.js`, `src/hud.js`, `src/input.js`, `src/fx.js` (snow spray), `src/scene.js` (sky, fog, lights)
- `src/achievements.js`: 32 achievements, per-run and lifetime stats, personal bests, the last 15 runs; saved in localStorage (`powder.progress.v1`). Unlocks aren't shown mid-run; the HUD reveals them on the paced end-of-run screen, and renders the Mountain Log
- `src/main.js`: loop, state machine (title / riding / crashed), restart
