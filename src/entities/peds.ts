import * as THREE from 'three'
import RAPIER from '@dimforge/rapier3d-compat'
import { G } from '../core/ctx'
import { CharacterView } from './character'
import { GROUPS, colliderMap } from '../core/physics'
import { dampAngle, pick, rand, yawFromDir, dist2d } from '../core/util'
import type { SoldierRig } from '../core/assets'
import type { Vehicle } from './vehicle'

const PED_TINTS = [0xcfd8dc, 0xd7ccc8, 0xc5d0c8, 0xd8cfc0, 0xb0bec5, 0xe0d8c8, 0xc8b8d0, 0xb8c8c0]

export class Ped {
  view: CharacterView
  body: RAPIER.RigidBody
  collider: RAPIER.Collider
  private cc: RAPIER.KinematicCharacterController
  node = 0
  prevNode = -1
  state: 'walk' | 'idle' | 'panic' | 'chase' | 'dead' = 'walk'
  hp = 55
  isCop = false
  chaseTarget: THREE.Vector3 | null = null
  private idleT = 0
  panicT = 0
  private panicSrc = new THREE.Vector3()
  private deadT = 0
  private walkSpeed = rand(1.3, 1.9)
  private yaw = rand(0, Math.PI * 2)
  private vy = 0
  private repathT = 0

  constructor(rig: SoldierRig, tint: number, x: number, z: number, scene: THREE.Scene, withGun = false) {
    this.view = new CharacterView(rig, tint, scene, withGun)
    this.body = G.phys.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, 1.0, z),
    )
    this.collider = G.phys.createCollider(
      RAPIER.ColliderDesc.capsule(0.45, 0.32).setCollisionGroups(GROUPS.ped),
      this.body,
    )
    colliderMap.set(this.collider.handle, { kind: 'ped', obj: this, isCop: withGun })
    this.cc = G.phys.createCharacterController(0.06)
    this.cc.enableAutostep(0.4, 0.25, true)
    this.cc.enableSnapToGround(0.5)
    this.view.obj.position.set(x, 0.12, z)
  }

  get pos(): THREE.Vector3 {
    const t = this.body.translation()
    return new THREE.Vector3(t.x, t.y, t.z)
  }

  update(h: number) {
    if (this.state === 'dead') {
      this.deadT += h
      this.view.update(h)
      return
    }
    let dx = 0, dz = 0
    let speed = 0
    if (this.state === 'idle') {
      this.idleT -= h
      if (this.idleT <= 0) this.state = 'walk'
    } else if (this.state === 'panic') {
      this.panicT -= h
      if (this.panicT <= 0) { this.state = 'walk' } else {
        const p = this.pos
        dx = p.x - this.panicSrc.x
        dz = p.z - this.panicSrc.z
        const l = Math.hypot(dx, dz) || 1
        dx /= l; dz /= l
        speed = 4.8
        this.repathT -= h
        if (this.repathT <= 0) {
          this.repathT = 0.5
          // slight jitter so crowds scatter naturally
          dx += rand(-0.4, 0.4)
          dz += rand(-0.4, 0.4)
        }
      }
    } else if (this.state === 'chase') {
      if (!this.chaseTarget) { this.state = 'walk' } else {
        const p = this.pos
        dx = this.chaseTarget.x - p.x
        dz = this.chaseTarget.z - p.z
        const l = Math.hypot(dx, dz) || 1
        dx /= l; dz /= l
        speed = 5.2
      }
    }
    if (this.state === 'walk') {
      const target = G.city.swNodes[this.node]
      const p = this.pos
      dx = target.x - p.x
      dz = target.z - p.z
      const l = Math.hypot(dx, dz)
      if (l < 1.3) {
        // arrived: pick next sidewalk node
        const adj = G.city.swAdj[this.node]
        const choices = adj.filter((n) => n !== this.prevNode)
        const next = choices.length ? pick(choices) : this.prevNode
        this.prevNode = this.node
        this.node = next
        if (Math.random() < 0.12) { this.state = 'idle'; this.idleT = rand(2, 5) }
      } else {
        dx /= l; dz /= l
        speed = this.walkSpeed
      }
    }

    // physics movement (with gravity so they stay grounded)
    if (this.groundedHack && this.vy < 0) this.vy = -0.5
    this.vy = Math.max(this.vy - 16 * h, -20)
    const move = { x: dx * speed * h, y: this.vy * h, z: dz * speed * h }
    this.cc.computeColliderMovement(this.collider, move)
    const mv = this.cc.computedMovement()
    const t = this.body.translation()
    this.body.setNextKinematicTranslation({ x: t.x + mv.x, y: t.y + mv.y, z: t.z + mv.z })
    this.groundedHack = this.cc.computedGrounded()

    const np = this.body.translation()
    this.view.obj.position.set(np.x, np.y - 0.77, np.z)
    if (speed > 0.1) {
      this.yaw = dampAngle(this.yaw, yawFromDir(dx, dz), 8, h)
      this.view.setYaw(this.yaw)
    }
    this.view.setSpeed(speed)
  }

  private groundedHack = false

  panic(src: THREE.Vector3) {
    if (this.state === 'dead') return
    this.state = 'panic'
    this.panicT = rand(3.5, 6)
    this.panicSrc.copy(src)
    this.repathT = 0
  }

  shoot(dmg: number, byPlayer: boolean): boolean {
    if (this.state === 'dead') return false
    this.hp -= dmg
    if (this.hp <= 0) {
      this.die(byPlayer)
      return true
    }
    this.panic(this.pos)
    return false
  }

  hitByCar(v: Vehicle) {
    if (this.state === 'dead') return
    this.die(v.driver === 'player')
  }

  die(byPlayer: boolean) {
    if (this.state === 'dead') return
    this.state = 'dead'
    this.deadT = 0
    this.collider.setEnabled(false)
    this.view.die()
    if (byPlayer) G.police.crime(this.isCop ? 2.0 : 1.2, this.pos)
    G.peds.panicAt(this.pos, 16)
  }

  destroy() {
    colliderMap.delete(this.collider.handle)
    G.phys.removeCharacterController(this.cc)
    G.phys.removeRigidBody(this.body)
    this.view.dispose(G.scene)
  }

  canDespawn(playerPos: THREE.Vector3): boolean {
    const p = this.pos
    const d = dist2d(p.x, p.z, playerPos.x, playerPos.z)
    if (this.state === 'dead') return d > 45 || this.deadT > 20
    return d > 210
  }
}

export class PedManager {
  list: Ped[] = []
  private rig: SoldierRig
  private cap = 22

  constructor(rig: SoldierRig) {
    this.rig = rig
  }

  update(h: number) {
    const playerPos = G.player.pos
    for (const p of [...this.list]) {
      if (p.canDespawn(playerPos)) {
        p.destroy()
        const i = this.list.indexOf(p)
        if (i >= 0) this.list.splice(i, 1)
        continue
      }
      p.update(h)
    }
    // top-up spawns
    if (G.quality === 'low') this.cap = 12
    while (this.list.length < this.cap) {
      if (!this.spawnOneNear(playerPos)) break
    }
  }

  private spawnOneNear(playerPos: THREE.Vector3): boolean {
    const city = G.city
    for (let tries = 0; tries < 12; tries++) {
      const idx = Math.floor(Math.random() * city.swNodes.length)
      const n = city.swNodes[idx]
      const d = dist2d(n.x, n.z, playerPos.x, playerPos.z)
      if (d < 30 || d > 150) continue
      const ped = new Ped(this.rig, pick(PED_TINTS), n.x, n.z, G.scene)
      ped.prevNode = idx
      ped.node = pick(city.swAdj[idx])
      this.list.push(ped)
      return true
    }
    return false
  }

  panicAt(src: THREE.Vector3, radius: number) {
    for (const p of this.list) {
      if (p.state === 'dead') continue
      const pp = p.pos
      if (dist2d(pp.x, pp.z, src.x, src.z) < radius) p.panic(src)
    }
  }

  /** peds that may be run over / shot */
  get alive(): Ped[] {
    return this.list.filter((p) => p.state !== 'dead')
  }
}
