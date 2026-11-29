import * as THREE from 'three'
import { G } from '../core/ctx'
import { dist2d } from '../core/util'
import { blockMin, blockCenter, BLOCK, PARKING_BLOCK } from '../world/city'
import { Vehicle } from '../entities/vehicle'

export interface MStep {
  text: string
  target?: () => THREE.Vector3 | null
  radius?: number
  timer?: number
  isDone?: () => boolean
  onEnter?: () => void
}
export interface MissionDef {
  id: string
  title: string
  reward: number
  start: THREE.Vector3
  steps: MStep[]
}

function corner(i: number, j: number, sx: 0 | 1, sz: 0 | 1): THREE.Vector3 {
  return new THREE.Vector3(blockMin(i) + (sx ? BLOCK - 3 : 3), 0.12, blockMin(j) + (sz ? BLOCK - 3 : 3))
}

export class MissionManager {
  defs: MissionDef[] = []
  unlocked = 0
  active: { def: MissionDef; idx: number; timer: number } | null = null
  target: THREE.Vector3 | null = null
  missionCar: Vehicle
  private beacon: THREE.Mesh
  private beaconMat: THREE.MeshBasicMaterial

  constructor() {
    // waypoint beacon
    const geo = new THREE.CylinderGeometry(2.8, 2.8, 10, 20, 1, true)
    this.beaconMat = new THREE.MeshBasicMaterial({
      color: 0xffd24a, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false,
    })
    this.beacon = new THREE.Mesh(geo, this.beaconMat)
    this.beacon.visible = false
    G.scene.add(this.beacon)

    // the (red) getaway car for mission 2, parked in the parking-lot block
    const pc = blockCenter(PARKING_BLOCK[0], PARKING_BLOCK[1])
    this.missionCar = new Vehicle('sports', pc.x + 18, 1.0, pc.z - 28, Math.PI / 2, true)
    this.missionCar.missionCar = true
    ;(this.missionCar.bodyMesh.material as THREE.MeshStandardMaterial).color.setHex(0xc41f1f)

    this.defs = [
      {
        id: 'm1',
        title: 'COURIER',
        reward: 250,
        start: corner(3, 3, 0, 1),
        steps: [
          {
            text: 'Pick up the package at the pawn shop on the north side',
            target: () => corner(1, 1, 0, 1),
            radius: 3.4,
          },
          {
            text: 'Deliver the package to the drop-off before time runs out',
            target: () => corner(4, 2, 1, 0),
            radius: 3.6,
            timer: 150,
            onEnter: () => G.hud.notify('Package secured — move!', 'good'),
          },
        ],
      },
      {
        id: 'm2',
        title: 'HOT WHEELS',
        reward: 400,
        start: corner(0, 2, 1, 0),
        steps: [
          {
            text: 'Steal the red Tonarelli from the parking lot',
            target: () => this.missionCar.pos,
            radius: 3.4,
            isDone: () => G.player.vehicle === this.missionCar,
          },
          {
            text: 'Lose the heat',
            isDone: () => G.police.stars === 0,
            onEnter: () => {
              G.police.crime(1.4)
              G.hud.notify('The Tonarelli is hot — lose the cops, then deliver', 'bad')
            },
          },
          {
            text: 'Deliver the Tonarelli to the lockup',
            target: () => corner(0, 1, 1, 1),
            radius: 4,
          },
        ],
      },
      {
        id: 'm3',
        title: 'HEAT RUN',
        reward: 600,
        start: corner(2, 0, 1, 0),
        steps: [
          {
            text: 'You ticked off the whole force — lose the heat',
            isDone: () => G.police.stars === 0,
            onEnter: () => {
              G.police.crime(3.6)
              G.hud.notify('Two stars on you. Shake the cops!', 'bad')
            },
          },
          {
            text: 'Get to the safehouse',
            target: () => corner(5, 5, 1, 1),
            radius: 4,
          },
        ],
      },
    ]
  }

  private begin(def: MissionDef) {
    this.active = { def, idx: 0, timer: def.steps[0].timer ?? 0 }
    def.steps[0].onEnter?.()
    G.hud.notify(`MISSION — ${def.title}`, 'good')
    this.syncHud()
  }

  fail(reason: string) {
    if (!this.active) return
    G.hud.notify(`Mission failed — ${reason}`, 'bad')
    this.active = null
    this.target = null
    this.syncHud()
  }

  private syncHud() {
    if (!this.active) { G.hud.mission(null); return }
    const step = this.active.def.steps[this.active.idx]
    G.hud.mission(this.active.def.title, step.text, step.timer ? this.active.timer : null)
  }

  update(h: number) {
    // beacon spin/pulse
    this.beacon.rotation.y += h * 1.5
    this.beaconMat.opacity = 0.26 + Math.sin(G.elapsed * 3.5) * 0.1

    if (this.active) {
      const { def, idx } = this.active
      const step = def.steps[idx]
      // mission-specific failure conditions
      if (def.id === 'm2' && this.missionCar.wrecked) { this.fail('The Tonarelli was destroyed'); return }
      if (step.timer) {
        this.active.timer -= h
        if (this.active.timer <= 0) { this.fail('Out of time'); return }
        G.hud.missionTimer(this.active.timer)
      }
      this.target = step.target?.() ?? null
      let done = step.isDone?.() ?? false
      if (!done && this.target) {
        const p = G.player.pos
        if (dist2d(p.x, p.z, this.target.x, this.target.z) < (step.radius ?? 3.4)) done = true
      }
      if (done) {
        const next = idx + 1
        if (next >= def.steps.length) {
          G.addMoney(def.reward)
          G.hud.notify(`${def.title} complete — +$${def.reward}`, 'good')
          G.audio.jingle(true)
          this.unlocked = Math.max(this.unlocked, this.defs.indexOf(def) + 1)
          this.active = null
          this.target = null
          if (this.unlocked >= this.defs.length) G.hud.notify('All missions cleared — the district is yours', 'good')
          this.syncHud()
        } else {
          this.active.idx = next
          this.active.timer = def.steps[next].timer ?? 0
          def.steps[next].onEnter?.()
          this.syncHud()
        }
      }
    } else if (G.player.alive && this.unlocked < this.defs.length) {
      // waiting at the next mission marker
      const def = this.defs[this.unlocked]
      const p = G.player.pos
      if (dist2d(p.x, p.z, def.start.x, def.start.z) < 3.6) this.begin(def)
      this.target = def.start
    } else {
      this.target = null
    }

    // beacon position
    const bt = this.target
    if (bt) {
      this.beacon.visible = true
      this.beacon.position.set(bt.x, (bt.y || 0.12) + 5, bt.z)
    } else {
      this.beacon.visible = false
    }
  }
}
