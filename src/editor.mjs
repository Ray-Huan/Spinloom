import { paint, segment } from './core/mask.mjs'
import { clamp, frameRect } from './viewport.mjs'
import { $, all, tr, label } from './labels.mjs'

export function createEditor(view, settings, onEdit, feedback) {
  let mode = 'addMask', cache, current, stroke, penSize = 14
  const sheet = document.createElement('canvas')
  const ctx = sheet.getContext('2d')
  const selected = () => view.frames[view.index]
  const active = () => view.mode === 'mask'
  const invalidate = () => { cache = null }
  function cutout(frame) {
    if (current !== frame || !cache) {
      current = frame
      cache = segment(frame, settings)
      sheet.width = frame.w
      sheet.height = frame.h
    }
    return cache
  }
  function sync(result) {
    const frame = selected()
    const alpha = frame && cutout(frame).alpha
    $('maskKind').textContent = settings.key ? tr('自定背景色','Picked colour')
      : alpha ? tr('透明通道','Alpha channel') : tr('自动取色','Auto colour')
    $('threshold').disabled = $('holes').disabled = !!alpha
    $('threshold').value = settings.threshold
    $('thresholdOut').textContent = alpha ? '—' : String(settings.threshold)
    $('holes').checked = settings.holes
    $('radiusOut').textContent = penSize + ' px'
    $('swatch').style.setProperty('--key', settings.key ? 'rgb(' + settings.key.join(',') + ')' : 'var(--well)')
    $('undo').disabled = $('clean').disabled = !frame?.strokes.length
    $('redo').disabled = !frame?.redo.length
    $('difference').disabled = !result
    if (!result) $('difference').checked = false
    if (active()) {
      const diff = result && $('difference').checked
      const iou = result?.quality[view.index]?.iou
      $('matteTip').textContent = diff ? tr('当前重合度 ','View IoU ') + (100*iou).toFixed(1) + tr('%。橙色表示投影与轮廓不符。','%. Orange shows mismatch.')
        : alpha ? tr('这张图使用透明度。蓝色区域会被移除，画笔只改当前图。','Using alpha. Blue is removed. Strokes affect this view only.') : label('edit')
    }
  }
  function overlay(dst, frame, rect, summary) {
    const { mask } = cutout(frame)
    const { w, h } = frame
    const quality = $('difference').checked && summary?.quality[view.index]
    const layer = ctx.createImageData(w, h)
    const pixels = layer.data
    for (let y = 0, p = 0; y < h; ++y) for (let x = 0; x < w; ++x, ++p) {
      const i = p*4
      if (quality && quality.silhouette[Math.floor((y+0.5)*quality.height/h)*quality.width + Math.floor((x+0.5)*quality.width/w)] !== mask[p]) {
        pixels.set([248,125,27,230], i)
      } else if (!mask[p]) {
        pixels[i] = 35
        pixels[i+1] = 101
        pixels[i+2] = 225
        pixels[i+3] = 108
      } else if (!mask[p-1] || !mask[p+1] || !mask[p+w] || !mask[p-w]) {
        pixels.set([48,135,255,245], i)
      }
    }
    ctx.putImageData(layer, 0, 0)
    dst.drawImage(sheet, rect.x, rect.y, rect.w, rect.h)
  }

  function setMode(id) {
    mode = id
    for (const button of all('.pen')) button.setAttribute('aria-pressed', String(button.id === id))
  }
  function mark(event, phase) {
    const frame = selected()
    if (phase === 'end') {
      stroke = null
      return
    }
    if (!frame || (phase === 'move' && !stroke)) return
    const { left, top, width, height } = view.stage.getBoundingClientRect()
    const rect = frameRect(frame, width, height, view.zoom, true)
    const x = Math.floor((event.clientX-left-rect.x)/rect.k)
    const y = Math.floor((event.clientY-top-rect.y)/rect.k)
    if (x < 0 || x >= frame.w || y < 0 || y >= frame.h) return
    if (phase === 'start' && mode === 'key') {
      const p = (y*frame.w+x)*4
      settings.key = Array.from(frame.pixels.subarray(p,p+3))
      setMode('addMask')
      invalidate()
      onEdit()
      feedback('picked')
      return
    }
    const { mask } = cutout(frame)
    if (phase === 'start') {
      stroke = { keep:mode === 'addMask', radius:penSize, points:[] }
      frame.strokes.push(stroke)
      frame.redo = []
    }
    const points = stroke.points
    if (points.at(-2) === x && points.at(-1) === y) return
    points.push(clamp(x,0,frame.w-1),clamp(y,0,frame.h-1))
    paint(mask, frame.w, frame.h, { ...stroke, points:points.slice(-4) })
    if (phase === 'start') onEdit()
    view.request()
  }

  for (const button of all('.pen')) button.onclick = () => setMode(button.id)
  $('undo').onclick = () => {
    const frame = selected()
    if (!frame?.strokes.length) return
    frame.redo.push(frame.strokes.pop())
    invalidate()
    onEdit()
  }
  $('redo').onclick = () => {
    const frame = selected()
    if (!frame?.redo.length) return
    frame.strokes.push(frame.redo.pop())
    invalidate()
    onEdit()
  }
  $('clean').onclick = () => {
    const frame = selected()
    frame.redo = frame.strokes.reverse()
    frame.strokes = []
    invalidate()
    onEdit()
  }
  $('radius').oninput = () => {
    penSize = +$('radius').value
    $('radiusOut').textContent = penSize + ' px'
  }
  $('resetKey').onclick = () => {
    settings.key = null
    invalidate()
    onEdit()
  }
  for (const k of ['threshold','holes']) $(k).oninput = () => {
    settings[k] = $(k).type === 'checkbox' ? $(k).checked : +$(k).value
    invalidate()
    onEdit()
  }
  return { sync, cutout, invalidate, overlay, mark, reset: () => { setMode('addMask'); invalidate(); stroke = null } }
}
