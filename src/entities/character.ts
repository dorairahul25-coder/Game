import * as THREE from 'three'
import { spawnCharacter, type SoldierRig, type CharacterRig } from '../core/assets'

/** Soldier.glb natively faces -Z; game convention is +Z, so add a PI offset. */
export const MODEL_FACING = Math.PI

/**
 * View for any humanoid: skinned soldier mesh + animation state
 * (idle/walk/run blending, death tip-over, optional pistol in hand).
 */
export class CharacterView {
  rig: CharacterRig
  private current: 'idle' | 'walk' | 'run' = 'idle'
  dead = false
  private fallT = 0
  private baseYaw = 0

  constructor(rigDef: SoldierRig, tint: number, scene: THREE.Scene, withGun = false) {
    this.rig = spawnCharacter(rigDef, tint)
    this.rig.actions.idle.play()
    scene.add(this.rig.obj)
    if (withGun) this.attachGun()
  }

  get obj(): THREE.Group { return this.rig.obj }

  attachGun() {
    const hand = this.rig.rightHand
    if (!hand) return
    const gun = new THREE.Group()
    const dark = new THREE.MeshStandardMaterial({ color: 0x23262b, roughness: 0.5, metalness: 0.6 })
    const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.07, 0.3), dark)
    barrel.position.set(0, 0.02, 0.13)
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.13, 0.06), dark)
    grip.position.set(0, -0.06, -0.01)
    gun.add(barrel, grip)
    gun.rotation.set(0, 0, Math.PI / 2)
    hand.add(gun)
  }

  setSpeed(speed: number) {
    const want: 'idle' | 'walk' | 'run' = speed < 0.4 ? 'idle' : speed < 4.2 ? 'walk' : 'run'
    if (want === this.current || this.dead) return
    const prev = this.rig.actions[this.current]
    const next = this.rig.actions[want]
    next.reset().fadeIn(0.22).play()
    prev.fadeOut(0.22)
    this.current = want
  }

  update(dt: number) {
    if (this.dead) {
      if (this.fallT < 0.45) {
        this.fallT += dt
        const t = Math.min(1, this.fallT / 0.35)
        const ease = t * (2 - t)
        this.rig.obj.rotation.x = -1.45 * ease
        this.rig.obj.position.y += (0.12 - this.rig.obj.position.y) * ease
        this.rig.obj.rotation.y = this.baseYaw
      }
      return
    }
    this.rig.mixer.update(dt)
  }

  revive() {
    this.dead = false
    this.fallT = 0
    this.rig.obj.rotation.x = 0
    this.rig.actions.idle.reset().fadeIn(0.2).play()
  }

  die() {
    if (this.dead) return
    this.dead = true
    this.baseYaw = this.rig.obj.rotation.y
    this.rig.mixer.stopAllAction()
  }

  setYaw(yaw: number) {
    this.rig.obj.rotation.y = yaw + MODEL_FACING
  }

  dispose(scene: THREE.Scene) {
    scene.remove(this.rig.obj)
  }
}
