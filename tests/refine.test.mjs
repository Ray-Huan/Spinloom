import assert from 'node:assert/strict'
import test from 'node:test'
import { project, turntable } from '../src/core/camera.mjs'
import { initialGaussians, distribute, foregroundError, gaussianPly, projection, rotateForPly, stride } from '../src/core/refine.mjs'
import { decodeScene } from '../src/core/splat.mjs'
import { aim, camera, firstView, pick } from '../src/core/rail.mjs'
import { orderFor } from '../src/refine-input.mjs'

const near = (a,b,error=1e-6) => assert.ok(Math.abs(a-b)<error, a+' vs '+b)

test('a resized training target keeps calibrated pixel centres and the viewing direction',() => {
  const frame = {w:640,h:381,bounds:{x:284,y:172,w:420,h:319},angle:63}
  for (const fov of [0,38,74]) {
    const [cam] = turntable([frame],{tilt:17,reverse:true,align:true,fov})
    const sx = 400/640, sy = 238/381
    const p = [.28,-.17,.6]
    const m = projection(cam,sx,sy)
    const row = i => p.reduce((sum,x,k) => sum+x*m[i+k],m[i+3])
    const [x,y] = project(cam,...p)
    near(row(0)/row(8), (x+.5)*sx-.5)
    near(row(4)/row(8), (y+.5)*sy-.5)
    near(m[15],Math.hypot(...cam.m.slice(8,11)))
    if (fov) near(row(8),1-m[15]*cam.direction.reduce((s,u,k)=>s+u*p[k],0))
    else near(m[15],0)
  }
})

test('each pass covers every input exactly once with a repeatable order',() => {
  for (const n of [4,16,37,72]) {
    const actual = orderFor(n,4)
    assert.deepEqual(actual,orderFor(n,4))
    assert.notDeepEqual(actual.slice(0,n),actual.slice(n,2*n))
    for (let j=0; j<actual.length; j+=n) {
      assert.deepEqual(actual.slice(j,j+n).sort((a,b)=>a-b),Array.from({length:n},(_,i)=>i))
    }
  }
})

function records(n) {
  const base = new Uint8Array(n*32)
  const values = new Float32Array(base.buffer)
  for (let i=0; i<n; i++) {
    values.set([i/1000,0,1,.03,.02,.01],i*8)
    base.set([44,81,207,252,255,128,128,128],i*32+24)
  }
  return base
}

test('interior seeds travel along the inward normal, leaving both depth layers',() => {
  const a = initialGaussians(records(128)), b = a.slice()
  distribute(a)
  let interior = 0
  for (let j=0; j<a.length; j+=stride) {
    near(a[j],b[j])
    near(a[j+1],0)
    assert.ok(a[j+2]>=.58 && a[j+2]<=1)
    if (a[j+2]<1) interior++
  }
  assert.ok(interior>50 && interior<112)
  distribute(b)
  assert.deepEqual(a,b)
  assert.throws(()=>initialGaussians(new Uint8Array(65537*32)),/density/)
})

test('PLY preserves positions, opacity, WXYZ and first-order colour by channel',() => {
  const seed = records(2)
  const rows = initialGaussians(seed)
  rows.set([.11,-.05,.08],16)
  rows.set([-.24,.07,-.05],20)
  rows.set([.06,.03,.04],24)
  const ply = gaussianPly(rows)
  const {count,base,sh,terms,kind} = decodeScene(ply,'ply')
  assert.deepEqual([count,terms,kind],[2,4,'3dgs'])
  const p = new Float32Array(base.buffer)
  for (let i=0; i<2; i++) {
    const j = i*32
    for (let k=0; k<6; k++) near(p[i*8+k],new Float32Array(seed.buffer)[i*8+k])
    assert.deepEqual(base.slice(j+24,j+32),seed.slice(j+24,j+32))
  }
  const coefficient = (j,k) => (sh[j*4+k]-128)*(2**(sh[j*4+3]-128))/127
  for (let k=0; k<3; k++) {
    near(.282094792*coefficient(0,k)+.5,rows[k+12],.003)
    near(-.488602512*coefficient(1,k),rows[k+20],.003)
    near(.488602512*coefficient(2,k),rows[k+24],.003)
    near(-.488602512*coefficient(3,k),rows[k+16],.003)
  }
  rows[8] = NaN
  assert.throws(()=>gaussianPly(rows),/numeric/)
})

test('PLY rotation carries the centre, local frame and directional colours together',() => {
  const points = initialGaussians(records(2))
  points.set([.12,-.7,.3])
  points.set([.5,.5,-.5,.5],8)
  points.set([.15,.16,.17,0,.2,.3,.4,0,-.1,.7,.6],16)
  const original = points.slice()
  rotateForPly(points)
  near(points[1],.7)
  near(points[2],-.3)
  near(points[stride+2],-1)
  assert.deepEqual(Array.from(points.slice(8,12)),[-.5,.5,-.5,-.5])
  for (const offset of [0,1,2]) {
    near(points[16+offset],original[16+offset])
    near(points[20+offset],-original[20+offset])
    near(points[24+offset],-original[24+offset])
  }
  rotateForPly(points)
  // Negating a whole quaternion represents the same rotation.
  for (let k=0; k<points.length; k++) {
    near(points[k],original[k]*(k%stride>=8 && k%stride<12 ? -1 : 1))
  }
})

test('a missing foreground pixel counts against the score even if the output is empty',() => {
  const photo = [120,150,180,255,98,72,2,0]
  assert.equal(foregroundError([0,0,0,0,0,0,0,0],photo),150)
  assert.equal(foregroundError([120,150,180,255,255,255,255,255],photo),0)
  assert.equal(foregroundError([0,0,0,0],[255,255,255,0]),null)
})

test('parallel rays pick the front point at constant scale and preserve zoom when centred',() => {
  const view = {...firstView(),el:0,d:2,fov:90}
  const pose = {...camera(view),plane:view.d}
  const point = pick(new Float32Array([.5,0,-1,.5,0,1,1,0,1.5]),[254,254,254],pose,100,0,800)
  assert.deepEqual(point,[.5,0,1])
  assert.deepEqual(aim(view,'y',point,true),{...view,target:point})
  assert.deepEqual(pick(new Float32Array([.5,0,3]),[160],pose,100,0,800),[.5,0,3])
})
