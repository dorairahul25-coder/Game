import * as THREE from 'three'
import RAPIER from '@dimforge/rapier3d-compat'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import {
  makeBuildingTexture, makeRoadTexture, makeAsphaltTexture, makeConcreteTexture,
  makeGrassTexture, makeGroundTexture, sharedMats,
} from '../core/assets'
import { GROUPS } from '../core/physics'
import { rand, pick } from '../core/util'

// ---- city layout constants: 6x6 blocks ≈ 0.9 km² ----
export const GRID = 6
export const BLOCK = 140
export const ROAD = 16
export const PITCH = BLOCK + ROAD
export const HALF = (GRID * BLOCK + (GRID + 1) * ROAD) / 2 // 476

export const LANE_OFFSET = 3.0
export const PARKS: Array<[number, number]> = [[1, 4], [4, 1]]
export const POLICE_BLOCK: [number, number] = [3, 2]
export const HOSPITAL_BLOCK: [number, number] = [2, 3]
export const PARKING_BLOCK: [number, number] = [4, 4]

export interface BuildingDef {
  x: number; z: number; w: number; d: number; h: number
  cls: 'low' | 'mid' | 'tall'
  special?: 'police' | 'hospital'
}
export interface LaneNode { x: number; z: number }
export interface SwNode { x: number; z: number }

export interface City {
  group: THREE.Group
  buildings: BuildingDef[]
  roadXs: number[]
  roadZs: number[]
  laneNodes: LaneNode[][] // [ix][iz]
  swNodes: SwNode[]
  swAdj: number[][]
  parkingSpots: { x: number; z: number; yaw: number }[]
  policePos: THREE.Vector3
  hospitalPos: THREE.Vector3
  spawnPos: THREE.Vector3
  minimapCanvas: HTMLCanvasElement
}

export function blockMin(i: number): number { return -HALF + ROAD + i * PITCH }
export function blockCenter(i: number, j: number): { x: number; z: number } {
  return { x: blockMin(i) + BLOCK / 2, z: blockMin(j) + BLOCK / 2 }
}

function addFixedCuboid(phys: RAPIER.World, cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, groups: number) {
  const body = phys.createRigidBody(
    RAPIER.RigidBodyDesc.fixed().setTranslation(cx, cy, cz),
  )
  phys.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setFriction(0.9).setCollisionGroups(groups), body)
}

/** right-hand side unit vector for travel dir from->to (right = f × up) */
export function laneRight(fx: number, fz: number): { x: number; z: number } {
  // f=(fx,0,fz); f×up = (−fz*? ) computed: (fy*uz−fz*uy, fz*ux−fx*uz, fx*uy−fy*ux) = (−fz, 0, fx)
  return { x: -fz, z: fx }
}
/** position along segment from->to at param t, offset into the right-hand lane */
export function lanePoint(from: LaneNode, to: LaneNode, t: number): { x: number; z: number } {
  const dx = to.x - from.x, dz = to.z - from.z
  const len = Math.hypot(dx, dz) || 1
  const r = laneRight(dx / len, dz / len)
  return { x: from.x + dx * t + r.x * LANE_OFFSET, z: from.z + dz * t + r.z * LANE_OFFSET }
}

export function buildCity(scene: THREE.Scene, phys: RAPIER.World): City {
  const group = new THREE.Group()
  scene.add(group)

  const roadXs: number[] = []
  const roadZs: number[] = []
  for (let i = 0; i <= GRID; i++) {
    roadXs.push(-HALF + ROAD / 2 + i * PITCH)
    roadZs.push(-HALF + ROAD / 2 + i * PITCH)
  }

  const buildings: BuildingDef[] = []
  const parks = new Set(PARKS.map(([i, j]) => `${i},${j}`))

  // ---------------- ground ----------------
  const groundTex = makeGroundTexture()
  groundTex.repeat.set(60, 60)
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(1400, 1400),
    new THREE.MeshStandardMaterial({ map: groundTex, roughness: 0.95, color: 0x9fa0a2 }),
  )
  ground.rotation.x = -Math.PI / 2
  ground.receiveShadow = true
  group.add(ground)
  addFixedCuboid(phys, 0, -0.5, 0, 700, 0.5, 700, GROUPS.world)

  // ---------------- roads ----------------
  const roadTex = makeRoadTexture()
  const roadMat = new THREE.MeshStandardMaterial({ map: roadTex, roughness: 0.92, color: 0xb8b8b8 })
  const segGeoms: THREE.BufferGeometry[] = []
  const vTile = 140 / 12
  for (let i = 0; i <= GRID; i++) {
    for (let j = 0; j < GRID; j++) {
      const zc = roadZs[j] + ROAD / 2 + BLOCK / 2
      const g = new THREE.PlaneGeometry(ROAD, BLOCK).rotateX(-Math.PI / 2)
      scaleUV(g, 1, vTile)
      g.translate(roadXs[i], 0.02, zc)
      segGeoms.push(g)
      const xc = roadXs[j] + ROAD / 2 + BLOCK / 2
      const g2 = new THREE.PlaneGeometry(ROAD, BLOCK).rotateX(-Math.PI / 2).rotateY(Math.PI / 2)
      scaleUV(g2, 1, vTile)
      g2.translate(xc, 0.02, roadZs[i])
      segGeoms.push(g2)
    }
  }
  const roadMesh = new THREE.Mesh(mergeGeometries(segGeoms)!, roadMat)
  roadMesh.receiveShadow = true
  group.add(roadMesh)

  const asphaltTex = makeAsphaltTexture()
  const xingGeoms: THREE.BufferGeometry[] = []
  for (let i = 0; i <= GRID; i++) {
    for (let j = 0; j <= GRID; j++) {
      const g = new THREE.PlaneGeometry(ROAD, ROAD).rotateX(-Math.PI / 2)
      g.translate(roadXs[i], 0.02, roadZs[j])
      xingGeoms.push(g)
    }
  }
  const xingMesh = new THREE.Mesh(
    mergeGeometries(xingGeoms)!,
    new THREE.MeshStandardMaterial({ map: asphaltTex, roughness: 0.92, color: 0xb8b8b8 }),
  )
  xingMesh.receiveShadow = true
  group.add(xingMesh)

  // ---------------- block platforms (sidewalks) ----------------
  const concTex = makeConcreteTexture()
  concTex.repeat.set(12, 12)
  const grassTex = makeGrassTexture()
  grassTex.repeat.set(12, 12)
  const platGeo = new THREE.BoxGeometry(1, 0.24, 1)
  const platConc = new THREE.InstancedMesh(
    platGeo, new THREE.MeshStandardMaterial({ map: concTex, roughness: 0.9, color: 0xc4c4c4 }), GRID * GRID - PARKS.length,
  )
  const platGrass = new THREE.InstancedMesh(
    platGeo, new THREE.MeshStandardMaterial({ map: grassTex, roughness: 0.95, color: 0xcfcfcf }), PARKS.length,
  )
  platConc.castShadow = platConc.receiveShadow = true
  platGrass.receiveShadow = true
  const m4 = new THREE.Matrix4()
  let ci = 0, gi = 0
  for (let i = 0; i < GRID; i++) {
    for (let j = 0; j < GRID; j++) {
      const cx = blockCenter(i, j).x, cz = blockCenter(i, j).z
      m4.makeScale(BLOCK, 1, BLOCK)
      m4.setPosition(cx, 0, cz)
      if (parks.has(`${i},${j}`)) platGrass.setMatrixAt(gi++, m4)
      else platConc.setMatrixAt(ci++, m4)
      addFixedCuboid(phys, cx, 0, cz, BLOCK / 2, 0.12, BLOCK / 2, GROUPS.platform)
    }
  }
  group.add(platConc, platGrass)

  // ---------------- buildings ----------------
  const TINTS = [0xe4ddd2, 0xd2c8ba, 0xb9bec6, 0xc6bab2, 0xaab2bc, 0xd8cdb8, 0xbfae9e]
  const specialBlocks = new Set([POLICE_BLOCK.join(','), HOSPITAL_BLOCK.join(','), PARKING_BLOCK.join(','), ...parks])

  for (let i = 0; i < GRID; i++) {
    for (let j = 0; j < GRID; j++) {
      const key = `${i},${j}`
      if (parks.has(key)) continue
      const { x: cx0, z: cz0 } = blockCenter(i, j)
      const x0 = blockMin(i) + 4, x1 = blockMin(i) + BLOCK - 4
      const z0 = blockMin(j) + 4, z1 = blockMin(j) + BLOCK - 4
      const distC = Math.max(Math.abs(i - 2.5), Math.abs(j - 2.5))
      const push = (x: number, z: number, w: number, d: number, h: number, special?: 'police' | 'hospital') => {
        buildings.push({
          x, z, w, d, h,
          cls: h >= 32 ? 'tall' : h >= 10 ? 'mid' : 'low',
          special,
        })
      }
      if (key === POLICE_BLOCK.join(',')) {
        push(cx0, cz0, 44, 40, 18, 'police')
        continue
      }
      if (key === HOSPITAL_BLOCK.join(',')) {
        push(cx0, cz0, 38, 38, 26, 'hospital')
        continue
      }
      if (specialBlocks.has(key)) continue // parking lot: open
      if (distC <= 0.9) {
        // downtown: one tower
        const w = rand(44, 62), d = rand(44, 62), h = rand(42, 74)
        const x = THREE.MathUtils.clamp(cx0 + rand(-8, 8), x0 + w / 2, x1 - w / 2)
        const z = THREE.MathUtils.clamp(cz0 + rand(-8, 8), z0 + d / 2, z1 - d / 2)
        push(x, z, w, d, h)
      } else if (distC <= 1.9) {
        // mid ring: 2x2 cells
        for (let a = 0; a < 2; a++) {
          for (let b = 0; b < 2; b++) {
            if (Math.random() < 0.3) continue
            const w = rand(28, 46), d = rand(28, 46), h = rand(11, 30)
            const gx = x0 + 8 + a * (BLOCK - 30) + rand(-4, 4)
            const gz = z0 + 8 + b * (BLOCK - 30) + rand(-4, 4)
            push(
              THREE.MathUtils.clamp(gx, x0 + w / 2, x1 - w / 2),
              THREE.MathUtils.clamp(gz, z0 + d / 2, z1 - d / 2),
              w, d, h,
            )
          }
        }
      } else {
        // outskirts: 3x3 low buildings
        for (let a = 0; a < 3; a++) {
          for (let b = 0; b < 3; b++) {
            if (Math.random() < 0.42) continue
            const w = rand(13, 24), d = rand(13, 24), h = rand(5, 12)
            const gx = x0 + 7 + a * ((BLOCK - 26) / 2) + rand(-3, 3)
            const gz = z0 + 7 + b * ((BLOCK - 26) / 2) + rand(-3, 3)
            push(
              THREE.MathUtils.clamp(gx, x0 + w / 2, x1 - w / 2),
              THREE.MathUtils.clamp(gz, z0 + d / 2, z1 - d / 2),
              w, d, h,
            )
          }
        }
      }
    }
  }

  // instanced meshes per class, with facade/roof UV atlas
  const clsGeos: Record<string, THREE.BufferGeometry> = {}
  const clsTex: Record<string, { map: THREE.Texture; emissive: THREE.Texture }> = {}
  const densities: Record<string, [number, number, 'glass' | 'stone']> = {
    low: [5, 3, 'stone'],
    mid: [7, 8, 'glass'],
    tall: [8, 16, 'glass'],
  }
  for (const cls of ['low', 'mid', 'tall'] as const) {
    const g = new THREE.BoxGeometry(1, 1, 1)
    rewriteBoxUV(g)
    clsGeos[cls] = g
    const [cols, rows, style] = densities[cls]
    const t = makeBuildingTexture(cols, rows, style)
    clsTex[cls] = t
    const mat = new THREE.MeshStandardMaterial({
      map: t.map,
      emissiveMap: t.emissive,
      emissive: 0xffffff,
      emissiveIntensity: 0,
      roughness: 0.85,
      color: 0xffffff,
    })
    sharedMats.windowMats.push(mat)
    const list = buildings.filter((b) => b.cls === cls)
    if (!list.length) continue
    const inst = new THREE.InstancedMesh(g, mat, list.length)
    inst.castShadow = inst.receiveShadow = true
    const col = new THREE.Color()
    list.forEach((b, idx) => {
      m4.makeScale(b.w, b.h, b.d)
      m4.setPosition(b.x, b.h / 2, b.z)
      inst.setMatrixAt(idx, m4)
      const special = b.special === 'police' ? 0x51607e : b.special === 'hospital' ? 0xf0f0f2 : pick(TINTS)
      col.set(special)
      inst.setColorAt(idx, col)
      addFixedCuboid(phys, b.x, b.h / 2, b.z, b.w / 2, b.h / 2, b.d / 2, GROUPS.world)
    })
    group.add(inst)
  }

  // ---------------- streetlights ----------------
  {
    const poleGeo = new THREE.CylinderGeometry(0.09, 0.11, 5.6, 6)
    const headGeo = new THREE.BoxGeometry(0.85, 0.16, 0.34)
    const pos: { x: number; z: number; rx: number; rz: number }[] = []
    const addLights = (along: 'z' | 'x') => {
      for (let i = 0; i <= GRID; i++) {
        const start = -HALF + ROAD + 14
        const end = HALF - ROAD - 14
        for (let s = start; s <= end; s += 56) {
          const side = Math.random() < 0.5 ? -1 : 1
          const off = side * (ROAD / 2 - 0.8)
          if (along === 'z') pos.push({ x: roadXs[i] + off, z: s, rx: side * -0.8, rz: 0 })
          else pos.push({ x: s, z: roadZs[i] + off, rx: 0, rz: side * -0.8 })
        }
      }
    }
    addLights('z')
    addLights('x')
    const poles = new THREE.InstancedMesh(poleGeo, new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.7, metalness: 0.4 }), pos.length)
    const heads = new THREE.InstancedMesh(headGeo, sharedMats.streetHead, pos.length)
    poles.castShadow = true
    pos.forEach((p, idx) => {
      m4.identity().setPosition(p.x, 2.8, p.z)
      poles.setMatrixAt(idx, m4)
      m4.makeRotationY(p.rx !== 0 ? Math.PI / 2 : 0)
      m4.setPosition(p.x + p.rx, 5.55, p.z + p.rz)
      heads.setMatrixAt(idx, m4)
    })
    group.add(poles, heads)
  }

  // ---------------- trees in parks ----------------
  {
    const trunkGeo = new THREE.CylinderGeometry(0.13, 0.2, 1.8, 6)
    const leafGeo = new THREE.IcosahedronGeometry(1.7, 0)
    const spots: { x: number; z: number; s: number }[] = []
    for (const [i, j] of PARKS) {
      const { x: cx, z: cz } = blockCenter(i, j)
      for (let k = 0; k < 18; k++) {
        spots.push({ x: cx + rand(-58, 58), z: cz + rand(-58, 58), s: rand(0.8, 1.5) })
      }
    }
    const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: 0x5a4232, roughness: 0.9 }), spots.length)
    const leaves = new THREE.InstancedMesh(leafGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }), spots.length)
    trunks.castShadow = leaves.castShadow = true
    const col = new THREE.Color()
    spots.forEach((p, idx) => {
      m4.identity().makeScale(p.s, p.s, p.s).setPosition(p.x, 0.9 * p.s + 0.12, p.z)
      trunks.setMatrixAt(idx, m4)
      m4.identity().makeScale(p.s, p.s * rand(0.9, 1.3), p.s).setPosition(p.x, 2.6 * p.s + 0.12, p.z)
      leaves.setMatrixAt(idx, m4)
      col.setHSL(0.26 + rand(-0.04, 0.04), 0.45, rand(0.28, 0.4))
      leaves.setColorAt(idx, col)
    })
    group.add(trunks, leaves)
  }

  // ---------------- perimeter barriers + walls ----------------
  {
    const geo = new THREE.BoxGeometry(4, 1.2, 0.9)
    const perSide = Math.ceil((HALF * 2) / 4.1)
    const count = perSide * 4
    const mat = new THREE.MeshStandardMaterial({ color: 0xb0b0aa, roughness: 0.9 })
    const inst = new THREE.InstancedMesh(geo, mat, count)
    inst.castShadow = true
    let idx = 0
    for (let s = 0; s < 4; s++) {
      for (let k = 0; k < perSide; k++) {
        const t = -HALF + 2 + k * 4.1
        let x = 0, z = 0, rot = 0
        if (s === 0) { x = t; z = -HALF - 1.2; rot = 0 }
        else if (s === 1) { x = t; z = HALF + 1.2; rot = 0 }
        else if (s === 2) { x = -HALF - 1.2; z = t; rot = Math.PI / 2 }
        else { x = HALF + 1.2; z = t; rot = Math.PI / 2 }
        m4.makeRotationY(rot).setPosition(x, 0.6, z)
        inst.setMatrixAt(idx++, m4)
      }
    }
    group.add(inst)
    addFixedCuboid(phys, 0, 3, -HALF - 2, HALF + 6, 3, 1, GROUPS.world)
    addFixedCuboid(phys, 0, 3, HALF + 2, HALF + 6, 3, 1, GROUPS.world)
    addFixedCuboid(phys, -HALF - 2, 3, 0, 1, 3, HALF + 6, GROUPS.world)
    addFixedCuboid(phys, HALF + 2, 3, 0, 1, 3, HALF + 6, GROUPS.world)
  }

  // ---------------- lane graph (road centres at intersections) ----------------
  const laneNodes: LaneNode[][] = roadXs.map((x) => roadZs.map((z) => ({ x, z })))

  // ---------------- sidewalk graph ----------------
  const swNodes: SwNode[] = []
  const swAdj: number[][] = []
  const blockNodeIds = new Map<string, number>()
  const M = 1.5
  const addNode = (x: number, z: number): number => {
    swNodes.push({ x, z })
    swAdj.push([])
    return swNodes.length - 1
  }
  const link = (a: number, b: number) => {
    swAdj[a].push(b)
    swAdj[b].push(a)
  }
  for (let i = 0; i < GRID; i++) {
    for (let j = 0; j < GRID; j++) {
      const x0 = blockMin(i) + M, x1 = blockMin(i) + BLOCK - M
      const z0 = blockMin(j) + M, z1 = blockMin(j) + BLOCK - M
      const cx = blockCenter(i, j).x, cz = blockCenter(i, j).z
      // ring order: corners + edge midpoints
      const ids = [
        addNode(x0, z0), addNode(cx, z0), addNode(x1, z0), addNode(x1, cz),
        addNode(x1, z1), addNode(cx, z1), addNode(x0, z1), addNode(x0, cz),
      ]
      for (let k = 0; k < 8; k++) link(ids[k], ids[(k + 1) % 8])
      blockNodeIds.set(`${i},${j},0`, ids[0])
      blockNodeIds.set(`${i},${j},2`, ids[2])
      blockNodeIds.set(`${i},${j},4`, ids[4])
      blockNodeIds.set(`${i},${j},6`, ids[6])
    }
  }
  // crosswalks across roads
  for (let i = 0; i < GRID; i++) {
    for (let j = 0; j < GRID; j++) {
      if (i + 1 < GRID) {
        link(blockNodeIds.get(`${i},${j},2`)!, blockNodeIds.get(`${i + 1},${j},0`)!)
        link(blockNodeIds.get(`${i},${j},4`)!, blockNodeIds.get(`${i + 1},${j},6`)!)
      }
      if (j + 1 < GRID) {
        link(blockNodeIds.get(`${i},${j},6`)!, blockNodeIds.get(`${i},${j + 1},0`)!)
        link(blockNodeIds.get(`${i},${j},4`)!, blockNodeIds.get(`${i},${j + 1},2`)!)
      }
    }
  }

  // ---------------- parking spots ----------------
  const parkingSpots: { x: number; z: number; yaw: number }[] = []
  for (let i = 0; i <= GRID; i++) {
    for (let s = -HALF + ROAD + 22; s < HALF - ROAD - 18; s += 36) {
      if (Math.random() < 0.5) continue
      const side = Math.random() < 0.5 ? -1 : 1
      parkingSpots.push({ x: roadXs[i] + side * (ROAD / 2 - 1.75), z: s, yaw: Math.random() < 0.5 ? 0 : Math.PI })
      parkingSpots.push({ x: s, z: roadZs[i] + side * (ROAD / 2 - 1.75), yaw: Math.random() < 0.5 ? Math.PI / 2 : -Math.PI / 2 })
    }
  }
  {
    const { x: px, z: pz } = blockCenter(PARKING_BLOCK[0], PARKING_BLOCK[1])
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 8; col++) {
        parkingSpots.push({ x: px - 55 + col * 15.5, z: pz - 32 + row * 28, yaw: row % 2 ? Math.PI / 2 : -Math.PI / 2 })
      }
    }
  }

  const policePos = new THREE.Vector3(blockCenter(POLICE_BLOCK[0], POLICE_BLOCK[1]).x, 0.12, blockMin(POLICE_BLOCK[1]) - 3)
  const hospitalPos = new THREE.Vector3(blockCenter(HOSPITAL_BLOCK[0], HOSPITAL_BLOCK[1]).x, 0.12, blockMin(HOSPITAL_BLOCK[1]) - 3)
  const spawnPos = new THREE.Vector3(blockMin(3) + 3, 0.12, blockMin(3) + 3)

  const minimapCanvas = renderMinimap(buildings, parks)

  return {
    group, buildings, roadXs, roadZs, laneNodes, swNodes, swAdj,
    parkingSpots, policePos, hospitalPos, spawnPos, minimapCanvas,
  }
}

function scaleUV(g: THREE.BufferGeometry, su: number, sv: number) {
  const uv = g.attributes.uv as THREE.BufferAttribute
  for (let k = 0; k < uv.count; k++) {
    uv.setXY(k, uv.getX(k) * su, uv.getY(k) * sv)
  }
}

/** sides of the box sample the facade atlas region, top/bottom the roof region */
function rewriteBoxUV(g: THREE.BoxGeometry) {
  const uv = g.attributes.uv as THREE.BufferAttribute
  const FACADE = 168 / 256
  const RU0 = 0.68, RU1 = 0.98, RV0 = 0.12, RV1 = 0.88
  for (let f = 0; f < 6; f++) {
    const isRoof = f === 2 || f === 3
    for (let k = 0; k < 4; k++) {
      const i = f * 4 + k
      const u = uv.getX(i), v = uv.getY(i)
      if (isRoof) uv.setXY(i, RU0 + (RU1 - RU0) * u, RV0 + (RV1 - RV0) * v)
      else uv.setXY(i, u * FACADE, v)
    }
  }
}

function renderMinimap(buildings: BuildingDef[], parks: Set<string>): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = c.height = 1000
  const ctx = c.getContext('2d')!
  const s = 1000 / (HALF * 2)
  const X = (x: number) => (x + HALF) * s
  ctx.fillStyle = '#0d1013'
  ctx.fillRect(0, 0, 1000, 1000)
  // roads
  ctx.fillStyle = '#3d434c'
  for (let i = 0; i <= GRID; i++) {
    ctx.fillRect(X(-HALF + i * PITCH), 0, ROAD * s, 1000)
    ctx.fillRect(0, X(-HALF + i * PITCH), 1000, ROAD * s)
  }
  // platforms
  for (let i = 0; i < GRID; i++) {
    for (let j = 0; j < GRID; j++) {
      ctx.fillStyle = parks.has(`${i},${j}`) ? '#1d3a22' : '#191d22'
      ctx.fillRect(X(blockMin(i)), X(blockMin(j)), BLOCK * s, BLOCK * s)
    }
  }
  // buildings
  for (const b of buildings) {
    ctx.fillStyle = b.special === 'police' ? '#3d5a8c' : b.special === 'hospital' ? '#8c3d3d' : b.cls === 'tall' ? '#39424e' : b.cls === 'mid' ? '#2e3540' : '#262c33'
    ctx.fillRect(X(b.x - b.w / 2), X(b.z - b.d / 2), b.w * s, b.d * s)
  }
  return c
}
