import * as THREE from 'three'
import RAPIER from '@dimforge/rapier3d-compat'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { G } from '../core/ctx'
import { raycast, pointVel, colliderMap, GROUPS } from '../core/physics'
import { sharedMats } from '../core/assets'
import { clamp, damp, yawFromDir, _q1 } from '../core/util'

export type VehicleKind = 'sedan' | 'sports' | 'taxi' | 'van' | 'police'

interface KindSpec {
  mass: number
  topSpeed: number
  driveForce: number
  steerMax: number
  /** length (m), body paint, accent color */
  len: number
  colors: number[]
  accent: number
}

const SPECS: Record<VehicleKind, KindSpec> = {
  sedan: { mass: 1150, topSpeed: 31, driveForce: 7800, steerMax: 0.6, len: 4.4, colors: [0x8a2f2f, 0x2f5a8a, 0x74787f, 0x2e3438, 0xb9b3a6, 0x37543c], accent: 0xb8bcc2 },
  sports: { mass: 1020, topSpeed: 39, driveForce: 10200, steerMax: 0.64, len: 4.25, colors: [0xc22b2b, 0xd8b418, 0x18a3d8], accent: 0x1a1c20 },
  taxi: { mass: 1180, topSpeed: 29, driveForce: 7600, steerMax: 0.6, len: 4.45, colors: [0xe0b41e], accent: 0x14161a },
  van: { mass: 1520, topSpeed: 26, driveForce: 8600, steerMax: 0.52, len: 4.75, colors: [0x9aa0a6, 0x5f6b74, 0xa8968a], accent: 0x2a2d31 },
  police: { mass: 1250, topSpeed: 34.5, driveForce: 9200, steerMax: 0.62, len: 4.55, colors: [0x10131a], accent: 0xe8e8ea },
}

interface WheelVis {
  pivot: THREE.Group
  mesh: THREE.Object3D
  attach: THREE.Vector3
  front: boolean
  hitT: number
  radius: number
}

// ---------- procedural fallback car meshes (used only if the GLB fails to load) ----------
interface CarParts {
  body: THREE.BufferGeometry
  glass: THREE.BufferGeometry
  lights: THREE.BufferGeometry
  tails: THREE.BufferGeometry
  barRed?: THREE.BufferGeometry
  barBlue?: THREE.BufferGeometry
  taxiSign?: THREE.BufferGeometry
  wheelX: number
  wheelZ: number
  wheelR: number
  attachY: number
}
const partsCache = new Map<VehicleKind, CarParts>()

function box(w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d)
  g.translate(x, y, z)
  return g
}

function buildParts(kind: VehicleKind): CarParts {
  const isVan = kind === 'van'
  const isSports = kind === 'sports'
  const len = isVan ? 4.6 : isSports ? 4.3 : 4.4
  const noseZ = len / 2 - 0.05
  const tailZ = -len / 2 + 0.05
  let body: THREE.BufferGeometry
  let glass: THREE.BufferGeometry
  if (isVan) {
    body = mergeGeometries([box(1.9, 0.6, len, 0, 0.52, 0), box(1.86, 0.75, 3.0, 0, 1.15, -0.6)])!
    glass = mergeGeometries([box(1.88, 0.5, 1.0, 0, 1.16, 1.05)])!
  } else {
    const low = isSports ? 0.46 : 0.52
    body = mergeGeometries([
      box(1.9, low, len, 0, 0.5, 0),
      box(1.86, 0.12, len * 0.88, 0, 0.82, 0),
      box(1.7, 0.5, len * 0.5, 0, 1.08, isSports ? -0.45 : -0.15),
    ])!
    glass = mergeGeometries([box(1.72, 0.4, len * 0.47, 0, 1.12, isSports ? -0.45 : -0.15)])!
  }
  const parts: CarParts = {
    body, glass,
    lights: mergeGeometries([box(0.3, 0.13, 0.08, 0.55, 0.58, noseZ), box(0.3, 0.13, 0.08, -0.55, 0.58, noseZ)])!,
    tails: mergeGeometries([box(0.3, 0.12, 0.08, 0.55, 0.6, tailZ), box(0.3, 0.12, 0.08, -0.55, 0.6, tailZ)])!,
    wheelX: 0.82,
    wheelZ: isVan ? 1.55 : 1.42,
    wheelR: isSports ? 0.32 : 0.34,
    attachY: isSports ? -0.26 : -0.3,
  }
  if (kind === 'police') {
    parts.barRed = box(0.26, 0.15, 0.3, 0.24, 1.45, -0.15)
    parts.barBlue = box(0.26, 0.15, 0.3, -0.24, 1.45, -0.15)
  }
  if (kind === 'taxi') parts.taxiSign = box(0.8, 0.18, 0.3, 0, 1.42, -0.15)
  return parts
}

const glassMat = new THREE.MeshStandardMaterial({ color: 0x101418, roughness: 0.15, metalness: 0.6 })
const tireMat = new THREE.MeshStandardMaterial({ color: 0x16181a, roughness: 0.9 })
const wheelGeo = new THREE.CylinderGeometry(1, 1, 1, 10).rotateZ(Math.PI / 2)

const REST = 0.45
/** height of the physics body origin above the ground at rest */
const BODY_H = 0.36

export class Vehicle {
  static all: Vehicle[] = []
  kind: VehicleKind
  spec: KindSpec
  group: THREE.Group
  body: RAPIER.RigidBody
  collider: RAPIER.Collider
  paintMat: THREE.MeshStandardMaterial | null = null
  wheels: WheelVis[] = []
  hp = 100
  wrecked = false
  burning = 0
  driver: 'none' | 'player' | 'traffic' | 'cop' = 'none'
  missionCar = false
  parked = false
  // per-step driver inputs
  inAcc = 0
  inBrake = 0
  inSteer = 0
  inHand = false
  steerAngle = 0
  engineRpm01 = 0
  fwdSpeed = 0
  // AI state
  laneFrom: [number, number] | null = null
  laneTo: [number, number] | null = null
  aiStuckT = 0
  aiReverseT = 0

  private flipT = 0
  private headSpot: THREE.SpotLight | null = null
  private lastStep = 1 / 60
  private pFwd = new THREE.Vector3()
  private pUp = new THREE.Vector3()
  private pTmp = new THREE.Vector3()

  constructor(kind: VehicleKind, x: number, y: number, z: number, yaw: number, parked = false) {
    this.kind = kind
    this.spec = SPECS[kind]
    this.parked = parked

    const rot = quatFromYaw(yaw)
    const bodyDesc = parked
      ? RAPIER.RigidBodyDesc.fixed().setTranslation(x, y, z).setRotation(rot)
      : RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(x, y, z)
        .setRotation(rot)
        .setCanSleep(false)
        .setLinearDamping(0.08)
        .setAngularDamping(1.4)
        .setCcdEnabled(true)
    this.body = G.phys.createRigidBody(bodyDesc)

    const rig = G.carRig
    const k = rig ? this.spec.len / rig.length : 1
    const hx = rig ? 0.95 * k : 0.86
    const hz = rig ? 2.05 * k : 2.16
    this.collider = G.phys.createCollider(
      RAPIER.ColliderDesc.cuboid(hx, 0.34, hz)
        .setTranslation(0, 0.05, 0)
        .setFriction(0.4)
        .setMass(this.spec.mass)
        .setCollisionGroups(GROUPS.vehicle),
      this.body,
    )
    colliderMap.set(this.collider.handle, { kind: 'vehicle', obj: this })

    this.group = new THREE.Group()
    if (rig) {
      this.buildFromRig(rig, k)
    } else {
      this.buildProcedural(kind)
    }
    G.scene.add(this.group)
    this.syncVisual()
    Vehicle.all.push(this)
  }

  // ---------------- visuals: realistic GLB car ----------------
  private buildFromRig(rig: NonNullable<typeof G.carRig>, k: number) {
    const colors = this.spec.colors
    const color = this.kind === 'police' ? colors[0] : colors[Math.floor(Math.random() * colors.length)]
    // clone template (geometry shared); clone paint materials for tinting
    const model = rig.template.clone()
    const paint = rig.paint.clone()
    paint.color.setHex(color)
    const accent = rig.accent.clone()
    accent.color.setHex(this.spec.accent)
    this.paintMat = paint
    model.traverse((o) => {
      const mesh = o as THREE.Mesh
      if (!mesh.isMesh || !mesh.material) return
      const m = mesh.material as THREE.MeshStandardMaterial
      if (m === rig.paint) mesh.material = paint
      else if (m === rig.accent) mesh.material = accent
    })
    model.scale.setScalar(k)
    // place the model so its ground plane sits BODY_H below the body origin
    model.position.y = -BODY_H
    this.group.add(model)

    const mkExtras = (len: number) => {
      // emissive head/tail lights + lightbar / taxi sign
      const nose = len / 2 * k - 0.07
      const headMesh = new THREE.Mesh(
        mergeGeometries([box(0.34, 0.11, 0.06, 0.52, 0.62, nose), box(0.34, 0.11, 0.06, -0.52, 0.62, nose)])!,
        sharedMats.headlight,
      )
      const tailMesh = new THREE.Mesh(
        mergeGeometries([box(0.34, 0.1, 0.06, 0.52, 0.64, -nose), box(0.34, 0.1, 0.06, -0.52, 0.64, -nose)])!,
        sharedMats.taillight,
      )
      this.group.add(headMesh, tailMesh)
      if (this.kind === 'police') {
        const barY = 1.28 * k
        this.group.add(new THREE.Mesh(box(0.26, 0.14, 0.3, 0.24, barY, -0.1), sharedMats.sirenRed))
        this.group.add(new THREE.Mesh(box(0.26, 0.14, 0.3, -0.24, barY, -0.1), sharedMats.sirenBlue))
      }
      if (this.kind === 'taxi') {
        this.group.add(new THREE.Mesh(box(0.8, 0.16, 0.28, 0, 1.3 * k, -0.1), new THREE.MeshStandardMaterial({ color: 0xe8c83c, emissive: 0xe8c83c, emissiveIntensity: 0.55 })))
      }
    }
    mkExtras(this.spec.len)

    for (const w of rig.wheels) {
      const pivot = new THREE.Group()
      const wheelNode = model.getObjectByName(w.name)!
      // remove from model, re-parent into the pivot (world transform preserved)
      wheelNode.updateWorldMatrix(true, false)
      const wp = new THREE.Vector3().setFromMatrixPosition(wheelNode.matrixWorld)
      const lp = this.group.worldToLocal(wp.clone())
      model.remove(wheelNode)
      pivot.position.copy(lp)
      wheelNode.position.set(0, 0, 0)
      wheelNode.quaternion.identity()
      wheelNode.scale.setScalar(k)
      pivot.add(wheelNode)
      this.group.add(pivot)
      this.wheels.push({
        pivot,
        mesh: wheelNode,
        attach: new THREE.Vector3(w.pivot.x * k, w.pivot.y * k - BODY_H, w.pivot.z * k),
        front: w.front,
        hitT: REST + w.pivot.y * k,
        radius: Math.max(0.18, w.pivot.y * k),
      })
    }
    // hidden wheel nodes still inside the model? none — they were removed.
  }

  // ---------------- visuals: procedural fallback ----------------
  private buildProcedural(kind: VehicleKind) {
    let parts = partsCache.get(kind)
    if (!parts) { parts = buildParts(kind); partsCache.set(kind, parts) }
    const colors = this.spec.colors
    const color = this.kind === 'police' ? colors[0] : colors[Math.floor(Math.random() * colors.length)]
    const bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.6 })
    this.paintMat = bodyMat
    this.group.add(new THREE.Mesh(parts.body, bodyMat))
    this.group.add(new THREE.Mesh(parts.glass, glassMat))
    this.group.add(new THREE.Mesh(parts.lights, sharedMats.headlight))
    this.group.add(new THREE.Mesh(parts.tails, sharedMats.taillight))
    if (parts.barRed && parts.barBlue) {
      this.group.add(new THREE.Mesh(parts.barRed, sharedMats.sirenRed))
      this.group.add(new THREE.Mesh(parts.barBlue, sharedMats.sirenBlue))
      this.group.add(new THREE.Mesh(box(1.94, 0.4, 1.5, 0, 0.52, 0.15), new THREE.MeshStandardMaterial({ color: 0x1a1c20, roughness: 0.4, metalness: 0.5 })))
    }
    if (parts.taxiSign) {
      this.group.add(new THREE.Mesh(parts.taxiSign, new THREE.MeshStandardMaterial({ color: 0xe8c83c, emissive: 0xe8c83c, emissiveIntensity: 0.55 })))
    }
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const pivot = new THREE.Group()
        const mesh = new THREE.Mesh(wheelGeo, tireMat)
        mesh.scale.set(0.27, parts.wheelR, parts.wheelR)
        mesh.rotation.order = 'YXZ'
        mesh.castShadow = true
        pivot.add(mesh)
        pivot.position.set(sx * parts.wheelX, parts.attachY, sz * parts.wheelZ)
        this.group.add(pivot)
        this.wheels.push({
          pivot,
          mesh,
          attach: pivot.position.clone(),
          front: sz > 0,
          hitT: REST + parts.wheelR,
          radius: parts.wheelR,
        })
      }
    }
  }

  get pos(): THREE.Vector3 {
    const t = this.body.translation()
    return new THREE.Vector3(t.x, t.y, t.z)
  }

  get yaw(): number {
    this.pFwd.copy(fwdOfQuat(this.quat()))
    return yawFromDir(this.pFwd.x, this.pFwd.z)
  }

  private quat(): THREE.Quaternion {
    const q = this.body.rotation()
    return _q1.set(q.x, q.y, q.z, q.w)
  }

  makeDynamic() {
    if (this.body.isFixed()) this.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true)
    this.parked = false
  }

  applyControls(h: number) {
    this.lastStep = h
    if (this.wrecked || this.body.isFixed()) return
    const body = this.body
    const q = this.quat()
    const fwd = this.pFwd.copy(fwdOfQuat(q))
    const up = this.pUp.copy(upOfQuat(q))
    const mass = body.mass()
    const v = body.linvel()
    this.fwdSpeed = v.x * fwd.x + v.y * fwd.y + v.z * fwd.z

    const speedAbs = Math.abs(this.fwdSpeed)
    const targetSteer = this.inSteer * this.spec.steerMax / (1 + speedAbs * 0.045)
    this.steerAngle = damp(this.steerAngle, targetSteer, 10, h)

    let driveDir = 0
    let driveAmt = 0
    let brakeAmt = 0
    if (this.inAcc > 0) {
      if (this.fwdSpeed >= -0.5) { driveDir = 1; driveAmt = this.inAcc } else brakeAmt = this.inAcc
    } else if (this.inBrake > 0) {
      if (this.fwdSpeed > 0.6) brakeAmt = this.inBrake
      else { driveDir = -1; driveAmt = this.inBrake * 0.55 }
    }
    if (this.inHand) brakeAmt = Math.max(brakeAmt, 0.4)
    if (speedAbs > this.spec.topSpeed && Math.sign(this.fwdSpeed) === driveDir) driveAmt = 0

    let contacts = 0
    for (const w of this.wheels) {
      contacts += this.wheelStep(w, fwd, up, mass, h, driveDir, driveAmt, brakeAmt)
    }
    if (contacts === 0) {
      const av = body.angvel()
      body.applyTorqueImpulse({ x: -av.x * 30 * h, y: -av.y * 50 * h, z: -av.z * 30 * h }, true)
    }
    // aero drag
    const speed = Math.hypot(v.x, v.y, v.z)
    if (speed > 0.1) {
      const a = 0.1 * speed + 0.0024 * speed * speed
      const kk = (a * mass * h) / speed
      body.applyImpulse({ x: -v.x * kk, y: -v.y * kk * 0.25, z: -v.z * kk }, true)
    }
    // yaw damping
    const av = body.angvel()
    body.applyTorqueImpulse({ x: 0, y: -av.y * 3.0 * mass * 1.9 * h, z: 0 }, true)
    // self-righting when flipped
    if (up.y < 0.18) {
      this.flipT += h
      if (this.flipT > 2.2) {
        const t = body.translation()
        body.setRotation(quatFromYaw(this.yaw), true)
        body.setTranslation({ x: t.x, y: t.y + 1.4, z: t.z }, true)
        body.setLinvel({ x: 0, y: 0, z: 0 }, true)
        body.setAngvel({ x: 0, y: 0, z: 0 }, true)
        this.flipT = 0
      }
    } else this.flipT = 0

    this.engineRpm01 = Math.min(1, (speedAbs / this.spec.topSpeed) * 0.85 + this.inAcc * 0.3 + 0.08)
  }

  private wheelStep(
    w: WheelVis,
    fwd: THREE.Vector3, up: THREE.Vector3,
    mass: number, h: number,
    driveDir: number, driveAmt: number, brakeAmt: number,
  ): number {
    const body = this.body
    const t = body.translation()
    const q = this.quat()
    const attachWorld = new THREE.Vector3(w.attach.x, w.attach.y, w.attach.z).applyQuaternion(q)
    attachWorld.add(new THREE.Vector3(t.x, t.y, t.z))
    const down = new THREE.Vector3().copy(up).negate()
    const maxLen = REST + w.radius
    const hit = raycast(G.phys, attachWorld, down, maxLen, { excludeBody: body })
    const wheelFwd = new THREE.Vector3().copy(fwd)
    if (w.front && this.steerAngle !== 0) {
      const ca = Math.cos(this.steerAngle)
      const sa = Math.sin(this.steerAngle)
      const fx = wheelFwd.x * ca + wheelFwd.z * sa
      const fz = -wheelFwd.x * sa + wheelFwd.z * ca
      wheelFwd.set(fx, wheelFwd.y, fz)
    }
    if (!hit) {
      w.hitT = maxLen
      return 0
    }
    w.hitT = hit.t
    const compression = maxLen - hit.t
    const vel = pointVel(body, hit.point.x, hit.point.y, hit.point.z, new THREE.Vector3())
    const vAlong = vel.dot(down)
    const F = clamp(62000 * compression + 5200 * vAlong, 0, 60000)
    body.applyImpulseAtPoint({ x: up.x * F * h, y: up.y * F * h, z: up.z * F * h }, hit.point, true)

    const latDir = new THREE.Vector3().copy(up).cross(wheelFwd).normalize().negate()
    const latVel = vel.dot(latDir)
    const grip = this.inHand && !w.front ? 0.2 : w.front ? 1.0 : 0.95
    const J = clamp(-latVel * (mass / 4) * grip, -mass * 0.3, mass * 0.3)
    body.applyImpulseAtPoint({ x: latDir.x * J, y: latDir.y * J, z: latDir.z * J }, hit.point, true)

    const fwdVel = vel.dot(wheelFwd)
    if (driveAmt > 0 && driveDir !== 0) {
      const Fd = (driveDir * driveAmt * this.spec.driveForce) / 4
      body.applyImpulseAtPoint({ x: wheelFwd.x * Fd * h, y: wheelFwd.y * Fd * h, z: wheelFwd.z * Fd * h }, hit.point, true)
    }
    if (brakeAmt > 0) {
      const Jb = -fwdVel * (mass / 4) * Math.min(1, 9 * h) * brakeAmt
      body.applyImpulseAtPoint({ x: wheelFwd.x * Jb, y: wheelFwd.y * Jb, z: wheelFwd.z * Jb }, hit.point, true)
    }
    const Jrr = -fwdVel * 0.02 * (mass / 4)
    body.applyImpulseAtPoint({ x: wheelFwd.x * Jrr, y: wheelFwd.y * Jrr, z: wheelFwd.z * Jrr }, hit.point, true)
    return 1
  }

  syncVisual() {
    const t = this.body.translation()
    const q = this.body.rotation()
    this.group.position.set(t.x, t.y, t.z)
    this.group.quaternion.set(q.x, q.y, q.z, q.w)
    this.quat()
    const down = new THREE.Vector3(0, -1, 0).applyQuaternion(_q1)
    for (const w of this.wheels) {
      const sag = clamp(REST + w.radius - w.hitT, -0.02, REST)
      w.pivot.position.set(w.attach.x, w.attach.y, w.attach.z).addScaledVector(down, sag)
      if (w.front) w.pivot.rotation.y = this.steerAngle
      w.mesh.rotation.x += (this.fwdSpeed / w.radius) * this.lastStep
    }
  }

  damage(n: number) {
    if (this.wrecked) return
    this.hp -= n
    if (this.hp <= 0 && this.burning <= 0) this.burning = 1.6
  }

  explode() {
    if (this.wrecked) return
    this.wrecked = true
    this.burning = 0
    this.driver = 'none'
    this.inAcc = this.inBrake = this.inSteer = 0
    if (this.paintMat) {
      this.paintMat.color.multiplyScalar(0.15)
      this.paintMat.metalness = 0.2
      this.paintMat.roughness = 1
    }
    this.removeHeadlight()
    colliderMap.delete(this.collider.handle)
    G.combat?.explosion(this.pos, this)
  }

  enterAsPlayer() {
    this.driver = 'player'
    this.makeDynamic()
    const spot = new THREE.SpotLight(0xfff2c8, 0, 62, 0.5, 0.45, 1.6)
    spot.position.set(0, 0.8, 1.8)
    const target = new THREE.Object3D()
    target.position.set(0, 0.2, 18)
    this.group.add(target)
    spot.target = target
    this.group.add(spot)
    this.headSpot = spot
  }

  exitAsPlayer() {
    this.driver = 'none'
    this.removeHeadlight()
  }

  private removeHeadlight() {
    if (this.headSpot) {
      this.headSpot.parent?.remove(this.headSpot)
      this.headSpot.target.parent?.remove(this.headSpot.target)
      this.headSpot.dispose()
      this.headSpot = null
    }
  }

  setHeadlightNight(night: number) {
    if (this.headSpot) this.headSpot.intensity = night * 200
  }

  destroy() {
    colliderMap.delete(this.collider.handle)
    G.phys.removeRigidBody(this.body)
    G.scene.remove(this.group)
    const i = Vehicle.all.indexOf(this)
    if (i >= 0) Vehicle.all.splice(i, 1)
  }

  static updateAll(h: number, night: number) {
    const pp = G.player.pos
    for (const v of [...Vehicle.all]) {
      v.applyControls(h)
      if (v.burning > 0 && !v.wrecked) {
        v.burning -= h
        if (v.burning <= 0) v.explode()
      }
      // cull parked cars far from the player (they never move)
      if (v.parked && !v.group.visible) {
        const p = v.pos
        const dx = p.x - pp.x
        const dz = p.z - pp.z
        if (dx * dx + dz * dz < 130 * 130) v.group.visible = true
      } else if (v.parked && v.group.visible) {
        const p = v.pos
        const dx = p.x - pp.x
        const dz = p.z - pp.z
        if (dx * dx + dz * dz > 150 * 150) v.group.visible = false
      }
      if (v.group.visible) v.syncVisual()
      v.setHeadlightNight(night)
    }
  }
}

export function nearestVehicle(pos: THREE.Vector3, maxDist: number, predicate?: (v: Vehicle) => boolean): Vehicle | null {
  let best: Vehicle | null = null
  let bestD = maxDist * maxDist
  for (const v of Vehicle.all) {
    if (v.wrecked) continue
    if (predicate && !predicate(v)) continue
    const p = v.pos
    const dx = p.x - pos.x
    const dz = p.z - pos.z
    const d2 = dx * dx + dz * dz
    if (d2 < bestD) { bestD = d2; best = v }
  }
  return best
}

function quatFromYaw(yaw: number): { x: number; y: number; z: number; w: number } {
  const s = Math.sin(yaw / 2)
  const c = Math.cos(yaw / 2)
  return { x: 0, y: s, z: 0, w: c }
}
function fwdOfQuat(q: THREE.Quaternion, out = new THREE.Vector3()): THREE.Vector3 {
  return out.set(2 * (q.x * q.z + q.w * q.y), 0, 2 * (q.y * q.z - q.w * q.x)).normalize()
}
function upOfQuat(q: THREE.Quaternion, out = new THREE.Vector3()): THREE.Vector3 {
  // second column of the rotation matrix (local +Y mapped to world)
  return out.set(2 * (q.x * q.y - q.w * q.z), 1 - 2 * (q.x * q.x + q.z * q.z), 2 * (q.y * q.z + q.w * q.x)).normalize()
}
