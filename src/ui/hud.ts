export class Hud {
  private healthBar: HTMLElement
  private money: HTMLElement
  private weaponEl: HTMLElement
  private stars: HTMLElement
  private starEls: HTMLElement[]
  private clock: HTMLElement
  private missionPanel: HTMLElement
  private missionTitle: HTMLElement
  private missionText: HTMLElement
  private missionTimerEl: HTMLElement
  private notifs: HTMLElement
  private hintEl: HTMLElement
  private distEl: HTMLElement
  private death: HTMLElement
  private deathText: HTMLElement
  private deathSub: HTMLElement
  private lastClock = ''

  constructor() {
    this.healthBar = document.getElementById('health-bar')!
    this.money = document.getElementById('money')!
    this.weaponEl = document.getElementById('weapon')!
    this.stars = document.getElementById('stars')!
    this.starEls = [0, 1, 2].map((i) => document.getElementById(`star${i}`)!)
    this.clock = document.getElementById('clock')!
    this.missionPanel = document.getElementById('mission-panel')!
    this.missionTitle = document.getElementById('mission-title')!
    this.missionText = document.getElementById('mission-text')!
    this.missionTimerEl = document.getElementById('mission-timer')!
    this.notifs = document.getElementById('notifs')!
    this.hintEl = document.getElementById('hint')!
    this.distEl = document.getElementById('objective-dist')!
    this.death = document.getElementById('death')!
    this.deathText = document.getElementById('death-text')!
    this.deathSub = document.getElementById('death-sub')!
    this.setMoney(0)
    this.setHealth(100)
  }

  setHealth(hp: number) {
    const v = Math.max(0, Math.min(100, hp))
    this.healthBar.style.width = `${v}%`
    this.healthBar.classList.toggle('critical', v < 25)
    this.healthBar.classList.toggle('hurt', v >= 25 && v < 55)
  }

  setMoney(m: number) {
    this.money.textContent = `$${Math.round(m)}`
  }

  setWeapon(text: string) {
    this.weaponEl.textContent = text
  }

  setStars(n: number, flash = false) {
    this.starEls.forEach((el, i) => el.classList.toggle('on', i < n))
    this.stars.classList.toggle('flash', flash && n > 0)
    if (!flash || n === 0) this.stars.classList.remove('flash')
  }

  setClock(timeOfDay: number) {
    const hours = timeOfDay * 24
    const h = Math.floor(hours)
    const m = Math.floor((hours - h) * 60)
    const str = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
    if (str !== this.lastClock) {
      this.lastClock = str
      this.clock.textContent = str
    }
  }

  notify(text: string, kind: '' | 'good' | 'bad' = '') {
    const div = document.createElement('div')
    div.className = `notif ${kind}`
    div.textContent = text
    this.notifs.appendChild(div)
    while (this.notifs.children.length > 4) this.notifs.firstChild?.remove()
    setTimeout(() => div.classList.add('fade'), 2400)
    setTimeout(() => div.remove(), 3000)
  }

  hint(text: string) {
    this.hintEl.classList.toggle('hidden', !text)
    this.hintEl.textContent = text
  }

  mission(title: string | null, text?: string, timer?: number | null) {
    this.missionPanel.classList.toggle('hidden', !title)
    if (title) {
      this.missionTitle.textContent = title
      this.missionText.textContent = text ?? ''
      this.missionTimerEl.textContent = timer != null ? this.fmtTimer(timer) : ''
    }
  }

  missionTimer(t: number) {
    this.missionTimerEl.textContent = this.fmtTimer(t)
    this.missionTimerEl.style.color = t < 15 ? '#ff5a5a' : '#ffb347'
  }

  private fmtTimer(t: number): string {
    const m = Math.floor(t / 60)
    const s = Math.floor(t % 60)
    return `${m}:${String(s).padStart(2, '0')}`
  }

  objectiveDist(text: string | null) {
    this.distEl.classList.toggle('hidden', !text)
    if (text) this.distEl.textContent = text
  }

  showDeath(title: string, sub: string) {
    this.deathText.textContent = title
    this.deathSub.textContent = sub
    this.death.classList.remove('hidden')
  }

  hideDeath() {
    this.death.classList.add('hidden')
  }
}
