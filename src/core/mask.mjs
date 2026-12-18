const median = values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]

// Sample a thin rim rather than a corner. A shadow or a clipped ear can cover a corner.
function border({ w, h, pixels }) {
  const red = [], green = [], blue = []
  let clear = 0
  const rim = Math.max(1, Math.round(Math.min(w, h) * 0.018))
  for (let y = 0; y < h; ++y) {
    for (let x = 0; x < w; ++x) {
      if (x >= rim && x < w - rim && y >= rim && y < h - rim) continue
      const i = 4 * (x + y * w)
      red.push(pixels[i])
      green.push(pixels[i + 1])
      blue.push(pixels[i + 2])
      if (pixels[i + 3] < 100) clear++
    }
  }
  return { rgb: [median(red), median(green), median(blue)], alpha: clear > red.length * 0.35 }
}

function clean(mask, w, h, fillHoles) {
  const labels = new Int32Array(mask.length)
  const queue = new Int32Array(mask.length)
  const areas = [0], touchesEdge = [false]
  let largest = 0
  for (let i = 0; i < mask.length; ++i) {
    const inside = mask[i]
    if (labels[i] || (!inside && !fillHoles)) continue
    let start = 0, count = 1, edge = false
    const id = areas.length
    queue[0] = i
    labels[i] = id
    while (start < count) {
      const p = queue[start++], x = p % w
      if (x === 0 || x === w - 1 || p < w || p >= mask.length - w) edge = true
      for (let j = 0; j < 4; ++j) {
        if ((j === 0 && x === 0) || (j === 1 && x === w - 1)) continue
        const q = p + (j === 0 ? -1 : j === 1 ? 1 : j === 2 ? -w : w)
        if (!labels[q] && mask[q] === inside) {
          labels[q] = id
          queue[count++] = q
        }
      }
    }
    areas.push(count)
    touchesEdge.push(edge)
    if (inside && count > largest) largest = count
  }
  for (let i = 0; i < mask.length; ++i) {
    if (mask[i]) mask[i] = Number(areas[labels[i]] >= Math.max(5, largest * 0.012))
    else if (fillHoles && !touchesEdge[labels[i]]) mask[i] = 1
  }
}

export function paint(mask, w, h, stroke) {
  const { keep, radius, points } = stroke
  for (let i = 0; i < points.length; i += 2) {
    const x0 = points[Math.max(0, i - 2)], y0 = points[Math.max(1, i - 1)]
    const dx = points[i] - x0, dy = points[i + 1] - y0
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / Math.max(1, radius * 0.4)))
    for (let s = 1; s <= steps; ++s) {
      const x = x0 + dx * s / steps, y = y0 + dy * s / steps
      for (let row = Math.max(0, Math.ceil(y - radius)); row <= Math.min(h - 1, y + radius); ++row) {
        const run = Math.sqrt(Math.max(0, radius ** 2 - (row - y) ** 2))
        const left = Math.max(0, Math.ceil(x - run)), right = Math.min(w - 1, Math.floor(x + run))
        if (left <= right) mask.fill(+keep, row * w + left, row * w + right + 1)
      }
    }
  }
}

export function segment(frame, options) {
  const { w, h, pixels, strokes = [] } = frame
  const rim = border(frame)
  const [r, g, b] = options.key ?? rim.rgb
  const alpha = !options.key && rim.alpha
  const limit = options.threshold ** 2 * 3
  const mask = new Uint8Array(w * h)
  for (let p = 0; p < mask.length; ++p) {
    const i = p * 4
    if (pixels[i + 3] < 128) continue
    if (alpha || (pixels[i] - r) ** 2 + (pixels[i + 1] - g) ** 2 + (pixels[i + 2] - b) ** 2 > limit) {
      mask[p] = 1
    }
  }
  clean(mask, w, h, !alpha && !options.holes)
  for (const stroke of strokes) paint(mask, w, h, stroke)
  let left = w, top = h, right = -1, bottom = -1, area = 0
  for (let i = 0; i < mask.length; ++i) {
    if (!mask[i]) continue
    area++
    const x = i % w, y = (i - x) / w
    if (x < left) left = x
    if (x > right) right = x
    if (y < top) top = y
    if (y > bottom) bottom = y
  }
  const bounds = {
    x: (left + right) / 2, y: (top + bottom) / 2,
    w: right - left + 1, h: bottom - top + 1,
    clipped: left <= 1 || right >= w - 2 || top <= 1 || bottom >= h - 2
  }
  return { mask, bounds, alpha, coverage: area / mask.length }
}

// Opposite two-pass chamfer transforms, in pixels. Sampling this field instead of
// a binary cutout lets a surface cross a cell at sub-voxel positions.
export function signedDistance(mask, w, h) {
  const f = new Float32Array(mask.length)
  const d = Math.SQRT2
  for (let i = 0; i < f.length; ++i) {
    const x = i % w, c = mask[i]
    const left = x !== 0, right = x !== w - 1, above = i >= w
    let v = 2048
    if (left) v = mask[i - 1] === c ? f[i - 1] + 1 : 0.5
    if (above) {
      v = Math.min(v, mask[i - w] === c ? f[i - w] + 1 : 0.5)
      if (left) v = Math.min(v, mask[i - w - 1] === c ? f[i - w - 1] + d : 0.5 * d)
      if (right) v = Math.min(v, mask[i - w + 1] === c ? f[i - w + 1] + d : 0.5 * d)
    }
    f[i] = v
  }
  for (let i = f.length - 1; i >= 0; --i) {
    const x = i % w, c = mask[i]
    const left = x !== 0, right = x !== w - 1, below = i < mask.length - w
    let v = f[i]
    if (right) v = Math.min(v, mask[i + 1] === c ? f[i + 1] + 1 : 0.5)
    if (below) {
      v = Math.min(v, mask[i + w] === c ? f[i + w] + 1 : 0.5)
      if (right) v = Math.min(v, mask[i + w + 1] === c ? f[i + w + 1] + d : 0.5 * d)
      if (left) v = Math.min(v, mask[i + w - 1] === c ? f[i + w - 1] + d : 0.5 * d)
    }
    f[i] = v
  }
  for (let i = 0; i < f.length; ++i) if (!mask[i]) f[i] *= -1
  return f
}
