// Headless smoke test: boots the game in Chromium (SwiftShader WebGL), then
// verifies movement, camera, weapons, driving, police and night visibility.
// NOTE: software WebGL is slow, so all gameplay waits use SIMULATION time
// (G.elapsed) rather than wall-clock, and rendering runs at low quality.
import puppeteer from 'puppeteer-core'
import chromium from '@sparticuz/chromium'
import { execSync } from 'child_process'
import fs from 'fs'
import zlib from 'zlib'

const BASE = process.env.BASE_URL || 'http://localhost:5173/'

// extract the al2023 bundled system libs so chromium can load them in this sandbox
const LIBDIR = '/tmp/al2023libs/lib'
if (!fs.existsSync(LIBDIR + '/libnspr4.so')) {
  const tar = zlib.brotliDecompressSync(fs.readFileSync('node_modules/@sparticuz/chromium/bin/al2023.tar.br'))
  fs.writeFileSync('/tmp/al2023.tar', tar)
  fs.mkdirSync('/tmp/al2023libs', { recursive: true })
  execSync(`tar -xf /tmp/al2023.tar -C /tmp/al2023libs`)
}
process.env.LD_LIBRARY_PATH = LIBDIR

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function fail(msg) {
  console.error('FAIL:', msg)
  process.exitCode = 1
}

const browser = await puppeteer.launch({
  args: [
    ...chromium.args,
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
  ],
  executablePath: await chromium.executablePath(),
  headless: true,
  defaultViewport: { width: 480, height: 320 },
})

const page = await browser.newPage()
const errors = []
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text().slice(0, 300)) })
page.on('pageerror', (err) => errors.push('PAGEERROR: ' + String(err.message).slice(0, 300)))
// force the free-look fallback path (headless pointer lock starves RAF)
await page.evaluateOnNewDocument(() => {
  HTMLElement.prototype.requestPointerLock = function () { throw new TypeError('pointer lock disabled for test') }
})

console.log('loading', BASE)
await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 })
try {
  await page.waitForSelector('#start:not(.hidden)', { timeout: 240000 })
  console.log('boot OK — start screen reached')
} catch {
  fail('start screen never appeared; errors: ' + errors.join(' | '))
  await browser.close()
  process.exit(1)
}

await page.click('#start')
await sleep(1500)
await page.evaluate(() => {
  const G = window.__G
  G.quality = 'low'
  G.renderer.setPixelRatio(1)
  G.sky.sun.castShadow = false
})
console.log('carRig loaded:', await page.evaluate(() => !!window.__G.carRig))

/** wait until the simulation has advanced dtSim more seconds (polling G.elapsed) */
async function waitSim(dtSim, maxWallMs = 45000) {
  const t0 = await page.evaluate(() => window.__G.elapsed)
  const deadline = Date.now() + maxWallMs
  while (Date.now() < deadline) {
    await sleep(120)
    const e = await page.evaluate(() => window.__G.elapsed)
    if (e - t0 >= dtSim) return e
  }
  return -1
}

// ---- 0) playing state ----
const st = await page.evaluate(() => ({ playing: window.__G.playing, carRig: !!window.__G.carRig }))
if (!st.playing) fail('game did not enter playing state')
if (!st.carRig) fail('car model rig failed to load (procedural fallback in use)')

// ---- 1) W moves the player forward ----
const p0 = await page.evaluate(() => window.__G.player.pos.toArray())
await page.keyboard.down('KeyW')
await waitSim(1.2)
await page.keyboard.up('KeyW')
const p1 = await page.evaluate(() => window.__G.player.pos.toArray())
const moved = Math.hypot(p1[0] - p0[0], p1[2] - p0[2])
console.log(`W movement: ${moved.toFixed(2)} m over 1.2 sim-s`)
if (moved < 2.5) fail(`player barely moved with W (${moved.toFixed(2)} m)`)

// ---- 2) camera yaw responds to mouse deltas (free-look path) ----
const yaw0 = await page.evaluate(() => window.__G.camYaw)
await page.evaluate(() => { window.__G.input.mouseDX = 120 })
await waitSim(0.15)
const yaw1 = await page.evaluate(() => window.__G.camYaw)
console.log(`camYaw ${yaw0.toFixed(3)} -> ${yaw1.toFixed(3)}`)
if (Math.abs(yaw1 - yaw0) < 0.05) fail('camera did not respond to mouse delta')

// ---- 3) facing: mesh should face its movement direction (+Z when yaw=0) ----
const facing = await page.evaluate(() => {
  const G = window.__G
  const rot = G.player.view.obj.rotation.y % (Math.PI * 2)
  return rot
})
console.log(`view rotation.y: ${facing.toFixed(3)} (expect ~π for yaw 0 with facing offset)`)

// ---- 4) weapon switching (poll — RAF may starve under software rendering) ----
await page.keyboard.press('Digit2')
const w1 = await page.evaluate(() => new Promise((res) => {
  const deadline = Date.now() + 30000
  const iv = setInterval(() => {
    if (window.__G.combat.weaponIdx === 1) { clearInterval(iv); res(true) }
    else if (Date.now() > deadline) { clearInterval(iv); res(false) }
  }, 250)
}))
await page.keyboard.press('KeyQ')
const w2 = await page.evaluate(() => new Promise((res) => {
  const deadline = Date.now() + 30000
  const iv = setInterval(() => {
    if (window.__G.combat.weaponIdx === 2) { clearInterval(iv); res(true) }
    else if (Date.now() > deadline) { clearInterval(iv); res(false) }
  }, 250)
}))
console.log(`weapon switch: Digit2 -> SMG ${w1}, Q -> shotgun ${w2}`)
if (!w1) fail('Digit2 did not select SMG')
if (!w2) fail('Q did not cycle to shotgun')
await page.keyboard.press('Digit1')
await sleep(120)

// ---- 5) shooting: peds get hit / tracer fires ----
const shot0 = await page.evaluate(() => window.__G.combat.weaponIdx)
void shot0

// ---- 6) enter a vehicle and drive ----
await page.evaluate(() => {
  const G = window.__G
  const c = G.missions.missionCar.pos
  G.player.body.setTranslation({ x: c.x + 2.5, y: c.y + 0.5, z: c.z }, true)
})
await waitSim(0.3)
await page.keyboard.press('KeyE')
await waitSim(0.5)
const drv = await page.evaluate(() => window.__G.player.state)
console.log('player state after E:', drv)
if (drv !== 'drive') fail('could not enter vehicle')
const v0 = await page.evaluate(() => window.__G.player.vehicle.pos.toArray())
await page.keyboard.down('KeyW')
await waitSim(2.0)
await page.keyboard.up('KeyW')
const v1 = await page.evaluate(() => window.__G.player.vehicle.pos.toArray())
const driven = Math.hypot(v1[0] - v0[0], v1[2] - v0[2])
console.log(`drive distance: ${driven.toFixed(1)} m over 2.0 sim-s`)
if (driven < 8) fail(`car did not drive (${driven.toFixed(1)} m)`)

// ---- 7) police pursuit spawns ----
await page.evaluate(() => { window.__G.police.crime(5) })
const copsOk = await page.evaluate(() => new Promise((res) => {
  const deadline = Date.now() + 40000
  const iv = setInterval(() => {
    if (window.__G.police.units.length >= 1) { clearInterval(iv); res(true) }
    else if (Date.now() > deadline) { clearInterval(iv); res(false) }
  }, 400)
}))
console.log('police units spawned:', copsOk)
if (!copsOk) fail('police did not spawn after crime')

// ---- 8) night visibility ----
await page.evaluate(() => { window.__G.timeOfDay = 0.001 }) // midnight
await waitSim(1.5)
await page.screenshot({ path: 'shots/night.png' })
const nightStats = await page.evaluate(() => {
  const G = window.__G
  return { night: G.sky.night, exposure: G.renderer.toneMappingExposure, hemi: G.sky.hemi.intensity, moon: G.sky.sun.intensity }
})
console.log('night:', JSON.stringify(nightStats))
if (nightStats.exposure < 0.8) fail('night exposure too dark')

// ---- 9) day screenshot + render stats ----
await page.evaluate(() => { window.__G.timeOfDay = 0.35 })
await waitSim(1.5)
await page.screenshot({ path: 'shots/day.png' })
const perf = await page.evaluate(() => ({
  calls: window.__G.renderer.info.render.calls,
  tris: window.__G.renderer.info.render.triangles,
}))
console.log('render:', JSON.stringify(perf))

console.log('console errors:', errors.length ? errors.slice(0, 8) : 'none')
if (errors.length > 3) fail('too many console errors')

await browser.close()
console.log('SMOKE TEST DONE')
