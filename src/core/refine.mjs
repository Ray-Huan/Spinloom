// A row is seven vec4s in the optimizer. Keep the layout in sync with Gaussian.
export const stride = 28

export function trainingPlan(fine, views) {
  const passes = Math.ceil((fine ? 2400 : 600)/views)
  return {passes,total:passes*views,count:fine ? 65536 : 32768,edge:fine ? 640 : 384}
}

export function initialGaussians(base) {
  const count = base.length / 32
  if (!count || !Number.isInteger(count) || count > 65536) throw Error('density')
  const src = new Float32Array(base.buffer,base.byteOffset,base.length/4)
  const points = new Float32Array(count*stride)
  for (let i=0; i<count; i++) {
    const at = i*stride, rgb = i*32+24
    for (let j=0; j<3; j++) {
      points[at+j] = src[i*8+j]
      points[at+4+j] = Math.log(src[i*8+3+j])
      points[at+12+j] = base[rgb+j]/255
    }
    const alpha = base[rgb+3]/255
    points[at+3] = Math.log(alpha/(1-alpha))
    points[at+7] = points[at+4]
    const w = base[rgb+4]-128, x = base[rgb+5]-128
    const y = base[rgb+6]-128, z = base[rgb+7]-128
    const norm = Math.hypot(w,x,y,z)
    points.set([w/norm,x/norm,y/norm,z/norm],at+8)
  }
  return points
}

// Integer pixel coordinates are centres in the reconstruction camera model.
// Resize about the outside edges so masks and rays stay aligned.
export function projection({m,direction}, sx, sy) {
  const atSize = (i,scale) => m.slice(i,i+4).map((v,k) => v*scale + .5*(scale-1)*m[8+k])
  const inverseDistance = -direction.reduce((s,x,i) => s+x*m[i+8],0)
  return [...atSize(0,sx),...atSize(4,sy),...m.slice(8),...direction,inverseDistance]
}

const dc = .28209479177387814, first = .4886025119029199
// The photo hull is Y-up. Splat Cinema opens standalone 3DGS files Y-down.
// A half-turn about X preserves handedness. Rotate the ellipsoid and the
// directional colour basis with the centre, before encoding either export.
export function rotateForPly(points) {
  for (let i=0; i<points.length; i+=stride) {
    points[i+1] *= -1
    points[i+2] *= -1
    const w = points[i+8], x = points[i+9], y = points[i+10], z = points[i+11]
    points[i+8] = -x
    points[i+9] = w
    points[i+10] = -z
    points[i+11] = y
    for (let j=0; j<3; j++) {
      points[i+20+j] *= -1
      points[i+24+j] *= -1
    }
  }
}

export function gaussianPly(points) {
  const n = points.length/stride
  if (!n || !Number.isInteger(n) || !points.every(Number.isFinite)) throw Error('numeric')
  const fields = ['x','y','z','nx','ny','nz','f_dc_0','f_dc_1','f_dc_2',
    ...Array.from({length:9},(_,i) => 'f_rest_'+i),
    'opacity','scale_0','scale_1','scale_2','rot_0','rot_1','rot_2','rot_3']
  const header = new TextEncoder().encode(['ply','format binary_little_endian 1.0',
    'element vertex '+n,...fields.map(k => 'property float '+k),'end_header',''].join('\n'))
  const out = new Uint8Array(header.length+n*fields.length*4)
  out.set(header)
  const file = new DataView(out.buffer,header.length)
  let offset = 0
  const write = x => { file.setFloat32(offset,x,true); offset+=4 }
  for (let i=0; i<points.length; i+=stride) {
    write(points[i]); write(points[i+1]); write(points[i+2])
    write(0); write(0); write(0)
    for (let k=0; k<3; k++) write((points[i+12+k]-.5)/dc)
    // The optimizer uses Cartesian directions. 3DGS stores (-y, z, -x) by channel.
    for (let k=0; k<3; k++) {
      write(-points[i+20+k]/first)
      write(points[i+24+k]/first)
      write(-points[i+16+k]/first)
    }
    write(points[i+3])
    for (let k=4; k<=6; k++) write(points[i+k])
    for (let k=8; k<=11; k++) write(points[i+k])
  }
  return out.buffer
}

// A visual hull bridges recesses. Start some points behind that shell and
// lower the opacity so that the rear layers also get a colour gradient.
export function distribute(points) {
  let seed = 2090
  function random() {
    seed = (Math.imul(1664525,seed)+1013904223)>>>0
    return seed/4294967296
  }
  for (let i=0; i<points.length; i+=stride) {
    points[i+3] = -1.85
    if (random()>=2/3) continue
    const w = points[i+8], x = points[i+9], y = points[i+10], z = points[i+11]
    const distance = .42 * random()**(4/3)
    points[i]   -= distance*2*(x*z+w*y)
    points[i+1] -= distance*2*(y*z-w*x)
    points[i+2] -= distance*(1-2*(x*x+y*y))
    points[i+3] = -2
    points[i+6] = points[i+4]
    for (let k=12; k<15; k++) points[i+k] = .5+.25*(points[i+k]-.5)
  }
}

// Measure only the reference foreground. The denominator never depends
// on how much of the subject the model managed to render.
export function foregroundError(premultiplied, reference) {
  let total = 0, pixels = 0
  for (let k=0; k<reference.length; k+=4) {
    if (reference[k+3]<128) continue
    const alpha = reference[k+3]/255
    for (let j=0; j<3; j++) total += Math.abs(premultiplied[k+j]-reference[k+j]*alpha)
    pixels++
  }
  return pixels ? total/(3*pixels) : null
}
