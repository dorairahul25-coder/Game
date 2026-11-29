import * as THREE from 'three'
import { G } from '../core/ctx'
import { HALF } from '../world/city'
import { MODEL_FACING } from '../entities/character'

const K = 1.0 // screen px per metre

export class Minimap {
  private ctx: CanvasRenderingContext2D
  private pre: HTMLCanvasElement
  private S: number // prerender px per metre

  constructor() {
    const canvas = document.getElementById('minimap') as HTMLCanvasElement
    this.ctx = canvas.getContext('2d')!
    this.pre = G.city.minimapCanvas
    this.S = 1000 / (HALF * 2)
  }

  draw() {
    const c = this.ctx
    const size = c.canvas.width
    const half = size / 2
    const player = G.player
    const p = player.vehicle ? player.vehicle.pos : player.pos
    // camera forward in world xz
    const fx = -Math.sin(G.camYaw)
    const fz = -Math.cos(G.camYaw)
    const theta = Math.atan2(fx, fz) + Math.PI
    const cosT = Math.cos(theta)
    const sinT = Math.sin(theta)

    c.save()
    c.clearRect(0, 0, size, size)
    c.beginPath()
    c.arc(half, half, half - 2, 0, Math.PI * 2)
    c.clip()
    c.fillStyle = '#10141a'
    c.fillRect(0, 0, size, size)

    // rotated map
    c.translate(half, half)
    c.rotate(theta)
    c.scale(K / this.S, K / this.S)
    c.translate(-(p.x + HALF) * this.S, -(p.z + HALF) * this.S)
    c.drawImage(this.pre, 0, 0)
    c.restore()

    // blips
    const blip = (wx: number, wz: number, color: string, r = 4, clampEdge = false) => {
      let bx = (wx - p.x) * cosT - (wz - p.z) * sinT
      let by = (wx - p.x) * sinT + (wz - p.z) * cosT
      bx *= K
      by *= K
      const d = Math.hypot(bx, by)
      const maxR = half - 12
      if (d > maxR) {
        if (!clampEdge) return
        bx = (bx / d) * maxR
        by = (by / d) * maxR
      }
      c.fillStyle = color
      c.beginPath()
      c.arc(half + bx, half + by, r, 0, Math.PI * 2)
      c.fill()
    }
    // cops
    for (const u of G.police.units) {
      const cp = u.car.pos
      blip(cp.x, cp.z, '#e33', 4.5, true)
      if (u.officer && u.officer.state !== 'dead') {
        const op = u.officer.pos
        blip(op.x, op.z, '#f88', 3, true)
      }
    }
    // mission target
    const t = G.missions.target
    if (t) blip(t.x, t.z, '#ffd24a', 5, true)
    // player's last vehicle when on foot
    const lastV = G.player.vehicle
    if (!lastV && G.scene.userData.lastVehicle) {
      const lv = G.scene.userData.lastVehicle as THREE.Vector3
      blip(lv.x, lv.z, '#6ab0f3', 3.5)
    }
    // police station / hospital
    blip(G.city.policePos.x, G.city.policePos.z, '#4a7ddb', 4)
    blip(G.city.hospitalPos.x, G.city.hospitalPos.z, '#dd4a4a', 4)

    // player arrow (points along facing relative to camera-up map)
    const facing = player.vehicle ? player.vehicle.yaw : player.view.obj.rotation.y - MODEL_FACING
    const wx = Math.sin(facing)
    const wz = Math.cos(facing)
    const ax = wx * cosT - wz * sinT
    const ay = wx * sinT + wz * cosT
    const phi = Math.atan2(ax, -ay)
    c.save()
    c.translate(half, half)
    c.fillStyle = '#ffffff'
    c.strokeStyle = 'rgba(0,0,0,0.6)'
    c.lineWidth = 1.5
    c.rotate(phi)
    c.beginPath()
    c.moveTo(0, -9)
    c.lineTo(6, 7)
    c.lineTo(0, 3)
    c.lineTo(-6, 7)
    c.closePath()
    c.fill()
    c.stroke()
    c.restore()

    // north indicator
    const nx = -sinT
    const ny = -cosT
    c.fillStyle = 'rgba(255,255,255,0.75)'
    c.font = 'bold 11px sans-serif'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillText('N', half + nx * (half - 12), half + ny * (half - 12))
  }
}

