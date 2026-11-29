/** Keyboard / mouse state with pointer-lock + free-look fallbacks. */
export class Input {
  keys = new Set<string>()
  justPressed = new Set<string>()
  /** pressed at any point during this rendered frame (survives sim-step clears) */
  framePressed = new Set<string>()
  mouseDX = 0
  mouseDY = 0
  wheelDelta = 0
  lmb = false
  /** true on the frame the left button went down (for semi-auto weapons) */
  lmbEdge = false
  rmb = false
  locked = false
  lockAvailable = true
  /** set by main each frame: accumulate look deltas even without pointer lock */
  captureLook = false
  wasLocked = false
  suppressPause = false
  private el: HTMLElement | null = null

  attach(el: HTMLElement) {
    this.el = el
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return
      this.keys.add(e.code)
      this.justPressed.add(e.code)
      this.framePressed.add(e.code)
      if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'F3'].includes(e.code)) e.preventDefault()
    })
    window.addEventListener('keyup', (e) => this.keys.delete(e.code))
    window.addEventListener('blur', () => { this.keys.clear(); this.lmb = false; this.rmb = false })

    el.addEventListener('mousedown', (e) => {
      if (e.button === 0) { this.lmb = true; this.lmbEdge = true }
      if (e.button === 2) { this.rmb = true; e.preventDefault() }
    })
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.lmb = false
      if (e.button === 2) this.rmb = false
    })
    el.addEventListener('contextmenu', (e) => e.preventDefault())
    window.addEventListener('mousemove', (e) => {
      // movementX/Y works under pointer lock, during right-drag, and in free-look mode
      if (this.locked || this.rmb || this.captureLook) {
        this.mouseDX += e.movementX || 0
        this.mouseDY += e.movementY || 0
      }
    })
    el.addEventListener('wheel', (e) => {
      this.wheelDelta += e.deltaY
      e.preventDefault()
    }, { passive: false })

    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === el
      if (this.locked) this.wasLocked = true
      else if (this.suppressPause) this.wasLocked = false
    })
    document.addEventListener('pointerlockerror', () => { this.lockAvailable = false })
  }

  requestLock() {
    if (!this.el || !this.lockAvailable) return
    try {
      const p = (this.el as any).requestPointerLock?.({ unadjustedMovement: true })
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          try { this.el!.requestPointerLock() } catch { /* ignore */ }
        })
      }
    } catch {
      try { this.el.requestPointerLock() } catch { /* ignore */ }
    }
  }

  releaseLock() {
    if (document.pointerLockElement) {
      this.suppressPause = true
      document.exitPointerLock()
      setTimeout(() => { this.suppressPause = false }, 100)
    }
  }

  down(code: string): boolean { return this.keys.has(code) }
  pressed(code: string): boolean { return this.justPressed.has(code) }
  /** true if the key went down at any point in this rendered frame (for render-side systems) */
  pressedFrame(code: string): boolean { return this.framePressed.has(code) }
  /** called after every simulation step: per-step edge flags are consumed */
  endSim() {
    this.justPressed.clear()
  }
  /** called once per rendered frame after the camera consumed look deltas */
  endRender() {
    this.mouseDX = 0
    this.mouseDY = 0
    this.wheelDelta = 0
    this.lmbEdge = false
    this.framePressed.clear()
  }
}
