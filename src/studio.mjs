import { sampleModel } from './photo-surface.mjs'
import { openRefinement } from './refine.mjs'
import { orbit } from './core/rail.mjs'
import { cinemaPage } from './core/cinema.mjs'
import { defaults } from './core/model.mjs'
import { radians, TAU, parseCameras } from './core/camera.mjs'
import { $, all, localize, tip, tr, label, errorText, sizeText } from './labels.mjs'
import { setIcon, fillIcons, fullScreen } from './icons.mjs'
import { Viewport } from './viewport.mjs'
import { createEditor } from './editor.mjs'
import { LIMIT, photograph, video, waitFor, images, fromVideo, dataUrl, photoUrls, unpack, save } from './media.mjs'

const settings = { ...defaults }
let sample = false, result, busy, noteTimer, lastView = -1, previousMode = 'photos'
let lastName = '', dragging = -1, append = false, rendering = false
const view = new Viewport($('screen'), updateView, key => notify(key, true))
const editor = createEditor(view, settings, invalidate, notify)
view.mark = (e, type) => { if (!busy) editor.mark(e,type) }
view.overlay = (ctx,frame,rect) => editor.overlay(ctx,frame,rect,result?.summary)
const current = () => view.frames[view.index]
const workerUrl = URL.createObjectURL(new Blob([WORKER_SOURCE], {type:'text/javascript'}))
const fileBlob = () => new Blob([result.glb], {type:'model/gltf-binary'})

function notify(code, error = false) {
  clearTimeout(noteTimer)
  const text = code instanceof Error ? errorText(code) : label(code)
  const dialog = document.querySelector('dialog[open] .dialogError')
  if (dialog) {
    dialog.hidden = false
    dialog.textContent = text
    return
  }
  $('message').textContent = text
  $('notice').classList.toggle('problem', error)
  $('notice').hidden = false
  if (!error) noteTimer = setTimeout(() => { $('notice').hidden = true }, 4400)
}
function dialog(id) {
  view.play(false)
  for (const p of all('.dialogError')) p.hidden = true
  $(id).showModal()
}
function theme(dark) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  setIcon($('theme'),dark ? 'sun' : 'moon')
}
function setProgress(stage, fraction) {
  $('activity').textContent = label(stage) + ' · ' + Math.round(100*fraction) + '%'
  $('meter').value = fraction
}
const stages = { segment:[0,0.1], carve:[0.1,0.46], surface:[0.56,0.1], project:[0.66,0.2], texture:[0.86,0.1] }

async function job(stage, task) {
  if (busy) return false
  busy = new AbortController()
  const { signal } = busy
  view.play(false)
  $('notice').hidden = true
  $('progress').hidden = false
  setProgress(stage,0)
  for (const id of ['setup','cutout','strip','paintTools','views']) $(id).inert = true
  $('sample').disabled = true
  update()
  try {
    await task(signal)
    return true
  } catch (e) {
    if (signal.aborted) notify('stop')
    else {
      if (e.message?.startsWith('mask:')) {
        view.select(+e.message.split(':')[1])
        switchView('mask')
      }
      notify(e,true)
    }
    return false
  } finally {
    busy = null
    $('progress').hidden = true
    $('sample').disabled = false
    for (const id of ['setup','cutout','strip','paintTools','views']) $(id).inert = false
    update()
  }
}

function updateView(v) {
  const { index, zoom, frames, mode, auto } = v
  const yaw = mode === 'model' ? v.yaw : v.angles[index] ?? 0
  const display = Math.round(yaw * 360/TAU + 360) % 360
  $('angle').textContent = frames.length ? ((display+360)%360) + '°' : '–'
  $('zoom').textContent = Math.round(zoom*100) + '%'
  if ($('play').getAttribute('aria-pressed') !== String(auto)) {
    setIcon($('play'), auto ? 'pause' : 'play')
    $('play').setAttribute('aria-pressed',String(auto))
    tip('play', auto ? tr('暂停','Pause') : tr('自动旋转','Auto-rotate'))
  }
  if (lastView === index && lastName === current()?.name) return
  lastName = current()?.name
  lastView = index
  const strip = $('strip')
  strip.querySelector('[aria-current="true"]')?.removeAttribute('aria-current')
  const thumb = strip.children[index]
  if (thumb) {
    thumb.setAttribute('aria-current','true')
    const x = thumb.offsetLeft - strip.offsetLeft
    if (x < strip.scrollLeft || x+thumb.offsetWidth > strip.scrollLeft+strip.clientWidth) {
      strip.scrollLeft = Math.max(0,x-(strip.clientWidth-thumb.offsetWidth)*0.5)
    }
  }
  $('filename').textContent = lastName ?? ''
  $('filename').title = lastName ?? ''
  $('counter').textContent = frames.length ? (index+1) + ' / ' + frames.length : '0'
  $('earlier').disabled = !!busy || index <= 0
  $('later').disabled = !!busy || index >= frames.length-1
  if (mode === 'mask') editor.sync(result?.summary)
}

function update() {
  const frames = view.frames, has = !!frames.length
  const { summary } = result ?? {}
  const ready = !!summary
  $('which').textContent = !has ? tr('无照片','Empty') : sample ? tr('相机 · 渲染样例','Camera · Renders')
    : settings.calibration ? tr('标定序列','Calibrated') : tr('我的素材','My photos')
  $('sourceNote').textContent = !has ? tr('按文件名排序 · 支持 JPG、PNG、WebP、MP4 等','Sorted by name · JPG, PNG, WebP, MP4 and more')
    : sample ? tr('内置样例 · 24 张相机渲染图','Sample · 24 camera renders') : frames.length + tr(' 个视角 · 点击上方按钮可替换整组',' views · Open files to replace this set')
  $('empty').hidden = has
  $('strip').hidden = !has
  $('open').disabled = $('append').disabled = !!busy
  $('remove').disabled = !!busy || !has
  $('export').disabled = !!busy || frames.length < 2
  $('generate').disabled = !!busy || frames.length < 4
  $('generateText').textContent = ready ? tr('重新生成模型','Rebuild mesh') : tr('生成三维模型','Build 3D model')
  $('editMask').disabled = !has
  for (const id of ['smaller','larger','home','play']) $(id).disabled = !has
  $('play').disabled = frames.length < 2
  for (const b of all('[data-view]')) b.disabled = !has || (b.dataset.view === 'model' && frames.length < 4)
  $('metrics').hidden = !ready
  $('advice').hidden = ready
  $('advice').classList.remove('warning')
  $('status').textContent = ready ? summary.seconds.toFixed(2) + tr(' 秒',' s') : tr('尚未生成','Not built')
  if (ready) {
    $('size').textContent = $('exportSize').textContent = sizeText(result.glb.byteLength)
    $('triangles').textContent = summary.faces.toLocaleString('en-US')
    const values = summary.quality.map(q => q.iou)
    const score = values.reduce((s,v) => s+v,0) / values.length
    $('fit').textContent = (score * 100).toFixed(1) + '%'
    if (summary.border || score < 0.82 || Math.min(...values) < 0.67 || summary.clipped.some(Boolean)) {
      $('advice').textContent = summary.border || summary.clipped.some(Boolean)
        ? tr('部分轮廓碰到画面或重建边界，建议检查。','Some cutouts touch the image or volume edges.')
        : tr('轮廓偏差较大，请检查顺序、抠图和俯角。','Poor fit. Check order, cutouts and elevation.')
      $('advice').hidden = false
      $('advice').classList.add('warning')
    }
  } else $('advice').textContent = frames.length === 1
    ? tr('再加一张可导出照片环视，至少 4 张可建模。','Add another photo for a spin, or at least four in total for a mesh.')
    : frames.length < 4
    ? tr('至少需要 4 个视角，沿水平方向均匀拍一整圈。','Use at least four views spaced around one full turn.')
    : tr('模型由轮廓重建。先检查背景分离和拍摄角度。','Check cutouts and elevation before intersecting silhouettes.')
  Array.from($('strip').children).forEach((b,i) => b.toggleAttribute('data-bad', !!summary &&
    (summary.quality[i].iou < 0.72 || summary.clipped[i])))
  $('saveGlb').disabled = $('saveViewer').disabled = $('saveCinema').disabled = $('fitChoice').disabled = !ready
  $('refine').hidden = !ready
  $('refine').disabled = !!busy
  $('generate').classList.toggle('primary',!ready)
  $('generate').classList.toggle('outline',ready)
  $('savePhotos').disabled = frames.length < 2
  $('turnControls').hidden = $('manual').hidden = !!settings.calibration
  $('calibrated').hidden = $('forget').hidden = !settings.calibration
  $('calibNote').textContent = settings.calibration ? label('settings')
    : tr('普通环拍无需导入。支持 Middlebury 格式的 K、R、t。','Optional. Supply Middlebury camera matrices K, R, t for calibrated shots.')
  for (const k of ['tilt','fov','padding','smoothing']) {
    $(k).value = settings[k]
    $(k+'Out').textContent = k === 'fov' && !settings.fov ? tr('正交','Orthographic')
      : k === 'padding' ? (settings.padding/20).toFixed(2)+'%' : settings[k] + (k === 'tilt' || k === 'fov' ? '°' : '')
  }
  for (const k of ['align','slack']) $(k).checked = settings[k]
  $('direction').value = settings.reverse ? 'left' : 'right'
  for (const b of all('[data-level]')) b.setAttribute('aria-pressed', String(+b.dataset.level === settings.grid))
  editor.sync(summary)
  $('screen').classList.toggle('shadow', view.mode === 'model' || (view.mode === 'photos' && has && editor.cutout(current()).alpha))
  lastView = -1
  updateView(view)
  view.request()
}

function switchView(mode) {
  if (mode === 'model' && !result?.canView) {
    if (!result && view.frames.length >= 4 && !busy) void generate()
    else if (result) notify('webgl',true)
    return
  }
  if (view.mode !== 'mask') previousMode = view.mode
  view.switch(mode)
  for (const b of all('[data-view]')) b.setAttribute('aria-pressed',String(b.dataset.view === mode))
  $('styles').hidden = mode !== 'model'
  $('paintTools').hidden = $('cutout').hidden = mode !== 'mask'
  $('orbitTools').hidden = $('setup').hidden = mode === 'mask'
  $('hint').textContent = mode === 'mask' ? tr('蓝色部分将被移除','Blue will be removed') : tr('拖动旋转 · 滚轮缩放','Drag to rotate · Scroll to zoom')
  update()
}

function invalidate() {
  if (result) {
    result = null
    void view.setModel(null)
  }
  view.angles = view.frames.map((_,i) => TAU * i / view.frames.length * (settings.reverse ? -1 : 1))
  view.select(view.index)
  view.initialPitch = view.pitch = radians(settings.tilt)
  if (view.mode === 'model') switchView('photos')
  else update()
}


function build(signal) {
  return new Promise((resolve,reject) => {
    if (!window.OffscreenCanvas) throw Error('worker')
    const worker = new Worker(workerUrl)
    const abort = () => finish(signal.reason)
    function finish(error, output) {
      signal.removeEventListener('abort', abort)
      worker.terminate()
      if (error) reject(error)
      else resolve(output)
    }
    signal.addEventListener('abort', abort)
    worker.onmessage = ({data}) => {
      if (data.error) finish(Error(data.error))
      else if (data.glb) finish(null,data)
      else {
        const [start,span] = stages[data.stage]
        setProgress(data.stage,start + span*data.fraction)
      }
    }
    worker.onerror = () => finish(Error('worker'))
    worker.onmessageerror = worker.onerror
    const frames = view.frames.map(({bitmap,redo,...frame}) => frame)
    try { worker.postMessage({frames, options:settings}) }
    catch (e) { finish(e) }
  })
}

async function generate() {
  if (view.frames.length < 4 || rendering || busy) return
  rendering = true
  try {
    await job('segment',async signal => {
      const output = await build(signal)
      setProgress('finish',0.98)
      try {
        await view.setModel(output.glb)
        output.canView = true
      } catch {
        output.canView = false
        notify('webgl',true)
      }
      signal.throwIfAborted()
      result = output
      view.angles = output.summary.angles
      view.yaw = view.angles[view.index]
      view.zoom = 1
      view.initialPitch = view.pitch = radians(settings.calibration ? 12 : settings.tilt)
      if (output.canView) switchView('model')
      else switchView('photos')
    })
  } finally {
    rendering = false
  }
}

function reorder(from, to) {
  if (busy || from === to || from < 0 || to < 0 || from >= view.frames.length || to >= view.frames.length) return
  const [moved] = view.frames.splice(from,1)
  view.frames.splice(to,0,moved)
  sample = false
  view.index = to
  invalidate()
  drawTimeline()
  notify('moved')
}

function drawTimeline() {
  const thumbs = view.frames.map((frame, i) => {
    const t = document.createElement('button')
    t.draggable = true
    const number = document.createElement('span')
    number.textContent = String(i+1).padStart(2,'0')
    const canvas = document.createElement('canvas')
    canvas.width = 174
    canvas.height = 142
    const ratio = Math.min(canvas.width/frame.w,canvas.height/frame.h)
    const w = frame.w*ratio, h = frame.h*ratio
    const context = canvas.getContext('2d')
    context.imageSmoothingQuality = 'high'
    context.drawImage(frame.bitmap,(canvas.width-w)/2,(canvas.height-h)/2,w,h)
    t.append(canvas,number)
    t.setAttribute('aria-label',(i+1) + ' · ' + frame.name)
    t.title = frame.name
    t.onclick = () => {
      view.play(false)
      view.select(i)
    }
    t.ondragstart = e => {
      dragging = i
      e.dataTransfer.setData('text/plain', String(i+1))
      e.dataTransfer.effectAllowed = 'move'
    }
    t.ondragover = e => {
      if (dragging < 0) return
      e.preventDefault()
      t.classList.add('target')
    }
    t.ondragleave = () => t.classList.remove('target')
    t.ondragend = () => { dragging = -1; t.classList.remove('target') }
    t.ondrop = e => {
      if (dragging < 0) return
      e.preventDefault()
      t.classList.remove('target')
      reorder(dragging,i)
      dragging = -1
    }
    return t
  })
  $('strip').replaceChildren(...thumbs)
  update()
}

function replace(frames, isSample, calibration = '', add = false) {
  result = null
  void view.setModel(null)
  if (!add) Object.assign(settings,defaults)
  settings.calibration = calibration
  sample = isSample
  editor.reset()
  view.index = isSample ? 1 : add ? view.frames.length : 0
  view.zoom = 1
  view.initialPitch = view.pitch = radians(settings.tilt)
  view.setFrames(add ? [...view.frames,...frames] : frames, settings.reverse)
  view.style = 0
  for (const [i,b] of all('#styles button').entries()) b.setAttribute('aria-pressed',String(!i))
  switchView('photos')
  drawTimeline()
}


async function sampleSet() {
  if (busy) return
  const loaded = await job('readings',async signal => {
    const files = SAMPLE.map((src,i) => new File([unpack(src)],'ring-' + String(i).padStart(2,'0') + '.webp',{type:'image/webp'}))
    const frames = await images(files,signal,p => setProgress('readings',p))
    replace(frames,true)
  })
  if (loaded) await generate()
}

async function readCalibration(file, frames) {
  if (file.size > 5000000) throw Error('calibration')
  const text = await file.text()
  const table = parseCameras(text)
  if (!frames.length || !frames.every(f => table.has(f.name)) ||
     new Set(frames.map(f => f.name)).size !== frames.length) throw Error('missingCamera')
  return text
}

async function accept(files, add) {
  if (!files.length || busy) return
  const pictures = files.filter(f => photograph.test(f.name))
  const table = files.filter(f => /\.txt$/i.test(f.name))
  if (files.length === 1 && video.test(files[0].name) && !add) {
    await openVideo(files[0])
    return
  }
  if (files.length !== pictures.length + table.length || table.length > 1) {
    notify('extension',true)
    return
  }
  if (pictures.length + (add ? view.frames.length : 0) > LIMIT) {
    notify('importLimit',true)
    return
  }
  if (!pictures.length) {
    try {
      settings.calibration = await readCalibration(table[0],view.frames)
      invalidate()
      notify('settings')
    } catch (e) { notify(e,true) }
    return
  }
  await job('readings',async signal => {
    const frames = await images(pictures, signal, p => setProgress('readings',p), add ? view.frames.length : 0)
    const existing = add && settings.calibration ? new Blob([settings.calibration]) : null
    const file = table[0] ?? existing
    const calibration = file ? await readCalibration(file,add ? [...view.frames,...frames] : frames) : ''
    signal.throwIfAborted()
    replace(frames,false,calibration,add)
    if (add) notify('added')
  })
}

let clipUrl = '', start = 0, end = 0, extracting = false
const clip = $('clip')
function times() {
  $('times').textContent = start.toFixed(2) + ' – ' + end.toFixed(2) + ' s'
  $('extract').disabled = end-start < 0.25
  const warning = $('videoDialog').querySelector('.dialogError')
  warning.hidden = !$('extract').disabled
  warning.textContent = label('trim')
}
function closeVideo() {
  clip.pause()
  clip.removeAttribute('src')
  clip.load()
  URL.revokeObjectURL(clipUrl)
  clipUrl = ''
}
async function openVideo(file) {
  const ok = await job('readings',async signal => {
    const ready = waitFor(clip, 'loadedmetadata', signal)
    clipUrl = URL.createObjectURL(file)
    clip.src = clipUrl
    await ready
    if (!Number.isFinite(clip.duration) || clip.duration < 0.25 || !clip.videoWidth) throw Error('video')
    start = 0
    end = clip.duration
  })
  if (ok) {
    times()
    dialog('videoDialog')
  } else closeVideo()
}
$('videoDialog').onclose = () => { if (!extracting) closeVideo() }
$('in').onclick = () => { clip.pause(); start = clip.currentTime; times() }
$('out').onclick = () => { clip.pause(); end = clip.currentTime; times() }
$('extract').onclick = async () => {
  extracting = true
  $('videoDialog').close()
  await job('extract',async signal => {
    const frames = await fromVideo(clip,start,end,+$('samples').value,signal,p => setProgress('extract',p))
    replace(frames,false)
  })
  extracting = false
  if (clipUrl) closeVideo()
}

function picker(add) {
  if (busy) return
  append = add
  $('input').accept = add ? 'image/png,image/jpeg,image/webp,image/avif,image/bmp' : 'image/png,image/jpeg,image/webp,image/avif,image/bmp,video/mp4,video/webm,video/quicktime,.txt'
  $('input').click()
}
$('input').onchange = e => {
  const files = [...e.target.files]
  e.target.value = ''
  void accept(files,append)
}
$('calibFile').onchange = async e => {
  const file = e.target.files[0]
  e.target.value = ''
  if (!file) return
  try {
    settings.calibration = await readCalibration(file,view.frames)
    $('advancedDialog').querySelector('.dialogError').hidden = true
    invalidate()
  } catch (err) { notify(err,true) }
}
let dragCounter = 0
window.addEventListener('dragenter', e => {
  if (!e.dataTransfer.types.includes('Files')) return
  e.preventDefault()
  dragCounter++
  if (!busy && !document.querySelector('dialog[open]')) $('dragLayer').hidden = false
})
window.addEventListener('dragover', e => {
  if (e.dataTransfer.types.includes('Files')) e.preventDefault()
})
window.addEventListener('dragleave', () => {
  dragCounter = Math.max(0,dragCounter-1)
  if (!dragCounter) $('dragLayer').hidden = true
})
window.addEventListener('drop', e => {
  e.preventDefault()
  dragCounter = 0
  $('dragLayer').hidden = true
  if (e.dataTransfer.files.length && !document.querySelector('dialog[open]')) void accept([...e.dataTransfer.files],false)
})

function orbitPage(scene, up='y') {
  const projection = !settings.fov && !settings.calibration ? 'orthographic' : 'perspective'
  const project = {
    title:'环拍作品', en:'Photo orbit', duration:10, loop:true,
    keys:orbit({az:view.yaw,el:view.pitch,d:3.25,fov:43,target:[0,0,0]}),
    look:{projection,up,sky:1,tide:-1,ev:0,radius:1,points:false,aperture:0}
  }
  return cinemaPage(SPLAT_TEMPLATE,scene,{project,lang:tr('zh','en')})
}

async function exportPage(kind) {
  const buttons = all('#exportDialog button')
  for (const button of buttons) button.disabled = true
  try {
    if (kind === 'cinema') {
      const count = Math.max(96000,Math.min(240000,result.summary.faces*6))
      const base = await sampleModel(result.glb,count)
      save(orbitPage({base,kind:'surface'}),'spinloom-cinema.html')
      $('exportDialog').close()
      return
    }
    const asModel = kind === 'model'
    const pack = {
      lang:tr('zh','en'), dark:document.documentElement.dataset.theme === 'dark',
      auto:$('autoExport').checked
    }
    if (asModel) {
      pack.model = (await dataUrl(fileBlob())).split(',')[1]
      pack.yaw = view.yaw
      pack.pitch = view.pitch
    } else {
      pack.photos = await photoUrls(view.frames)
      pack.start = view.index
      pack.reverse = settings.reverse
      pack.alpha = editor.cutout(current()).alpha
    }
    const html = PLAYER_TEMPLATE.replace('__PACK__', () => JSON.stringify(pack).replaceAll('<','\\u003c'))
    save(new Blob([html],{type:'text/html;charset=utf-8'}), asModel ? 'spinloom-model.html' : 'spinloom-photos.html')
    $('exportDialog').close()
  } catch (e) { notify('save',true) }
  finally {
    for (const button of buttons) button.disabled = false
    update()
  }
}


for (const b of all('[data-close]')) b.onclick = () => b.closest('dialog').close()
for (const b of all('[data-view]')) b.onclick = () => switchView(b.dataset.view)
for (const b of all('[data-level]')) b.onclick = () => {
  if (settings.grid !== +b.dataset.level) {
    settings.grid = +b.dataset.level
    invalidate()
  }
}
for (const [i,b] of all('#styles button').entries()) b.onclick = () => {
  view.style = i
  for (const other of all('#styles button')) other.setAttribute('aria-pressed',String(b === other))
  view.request()
}
for (const k of ['tilt','fov','smoothing','padding','align','slack']) $(k).oninput = () => {
  settings[k] = $(k).type === 'checkbox' ? $(k).checked : +$(k).value
  invalidate()
}
$('direction').onchange = () => { settings.reverse = $('direction').value === 'left'; invalidate() }
function sceneLinks() {
  for (const link of all('a.campus,a.tour,a.splat')) {
    link.hidden = !/^https?:$/.test(location.protocol)
    const page = link.getAttribute('href').split('?')[0]
    link.href = tr(page,page+'?lang=en')
  }
}
$('language').onclick = () => {
  localize(true)
  sceneLinks()
  $('notice').hidden = true
  $('play').removeAttribute('aria-pressed')
  switchView(view.mode)
}
$('theme').onclick = () => theme(document.documentElement.dataset.theme !== 'dark')
$('guide').onclick = () => dialog('guideDialog')
$('export').onclick = () => dialog('exportDialog')
$('open').onclick = () => picker(false)
$('append').onclick = () => picker(true)
$('earlier').onclick = () => reorder(view.index,view.index-1)
$('later').onclick = () => reorder(view.index,view.index+1)
$('remove').onclick = () => {
  if (!current()) return
  view.frames.splice(view.index,1)
  view.index = Math.max(0,Math.min(view.index,view.frames.length-1))
  sample = false
  if (!view.frames.length) {
    replace([], false)
    return
  }
  view.setFrames(view.frames,settings.reverse)
  invalidate()
  drawTimeline()
  notify('removed')
}
$('play').onclick = () => view.play(!view.auto)
$('smaller').onclick = () => view.magnify(1/1.2)
$('larger').onclick = () => view.magnify(1.2)
$('home').onclick = () => view.home()
$('full').onclick = () => fullScreen($('stage')).catch(() => $('stage').classList.toggle('maximized'))
document.addEventListener('fullscreenchange', () => setIcon($('full'),document.fullscreenElement ? 'exit' : 'fit'))
$('sample').onclick = () => void sampleSet()
$('advanced').onclick = () => dialog('advancedDialog')
$('forget').onclick = () => { settings.calibration = ''; invalidate() }
$('calibrate').onclick = () => $('calibFile').click()
$('dismiss').onclick = () => { $('notice').hidden = true }
$('stop').onclick = () => busy?.abort()
$('generate').onclick = () => {
  if (matchMedia('(max-width:960px)').matches) $('stage').scrollIntoView({block:'nearest'})
  void generate()
}
$('editMask').onclick = () => {
  switchView('mask')
  $('stage').scrollIntoView({block:'nearest'})
}
$('done').onclick = () => switchView(result && previousMode === 'model' ? 'model' : 'photos')
$('difference').onchange = () => { editor.sync(result?.summary); view.request() }
$('inspect').onclick = () => {
  const scores = result.summary.quality.map(q => q.iou)
  view.select(scores.indexOf(Math.min(...scores)))
  $('difference').checked = true
  switchView('mask')
  $('stage').scrollIntoView({block:'nearest'})
  notify('low')
}
$('saveGlb').onclick = () => {
  save(fileBlob(),'spinloom.glb')
  $('exportDialog').close()
}
$('refine').onclick = $('fitChoice').onclick = () => {
  if (!result || busy) return
  $('exportDialog').close()
  view.play(false)
  openRefinement(result,view.frames,settings,view.index,orbitPage)
}
$('saveCinema').onclick = () => void exportPage('cinema')
$('saveViewer').onclick = () => void exportPage('model')
$('savePhotos').onclick = () => void exportPage('photos')
document.addEventListener('keydown', e => {
  if (document.querySelector('dialog[open]')) return
  if (e.key === 'Escape') {
    $('stage').classList.remove('maximized')
    $('notice').hidden = true
  }
  if (!busy && view.mode === 'mask' && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault()
    $(e.shiftKey ? 'redo' : 'undo').click()
  }
})
fillIcons()
sceneLinks()
localize(false)
theme(matchMedia('(prefers-color-scheme:dark)').matches)
void sampleSet()
