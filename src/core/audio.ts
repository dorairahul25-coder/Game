/** Fully synthesized Web Audio — no external sound assets needed. */
export class AudioSys {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private noiseBuf: AudioBuffer | null = null
  private engO1: OscillatorNode | null = null
  private engO2: OscillatorNode | null = null
  private engF: BiquadFilterNode | null = null
  private engG: GainNode | null = null
  private sirO: OscillatorNode | null = null
  private sirG: GainNode | null = null
  private sirLfoG: GainNode | null = null

  ensure() {
    try {
      if (!this.ctx) {
        const AC: typeof AudioContext = (window as any).AudioContext || (window as any).webkitAudioContext
        if (!AC) return
        this.ctx = new AC()
        this.master = this.ctx.createGain()
        this.master.gain.value = 0.75
        this.master.connect(this.ctx.destination)
        // shared noise buffer
        const len = this.ctx.sampleRate * 2
        this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate)
        const d = this.noiseBuf.getChannelData(0)
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1
        this.startAmbient()
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume()
    } catch { /* audio unavailable */ }
  }

  private noiseSource(): AudioBufferSourceNode | null {
    if (!this.ctx || !this.noiseBuf) return null
    const src = this.ctx.createBufferSource()
    src.buffer = this.noiseBuf
    src.loop = true
    return src
  }

  private startAmbient() {
    if (!this.ctx || !this.master) return
    const src = this.noiseSource()
    if (!src) return
    const f = this.ctx.createBiquadFilter()
    f.type = 'lowpass'
    f.frequency.value = 300
    const g = this.ctx.createGain()
    g.gain.value = 0.014
    src.connect(f).connect(g).connect(this.master)
    src.start()
  }

  /** rpm01 0..1, throttle01 0..1 */
  setEngine(on: boolean, rpm01: number, throttle01: number) {
    if (!this.ctx || !this.master) return
    const t = this.ctx.currentTime
    if (!this.engO1) {
      this.engO1 = this.ctx.createOscillator()
      this.engO1.type = 'sawtooth'
      this.engO2 = this.ctx.createOscillator()
      this.engO2.type = 'square'
      this.engF = this.ctx.createBiquadFilter()
      this.engF.type = 'lowpass'
      this.engG = this.ctx.createGain()
      this.engG.gain.value = 0.0001
      const o2g = this.ctx.createGain()
      o2g.gain.value = 0.55
      this.engO1.connect(this.engF)
      this.engO2.connect(o2g).connect(this.engF)
      this.engF.connect(this.engG).connect(this.master)
      this.engO1.start()
      this.engO2.start()
    }
    const rpm = on ? Math.min(1, Math.max(0, rpm01)) : 0
    const o1 = this.engO1!
    const o2 = this.engO2!
    const flt = this.engF!
    const gn = this.engG!
    const f = 42 + rpm * 185
    o1.frequency.setTargetAtTime(f, t, 0.06)
    o2.frequency.setTargetAtTime(f * 0.502, t, 0.06)
    flt.frequency.setTargetAtTime(240 + throttle01 * 1500 + rpm * 500, t, 0.08)
    gn.gain.setTargetAtTime(on ? 0.035 + 0.1 * throttle01 + 0.02 * rpm : 0.0001, t, 0.12)
  }

  setSiren(on: boolean) {
    if (!this.ctx || !this.master) return
    const t = this.ctx.currentTime
    if (on && !this.sirO) {
      this.sirO = this.ctx.createOscillator()
      this.sirO.type = 'triangle'
      this.sirO.frequency.value = 730
      this.sirG = this.ctx.createGain()
      this.sirG.gain.value = 0.0001
      const lfo = this.ctx.createOscillator()
      lfo.type = 'square'
      lfo.frequency.value = 0.72
      this.sirLfoG = this.ctx.createGain()
      this.sirLfoG.gain.value = 120
      lfo.connect(this.sirLfoG).connect(this.sirO.frequency)
      this.sirO.connect(this.sirG).connect(this.master)
      this.sirO.start()
      lfo.start()
    }
    if (this.sirG) this.sirG.gain.setTargetAtTime(on ? 0.045 : 0.0001, t, 0.4)
    if (on && this.sirO) this.sirO.frequency.setValueAtTime(730, t)
  }

  gunshot(kind: 'pistol' | 'smg' | 'shotgun' = 'pistol') {
    if (!this.ctx || !this.master) return
    const t = this.ctx.currentTime
    const src = this.noiseSource()
    if (!src) return
    const params = kind === 'smg'
      ? { freq: 950, dur: 0.09, vol: 0.34, boom: 200 }
      : kind === 'shotgun'
        ? { freq: 420, dur: 0.24, vol: 0.62, boom: 90 }
        : { freq: 750, dur: 0.14, vol: 0.5, boom: 150 }
    const f = this.ctx.createBiquadFilter()
    f.type = 'bandpass'
    f.frequency.value = params.freq
    f.Q.value = 0.8
    const g = this.ctx.createGain()
    g.gain.setValueAtTime(params.vol, t)
    g.gain.exponentialRampToValueAtTime(0.001, t + params.dur)
    src.connect(f).connect(g).connect(this.master)
    src.start(t, Math.random())
    src.stop(t + params.dur + 0.02)
    const o = this.ctx.createOscillator()
    o.type = 'square'
    o.frequency.setValueAtTime(params.boom, t)
    o.frequency.exponentialRampToValueAtTime(55, t + 0.06)
    const og = this.ctx.createGain()
    og.gain.setValueAtTime(0.28, t)
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.07)
    o.connect(og).connect(this.master)
    o.start(t)
    o.stop(t + 0.08)
  }

  distantShot() {
    if (!this.ctx || !this.master) return
    const t = this.ctx.currentTime
    const src = this.noiseSource()
    if (!src) return
    const f = this.ctx.createBiquadFilter()
    f.type = 'lowpass'
    f.frequency.value = 420
    const g = this.ctx.createGain()
    g.gain.setValueAtTime(0.16, t)
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.2)
    src.connect(f).connect(g).connect(this.master)
    src.start(t, Math.random())
    src.stop(t + 0.22)
  }

  boom() {
    if (!this.ctx || !this.master) return
    const t = this.ctx.currentTime
    const src = this.noiseSource()
    if (src) {
      const f = this.ctx.createBiquadFilter()
      f.type = 'lowpass'
      f.frequency.setValueAtTime(900, t)
      f.frequency.exponentialRampToValueAtTime(90, t + 0.9)
      const g = this.ctx.createGain()
      g.gain.setValueAtTime(0.85, t)
      g.gain.exponentialRampToValueAtTime(0.001, t + 1.1)
      src.connect(f).connect(g).connect(this.master)
      src.start(t, Math.random())
      src.stop(t + 1.2)
    }
    const o = this.ctx.createOscillator()
    o.type = 'sine'
    o.frequency.setValueAtTime(58, t)
    o.frequency.exponentialRampToValueAtTime(28, t + 0.7)
    const og = this.ctx.createGain()
    og.gain.setValueAtTime(0.7, t)
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.8)
    o.connect(og).connect(this.master)
    o.start(t)
    o.stop(t + 0.85)
  }

  crash(intensity01: number) {
    if (!this.ctx || !this.master) return
    const t = this.ctx.currentTime
    const src = this.noiseSource()
    if (!src) return
    const f = this.ctx.createBiquadFilter()
    f.type = 'bandpass'
    f.frequency.value = 320
    const g = this.ctx.createGain()
    g.gain.setValueAtTime(0.08 + 0.3 * intensity01, t)
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.22)
    src.connect(f).connect(g).connect(this.master)
    src.start(t, Math.random())
    src.stop(t + 0.25)
  }

  honk() {
    this.tone('square', 392, 0.28, 0.08)
    this.tone('square', 415, 0.28, 0.08)
  }

  hitmarker() {
    this.tone('sine', 1150, 0.06, 0.14)
  }

  jingle(good: boolean) {
    const notes = good ? [523, 659, 784, 1046] : [392, 330, 262]
    notes.forEach((n, i) => this.tone('triangle', n, 0.22, 0.16, i * 0.16))
  }

  private tone(type: OscillatorType, freq: number, dur: number, gain: number, delay = 0) {
    if (!this.ctx || !this.master) return
    const t = this.ctx.currentTime + delay
    const o = this.ctx.createOscillator()
    o.type = type
    o.frequency.value = freq
    const g = this.ctx.createGain()
    g.gain.setValueAtTime(gain, t)
    g.gain.exponentialRampToValueAtTime(0.001, t + dur)
    o.connect(g).connect(this.master)
    o.start(t)
    o.stop(t + dur + 0.02)
  }
}
