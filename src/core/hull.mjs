import { signedDistance } from './mask.mjs'

// Values are positive inside. Work one camera at a time so only one distance
// transform is live, even for rings with dozens of pictures.
export function carve(frames, cameras, { grid, slack, calibration, padding }, progress) {
  const n = grid + 1, stride = n * n, step = 2 / grid
  const field = new Float32Array(stride * n).fill(4)
  const second = slack ? new Float32Array(field.length).fill(4) : null
  for (let k = 0; k < frames.length; ++k) {
    const { mask, w, h, bounds } = frames[k]
    const { m, zoom } = cameras[k]
    const f = signedDistance(mask, w, h)
    const allowCrop = calibration && bounds.clipped
    const sx = m[0] * step, sy = m[4] * step, sw = m[8] * step
    for (let iz = 1; iz < grid; ++iz) {
      const z = iz * step - 1
      for (let iy = 1; iy < grid; ++iy) {
        const y = iy * step - 1
        let u = m[1]*y + m[2]*z + m[3] - m[0]
        let v = m[5]*y + m[6]*z + m[7] - m[4]
        let d = m[9]*y + m[10]*z + m[11] - m[8]
        let p = iz * stride + iy * n
        for (let ix = 1; ix < grid; ++ix) {
          u += sx
          v += sy
          d += sw
          ++p
          if (second ? second[p] < -0.08 : field[p] < -0.08) continue
          const x = u / d, y = v / d
          let distance
          if (d <= 0 || x < 0 || x >= w-1 || y < 0 || y >= h-1) {
            if (allowCrop) continue
            distance = -0.1
          } else {
            const a = x | 0, b = y | 0, i = b*w+a, dx = x-a, dy = y-b
            const lower = f[i] + dx * (f[i+1] - f[i])
            const upper = f[i+w] + dx * (f[i+1+w] - f[i+w])
            distance = (lower + dy * (upper - lower)) / zoom + padding * 0.001
          }
          if (distance < field[p]) {
            if (second) second[p] = field[p]
            field[p] = distance
          } else if (second && distance < second[p]) {
            second[p] = distance
          }
        }
      }
    }
    progress('carve', (k + 1) / cameras.length)
  }

  let filled = 0, border = false
  for (let z = 0, i = 0; z < n; ++z) for (let y = 0; y < n; ++y) for (let x = 0; x < n; ++x, ++i) {
    const rim = x === 0 || x === grid || y === 0 || y === grid || z === 0 || z === grid
    if (rim || field[i] === 4) {
      field[i] = -step
    } else {
      // A single misaligned photo may be off by up to 3% of the volume width.
      if (second) field[i] = Math.min(field[i] + 0.06, second[i])
      if (field[i] > 0) {
        filled++
        if (x === 1 || x === grid-1 || y === 1 || y === grid-1 || z === 1 || z === grid-1) border = true
      }
      field[i] = Math.max(-step*2, Math.min(step*2, field[i]))
    }
  }
  if (filled < 8) throw Error('empty')
  return { field, n, border }
}

const strides = [1, 2, 4]
const edges = []
for (const mask of strides) for (let i = 0; i < 8; ++i) if ((i & mask) === 0) edges.push([i, i | mask])

// Surface nets place one point per crossing cell, then connect the four cells
// surrounding each sign-changing grid edge. Positions stay in the input space.
export function surfaceNets({ field, n }) {
  const step = 2 / (n - 1)
  const cell = new Int32Array(field.length).fill(-1)
  const p = [], tri = []
  const delta = [1, n, n * n]
  const offsets = [0, 1, n, n+1, n*n, n*n+1, n*n+n, n*n+n+1]
  const values = new Float32Array(8)
  for (let z = 0; z < n-1; ++z) for (let y = 0; y < n-1; ++y) for (let x = 0; x < n-1; ++x) {
    const k = x + y*n + z*n*n
    let signs = 0
    for (let j = 0; j < 8; ++j) {
      values[j] = field[k+offsets[j]]
      if (values[j] > 0) signs |= 1 << j
    }
    if (!signs || signs === 255) continue
    let sx = 0, sy = 0, sz = 0, count = 0
    for (const [a, b] of edges) {
      const va = values[a], vb = values[b]
      if ((va > 0) === (vb > 0)) continue
      const t = va / (va - vb)
      sx += a & 1 ? 1 : b & 1 ? t : 0
      sy += a & 2 ? 1 : b & 2 ? t : 0
      sz += a & 4 ? 1 : b & 4 ? t : 0
      count++
    }
    const id = cell[k] = p.length / 3
    p.push((x + sx/count) * step - 1, (y + sy/count) * step - 1, (z + sz/count) * step - 1)
    for (let axis = 0; axis < 3; ++axis) {
      if ((values[0] > 0) === (values[1 << axis] > 0)) continue
      const u = delta[(axis+1)%3], v = delta[(axis+2)%3]
      const b = cell[k-u], c = cell[k-u-v], d = cell[k-v]
      if (values[0] > 0) tri.push(id, b, c, id, c, d)
      else tri.push(id, d, c, id, c, b)
    }
  }
  if (!tri.length) throw Error('empty')
  return { positions: new Float32Array(p), indices: new Uint32Array(tri) }
}

export function smooth({ positions: p, indices: t }, amount) {
  const sum = new Float32Array(p.length)
  const count = new Uint16Array(p.length / 3)
  for (let i = 0; i < t.length; ++i) count[t[i]]++
  for (let step = 0; step < amount; ++step) {
    sum.fill(0)
    for (let i = 0; i < t.length; ++i) {
      const a = 3*t[i], b = 3*t[i%3 === 2 ? i-2 : i+1]
      sum[a] += p[b]
      sum[a+1] += p[b+1]
      sum[a+2] += p[b+2]
    }
    for (let i = 0; i < p.length; ++i) p[i] += 0.48 * (sum[i] / count[Math.floor(i/3)] - p[i])
  }
}

export function normals({ positions: p, indices: t }) {
  const result = new Float32Array(p.length)
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i]*3, b = t[i+1]*3, c = t[i+2]*3
    const ux = p[b]-p[a], uy = p[b+1]-p[a+1], uz = p[b+2]-p[a+2]
    const vx = p[c]-p[a], vy = p[c+1]-p[a+1], vz = p[c+2]-p[a+2]
    const x = uy*vz-uz*vy, y = uz*vx-ux*vz, z = ux*vy-uy*vx
    for (let j = i; j < i+3; ++j) {
      const k = t[j]*3
      result[k] += x
      result[k+1] += y
      result[k+2] += z
    }
  }
  for (let i = 0; i < p.length; i += 3) {
    const length = Math.hypot(result[i], result[i+1], result[i+2])
    if (length > 1e-10) {
      result[i] /= length
      result[i+1] /= length
      result[i+2] /= length
    } else result[i+1] = 1
  }
  return result
}
