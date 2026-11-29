/** Keyboard / mouse state with pointer-lock + drag fallbacks. */
export class Input {
  keys = new Set<string>()
  justPressed = new Set<string>()
  mouseDX = 0
  mouseDY = 0
  wheelDelta = 0
  lmb = false
  rmb = false
  locked = false
  lockAvailable = true
  private el: HTMLElement | null = null

  attach(el: HTMLElement) {
    this.el = el
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return
      this.keys.add(e.code)
      this.justPressed.add(e.code)
      if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'F3'].includes(e.code)) e.preventDefault()
    })
    window.addEventListener('keyup', (e) => this.keys.delete(e.code))
    window.addEventListener('blur', () => { this.keys.clear(); this.lmb = false; this.rmb = false })

    el.addEventListener('mousedown', (e) => {
      if (e.button === 0) { this.lmb = true }
      if (e.button === 2) { this.rmb = true; e.preventDefault() }
    })
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.lmb = false
      if (e.button === 2) this.rmb = false
    })
    el.addEventListener('contextmenu', (e) => e.preventDefault())
    window.addEventListener('mousemove', (e) => {
      // movementX/Y works both under pointer lock and in drag mode
      if (this.locked || this.rmb) {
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
      if (!this.locked) this.lockAvailable = this.lockAvailable && false // don't spam re-requests
    })
    document.addEventListener('pointerlockerror', () => { this.lockAvailable = false })
  }

  requestLock() {
    if (!this.el || !this.lockAvailable) return
    try {
      const p = (this.el as any).requestPointerLock?.({ unadjustedMovement: true })
      if (p && typeof p.catch === 'function') p.catch(() => { this.lockAvailable = true; try { this.el!.requestPointerLock() } catch { /* ignore */ } })
    } catch {
      try { this.el.requestPointerLock() } catch { /* ignore */ }
    }
  }

  releaseLock() {
    if (document.pointerLockElement) document.exitPointerLock()
  }

  down(code: string): boolean { return this.keys.has(code) }
  pressed(code: string): boolean { return this.justPressed.has(code) }
  /** consume per-frame accumulators (call once per frame, after first sim step) */
  endFrame() {
    this.mouseDX = 0
    this.mouseDY = 0
    this.wheelDelta = 0
    this.justPressed.clear()
  }
}
