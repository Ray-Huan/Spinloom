// Sample Spinloom's own indexed mesh, not arbitrary third-party GLBs.
// One record per equal-area stratum avoids over-weighting small triangles.
export function surfaceSplats({vertices,indices}, pixels, width, height, count) {
  const p = new Float32Array(vertices.buffer,vertices.byteOffset,vertices.byteLength/4)
  const uv = new Uint16Array(vertices.buffer,vertices.byteOffset,vertices.byteLength/2)
  const cumulative = new Float64Array(indices.length/3)
  let area = 0
  for (let t = 0; t < indices.length; t+=3) {
    const a = indices[t]*7, b = indices[t+1]*7, c = indices[t+2]*7
    const ux = p[b]-p[a], uy = p[b+1]-p[a+1], uz = p[b+2]-p[a+2]
    const vx = p[c]-p[a], vy = p[c+1]-p[a+1], vz = p[c+2]-p[a+2]
    area += Math.hypot(uy*vz-uz*vy,uz*vx-ux*vz,ux*vy-uy*vx)*.5
    cumulative[t/3] = area
  }
  if (!(area>0)) throw Error('surface')
  const base = new Uint8Array(count*32)
  const floats = new Float32Array(base.buffer)
  const radius = Math.sqrt(area/count)*.83
  const component = x => 128 + Math.round(x*127)
  let tri = 0
  for (let i = 0; i < count; i++) {
    const target = (i+.5)*area/count
    while (cumulative[tri]<=target) tri++
    const a = indices[3*tri]*7, b = indices[3*tri+1]*7, c = indices[3*tri+2]*7
    // Low-discrepancy sampling followed by a uniform triangle warp.
    const s = Math.sqrt(((i+.5)*.7548776662466927)%1)
    const u = 1-s, v = s*(((i+.5)*.5698402909980532)%1), w = s-v
    const f = 8*i, k = 32*i
    for (let j = 0; j<3; j++) floats[f+j] = u*p[a+j]+v*p[b+j]+w*p[c+j]
    floats[f+3] = floats[f+4] = radius
    floats[f+5] = radius*.21
    const x = Math.min(width-1,Math.floor(width*(u*uv[a*2+12]+v*uv[b*2+12]+w*uv[c*2+12])/65535))
    const y = Math.min(height-1,Math.floor(height*(u*uv[a*2+13]+v*uv[b*2+13]+w*uv[c*2+13])/65535))
    const texel = 4*(x+y*width)
    base[k+24] = pixels[texel]
    base[k+25] = pixels[texel+1]
    base[k+26] = pixels[texel+2]
    base[k+27] = 252
    const nx = u*p[a+3]+v*p[b+3]+w*p[c+3]
    const ny = u*p[a+4]+v*p[b+4]+w*p[c+4]
    const nz = u*p[a+5]+v*p[b+5]+w*p[c+5]
    // Shortest rotation from local Z onto the interpolated normal.
    const qw = Math.hypot(nx,ny,nz)+nz
    const length = Math.hypot(qw,nx,ny)
    base[k+28] = length<1e-8 ? 128 : component(qw/length)
    base[k+29] = length<1e-8 ? 255 : component(-ny/length)
    base[k+30] = length<1e-8 ? 128 : component(nx/length)
    base[k+31] = 128
  }
  return base
}
