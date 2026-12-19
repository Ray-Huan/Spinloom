import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  checkSize, defaultView, linkHere, project, readTour, serialize, validateTour, withoutStop
} from '../src/core/tour.mjs'

const front=defaultView()
const sample=await readFile(new URL('../fixtures/tour/pool.jpg',import.meta.url))
function stop(id) {
  return {id,title:'View '+id,image:'data:image/jpeg;base64,'+sample.toString('base64'),view:front,links:[]}
}
test('the panorama accepts spherical images and distinguishes aspect and size errors',()=>{
  assert.equal(checkSize(4096,2048),'')
  assert.equal(checkSize(8192,4096),'')
  assert.equal(checkSize(1536,1024),'ratio')
  assert.equal(checkSize(0,0),'ratio')
  assert.equal(checkSize(12000,6000),'large')
})

test('a link follows its ray through zoom and across the panorama seam',()=>{
  const at=(dir,angle)=>project(dir,angle,1000,500)
  const pose={yaw:2.14,pitch:.91,fov:55}
  assert.deepEqual(at(pose,pose),{x:500,y:250})
  assert.equal(at({yaw:Math.PI,pitch:0},front),null)
  assert.equal(at({yaw:Math.PI/2,pitch:0},front),null)
  const target={yaw:.23,pitch:.15}
  const a=at(target,front), b=at(target,{...front,fov:35})
  assert.ok(a.x>500&&a.y<250)
  assert.ok(b.x>a.x&&b.y<a.y)
  const through=at({yaw:-Math.PI+.02,pitch:0},{...front,yaw:Math.PI-.02})
  assert.ok(through.x>500 && through.x<530)
})

test('moving or removing a link preserves other stops without stale destinations',()=>{
  const a=linkHere(stop(1),2,front)
  const b=linkHere(a,2,{...front,yaw:5*Math.PI+.08})
  assert.equal(a.links[0].yaw,0)
  assert.equal(b.links.length,1)
  assert.ok(Math.abs(b.links[0].yaw+Math.PI-.08)<1e-10)
  const c=linkHere(b,3,front)
  const next=withoutStop([c,stop(2),stop(3)],2)
  assert.deepEqual(next.map(s=>s.id),[1,3])
  assert.deepEqual(next[0].links.map(l=>l.target),[3])
  assert.equal(c.links.length,2)
  assert.throws(()=>linkHere(a,1,front))
})

test('title markup stays inert, and invalid tour data cannot become a link or an external image',()=>{
  const tour={
    format:'spinloom-tour/1',lang:'zh',title:'<a href="#">山 & 水</a>',
    stops:[{...stop(1),title:'</script><b>test</b>'}]
  }
  const json=serialize(tour)
  assert.doesNotMatch(json,/[<>&]/)
  assert.deepEqual(readTour('<script type="application/json" id="tour-data">'+json+'</script>'),tour)
  assert.throws(()=>readTour('plain text'))
  for(const patch of [
    {id:-1},{title:''},{image:'https://example.invalid/image.jpg'},
    {view:{...front,yaw:NaN}},{view:{...front,fov:180}},
    {links:[{target:9,yaw:0,pitch:0}]}
  ]) assert.throws(()=>validateTour({...tour,stops:[{...tour.stops[0],...patch}]}))
  assert.throws(()=>validateTour({...tour,stops:[...tour.stops,...tour.stops]}))
})
