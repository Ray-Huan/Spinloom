import assert from 'node:assert/strict'
import test from 'node:test'
import validator from 'gltf-validator'
import { buildModel, defaults } from '../src/core/model.mjs'
import { segment, paint, signedDistance } from '../src/core/mask.mjs'
import { parseCameras, project, turntable, calibrated } from '../src/core/camera.mjs'
import { encodeGlb, modelParts } from '../src/core/glb.mjs'

function frame(cut, alpha = true, side = 80) {
  const pixels = new Uint8ClampedArray(side*side*4)
  for (let y=0; y<side; ++y) for (let x=0; x<side; ++x) {
    const inside = cut(x+.5-side/2,y+.5-side/2)
    pixels.set(inside ? [212,81,19,255] : [246,246,246,alpha?0:255],4*(x+side*y))
  }
  return {w:side,h:side,pixels}
}

test('segment preserves a handle, can close holes, and respects transparent pixels', () => {
  const ring = (x,y) => Math.hypot(x,y)<22 && Math.hypot(x,y)>11
  const solid = {...defaults, holes:false}
  const middle = 40*80+40
  assert.equal(segment(frame(ring,false),defaults).mask[middle],0)
  assert.equal(segment(frame(ring,false),solid).mask[middle],1)
  const cutout = segment(frame(ring),solid)
  assert.equal(cutout.mask[middle],0)
  assert.equal(cutout.bounds.w,44)
  assert.equal(cutout.bounds.clipped,false)
  const field = signedDistance(cutout.mask,80,80)
  assert.ok(field[middle] < -9 && field[middle+16] > 4)
})

test('a continuous brush clips at the edge without wrapping rows', () => {
  const mask = new Uint8Array(32*32)
  paint(mask,32,32,{keep:true,radius:2,points:[-5,4,19,4,19,19]})
  for (let i=0; i<=19; ++i) assert.equal(mask[i+32*4],1)
  assert.equal(mask[31+32*4],0)
  paint(mask,32,32,{keep:false,radius:2,points:[19,19]})
  assert.equal(mask[19+32*19],0)
  assert.equal(mask[19+32*13],1)
})

test('the camera ring rotates around the object, including reverse order', () => {
  const photo = {w:100,h:100,bounds:{x:49.5,y:49.5,w:62,h:48}}
  for (const reverse of [true,false]) {
    const views = turntable(Array(4).fill(photo),{...defaults,tilt:0,reverse})
    assert.deepEqual(project(views[0],0,0,0),[49.5,49.5])
    assert.ok(project(views[0],.5,0,0)[0]>60)
    assert.equal(project(views[1],0,0,1)[0]<49.5,!reverse)
  }
})

test('a calibrated camera requires a rigid pose and an entry for each image', () => {
  const row = 'frame 01.png 400 0 320 0 400 240 0 0 1 1 0 0 0 1 0 0 0 1 0 0 4'
  const cameras = parseCameras('1\n' + row)
  const [x,y,z] = cameras.get('frame 01.png').center
  assert.ok(x===0 && y===0 && z===-4)
  assert.throws(()=>calibrated([{name:'other.png'}],cameras),/missingCamera/)
  assert.throws(()=>parseCameras('2\n'+row+'\n'+row),/calibration/)
  assert.throws(()=>parseCameras('1\n'+row.replace('1 0 0 0 1 0','2 0 0 0 0.5 0')),/calibration/)
  assert.throws(()=>parseCameras('1\n'+row.replace('320','NaN')),/calibration/)
})

test('insufficient, excessive and empty views fail before carving', () => {
  const blank = frame(()=>false)
  for (const n of [0,1,3,73]) assert.throws(()=>buildModel(Array(n).fill(blank)),/count/)
  assert.throws(()=>buildModel(Array(4).fill(blank)),/mask:0/)
})

test('orthographic silhouettes recover a sphere with outward normals and a portable GLB', async () => {
  // With zero tilt, a dense ring of circular silhouettes approaches a sphere.
  const photos = Array(16).fill(frame((x,y)=>x*x+y*y<24**2))
  const {model,summary} = buildModel(photos,{grid:52,tilt:0,padding:0})
  const {positions:p, normals:n, uv, indices} = model
  assert.ok(summary.quality.every(q=>q.iou>.96))
  assert.ok(summary.faces>2000)
  const r = 1/(2*.585)
  let deviation = 0, outward = 0
  for (let i=0; i<p.length; i+=3) {
    deviation += Math.abs(Math.hypot(p[i],p[i+1],p[i+2])-r)
    if (n[i]*p[i]+n[i+1]*p[i+1]+n[i+2]*p[i+2]>0) outward++
  }
  assert.ok(deviation/(p.length/3) < .02)
  assert.ok(outward > .995*p.length/3)
  assert.ok(uv.every(t=>t>=0 && t<=1))
  assert.ok(indices.every(i=>i<p.length/3))
  const png = Uint8Array.from(Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64'))
  const glb = encodeGlb(model,png.buffer,'image/png')
  const report = await validator.validateBytes(new Uint8Array(glb))
  assert.equal(report.issues.numErrors,0,JSON.stringify(report.issues.messages))
  assert.equal(report.issues.numWarnings,0)
  const parts = modelParts(glb)
  assert.equal(parts.indices.length,indices.length)
  assert.ok(parts.indices.every((i,k)=>indices[k]===i))
  assert.deepEqual(new Uint8Array(await parts.image.arrayBuffer()),png)
})
