import { cinemaPage } from './core/cinema.mjs'
import { fillIcons, setIcon, fullScreen } from './icons.mjs'
import { save } from './media.mjs'
import { limit, wrap } from './core/tour.mjs'
import { maxBytes } from './core/splat.mjs'
import { aim, firstView, keyTime, maxKeys, orbit, pan, viewAt } from './core/rail.mjs'
import { decoder, renderer, lensFor } from './splat-view.mjs'
import { movieFormat, renderMovie } from './splat-movie.mjs'

const $ = id => document.getElementById(id)
const all = selector => [...document.querySelectorAll(selector)]
const screen = $('screen')
const source = $('splat-data')
const seed = JSON.parse(source.textContent)
source.textContent = ''
// Freeze the clean interface before any file, title or user edit reaches it.
const template = '<!DOCTYPE html>\n' + document.documentElement.outerHTML
const labels = all('[data-en]').map(element => [element,element.textContent])
let english = (new URLSearchParams(location.search).get('lang') || seed.lang) === 'en'
const tr = (zh,en) => english ? en : zh

let engine, service, scene, project, view, home
let selected = 0, fraction = 0, playing = false, start = 0, unsaved = false
let edits = [], locked = true, painting, pending = 0, changed = false, toastTimer
let selectedFormat, formatTicket = 0
const formats = {wide:'1920x1080',tall:'1080x1920',square:'1080x1080'}
function fitFrame() {
  const format = formats[project?.aspect]
  if (!format) {
    screen.style.width = screen.style.height = ''
  } else {
    const [w,h] = format.split('x').map(Number)
    const scale = Math.min($('stage').clientWidth/w,$('stage').clientHeight/h)
    screen.style.width = (scale*w)+'px'
    screen.style.height = (scale*h)+'px'
  }
  request()
}

const dimensions = () => {
  const w = screen.clientWidth, h = screen.clientHeight
  const factor = Math.min(devicePixelRatio,2,2400/Math.max(1,w,h),Math.sqrt(3150000/Math.max(1,w*h)))
  return [Math.max(1,Math.round(w*factor)),Math.max(1,Math.round(h*factor))]
}

function notice(message) {
  clearTimeout(toastTimer)
  $('toast').hidden = false
  $('toast').textContent = message
  toastTimer = setTimeout(() => $('toast').hidden=true,4300)
}

function failure(code) {
  const vertex = /^vertex:(\d+)$/.exec(code)
  if (vertex) {
    return tr('无法读取第 '+vertex[1]+' 个顶点。请检查该行的列数和数值。',
      'Cannot read vertex '+vertex[1]+'. Check the column count and values on that row.')
  }
  const reasons = {
    format:tr('请选择单个 .splat 或 .ply 文件。','Choose one .splat or .ply file.'),
    limit:tr('超过上限。请使用不超过 100 万点、384 MiB 的文件。','Use at most 1,000,000 points and 384 MiB.'),
    header:tr('无法读取 PLY 文件头。','Cannot read this PLY header.'),
    binary:tr('请导出 PLY 1.0 文件，可选 ASCII 或二进制。','Export PLY 1.0 in ASCII or binary format.'),
    layout:tr('需要标准高斯、SuperSplat 压缩或彩色顶点 PLY。','Use a 3DGS, SuperSplat or RGB point PLY.'),
    truncated:tr('文件为空或记录不完整，请检查文件大小。','Empty file or incomplete records. Check the file size.'),
    values:tr('坐标、半径或旋转数据无效。','Invalid position, scale or rotation.'),
    empty:tr('场景中的点全部透明。','All points are transparent.'),
    webgl:tr('浏览器无法启动 WebGL 2，请检查硬件加速。','WebGL 2 is unavailable. Check hardware acceleration.'),
    worker:tr('无法启动后台计算，请检查浏览器的 Worker 支持。','The calculation worker is unavailable.'),
    gpu:tr('显存或纹理尺寸不足，请用较小的场景。','Insufficient texture space. Try a smaller scene.'),
    lost:tr('图形上下文已中断，正在等待恢复。','Graphics context lost. Waiting for recovery.')
  }
  return reasons[code] || tr('无法打开场景，请检查文件或浏览器支持。','Unable to open the scene. Check the file and browser support.')
}

function problem(error) {
  pause()
  locked = true
  $('desk').inert = true
  $('loading').hidden = true
  $('problem').hidden = false
  $('reason').textContent = failure(error.message)
  if (error.message !== 'lost') console.error(error)
}

function label(el, text) {
  el.setAttribute('aria-label',text)
  el.title = text
}

function localize() {
  document.documentElement.lang = tr('zh-CN','en')
  document.title = 'Spinloom · ' + tr('高斯运镜台','Splat Cinema')
  for (const [el,zh] of labels) el.textContent = tr(zh,el.dataset.en)
  for (const el of all('[data-label]')) label(el,tr(...el.dataset.label.split('|')))
  $('language').textContent = tr('EN','中文')
  label($('language'),tr('Switch to English','切换到中文'))
  if (project) sync()
}

const title = () => tr(project.title,project.en || project.title)
const clock = seconds => {
  const tenths = Math.round(seconds * 10)
  return String(Math.floor(tenths / 600)).padStart(2,'0') + ':' + ((tenths%600)/10).toFixed(1).padStart(4,'0')
}
const atKey = i => keyTime(i,project.keys.length,project.loop)
const canPlay = () => project.keys.length>1

function playState() {
  setIcon($('play'),playing ? 'pause' : 'play')
  label($('play'),playing ? tr('暂停','Pause') : tr('播放运镜','Play camera path'))
  $('play').disabled = $('scrub').disabled = $('loop').disabled = !canPlay()
  $('loop').setAttribute('aria-pressed',project.loop)
}

function progress() {
  $('time').textContent = clock(fraction*project.duration)
  $('end').textContent = clock(project.duration)
  $('scrub').value = fraction
  $('scrub').setAttribute('aria-valuetext',$('time').textContent)
  $('played').style.width = (fraction*100)+'%'
  for (const [i,mark] of [...$('marks').children].entries()) mark.classList.toggle('past',atKey(i)<=fraction)
  $('angle').textContent = Math.round(view.fov)+'°'
  $('fov').value = view.fov
}

function selection() {
  for (const [i,btn] of [...$('keys').children].entries()) btn.setAttribute('aria-pressed',i===selected)
  $('earlier').disabled = selected===0
  $('later').disabled = selected===project.keys.length-1
  $('remove').disabled = !canPlay()
  $('add').disabled = project.keys.length>=maxKeys
}

function sync() {
  const {look,keys,duration,example} = project
  const type = scene.kind==='rgb' ? tr('彩色点云','RGB points') : tr('高斯点','splats')
  const count = scene.count.toLocaleString(english?'en-US':'zh-CN')
  $('name').value = $('title').textContent = title()
  $('detail').textContent = count+' '+type
  $('sample').hidden = !example
  $('modelInfo').textContent = scene.kind==='rgb'
    ? tr('彩色点云按场景尺寸估算点半径，没有训练得到的高斯参数。','RGB cloud with estimated point size. No trained Gaussian parameters.')
    : scene.kind==='surface' ? tr('由环拍贴图网格采样，保留原轮廓模型的形状和局限。','Sampled from the textured photo mesh. Shape is limited by the original silhouettes.')
    : scene.terms ? tr('随视角变化的颜色，球谐阶数 ','View-dependent colour, SH degree ') + (Math.sqrt(scene.terms)-1)
    : tr('固定颜色 · 拖入 .ply 或 .splat 可换场景。','Fixed colour · Drop a .ply or .splat to replace the scene.')
  $('keyTitle').textContent = tr('机位','Views')+' · '+keys.length
  $('keys').replaceChildren()
  $('marks').replaceChildren()
  for (let i = 0; i < keys.length; i++) {
    const btn = document.createElement('button')
    btn.textContent = String(i+1).padStart(2,'0')
    label(btn,tr('机位 ','View ')+(i+1)+' · '+clock(atKey(i)*duration))
    btn.onclick = () => jump(i)
    $('keys').append(btn)
    const mark = document.createElement('b')
    mark.style.left = atKey(i)*100+'%'
    $('marks').append(mark)
  }
  $('projection').value = look.projection || 'perspective'
  $('lensLabel').textContent = look.projection==='orthographic'
    ? tr('等效视野','Equiv. FOV') : tr('视野','Field of view')
  $('aspect').value = project.aspect || 'auto'
  fitFrame()
  $('duration').value = duration
  $('seconds').textContent = duration+' s'
  for (const key of ['up','sky','ev','radius','aperture']) $(key).value = look[key]
  $('exposure').textContent = look.ev.toFixed(2)
  $('size').textContent = look.radius.toFixed(2)+'×'
  $('blur').textContent = Math.round(100*look.aperture)+'%'
  $('aperture').disabled = look.points
  $('points').setAttribute('aria-pressed',look.points)
  $('splats').setAttribute('aria-pressed',!look.points)
  $('undo').disabled = !edits.length
  playState()
  progress()
  selection()
}

function poseAt(t) {
  fraction = limit(t,0,1)
  view = viewAt(project.keys,fraction,project.loop)
  const n = project.keys.length
  const index = Math.floor(fraction * (project.loop ? n : n-1) + .000001) % n
  if (index !== selected) {
    selected = index
    selection()
  }
  progress()
}

function pause() {
  if (!playing) return
  playing = false
  playState()
}

function play() {
  if (playing) return pause()
  if (!canPlay() || locked) return
  if (fraction>=1) fraction = 0
  start = performance.now()-fraction*1000*project.duration
  playing = true
  playState()
  request()
}

async function paint(now) {
  pending = 0
  if (locked || !scene) return
  changed = false
  if (playing) {
    const time = Math.max(0,now-start)/(project.duration*1000)
    poseAt(project.loop ? time%1 : time)
    if (time>=1 && !project.loop) pause()
  }
  painting = engine.draw(view,project.look,...dimensions())
  try { await painting }
  catch (error) { problem(error) }
  finally {
    painting = null
    if (changed || playing) request()
  }
}
function request() {
  if (locked || !scene) return
  changed = true
  if (!painting && !pending) pending = requestAnimationFrame(paint)
}
function frame(next) {
  pause()
  view = next
  progress()
  request()
}
function jump(i) {
  pause()
  poseAt(atKey(i))
  request()
}
function panel(visible) {
  $('panel').hidden = !visible
  $('edit').setAttribute('aria-expanded',visible)
  request()
}

function checkpoint() {
  pause()
  edits.push(structuredClone({project,view,selected,fraction,unsaved}))
  if (edits.length > 40) edits.shift()
  $('undo').disabled = false
  unsaved = true
}

function undo() {
  if (!edits.length) return
  pause()
  ;({project,view,selected,fraction,unsaved} = edits.pop())
  sync()
  request()
}

function revise(action) {
  const keys = project.keys
  checkpoint()
  if (action === 'orbit') {
    project.keys = orbit(view)
    project.loop = true
    selected = 0
  } else if (action === 'add') {
    keys.splice(++selected,0,view)
  } else if (action === 'replace') {
    keys[selected] = view
  } else if (action === 'remove') {
    keys.splice(selected,1)
    selected = Math.min(selected,keys.length-1)
    if (keys.length === 1) project.loop = false
  } else {
    const key = keys.splice(selected,1)[0]
    selected += action === 'earlier' ? -1 : 1
    keys.splice(selected,0,key)
  }
  jump(selected)
  sync()
}

function timeline() {
  for (const action of ['add','replace','orbit','earlier','later','remove']) $(action).onclick = () => revise(action)
  $('undo').onclick = undo
  $('edit').onclick = () => panel($('panel').hidden)
  $('close').onclick = () => panel(false)
  $('play').onclick = play
  $('loop').onclick = () => {
    checkpoint()
    project.loop = !project.loop
    jump(selected)
    sync()
  }
  $('name').onchange = e => {
    const value = e.target.value.trim()
    if (value && value !== title()) {
      checkpoint()
      project.title = value
      project.en = ''
    }
    $('name').value = $('title').textContent = title()
  }
  $('scrub').oninput = e => {
    pause()
    poseAt(+e.target.value)
    request()
  }
  $('aspect').onchange = e => {
    checkpoint()
    project.aspect = e.target.value
    fitFrame()
  }
  $('fov').oninput = e => frame({...view,fov:+e.target.value})
  for (const key of ['duration','ev','radius','aperture']) {
    let dragging = false
    $(key).oninput = e => {
      if (!dragging) checkpoint()
      dragging = true
      if (key==='duration') project.duration = +e.target.value
      else project.look[key] = +e.target.value
      sync()
      request()
    }
    $(key).onchange = $(key).onblur = () => dragging=false
  }
  for (const key of ['sky','up','projection']) $(key).onchange = e => {
    checkpoint()
    project.look[key] = key==='sky' ? +e.target.value : e.target.value
    if (key==='projection') sync()
    request()
  }
  for (const id of ['splats','points']) $(id).onclick = () => {
    const points = id==='points'
    if (points === project.look.points) return
    checkpoint()
    project.look.points = points
    sync()
    request()
  }
}

function navigation() {
  const fingers = new Map()
  let previousTap, startTap
  const move = (yaw,pitch) => frame({...view,az:wrap(view.az+yaw),el:limit(view.el+pitch,-1.555,1.555)})
  const zoom = factor => frame({...view,d:limit(view.d*factor,.015,32)})
  function slide(x,y) {
    frame(pan(view,x,y,Math.min(screen.clientWidth,screen.clientHeight)))
  }
  async function focus(x,y) {
    const r = screen.getBoundingClientRect(), before = view
    const pose = lensFor(view,project.look.up,r.width,r.height,project.look.projection)
    let point
    try { point = await service.pick(pose,x-r.left-r.width/2,r.top+r.height/2-y,r.height) }
    catch (e) {
      if (!locked && before===view) notice(failure(e.message))
      return
    }
    if (before!==view || locked) return
    if (!point) return notice(tr('请双击模型表面。','Double-click the surface of the model.'))
    frame(aim(view,project.look.up,point,project.look.projection==='orthographic'))
    notice(tr('已设置环绕中心。','Orbit centre set.'))
  }
  screen.oncontextmenu = e => e.preventDefault()
  screen.ondblclick = e => {
    if (!locked && !e.sourceCapabilities?.firesTouchEvents) focus(e.clientX,e.clientY)
  }
  screen.onpointerdown = e => {
    if (locked) return
    pause()
    screen.setPointerCapture(e.pointerId)
    fingers.set(e.pointerId,e)
    if (e.pointerType==='touch') startTap = fingers.size===1 ? e : null
  }
  const distance = (a,b) => Math.hypot(b.clientX-a.clientX,b.clientY-a.clientY)
  screen.onpointermove = e => {
    const prev = fingers.get(e.pointerId)
    if (!prev || locked) return
    const x = e.clientX-prev.clientX, y = e.clientY-prev.clientY
    fingers.set(e.pointerId,e)
    if (fingers.size===2) {
      const other = [...fingers.values()].find(f => f!==e)
      slide(x*.5,y*.5)
      zoom(Math.max(1,distance(other,prev))/Math.max(1,distance(other,e)))
    } else if (fingers.size===1) {
      if (e.shiftKey || (e.buttons&6)) slide(x,y)
      else move(-x*.006,y*.006)
    }
  }
  screen.onpointerup = e => {
    fingers.delete(e.pointerId)
    if (e.pointerType==='touch' && startTap && distance(e,startTap)<8 && e.timeStamp-startTap.timeStamp<300) {
      if (previousTap && e.timeStamp-previousTap.timeStamp<350 && distance(e,previousTap)<28) {
        focus(e.clientX,e.clientY)
        previousTap = null
      } else previousTap = e
    }
    startTap = null
  }
  screen.onlostpointercapture = screen.onpointercancel = e => fingers.delete(e.pointerId)
  screen.addEventListener('wheel',e => {
    e.preventDefault()
    if (!locked) zoom(Math.exp(limit(e.deltaY*(e.deltaMode ? .034 : .0012),-.6,.6)))
  },{passive:false})
  $('home').onclick = () => {
    selected = fraction = 0
    selection()
    frame(home)
  }
  window.addEventListener('keydown',e => {
    if (locked || document.querySelector('dialog[open]') || e.target.matches('input,select')) return
    if (e.ctrlKey || e.metaKey) {
      if (e.key.toLowerCase()==='z') {
        e.preventDefault()
        undo()
      }
      return
    }
    if (e.altKey) return
    if (e.code==='Space' && !e.target.closest('button')) play()
    else if (e.key==='ArrowLeft') move(-.08,0)
    else if (e.key==='ArrowRight') move(.08,0)
    else if (e.key==='ArrowUp') move(0,.07)
    else if (e.key==='ArrowDown') move(0,-.07)
    else if (['+','='].includes(e.key)) zoom(.88)
    else if (e.key==='-') zoom(1/.88)
    else if (e.key==='Home') $('home').click()
    else if (e.key==='Escape') {
      document.documentElement.classList.remove('maximized')
      panel(false)
    } else return
    e.preventDefault()
  })
}

function decode64(text) {
  const raw = atob(text)
  const bytes = new Uint8Array(raw.length)
  for (let i=0; i<raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes
}
function newProject(item) {
  const cloud = item.kind === 'rgb'
  return {
    title:'未命名场景', en:'Untitled scene', keys:[{...firstView(),az:item.frame.az}], duration:10, loop:false,
    look:{up:cloud ? 'z' : '-y', sky:0,tide:-1,ev:0,radius:1,points:cloud,aperture:0}
  }
}

function lock(busy) {
  locked = busy || !$('problem').hidden
  $('desk').inert = locked
  if (busy) pause()
  else request()
}

async function openScene(file) {
  if (file && locked) return
  lock(true)
  $('loading').hidden = false
  $('toast').hidden = true
  let next, bound = false
  try {
    await painting
    if (file && file.size > maxBytes) throw Error('limit')
    const type = file ? file.name.split('.').pop().toLowerCase() : 'splat'
    if (type!=='splat' && type!=='ply') throw Error('format')
    const buffer = file ? await file.arrayBuffer() : decode64(seed.base).buffer
    const meta = file ? {} : {frame:seed.frame,terms:seed.terms,kind:seed.kind,sh:decode64(seed.sh || '')}
    next = decoder()
    const item = await next.open(buffer,type,meta)
    const draft = file ? newProject(item) : seed.project
    const initial = file ? draft.keys[0] : seed.view || draft.keys[0]
    engine.bind(item,next)
    bound = true
    await engine.draw(initial,draft.look,...dimensions())
    service?.stop()
    service = next
    scene = item
    project = draft
    view = home = initial
    selected = file ? 0 : seed.selected || 0
    fraction = file ? 0 : seed.fraction || 0
    seed.base = seed.sh = seed.project = seed.view = null
    edits = []
    unsaved = false
    sync()
    if (file) panel(true)
  } catch (e) {
    next?.stop()
    if (!scene) return problem(e)
    if (bound) engine.bind(scene,service)
    notice(failure(e.message))
  } finally {
    if (scene && $('problem').hidden) lock(false)
    $('loading').hidden = true
  }
}

function confirmReplace(action) {
  if (!unsaved) return action()
  pause()
  $('confirm').onclick = () => {
    $('replaceScene').close()
    action()
  }
  $('replaceScene').showModal()
}
function files() {
  function choose(items) {
    if (locked || !items.length || document.querySelector('dialog[open]')) return
    if (items.length!==1) return notice(failure('format'))
    const file = items[0]
    confirmReplace(() => openScene(file))
  }
  $('open').onclick = () => $('files').click()
  $('files').onchange = e => {
    choose(e.target.files)
    e.target.value = ''
  }
  $('reopen').onclick = () => confirmReplace(() => location.reload())
  window.ondragover = e => {
    e.preventDefault()
    if (!locked && !document.querySelector('dialog[open]')) $('drop').hidden = false
  }
  window.ondragleave = e => { if (!e.relatedTarget) $('drop').hidden = true }
  window.ondrop = e => {
    e.preventDefault()
    $('drop').hidden = true
    choose(e.dataTransfer.files)
  }
}

function exportHtml() {
  const state = {lang:tr('zh','en'),project,view,selected,fraction}
  save(cinemaPage(template,scene,state),'Spinloom-scene.html')
  unsaved = false
}

async function still() {
  if (locked) return
  lock(true)
  try {
    await painting
    const format = formats[project.aspect]
    const [w,h] = format ? format.split('x').map(Number) : dimensions()
    const factor = format ? 1 : Math.max(1,1920/Math.max(w,h))
    await engine.draw(view,project.look,Math.round(w*factor),Math.round(h*factor))
    const blob = await new Promise(resolve => screen.toBlob(resolve,'image/png'))
    if (!blob) throw Error('png')
    save(blob,'Spinloom-still.png')
  } catch {
    notice(tr('截图失败，请检查图形加速。','Could not save the still. Check graphics acceleration.'))
  } finally { lock(false) }
}

async function probe() {
  const ticket = ++formatTicket
  const btn = $('movie')
  const message = $('codecInfo')
  selectedFormat = null
  btn.disabled = true
  if (!canPlay()) {
    btn.textContent = tr('视频','Video')
    message.textContent = tr('短片至少需要两个机位，可在「编辑运镜」里生成环绕。','Add two or more views, or use Make orbit in Edit path.')
    return
  }
  btn.textContent = tr('检测中…','Checking…')
  message.textContent = ''
  const format = await movieFormat($('format').value)
  if (ticket !== formatTicket) return
  selectedFormat = format
  if (!format) {
    btn.textContent = tr('不可用','Unavailable')
    message.textContent = tr('没有可用的视频编码器，请尝试较低的分辨率或使用支持 WebCodecs 的浏览器。','No encoder available. Try a lower resolution or a browser with WebCodecs.')
    return
  }
  btn.disabled = false
  btn.textContent = format.extension.toUpperCase()
  message.textContent = project.duration + tr(' 秒 · 无声，按所选画幅逐帧渲染。',' s · Silent, rendered frame by frame in the selected aspect ratio.')
}

async function movie() {
  if (!selectedFormat || locked) return
  const format = selectedFormat
  const modal = $('progress')
  const controller = new AbortController()
  $('publish').close()
  lock(true)
  $('task').textContent = tr('正在渲染短片','Rendering movie')
  $('progressText').textContent = ''
  $('meter').value = 0
  $('cancel').disabled = false
  $('cancel').onclick = () => {
    $('cancel').disabled = true
    controller.abort()
  }
  modal.oncancel = e => { e.preventDefault(); $('cancel').click() }
  modal.showModal()
  try {
    await painting
    const blob = await renderMovie(screen,engine,project,format,controller.signal,(done,total) => {
      $('meter').value = done/total
      $('progressText').textContent = done+' / '+total+tr(' 帧',' frames')
    })
    save(blob,'Spinloom-film.'+format.extension)
  } catch (e) {
    if (controller.signal.aborted) notice(tr('已取消渲染。','Movie cancelled.'))
    else {
      console.error(e)
      notice(tr('视频编码失败，请尝试较低的分辨率。','Video encoding failed. Try a lower resolution.'))
    }
  } finally {
    modal.close()
    lock(false)
  }
}

function controls() {
  $('help').onclick = () => { pause(); $('guide').showModal() }
  $('language').onclick = () => {
    $('toast').hidden = true
    english = !english
    localize()
  }
  $('full').onclick = () => fullScreen(document.documentElement).catch(() => notice(tr('当前浏览器无法全屏。','Fullscreen is unavailable.')))
  $('picture').onclick = still
  $('export').onclick = () => {
    pause()
    if (formats[project.aspect]) $('format').value = formats[project.aspect]
    const up = $('up').selectedOptions[0].textContent
    $('modelExport').textContent = tr(
      '固定颜色，向上轴 '+up+'。不含镜头和高阶球谐。',
      'Fixed colour, '+up+' up. Excludes path and higher-order SH.'
    )
    $('publish').showModal()
    probe()
  }
  for (const button of all('.dismiss')) button.onclick = () => button.closest('dialog').close()
  $('html').onclick = () => {
    $('publish').close()
    try { exportHtml() }
    catch { notice(tr('网页导出失败，请检查可用内存。','Could not export HTML. Check available memory.')) }
  }
  $('splatFile').onclick = () => {
    $('publish').close()
    save(new Blob([scene.base],{type:'application/octet-stream'}),'Spinloom.splat')
  }
  $('png').onclick = () => { $('publish').close(); still() }
  $('format').onchange = probe
  $('movie').onclick = movie
  $('retry').onclick = () => location.reload()
  screen.addEventListener('webglcontextlost',e => {
    e.preventDefault()
    if ($('progress').open) $('cancel').click()
    problem(Error('lost'))
  })
  screen.addEventListener('webglcontextrestored',() => {
    if (!scene) return
    try {
      engine = renderer(screen)
      engine.bind(scene,service)
      $('problem').hidden = true
      lock(false)
    } catch (e) { problem(e) }
  })
  document.addEventListener('visibilitychange',() => { if (document.hidden) pause() })
  new ResizeObserver(fitFrame).observe($('stage'))
}

fillIcons()
localize()
controls()
files()
navigation()
timeline()
try {
  engine = renderer(screen)
  openScene()
} catch (error) { problem(error) }
