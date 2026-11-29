// Build pipeline: ferrari.glb (Draco, 356k tris, front=-Z) -> public/models/car.glb
// (plain glTF, ~45k tris, front=+Z, ground y=0, length 4.4m)
// Usage: node scripts/build-car.mjs
import { createRequire } from 'module'
import fs from 'fs'
const require = createRequire(import.meta.url)
const { createDecoderModule } = require('draco3d')
const { MeshoptSimplifier } = require('meshoptimizer')

const SRC = '/tmp/threejs/examples/models/gltf/ferrari.glb'
const OUT = new URL('../public/models/car.glb', import.meta.url).pathname
const TARGET_TRIS = 45000
const TARGET_LEN = 4.4

// ---------- read GLB ----------
const glb = fs.readFileSync(SRC)
const jsonLen = glb.readUInt32LE(12)
const j = JSON.parse(glb.slice(20, 20 + jsonLen).toString())
const binStart = 20 + jsonLen + 8
const bin = glb.subarray(binStart, binStart + glb.readUInt32LE(20 + jsonLen))

// ---------- node world matrices ----------
import * as THREE from 'three'
const nodeWorld = new Array(j.nodes.length)
{
  const I = new THREE.Matrix4()
  const stack = j.scenes[j.scene || 0].nodes.map((i) => [i, I.clone()])
  const q = new THREE.Quaternion()
  const t = new THREE.Vector3()
  const s = new THREE.Vector3()
  const m = new THREE.Matrix4()
  while (stack.length) {
    const [i, parent] = stack.pop()
    const n = j.nodes[i]
    if (n.matrix) m.fromArray(n.matrix)
    else {
      q.set(...(n.rotation || [0, 0, 0, 1]))
      t.set(...(n.translation || [0, 0, 0]))
      s.set(...(n.scale || [1, 1, 1]))
      m.compose(t, q, s)
    }
    m.premultiply(parent)
    nodeWorld[i] = m
    for (const c of n.children || []) stack.push([c, m.clone()])
  }
}

// ---------- wheel detection ----------
const wheelNames = ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr']
const wheelRootIdx = new Map()
j.nodes.forEach((n, i) => { if (wheelNames.includes(n.name)) wheelRootIdx.set(i, n.name) })
const parentOf = new Map()
j.nodes.forEach((n, i) => (n.children || []).forEach((c) => parentOf.set(c, i)))
function wheelOfNode(i) {
  let k = i
  while (k !== undefined) {
    if (wheelRootIdx.has(k)) return wheelRootIdx.get(k)
    k = parentOf.get(k)
  }
  return null
}

// ---------- material grouping ----------
const MATMAP = {
  Body_Color: 'paint',
  _0098_DodgerBlue: 'paint2',
  Ferrari_Yellow: 'paint2',
  Glass_Gray: 'glass',
  Taillight_Glass: 'glassRed',
  Projector_Glass: 'glassClear',
  Turn_Signal_LED: 'glassClear',
  metal_gray: 'metal',
  metal_chrome: 'metal',
  Tires: 'rubber',
}

// ---------- decode draco primitives ----------
const draco = await createDecoderModule()
const decoder = new draco.Decoder()

function decodePrimitive(prim) {
  const ext = prim.extensions && prim.extensions.KHR_draco_mesh_compression
  if (!ext) throw new Error('non-draco primitive found')
  const bv = j.bufferViews[ext.bufferView]
  const off = bin.byteOffset + (bv.byteOffset || 0)
  const bytes = new Int8Array(bin.buffer, off, bv.byteLength)
  const mesh = new draco.Mesh()
  const status = decoder.DecodeArrayToMesh(bytes, bytes.length, mesh)
  if (!status.ok() || mesh.ptr === 0) throw new Error('draco decode failed: ' + status.error_msg())
  const numPoints = mesh.num_points()

  const getAttr = (semantic) => {
    const attr = decoder.GetAttributeByUniqueId(mesh, ext.attributes[semantic])
    const itemSize = attr.num_components()
    const byteLen = numPoints * itemSize * 4
    const ptr = draco._malloc(byteLen)
    decoder.GetAttributeDataArrayForAllPoints(mesh, attr, draco.DT_FLOAT32, byteLen, ptr)
    const arr = new Float32Array(draco.HEAPF32.buffer, ptr, numPoints * itemSize).slice()
    draco._free(ptr)
    return arr
  }
  const pos = getAttr('POSITION')
  const nor = getAttr('NORMAL')
  const numIndices = mesh.num_faces() * 3
  const iptr = draco._malloc(numIndices * 4)
  decoder.GetTrianglesUInt32Array(mesh, numIndices * 4, iptr)
  const idx = new Uint32Array(draco.HEAPF32.buffer, iptr, numIndices).slice()
  draco._free(iptr)
  draco.destroy(mesh)
  return { pos, nor, idx }
}

const parts = []
for (let ni = 0; ni < j.nodes.length; ni++) {
  const n = j.nodes[ni]
  if (n.mesh === undefined) continue
  const wheel = wheelOfNode(ni)
  for (const prim of j.meshes[n.mesh].primitives) {
    const matName = j.materials[prim.material] ? j.materials[prim.material].name : ''
    parts.push({ nodeWorld: nodeWorld[ni], wheel, mat: MATMAP[matName] || 'dark', ...decodePrimitive(prim) })
  }
}
console.log('decoded parts:', parts.length)

// ---------- normalization: rotY(180) -> center xz -> ground y=0 -> scale ----------
// rotated coords: x'=-x, z'=-z
let minX = 1e9, minY = 1e9, minZ = 1e9, maxX = -1e9, maxZ = -1e9
const tv = new THREE.Vector3()
for (const p of parts) {
  for (let i = 0; i < p.pos.length; i += 3) {
    tv.set(p.pos[i], p.pos[i + 1], p.pos[i + 2]).applyMatrix4(p.nodeWorld)
    const rx = -tv.x, rz = -tv.z, ry = tv.y
    if (rx < minX) minX = rx
    if (rx > maxX) maxX = rx
    if (ry < minY) minY = ry
    if (rz < minZ) minZ = rz
    if (rz > maxZ) maxZ = rz
  }
}
const scale = TARGET_LEN / (maxZ - minZ)
const cx = (minX + maxX) / 2
const cz = (minZ + maxZ) / 2
console.log(`bbox (rotated): x [${minX.toFixed(2)}, ${maxX.toFixed(2)}], z [${minZ.toFixed(2)}, ${maxZ.toFixed(2)}], scale ${scale.toFixed(3)}`)

function xformPos(m, x, y, z, out) {
  tv.set(x, y, z).applyMatrix4(m)
  out[0] = (-tv.x - cx) * scale
  out[1] = (tv.y - minY) * scale
  out[2] = (-tv.z - cz) * scale
  return out
}
function xformNrm(m, x, y, z, out) {
  const e = m.elements
  const nx = e[0] * x + e[4] * y + e[8] * z
  const ny = e[1] * x + e[5] * y + e[9] * z
  const nz = e[2] * x + e[6] * y + e[10] * z
  out[0] = -nx; out[1] = ny; out[2] = -nz
  const l = Math.hypot(out[0], out[1], out[2]) || 1
  out[0] /= l; out[1] /= l; out[2] /= l
  return out
}

const wheelPivots = {}
for (const [i, name] of wheelRootIdx) {
  const n = j.nodes[i]
  tv.set(...(n.translation || [0, 0, 0]))
  wheelPivots[name] = { x: (-tv.x - cx) * scale, y: (tv.y - minY) * scale, z: (-tv.z - cz) * scale }
}
console.log('wheel pivots:', JSON.stringify(wheelPivots))

// ---------- group / compact / simplify ----------
await MeshoptSimplifier.ready
const groups = new Map()
for (const p of parts) {
  const key = p.wheel ? `${p.wheel}|${p.mat}` : p.mat
  if (!groups.has(key)) groups.set(key, [])
  groups.get(key).push(p)
}
let totalIn = 0
for (const p of parts) totalIn += p.idx.length / 3

const tmp = [0, 0, 0]
const outMeshes = []
let totalOut = 0
for (const [key, plist] of groups) {
  const P = [], N = [], I = []
  let vbase = 0
  for (const p of plist) {
    const remap = new Map()
    for (let k = 0; k < p.idx.length; k++) {
      const old = p.idx[k]
      let nw = remap.get(old)
      if (nw === undefined) {
        xformPos(p.nodeWorld, p.pos[old * 3], p.pos[old * 3 + 1], p.pos[old * 3 + 2], tmp)
        P.push(tmp[0], tmp[1], tmp[2])
        xformNrm(p.nodeWorld, p.nor[old * 3], p.nor[old * 3 + 1], p.nor[old * 3 + 2], tmp)
        N.push(tmp[0], tmp[1], tmp[2])
        nw = vbase++
        remap.set(old, nw)
      }
      I.push(nw)
    }
  }
  let indices = new Uint32Array(I)
  let positions = new Float32Array(P)
  let normals = new Float32Array(N)
  const tris = indices.length / 3
  const isWheel = key.includes('|')
  const baseMat = isWheel ? key.split('|')[1] : key
  const BUDGETS = { paint: 12000, paint2: 3000, glass: 3000, glassRed: 2500, glassClear: 2000, metal: 5000, dark: 6000, rubber: 1000 }
  let budgetTris = isWheel ? (baseMat === 'rubber' ? 1000 : 2000) : (BUDGETS[baseMat] ?? 4000)
  const budget = budgetTris * 3
  if (tris > budget) {
    // 1) quality pass (keeps part borders)
    let simplified = MeshoptSimplifier.simplify(
      indices, positions, 3, Math.floor(budget / 3) * 3, 0.1, [],
    )[0]
    // 2) sloppy pass merges across part borders to force the budget
    const target = Math.floor(budget / 3) * 3
    if (simplified.length > target) {
      simplified = MeshoptSimplifier.simplifySloppy(simplified, positions, 3, null, target, 1.0)[0]
    }
    const remap2 = new Map()
    const P2 = [], N2 = []
    const I2 = new Uint32Array(simplified.length)
    let v2 = 0
    for (let k = 0; k < simplified.length; k++) {
      const old = simplified[k]
      let nw = remap2.get(old)
      if (nw === undefined) {
        P2.push(positions[old * 3], positions[old * 3 + 1], positions[old * 3 + 2])
        N2.push(normals[old * 3], normals[old * 3 + 1], normals[old * 3 + 2])
        nw = v2++
        remap2.set(old, nw)
      }
      I2[k] = nw
    }
    positions = new Float32Array(P2)
    normals = new Float32Array(N2)
    indices = I2
    console.log(`simplify ${key}: target ${budgetTris} tris, ${tris} -> ${indices.length / 3} tris`)
  }
  totalOut += indices.length / 3
  outMeshes.push({ name: key, mat: key.includes('|') ? key.split('|')[1] : key, positions, normals, indices })
}
console.log('groups:', outMeshes.map((m) => `${m.name}=${m.indices.length / 3}`).join(', '))
console.log(`total tris: ${totalIn} -> ${totalOut}`)

// ---------- emit GLB ----------
const MATS = [
  { name: 'paint', pbrMetallicRoughness: { baseColorFactor: [0.8, 0.1, 0.1, 1], metallicFactor: 0.85, roughnessFactor: 0.38 } },
  { name: 'paint2', pbrMetallicRoughness: { baseColorFactor: [0.75, 0.75, 0.78, 1], metallicFactor: 0.6, roughnessFactor: 0.5 } },
  { name: 'glass', pbrMetallicRoughness: { baseColorFactor: [0.05, 0.06, 0.08, 1], metallicFactor: 0.9, roughnessFactor: 0.12 } },
  { name: 'glassRed', pbrMetallicRoughness: { baseColorFactor: [0.4, 0.03, 0.03, 1], metallicFactor: 0.6, roughnessFactor: 0.2 } },
  { name: 'glassClear', pbrMetallicRoughness: { baseColorFactor: [0.85, 0.85, 0.8, 1], metallicFactor: 0.7, roughnessFactor: 0.25 } },
  { name: 'metal', pbrMetallicRoughness: { baseColorFactor: [0.72, 0.73, 0.75, 1], metallicFactor: 1.0, roughnessFactor: 0.3 } },
  { name: 'rubber', pbrMetallicRoughness: { baseColorFactor: [0.055, 0.055, 0.06, 1], metallicFactor: 0.0, roughnessFactor: 0.95 } },
  { name: 'dark', pbrMetallicRoughness: { baseColorFactor: [0.07, 0.07, 0.08, 1], metallicFactor: 0.2, roughnessFactor: 0.85 } },
]
const matIndex = Object.fromEntries(MATS.map((m, i) => [m.name, i]))

const bufferViews = []
const buffers = []
let byteLen = 0
function pushView(typedArr) {
  const pad = (4 - (byteLen % 4)) % 4
  if (pad) { buffers.push(Buffer.alloc(pad)); byteLen += pad }
  const b = Buffer.from(typedArr.buffer, typedArr.byteOffset, typedArr.byteLength)
  const vi = bufferViews.length
  bufferViews.push({ buffer: 0, byteOffset: byteLen, byteLength: b.length })
  buffers.push(b)
  byteLen += b.length
  return vi
}

const accessors = []
const meshDefs = []
const finalNodes = []
const sceneChildren = []

function emitMeshNode(name, mesh, translation) {
  const pv = pushView(mesh.positions)
  const nv = pushView(mesh.normals)
  const iv = pushView(mesh.indices)
  const mn = [1e9, 1e9, 1e9]
  const mx = [-1e9, -1e9, -1e9]
  for (let i = 0; i < mesh.positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = mesh.positions[i + k]
      if (v < mn[k]) mn[k] = v
      if (v > mx[k]) mx[k] = v
    }
  }
  const pi = accessors.length
  accessors.push(
    { bufferView: pv, componentType: 5126, count: mesh.positions.length / 3, type: 'VEC3', min: mn, max: mx },
    { bufferView: nv, componentType: 5126, count: mesh.normals.length / 3, type: 'VEC3' },
    { bufferView: iv, componentType: 5125, count: mesh.indices.length, type: 'SCALAR' },
  )
  const mi = meshDefs.length
  meshDefs.push({ name, primitives: [{ attributes: { POSITION: pi, NORMAL: pi + 1 }, indices: pi + 2, material: matIndex[mesh.mat] }] })
  const ni = finalNodes.length
  finalNodes.push({ name, mesh: mi, ...(translation ? { translation: [translation.x, translation.y, translation.z] } : {}) })
  return ni
}

for (const om of outMeshes) {
  if (!om.name.includes('|')) sceneChildren.push(emitMeshNode(om.name, om, null))
}
for (const wname of wheelNames) {
  const pivot = wheelPivots[wname]
  const childIdx = []
  for (const om of outMeshes) {
    if (om.name.startsWith(wname + '|')) childIdx.push(emitMeshNode(om.name, om, null))
  }
  sceneChildren.push(finalNodes.length)
  finalNodes.push({ name: wname, translation: [pivot.x, pivot.y, pivot.z], children: childIdx })
}

const gltf = {
  asset: { version: '2.0', generator: 'mini-heat build pipeline' },
  scene: 0,
  scenes: [{ nodes: sceneChildren }],
  nodes: finalNodes,
  meshes: meshDefs,
  accessors,
  bufferViews,
  buffers: [{ byteLength: byteLen }],
  materials: MATS,
}

const binPad = (4 - (byteLen % 4)) % 4
const binData = Buffer.concat([...buffers, Buffer.alloc(binPad)])
const jsonStr = Buffer.from(JSON.stringify(gltf))
const jsonPad = (4 - (jsonStr.length % 4)) % 4
const total = 12 + 8 + jsonStr.length + jsonPad + 8 + binData.length

const out = Buffer.alloc(total)
out.writeUInt32LE(0x46546C67, 0)
out.writeUInt32LE(2, 4)
out.writeUInt32LE(total, 8)
out.writeUInt32LE(jsonStr.length + jsonPad, 12)
out.write('JSON', 16)
jsonStr.copy(out, 20)
if (jsonPad) Buffer.alloc(jsonPad, 0x20).copy(out, 20 + jsonStr.length)
const binHeaderOff = 20 + jsonStr.length + jsonPad
out.writeUInt32LE(binData.length, binHeaderOff)
out.write('BIN\0', binHeaderOff + 4)
binData.copy(out, binHeaderOff + 8)

fs.writeFileSync(OUT, out)
const stat = fs.statSync(OUT)
console.log(`wrote ${OUT} (${(stat.size / 1024 / 1024).toFixed(2)} MB)`)
console.log(`meshes: ${meshDefs.length}, ground y=0, front=+Z`)
