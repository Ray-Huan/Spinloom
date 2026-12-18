import { segment } from './mask.mjs'
import { calibrated, parseCameras, turntable } from './camera.mjs'
import { carve, surfaceNets, smooth, normals } from './hull.mjs'
import { scoreViews, texture } from './texture.mjs'

export const defaults = {
  threshold: 40, key: null, holes: true,
  tilt: 12, fov: 0, reverse: false, align: false, calibration: '',
  grid: 96, slack: false, padding: 1, smoothing: 3
}

export function buildModel(input, settings = {}, progress = () => {}) {
  if (input.length < 4 || input.length > 72) throw Error('count')
  const options = { ...defaults, ...settings }
  const frames = input.map((frame, i) => {
    const fg = segment(frame, options)
    if (fg.coverage < 0.001 || fg.coverage > 0.985) throw Error('mask:' + i)
    progress('segment', (i + 1) / input.length)
    return { ...frame, ...fg }
  })
  const cameras = options.calibration ? calibrated(frames, parseCameras(options.calibration)) : turntable(frames, options)
  const volume = carve(frames, cameras, options, progress)
  progress('surface', 0)
  const mesh = surfaceNets(volume)
  if (mesh.indices.length > 1800000) throw Error('complex')
  smooth(mesh, options.smoothing)
  mesh.normals = normals(mesh)
  progress('surface', 1)
  const detail = options.grid >= 128 ? 2 : options.grid >= 88 ? 1 : 0
  const scores = scoreViews(mesh, frames, cameras, [6,8,12][detail], progress)
  progress('texture', 0)
  const model = texture(mesh, frames, cameras, scores, [320,512,640][detail])
  const summary = {
    quality: scores.quality, border: volume.border, vertices: mesh.positions.length / 3,
    faces: mesh.indices.length / 3, clipped: frames.map(f => f.bounds.clipped),
    angles: cameras.map(v => v.theta)
  }
  progress('texture', 1)
  return { model, summary }
}
