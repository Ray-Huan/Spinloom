import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { decodeScene, depthSorter, maxSplats } from '../src/core/splat.mjs'
import { aim, axes, camera, firstView, orbit, keyTime, pan, pick, toSource, viewAt } from '../src/core/rail.mjs'
import { surfaceSplats } from '../src/core/surface-splats.mjs'
import { cinemaPage } from '../src/core/cinema.mjs'
import { modelParts, encodeGlb } from '../src/core/glb.mjs'

function close(actual, expected, epsilon = 1e-5) {
  assert.ok(Math.abs(actual - expected)<epsilon, `${actual} != ${expected}`)
}
function pack(lines, ...chunks) {
  const header = ['ply','format binary_little_endian 1.0','comment outside the model',...lines,'end_header',''].join('\r\n')
  const bytes = Buffer.concat([Buffer.from(header), ...chunks])
  return bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length)
}
function textPly(lines, rows, format = 'ascii 1.0') {
  return new TextEncoder().encode(['ply','format '+format,...lines,'end_header',...rows].join('\r\n')).buffer
}

function gaussianFields(overrides = {}) {
  return {
    rot_3:0, f_dc_2:-.7, opacity:0, z:3, nx:1, scale_0:Math.log(2), f_dc_0:1, y:-2,
    rot_2:1, f_dc_1:0, scale_2:0, rot_1:0, scale_1:-1, rot_0:1, x:1,
    ...overrides
  }
}

function single(overrides) {
  const fields = gaussianFields(overrides)
  return pack(['element vertex 1',...Object.keys(fields).map(name=>'property float '+name)],
    Buffer.from(new Float32Array(Object.values(fields)).buffer))
}

test('3DGS reads fields by name and converts log scale, opacity, rotation and DC', () => {
  const m = decodeScene(single(),'ply')
  const values = Array.from(new Float32Array(m.base.buffer,0,6))
  assert.deepEqual(values.slice(0,4),[1,-2,3,2])
  close(values[4],1/Math.E)
  assert.equal(values[5],1)
  assert.deepEqual([...m.base.slice(24)],[199,128,77,128,218,128,218,128])
  assert.equal(m.terms,0)
  assert.deepEqual([...m.positions],[0,0,0])
  assert.equal(m.kind,'3dgs')
})

test('degree 1, 2 and 3 colour coefficients keep channel ordering and signs', () => {
  for (const n of [3,8,15]) {
    const fields = {}
    for (let i=0; i<3*n; i++) fields['f_rest_'+i] = [2,-3.75,.5][Math.floor(i/n)] / (1+i%n)
    const m = decodeScene(single(fields),'ply')
    assert.equal(m.terms,n+1)
    for (let i=0; i<n; i++) {
      const j = 4*(i+1)
      const factor = 2**(m.sh[j+3]-128)/127
      for (let k=0; k<3; k++) close((m.sh[j+k]-128)*factor,fields['f_rest_'+(n*k+i)],.017)
    }
  }
})

test('RGB cloud imports a COLMAP-style PLY without reading face lists as vertices', () => {
  const rows = Buffer.alloc(4*27)
  for (let i=0;i<4;i++) {
    rows.writeFloatLE(5*i,27*i+4)
    rows.set([11*i,20,117],27*i+24)
  }
  const ply = pack(['element vertex 4',...['x','y','z','nx','ny','nz'].map(key=>'property float '+key),
    'property uchar red','property uchar green','property uchar blue',
    'element face 0','property list uchar int vertex_indices'],rows)
  const m = decodeScene(ply,'ply')
  assert.equal(m.kind,'rgb')
  assert.equal(m.count,4)
  assert.deepEqual([...m.base.slice(-8)],[33,20,117,255,255,128,128,128])
  close(Math.abs(m.frame.az),Math.PI/2)
  assert.deepEqual(m.frame.center,[0,7.5,0])
})

const rgbFields = ['property float x','property float y','property float z',
  'property uchar red','property uchar green','property uchar blue']

test('ASCII PLY respects header order, CRLF, scientific notation and trailing faces', () => {
  const ply = textPly(['comment scan','element vertex 3','property uint8 blue','property double y',
    'property float32 z','property uchar red','property int16 label','property float x',
    'property uchar green','element face 1','property list uchar int vertex_indices'],
    ['  80  -.5\t-3.0E+0  +12  -32768  1e-1    4   ','','30 1. 2 255 32767 .75 95',
      '5 2 4 71 0 4 22','3 0 1 2'])
  const raw = Buffer.alloc(45)
  const points = [[.1,-.5,-3,12,4,80],[.75,1,2,255,95,30],[4,2,4,71,22,5]]
  for (const [i,p] of points.entries()) {
    for (let j=0;j<3;j++) raw.writeFloatLE(p[j],15*i+4*j)
    raw.set(p.slice(3),15*i+12)
  }
  const binary = pack(['element vertex 3',...rgbFields],raw)
  assert.deepEqual(decodeScene(ply,'ply'),decodeScene(binary,'ply'))
})

test('ASCII and both binary byte orders preserve rotation, opacity and SH at every degree', () => {
  for (const n of [0,3,8,15]) {
    const fields = gaussianFields()
    for (let j=0;j<3*n;j++) fields['f_rest_'+j] = Math.sin(j)*1.5
    const columns = Object.keys(fields).map(name=>'property float '+name)
    const ascii = textPly(['element vertex 1',...columns],[Object.values(fields).join(' ')])
    const header = textPly(['element vertex 1',...columns],[''],'binary_big_endian 1.0')
    const big = new ArrayBuffer(header.byteLength+columns.length*4)
    new Uint8Array(big).set(new Uint8Array(header))
    const view = new DataView(big,header.byteLength)
    Object.values(fields).forEach((v,j)=>view.setFloat32(4*j,v,false))
    const little = decodeScene(single(fields),'ply')
    assert.deepEqual(decodeScene(ascii,'ply'),little)
    assert.deepEqual(decodeScene(big,'ply'),little)
    assert.throws(()=>decodeScene(big.slice(0,-1),'ply'),/truncated/)
  }
})

test('ASCII rejects incomplete rows, invalid numbers and type overflow at the offending vertex', () => {
  const header = ['element vertex 2',...rgbFields]
  const good = '0 0 0 12 34 56'
  for (const line of ['', '0 1 2 3 4','0 1 2 3 4 5 6','1e400 0 1 3 4 5','1e39 0 0 4 5 6',
    'NaN 0 0 1 2 3','0x01 0 0 1 2 3','0 0 0 1.2 2 3','0 0 0 256 1 2','0 0 0 -1 1 2',
    '0 0 0 1 1 2x',' '.repeat(65537)+good]) {
    assert.throws(()=>decodeScene(textPly(header,[good,line]),'ply'),/^Error: vertex:2$/)
  }
  assert.throws(()=>decodeScene(textPly(header,['0 1 2',good,good]),'ply'),/vertex:1/)
  assert.throws(()=>decodeScene(textPly(['element vertex '+(maxSplats+1),...rgbFields],[good]),'ply'),/limit/)
  assert.throws(()=>decodeScene(textPly(['element vertex 1','property list uchar float samples'],[good]),'ply'),/layout/)
  for (const version of ['ascii 2.0','binary_big_endian 2.0','something_else 1.0']) {
    assert.throws(()=>decodeScene(textPly(header,[good,good],version),'ply'),/binary/)
  }
})

function compressed(count, colored, sh) {
  const chunks = Math.ceil(count/256)
  const names = ['min_x','min_y','min_z','max_x','max_y','max_z',
    'min_scale_x','min_scale_y','min_scale_z','max_scale_x','max_scale_y','max_scale_z']
  if (colored) names.push('min_r','min_g','min_b','max_r','max_g','max_b')
  const limits = new Float32Array(names.length*chunks)
  for (let j=0; j<chunks; j++) {
    limits.set([1+j,2,0,10+j,6,2,-2,-2,-2,0,0,0], j*names.length)
    if (colored) limits.set([0,0,0,.5,1,.5], j*names.length+12)
  }
  const rows = Buffer.alloc(count*16)
  for (let i=0; i<count; i++) {
    rows.writeUInt32LE(0xffe007ff,16*i)
    rows.writeUInt32LE(((i%4)<<30 | 512<<20 | 512<<10 | 512)>>>0,16*i+4)
    rows.writeUInt32LE(0x001ff800,16*i+8)
    rows.writeUInt32LE(0xff00a04f,16*i+12)
  }
  const fields = ['element chunk '+chunks,...names.map(key=>'property float '+key),'element vertex '+count,
    ...['position','rotation','scale','color'].map(key=>'property uint packed_'+key)]
  if (sh) fields.push('element sh '+count,...Array.from({length:45},(_,i)=>'property uchar f_rest_'+i))
  return pack(fields,Buffer.from(limits.buffer),rows,Buffer.alloc(sh ? 45*count : 0,255))
}

test('SuperSplat chunk boundaries, optional RGB extents, largest quaternion component and SH', () => {
  for (const colored of [true,false]) {
    const m = decodeScene(compressed(257,colored,true),'ply')
    const floats = new Float32Array(m.base.buffer)
    assert.deepEqual([...floats.slice(0,3)],[10,2,2])
    assert.equal(floats[256*8],11)
    close(floats[3],Math.exp(-2))
    close(floats[4],1)
    assert.deepEqual([...m.base.slice(24,28)],colored ? [128,0,80,79] : [255,0,160,79])
    for (let j=0;j<4;j++) assert.equal(m.base[32*j+28+j],255)
    assert.equal(m.terms,16)
    assert.deepEqual([...m.sh.slice(-4)],[255,255,255,130])
  }
  assert.equal(decodeScene(compressed(4,false,false),'ply').terms,0)
})

test('bad headers, over-limit counts, NaNs, invalid splats and partial SH fail before display', () => {
  assert.throws(()=>decodeScene(new ArrayBuffer(0),'ply'),/header/)
  assert.throws(()=>decodeScene(new TextEncoder().encode('ply\nformat ascii 1.0\nelement vertex 1\nend_header\n').buffer,'ply'),/header/)
  assert.throws(()=>decodeScene(pack(['element vertex '+(maxSplats+1),'property float x']),'ply'),/limit/)
  assert.throws(()=>decodeScene(single().slice(0,-1),'ply'),/truncated/)
  assert.throws(()=>decodeScene(compressed(19,true,true).slice(0,-1),'ply'),/truncated/)
  assert.throws(()=>decodeScene(single({x:NaN}),'ply'),/values/)
  assert.throws(()=>decodeScene(single({rot_0:0,rot_2:0}),'ply'),/values/)
  assert.throws(()=>decodeScene(single({f_rest_0:.4}),'ply'),/layout/)
  assert.throws(()=>decodeScene(single({opacity:-100}),'ply'),/empty/)
  for (const size of [0,1,31,33]) assert.throws(()=>decodeScene(new ArrayBuffer(size),'splat'),/truncated/)
  assert.throws(()=>decodeScene(new ArrayBuffer(32),'splat'),/values/)
  assert.throws(()=>decodeScene(single(),'glb'),/format/)
})

test('depth order agrees with camera projection including negative depths, duplicate positions and buffer reuse', () => {
  const positions = Float32Array.from({length:3051},(_,i) => Math.cos(i*133.41)*.71)
  positions.set(positions.subarray(0,9),15)
  const sort = depthSorter(positions)
  let order
  for (const axis of [[0,0,1],[1,0,0],[-.57,.81,-.3],[0,0,-1]]) {
    const d = i => Math.fround(axis.reduce((total,x,j)=>total+x*positions[3*i+j],0))
    const expected = Array.from({length:positions.length/3},(_,i)=>i).sort((a,b)=>d(a)-d(b))
    const actual = sort(axis,order)
    if (order) assert.equal(actual,order)
    assert.deepEqual([...actual],expected)
    order = actual
  }
})

test('motion hits every key, follows the shortest arc and loops without a hold', () => {
  const initial = {...firstView(),az:3, d:4}
  const final = {...firstView(),az:-3, d:1, target:[1,.1,.2]}
  const mid = viewAt([initial,final],.5,false)
  close(Math.abs(mid.az),Math.PI)
  close(mid.d,2)
  close(mid.target[0],.5)
  const keys = orbit(initial)
  assert.equal(viewAt([initial],.8,false),initial)
  for (const loop of [false,true]) {
    for (let i=0;i<keys.length;i++) assert.deepEqual(viewAt(keys,keyTime(i,keys.length,loop),loop),keys[i])
    assert.equal(viewAt(keys,1,loop),keys[loop?0:3])
  }
  for (let i=0;i<144;i++) {
    const a = viewAt(keys,i/144,true), b = viewAt(keys,(i+1)/144,true)
    close(Math.atan2(Math.sin(b.az-a.az),Math.cos(b.az-a.az)),Math.PI/72)
  }
})

test('picking ignores invisible foreground and behind-camera points, changing pivot preserves camera position', () => {
  const view = {...firstView(),el:0,d:3}
  const hit = pick(new Float64Array([0,0,4,0,0,2,0,0,.6,0,0,-1]), [255,2,243,255],camera(view),0,0,800)
  assert.deepEqual(hit,[0,0,.6])
  for (const up of axes) {
    const next = aim(view,up,toSource([.3,.2,.2],up))
    const eye = camera(next,up).eye
    camera(view,up).eye.forEach((x,i)=>close(eye[i],x))
    assert.deepEqual(next.target,[.3,.2,.2])
  }
  assert.ok(pan(view,20,0,800).target[0]<0)
})

test('sample a textured GLB triangle into tangent splats without altering the source', () => {
  const glb = encodeGlb({
    positions:[0,0,0, 1,0,0, 0,1,0], normals:[0,0,1,0,0,1,0,0,1],
    indices:[0,1,2],uv:[.5,.5,.5,.5,.5,.5]
  },new ArrayBuffer(0),'image/jpeg')
  const original = glb.slice()
  const base = surfaceSplats(modelParts(glb),[187,40,20,255],1,1,20)
  const m = decodeScene(base.buffer,'splat')
  const f = new Float32Array(base.buffer)
  assert.equal(m.count,20)
  for (let i=0;i<20;i++) {
    const p=i*8
    assert.ok(f[p]>=0 && f[p+1]>=0 && f[p]+f[p+1]<=1.00001)
    assert.equal(f[p+2],0)
    assert.ok(f[p+3]>f[p+5])
    assert.deepEqual([...base.slice(i*32+24,i*32+32)],[187,40,20,252,255,128,128,128])
  }
  assert.deepEqual(glb,original)
})

test('self-contained pages round-trip the full sample without executable titles', async () => {
  const bytes = await readFile(new URL('../fixtures/headland.splat',import.meta.url))
  const scene = decodeScene(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'splat')
  const template = '<script type="application/json" id="splat-data"></script>'
  const title = 'Harbour </script><script>1</script> & $&'
  const html = await cinemaPage(template,scene,{title}).text()
  assert.equal(html.match(/<\/script>/g).length,1)
  const payload = JSON.parse(html.split('>')[1].split('<')[0])
  assert.equal(payload.title,title)
  assert.deepEqual(Buffer.from(payload.base,'base64'),bytes)
  assert.throws(()=>cinemaPage('',{base:new Uint8Array()},{}),/template/)
})

test('both published examples use the same player and the trained camera keeps its original framing', async () => {
  const sample = JSON.parse(await readFile(new URL('../fixtures/camera/s-01.json',import.meta.url),'utf8'))
  assert.equal(sample.project.look.projection,'orthographic')
  assert.equal(sample.project.look.up,'-y')
  assert.equal(sample.terms,4)
  assert.equal(Buffer.from(sample.base,'base64').length,65536*32)
  assert.equal(Buffer.from(sample.sh,'base64').length,65536*4*4)
  const payload = /<script type="application\/json" id="splat-data">([^<]+)<\/script>/
  const camera = await readFile(new URL('../docs/camera.html',import.meta.url),'utf8')
  const coast = await readFile(new URL('../docs/splat.html',import.meta.url),'utf8')
  assert.deepEqual(JSON.parse(camera.match(payload)[1]),sample)
  assert.ok(coast.match(payload))
  assert.equal(camera.replace(payload,''),coast.replace(payload,''))
})
