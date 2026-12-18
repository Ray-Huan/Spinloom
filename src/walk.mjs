// Work in local east/north coordinates. The scene uses (east, up, -north).
export function inside(x,y,loop) {
  let hit = false
  for (let i=0,j=loop.length-1; i<loop.length; j=i++) {
    const [a,b] = loop[j], [c,d] = loop[i]
    if ((b>y)!==(d>y) && x < a+(c-a)*(y-b)/(d-b)) hit = !hit
  }
  return hit
}

export function accessible(x,y,map,walk) {
  if (!inside(x,y,map.outline)) return false
  if (walk.blocked.some(poly=>inside(x,y,poly))) return false
  if (map.footprints.some(poly=>inside(x,y,poly))) return false
  return ![map.trees,map.lamps].some(items=>items.some(([a,b])=>(x-a)**2+(y-b)**2 < .36**2))
}

export function walkthrough(map, spec, view, canvas, pad, refresh) {
  let active = false, yaw = 0, pitch = 0, east = 0, north = 0, touch
  const held = new Set()
  const codes = ['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowLeft','ArrowDown','ArrowRight']
  const clamp = value => Math.min(1.25, Math.max(-1.25,value))
  const clear = () => { held.clear(); touch = null }
  function reset() {
    clear()
    east = spec.start[0]
    north = spec.start[1]
    yaw = Math.atan2(east-spec.towards[0],spec.towards[1]-north)
    pitch = Math.atan2(spec.rise ?? 4, Math.hypot(spec.towards[0]-east,spec.towards[1]-north))
    refresh()
  }
  function move(fwd, right) {
    const x = east + Math.cos(yaw)*right - Math.sin(yaw)*fwd
    const y = north + Math.sin(yaw)*right + Math.cos(yaw)*fwd
    // Try each axis separately so a diagonal approach slides along walls.
    if (accessible(x,north,map,spec)) east=x
    if (accessible(east,y,map,spec)) north=y
  }
  function step(seconds) {
    const down = k => +held.has(k)
    yaw += (down('ArrowLeft') - down('ArrowRight'))*seconds*1.45
    const fwd = Math.max(down('KeyW'),down('ArrowUp')) - Math.max(down('KeyS'),down('ArrowDown'))
    const right = down('KeyD') - down('KeyA')
    const distance = seconds * 3.6 / Math.max(1,Math.hypot(fwd,right))
    if (fwd || right) move(fwd*distance,right*distance)
    view.position.set(east,spec.height ?? 1.6,-north)
    view.rotation.set(pitch,yaw,0,'YXZ')
    const fov = view.aspect < .9 ? 79 : 60
    if (view.fov !== fov) { view.fov = fov; view.updateProjectionMatrix() }
    if (held.size) refresh()
  }
  window.addEventListener('blur',clear)
  document.addEventListener('visibilitychange',clear)
  document.addEventListener('keydown', e => {
    if (!active || e.altKey || e.ctrlKey || e.metaKey || !codes.includes(e.code)) return
    if (document.querySelector('dialog[open]') || e.target.matches('input,select,textarea')) return
    e.preventDefault()
    held.add(e.code)
    refresh()
  })
  document.addEventListener('keyup', e=>held.delete(e.code))
  canvas.addEventListener('pointerdown', e => {
    if (!active || !e.isPrimary || e.button!==0) return
    touch = {id:e.pointerId,x:e.clientX,y:e.clientY}
    canvas.setPointerCapture(e.pointerId)
  })
  canvas.addEventListener('pointermove', e => {
    if (!active || touch?.id !== e.pointerId) return
    const scale = 2.8 / Math.max(400,Math.min(canvas.clientWidth,canvas.clientHeight))
    yaw -= scale*(e.clientX-touch.x)
    pitch = clamp(pitch-scale*(e.clientY-touch.y))
    touch.x=e.clientX
    touch.y=e.clientY
    refresh()
  })
  canvas.addEventListener('lostpointercapture',()=>{ touch=null })
  for (const button of pad.querySelectorAll('[data-step]')) {
    const code = button.dataset.step
    button.addEventListener('pointerdown',e=>{
      if (!active || e.button!==0) return
      button.setPointerCapture(e.pointerId)
      held.add(code)
      // A touch tap may release before the next animation frame.
      step(.055)
      refresh()
    })
    button.addEventListener('lostpointercapture',()=>held.delete(code))
    button.addEventListener('click', e=>{
      if (e.detail===0 && active) { held.add(code); step(.1); held.delete(code); refresh() }
    })
  }
  return {
    get active() { return active },
    get heading() { return yaw },
    enter() { active=true; reset(); canvas.focus({preventScroll:true}) },
    exit() { active=false; clear() },
    clear, reset, step
  }
}
