import { project } from './camera.mjs'

// A small software depth buffer serves two purposes: measure the silhouette of
// the actual triangles, and reject cameras looking through another surface.
function depthMap({ positions, indices }, camera, frame) {
  const { w, h } = frame
  const factor = 192 / Math.max(w, h)
  const width = Math.round(w * factor), height = Math.round(h * factor)
  const depth = new Float32Array(width * height).fill(-Infinity)
  const projected = new Float32Array(positions.length)
  const [dx, dy, dz] = camera.direction
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i+1], z = positions[i+2]
    const [u, v] = project(camera, x, y, z)
    projected[i] = (u + 0.5) * width / w - 0.5
    projected[i+1] = (v + 0.5) * height / h - 0.5
    projected[i+2] = x*dx + y*dy + z*dz
  }
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]*3, b = indices[i+1]*3, c = indices[i+2]*3
    const ax = projected[a], ay = projected[a+1], az = projected[a+2]
    const bx = projected[b], by = projected[b+1], bz = projected[b+2]
    const cx = projected[c], cy = projected[c+1], cz = projected[c+2]
    const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx)))
    const x1 = Math.min(width-1, Math.floor(Math.max(ax, bx, cx)))
    const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy)))
    const y1 = Math.min(height-1, Math.floor(Math.max(ay, by, cy)))
    const ux = bx-ax, uy = by-ay, vx = cx-ax, vy = cy-ay
    const det = ux*vy - uy*vx
    if (Math.abs(det) < 1e-8) continue
    for (let y = y0; y <= y1; ++y) for (let x = x0; x <= x1; ++x) {
      const u = ((x-ax)*vy - (y-ay)*vx) / det
      const v = (ux*(y-ay) - uy*(x-ax)) / det
      if (u < -1e-5 || v < -1e-5 || u+v > 1.00001) continue
      const p = y*width+x, z = az + u*(bz-az) + v*(cz-az)
      if (z > depth[p]) depth[p] = z
    }
  }
  let intersection = 0, union = 0
  const silhouette = new Uint8Array(width*height)
  for (let y = 0; y < height; ++y) for (let x = 0; x < width; ++x) {
    const p = x+y*width
    const pixel = Math.floor((y+0.5)*h/height) * w + Math.floor((x+0.5)*w/width)
    const surface = depth[p] > -Infinity
    const original = frame.mask[pixel]
    if (surface) silhouette[p] = 1
    if (surface || original) union++
    if (surface && original) intersection++
  }
  return { depth, projected, width, height, quality: { width, height, silhouette, iou: intersection / Math.max(1, union) } }
}

export function scoreViews(mesh, frames, cameras, views, progress) {
  const { indices: t, normals: n } = mesh
  const faces = t.length / 3
  const labels = new Uint8Array(faces)
  const best = new Float32Array(faces).fill(-Infinity)
  const quality = []
  const count = Math.min(views, frames.length)
  const selected = Array.from({length: count}, (_, i) => Math.floor(i * frames.length / count))
  for (let k = 0; k < frames.length; ++k) {
    const [nx, ny, nz] = cameras[k].direction
    const map = depthMap(mesh, cameras[k], frames[k])
    const { depth, projected: q, width, height } = map
    quality.push(map.quality)
    progress('project', (k+1) / frames.length)
    const label = selected.indexOf(k)
    if (label < 0) continue
    // Prefer a continuous projection near the primary faces of a turntable
    // object. Oblique views still cover the bevels and occluded regions.
    const preference = .29 * Math.cos(cameras[k].theta) ** 8
    for (let i = 0; i < faces; ++i) {
      const a = t[i*3]*3, b = t[i*3+1]*3, c = t[i*3+2]*3
      const x = Math.round((q[a]+q[b]+q[c])/3), y = Math.round((q[a+1]+q[b+1]+q[c+1])/3)
      const z = (q[a+2]+q[b+2]+q[c+2])/3
      const u = n[a]+n[b]+n[c], v = n[a+1]+n[b+1]+n[c+1], w = n[a+2]+n[b+2]+n[c+2]
      let score = (u*nx + v*ny + w*nz) / 3 + preference
      if (x < 0 || y < 0 || x >= width || y >= height) score -= 6
      else {
        const dz = depth[y*width+x] - z
        if (dz > 0.04) score -= Math.min(2, 6*(dz-0.04))
      }
      if (score > best[i]) {
        labels[i] = label
        best[i] = score
      }
    }
  }
  // Suppress isolated triangles changing source in otherwise smooth areas.
  const histogram = new Uint16Array(count * (n.length / 3))
  for (let pass = 0; pass < 2; ++pass) {
    histogram.fill(0)
    for (let i = 0; i < t.length; ++i) histogram[t[i]*count + labels[Math.floor(i/3)]]++
    for (let i = 0; i < faces; ++i) {
      const a = t[i*3]*count, b = t[i*3+1]*count, c = t[i*3+2]*count
      let label = labels[i]
      let votes = 1 + histogram[a+label] + histogram[b+label] + histogram[c+label]
      for (let j = 0; j < count; ++j) {
        const v = histogram[a+j] + histogram[b+j] + histogram[c+j]
        if (v > votes) {
          votes = v
          label = j
        }
      }
      labels[i] = label
    }
  }
  return { quality, selected, labels }
}

// Copy just the cutout. Bleed the nearest foreground colours into a small
// margin, so mipmaps don't pull the backdrop across a silhouette.
function stamp(frame, atlas, tile) {
  const { x, y, w, h, left, top, scaleX, scaleY, size } = tile
  const { pixels, mask } = frame
  const source = new Int32Array(size * size).fill(-1)
  const queue = new Int32Array(size * size)
  let count = 0
  for (let j = 0; j < h; ++j) for (let i = 0; i < w; ++i) {
    const sx = left + Math.floor((i+0.5)/scaleX)
    const sy = top + Math.floor((j+0.5)/scaleY)
    const s = sx + sy*frame.w
    if (!mask[s]) continue
    const p = i+x + (j+y)*size
    source[p] = s
    queue[count++] = p
  }
  let start = 0
  for (let pad = 0; pad < 12; ++pad) {
    const end = count
    while (start < end) {
      const p = queue[start++], col = p % size
      for (let dir = 0; dir < 4; ++dir) {
        if ((dir === 0 && !col) || (dir === 1 && col === size-1)) continue
        const q = p + (dir === 0 ? -1 : dir === 1 ? 1 : dir === 2 ? -size : size)
        if (source[q] !== -1) continue
        source[q] = source[p]
        queue[count++] = q
      }
    }
  }
  for (let i = 0; i < count; ++i) {
    const p = queue[i], s = 4*source[p]
    const j = ((tile.row * size + Math.floor(p/size))*atlas.width + tile.col*size + p%size)*4
    atlas.pixels[j] = pixels[s]
    atlas.pixels[j+1] = pixels[s+1]
    atlas.pixels[j+2] = pixels[s+2]
    atlas.pixels[j+3] = 255
  }
}

export function texture(mesh, frames, cameras, scores, size) {
  const { selected, labels } = scores
  const cols = Math.ceil(Math.sqrt(selected.length)), rows = Math.ceil(selected.length / cols)
  const atlas = {
    width: cols * size, height: rows * size,
    pixels: new Uint8ClampedArray(cols * rows * size * size * 4)
  }
  for (let i = 3; i < atlas.pixels.length; i += 4) atlas.pixels[i] = 255
  const tiles = selected.map((k, i) => {
    const b = frames[k].bounds
    const scale = Math.min(1, (size - 28) / Math.max(b.w, b.h))
    const w = Math.max(1, Math.round(b.w*scale)), h = Math.max(1, Math.round(b.h*scale))
    const tile = {
      size, w, h, col: i%cols, row: Math.floor(i/cols),
      x: Math.floor((size-w)/2), y: Math.floor((size-h)/2),
      left: b.x - (b.w-1)/2, top: b.y - (b.h-1)/2, scaleX: w/b.w, scaleY: h/b.h
    }
    stamp(frames[k], atlas, tile)
    return tile
  })
  const positions = [], normals = [], uv = []
  const indices = new Uint32Array(mesh.indices.length)
  const vertexIds = new Int32Array(mesh.positions.length / 3 * selected.length).fill(-1)
  const p = mesh.positions, n = mesh.normals
  for (let i = 0; i < indices.length; ++i) {
    const original = mesh.indices[i], label = labels[Math.floor(i/3)]
    const id = original * selected.length + label
    if (vertexIds[id] < 0) {
      vertexIds[id] = positions.length / 3
      const k = original*3, tile = tiles[label]
      const x = p[k], y = p[k+1], z = p[k+2]
      positions.push(x,y,z)
      normals.push(n[k],n[k+1],n[k+2])
      const [u, v] = project(cameras[selected[label]], x, y, z)
      const tu = tile.x + (u - tile.left + 0.5) * tile.scaleX
      const tv = tile.y + (v - tile.top + 0.5) * tile.scaleY
      uv.push((tile.col*size + Math.max(1, Math.min(size-1, tu))) / atlas.width,
              (tile.row*size + Math.max(1, Math.min(size-1, tv))) / atlas.height)
    }
    indices[i] = vertexIds[id]
  }
  return {
    positions: new Float32Array(positions), normals: new Float32Array(normals),
    uv: new Float32Array(uv), indices, atlas
  }
}
