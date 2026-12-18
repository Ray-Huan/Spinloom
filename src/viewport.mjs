import { TAU } from './core/camera.mjs'
import { Renderer } from './renderer.mjs'

export const clamp = (x, low, high) => Math.max(low, Math.min(high, x))
const wrap = (n, m) => (n % m + m) % m
const angle = a => Math.abs(wrap(a + Math.PI, TAU) - Math.PI)

export function frameRect(frame, width, height, zoom, inspect) {
  const k = Math.min(width/frame.w, height/frame.h) * zoom * (inspect ? 0.96 : 1)
  const w = k * frame.w, h = k * frame.h
  return { x: (width-w)/2, y: (height-h)/2, w, h, k }
}

export class Viewport {
  constructor(stage, onChange, onError) {
    this.stage = stage
    this.flat = stage.querySelector('[data-flat]')
    this.vol = stage.querySelector('[data-volume]')
    this.onChange = onChange
    this.onError = onError
    this.mode = 'photos'
    this.frames = []
    this.angles = []
    this.yaw = this.pitch = this.style = 0
    this.zoom = 1
    this.touches = new Map()
    this.index = 0
    this.auto = false
    this.draw = this.draw.bind(this)
    this.observer = new ResizeObserver(() => this.request())
    this.observer.observe(stage)
    stage.addEventListener('pointerdown', e => this.begin(e))
    stage.addEventListener('pointermove', e => this.move(e))
    for (const name of ['pointerup','pointercancel','lostpointercapture']) {
      stage.addEventListener(name, e => this.finish(e))
    }
    stage.addEventListener('wheel', e => {
      if (this.mode === 'mask') return
      e.preventDefault()
      this.magnify(Math.exp(-e.deltaY * 0.0015))
    }, { passive: false })
    stage.addEventListener('dblclick', () => { if (this.mode !== 'mask') this.home() })
    stage.addEventListener('keydown', e => {
      if (e.altKey || e.metaKey || e.ctrlKey) return
      switch (e.key) {
        case 'ArrowLeft': this.step(1); break
        case 'ArrowRight': this.step(-1); break
        case 'ArrowUp': this.tilt(0.1); break
        case 'ArrowDown': this.tilt(-0.1); break
        case '+': case '=': this.magnify(1.15); break
        case '-': this.magnify(1/1.15); break
        case '0': case 'Home': this.home(); break
        case ' ': if (this.mode !== 'mask') this.play(!this.auto); break
        default: return
      }
      e.preventDefault()
    })
    this.vol.addEventListener('webglcontextlost', e => {
      e.preventDefault()
      this.play(false)
      this.onError('context')
    })
    this.vol.addEventListener('webglcontextrestored', () => {
      this.renderer = null
      const model = this.model
      if (model) this.setModel(model).catch(() => this.onError('webgl'))
    })
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.play(false)
    })
  }

  setFrames(frames, reverse = false) {
    this.frames = frames
    this.angles = frames.map((_, i) => TAU * i / frames.length * (reverse ? -1 : 1))
    this.select(Math.min(this.index, frames.length-1))
  }

  select(i) {
    if (!this.frames.length) return
    this.index = wrap(i, this.frames.length)
    this.yaw = this.angles[this.index]
    this.request()
  }

  async setModel(bytes) {
    this.model = bytes
    if (!bytes) {
      if (this.renderer) this.renderer.release()
      return
    }
    this.renderer ??= new Renderer(this.vol)
    await this.renderer.load(bytes)
    this.request()
  }

  switch(mode) {
    this.play(false)
    if (mode === 'mask') this.zoom = 1
    this.mode = mode
    this.flat.hidden = mode === 'model'
    this.vol.hidden = mode !== 'model'
    this.stage.dataset.mode = mode
    this.request()
  }

  home() {
    this.play(false)
    this.zoom = 1
    this.pitch = this.initialPitch ?? 0.21
    if (this.frames.length) this.select(0)
    else this.yaw = 0
    this.request()
  }

  tilt(delta) {
    if (this.mode !== 'model') return
    this.pitch = clamp(this.pitch + delta, -1.54, 1.54)
    this.request()
  }

  step(delta) {
    this.play(false)
    if (!this.frames.length) this.yaw += delta * Math.PI / 12
    else this.select(this.index + delta)
    this.request()
  }

  magnify(amount) {
    this.zoom = clamp(this.zoom * amount, 0.5, 4)
    this.request()
  }

  play(enabled) {
    this.auto = enabled
    this.previous = performance.now()
    this.request()
  }

  begin(e) {
    if (e.button !== 0) return
    const { stage, touches } = this
    this.play(false)
    stage.setPointerCapture(e.pointerId)
    touches.set(e.pointerId, [e.clientX, e.clientY])
    if (this.mode === 'mask') {
      if (touches.size === 1) {
        this.pen = e.pointerId
        this.mark?.(e, 'start')
      }
      return
    }
    stage.classList.add('grabbing')
    this.anchor()
  }

  anchor() {
    const [a, b] = this.touches.values()
    if (!a) return
    this.start = {
      x: a[0], y: a[1], yaw: this.yaw, pitch: this.pitch,
      zoom: this.zoom, gap: b ? Math.hypot(a[0]-b[0],a[1]-b[1]) : 0
    }
  }

  move(e) {
    if (!this.touches.has(e.pointerId)) return
    this.touches.set(e.pointerId, [e.clientX, e.clientY])
    if (this.mode === 'mask') {
      if (e.pointerId === this.pen) this.mark?.(e, 'move')
      return
    }
    const [a,b] = this.touches.values()
    const s = this.start
    if (!s) return
    if (b && s.gap) this.zoom = clamp(s.zoom * Math.hypot(a[0]-b[0],a[1]-b[1]) / s.gap, 0.5, 4)
    else {
      const width = clamp(this.stage.clientWidth, 340, 820)
      this.yaw = s.yaw - (a[0] - s.x) * TAU / width
      if (this.mode === 'model') this.pitch = clamp(s.pitch + (a[1] - s.y) * 4.5 / width, -1.54, 1.54)
    }
    this.request()
  }

  finish(e) {
    if (!this.touches.delete(e.pointerId)) return
    if (e.pointerId === this.pen) {
      this.pen = null
      this.mark?.(e, 'end')
    }
    if (!this.touches.size) this.stage.classList.remove('grabbing')
    this.anchor()
  }

  request() {
    if (!this.animation) this.animation = requestAnimationFrame(this.draw)
  }

  draw(now) {
    this.animation = 0
    if (this.auto) {
      this.yaw += Math.max(0, Math.min(now - this.previous, 100)) * TAU / 9500
      this.previous = now
      this.request()
    }
    const { stage, flat, vol, frames, angles, mode } = this
    if (angles.length) {
      let best = Infinity
      for (let i = 0; i < angles.length; ++i) {
        const d = angle(this.yaw - angles[i])
        if (d < best) {
          best = d
          this.index = i
        }
      }
    }
    const canvas = mode === 'model' ? vol : flat
    const dpi = Math.min(devicePixelRatio || 1, 2, 2560/Math.max(stage.clientWidth, stage.clientHeight))
    const width = Math.round(stage.clientWidth*dpi), height = Math.round(stage.clientHeight*dpi)
    if (!width || !height) return
    const resized = canvas.width !== width || canvas.height !== height
    if (resized) {
      canvas.width = width
      canvas.height = height
    }
    if (mode === 'model') this.renderer?.draw(this, width, height)
    else {
      const frame = frames[this.index]
      const ctx = flat.getContext('2d')
      if (resized || this.last !== frame || this.lastZoom !== this.zoom || mode === 'mask' || this.lastMode !== mode) {
        ctx.clearRect(0,0,width,height)
        if (frame) {
          const box = frameRect(frame, width, height, this.zoom, mode === 'mask')
          ctx.imageSmoothingQuality = 'high'
          ctx.drawImage(frame.bitmap, box.x,box.y,box.w,box.h)
          if (mode === 'mask') this.overlay?.(ctx, frame, box)
        }
      }
      this.last = frame
      this.lastZoom = this.zoom
    }
    this.lastMode = mode
    this.onChange(this)
  }
}
