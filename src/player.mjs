import { fillIcons, setIcon, fullScreen } from './icons.mjs'
import { Viewport } from './viewport.mjs'

const $ = key => document.getElementById(key)
const pack = JSON.parse($('pack').textContent)
$('pack').remove()
const zh = pack.lang !== 'en'
const pick = (cn, en) => zh ? cn : en
const model = !!pack.model
const stage = document.querySelector('main')
const screen = document.querySelector('.screen')
document.documentElement.lang = pick('zh-CN', 'en')
document.documentElement.dataset.theme = pack.dark ? 'dark' : 'light'
$('kind').textContent = model ? pick('三维模型','3D model') : pick('照片环视','Photo spin')
document.title = $('kind').textContent + ' · Spinloom'
$('hint').textContent = pick('拖动旋转 · 滚轮或双指缩放', 'Drag to rotate · Scroll or pinch to zoom')
screen.setAttribute('aria-label', pick('方向键旋转，加减键缩放，空格播放', 'Arrows to rotate, plus or minus to zoom, space to play'))
fillIcons()
function label(id, text) {
  $(id).title = text
  $(id).setAttribute('aria-label', text)
}
function fail() {
  stage.setAttribute('aria-busy','false')
  stage.inert = false
  $('problem').textContent = model
    ? pick('无法显示模型，请在支持 WebGL 的浏览器中打开。', 'Cannot display the mesh. Open this file in a WebGL browser.')
    : pick('无法读取照片，请检查网页文件是否完整。', 'Cannot decode the photos. Check the file is complete.')
  $('problem').hidden = false
}
function update(view) {
  if (stage.inert) return
  $('zoom').textContent = Math.round(view.zoom*100) + '%'
  $('readout').textContent = model ? Math.round((view.yaw*180/Math.PI % 360 + 360) % 360) % 360 + '°'
    : (view.index+1) + ' / ' + view.frames.length
  const playing = String(view.auto)
  if ($('play').getAttribute('aria-pressed') !== playing) {
    $('play').setAttribute('aria-pressed', playing)
    setIcon($('play'), view.auto ? 'pause' : 'play')
    label('play', view.auto ? pick('暂停','Pause') : pick('自动旋转','Auto-rotate'))
  }
}
const view = new Viewport(screen, update, fail)
label('smaller', pick('缩小','Zoom out'))
label('larger', pick('放大','Zoom in'))
label('home', pick('复位','Reset'))
label('full', pick('切换全屏','Toggle fullscreen'))
$('play').onclick = () => view.play(!view.auto)
$('smaller').onclick = () => view.magnify(1/1.2)
$('larger').onclick = () => view.magnify(1.2)
$('home').onclick = () => view.home()
$('full').onclick = () => fullScreen(stage).catch(() => stage.classList.toggle('maximized'))
document.addEventListener('fullscreenchange', () => setIcon($('full'), document.fullscreenElement ? 'exit' : 'fit'))
document.addEventListener('keydown', e => { if (e.key === 'Escape') stage.classList.remove('maximized') })
async function start() {
  stage.inert = true
  $('readout').textContent = pick('加载中…','Loading…')
  if (model) {
    const bytes = Uint8Array.from(atob(pack.model), c => c.charCodeAt(0))
    pack.model = null
    await view.setModel(bytes.buffer)
    $('styles').hidden = false
    const buttons = [...$('styles').children]
    const labels = pick(['贴图','素模','线框'],['Texture','Clay','Wire'])
    buttons.forEach((button, i) => {
      button.textContent = labels[i]
      button.onclick = () => {
        view.style = i
        for (const b of buttons) b.setAttribute('aria-pressed', String(b === button))
        view.request()
      }
    })
    view.yaw = pack.yaw ?? 0.28
    view.initialPitch = view.pitch = pack.pitch ?? 0.2
    view.switch('model')
  } else {
    const frames = []
    for (const src of pack.photos) {
      const bitmap = new Image()
      bitmap.src = src
      await bitmap.decode()
      frames.push({ bitmap, w:bitmap.naturalWidth, h:bitmap.naturalHeight })
      $('readout').textContent = frames.length + ' / ' + pack.photos.length
    }
    view.setFrames(frames, pack.reverse)
    view.select(pack.start || 0)
  }
  screen.classList.toggle('shadow', model || pack.alpha)
  stage.inert = false
  stage.setAttribute('aria-busy','false')
  view.request()
  if (pack.auto && !matchMedia('(prefers-reduced-motion: reduce)').matches) view.play(true)
}
start().catch(fail)
