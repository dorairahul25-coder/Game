import * as THREE from 'three'
import RAPIER from '@dimforge/rapier3d-compat'
import { G } from '../core/ctx'
import { CharacterView } from './character'
import { GROUPS, colliderMap, raycast } from '../core/physics'
import { clamp, damp, dampAngle, yawFromDir } from '../core/util'
import { nearestVehicle, Vehicle } from './vehicle'
import type { SoldierRig } from '../core/assets'

export class Player {
  view: CharacterView
  body: RAPIER.RigidBody
  collider: RAPIER.Collider
  private cc: RAPIER.KinematicCharacterController
  hp = 100
  alive = true
  state: 'foot' | 'drive' = 'foot'
  vehicle: Vehicle | null = null
  private vy = 0
  private grounded = false
  private speed = 0
  private yaw = 0
  aiming = false
  lastDamageT = -99
  private respawnT = 0
  private nextRespawn: 'hospital' | 'police' = 'hospital'

  get speedNow(): number { return this.speed }

  constructor(rig: SoldierRig) {
    this.view = new CharacterView(rig, 0xd8dde3, G.scene, true)
    const spawn = G.city.spawnPos
    this.body = G.phys.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, 1.05, spawn.z),
    )
    this.collider = G.phys.createCollider(
      RAPIER.ColliderDesc.capsule(0.5, 0.4).setCollisionGroups(GROUPS.player),
      this.body,
    )
    colliderMap.set(this.collider.handle, { kind: 'player' })
    this.cc = G.phys.createCharacterController(0.06)
    this.cc.enableAutostep(0.45, 0.3, true)
    this.cc.enableSnapToGround(0.5)
    this.cc.setApplyImpulsesToDynamicBodies(false)
    this.view.obj.position.set(spawn.x, spawn.y - 0.9, spawn.z)
  }

  get pos(): THREE.Vector3 {
    const t = this.body.translation()
    return new THREE.Vector3(t.x, t.y, t.z)
  }

  /** muzzle for bullet visuals */
  muzzleWorld(out: THREE.Vector3): THREE.Vector3 {
    const p = this.pos
    const rx = Math.cos(this.yaw) * 0.3
    const rz = -Math.sin(this.yaw) * 0.3
    return out.set(p.x + rx, p.y + 0.45, p.z + rz)
  }

  update(h: number) {
    const input = G.input
    if (!this.alive) {
      this.respawnT -= h
      if (this.respawnT <= 0) this.respawn()
      return
    }
    if (this.state === 'drive') {
      const v = this.vehicle!
      if (input.pressed('KeyE')) { this.exitVehicle(); return }
      v.inAcc = input.down('KeyW') ? 1 : 0
      v.inBrake = input.down('KeyS') ? 1 : 0
      v.inSteer = (input.down('KeyA') ? 1 : 0) - (input.down('KeyD') ? 1 : 0)
      v.inHand = input.down('Space')
      const p = v.pos
      this.body.setNextKinematicTranslation({ x: p.x, y: p.y + 0.4, z: p.z })
      // run over pedestrians is handled by peds
      return
    }

    if (input.pressed('KeyE')) this.tryEnterVehicle()

    // camera-relative movement
    const cy = G.camYaw
    const fx = -Math.sin(cy), fz = -Math.cos(cy)
    const rx = Math.cos(cy), rz = -Math.sin(cy)
    const mf = (input.down('KeyW') ? 1 : 0) - (input.down('KeyS') ? 1 : 0)
    const ms = (input.down('KeyD') ? 1 : 0) - (input.down('KeyA') ? 1 : 0)
    let dx = fx * mf + rx * ms
    let dz = fz * mf + rz * ms
    const len = Math.hypot(dx, dz)
    if (len > 0.001) { dx /= len; dz /= len }
    this.aiming = input.rmb
    const target = len > 0.001
      ? this.aiming ? 2.6 : input.down('ShiftLeft') || input.down('ShiftRight') ? 7 : 3.4
      : 0
    this.speed = damp(this.speed, target, 10, h)

    // jump / gravity
    if (this.grounded && input.pressed('Space')) this.vy = 6.4
    this.vy = Math.max(this.vy - 18 * h, -35)

    const move = { x: dx * this.speed * h, y: this.vy * h, z: dz * this.speed * h }
    this.cc.computeColliderMovement(this.collider, move)
    const mv = this.cc.computedMovement()
    const p = this.body.translation()
    this.body.setNextKinematicTranslation({ x: p.x + mv.x, y: p.y + mv.y, z: p.z + mv.z })
    this.grounded = this.cc.computedGrounded()
    if (this.grounded && this.vy < 0) this.vy = -0.8

    // sync view
    const np = this.body.translation()
    this.view.obj.position.set(np.x, np.y - 0.9, np.z)
    if (len > 0.001) {
      this.yaw = dampAngle(this.yaw, yawFromDir(dx, dz), 12, h)
    }
    this.view.setYaw(this.yaw)
    this.view.setSpeed(this.speed)

    // hit by cars
    for (const v of Vehicle.all) {
      if (Math.abs(v.fwdSpeed) < 7 || v.wrecked) continue
      const vp = v.pos
      const dxp = np.x - vp.x, dzp = np.z - vp.z
      if (dxp * dxp + dzp * dzp < 2.6) {
        this.damage(38)
        this.vy = 4
        G.audio.crash(0.5)
      }
    }

    // slow health regen
    if (G.elapsed - this.lastDamageT > 8 && this.hp < 100) {
      this.hp = Math.min(100, this.hp + 2.5 * h)
    }
    G.hud.setHealth(this.hp)
  }

  tryEnterVehicle() {
    const p = this.pos
    const v = nearestVehicle(p, 3.8, (cand) => cand.driver !== 'cop')
    if (!v) return
    if (v.driver === 'traffic') {
      G.traffic.driverFlees(v)
      G.police.crime(1.0, p)
      G.hud.notify('Carjacking!', 'bad')
    }
    if (v.driver === 'player') return
    this.state = 'drive'
    this.vehicle = v
    v.enterAsPlayer()
    this.view.obj.visible = false
    this.collider.setEnabled(false)
    this.view.setSpeed(0)
    G.hud.hint('E — exit vehicle · Space — handbrake')
  }

  exitVehicle() {
    const v = this.vehicle
    if (!v) return
    const carPos = v.pos
    const yaw = v.yaw
    // try left, right, then behind
    const cands: Array<[number, number]> = [
      [Math.cos(yaw), -Math.sin(yaw)],
      [-Math.cos(yaw), Math.sin(yaw)],
      [-Math.sin(yaw), -Math.cos(yaw)],
    ]
    let exit = new THREE.Vector3(carPos.x + cands[0][0] * 1.9, 1.2, carPos.z + cands[0][1] * 1.9)
    for (const [ex, ez] of cands) {
      const px = carPos.x + ex * 1.9
      const pz = carPos.z + ez * 1.9
      const hit = raycast(G.phys, new THREE.Vector3(px, carPos.y + 1.2, pz), new THREE.Vector3(0, -1, 0), 3.5, { excludeBody: v.body })
      if (hit) { exit = new THREE.Vector3(px, hit.point.y + 1.05, pz); break }
    }
    this.body.setTranslation({ x: exit.x, y: exit.y, z: exit.z }, true)
    this.vy = 0
    this.state = 'foot'
    this.vehicle = null
    v.exitAsPlayer()
    v.inAcc = v.inBrake = v.inSteer = 0
    v.inHand = false
    this.view.obj.visible = true
    this.collider.setEnabled(true)
    G.scene.userData.lastVehicle = new THREE.Vector3(exit.x, exit.y, exit.z)
    G.hud.hint('')
  }

  damage(n: number) {
    if (!this.alive) return
    this.hp -= n
    this.lastDamageT = G.elapsed
    G.hud.setHealth(this.hp)
    if (this.hp <= 0) this.die()
  }

  die() {
    if (!this.alive) return
    this.alive = false
    this.respawnT = 3.6
    this.nextRespawn = 'hospital'
    if (this.state === 'drive') this.exitVehicle()
    this.view.die()
    G.hud.showDeath('WASTED', 'you kept the bullets, lost the money')
    G.audio.jingle(false)
    G.missions.fail('You were wasted')
    G.addMoney(-100)
  }

  busted() {
    if (!this.alive) return
    this.alive = false
    this.respawnT = 3.0
    this.nextRespawn = 'police'
    if (this.state === 'drive') this.exitVehicle()
    G.hud.showDeath('BUSTED', 'the police had a word with you')
    G.audio.jingle(false)
    G.missions.fail('You were busted')
    G.addMoney(-150)
  }

  respawn() {
    this.alive = true
    this.hp = 100
    const pos = this.nextRespawn === 'police' ? G.city.policePos : G.city.hospitalPos
    this.body.setTranslation({ x: pos.x, y: 1.1, z: pos.z }, true)
    this.vy = 0
    this.view.obj.visible = true
    this.view.obj.position.set(pos.x, pos.y - 0.9, pos.z)
    this.view.revive()
    this.collider.setEnabled(true)
    G.police.clear()
    G.hud.hideDeath()
    G.hud.setHealth(100)
  }

  clampFall() {
    if (this.body.translation().y < -8) {
      const t = G.city.spawnPos
      this.body.setTranslation({ x: t.x, y: 1.1, z: t.z }, true)
      this.vy = 0
    }
  }

  static clampHud(v: number) { return clamp(v, 0, 100) }
}
