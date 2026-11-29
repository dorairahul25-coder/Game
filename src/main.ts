import * as THREE from 'three'
import { G } from './core/ctx'
import { Input } from './core/input'
import { AudioSys } from './core/audio'
import { initPhysics, raycast } from './core/physics'
import { loadSoldier, loadCar } from './core/assets'
import { buildCity } from './world/city'
import { Sky } from './world/sky'
import { Player } from './entities/player'
import { PedManager } from './entities/peds'
import { TrafficManager } from './entities/traffic'
import { PoliceSystem } from './entities/police'
import { Combat } from './entities/combat'
import { Vehicle } from './entities/vehicle'
import { MissionManager } from './missions/missions'
import { Hud } from './ui/hud'
import { Minimap } from './ui/minimap'
import { clamp, damp, dampAngle, dist2d, pick } from './core/util'

const STEP = 1 / 60

function fatal(title: string, detail?: string) {
  const el = document.getElementById('fatal')
  if (!el) return
  el.classList.remove('hidden')
  el.innerHTML = `<h2>${title}</h2><pre>${detail ?? ''}</pre>`
}

function setLoad(frac: number, text: string) {
  const fill = document.getElementById('load-fill')
  const textEl = document.getElementById('load-text')
  if (fill) fill.style.width = `${Math.round(frac * 100)}%`
  if (textEl) textEl.textContent = text
}

window.addEventListener('error', (e) => {
  const el = document.getElementById('fatal')
  if (el && !el.classList.contains('hidden')) return
  fatal('Something broke', `${e.message}\n${e.filename ?? ''}:${e.lineno ?? ''}`)
})

async function boot() {
  const canvas = document.getElementById('game') as HTMLCanvasElement
  if (!canvas.getContext('webgl2')) {
    fatal('WebGL2 required', 'This game needs a browser with WebGL2 support.')
    return
  }
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  renderer.setSize(window.innerWidth, window.innerHeight)
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  renderer.outputColorSpace = THREE.SRGBColorSpace

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.1, 2600)
  camera.position.set(320, 130, 320)
  G.scene = scene
  G.camera = camera
  G.renderer = renderer
  G.camYaw = Math.PI

  G.input = new Input()
  G.input.attach(canvas)
  G.audio = new AudioSys()

  setLoad(0.08, 'building the city…')
  G.phys = await initPhysics()
  G.city = buildCity(scene, G.phys)
  G.sky = new Sky(scene, renderer)

  setLoad(0.3, 'hiring actors…')
  const rig = await loadSoldier((f) => setLoad(0.3 + f * 0.45, 'hiring actors…'))

  setLoad(0.78, 'delivering cars…')
  G.carRig = await loadCar()

  G.player = new Player(rig)
  G.peds = new PedManager(rig)
  G.traffic = new TrafficManager()
  G.traffic.setRig(rig)
  G.police = new PoliceSystem()
  G.police.setRig(rig)
  G.combat = new Combat()
  G.missions = new MissionManager()
  G.hud = new Hud()
  G.minimap = new Minimap()

  // parked cars near the spawn point
  const spawn = G.city.spawnPos
  const spots = [...G.city.parkingSpots]
    .sort((a, b) => dist2d(a.x, a.z, spawn.x, spawn.z) - dist2d(b.x, b.z, spawn.x, spawn.z))
    .slice(0, 18)
  for (const s of spots) {
    new Vehicle(pick(['sedan', 'sedan', 'taxi', 'van', 'sports'] as const), s.x, 1.0, s.z, s.yaw, true)
  }

  setLoad(1, 'ready — click to play')
  document.getElementById('loading')?.classList.add('hidden')
  document.getElementById('start')?.classList.remove('hidden')

  wireUI(canvas, renderer)
  requestAnimationFrame(frame)
}

function begin() {
  if (G.playing) return
  G.playing = true
  G.paused = false
  G.audio.ensure()
  G.hud.notify("Find the yellow beacon — that's the first job", 'good')
  G.hud.setHealth(G.player.hp)
  G.hud.setMoney(G.money)
  G.hud.setWeapon('9MM PISTOL · ∞  [1/3]  (Q to switch)')
  const canvas = document.getElementById('game') as HTMLCanvasElement
  canvas.focus({ preventScroll: true })
  G.input.requestLock()
  document.getElementById('start')?.classList.add('hidden')
  document.getElementById('hud')?.classList.remove('hidden')
}

function pauseGame() {
  if (!G.playing || G.paused) return
  G.paused = true
  G.input.releaseLock()
  document.getElementById('pause')?.classList.remove('hidden')
}

function resumeGame() {
  if (!G.paused) return
  G.paused = false
  G.audio.ensure()
  const canvas = document.getElementById('game') as HTMLCanvasElement
  canvas.focus({ preventScroll: true })
  document.getElementById('pause')?.classList.add('hidden')
  G.input.requestLock()
}

function applyQuality(renderer: THREE.WebGLRenderer) {
  const low = G.quality === 'low'
  renderer.setPixelRatio(low ? 1 : Math.min(window.devicePixelRatio, 2))
  G.sky.sun.castShadow = !low
  const btn = document.getElementById('quality-btn')
  if (btn) btn.textContent = `QUALITY: ${G.quality.toUpperCase()}`
}

function wireUI(canvas: HTMLCanvasElement, renderer: THREE.WebGLRenderer) {
  document.getElementById('start')?.addEventListener('click', begin)
  document.getElementById('resume-btn')?.addEventListener('click', resumeGame)
  const toggleQuality = () => {
    G.quality = G.quality === 'high' ? 'low' : 'high'
    applyQuality(renderer)
  }
  document.getElementById('quality-btn')?.addEventListener('click', toggleQuality)
  canvas.addEventListener('click', () => {
    if (G.playing && !G.paused) G.input.requestLock()
  })
  // keep keyboard focus inside the game canvas (iframe/preview safety)
  document.addEventListener('pointerdown', () => canvas.focus({ preventScroll: true }))
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape' && G.playing) {
      if (G.paused) resumeGame()
      else pauseGame()
    }
    if (e.code === 'KeyP' && G.playing) toggleQuality()
    if (e.code === 'F3') {
      G.debug = !G.debug
      document.getElementById('debug')?.classList.toggle('hidden', !G.debug)
      e.preventDefault()
    }
  })
  document.addEventListener('pointerlockchange', () => {
    // pause when the user Escapes out of an ACTIVE pointer lock only
    if (G.playing && !G.paused && !G.input.locked && G.input.wasLocked && !G.input.suppressPause) {
      G.input.wasLocked = false
      pauseGame()
    }
  })
  window.addEventListener('resize', () => {
    G.camera.aspect = window.innerWidth / window.innerHeight
    G.camera.updateProjectionMatrix()
    renderer.setSize(window.innerWidth, window.innerHeight)
  })
}

// ------------------------------------------------------------------
// simulation (fixed 60 Hz)
// ------------------------------------------------------------------
function sim(h: number) {
  G.elapsed += h
  G.timeOfDay = (G.timeOfDay + h / G.dayLength) % 1
  G.player.update(h)
  G.peds.update(h)
  G.traffic.update(h)
  G.police.update(h)
  Vehicle.updateAll(h, G.sky.night)
  G.missions.update(h)
  G.phys.step()
  G.player.clampFall()
}

// ------------------------------------------------------------------
// camera (per render frame)
// ------------------------------------------------------------------
function updateCamera(dt: number) {
  const input = G.input
  const player = G.player
  const driving = player.state === 'drive' && player.vehicle
  if (driving) {
    const car = player.vehicle!
    G.camYaw = dampAngle(G.camYaw, car.yaw + Math.PI, 2.4, dt)
    G.camYaw -= input.mouseDX * 0.0023
    G.camPitch = clamp(G.camPitch + input.mouseDY * 0.002, -0.2, 1.1)
    G.camPitch = damp(G.camPitch, 0.34, 1.6, dt)
    G.camDist = clamp(G.camDist + input.wheelDelta * 0.004, 3, 12)
  } else {
    G.camYaw -= input.mouseDX * 0.0023
    G.camPitch = clamp(G.camPitch + input.mouseDY * 0.0023, -0.5, 1.25)
    G.camDist = clamp(G.camDist + input.wheelDelta * 0.004, 2.5, 12)
  }
  const dist = driving ? 6.8 + (G.camDist - 5) * 0.8 : player.aiming ? 2.3 : G.camDist
  const cp = Math.cos(G.camPitch)
  const target = driving
    ? new THREE.Vector3(player.vehicle!.pos.x, player.vehicle!.pos.y + 1.5, player.vehicle!.pos.z)
    : new THREE.Vector3(player.pos.x, player.pos.y + 0.6, player.pos.z)
  const off = new THREE.Vector3(Math.sin(G.camYaw) * cp, Math.sin(G.camPitch), Math.cos(G.camYaw) * cp)
  let camDist = dist
  const hit = raycast(G.phys, target, off, dist + 0.5, { excludeBody: player.body })
  if (hit) camDist = Math.max(0.6, hit.t - 0.3)
  const desired = target.clone().addScaledVector(off, camDist)
  G.camera.position.lerp(desired, 1 - Math.exp(-16 * dt))
  G.camera.lookAt(target)
  const fovT = driving ? 74 : player.aiming ? 55 : 68
  if (Math.abs(G.camera.fov - fovT) > 0.2) {
    G.camera.fov = damp(G.camera.fov, fovT, 6, dt)
    G.camera.updateProjectionMatrix()
  }
}

function menuCamera() {
  const t = performance.now() * 0.00006
  G.camera.position.set(Math.sin(t) * 330, 130, Math.cos(t) * 330)
  G.camera.lookAt(0, 20, 0)
}

// ------------------------------------------------------------------
// per-frame extras
// ------------------------------------------------------------------
let last = performance.now()
let acc = 0
let fps = 60
let fpsFrames = 0
let fpsTime = 0
let hudAcc = 0
let mapAcc = 0

function frame(now: number) {
  requestAnimationFrame(frame)
  const dt = Math.min((now - last) / 1000, 0.1)
  last = now
  fpsFrames++
  fpsTime += dt
  if (fpsTime >= 0.5) {
    fps = fpsFrames / fpsTime
    fpsFrames = 0
    fpsTime = 0
  }

  if (G.playing && !G.paused) {
    acc += dt
    let steps = 0
    while (acc >= STEP && steps < 5) {
      sim(STEP)
      acc -= STEP
      steps++
    }
    if (steps > 0) G.input.endSim()
    updateCamera(dt)
  } else {
    G.input.endSim()
    if (!G.playing) menuCamera()
  }
  G.input.captureLook = G.playing && !G.paused

  if (G.playing && G.player) {
    G.combat.update(dt)
    G.player.view.update(dt)
  }
  if (G.sky && G.renderer) {
    const p = G.player.vehicle ? G.player.vehicle!.pos : G.player.pos
    G.sky.update(dt, G.timeOfDay, p, G.scene, G.renderer)
  }

  // engine audio
  const v = G.player?.vehicle
  if (G.playing && G.player.state === 'drive' && v && !v.wrecked && !G.paused) {
    G.audio.setEngine(true, v.engineRpm01, v.inAcc)
  } else {
    G.audio.setEngine(false, 0, 0)
  }

  hudAcc += dt
  if (hudAcc > 0.2 && G.playing) {
    hudAcc = 0
    G.hud.setClock(G.timeOfDay)
    const t = G.missions.target
    if (t) {
      const p = G.player.vehicle ? G.player.vehicle!.pos : G.player.pos
      G.hud.objectiveDist(`▸ ${Math.round(dist2d(p.x, p.z, t.x, t.z))} m`)
    } else {
      G.hud.objectiveDist(null)
    }
  }
  mapAcc += dt
  if (mapAcc > 0.1 && G.playing) {
    mapAcc = 0
    G.minimap.draw()
  }

  if (G.debug) {
    const el = document.getElementById('debug')
    if (el) {
      el.textContent =
        `fps ${fps.toFixed(0)}\n` +
        `calls ${G.renderer.info.render.calls}\n` +
        `tris ${G.renderer.info.render.triangles}\n` +
        `vehicles ${Vehicle.all.length}\n` +
        `peds ${G.peds.list.length}\n` +
        `cops ${G.police.units.length}\n` +
        `heat ${G.police.heat.toFixed(2)}`
    }
  }

  G.renderer.render(G.scene, G.camera)
  // flush per-frame input accumulators after everything consumed them
  G.input.endRender()
}

boot().catch((err) => {
  fatal('Failed to start', String(err?.stack ?? err))
})

// debug/testing hook (harmless in production)
;(window as any).__G = G
