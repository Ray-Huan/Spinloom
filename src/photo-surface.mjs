import { modelParts } from './core/glb.mjs'
import { surfaceSplats } from './core/surface-splats.mjs'

export async function sampleModel(glb, count) {
  const parts = modelParts(glb)
  const bitmap = await createImageBitmap(parts.image)
  const {width,height} = bitmap
  const ctx = new OffscreenCanvas(width,height).getContext('2d')
  ctx.drawImage(bitmap,0,0)
  bitmap.close()
  const pixels = ctx.getImageData(0,0,width,height).data
  return surfaceSplats(parts,pixels,width,height,count)
}
