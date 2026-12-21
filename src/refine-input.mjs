import { segment } from './core/mask.mjs'
import { calibrated, parseCameras, turntable } from './core/camera.mjs'
import { projection } from './core/refine.mjs'

// Apply the same edits and pixel-centre convention as the silhouette model.
// Keep the excluded background out of the training targets.
export function prepareViews(frames, options, edge) {
  const shots = frames.map(frame => ({...frame,...segment(frame,options)}))
  const poses = options.calibration ? calibrated(shots,parseCameras(options.calibration)) : turntable(shots,options)
  let length = 0
  const views = shots.map(({w,h},i) => {
    const ratio = Math.min(1,edge/Math.max(w,h))
    const width = Math.max(1,Math.round(w*ratio)), height = Math.max(1,Math.round(h*ratio))
    const offset = length
    length += width*height
    return {w:width,h:height,offset,matrix:projection(poses[i],width/w,height/h)}
  })
  const photos = new Uint8ClampedArray(4*length)
  for (let i=0; i<shots.length; i++) {
    const {pixels,mask,w,h} = shots[i]
    const image = new ImageData(w,h)
    for (let j=0; j<mask.length; j++) {
      if (!mask[j]) continue
      const k = j*4
      image.data[k] = pixels[k]
      image.data[k+1] = pixels[k+1]
      image.data[k+2] = pixels[k+2]
      image.data[k+3] = 255
    }
    const shot = views[i]
    let context = new OffscreenCanvas(w,h).getContext('2d')
    context.putImageData(image,0,0)
    if (w!==shot.w || h!==shot.h) {
      const scaled = new OffscreenCanvas(shot.w,shot.h).getContext('2d')
      scaled.imageSmoothingQuality = 'high'
      scaled.drawImage(context.canvas,0,0,shot.w,shot.h)
      context = scaled
    }
    photos.set(context.getImageData(0,0,shot.w,shot.h).data,4*shot.offset)
  }
  return {views,photos}
}

// A repeatable shuffle visits every photo once per pass. Avoid long runs
// of neighbouring angles pushing the colours toward one side of the object.
export function orderFor(size,passes) {
  const order = []
  let seed = 137
  for (let i=0; i<passes; i++) {
    const block = Array.from({length:size},(_,j) => j)
    for (let j=size-1; j>0; --j) {
      seed = Math.imul(1664525,seed)+1013904223 >>> 0
      const k = Math.floor(seed*(j+1)/4294967296)
      const t = block[k]
      block[k] = block[j]
      block[j] = t
    }
    order.push(...block)
  }
  return order
}
