import assert from 'node:assert/strict'
import test from 'node:test'
import { inside, accessible } from '../src/walk.mjs'

const map = {
  outline:[[-20,-15],[20,-15],[20,15],[-20,15]],
  footprints:[[[10,5],[15,5],[15,12],[10,12]]],
  trees:[[-7,-10]],
  lamps:[[8,0]]
}
const walk = {
  blocked:[[[-5,-2],[-2,-2],[-2,-4],[2,-4],[2,-2],[5,-2],[5,6],[-5,6]]]
}

test('walking respects the site perimeter, building corners, portico, trees and lamps', () => {
  for (const [x,y] of [[-21,0],[2,18],[0,-3],[3,5],[8,.12],[-7,-10],[12,6]]) {
    assert.equal(accessible(x,y,map,walk),false)
  }
  for (const [x,y] of [[-7,-9],[4,-3],[-4,-2.25],[6,0],[12,13]]) {
    assert.equal(accessible(x,y,map,walk),true)
  }
  assert.equal(inside(0,0,[...map.outline].reverse()),true)
})

test('walking from the path toward the entrance stops outside the steps', () => {
  let north = -12
  for (let i=0;i<180;++i) {
    if (accessible(0,north+.17,map,walk)) north += .17
  }
  assert.ok(north >= -4.17 && north < -4)
})
