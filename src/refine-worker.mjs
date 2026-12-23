import { distribute, foregroundError, gaussianPly, initialGaussians, rotateForPly, trainingPlan } from './core/refine.mjs'
import { sampleModel } from './photo-surface.mjs'
import { prepareViews, orderFor } from './refine-input.mjs'
import { optimizer } from './refine-gpu.mjs'

async function fit(device, {frames, options, glb, fine, index}) {
  const {count,passes,edge} = trainingPlan(fine,frames.length)
  const order = orderFor(frames.length,passes)
  const {views,photos} = prepareViews(frames,options,edge)
  const points = initialGaussians(await sampleModel(glb,count))
  const gpu = await optimizer(device,points,photos,views)
  const shots = []
  const size = Math.min(views.length,8)
  for (let j=0; j<size; j++) {
    const id = (index+Math.floor(views.length*j/size))%views.length
    const {w,h,offset} = views[id]
    const reference = photos.slice(4*offset,4*(offset+w*h))
    const before = new Uint8ClampedArray(await gpu.preview(views[id]))
    shots.push({id,w,h,reference,before,start:foregroundError(before,reference)})
  }
  self.postMessage({first:shots[0],total:order.length})

  distribute(points)
  gpu.seed(points)
  let last = performance.now()
  for (let i=0; i<order.length; i++) {
    gpu.step(views[order[i]],i+1,order.length)
    if (i%12!==11) continue
    // Bound queued work. Cancelling must not leave a long queue of GPU jobs.
    await gpu.fence()
    if (performance.now()-last<140) continue
    const pixels = await gpu.preview(views[index])
    self.postMessage({done:i+1,pixels},[pixels])
    last = performance.now()
  }
  for (const shot of shots) {
    shot.after = new Uint8ClampedArray(await gpu.preview(views[shot.id]))
    shot.end = foregroundError(shot.after,shot.reference)
  }
  const trained = await gpu.result()
  rotateForPly(trained)
  const ply = gaussianPly(trained)
  return {ply,shots,count,total:order.length,fine}
}

self.onmessage = async ({data}) => {
  let device
  try {
    const adapter = await navigator.gpu?.requestAdapter({powerPreference:'high-performance'})
    if (!adapter) throw Error('adapter')
    device = await adapter.requestDevice()
    const fault = new Promise((_,reject) => {
      device.onuncapturederror = () => reject(Error('compute'))
      device.lost.then(() => reject(Error('interrupted')))
    })
    const result = await Promise.race([fit(device,data),fault])
    const buffers = result.shots.flatMap(s => [s.before.buffer,s.after.buffer,s.reference.buffer])
    self.postMessage({result},[result.ply,...buffers])
  } catch (error) {
    self.postMessage({error:error.message})
  } finally {
    device?.destroy()
  }
}
