import * as T from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { district, estimates, stations } from './grounds.mjs'
import { walkthrough } from './walk.mjs'
import { fillIcons, setIcon, fullScreen } from './icons.mjs'

const $ = id => document.getElementById(id)
const spec = JSON.parse($('payload').textContent)
$('payload').remove()
const en = (new URLSearchParams(location.search).get('lang') ?? spec.lang) === 'en'
const text = (cn,eng) => en ? eng : cn
const motion = !matchMedia('(prefers-reduced-motion: reduce)').matches
const deg = n => n * Math.PI/180
const group = new T.Scene()
let renderer, view, controls, active = -1, look = 'texture', target, photoIndex = 0
let extent, fit, timer, animate, previous = 0, rerender = false
const parts = [], surfaces = new Map()
let context, walking, paused = false
const colors = key => getComputedStyle(document.documentElement).getPropertyValue('--'+key).trim()
const layerItems = ['context','estimates','cameras','showSingle','names']
const clay = new T.MeshStandardMaterial({roughness:0.86,side:T.DoubleSide})
const stationInk = new T.LineBasicMaterial({transparent:true,opacity:.86})

function palette(key) {
  if (!surfaces.has(key)) surfaces.set(key,new T.MeshStandardMaterial({
    color:colors(key),roughness:1,side:T.DoubleSide,flatShading: key.startsWith('leaf')
  }))
  return surfaces.get(key)
}

function theme(dark) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  setIcon($('theme'),dark ? 'sun':'moon')
  for (const [key, material] of surfaces) material.color.set(colors(key))
  stationInk.color.set(colors('camera'))
  clay.color.set(colors('clay'))
  group.background = new T.Color(colors('base'))
  if (renderer) invalidate()
}

function appendLink(node, item) {
  const a = document.createElement('a')
  const url = new URL(item.url)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return
  a.href = url.href
  a.textContent = item.title
  a.target = '_blank'
  a.rel = 'noopener noreferrer'
  node.append(a)
}
function intro() {
  if (en) {
    document.documentElement.lang = 'en'
    if (spec.english) {
      spec.title = spec.english.title ?? spec.title
      spec.notes = spec.english.notes ?? spec.notes
      spec.blocks.forEach((block,i) => { block.name = spec.english.names?.[i] ?? block.name })
    }
    for (const el of document.querySelectorAll('[data-en]')) el.textContent = el.dataset.en
    for (const el of document.querySelectorAll('[data-en-aria]')) el.setAttribute('aria-label',el.dataset.enAria)
  }
  document.title = spec.title + ' · Spinloom'
  $('title').title = $('title').textContent = spec.title
  if (spec.synthetic && !en) {
    $('photos').querySelector('[data-en]').textContent = '渲染图对照'
    $('cameras').nextElementSibling.textContent = '渲染机位'
  }
  for (const note of spec.notes) {
    const p = document.createElement('p')
    p.textContent = note
    $('notes').append(p)
  }
  for (const link of spec.sources) appendLink($('sources'),link)
  if (spec.credit) appendLink($('credit'),spec.credit)
  if (!spec.sources.length && !spec.notes.length) $('about').hidden = true
  for (const el of document.querySelectorAll('button[aria-label]')) el.title = el.getAttribute('aria-label')
  fillIcons()
  theme(matchMedia('(prefers-color-scheme: dark)').matches)
  $('theme').onclick = () => theme(document.documentElement.dataset.theme !== 'dark')
  $('full').onclick = () => fullScreen($('app')).catch(() => $('app').classList.toggle('maximized'))
  document.addEventListener('fullscreenchange', () => setIcon($('full'),document.fullscreenElement ? 'exit' : 'fit'))
  $('about').onclick = () => { walking?.clear(); $('details').showModal() }
  $('close').onclick = () => $('details').close()
}

async function unpack(encoded) {
  const raw = typeof Uint8Array.fromBase64 === 'function'
    ? Uint8Array.fromBase64(encoded) : Uint8Array.from(atob(encoded), v=>v.charCodeAt(0))
  const bytes = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate'))
  return new Response(bytes).arrayBuffer()
}

async function cloudObject(cloud) {
  const bytes = await unpack(cloud.bytes)
  delete cloud.bytes
  const coords = new Uint16Array(bytes,0,cloud.count*3)
  const colors = new Uint8Array(bytes,cloud.count*6,cloud.count*3)
  const positions = new Float32Array(coords.length)
  const tints = new Uint8Array(colors.length)
  for (let i = 0; i < coords.length; ++i) {
    const k = i%3, ch = colors[i] / 255
    positions[i] = cloud.origin[k] + coords[i] * cloud.step[k]
    tints[i] = Math.round(255 * (ch <= 0.04045 ? ch/12.92 : ((ch+0.055)/1.055)**2.4))
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.BufferAttribute(positions,3))
  geometry.setAttribute('color', new T.BufferAttribute(tints,3,true))
  return new T.Points(geometry, new T.PointsMaterial({size:2, sizeAttenuation:false, vertexColors:true}))
}

async function objects() {
  let meshes
  if (spec.model) {
    const loader = new GLTFLoader()
    const binary = await unpack(spec.model)
    delete spec.model
    $('download').onclick = () => {
      const link = document.createElement('a')
      link.href = URL.createObjectURL(new Blob([binary], {type:'model/gltf-binary'}))
      link.download = 'spinloom-scene.glb'
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 60000)
    }
    $('download').hidden = false
    const asset = await loader.parseAsync(binary,'')
    // Adding a mesh to the viewer detaches it from the loader's scene.
    meshes = [...asset.scene.children]
  }
  const box = new T.Box3()
  for (const entry of spec.blocks) {
    const mesh = entry.slot == null ? null : meshes[entry.slot]
    let texture
    if (mesh) {
      texture = mesh.material = new T.MeshBasicMaterial({
        map:mesh.material.map, side:T.DoubleSide, vertexColors:mesh.geometry.hasAttribute('color')
      })
      mesh.castShadow = true
      group.add(mesh)
    }
    const points = entry.cloud ? await cloudObject(entry.cloud) : null
    if (points) group.add(points)
    const bounds = new T.Box3().setFromObject(mesh ?? points)
    box.union(bounds)
    const size = bounds.getSize(new T.Vector3())
    const center = bounds.getCenter(new T.Vector3())
    const span = Math.max(size.x,size.y,size.z)
    const fill = estimates(entry.estimate,palette)
    const cameras = stations(entry.poses,span*.016,stationInk)
    group.add(fill,cameras)
    const pin = document.createElement('button')
    const name = document.createElement('span')
    pin.title = name.textContent = entry.name
    pin.append(name)
    const idx = parts.length
    pin.onclick = () => focus(idx)
    $('labels').append(pin)
    const nav = placeButton(entry.name,idx)
    const anchor = center.clone()
    anchor.y = bounds.max.y + size.y*0.04
    parts.push({entry,mesh,points,texture,bounds,size,span,center,fill,cameras,pin,anchor,nav})
  }
  const size = box.getSize(new T.Vector3())
  extent = Math.max(size.x,size.y,size.z)
  fit = { center:box.getCenter(new T.Vector3()), size, span:extent }
  if (spec.map) {
    context = district(spec.map,palette)
    group.add(context)
  }
  $('context').parentElement.hidden = !context
  $('estimates').parentElement.hidden = !parts.some(p => p.entry.estimate)
  $('cameras').parentElement.hidden = !parts.some(p => p.entry.poses?.length)
  $('showSingle').parentElement.hidden = parts.length <= 1
  const hasMesh = parts.some(p => p.mesh)
  const hasCloud = parts.some(p => p.points)
  for (const button of document.querySelectorAll('[data-look]')) {
    button.hidden = button.dataset.look === 'points' ? !hasCloud : !hasMesh
    button.onclick = () => { look = button.dataset.look; layers() }
  }
  if (!hasMesh) {
    look = 'points'
    $('render').hidden = true
  }
}

function placeButton(name, index) {
  const button = document.createElement('button')
  button.title = button.textContent = name
  button.onclick = () => focus(index)
  button.dataset.index = index
  $('places').append(button)
  return button
}

function light() {
  const sunlight = new T.DirectionalLight(0xfff8e8,1.85)
  sunlight.position.copy(fit.center).addScaledVector(new T.Vector3(-0.56,1.38,0.87),extent)
  sunlight.target.position.copy(fit.center)
  sunlight.castShadow = true
  sunlight.shadow.mapSize.set(2048,2048)
  const area = extent*1.14
  Object.assign(sunlight.shadow.camera,{left:-area,right:area,top:area,bottom:-area, near:.02*extent, far:4*extent})
  sunlight.shadow.camera.updateProjectionMatrix()
  sunlight.shadow.bias = -0.00015
  sunlight.shadow.normalBias = 0.0008 * extent
  sunlight.shadow.radius = 2
  group.add(sunlight,sunlight.target,new T.HemisphereLight(0xf7faff,0xedebdf,1.84))
}

function rotate(enabled) {
  controls.autoRotate = enabled
  setIcon($('rotate'),enabled ? 'pause' : 'play')
  $('rotate').setAttribute('aria-pressed', String(enabled))
  $('rotate').title = enabled ? text('暂停','Pause') : text('自动旋转','Auto-rotate')
  $('rotate').setAttribute('aria-label',$('rotate').title)
  invalidate()
}

function layers() {
  const isolated = active !== -1 && !walking?.active && $('showSingle').checked
  let photos = 0, triangles = 0, points = 0, anyEstimate = false
  for (const [i,p] of parts.entries()) {
    const show = !isolated || i === active
    p.shown = show
    const usePoints = (look === 'points' && p.points) || !p.mesh
    if (p.mesh) {
      p.mesh.material = look==='clay' ? clay : p.texture
      p.mesh.visible = show && !usePoints
    }
    if (p.points) p.points.visible = !!(show && usePoints)
    p.cameras.visible = show && $('cameras').checked
    p.fill.visible = show && !usePoints && $('estimates').checked && !!p.entry.estimate
    anyEstimate ||= p.fill.visible
    if (show) {
      photos += p.entry.photos
      if (usePoints) points += p.entry.cloud.count
      else triangles += p.entry.faces
    }
  }
  $('estimateNote').hidden = !anyEstimate
  $('showSingle').disabled = active < 0 || !!walking?.active
  if (context) context.visible = $('context').checked && !isolated
  const items = []
  if (photos) items.push(photos+(spec.synthetic ? text(' 张渲染图',' renders') : text(' 张照片',' photos')))
  if (triangles) items.push(triangles.toLocaleString('en-US')+text(' 面',' faces'))
  if (points) items.push(points.toLocaleString('en-US')+text(' 点',' points'))
  $('stats').textContent = items.join(' · ')
  for (const b of document.querySelectorAll('[data-look]')) b.setAttribute('aria-pressed',String(b.dataset.look===look))
  for (const b of $('places').children) b.setAttribute('aria-pressed',String(+b.dataset.index===active))
  const selected = $('places').querySelector('[aria-pressed="true"]')
  if (selected && $('places').scrollWidth > $('places').clientWidth) {
    selected.scrollIntoView({block:'nearest',inline:'nearest'})
  }
  renderer.shadowMap.needsUpdate = true
  invalidate()
}

function tween(position, dest, fov = 38, instant = false) {
  rotate(false)
  target = {
    start:performance.now(), duration:instant || !motion ? 0 : 600, position,dest,fov,
    from:view.position.clone(), fromDest:controls.target.clone(), fromFov:view.fov
  }
  invalidate()
}

function frameScene(index, pos) {
  const region = parts[index] ?? fit
  const right = new T.Vector3(pos.z,0,-pos.x).normalize()
  const up = new T.Vector3().crossVectors(pos,right)
  const tan = Math.tan(deg(19))
  const xLimit = tan * view.aspect * (view.aspect < .8 ? .91 : .86)
  const yLimit = tan * Math.min(view.aspect < .82 ? .68 : .72,Math.max(.48,1-148/$('world').clientHeight))
  let left=-Infinity, rightEdge=-Infinity, above=-Infinity, below=-Infinity
  // Fit a perspective frustum to the vertices. Near corners need more
  // screen space than equally tall details on a distant facade.
  const delta = new T.Vector3()
  for (const part of index<0 ? parts : [region]) {
    const positions = (part.mesh ?? part.points).geometry.getAttribute('position')
    for (let i=0; i<positions.count; ++i) {
      delta.fromBufferAttribute(positions,i).sub(region.center)
      const depth = delta.dot(pos)
      const x = delta.dot(right)/xLimit, y = delta.dot(up)/yLimit
      left = Math.max(left,depth-x)
      rightEdge = Math.max(rightEdge,depth+x)
      above = Math.max(above,depth+y)
      below = Math.max(below,depth-y)
    }
  }
  const aim = region.center.clone()
    .addScaledVector(right,(rightEdge-left)*xLimit/2)
    .addScaledVector(up,(above-below)*yLimit/2)
  return {aim,radius:Math.max((rightEdge+left)/2,(above+below)/2,region.span*.9)}
}

function focus(index, plan = false, instant = false) {
  if (walking?.active) {
    setWalking(false)
    instant = true
  }
  active = index
  const p = parts[index] ?? fit
  const az = plan ? 0 : deg(p.entry?.azimuth ?? spec.azimuth)
  const el = plan ? deg(89.8) : deg(index < 0 ? spec.elevation : 15)
  const pos = new T.Vector3(Math.sin(az)*Math.cos(el),Math.sin(el),Math.cos(az)*Math.cos(el))
  if (index < 0 && parts.length > 1 && view.aspect < 0.88 && !plan) {
    pos.set(-0.54,0.85,0.42).normalize()
  }
  const {aim,radius} = frameScene(index,pos)
  tween(aim.clone().addScaledVector(pos,radius), aim,38,instant)
  photoIndex = 0
  $('photoPanel').hidden = true
  $('photos').hidden = !p.entry?.shots?.length
  $('layer').setAttribute('aria-expanded','false')
  $('layers').hidden = true
  layers()
}

function shot(delta) {
  const { shots } = parts[active].entry
  photoIndex = (photoIndex + delta + shots.length)%shots.length
  const kind = spec.synthetic ? text('渲染图 ','Render ') : text('实拍 ','Photo ')
  $('shotTitle').textContent = kind + (photoIndex+1) + ' / ' + shots.length
  $('shot').src = shots[photoIndex].image
  $('shot').alt = parts[active].entry.name
  $('photoPanel').hidden = false
  $('prevPhoto').disabled = $('nextPhoto').disabled = shots.length < 2
}

function compare() {
  const part = parts[active]
  const photo = part.entry.shots[photoIndex]
  const [x,y,z,a,b,c] = part.entry.poses[photo.pose]
  const pos = new T.Vector3(x,y,z)
  const aim = pos.clone().addScaledVector(new T.Vector3(a,b,c),pos.distanceTo(part.center))
  const aspect = $('shot').naturalWidth / $('shot').naturalHeight || 1.5
  const fov = 2*Math.atan(Math.tan(deg(photo.fov)/2)*Math.max(1,aspect/view.aspect)) * 180/Math.PI
  tween(pos,aim,Math.min(112,fov))
}

function labels() {
  const occupied = []
  const w = $('world').clientWidth, h = $('world').clientHeight
  const toolbar = $('render').parentElement.offsetWidth + 80
  for (const [idx,p] of parts.entries()) {
    const ndc = p.anchor.clone().project(view)
    const x = (ndc.x+1)*w/2, y = (1-ndc.y)*h/2
    const hide = !$('names').checked || !p.shown || idx===active || ndc.z > 1 || ndc.z < -1
      || x < 45 || x > w-54 || y < (x < toolbar ? 110 : 58) || y > h-36
      || occupied.some(([ax,ay]) => Math.abs(x-ax)<114 && Math.abs(y-ay)<38)
    p.pin.hidden = hide
    if (!hide) {
      occupied.push([x,y])
      p.pin.style.transform = 'translate('+x+'px,'+y+'px) translate(-50%,calc(-100% - 16px))'
    }
  }
  const heading = walking?.active ? walking.heading : controls.getAzimuthalAngle()
  $('needle').style.transform = 'rotate('+heading+'rad)'
}

function invalidate() {
  if (!rerender && !paused) {
    rerender = true
    animate = requestAnimationFrame(draw)
  }
}
function draw(time) {
  rerender = false
  if (paused) return
  if (target) {
    const t = target.duration ? Math.max(0,Math.min(1,(time-target.start)/target.duration)) : 1
    const ease = t*t*(3-2*t)
    view.position.lerpVectors(target.from,target.position,ease)
    controls.target.lerpVectors(target.fromDest,target.dest,ease)
    view.fov = T.MathUtils.lerp(target.fromFov,target.fov,ease)
    view.updateProjectionMatrix()
    if (t >= 1) target = null
  }
  const dt = Math.max(0,Math.min(.1,(time-previous)/1000))
  if (walking?.active) walking.step(dt)
  else controls.update(dt)
  previous = time
  // Centimetres separate path, road and turf. A close near plane for
  // walking would quantise them to the same depth in a distant plan view.
  const near = walking?.active ? .04 : Math.max(extent*.0002,view.position.distanceTo(controls.target)*.018)
  if (Math.abs(view.near-near) > near*.05) {
    view.near = near
    view.updateProjectionMatrix()
  }
  renderer.render(group,view)
  labels()
  if (target || controls.autoRotate) invalidate()
}
function resize() {
  const w = $('world').clientWidth, h = $('world').clientHeight
  view.aspect = w / Math.max(h,1)
  view.updateProjectionMatrix()
  renderer.setSize(w,h,false)
  for (const {points} of parts) if (points) points.material.size = w < 700 ? 1.8 : 2.25
  invalidate()
}
function zoom(scale) {
  if (walking?.active) return
  target = null
  view.position.sub(controls.target).multiplyScalar(scale).add(controls.target)
  invalidate()
}

function setWalking(enabled) {
  target = null
  rotate(false)
  controls.enabled = !enabled
  if (enabled) walking.enter()
  else walking.exit()
  $('app').classList.toggle('walking', enabled)
  $('walkPad').hidden = !enabled
  $('walk').setAttribute('aria-pressed',String(enabled))
  $('walkText').textContent = enabled ? text('退出漫游','Exit walk') : text('漫游','Walk')
  $('walk').title = enabled ? text('退出漫游','Exit walk') : text('地面漫游','Walk')
  $('walk').setAttribute('aria-label',$('walk').title)
  $('orbitHint').textContent = enabled
    ? text('WASD 或方向键移动 · 拖动环顾 · Esc 退出','WASD to walk · Drag to look · Esc to exit')
    : text('拖动旋转 · 右键平移 · 滚轮缩放','Drag to orbit · Right drag to pan · Scroll to zoom')
  $('photoPanel').hidden = $('layers').hidden = true
  $('layer').setAttribute('aria-expanded','false')
  $('photos').hidden = enabled || !parts[active]?.entry.shots?.length
  renderer.domElement.setAttribute('aria-label',enabled ? $('orbitHint').textContent
    : text('方向键旋转，加减键缩放，空格自动旋转','Arrows to orbit, plus or minus to zoom, space to rotate'))
  layers()
}

function wire() {
  if (spec.walk && spec.map) {
    walking = walkthrough(spec.map,spec.walk,view,renderer.domElement,$('walkPad'),invalidate)
    $('walk').hidden = false
    $('walk').onclick = () => walking.active ? focus(active) : setWalking(true)
  }
  $('reset').onclick = () => walking?.active ? walking.reset() : focus(active)
  $('north').onclick = () => focus(active,true)
  $('rotate').onclick = () => { target=null; rotate(!controls.autoRotate) }
  $('plus').onclick = () => zoom(.77)
  $('minus').onclick = () => zoom(1.3)
  $('layer').onclick = () => {
    $('layers').hidden = !$('layers').hidden
    $('layer').setAttribute('aria-expanded',String(!$('layers').hidden))
  }
  for (const key of layerItems) $(key).onchange = layers
  $('photos').onclick = () => $('photoPanel').hidden ? shot(0) : $('photoPanel').hidden = true
  $('prevPhoto').onclick = () => shot(-1)
  $('nextPhoto').onclick = () => shot(1)
  $('hidePhoto').onclick = () => { $('photoPanel').hidden = true }
  $('match').onclick = $('locate').onclick = compare
  document.addEventListener('keydown', e => {
    if ($('details').open) return
    if (e.key==='Escape') {
      if (walking?.active) { focus(active); return }
      $('app').classList.remove('maximized')
      $('layers').hidden = $('photoPanel').hidden = true
      $('layer').setAttribute('aria-expanded','false')
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key==='Home') focus(-1)
    if (walking?.active) return
    if (e.key==='+' || e.key==='=') zoom(.85)
    if (e.key==='-') zoom(1.18)
    if (e.target !== renderer.domElement) return
    if (e.key===' ') { e.preventDefault(); $('rotate').click() }
    if (['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) {
      e.preventDefault()
      target = null
      rotate(false)
      const d = view.position.clone().sub(controls.target)
      const sphere = new T.Spherical().setFromVector3(d)
      sphere.theta += e.key==='ArrowLeft' ? -.12 : e.key==='ArrowRight' ? .12 : 0
      sphere.phi += e.key==='ArrowUp' ? -.12 : e.key==='ArrowDown' ? .12 : 0
      view.position.setFromSpherical(sphere.makeSafe()).add(controls.target)
      invalidate()
    }
  })
  document.addEventListener('visibilitychange', () => {
    paused = document.hidden
    if (paused) { cancelAnimationFrame(animate); rerender = false }
    else invalidate()
  })
  let press
  const canvas = renderer.domElement
  canvas.addEventListener('pointerdown', e => {
    press = !walking?.active && e.isPrimary && e.button === 0 ? [e.clientX,e.clientY] : null
    $('layers').hidden = true
    $('layer').setAttribute('aria-expanded','false')
  })
  canvas.addEventListener('pointerup', e => {
    if (!press || Math.hypot(e.clientX-press[0],e.clientY-press[1])>4) return
    const rect = canvas.getBoundingClientRect()
    const pointer = new T.Vector2((e.clientX-rect.left)/rect.width*2-1,1-(e.clientY-rect.top)/rect.height*2)
    const ray = new T.Raycaster()
    ray.params.Points.threshold = extent * .003
    ray.setFromCamera(pointer,view)
    const items = parts.flatMap(p => [p.mesh,p.points]).filter(obj=>obj?.visible)
    const first = ray.intersectObjects(items,false)[0]
    if (!first) return
    const i = parts.findIndex(p=>p.mesh===first.object || p.points===first.object)
    if (i !== active) focus(i)
  })
  controls.addEventListener('change',invalidate)
  controls.addEventListener('start',()=>{ target=null; rotate(false) })
  new ResizeObserver(resize).observe($('world'))
  canvas.addEventListener('webglcontextlost', () => {
    $('loading').textContent = text('图形设备连接中断。请刷新重试。','Graphics context lost. Reload to retry.')
    $('loading').hidden = false
  })
  canvas.addEventListener('webglcontextrestored',()=>{ $('loading').hidden=true; layers() })
}

async function start() {
  intro()
  placeButton(text('总览','Overview'),-1)
  await objects()
  renderer = new T.WebGLRenderer({antialias:true,alpha:false,powerPreference:'high-performance'})
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1,1.8))
  renderer.shadowMap.enabled = !!spec.map
  renderer.shadowMap.type = T.PCFShadowMap
  renderer.shadowMap.autoUpdate = false
  renderer.domElement.tabIndex = 0
  renderer.domElement.setAttribute('aria-label',text('方向键旋转，加减键缩放，空格自动旋转','Arrows to orbit, plus or minus to zoom, space to rotate'))
  $('world').append(renderer.domElement)
  view = new T.PerspectiveCamera(38,1,extent*0.0008,extent*30)
  controls = new OrbitControls(view,renderer.domElement)
  controls.enableDamping = false
  controls.autoRotateSpeed = 1.25
  controls.minDistance = .025*extent
  controls.maxDistance = 8*extent
  controls.maxPolarAngle = Math.PI * (spec.map ? .59 : .985)
  controls.zoomToCursor = true
  light()
  resize()
  wire()
  focus(-1,false,true)
  $('loading').hidden = true
}

start().catch(err => {
  console.error(err)
  $('loading').hidden = false
  $('loading').textContent = text('场景加载失败。请确认文件完整，并使用支持 WebGL 2 的新版浏览器。',
    'Cannot open this scene. Check the file and use a recent WebGL 2 browser.')
})
