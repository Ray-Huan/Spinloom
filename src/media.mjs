export const LIMIT = 72
export const photograph = /\.(?:png|jpe?g|webp|avif|bmp)$/i
export const video = /\.(?:webm|mov|mp4|m4v)$/i

export function waitFor(source, event, signal, timeout = 20000) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const fail = () => finish(new Error('video'))
    const abort = () => finish(signal.reason)
    const done = () => finish()
    const timer = setTimeout(fail, timeout)
    function finish(err) {
      clearTimeout(timer)
      source.removeEventListener(event, done)
      source.removeEventListener('error', fail)
      signal.removeEventListener('abort', abort)
      if (err) reject(err)
      else resolve()
    }
    source.addEventListener(event, done)
    source.addEventListener('error', fail)
    signal.addEventListener('abort', abort)
  })
}

function sampleFrame(source, name, width, height, limit) {
  const scale = Math.min(1, limit / Math.max(width, height))
  const w = Math.round(width * scale), h = Math.round(height * scale)
  if (w < 24 || h < 24) throw Error('small')
  const bitmap = document.createElement('canvas')
  bitmap.width = w
  bitmap.height = h
  const ctx = bitmap.getContext('2d', { willReadFrequently: true })
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0, w, h)
  const pixels = ctx.getImageData(0, 0, w, h).data
  return { bitmap, pixels, w, h, sourceW:width, sourceH:height, name, strokes:[], redo:[] }
}

function dimension(total) {
  return Math.min(960, Math.floor(Math.sqrt(14500000 / total)))
}

export async function images(files, signal, progress, previous = 0) {
  if (!files.length || files.length + previous > LIMIT) throw Error('count')
  const frames = []
  const size = dimension(files.length + previous)
  const order = new Intl.Collator('en', { numeric: true, sensitivity:'base' })
  const sorted = files.slice().sort((a, b) => order.compare(a.name, b.name))
  for (const file of sorted) {
    signal.throwIfAborted()
    const bitmap = await createImageBitmap(file).catch(() => { throw Error('decode:' + file.name) })
    try {
      frames.push(sampleFrame(bitmap, file.name, bitmap.width, bitmap.height, size))
    } finally {
      bitmap.close()
    }
    progress(frames.length / files.length)
  }
  signal.throwIfAborted()
  return frames
}

export async function fromVideo(element, start, end, count, signal, progress) {
  if (!(end > start) || end > element.duration + 0.001 || end-start < 0.25) throw Error('trim')
  element.pause()
  const frames = []
  for (let k = 0; k < count; ++k) {
    const target = start + k / count * (end - start)
    signal.throwIfAborted()
    if (Math.abs(element.currentTime - target) > 0.00001 || element.seeking) {
      const ready = waitFor(element, 'seeked', signal)
      element.currentTime = target
      await ready
    }
    if (element.readyState < 2) await waitFor(element, 'loadeddata', signal)
    const name = 'frame-' + String(k+1).padStart(2,'0') + ' · ' + target.toFixed(2) + ' s'
    frames.push(sampleFrame(element, name, element.videoWidth, element.videoHeight, dimension(count)))
    progress(frames.length/count)
  }
  signal.throwIfAborted()
  return frames
}

export function dataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(Error('save'))
    reader.readAsDataURL(blob)
  })
}

export async function photoUrls(frames) {
  const photos = []
  for (const { bitmap } of frames) {
    const blob = await new Promise(resolve => bitmap.toBlob(resolve, 'image/webp', 0.91))
    if (!blob) throw Error('save')
    photos.push(await dataUrl(blob))
  }
  return photos
}

export function unpack(data) {
  const [head, bytes] = data.split(',')
  return new Blob([Uint8Array.from(atob(bytes), c => c.charCodeAt(0))], { type: head.split(':')[1].split(';')[0] })
}

export function save(blob, name) {
  const link = document.createElement('a')
  const url = URL.createObjectURL(blob)
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 45000)
}
