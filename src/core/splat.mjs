// The portable .splat layout is 6 little-endian floats, RGBA, then WXYZ.
// Higher order PLY coefficients live in a separate, optional texture.
export const maxSplats = 1_000_000
export const maxBytes = 384 * 1024 * 1024

const scalar = {
  char:[1,'getInt8'], uchar:[1,'getUint8'], short:[2,'getInt16'], ushort:[2,'getUint16'],
  int:[4,'getInt32'], uint:[4,'getUint32'], float:[4,'getFloat32'], double:[8,'getFloat64']
}
for (const [alias, key] of Object.entries({
  int8:'char', uint8:'uchar', int16:'short', uint16:'ushort',
  int32:'int', uint32:'uint', float32:'float', float64:'double'
})) scalar[alias] = scalar[key]

const dc = .28209479177387814
const maxPlyLine = 64 * 1024

// A text vertex is read once, in file order. Reuse a single typed row so
// double coordinates and float SH coefficients have the same precision as in binary PLY.
function asciiRows(buffer, start, {fields, stride}) {
  const bytes = new Uint8Array(buffer)
  const decoder = new TextDecoder('latin1')
  const row = new DataView(new ArrayBuffer(stride))
  const columns = [...fields.values()].map(({offset,method}) => ({
    offset, read:method, write:'set'+method.slice(3), integer:!method.startsWith('getFloat')
  }))
  const whole = /^[+-]?\d+$/
  const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/
  let cursor = start
  function next(index) {
    const fail = () => { throw Error('vertex:'+(index+1)) }
    let line
    do {
      if (cursor>=bytes.length) fail()
      const lf = bytes.indexOf(10,cursor)
      const end = lf<0 ? bytes.length : lf
      const stop = bytes[end-1]===13 ? end-1 : end
      if (stop-cursor>maxPlyLine) fail()
      line = decoder.decode(bytes.subarray(cursor,stop)).trim()
      cursor = end+1
    } while (!line)
    const words = line.split(/[ \t]+/,columns.length+1)
    if (words.length!==columns.length) fail()
    for (let j=0; j<columns.length; j++) {
      const {offset,read,write,integer} = columns[j]
      const token = words[j]
      if (!(integer ? whole : decimal).test(token)) fail()
      const n = Number(token)
      row[write](offset,n,true)
      const stored = row[read](offset,true)
      if (!Number.isFinite(stored) || (integer && stored!==n)) fail()
    }
  }
  return {row,next}
}

function tables(buffer) {
  const header = new TextDecoder('latin1').decode(new Uint8Array(buffer, 0, Math.min(buffer.byteLength, maxPlyLine)))
  const end = /(?:^|\n)end_header[ \t]*\r?\n/.exec(header)
  if (!/^ply\r?\n/.test(header) || !end) throw Error('header')
  const parts = new Map()
  let current, format
  for (const line of header.slice(0,end.index).split('\n')) {
    const [key,kind,name] = line.trim().split(/\s+/)
    if (key === 'format') format = name==='1.0' ? kind : null
    if (key === 'element') {
      // Face lists after ordinary RGB vertices are not needed for point display.
      if (parts.has('vertex') && kind!=='sh') break
      if (!['chunk','vertex','sh'].includes(kind) || parts.has(kind) || !/^\d+$/.test(name)) throw Error('layout')
      if (+name > maxSplats) throw Error('limit')
      current = {count:+name,stride:0,fields:new Map()}
      parts.set(kind,current)
    }
    if (key === 'property' && current) {
      if (!Object.hasOwn(scalar,kind) || !name || current.fields.has(name)) throw Error('layout')
      const [size,method] = scalar[kind]
      current.fields.set(name,{offset:current.stride,method})
      current.stride += size
    }
  }
  if (!['ascii','binary_little_endian','binary_big_endian'].includes(format)) throw Error('binary')
  const ascii = format==='ascii'
  const littleEndian = format!=='binary_big_endian'
  if (!parts.has('vertex')) throw Error('header')
  if (ascii && parts.size!==1) throw Error('layout')
  let start = end.index + end[0].length
  for (const part of parts.values()) {
    const {count,stride,fields} = part
    if (!count || !stride) throw Error('header')
    if (!ascii && start + count * stride > buffer.byteLength) throw Error('truncated')
    const rows = ascii ? asciiRows(buffer,start,part) : null
    const view = rows ? rows.row : new DataView(buffer,start,count * stride)
    const step = ascii ? 0 : stride
    part.next = rows?.next
    part.column = (key,method) => {
      const field = fields.get(key)
      if (!field || (method && field.method!==method)) throw Error('layout')
      return row => view[field.method](row * step + field.offset,littleEndian)
    }
    start += count * stride
  }
  return {chunk:parts.get('chunk'),vertex:parts.get('vertex'),rest:parts.get('sh')}
}

function harmonic(sh, index, r, g, b) {
  // Shared exponent per signed RGB triplet. Term zero stores the unclamped DC.
  const exp = Math.max(-64,Math.min(64,Math.ceil(Math.log2(Math.max(Math.abs(r),Math.abs(g),Math.abs(b))))))
  const factor = 127 / 2 ** exp
  const s = index * 4
  sh[s] = byte(128 + r*factor)
  sh[s+1] = byte(128 + g*factor)
  sh[s+2] = byte(128 + b*factor)
  sh[s+3] = exp + 128
}

function readChunks({chunk,vertex,rest}) {
  const {count} = vertex
  if (chunk.count!==Math.ceil(count/256) || (rest && rest.count!==count)) throw Error('layout')
  const extents = ['x','y','z','scale_x','scale_y','scale_z']
  if (chunk.fields.has('min_r')) extents.push('r','g','b')
  const low = extents.map(axis => chunk.column('min_'+axis,'getFloat32'))
  const high = extents.map(axis => chunk.column('max_'+axis,'getFloat32'))
  const position = vertex.column('packed_position','getUint32')
  const scale = vertex.column('packed_scale','getUint32')
  const rotation = vertex.column('packed_rotation','getUint32')
  const color = vertex.column('packed_color','getUint32')
  const terms = rest ? rest.fields.size / 3 + 1 : 0
  if (![0,4,9,16].includes(terms)) throw Error('layout')
  const coefficients = rest ? Array.from({length:rest.fields.size},(_,k) => rest.column('f_rest_'+k,'getUint8')) : []
  const sh = new Uint8Array(count*terms*4)
  const base = new Uint8Array(count*32)
  const floats = new Float32Array(base.buffer)
  const bias = new Float64Array(9), gain = new Float64Array(9)
  gain.fill(1)
  const unpack = (bits,j) => j===1 ? ((bits>>>11)&1023)/1023 : (j===0 ? bits>>>21 : bits&2047)/2047
  const rgb = [0,0,0]
  for (let i = 0; i<count; i++) {
    if (!(i%256)) {
      for (let j = 0; j<low.length; j++) {
        bias[j] = finite(low[j](i/256))
        gain[j] = finite(high[j](i/256))-bias[j]
        if (gain[j]<0) throw Error('values')
      }
    }
    const v = position(i), s = scale(i), c = color(i), q = rotation(i)
    for (let j = 0; j<3; j++) {
      floats[i*8+j] = bias[j]+gain[j]*unpack(v,j)
      floats[i*8+j+3] = Math.exp(bias[j+3]+gain[j+3]*unpack(s,j))
      rgb[j] = bias[j+6]+gain[j+6]*((c>>>(24-8*j))&255)/255
      base[i*32+j+24] = byte(rgb[j]*255)
    }
    base[i*32+27] = c&255
    // The two high bits identify the omitted (largest) component of WXYZ.
    const missing = q>>>30
    let sum = 0, shift = 20
    for (let j = 0; j<4; j++) {
      if (j===missing) continue
      const component = (((q>>>shift)&1023)/1023-.5)*Math.SQRT2
      sum += component*component
      base[i*32+28+j] = byte(128+127*component)
      shift -= 10
    }
    base[i*32+28+missing] = byte(128+127*Math.sqrt(Math.max(0,1-sum)))
    if (rest) {
      const n = terms-1
      harmonic(sh,i*terms,(rgb[0]-.5)/dc,(rgb[1]-.5)/dc,(rgb[2]-.5)/dc)
      for (let j = 0; j<n; j++) {
        harmonic(sh,i*terms+j+1,coefficients[j](i)*8/255-4,
          coefficients[n+j](i)*8/255-4,coefficients[2*n+j](i)*8/255-4)
      }
    }
  }
  return {base,sh,terms,kind:'3dgs'}
}

const byte = x => Math.max(0,Math.min(255,Math.round(x)))
function finite(n) {
  if (!Number.isFinite(n)) throw Error('values')
  return n
}

function readPly(buffer) {
  const parsed = tables(buffer)
  if (parsed.chunk) return readChunks(parsed)
  if (parsed.rest) throw Error('layout')
  const {count,column,fields,next} = parsed.vertex
  const xyz = ['x','y','z'].map(key => column(key))
  const gaussian = fields.has('f_dc_0') || fields.has('scale_0')
  const rgb = (gaussian ? ['f_dc_0','f_dc_1','f_dc_2'] : ['red','green','blue']).map(key => column(key))
  const opacity = gaussian ? column('opacity') : null
  const scales = gaussian ? [0,1,2].map(i => column('scale_' + i)) : []
  const rot = gaussian ? [0,1,2,3].map(i => column('rot_' + i)) : []
  const extras = gaussian ? [...fields.keys()].filter(k => /^f_rest_\d+$/.test(k)).length : 0
  const terms = extras === 0 ? 0 : 1 + extras / 3
  if (![0,4,9,16].includes(terms)) throw Error('layout')
  const sh = new Uint8Array(4 * terms * count)
  const base = new Uint8Array(32 * count)
  const floats = new Float32Array(base.buffer)
  const coeffs = Array.from({length:extras}, (_, i) => column('f_rest_' + i))
  const n = terms - 1
  for (let i = 0; i < count; i++) {
    next?.(i)
    const p = 32 * i, f = 8 * i
    for (let j = 0; j < 3; j++) {
      floats[f + j] = xyz[j](i)
      floats[f + 3 + j] = gaussian ? Math.exp(finite(scales[j](i))) : 1
      const color = finite(rgb[j](i))
      base[p+24+j] = byte(gaussian ? 255 * (.5 + dc * color) : color)
    }
    if (!gaussian) {
      base.set([255,255,128,128,128], p+27)
      continue
    }
    base[p+27] = byte(255 / (1 + Math.exp(-finite(opacity(i)))))
    const w = rot[0](i), x = rot[1](i), y = rot[2](i), z = rot[3](i)
    const length = finite(Math.hypot(w,x,y,z))
    if (!length) throw Error('values')
    for (let k = 0; k < 4; k++) base[p+28+k] = byte(128 + 127 * rot[k](i) / length)

    for (let k = 0; k < terms; k++) {
      const r = finite(k ? coeffs[k-1](i) : rgb[0](i))
      const g = finite(k ? coeffs[n+k-1](i) : rgb[1](i))
      const b = finite(k ? coeffs[2*n+k-1](i) : rgb[2](i))
      harmonic(sh,i*terms+k,r,g,b)
    }
  }
  return {base, sh, terms, kind:gaussian ? '3dgs' : 'rgb'}
}

function bounds(positions, count, scale, cloud) {
  // A few far-away samples in a scan must not shrink the subject to a dot.
  const step = Math.max(1,Math.floor(count / 8192))
  const samples = new Float64Array(Math.ceil(count / step))
  const trim = Math.floor(samples.length*.02)
  const center = [0,1,2].map(k => {
    for (let i = 0; i < samples.length; i++) samples[i] = positions[3*i*step+k]
    samples.sort()
    return (samples[trim] + samples[samples.length-1-trim]) / 2
  })
  for (let i = 0; i < samples.length; i++) {
    const p = 3*i*step
    samples[i] = Math.hypot(positions[p]-center[0],positions[p+1]-center[1],positions[p+2]-center[2])
  }
  const radius = samples.sort()[Math.ceil(samples.length * .98)-1] || scale * 4
  // Estimate horizontal width within height bands. A tilted neck or stand
  // can otherwise dominate the principal axis of a tall object.
  const vertical = cloud ? 2 : 1, forward = cloud ? 1 : 2
  const bands = Array.from({length:12}, () => ({x:0,z:0,count:0}))
  const rows = []
  for (let i = 0; i < count; i+=step) {
    const x = (positions[3*i]-center[0])/radius
    const z = (center[forward]-positions[3*i+forward])/radius
    const h = (positions[3*i+vertical]-center[vertical])/radius
    if (x*x+z*z+h*h>1.25) continue
    const band = bands[Math.min(11,Math.max(0,Math.floor((h+1)*6)))]
    band.count++
    band.x += x
    band.z += z
    rows.push({x,z,band})
  }
  let xx = 0, xz = 0, zz = 0
  for (const row of rows) {
    row.x -= row.band.x / row.band.count
    row.z -= row.band.z / row.band.count
    xx += row.x*row.x
    xz += row.x*row.z
    zz += row.z*row.z
  }
  let az = 0
  if (Math.hypot(xx-zz,2*xz) > .18*(xx+zz)) {
    az = -.5*Math.atan2(2*xz,xx-zz)
    // Prefer the more densely sampled side when there is a clear difference.
    const x = Math.sin(az), z = Math.cos(az)
    let balance = 0
    for (const row of rows) balance += Math.sign(row.x*x+row.z*z)
    if (balance < -.12*rows.length) az += az>0 ? -Math.PI : Math.PI
  }
  return {center,radius,az}
}

export function decodeScene(buffer, type, extra = {}) {
  if (buffer.byteLength > maxBytes) throw Error('limit')
  if (type !== 'splat' && type !== 'ply') throw Error('format')
  const model = type === 'ply' ? readPly(buffer) : {
    base:new Uint8Array(buffer), kind:extra.kind || 'splat',
    sh:extra.sh || new Uint8Array(), terms:extra.terms || 0
  }
  const {base,sh,terms} = model
  const count = base.length / 32
  if (!count || !Number.isInteger(count)) throw Error('truncated')
  if (count > maxSplats) throw Error('limit')
  if (![0,4,9,16].includes(terms) || sh.length !== 4 * terms * count) throw Error('layout')
  const floats = new Float32Array(base.buffer)
  const positions = new Float32Array(3 * count)
  let visible = false
  for (let i = 0; i < count; i++) {
    const p = i * 32
    for (let j = 0; j < 3; j++) {
      const x = floats[8*i+j], sigma = floats[8*i+3+j]
      if (!(Math.abs(x) <= 1e15 && sigma > 0 && sigma <= 1e15)) throw Error('values')
      positions[3*i+j] = x
    }
    if (base[p+28] === 128 && base[p+29] === 128 && base[p+30] === 128 && base[p+31] === 128) throw Error('values')
    if (base[p+27]) visible = true
  }
  if (!visible) throw Error('empty')
  const frame = extra.frame || bounds(positions,count,floats[3],model.kind==='rgb')
  if (model.kind === 'rgb' && type === 'ply') {
    const width = frame.radius * Math.min(.06, 1.25 / Math.sqrt(count))
    for (let i = 0; i < count; i++) floats.fill(width,8*i+3,8*i+6)
  }
  for (let i = 0; i < positions.length; i++) positions[i] = (positions[i]-frame.center[i%3])/frame.radius
  return {...model, frame, count, positions}
}

// Stable, full float-depth sort. A translation adds the same depth to every
// centre, so only the direction of the optical axis affects the order.
export function depthSorter(positions) {
  const count = positions.length / 3
  const depth = new Float32Array(count), keys = new Uint32Array(depth.buffer)
  const middle = new Uint32Array(count)
  const bins = new Uint32Array(65536)
  function prefix() {
    let sum = 0
    for (let b = 0; b < bins.length; b++) {
      const size = bins[b]
      bins[b] = sum
      sum += size
    }
  }
  return ([x,y,z], order = new Uint32Array(count)) => {
    bins.fill(0)
    for (let i = 0; i < count; i++) {
      const p = i * 3
      depth[i] = positions[p]*x + positions[p+1]*y + positions[p+2]*z
      keys[i] ^= (keys[i] >>> 31) ? 0xffffffff : 0x80000000
      bins[keys[i] & 65535]++
    }
    prefix()
    for (let i = 0; i < count; i++) middle[bins[keys[i] & 65535]++] = i
    bins.fill(0)
    for (let i = 0; i < count; i++) bins[keys[i] >>> 16]++
    prefix()
    for (let i = 0; i < count; i++) {
      const j = middle[i]
      order[bins[keys[j] >>> 16]++] = j
    }
    return order
  }
}
