import * as THREE from 'three'
import { G } from '../core/ctx'
import { raycast, GR_WORLD } from '../core/physics'
import { yawFromDir, dist2d, rand } from '../core/util'
import { sharedMats } from '../core/assets'
import { Vehicle } from './vehicle'
import { Ped } from './peds'
import { aiDrive } from './traffic'
import type { SoldierRig } from '../core/assets'

interface CopUnit {
  car: Vehicle
  officer: Ped | null
  state: 'drive' | 'foot' | 'leaving'
  shootT: number
  bustT: number
  leaveT: number
}

export class PoliceSystem {
  heat = 0
  stars = 0
  units: CopUnit[] = []
  lastCrimeT = -99
  private rig: SoldierRig | null = null
  private spawnCd = 0

  setRig(rig: SoldierRig) { this.rig = rig }

  crime(amount: number, _pos?: THREE.Vector3) {
    this.heat = Math.min(9, this.heat + amount)
    this.lastCrimeT = G.elapsed
    G.hud.setStars(this.stars, true)
  }

  clear() {
    this.heat = 0
    this.stars = 0
    for (const u of this.units) {
      u.officer?.destroy()
      u.car.destroy()
    }
    this.units.length = 0
    G.audio.setSiren(false)
    G.hud.setStars(0)
  }

  update(h: number) {
    if (G.elapsed - this.lastCrimeT > 8) this.heat = Math.max(0, this.heat - h * 0.1)
    const stars = this.heat >= 6 ? 3 : this.heat >= 3 ? 2 : this.heat >= 1 ? 1 : 0
    if (stars > this.stars) G.hud.setStars(stars, true)
    else if (stars < this.stars) G.hud.setStars(stars)
    this.stars = stars

    // siren lights (shared materials flash together) + audio
    const anyCops = this.units.length > 0
    const flash = Math.floor(G.elapsed * 5) % 2 === 0
    sharedMats.sirenRed.emissiveIntensity = anyCops && flash ? 5 : 0.35
    sharedMats.sirenBlue.emissiveIntensity = anyCops && !flash ? 5 : 0.35
    G.audio.setSiren(anyCops)

    this.spawnCd -= h
    const desired = stars
    if (this.units.length < desired && this.spawnCd <= 0 && G.player.alive) {
      if (this.trySpawnUnit()) this.spawnCd = 3
    }

    for (const u of [...this.units]) this.updateUnit(u, h)
  }

  private trySpawnUnit(): boolean {
    if (!this.rig) return false
    const playerPos = G.player.pos
    const city = G.city
    for (let tries = 0; tries < 16; tries++) {
      const ix = Math.floor(rand(0, 7))
      const iz = Math.floor(rand(0, 7))
      const nd = [[1, 0], [-1, 0], [0, 1], [0, -1]][Math.floor(rand(0, 4))]
      const nx = ix + nd[0], nz = iz + nd[1]
      if (nx < 0 || nx > 6 || nz < 0 || nz > 6) continue
      const from = city.laneNodes[ix][iz]
      const to = city.laneNodes[nx][nz]
      const t = rand(0.2, 0.8)
      const dx = to.x - from.x, dz = to.z - from.z
      const len = Math.hypot(dx, dz) || 1
      const x = from.x + dx * t + (-dz / len) * 3
      const z = from.z + dz * t + (dx / len) * 3
      const d = dist2d(x, z, playerPos.x, playerPos.z)
      if (d < 100 || d > 190) continue
      const car = new Vehicle('police', x, 1.05, z, yawFromDir(dx, dz))
      car.driver = 'cop'
      const unit: CopUnit = { car, officer: null, state: 'drive', shootT: 1, bustT: 0, leaveT: 6 }
      this.units.push(unit)
      return true
    }
    return false
  }

  private updateUnit(u: CopUnit, h: number) {
    const player = G.player
    const car = u.car
    if (car.wrecked) {
      if (!u.officer && this.rig && player.alive) {
        u.officer = this.spawnOfficer(car.pos)
        u.state = 'foot'
      }
      if (!u.officer || u.officer.state === 'dead') this.removeUnit(u)
      return
    }
    if (u.state === 'leaving') {
      u.leaveT -= h
      if (u.leaveT <= 0 || dist2d(car.pos.x, car.pos.z, player.pos.x, player.pos.z) > 170) {
        this.removeUnit(u)
        return
      }
      aiDrive(car, new THREE.Vector3(car.pos.x * 1.4, 0, car.pos.z * 1.4), h, 'cruise')
      return
    }

    const target = player.vehicle ? player.vehicle.pos : player.pos
    const dist = dist2d(car.pos.x, car.pos.z, target.x, target.z)

    if (u.state === 'drive') {
      if (player.vehicle) {
        // pursue by car: direct pursuit with lead
        const v = player.vehicle
        const lead = new THREE.Vector3(target.x + v.body.linvel().x * 0.55, 0, target.z + v.body.linvel().z * 0.55)
        aiDrive(car, lead, h, 'pursue', 4)
      } else {
        if (dist > 70) {
          this.followLanesToward(u, target)
        } else {
          aiDrive(car, target, h, 'pursue', 13)
        }
        // close enough on foot player: stop and deploy officer
        if (dist < 17 && Math.abs(car.fwdSpeed) < 3.5 && !u.officer && this.rig) {
          u.officer = this.spawnOfficer(car.pos)
          u.state = 'foot'
        }
      }
    } else if (u.state === 'foot') {
      const officer = u.officer!
      if (!u.officer || u.officer.state === 'dead') {
        this.removeUnit(u)
        return
      }
      // officer on foot: chase + shoot; return to car if player flees far
      if (player.vehicle || dist > 60) {
        officer.destroy()
        u.officer = null
        u.state = 'drive'
        return
      }
      officer.chaseTarget = player.pos
      officer.update(h)
      const od = dist2d(officer.pos.x, officer.pos.z, player.pos.x, player.pos.z)
      // shooting
      u.shootT -= h
      if (od < 24 && u.shootT <= 0 && player.alive) {
        u.shootT = rand(1.0, 1.7)
        this.copShoot(officer.pos, player.pos)
      }
      // busting
      if (od < 2.1 && player.state === 'foot' && player.speedNow < 2) {
        u.bustT += h
        if (u.bustT > 1.15) {
          player.busted()
          this.clear()
        }
      } else u.bustT = 0
    }
  }

  private followLanesToward(u: CopUnit, target: THREE.Vector3) {
    const car = u.car
    if (!car.laneFrom || !car.laneTo) {
      // nearest lane node pair
      const [ix, iz] = this.nearestLaneNode(car.pos)
      car.laneFrom = [ix, iz]
      car.laneTo = this.bestNeighborToward([ix, iz], target)
      if (!car.laneTo) { aiDrive(car, target, 1 / 60, 'pursue', 13); return }
    }
    const from = G.city.laneNodes[car.laneFrom[0]][car.laneFrom[1]]
    const to = G.city.laneNodes[car.laneTo[0]][car.laneTo[1]]
    const rx = -(to.z - from.z), rz = to.x - from.x
    const len = Math.hypot(rx, rz) || 1
    const end = { x: to.x + (rx / len) * 3, z: to.z + (rz / len) * 3 }
    const p = car.pos
    if (dist2d(p.x, p.z, end.x, end.z) < 7) {
      const next = this.bestNeighborToward(car.laneTo, target)
      if (next) { car.laneFrom = car.laneTo; car.laneTo = next }
    }
    aiDrive(car, new THREE.Vector3(end.x, 0, end.z), 1 / 60, 'pursue', 0)
  }

  private nearestLaneNode(p: THREE.Vector3): [number, number] {
    let best: [number, number] = [3, 3]
    let bestD = Infinity
    for (let i = 0; i <= 6; i++) {
      for (let j = 0; j <= 6; j++) {
        const n = G.city.laneNodes[i][j]
        const d = dist2d(n.x, n.z, p.x, p.z)
        if (d < bestD) { bestD = d; best = [i, j] }
      }
    }
    return best
  }

  private bestNeighborToward(node: [number, number], target: THREE.Vector3): [number, number] | null {
    const [ix, iz] = node
    let best: [number, number] | null = null
    let bestD = dist2d(G.city.laneNodes[ix][iz].x, G.city.laneNodes[ix][iz].z, target.x, target.z)
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as Array<[number, number]>) {
      const nx = ix + dx, nz = iz + dz
      if (nx < 0 || nx > 6 || nz < 0 || nz > 6) continue
      const n = G.city.laneNodes[nx][nz]
      const d = dist2d(n.x, n.z, target.x, target.z)
      if (d < bestD - 1) { bestD = d; best = [nx, nz] }
    }
    return best
  }

  private spawnOfficer(carPos: THREE.Vector3): Ped {
    const ped = new Ped(this.rig!, 0x1d3f8f, carPos.x + rand(-1.5, 1.5), carPos.z + rand(-1.5, 1.5), G.scene, true)
    ped.state = 'chase'
    return ped
  }

  private copShoot(from: THREE.Vector3, to: THREE.Vector3) {
    const origin = new THREE.Vector3(from.x, from.y + 1.25, from.z)
    const dir = new THREE.Vector3(to.x - origin.x, to.y + 1.2 - origin.y, to.z - origin.z).normalize()
    // spread
    dir.x += rand(-0.05, 0.05)
    dir.y += rand(-0.02, 0.02)
    dir.z += rand(-0.05, 0.05)
    dir.normalize()
    G.combat.copFire(origin, dir)
  }

  private removeUnit(u: CopUnit) {
    if (u.officer && u.officer.state !== 'dead') u.officer.destroy()
    if (!u.car.wrecked) u.car.destroy()
    else u.car.destroy()
    const i = this.units.indexOf(u)
    if (i >= 0) this.units.splice(i, 1)
  }
}

export function losClear(from: THREE.Vector3, to: THREE.Vector3): boolean {
  const dir = new THREE.Vector3().subVectors(to, from)
  const dist = dir.length()
  dir.normalize()
  const hit = raycast(G.phys, from, dir, dist, { groups: (GR_WORLD << 16) | GR_WORLD })
  return !hit
}
