import * as THREE from 'three'
import { damp, lerp, smoothstep } from '../core/util'
import { sharedMats } from '../core/assets'

const SKY_VERT = `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
}`
const SKY_FRAG = `
varying vec3 vDir;
uniform vec3 topColor;
uniform vec3 botColor;
uniform vec3 sunColor;
uniform vec3 sunDir;
void main() {
  float h = clamp(vDir.y, 0.0, 1.0);
  vec3 col = mix(botColor, topColor, pow(h, 0.55));
  float d = max(dot(normalize(vDir), normalize(sunDir)), 0.0);
  col += sunColor * (pow(d, 900.0) * 1.6 + pow(d, 6.0) * 0.18);
  gl_FragColor = vec4(col, 1.0);
}`

const DAY = { top: new THREE.Color(0x3f77c4), bot: new THREE.Color(0xaec8d8), sun: new THREE.Color(0xfff2d0) }
const DUSK = { top: new THREE.Color(0x2c3a6e), bot: new THREE.Color(0xd88a4a), sun: new THREE.Color(0xff9a4a) }
const NIGHT = { top: new THREE.Color(0x070b18), bot: new THREE.Color(0x141d30), sun: new THREE.Color(0x90a0d0) }

export class Sky {
  dome: THREE.Mesh
  sun: THREE.DirectionalLight
  hemi: THREE.HemisphereLight
  night = 0
  private u: Record<string, THREE.IUniform>
  private daySmooth = 1

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    this.u = {
      topColor: { value: DAY.top.clone() },
      botColor: { value: DAY.bot.clone() },
      sunColor: { value: DAY.sun.clone() },
      sunDir: { value: new THREE.Vector3(0.5, 0.6, 0.3) },
    }
    const mat = new THREE.ShaderMaterial({
      uniforms: this.u,
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    })
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1500, 24, 12), mat)
    this.dome.frustumCulled = false
    scene.add(this.dome)

    this.sun = new THREE.DirectionalLight(0xffffff, 2.6)
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(2048, 2048)
    const sc = this.sun.shadow.camera
    sc.near = 10
    sc.far = 400
    sc.left = sc.bottom = -70
    sc.right = sc.top = 70
    this.sun.shadow.bias = -0.0004
    this.sun.shadow.normalBias = 0.06
    scene.add(this.sun)
    scene.add(this.sun.target)

    this.hemi = new THREE.HemisphereLight(0xbfd4e8, 0x4a4438, 1.0)
    scene.add(this.hemi)

    scene.fog = new THREE.Fog(0xaec8d8, 170, 1050)
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.05
  }

  /** focus = player position; shadows and sky dome follow it */
  update(dt: number, timeOfDay: number, focus: THREE.Vector3, scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    const hour = timeOfDay * 24
    const ang = ((hour - 6) / 12) * Math.PI // 6h -> 0 rad (east), 12h -> pi/2 (up), 18h -> pi (west)
    const sinE = Math.sin(ang)
    const sunDir = this.u.sunDir.value as THREE.Vector3
    sunDir.set(Math.cos(ang), sinE, 0.38).normalize()

    const day = smoothstep(-0.06, 0.24, sinE)
    this.daySmooth = damp(this.daySmooth, day, 2.5, dt)
    const d = this.daySmooth
    this.night = 1 - d
    // dusk factor peaks when the sun sits near the horizon
    const dusk = Math.exp(-Math.pow((sinE - 0.02) / 0.16, 2)) * (hour > 6 && hour < 20 ? 1 : 0)

    const mixInto = (target: THREE.Color, a: THREE.Color, b: THREE.Color, c: THREE.Color, tb: number, tc: number) => {
      target.copy(a).lerp(b, tb).lerp(c, tc)
    }
    mixInto(this.u.topColor.value as THREE.Color, NIGHT.top, DAY.top, DUSK.top, d, dusk * 0.55)
    mixInto(this.u.botColor.value as THREE.Color, NIGHT.bot, DAY.bot, DUSK.bot, d, dusk * 0.85)
    mixInto(this.u.sunColor.value as THREE.Color, NIGHT.sun, DAY.sun, DUSK.sun, d, dusk * 0.7)

    // sun / moon light
    if (sinE > -0.02) {
      this.sun.position.set(focus.x + sunDir.x * 190, focus.y + Math.max(10, sunDir.y * 190), focus.z + sunDir.z * 190)
      const warm = new THREE.Color(0xff7a3c).lerp(new THREE.Color(0xfff4e0), smoothstep(0.03, 0.35, sinE))
      this.sun.color.copy(warm)
      this.sun.intensity = 2.7 * smoothstep(0, 0.22, sinE)
    } else {
      // moon: opposite the sun
      this.sun.position.set(focus.x - sunDir.x * 190, focus.y + 120, focus.z - sunDir.z * 190)
      this.sun.color.set(0x8fa4d8)
      this.sun.intensity = 0.22
    }
    this.sun.target.position.copy(focus)
    this.sun.target.updateMatrixWorld()

    this.hemi.intensity = 0.22 + 0.9 * d
    this.hemi.color.copy(this.u.topColor.value as THREE.Color).lerp(new THREE.Color(0xbfd4e8), 0.5)

    const fog = scene.fog as THREE.Fog | null
    if (fog) fog.color.copy(this.u.botColor.value as THREE.Color).multiplyScalar(0.92)

    renderer.toneMappingExposure = 0.62 + 0.5 * d

    // emissive things come alive at night
    const n = this.night
    for (const m of sharedMats.windowMats) m.emissiveIntensity = n * 1.15
    sharedMats.streetHead.emissiveIntensity = n * 3.2
    sharedMats.headlight.emissiveIntensity = 0.25 + n * 2.6
    sharedMats.taillight.emissiveIntensity = 0.15 + n * 2.0
  }
}
