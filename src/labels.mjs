export const $ = id => document.getElementById(id)
export const all = selector => [...document.querySelectorAll(selector)]
export const lang = new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'zh'
export let chinese = lang === 'zh'
export const tr = (cn,en) => chinese ? cn : en

export function tip(id, text) {
  $(id).setAttribute('aria-label', text)
  $(id).title = text
}

export function localize(toggle) {
  if (toggle) chinese = !chinese
  document.documentElement.lang = tr('zh-CN','en')
  document.title = tr('Spinloom · 照片建模','Spinloom · Photo to 3D')
  for (const element of all('[data-en]')) {
    element.dataset.cn ??= element.textContent
    element.textContent = tr(element.dataset.cn, element.dataset.en)
  }
  for (const element of all('[data-tip]')) {
    const text = tr(...element.dataset.tip.split('|'))
    element.setAttribute('aria-label', text)
    if (!['screen','strip'].includes(element.id)) element.title = text
  }
  $('language').textContent = tr('EN','中文')
}

const messages = {
  count:['建模需要 4–72 张照片。只有几张时，也能导出照片环视页。','Use 4–72 photos for a mesh. A few views can still make a photo spin.'],
  importLimit:['每组最多 72 张。请先挑选均匀分布的视角。','Use up to 72 evenly spaced photos.'],
  extension:['请选择 JPG、PNG、WebP、AVIF、BMP，或单个 MP4、WebM、MOV 文件。','Choose JPG, PNG, WebP, AVIF or BMP images, or one MP4, WebM or MOV.'],
  decode:['无法解码这张图，请检查文件或另存为 PNG。','Cannot decode this photo. Check the file or save it as PNG.'],
  small:['图片太小或过窄，请换一组清晰照片。','Image too small or narrow. Try a clearer set.'],
  mask:['未能分离主体，请调整这一张的轮廓或背景容差。','No usable cutout. Inspect this view or change colour tolerance.'],
  empty:['轮廓几乎没有交集。检查次序和俯角，或试试「高级」里的逐张对齐。','Almost no overlap. Check order, elevation or centring in Advanced.'],
  complex:['轮廓太碎，请去掉背景噪点或改用轻量网格。','Too many fragments. Clean the masks or lower the detail.'],
  worker:['建模未完成。请在支持 OffscreenCanvas 的新版浏览器中重试，或减少图片。','Could not build the model. Try a recent browser with OffscreenCanvas or fewer pictures.'],
  webgl:['无法启用 WebGL。仍可看照片并导出 GLB，请到支持 WebGL 的浏览器查看模型。','WebGL unavailable. Photos and GLB export still work. Use a WebGL browser for 3D.'],
  context:['图形设备已重置。若画面未恢复，请重新生成模型。','Graphics context lost. Rebuild if the preview does not return.'],
  calibration:['标定文件无效。需要 Middlebury 格式的文件名、K、R、t 和正确的行数。','Invalid calibration. Use a Middlebury file with a count, filenames, K, R and t.'],
  missingCamera:['标定文件中的文件名与图片不一致，请检查后再导入。','The supplied cameras do not match the image filenames.'],
  video:['浏览器无法读取这段视频。请使用可播放且可定位的 MP4 或 WebM。','Cannot read this video. Try a playable, seekable MP4 or WebM file.'],
  trim:['请选取至少 0.25 秒，且起点早于终点。','Choose an interval of at least 0.25 seconds.'],
  save:['导出失败，请关闭多余页面后重试。','Could not export. Free up memory and retry.'],
  readings:['正在读取素材','Reading files'],
  extract:['正在提取视角','Extracting frames'],
  segment:['分离背景','Cutting masks'],
  carve:['求轮廓交集','Intersecting silhouettes'],
  surface:['生成网格','Extracting mesh'],
  project:['检查重合度','Checking projections'],
  texture:['制作贴图','Building texture'],
  finish:['准备预览','Preparing viewer'],
  changed:['已更新设置，重新生成后可导出新模型。','Settings changed. Rebuild to export an updated mesh.'],
  replace:['示例已替换为自己的素材。','The sample was replaced with your files.'],
  added:['已追加照片。','Views appended.'],
  moved:['已重新排列视角。','View order updated.'],
  removed:['已移出序列。','Removed from the sequence.'],
  sample:['已载入相机样例，素材为渲染图。','Sample loaded. These views are renders.'],
  stop:['已取消，原有素材保留。','Cancelled. Previous files are intact.'],
  low:['请检查重合度最低的视角。蓝色为背景，橙色是与投影不一致的区域。','Inspect the lowest overlap. Blue marks background and orange marks mismatched pixels.'],
  edit:['笔迹只改当前照片，容差与取色应用于整组。','Strokes only affect this photo. Tolerance and colours apply to every view.'],
  picked:['已应用背景色，可点「自动取色」恢复。','Background updated. Choose Auto background to reset.'],
  settings:['标定已生效，视角由相机参数决定。','Using the supplied camera positions.']
}

export function label(code) {
  return tr(...(messages[code] ?? messages.worker))
}

export function errorText(error) {
  const [key, ...rest] = String(error.message).split(':')
  return label(key) + (key === 'decode' && rest.length ? ' ' + rest.join(':') : '')
}
export function sizeText(bytes) {
  if (bytes >= 1000000) return (bytes / 1000000).toFixed(2) + ' MB'
  return Math.round(bytes/1000) + ' kB'
}
