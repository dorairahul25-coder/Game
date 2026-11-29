import * as THREE from 'three'
import RAPIER from '@dimforge/rapier3d-compat'

// ---- collision groups (Rapier interaction groups: (memberships << 16) | filter) ----
export const GR_WORLD = 0x0001
export const GR_PLAYER = 0x0002
export const GR_VEHICLE = 0x0004
export const GR_PED = 0x0008

export const grp = (members: number, filter: number): number => (((members << 16) | filter) >>> 0)
export const G_ALL = 0xffff

/** what each entity kind collides with */
export const GROUPS = {
  world: grp(GR_WORLD, G_ALL),
  /** platforms skip vehicles so cars can hop kerbs without snagging */
  platform: grp(GR_WORLD, GR_PLAYER | GR_PED | GR_WORLD),
  player: grp(GR_PLAYER, G_ALL),
  vehicle: grp(GR_VEHICLE, GR_WORLD | GR_VEHICLE | GR_PLAYER | GR_PED),
  ped: grp(GR_PED, G_ALL),
}

/** collider handle -> game entity reference */
export interface EntityRef {
  kind: 'player' | 'ped' | 'vehicle' | 'world'
  obj?: unknown
  isCop?: boolean
}
export const colliderMap = new Map<number, EntityRef>()

export async function initPhysics(): Promise<RAPIER.World> {
  await RAPIER.init()
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
  world.timestep = 1 / 60
  return world
}

export interface RayHit {
  t: number
  point: THREE.Vector3
  normal: THREE.Vector3
  collider: RAPIER.Collider
}

const _dir = { x: 0, y: 0, z: 0 }
export function raycast(
  world: RAPIER.World,
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  maxT: number,
  opts?: { solid?: boolean; excludeBody?: RAPIER.RigidBody; excludeCollider?: RAPIER.Collider; groups?: number },
): RayHit | null {
  const d = dir
  _dir.x = d.x; _dir.y = d.y; _dir.z = d.z
  const ray = new RAPIER.Ray({ x: origin.x, y: origin.y, z: origin.z }, _dir)
  const hit = world.castRayAndGetNormal(
    ray, maxT, opts?.solid ?? true,
    undefined,
    opts?.groups,
    opts?.excludeCollider,
    opts?.excludeBody,
  )
  if (!hit) return null
  return {
    t: hit.timeOfImpact,
    point: new THREE.Vector3(origin.x + d.x * hit.timeOfImpact, origin.y + d.y * hit.timeOfImpact, origin.z + d.z * hit.timeOfImpact),
    normal: new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z),
    collider: hit.collider,
  }
}

/** velocity of a rigid body at a world point (v + w × r) */
export function pointVel(body: RAPIER.RigidBody, wx: number, wy: number, wz: number, out: THREE.Vector3): THREE.Vector3 {
  const p = body.translation()
  const w = body.angvel()
  const v = body.linvel()
  const rx = wx - p.x, ry = wy - p.y, rz = wz - p.z
  out.set(
    v.x + w.y * rz - w.z * ry,
    v.y + w.z * rx - w.x * rz,
    v.z + w.x * ry - w.y * rx,
  )
  return out
}
