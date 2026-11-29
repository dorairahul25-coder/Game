import * as THREE from 'three'

export const TAU = Math.PI * 2

export function clamp(v: number, a: number, b: number): number {
  return v < a ? a : v > b ? b : v
}
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}
/** framerate-independent exponential approach */
export function damp(a: number, b: number, rate: number, dt: number): number {
  return lerp(a, b, 1 - Math.exp(-rate * dt))
}
export function angleDiff(a: number, b: number): number {
  let d = (b - a) % TAU
  if (d > Math.PI) d -= TAU
  if (d < -Math.PI) d += TAU
  return d
}
export function lerpAngle(a: number, b: number, t: number): number {
  return a + angleDiff(a, b) * t
}
export function dampAngle(a: number, b: number, rate: number, dt: number): number {
  return lerpAngle(a, b, 1 - Math.exp(-rate * dt))
}
export function rand(a: number, b: number): number {
  return a + Math.random() * (b - a)
}
export function randInt(a: number, b: number): number {
  return Math.floor(rand(a, b + 1))
}
export function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]
}
export function dist2d(ax: number, az: number, bx: number, bz: number): number {
  const dx = ax - bx, dz = az - bz
  return Math.sqrt(dx * dx + dz * dz)
}
/** yaw such that dir(yaw) = (sin yaw, cos yaw) in the xz plane (objects face +z at yaw 0) */
export function yawFromDir(x: number, z: number): number {
  return Math.atan2(x, z)
}
export function smoothstep(a: number, b: number, v: number): number {
  const t = clamp((v - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

// scratch objects to avoid per-frame allocations
export const _v1 = new THREE.Vector3()
export const _v2 = new THREE.Vector3()
export const _v3 = new THREE.Vector3()
export const _v4 = new THREE.Vector3()
export const _q1 = new THREE.Quaternion()
