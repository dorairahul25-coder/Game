import * as THREE from 'three'
import { G } from '../core/ctx'
import { raycast, colliderMap } from '../core/physics'
import { makeGlowTexture } from '../core/assets'
import { rand } from '../core/util'
import { Vehicle } from './vehicle'
import type { Ped } from './peds'

interface Tracer { line: THREE.Line; mat: THREE.LineBasicMaterial; life: number }
interface Spark { sprite: THREE.Sprite; mat: THREE.SpriteMaterial; life: number; vel: THREE.Vector3 }

export interface WeaponDef {
  name: string
  dmg: number
  cd: number
  spread: number
  pellets: number
  auto: boolean
  recoil: number
  sound: 'pistol' | 'smg' | 'shotgun'
}

export const WEAPONS: WeaponDef[] = [
  { name: '9MM PISTOL', dmg: 26, cd: 0.26, spread: 0.016, pellets: 1, auto: false, recoil: 0.014, sound: 'pistol' },
  { name: 'SMG', dmg: 12, cd: 0.085, spread: 0.03, pellets: 1, auto: true, recoil: 0.008, sound: 'smg' },
  { name: '12GA SHOTGUN', dmg: 11, cd: 0.85, spread: 0.055, pellets: 7, auto: false, recoil: 0.03, sound: 'shotgun' },
]

export class Combat {
  private tracers: Tracer[] = []
  private sparks: Spark[] = []
  private firePool: Spark[] = []
  private muzzleLight: THREE.PointLight
  private boomLight: THREE.PointLight
  private muzzleT = 0
  private boomT = 0
  private shootCd = 0
  private fireAcc = 0
  weaponIdx = 0
  private sparkTex: THREE.Texture
  private fireTex: THREE.Texture

  constructor() {
    this.sparkTex = makeGlowTexture(255, 235, 190)
    this.fireTex = makeGlowTexture(255, 140, 40)
    this.muzzleLight = new THREE.PointLight(0xffd9a0, 0, 14, 2)
    G.scene.add(this.muzzleLight)
    this.boomLight = new THREE.PointLight(0xffa040, 0, 40, 2)
    G.scene.add(this.boomLight)
    for (let i = 0; i < 14; i++) {
      const mat = new THREE.LineBasicMaterial({ color: 0xffe2a0, transparent: true, opacity: 0 })
      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()])
      const line = new THREE.Line(geo, mat)
      line.frustumCulled = false
      line.visible = false
      G.scene.add(line)
      this.tracers.push({ line, mat, life: 0 })
    }
    for (let i = 0; i < 36; i++) this.sparks.push(this.makeSpark(this.sparkTex))
    for (let i = 0; i < 24; i++) this.firePool.push(this.makeSpark(this.fireTex))
  }

  private makeSpark(tex: THREE.Texture): Spark {
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending })
    const sprite = new THREE.Sprite(mat)
    sprite.visible = false
    G.scene.add(sprite)
    return { sprite, mat, life: 0, vel: new THREE.Vector3() }
  }

  /** weapon switching + shooting (per-frame, real dt) */
  playerTryShoot(dt: number) {
    this.shootCd -= dt
    const player = G.player
    const input = G.input
    if (!G.playing || G.paused || !player.alive || player.state !== 'foot') return

    // switch weapons: 1/2/3 direct, Q cycles (frame edges — sim clears justPressed)
    let switchTo = -1
    if (input.pressedFrame('Digit1')) switchTo = 0
    if (input.pressedFrame('Digit2')) switchTo = 1
    if (input.pressedFrame('Digit3')) switchTo = 2
    if (input.pressedFrame('KeyQ')) switchTo = (this.weaponIdx + 1) % WEAPONS.length
    if (switchTo >= 0 && switchTo !== this.weaponIdx) {
      this.weaponIdx = switchTo
      this.shootCd = 0.24
      G.hud.setWeapon(`${WEAPONS[this.weaponIdx].name} · ∞  [${this.weaponIdx + 1}/${WEAPONS.length}]`)
      G.hud.notify(WEAPONS[this.weaponIdx].name)
      G.audio.hitmarker()
    }

    const w = WEAPONS[this.weaponIdx]
    if (!input.lmb || this.shootCd > 0) return
    if (!w.auto && !input.lmbEdge) return
    this.shootCd = w.cd

    const camDir = new THREE.Vector3()
    G.camera.getWorldDirection(camDir)
    const camOrigin = G.camera.position.clone()
    const aimHit = raycast(G.phys, camOrigin, camDir, 160, { excludeBody: player.body })
    const aimPoint = aimHit ? aimHit.point : camOrigin.clone().addScaledVector(camDir, 160)

    const muzzle = new THREE.Vector3()
    player.muzzleWorld(muzzle)
    const baseDir = aimPoint.sub(muzzle).normalize()
    const spreadMul = (player.aiming ? 0.5 : 1) * (player.speedNow > 4 ? 1.7 : 1)
    for (let p = 0; p < w.pellets; p++) {
      const dir = baseDir.clone()
      const s = w.spread * spreadMul
      dir.x += rand(-s, s)
      dir.y += rand(-s, s) * 0.6
      dir.z += rand(-s, s)
      dir.normalize()
      this.fire(muzzle, dir, w.dmg, true)
    }
    G.camPitch += w.recoil
    this.muzzleT = 0.06
    this.muzzleLight.position.copy(muzzle)
    this.spawnSpark(muzzle, new THREE.Vector3(), 0.5, 0xffe2a0)
    G.audio.gunshot(w.sound)
    G.police.crime(0.12, muzzle)
    G.peds.panicAt(muzzle, 15)
  }

  /** generic bullet */
  fire(origin: THREE.Vector3, dir: THREE.Vector3, dmg: number, byPlayer: boolean) {
    const hit = raycast(G.phys, origin, dir, 150, { excludeBody: G.player.body })
    const end = hit ? hit.point : origin.clone().addScaledVector(dir, 150)
    this.tracer(origin, end)
    if (!hit) return
    const ref = colliderMap.get(hit.collider.handle)
    if (ref) {
      if (ref.kind === 'ped') {
        const ped = ref.obj as Ped
        ped.shoot(dmg, byPlayer)
        this.spawnSpark(hit.point, new THREE.Vector3(0, 1.5, 0), 0.55, 0xc03030)
        if (byPlayer) G.audio.hitmarker()
      } else if (ref.kind === 'vehicle') {
        const v = ref.obj as Vehicle
        v.damage(dmg * 0.7)
        v.body.applyImpulseAtPoint({ x: dir.x * dmg * 14, y: dir.y * dmg * 14, z: dir.z * dmg * 14 }, hit.point, true)
        this.spawnSpark(hit.point, new THREE.Vector3(0, 2, 0), 0.45, 0xffd080)
        if (byPlayer) G.audio.hitmarker()
      } else if (ref.kind === 'player') {
        if (!byPlayer) G.player.damage(dmg)
      } else {
        this.spawnSpark(hit.point, hit.normal.clone().multiplyScalar(2), 0.35, 0xbcbcbc)
      }
    }
  }

  copFire(origin: THREE.Vector3, dir: THREE.Vector3) {
    this.fire(origin, dir, 9, false)
    G.audio.distantShot()
  }

  explosion(pos: THREE.Vector3, source?: Vehicle) {
    void source
    G.audio.boom()
    this.boomT = 0.4
    this.boomLight.position.copy(pos)
    this.boomLight.position.y += 1
    for (let i = 0; i < 10; i++) {
      const p = pos.clone().add(new THREE.Vector3(rand(-1, 1), rand(0.2, 2), rand(-1, 1)))
      this.spawnSpark(p, new THREE.Vector3(rand(-2, 2), rand(2, 6), rand(-2, 2)), rand(0.8, 1.4), 0xff9040, 3.4)
    }
    for (const ped of [...G.peds.list]) {
      if (ped.pos.distanceTo(pos) < 5) ped.die(false)
    }
    const player = G.player
    const pd = player.pos.distanceTo(pos)
    if (pd < 6) player.damage(85 * (1 - pd / 7))
    for (const v of [...Vehicle.all]) {
      if (v.wrecked) continue
      const d = v.pos.distanceTo(pos)
      if (d < 5.5 && v !== source) v.damage(70)
      else if (d < 8) {
        const away = v.pos.clone().sub(pos).normalize().multiplyScalar(v.body.mass() * 0.9)
        v.body.applyImpulse({ x: away.x, y: 0, z: away.z }, true)
      }
    }
  }

  tracer(a: THREE.Vector3, b: THREE.Vector3) {
    const t = this.tracers.find((x) => x.life <= 0) ?? this.tracers[0]
    const pos = t.line.geometry.attributes.position as THREE.BufferAttribute
    pos.setXYZ(0, a.x, a.y, a.z)
    pos.setXYZ(1, b.x, b.y, b.z)
    pos.needsUpdate = true
    t.mat.opacity = 0.85
    t.line.visible = true
    t.life = 0.07
  }

  spawnSpark(p: THREE.Vector3, vel: THREE.Vector3, size: number, color: number, life = 0.25) {
    const s = this.sparks.find((x) => x.life <= 0) ?? this.sparks[0]
    s.sprite.position.copy(p)
    s.sprite.scale.setScalar(size)
    s.mat.color.setHex(color)
    s.mat.opacity = 0.95
    s.sprite.visible = true
    s.life = life
    s.vel.copy(vel)
  }

  private spawnFire(p: THREE.Vector3) {
    const s = this.firePool.find((x) => x.life <= 0) ?? this.firePool[0]
    s.sprite.position.copy(p)
    s.sprite.scale.setScalar(rand(0.7, 1.4))
    s.mat.opacity = 0.85
    s.mat.color.setHex(0xff9040)
    s.sprite.visible = true
    s.life = rand(0.3, 0.6)
    s.vel.set(rand(-0.3, 0.3), rand(2, 3.5), rand(-0.3, 0.3))
  }

  /** per-frame FX updates (real dt) */
  update(dt: number) {
    this.playerTryShoot(dt)
    for (const t of this.tracers) {
      if (t.life > 0) {
        t.life -= dt
        t.mat.opacity = Math.max(0, (t.life / 0.07) * 0.85)
        if (t.life <= 0) t.line.visible = false
      }
    }
    for (const arr of [this.sparks, this.firePool]) {
      for (const s of arr) {
        if (s.life > 0) {
          s.life -= dt
          s.sprite.position.addScaledVector(s.vel, dt)
          s.mat.opacity = Math.max(0, s.life * 2)
          if (s.life <= 0) s.sprite.visible = false
        }
      }
    }
    if (this.muzzleT > 0) {
      this.muzzleT -= dt
      this.muzzleLight.intensity = Math.max(0, this.muzzleT / 0.06) * 55
    } else this.muzzleLight.intensity = 0
    if (this.boomT > 0) {
      this.boomT -= dt
      this.boomLight.intensity = Math.max(0, this.boomT / 0.4) * 320
    } else this.boomLight.intensity = 0
    // burning vehicles emit fire
    this.fireAcc += dt
    if (this.fireAcc > 0.06) {
      this.fireAcc = 0
      for (const v of Vehicle.all) {
        if (v.burning <= 0 || v.wrecked) continue
        const p = v.pos
        this.spawnFire(new THREE.Vector3(p.x + rand(-0.6, 0.6), p.y + rand(0.2, 1), p.z + rand(-1.2, 1.2)))
      }
    }
  }
}
