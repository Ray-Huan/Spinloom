import { limit, wrap } from './tour.mjs'

export const maxKeys = 24
export const axes = ['y','-y','z','-z','x','-x']
export const firstView = () => ({az:0, el:.14, d:3.1, fov:44, target:[0,0,0]})

export function orbit(view) {
  return [0,1,2,3].map(i => ({...view, az:wrap(view.az + i * Math.PI / 2)}))
}

export function keyTime(index, size, loop) {
  return index / Math.max(1, loop ? size : size - 1)
}

// Piecewise monotone Hermite interpolation. A change in travel direction
// comes to rest at the key instead of overshooting it. Dolly in log space.
export function viewAt(keys, fraction, loop) {
  const n = keys.length
  if (n === 1) return keys[0]
  const u = limit(fraction,0,1) * (loop ? n : n-1)
  if (Number.isInteger(u)) return keys[u % n]
  const i = Math.floor(u), t = u-i
  const key = j => keys[loop ? (j+n)%n : limit(j,0,n-1)]
  const tangent = (a,b) => a*b <= 0 ? 0 : 2*a*b/(a+b)
  function smooth(get, angular = false) {
    const [a,b,c,d] = [-1,0,1,2].map(offset => get(key(i+offset)))
    const diff = (x,y) => angular ? wrap(y-x) : y-x
    const delta = diff(b,c)
    const start = tangent(diff(a,b),delta)
    const end = tangent(delta,diff(c,d))
    return b + t*t*(3-2*t)*delta + t*(1-t)*((1-t)*start - t*end)
  }
  return {
    az:wrap(smooth(k => k.az, true)), el:smooth(k => k.el),
    d:Math.exp(smooth(k => Math.log(k.d))), fov:smooth(k => k.fov),
    target:[0,1,2].map(j => smooth(k => k.target[j]))
  }
}

// Camera keys are in an upright frame. Rotate the camera instead of
// re-packing the model or rotating its spherical harmonic coefficients.
export function toSource([x,y,z], up) {
  switch (up) {
    case '-y': return [x,-y,-z]
    case 'z': return [x,-z,y]
    case '-z': return [x,z,-y]
    case 'x': return [y,-x,z]
    case '-x': return [-y,x,z]
    default: return [x,y,z]
  }
}
function fromSource(p, up) {
  return toSource(p, ({x:'-x','-x':'x',z:'-z','-z':'z'})[up] || up)
}

export function camera(view, up = 'y') {
  const {az,el,d,target} = view
  const x = Math.sin(az), z = Math.cos(az), h = Math.cos(el), y = Math.sin(el)
  const back = [x*h,y,z*h]
  return {
    right:toSource([z,0,-x],up),
    above:toSource([-x*y,h,-z*y],up),
    back:toSource(back,up),
    eye:toSource(target.map((c,j) => c+d*back[j]),up),
    lens: .5 / Math.tan(view.fov * Math.PI / 360)
  }
}

export function pan(view, dx, dy, height) {
  const {right,above,lens} = camera(view)
  const scale = view.d/(lens*height)
  const target = view.target.map((c,j) => limit(c + scale*(dy*above[j] - dx*right[j]), -10, 10))
  return {...view, target}
}

export function aim(view, up, point, orthographic = false) {
  const target = fromSource(point, up)
  if (target.some(x => Math.abs(x)>10)) return view
  if (orthographic) return {...view,target}
  const delta = camera(view).eye.map((x,i) => x-target[i])
  const d = Math.hypot(...delta)
  if (d < .015 || d > 32) return view
  return {...view, target, d, az:Math.atan2(delta[0],delta[2]), el:limit(Math.asin(delta[1]/d),-1.555,1.555)}
}

export function pick(positions, alpha, {eye,right,above,back,lens,plane=0}, x, y, height) {
  const focal = lens*height
  let best = -1, nearest = Infinity
  for (let i = 0; i < positions.length; i+=3) {
    if (alpha[i/3] < 40) continue
    const dx = positions[i]-eye[0], dy = positions[i+1]-eye[1], dz = positions[i+2]-eye[2]
    const depth = -(dx*back[0]+dy*back[1]+dz*back[2])
    if (!plane && depth < .005) continue
    const divisor = plane || depth
    const sx = (dx*right[0]+dy*right[1]+dz*right[2])*focal/divisor-x
    const sy = (dx*above[0]+dy*above[1]+dz*above[2])*focal/divisor-y
    const pixels = sx*sx+sy*sy
    const score = depth + (plane || depth)*.002*pixels
    if (pixels <= 64 && score < nearest) {
      best = i
      nearest = score
    }
  }
  return best === -1 ? null : Array.from(positions.subarray(best,best+3))
}
