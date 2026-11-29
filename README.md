# MINI HEAT — a pocket open world (GTA-style, browser)

A small-scale open-world driving/action game that runs in the browser: one compact city
district (~0.9 km²), third-person character, drivable vehicles, roaming pedestrians and
traffic, a 3-star wanted system with police pursuit, a pistol, 3 missions, minimap, HUD
and a full day/night cycle.

**Run it:** `npm install && npm run dev` → open the served URL (dev server on `:5173`).
Production: `npm run build && npm run preview`.

## Controls

| Input | Action |
|---|---|
| `W A S D` | move / drive |
| `Shift` | sprint |
| `Space` | jump (on foot) · handbrake (in car) |
| `E` | enter / exit vehicle (carjacks occupied cars) |
| Mouse | look · hold `RMB` to aim |
| `LMB` | shoot (hold for auto weapons) |
| `1 / 2 / 3` or `Q` | switch weapons (pistol / SMG / shotgun) |
| Mouse wheel | camera zoom |
| `Esc` | pause |
| `P` | toggle performance mode |
| `F3` | debug overlay (fps, draw calls, entity counts) |

## Feature status vs. plan (v1 scope)

| Planned feature | Status |
|---|---|
| Third-person character: walk, run, jump, enter/exit vehicle | ✅ animated skinned character (three.js Soldier.glb), Rapier kinematic character controller |
| 2–3 drivable vehicles, arcade physics | ✅ realistic car model (decimated Ferrari glTF, 356k→52k tris) on all 5 vehicle types, raycast-suspension arcade physics in Rapier |
| Roaming pedestrians + simple traffic | ✅ sidewalk-graph pedestrian AI with panic behaviour, lane-graph traffic with overtaking/honking |
| Wanted level (1–3 stars) + police pursuit | ✅ heat system, cop cars spawn/pursue by road network, officers deploy on foot, busting, evaporation decay |
| Pistol with hit detection | ✅ 3 weapons (pistol/SMG/shotgun), hitscan with tracers, muzzle flash, sparks, damage on peds/cops/vehicles, chain explosions |
| 3 short missions, minimap, HUD | ✅ COURIER / HOT WHEELS / HEAT RUN with timers, beacons, rotating GTA-style minimap, full HUD |
| Day/night cycle | ✅ 8-minute day: moving sun/moon, sky-dome shader, dusk colours, lit windows, streetlights, headlights |
| Real-looking characters (not squares/circles) | ✅ textured, skinned, animated humanoid characters (idle/walk/run, tinted variants) |
| Loading < 15 s | ✅ ~1.9 MB gzipped total (code + Rapier WASM), one 2 MB model |
| Post-processing, mobile support | ❌ deferred (plan's cut list) |

## Headless smoke test

`npm i` includes `@sparticuz/chromium` + `puppeteer-core`. With the dev server running:

```bash
node scripts/smoke-test.mjs
```

boots the game in headless Chromium (SwiftShader WebGL), then verifies: start screen,
W movement, mouse-look, weapon switching, entering a car, driving distance, police
pursuit spawn, and night-time brightness — with zero console errors expected.

## Asset pipeline

```bash
node scripts/build-car.mjs   # ferrari.glb (Draco) -> public/models/car.glb (~52k tris)
```

Decodes the Draco-compressed source model, re-orients it (front=+Z, ground y=0,
length 4.4 m), splits wheels into rotatable pivot nodes, and decimates body groups
with `meshoptimizer` (simplify + sloppy pass). The runtime re-tints the `paint`
material per vehicle and adds emissive lights, police lightbars and taxi signs.

## Architecture (mirrors the plan's module split)

```
src/
  main.ts               boot, fixed 60 Hz sim loop, camera, UI wiring
  core/ctx.ts           shared game context (renderer/physics/world/entities/ai/ui bridge)
  core/physics.ts       Rapier3D (Rust→WASM) world, collision groups, raycast helpers
  core/input.ts         keyboard/mouse, pointer-lock with drag-look fallback
  core/audio.ts         100% synthesized Web Audio (engine, guns, sirens, explosions)
  core/assets.ts        glTF character loading + procedural canvas textures
  world/city.ts         road/lane graph, sidewalk graph, instanced buildings, colliders
  world/sky.ts          day/night cycle, sun/moon, fog, emissive windows & streetlights
  entities/character.ts skinned character view + animation blending
  entities/player.ts    third-person controller (walk/run/jump/aim), enter/exit
  entities/vehicle.ts   procedural car meshes + raycast-suspension vehicle physics
  entities/peds.ts      pedestrian AI (waypoints, panic, deaths)
  entities/traffic.ts   lane-following traffic AI (pure pursuit, avoidance)
  entities/police.ts    wanted/heat system, pursuit AI, foot officers, busting
  entities/combat.ts    pistol hitscan, tracers, sparks, explosions
  missions/missions.ts  mission state machine + waypoint beacons
  ui/hud.ts             DOM overlay HUD
  ui/minimap.ts         rotating canvas minimap
```

Simulation runs at a fixed 60 Hz (accumulator) with per-frame rendering/camera/audio on top.

## Tech-stack notes vs. the original plan

The plan targets **Rust → WASM (wgpu)**. This sandbox has no Rust toolchain (rustup's
download host is unreachable), so the first vertical slice runs on:

- **three.js (WebGL2)** renderer — the plan's WebGL2-fallback path, with instancing,
  shadow maps, ACES tonemapping and a shader sky dome.
- **Rapier3D-compat** — real Rust-compiled **WASM** physics, exactly the plan's physics
  engine (character controller, raycast vehicles, hitscan raycasts).
- TypeScript + Vite; ECS (hecs) intentionally deferred — plain classes keep the slice small.

The module boundaries above were designed to port 1:1 to a Rust/wgpu codebase once
gameplay is validated (Phase 0–2 of the plan). Asset licensing: `public/models/Soldier.glb`
from the three.js repo (MIT); all textures/audio generated procedurally; Rapier is
Apache-2.0.

## Cut list status (from the plan)

Post-processing and mobile controls are intentionally deferred; everything else in the
plan's v1 scope is implemented.
