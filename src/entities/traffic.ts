import * as THREE from 'three'
import { G } from '../core/ctx'
import { raycast, colliderMap } from '../core/physics'
import { clamp, angleDiff, yawFromDir, dist2d, pick, rand } from '../core/util'
import { Vehicle } from './vehicle'
import { Ped } from './peds'
import type { SoldierRig } from '../core/assets'

const TRAFFIC_KINDS = ['sedan', 'sedan', 'sedan', 'taxi', 'van', 'sports'] as const

/** shared AI driver: pure-pursuit toward a target point */
export function aiDrive(car: Vehicle, target: THREE.Vector3, h: number, mode: 'cruise' | 'pursue', stopDist = 10) {
  const pos = car.pos
  const yaw = car.yaw
  const dx = target.x - pos.x
  const dz = target.z - pos.z
  const dist = Math.hypot(dx, dz)
  const targetYaw = yawFromDir(dx, dz)
  let steer = clamp(angleDiff(yaw, targetYaw) * 2.2, -1, 1)
  let acc = mode === 'pursue' ? 1 : 0.62
  let brake = 0

  // obstacle scan ahead
  const fx = Math.sin(yaw), fz = Math.cos(yaw)
  const origin = new THREE.Vector3(pos.x + fx * 2.8, pos.y + 0.5, pos.z + fz * 2.8)
  const fwd = new THREE.Vector3(fx, 0, fz)
  const hit = raycast(G.phys, origin, fwd, 9.5, { excludeBody: car.body })
  let blocked = false
  if (hit) {
    const ref = colliderMap.get(hit.collider.handle)
    if (ref && (ref.kind === 'vehicle' || ref.kind === 'ped' || ref.kind === 'player')) blocked = true
  }
  const player = G.player
  const pd = dist2d(pos.x, pos.z, player.pos.x, player.pos.z)
  if (player.alive && player.state === 'foot' && pd < 7) {
    // is the player roughly in front?
    const dot = ((player.pos.x - pos.x) * fx + (player.pos.z - pos.z) * fz) / (pd || 1)
    if (dot > 0.72) blocked = true
  }
  if (blocked) { acc = 0; brake = 0.85 }
  if (mode === 'pursue' && dist < stopDist && player.state === 'foot') { acc = 0; brake = 1 }

  // stuck handling: back up briefly
  if (Math.abs(car.fwdSpeed) < 0.5 && acc > 0) car.aiStuckT += h
  else car.aiStuckT = Math.max(0, car.aiStuckT - h)
  if (car.aiReverseT > 0) {
    car.aiReverseT -= h
    acc = 0
    brake = 1
    steer = -steer
  } else if (car.aiStuckT > 2.2) {
    car.aiReverseT = 1.3
    car.aiStuckT = 0
  }

  car.inAcc = acc
  car.inBrake = brake
  car.inSteer = steer
  car.inHand = false
}

const blockedFor = new WeakMap<Vehicle, number>()

export class TrafficManager {
  cars: Vehicle[] = []
  private rig: SoldierRig | null = null
  cap = 12

  setRig(rig: SoldierRig) { this.rig = rig }

  update(h: number) {
    if (G.quality === 'low') this.cap = 8
    const playerPos = G.player.pos
    for (const car of [...this.cars]) {
      if (car.driver !== 'traffic') {
        // stolen or otherwise player-controlled: drop from management
        const i = this.cars.indexOf(car)
        if (i >= 0) this.cars.splice(i, 1)
        continue
      }
      const p = car.pos
      if (dist2d(p.x, p.z, playerPos.x, playerPos.z) > 240) {
        car.destroy()
        const i = this.cars.indexOf(car)
        if (i >= 0) this.cars.splice(i, 1)
        continue
      }
      // follow lane graph
      if (car.laneFrom && car.laneTo) {
        const from = G.city.laneNodes[car.laneFrom[0]][car.laneFrom[1]]
        const to = G.city.laneNodes[car.laneTo[0]][car.laneTo[1]]
        const end = lanePointV(from, to)
        if (dist2d(p.x, p.z, end.x, end.z) < 5) this.advanceLane(car)
        const t2 = G.city.laneNodes[car.laneTo[0]][car.laneTo[1]]
        aiDrive(car, lanePointV(G.city.laneNodes[car.laneFrom![0]][car.laneFrom![1]], t2), h, 'cruise')
      }
      // honk when blocked behind a vehicle for a while
      const fx = Math.sin(car.yaw), fz = Math.cos(car.yaw)
      const origin = new THREE.Vector3(p.x + fx * 2.8, p.y + 0.5, p.z + fz * 2.8)
      const hit = raycast(G.phys, origin, new THREE.Vector3(fx, 0, fz), 9, { excludeBody: car.body })
      const ref = hit ? colliderMap.get(hit.collider.handle) : null
      if (hit && ref && ref.kind === 'vehicle') {
        blockedFor.set(car, (blockedFor.get(car) ?? 0) + h)
        if ((blockedFor.get(car) ?? 0) > 1.6) {
          blockedFor.set(car, 0)
          G.audio.honk()
        }
      } else blockedFor.set(car, 0)
    }
    while (this.cars.length < this.cap) {
      if (!this.spawnOne(playerPos)) break
    }
  }

  private advanceLane(car: Vehicle) {
    const [ix, iz] = car.laneTo!
    const from = car.laneFrom!
    const cand: Array<[number, number]> = []
    const dirs: Array<[number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1]]
    const straightDx = ix - from[0]
    const straightDz = iz - from[1]
    for (const [ddx, ddz] of dirs) {
      const nx = ix + ddx, nz = iz + ddz
      if (nx < 0 || nx > 6 || nz < 0 || nz > 6) continue
      cand.push([nx, nz])
    }
    if (!cand.length) { car.laneFrom = [ix, iz]; car.laneTo = [from[0], from[1]]; return }
    const weights = cand.map(([nx, nz]) => (nx - ix === straightDx && nz - iz === straightDz) ? 3 : 1)
    let total = weights.reduce((a, b) => a + b, 0)
    let r = Math.random() * total
    let chosen = cand[0]
    for (let i = 0; i < cand.length; i++) {
      r -= weights[i]
      if (r <= 0) { chosen = cand[i]; break }
    }
    car.laneFrom = [ix, iz]
    car.laneTo = chosen
  }

  private spawnOne(playerPos: THREE.Vector3): boolean {
    const city = G.city
    for (let tries = 0; tries < 14; tries++) {
      const ix = Math.floor(rand(0, 7))
      const iz = Math.floor(rand(0, 7))
      const dirs: Array<[number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1]]
      const [dx, dz] = pick(dirs)
      const nx = ix + dx, nz = iz + dz
      if (nx < 0 || nx > 6 || nz < 0 || nz > 6) continue
      const from = city.laneNodes[ix][iz]
      const to = city.laneNodes[nx][nz]
      const t = rand(0.15, 0.85)
      const pt = lanePointT(from, to, t)
      const d = dist2d(pt.x, pt.z, playerPos.x, playerPos.z)
      if (d < 45 || d > 180) continue
      let clear = true
      for (const v of Vehicle.all) {
        if (dist2d(v.pos.x, v.pos.z, pt.x, pt.z) < 11) { clear = false; break }
      }
      if (!clear) continue
      const kind = pick([...TRAFFIC_KINDS])
      const yaw = yawFromDir(to.x - from.x, to.z - from.z)
      const car = new Vehicle(kind, pt.x, 1.05, pt.z, yaw)
      car.driver = 'traffic'
      car.laneFrom = [ix, iz]
      car.laneTo = [nx, nz]
      this.cars.push(car)
      return true
    }
    return false
  }

  /** player carjacked this car — driver bails and flees */
  driverFlees(car: Vehicle) {
    if (!this.rig) return
    car.driver = 'none'
    car.inAcc = car.inBrake = car.inSteer = 0
    const p = car.pos
    const yaw = car.yaw
    const px = p.x + Math.cos(yaw) * 1.6
    const pz = p.z - Math.sin(yaw) * 1.6
    const ped = new Ped(this.rig, pick([0xcfd8dc, 0xd7ccc8, 0xb0bec5]), px, pz, G.scene)
    ped.state = 'panic'
    ped.panic(new THREE.Vector3(p.x, p.y, p.z))
    ped.panicT = 8
    G.peds.list.push(ped)
  }
}

function lanePointT(from: { x: number; z: number }, to: { x: number; z: number }, t: number) {
  const dx = to.x - from.x
  const dz = to.z - from.z
  const len = Math.hypot(dx, dz) || 1
  const rx = -dz / len
  const rz = dx / len
  return { x: from.x + dx * t + rx * 3.0, z: from.z + dz * t + rz * 3.0 }
}
function lanePointV(from: { x: number; z: number }, to: { x: number; z: number }): THREE.Vector3 {
  const p = lanePointT(from, to, 1)
  return new THREE.Vector3(p.x, 0, p.z)
}
