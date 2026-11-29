import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js'

// ------------------------------------------------------------------
// glTF character (three.js Soldier.glb — skinned, textured, animated)
// ------------------------------------------------------------------
export interface SoldierRig {
  base: THREE.Object3D
  clips: THREE.AnimationClip[]
}
let soldierRig: SoldierRig | null = null

export function loadSoldier(onProgress?: (frac: number) => void): Promise<SoldierRig> {
  return new Promise((resolve, reject) => {
    new GLTFLoader().load(
      'models/Soldier.glb',
      (gltf) => {
        soldierRig = { base: gltf.scene, clips: gltf.animations }
        resolve(soldierRig)
      },
      (ev) => { if (ev.total > 0) onProgress?.(ev.loaded / ev.total) },
      (err) => reject(err),
    )
  })
}

export interface CharacterRig {
  obj: THREE.Group
  mixer: THREE.AnimationMixer
  actions: { idle: THREE.AnimationAction; walk: THREE.AnimationAction; run: THREE.AnimationAction }
  rightHand: THREE.Object3D | null
}

/** Clone the soldier with a tint applied to every material. */
export function spawnCharacter(rig: SoldierRig, tint: number): CharacterRig {
  const obj = cloneSkeleton(rig.base) as THREE.Group
  const rightHand = { v: null as THREE.Object3D | null }
  obj.traverse((o) => {
    if ((o as THREE.Mesh).isMesh || (o as THREE.SkinnedMesh).isSkinnedMesh) {
      const m = o as THREE.SkinnedMesh
      m.material = (m.material as THREE.Material).clone()
      const mat = m.material as THREE.MeshStandardMaterial
      mat.color = new THREE.Color(tint)
      mat.roughness = 0.85
      m.castShadow = true
      m.receiveShadow = false
      m.frustumCulled = true
    }
    if (o.name.toLowerCase().includes('righthand')) rightHand.v = o as THREE.Object3D
  })
  obj.scale.setScalar(1.05)
  const mixer = new THREE.AnimationMixer(obj)
  const find = (key: string, fallback: number) => {
    const clip = rig.clips.find((c) => c.name.toLowerCase().includes(key)) ?? rig.clips[fallback]
    const a = mixer.clipAction(clip)
    a.enabled = true
    return a
  }
  const actions = {
    idle: find('idle', 0),
    walk: find('walk', 1),
    run: find('run', 2),
  }
  return { obj, mixer, actions, rightHand: rightHand.v }
}

// ------------------------------------------------------------------
// realistic car model (decimated ferrari.glb via scripts/build-car.mjs)
// ------------------------------------------------------------------
export interface CarRig {
  template: THREE.Group
  paint: THREE.MeshStandardMaterial
  accent: THREE.MeshStandardMaterial
  wheels: { name: string; front: boolean; pivot: THREE.Vector3 }[]
  length: number
  width: number
  height: number
  hubY: number // wheel radius in model space
}

export async function loadCar(): Promise<CarRig | null> {
  try {
    const gltf = await new Promise<any>((resolve, reject) => {
      new GLTFLoader().load('models/car.glb', resolve, undefined, reject)
    })
    const template = gltf.scene as THREE.Group
    let paint: THREE.MeshStandardMaterial | null = null
    let accent: THREE.MeshStandardMaterial | null = null
    template.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined
      if (!m) return
      if (m.name === 'paint') paint = m
      if (m.name === 'paint2') accent = m
      o.castShadow = true
      o.receiveShadow = false
    })
    if (!paint || !accent) throw new Error('car.glb missing paint materials')
    const wheels = ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'].map((name) => {
      const n = template.getObjectByName(name)
      if (!n) throw new Error('car.glb missing wheel ' + name)
      return { name, front: name.endsWith('_fl') || name.endsWith('_fr'), pivot: n.position.clone() }
    })
    const bb = new THREE.Box3().setFromObject(template)
    const size = bb.getSize(new THREE.Vector3())
    return {
      template,
      paint,
      accent,
      wheels,
      length: size.z,
      width: size.x,
      height: size.y,
      hubY: wheels[0].pivot.y,
    }
  } catch (err) {
    console.warn('car model failed to load, using procedural cars', err)
    return null
  }
}

// ------------------------------------------------------------------
// procedural canvas textures (no binary image assets)
// ------------------------------------------------------------------
function canvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas')
  c.width = c.height = size
  const ctx = c.getContext('2d')!
  return [c, ctx]
}
function tex(c: HTMLCanvasElement, repeat = false, srgb = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c)
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping }
  if (srgb) t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}
function noise(ctx: CanvasRenderingContext2D, size: number, alpha: number, light: boolean) {
  for (let i = 0; i < size * 6; i++) {
    const x = Math.random() * size, y = Math.random() * size
    ctx.fillStyle = light
      ? `rgba(255,255,255,${Math.random() * alpha})`
      : `rgba(0,0,0,${Math.random() * alpha})`
    ctx.fillRect(x, y, 2, 2)
  }
}

export interface BuildingTexSet { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture }
/**
 * Building atlas: left ~66% = facade window grid, right 34% = roof.
 * Box UVs are rewritten so side faces sample the facade, top/bottom the roof.
 */
export function makeBuildingTexture(cols: number, rows: number, style: 'glass' | 'stone'): BuildingTexSet {
  const S = 256
  const split = 168
  // ---- albedo ----
  const [c, ctx] = canvas(S)
  ctx.fillStyle = style === 'glass' ? '#b9c2cc' : '#cfc8bd'
  ctx.fillRect(0, 0, split, S)
  const cw = split / cols, ch = S / rows
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      const x = i * cw + cw * 0.18, y = j * ch + ch * 0.2
      const w = cw * 0.64, h = ch * 0.58
      const shade = 0.75 + Math.random() * 0.25
      ctx.fillStyle = `rgba(30,38,52,${shade})`
      ctx.fillRect(x, y, w, h)
      ctx.fillStyle = 'rgba(190,210,230,0.35)'
      ctx.fillRect(x, y, w, h * 0.3)
    }
  }
  noise(ctx, S, 0.06, false)
  ctx.fillStyle = '#4d4a45'
  ctx.fillRect(split, 0, S - split, S)
  noise(ctx, S, 0.1, true)
  ctx.fillStyle = 'rgba(0,0,0,0.35)'
  for (let i = 0; i < 5; i++) ctx.fillRect(split + 10 + Math.random() * 60, 20 + Math.random() * 200, 20, 14)
  const map = tex(c, true)
  // ---- emissive (lit windows at night) ----
  const [ce, ctxe] = canvas(S)
  ctxe.fillStyle = '#000'
  ctxe.fillRect(0, 0, S, S)
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      if (Math.random() < 0.45) continue
      const x = i * cw + cw * 0.18, y = j * ch + ch * 0.2
      ctxe.fillStyle = Math.random() < 0.7 ? '#ffd98c' : '#cfe4ff'
      ctxe.fillRect(x, y, cw * 0.64, ch * 0.58)
    }
  }
  const emissive = tex(ce, true)
  return { map, emissive }
}

export function makeRoadTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas(128)
  ctx.fillStyle = '#26282c'
  ctx.fillRect(0, 0, 128, 128)
  noise(ctx, 128, 0.09, true)
  // edge lines
  ctx.fillStyle = 'rgba(230,230,225,0.75)'
  ctx.fillRect(7, 0, 3, 128)
  ctx.fillRect(118, 0, 3, 128)
  // centre dashes (v repeats)
  ctx.fillStyle = 'rgba(235,225,180,0.8)'
  ctx.fillRect(61, 8, 6, 52)
  return tex(c, true)
}

export function makeAsphaltTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas(128)
  ctx.fillStyle = '#25272b'
  ctx.fillRect(0, 0, 128, 128)
  noise(ctx, 128, 0.1, true)
  return tex(c, true)
}

export function makeConcreteTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas(128)
  ctx.fillStyle = '#8d8a84'
  ctx.fillRect(0, 0, 128, 128)
  noise(ctx, 128, 0.08, true)
  ctx.strokeStyle = 'rgba(0,0,0,0.25)'
  ctx.strokeRect(0.5, 0.5, 127, 127)
  return tex(c, true)
}

export function makeGrassTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas(128)
  ctx.fillStyle = '#4c6b34'
  ctx.fillRect(0, 0, 128, 128)
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = `rgba(${40 + Math.random() * 40},${80 + Math.random() * 50},${30 + Math.random() * 30},0.5)`
    ctx.fillRect(Math.random() * 128, Math.random() * 128, 3, 3)
  }
  return tex(c, true)
}

export function makeGroundTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas(128)
  ctx.fillStyle = '#3a3d3f'
  ctx.fillRect(0, 0, 128, 128)
  noise(ctx, 128, 0.07, true)
  return tex(c, true)
}

/** radial soft dot used for sparks / muzzle / fire / explosion */
export function makeGlowTexture(r: number, g: number, b: number): THREE.CanvasTexture {
  const [c, ctx] = canvas(64)
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 31)
  grad.addColorStop(0, `rgba(${r},${g},${b},1)`)
  grad.addColorStop(0.4, `rgba(${r},${g},${b},0.55)`)
  grad.addColorStop(1, `rgba(${r},${g},${b},0)`)
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, 64, 64)
  return tex(c)
}

// shared dynamic materials whose emissive intensity follows the day/night cycle
export const sharedMats = {
  windowMats: [] as THREE.MeshStandardMaterial[],
  streetHead: new THREE.MeshStandardMaterial({ color: 0x2c2c30, emissive: new THREE.Color(0xffd9a0), emissiveIntensity: 0, roughness: 0.6 }),
  headlight: new THREE.MeshStandardMaterial({ color: 0xd8d8c8, emissive: new THREE.Color(0xfff2c8), emissiveIntensity: 0, roughness: 0.4 }),
  taillight: new THREE.MeshStandardMaterial({ color: 0x551515, emissive: new THREE.Color(0xff2a20), emissiveIntensity: 0, roughness: 0.4 }),
  sirenRed: new THREE.MeshStandardMaterial({ color: 0x550f0f, emissive: new THREE.Color(0xff2020), emissiveIntensity: 0.4 }),
  sirenBlue: new THREE.MeshStandardMaterial({ color: 0x0f1550, emissive: new THREE.Color(0x2040ff), emissiveIntensity: 0.4 }),
}
