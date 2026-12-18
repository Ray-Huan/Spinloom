export const TAU = 2 * Math.PI
export const radians = degrees => degrees * Math.PI / 180
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a, b) => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]]
const sub = (a, b) => a.map((x, i) => x - b[i])
const scale = (a, factor) => a.map(v => v * factor)
const add = (a, b) => a.map((x, i) => x + b[i])
const sum = vs => vs.reduce(add, [0, 0, 0])
function unit(v) {
  const d = Math.hypot(...v)
  if (!Number.isFinite(d) || d < 1e-10) throw Error('calibration')
  return scale(v, 1 / d)
}

export function turntable(frames, { tilt, reverse, align, fov }) {
  const angle = radians(tilt), ce = Math.cos(angle), se = Math.sin(angle)
  const extent = Math.max(...frames.map(({ bounds: b, w, h }) => {
    const drift = align ? 0 : 2 * Math.max(Math.abs(b.x - (w-1)/2), Math.abs(b.y - (h-1)/2))
    return (Math.max(b.w, b.h) + drift) / Math.max(w, h)
  }))
  return frames.map(({ bounds: b, w, h, angle: custom }, i) => {
    const theta = (custom == null ? TAU * i / frames.length : radians(custom)) * (reverse ? -1 : 1)
    const c = Math.cos(theta), s = Math.sin(theta)
    const direction = [s * ce, se, c * ce]
    const dx = align ? b.x : (w - 1) / 2
    const dy = align ? b.y : (h - 1) / 2
    const size = Math.max(w, h)
    const zoom = size * extent * 0.585
    const inverse = 2 * Math.tan(radians(fov / 2)) * zoom / size
    const D = [...scale(direction, -inverse), 1]
    const U = add(scale([c, 0, -s], zoom), scale(D, dx))
    const V = add(scale([se * s, -ce, se * c], zoom), scale(D, dy))
    return { m: [...U.slice(0, 3), dx, ...V.slice(0, 3), dy, ...D], direction, zoom, theta }
  })
}

export function parseCameras(text) {
  const rows = text.trim().split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  const count = Number(rows.shift())
  if (!rows.length || count !== rows.length || count > 10000) throw Error('calibration')
  const result = new Map()
  for (const row of rows) {
    const parts = row.split(/\s+/)
    if (parts.length < 22) throw Error('calibration')
    const p = parts.splice(-21).map(Number)
    const name = parts.join(' ')
    if (result.has(name) || !p.every(Number.isFinite) || p[0] <= 0 || p[4] <= 0 ||
        Math.abs(p[8] - 1) > 1e-5 || Math.abs(p[6]) + Math.abs(p[7]) > 1e-5) throw Error('calibration')
    const R = [p.slice(9,12),p.slice(12,15),p.slice(15,18)]
    const t = p.slice(18)
    if (Math.abs(dot(cross(R[0], R[1]), R[2]) - 1) > 0.005 ||
        R.some((row, i) => R.some((other, j) => Math.abs(dot(row,other) - Number(i===j)) > .005))) {
      throw Error('calibration')
    }
    const center = sum(R.map((axis, i) => scale(axis, -t[i])))
    result.set(name, { K: [p.slice(0,3),p.slice(3,6),p.slice(6,9)], R, t, center })
  }
  return result
}

// Least squares intersection of rays through the foreground boxes. This sets
// the volume of interest, not the camera poses supplied by the photographer.
function aim(shots) {
  const A = [[0,0,0], [0,0,0], [0,0,0]], b = [0,0,0]
  for (const { K, R, center, frame: f } of shots) {
    const v = ((f.bounds.y + 0.5) * f.sourceH / f.h - 0.5 - K[1][2]) / K[1][1]
    const u = ((f.bounds.x + 0.5) * f.sourceW / f.w - 0.5 - K[0][2] - K[0][1]*v) / K[0][0]
    const ray = unit(sum([scale(R[0], u), scale(R[1], v), R[2]]))
    for (let i = 0; i < 3; ++i) for (let j = 0; j < 3; ++j) {
      const weight = (i === j ? 1 : 0) - ray[i] * ray[j]
      A[i][j] += weight
      b[i] += weight * center[j]
    }
  }
  const det = dot(A[0], cross(A[1], A[2]))
  if (Math.abs(det) < 1e-8) throw Error('calibration')
  return [0,1,2].map(i => dot(b, cross(A[(i+1)%3], A[(i+2)%3])) / det)
}

export function calibrated(frames, table) {
  const shots = frames.map(frame => {
    const pose = table.get(frame.name)
    if (!pose) throw Error('missingCamera')
    return { ...pose, frame }
  })
  const origin = aim(shots)
  const towards = shots.map(({ center }) => unit(sub(center, origin)))
  // Circulation estimates the normal to a ring even if the images are sideways.
  const loop = sum(towards.map((v,i) => cross(v, towards[(i+1) % shots.length])))
  const avg = sum(towards)
  let up = Math.hypot(...loop) > 0.1 ? unit(loop) : unit(sum(shots.map(s => scale(s.R[1], -1))))
  if (dot(up, avg) < 0) up = scale(up, -1)
  const right = unit(cross(up, towards[0]))
  const axes = [right, up, cross(right, up)]
  const half = 0.63 * Math.max(...shots.map(({ K, R, t, frame: f }) =>
    Math.max(f.bounds.w * f.sourceW / (f.w * K[0][0]), f.bounds.h * f.sourceH / (f.h * K[1][1])) *
      (dot(R[2], origin) + t[2])))
  if (!Number.isFinite(half) || half <= 0) throw Error('calibration')
  return shots.map(({ K, R, t, frame: f }, i) => {
    const depth = dot(R[2], origin) + t[2]
    if (depth < 1e-7) throw Error('calibration')
    const view = R.map((row, k) => [
      ...axes.map(axis => dot(row, axis) * half / depth), (dot(row, origin) + t[k]) / depth
    ])
    const ratios = [f.w / f.sourceW, f.h / f.sourceH, 1]
    const m = K.flatMap((row, k) => view[2].map((d, j) =>
      dot(row, view.map(r => r[j])) * ratios[k] + d * (ratios[k] - 1) * 0.5))
    const direction = axes.map(axis => dot(towards[i], axis))
    const zoom = ratios[0] * K[0][0] * half / depth
    if (![...m, zoom].every(Number.isFinite)) throw Error('calibration')
    return { m, direction, zoom, theta: Math.atan2(direction[0], direction[2]) }
  })
}

export function project({ m }, x, y, z) {
  const inv = 1 / (m[8]*x + m[9]*y + m[10]*z + m[11])
  return [(m[0]*x + m[1]*y + m[2]*z + m[3]) * inv, (m[4]*x + m[5]*y + m[6]*z + m[7]) * inv]
}
