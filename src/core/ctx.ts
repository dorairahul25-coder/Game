import type * as THREE from 'three'
import type RAPIER from '@dimforge/rapier3d-compat'
import type { Input } from './input'
import type { AudioSys } from './audio'
import type { City } from '../world/city'
import type { Sky } from '../world/sky'
import type { CarRig } from './assets'
import type { Player } from '../entities/player'
import type { PedManager } from '../entities/peds'
import type { TrafficManager } from '../entities/traffic'
import type { PoliceSystem } from '../entities/police'
import type { Combat } from '../entities/combat'
import type { MissionManager } from '../missions/missions'
import type { Hud } from '../ui/hud'
import type { Minimap } from '../ui/minimap'

/**
 * Shared game context. Populated once by main.ts at boot; modules read/write
 * the systems they own. Mirrors the plan's module split:
 * renderer / physics / world / entities / ai / missions / audio / ui_bridge.
 */
export interface Ctx {
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  renderer: THREE.WebGLRenderer
  phys: RAPIER.World

  input: Input
  audio: AudioSys
  city: City
  sky: Sky
  carRig: CarRig | null
  player: Player
  peds: PedManager
  traffic: TrafficManager
  police: PoliceSystem
  combat: Combat
  missions: MissionManager
  hud: Hud
  minimap: Minimap

  timeOfDay: number // 0..1  (0 = midnight)
  dayLength: number // real seconds per full day
  money: number
  playing: boolean
  paused: boolean
  quality: 'high' | 'low'
  debug: boolean

  // camera state (yaw in the dir=(sin,cos) convention)
  camYaw: number
  camPitch: number
  camDist: number
  camMode: 'foot' | 'drive' | 'menu'

  addMoney(n: number): void
  elapsed: number
}

export const G: Ctx = {
  timeOfDay: 10.5 / 24,
  dayLength: 480,
  money: 0,
  playing: false,
  paused: false,
  quality: 'high',
  debug: false,
  camYaw: 0,
  camPitch: 0.28,
  camDist: 5,
  camMode: 'menu',
  elapsed: 0,
} as unknown as Ctx

G.addMoney = function (n: number) {
  G.money = Math.max(0, Math.round(G.money + n))
  G.hud?.setMoney(G.money)
}
