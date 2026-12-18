import { buildModel } from './core/model.mjs'
import { encodeGlb } from './core/glb.mjs'

self.onmessage = async ({ data: { frames, options } }) => {
  try {
    const start = performance.now()
    const { model, summary } = buildModel(frames, options, (stage, fraction) => {
      self.postMessage({ stage, fraction })
    })
    const { width, height, pixels } = model.atlas
    const canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext('2d', { alpha: false })
    context.putImageData(new ImageData(pixels, width, height), 0, 0)
    const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 })
    const glb = encodeGlb(model, await jpeg.arrayBuffer(), jpeg.type)
    summary.seconds = (performance.now() - start) * 0.001
    self.postMessage({ glb, summary }, [glb, ...summary.quality.map(q => q.silhouette.buffer)])
  } catch (e) {
    self.postMessage({ error: e.message || 'worker' })
  }
}
