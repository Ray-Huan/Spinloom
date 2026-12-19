import * as T from 'three'
import { defaultView, extent, limit, project, wrap } from './core/tour.mjs'

export function panorama(canvas, onRender, onInput, onLoss) {
  const renderer = new T.WebGLRenderer({canvas, antialias:true})
  const camera = new T.PerspectiveCamera(60,1,.1,10)
  const scene = new T.Scene()
  const surface = new T.MeshBasicMaterial({depthWrite:false})
  const dome = new T.Mesh(new T.SphereGeometry(4,128,80).scale(-1,1,1),surface)
  dome.rotation.y = -Math.PI/2
  scene.add(dome)

  const fingers = new Map()
  let view = defaultView(), frame = 0, previous = 0, request = 0, spinning = false
  function refresh() {
    if (!frame && !document.hidden && surface.map) frame = requestAnimationFrame(draw)
  }
  function draw(now) {
    frame = 0
    if (!surface.map) return
    if (spinning && !document.querySelector('dialog[open]')) {
      view.yaw = wrap(view.yaw + Math.min(.06,(now-previous)*.001)*.105)
      refresh()
    }
    previous = now
    const {clientWidth:w,clientHeight:h} = canvas
    if (!w || !h) return
    camera.aspect = w/h
    camera.fov = Math.min(104,view.fov*Math.min(1.4,Math.max(1,1.05/camera.aspect)))
    camera.rotation.set(view.pitch,-view.yaw,0,'YXZ')
    camera.updateProjectionMatrix()
    renderer.render(scene,camera)
    onRender(direction=>project(direction,{...view,fov:camera.fov},w,h))
  }
  function resize() {
    const {clientWidth:w,clientHeight:h} = canvas
    if (!w || !h) return
    renderer.setPixelRatio(Math.min(2,devicePixelRatio,Math.sqrt(5000000/(w*h))))
    renderer.setSize(w,h,false)
    refresh()
  }
  function spin(on) { spinning=on; refresh() }
  function set(pose) { view={...pose}; refresh() }
  function look(yaw,pitch) {
    view.yaw = wrap(view.yaw + yaw)
    view.pitch = limit(view.pitch+pitch,-extent.pitch,extent.pitch)
    refresh()
  }
  function zoom(factor) {
    view.fov = limit(view.fov*factor,extent.minFov,extent.maxFov)
    refresh()
  }
  const distance = () => {
    const [a,b] = fingers.values()
    return Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))
  }
  canvas.addEventListener('pointerdown', e=>{
    if (e.button!==0 || fingers.size===2) return
    onInput()
    canvas.focus({preventScroll:true})
    canvas.setPointerCapture(e.pointerId)
    fingers.set(e.pointerId,{x:e.clientX,y:e.clientY})
  })
  canvas.addEventListener('pointermove', e=>{
    const old = fingers.get(e.pointerId)
    if (!old) return
    const span = fingers.size===2 ? distance() : 0
    const dx = e.clientX-old.x, dy = e.clientY-old.y
    old.x=e.clientX
    old.y=e.clientY
    if (span) zoom(span/distance())
    else {
      const rate = camera.fov*Math.PI/180/canvas.clientHeight
      look(-dx*rate,dy*rate)
    }
  })
  for (const event of ['lostpointercapture','pointerup','pointercancel'])
    canvas.addEventListener(event, e=>fingers.delete(e.pointerId))
  canvas.addEventListener('wheel',e=>{
    e.preventDefault()
    onInput()
    zoom(Math.exp(limit(e.deltaY*(e.deltaMode ? .034 : .0011),-.32,.32)))
  },{passive:false})
  canvas.addEventListener('webglcontextlost',onLoss)
  document.addEventListener('visibilitychange',refresh)
  new ResizeObserver(resize).observe(canvas)
  resize()
  function clear() {
    request++
    surface.map?.dispose()
    surface.map=null
    renderer.clear()
    fingers.clear()
  }
  return {
    spin,zoom,look,clear,set,refresh,
    get pose(){return {...view}},
    get maxSize(){return renderer.capabilities.maxTextureSize},
    async open(stop) {
      const id=++request
      const texture=await new T.TextureLoader().loadAsync(stop.image)
      if (id!==request) { texture.dispose(); return false }
      texture.colorSpace=T.SRGBColorSpace
      texture.wrapS=T.RepeatWrapping
      surface.map?.dispose()
      surface.map=texture
      surface.needsUpdate=true
      set(stop.view)
      return true
    },
    capture() {
      renderer.render(scene,camera)
      return new Promise(resolve=>canvas.toBlob(resolve,'image/png'))
    }
  }
}
