// One 8 × 8 screen tile per workgroup. Upper bits order centres by view depth,
// lower bits keep ties deterministic and address at most 65,536 Gaussians.
export const side = 8
export const capacity = 2048
export const maxTiles = 6400

export const kernels = /* wgsl */ `
struct Camera {
  u: vec4f, v: vec4f, depth: vec4f, eye: vec4f,
  size: vec4u, // width, height, photo offset, number of points
  step: vec4f, // step size, first-order colour rate, Adam correction, iteration
}
struct Gaussian {
  pos: vec4f,   // centre and opacity logit
  scale: vec4f, // log axes and starting log radius
  quat: vec4f,  // wxyz
  rgb: vec4f, x: vec4f, y: vec4f, z: vec4f,
}
struct Footprint {
  centre: vec2f, inverse: vec2f, yy: f32, rgba: vec4f,
}
struct Bins {
  counts: array<atomic<u32>,${maxTiles}>,
  keys: array<u32>,
}
struct Grad {
  r: atomic<i32>, g: atomic<i32>, b: atomic<i32>, opacity: atomic<i32>,
  x: atomic<i32>, y: atomic<i32>, xx: atomic<i32>, xy: atomic<i32>, yy: atomic<i32>,
}
struct Adam {
  first: Gaussian, second: Gaussian, origin: vec4f,
}
struct Output {
  overflow: atomic<u32>, pixels: array<u32>,
}
@group(0) @binding(0) var<uniform> cam: Camera;
@group(0) @binding(1) var<storage, read_write> points: array<Gaussian>;
@group(0) @binding(2) var<storage, read_write> screen: array<Footprint>;
@group(0) @binding(3) var<storage, read_write> bins: Bins;
@group(0) @binding(4) var<storage, read_write> grad: array<Grad>;
@group(0) @binding(5) var<storage, read_write> moments: array<Adam>;
@group(0) @binding(6) var<storage, read> photos: array<u32>;
@group(0) @binding(7) var<storage, read_write> out: Output;

const tileSize = ${side}u;
const maxKeys = ${capacity}u;
const fixedScale = 65536.0;

fn rotate(v: vec3f, q: vec4f) -> vec3f {
  return v + 2.0*cross(q.yzw,cross(q.yzw,v)+q.x*v);
}
fn axes(g: Gaussian) -> mat3x3f {
  let s = exp(g.scale.xyz);
  return mat3x3f(rotate(vec3f(s.x,0,0),g.quat),rotate(vec3f(0,s.y,0),g.quat),
                 rotate(vec3f(0,0,s.z),g.quat));
}
fn jacobian(centre: vec2f, w: f32) -> mat2x3f {
  return mat2x3f((cam.u.xyz-centre.x*cam.depth.xyz)/w,
                 (cam.v.xyz-centre.y*cam.depth.xyz)/w);
}
fn ray(p: vec3f) -> vec3f {
  return normalize(p*cam.eye.w-cam.eye.xyz);
}
fn colour(g: Gaussian, d: vec3f) -> vec3f {
  return g.rgb.xyz + g.x.xyz*d.x + g.y.xyz*d.y + g.z.xyz*d.z;
}
fn layoutSize() -> vec2u {
  return (cam.size.xy + tileSize-1u)/tileSize;
}

@compute @workgroup_size(128)
fn project(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i>=cam.size.w) { return; }
  let g = points[i];
  let p = vec4f(g.pos.xyz,1);
  let w = dot(p,cam.depth);
  if (w<0.001) { return; }
  let uv = vec2f(dot(p,cam.u),dot(p,cam.v))/w;
  let J = jacobian(uv,w);
  let rot = axes(g);
  let dx = J[0]*rot;
  let dy = J[1]*rot;
  let xx = dot(dx,dx)+0.24;
  let yy = dot(dy,dy)+0.24;
  let xy = dot(dx,dy);
  let extent = 3.0*sqrt(vec2f(xx,yy));
  if (any(uv+extent<vec2f(0)) || any(uv-extent>=vec2f(cam.size.xy))) { return; }
  let det = max(0.0001,xx*yy-xy*xy);
  let rgb = clamp(colour(g,ray(p.xyz)),vec3f(0),vec3f(1));
  let alpha = 1.0/(1.0+exp(-g.pos.w));
  screen[i] = Footprint(uv,vec2f(yy,-xy)/det,xx/det,vec4f(rgb,alpha));
  let tiles = layoutSize();
  let lo = vec2u(max(uv-extent,vec2f(0)))/tileSize;
  let hi = min(tiles-1u,vec2u(uv+extent)/tileSize);
  // Reject pathological projections rather than returning a partial model.
  if ((hi.x-lo.x+1u)*(hi.y-lo.y+1u)>1024u) {
    atomicStore(&out.overflow,1u);
    return;
  }
  var axis = -cam.eye.xyz;
  if (cam.eye.w>0.000001) { axis = normalize(cam.depth.xyz); }
  let rank = u32(clamp(dot(p.xyz,axis)*14000.0+32768.0,0.0,65534.0));
  let key = (rank << 16u) | i;
  for (var y=lo.y; y<=hi.y; y++) {
    for (var x=lo.x; x<=hi.x; x++) {
      let bin = y*tiles.x+x;
      let slot = atomicAdd(&bins.counts[bin],1u);
      if (slot<maxKeys) {
        bins.keys[bin*maxKeys+slot] = key;
      } else {
        atomicStore(&out.overflow,1u);
      }
    }
  }
}

var<workgroup> ordered: array<u32,${capacity}>;
var<workgroup> entries: u32;

fn quantize(v: f32) -> i32 {
  return i32(round(clamp(v,-8.0,8.0)*fixedScale));
}
fn kernel(s: Footprint, delta: vec2f) -> vec2f {
  return vec2f(dot(s.inverse,delta),dot(vec2f(s.inverse.y,s.yy),delta));
}
fn coverage(s: Footprint, delta: vec2f, q: vec2f) -> f32 {
  let dist = dot(delta,q);
  let alpha = s.rgba.w*exp(-0.5*dist);
  return select(0.0,alpha,dist<=9.0 && alpha>=0.003);
}

@compute @workgroup_size(${side},${side})
fn integrate(@builtin(local_invocation_index) lane: u32, @builtin(workgroup_id) tile: vec3u,
             @builtin(global_invocation_id) id: vec3u) {
  let bin = tile.y*layoutSize().x+tile.x;
  if (lane==0u) { entries = min(atomicLoad(&bins.counts[bin]),maxKeys); }
  let n = workgroupUniformLoad(&entries);
  let lanes = tileSize*tileSize;
  let length = 1u << (32u-countLeadingZeros(max(n,1u)-1u));
  for (var j=lane; j<length; j+=lanes) {
    ordered[j] = select(0xffffffffu,bins.keys[bin*maxKeys+j],j<n);
  }
  workgroupBarrier();
  // In-place bitonic sort. Each lane owns disjoint pairs within a pass.
  for (var width=2u; width<=length; width*=2u) {
    for (var gap=width/2u; gap>0u; gap/=2u) {
      for (var pair=lane; pair<length/2u; pair+=lanes) {
        let a = 2u*pair - (pair & (gap-1u));
        let b = a+gap;
        let x = ordered[a];
        let y = ordered[b];
        if ((x>y)==((a & width)==0u)) { ordered[a]=y; ordered[b]=x; }
      }
      workgroupBarrier();
    }
  }
  if (any(id.xy>=cam.size.xy)) { return; }
  let pixel = id.x + id.y*cam.size.x;
  let uv = vec2f(id.xy);
  var sum = vec4f(0);
  var last = 0u;
  for (; last<n && sum.w<0.998; last++) {
    let i = ordered[last]&65535u;
    let s = screen[i];
    let delta = uv-s.centre;
    let alpha = coverage(s,delta,kernel(s,delta));
    sum += (1.0-sum.w)*alpha*vec4f(s.rgba.rgb,1);
  }
  if (cam.step.w==0.0) {
    out.pixels[pixel] = pack4x8unorm(sum);
    return;
  }
  let photo = unpack4x8unorm(photos[cam.size.z+pixel]);
  let error = sum-vec4f(photo.rgb*photo.a,photo.a);
  let loss = error*inverseSqrt(error*error+0.0036)*vec4f(1,1,1,0.5);
  var prefix = vec4f(0);
  for (var j=0u; j<last; j++) {
    let i = ordered[j]&65535u;
    let s = screen[i];
    let delta = uv-s.centre;
    let q = kernel(s,delta);
    let alpha = coverage(s,delta,q);
    if (alpha==0.0) { continue; }
    let transmission = 1.0-prefix.a;
    let rgba = vec4f(s.rgba.rgb,1);
    // Recover the suffix from final colour and prefix. This avoids storing a
    // history per pixel and remains valid for partial occlusion.
    let da = alpha*dot(loss,transmission*rgba+prefix-sum)/(1.0-alpha);
    let dc = loss.rgb*(transmission*alpha);
    atomicAdd(&grad[i].r,quantize(dc.r));
    atomicAdd(&grad[i].g,quantize(dc.g));
    atomicAdd(&grad[i].b,quantize(dc.b));
    atomicAdd(&grad[i].opacity,quantize(da*(1.0-s.rgba.a)));
    atomicAdd(&grad[i].x,quantize(da*q.x));
    atomicAdd(&grad[i].y,quantize(da*q.y));
    atomicAdd(&grad[i].xx,quantize(da*q.x*q.x));
    atomicAdd(&grad[i].xy,quantize(da*q.x*q.y));
    atomicAdd(&grad[i].yy,quantize(da*q.y*q.y));
    prefix += transmission*alpha*rgba;
  }
}

fn descent(g: vec4f, m: ptr<function,vec4f>, v: ptr<function,vec4f>) -> vec4f {
  *m = 0.9*(*m)+0.1*g;
  *v = 0.99*(*v)+0.01*g*g;
  return cam.step.x*cam.step.z*(*m)/(sqrt(*v)+0.001);
}

@compute @workgroup_size(128)
fn update(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i>=cam.size.w) { return; }
  var g = points[i];
  var m = moments[i].first;
  var v = moments[i].second;
  var origin = moments[i].origin;
  if (cam.step.w==1.0) { origin = g.pos; }
  let r = exp(g.scale.w);
  let d = ray(g.pos.xyz);
  let dc = vec3f(f32(atomicLoad(&grad[i].r)),f32(atomicLoad(&grad[i].g)),
                 f32(atomicLoad(&grad[i].b)))/fixedScale;
  let da = f32(atomicLoad(&grad[i].opacity))/fixedScale;
  let dx = f32(atomicLoad(&grad[i].x))/fixedScale;
  let dy = f32(atomicLoad(&grad[i].y))/fixedScale;
  let xx = f32(atomicLoad(&grad[i].xx))/fixedScale;
  let xy = f32(atomicLoad(&grad[i].xy))/fixedScale;
  let yy = f32(atomicLoad(&grad[i].yy))/fixedScale;

  let w = max(0.001,dot(vec4f(g.pos.xyz,1),cam.depth));
  let J = jacobian(screen[i].centre,w);
  let basis = axes(g);
  let a = J[0]*basis;
  let b = J[1]*basis;
  let du = xx*a+xy*b;
  let dv = xy*a+yy*b;
  let ds = du*a+dv*b;
  let dw = cam.depth.xyz/w;
  let depthAxis = dw*basis;
  var dp = (dx-dot(du,depthAxis))*J[0]+(dy-dot(dv,depthAxis))*J[1]-dot(ds,vec3f(1))*dw;
  let dray = vec3f(dot(g.x.xyz,dc),dot(g.y.xyz,dc),dot(g.z.xyz,dc));
  dp += (dray-d*dot(d,dray))*cam.eye.w/max(0.001,length(g.pos.xyz*cam.eye.w-cam.eye.xyz));
  var torque = vec3f(0);
  for (var k=0; k<3; k++) {
    torque += cross(basis[k],du[k]*J[0]+dv[k]*J[1]);
  }
  // Small local displacements keep weakly observed surfaces anchored.
  let motion = descent(vec4f(dp*r,da),&m.pos,&v.pos);
  let centre = g.pos.xyz-0.052*r*motion.xyz;
  let shift = clamp(centre-origin.xyz,vec3f(-5.0*r),vec3f(5.0*r));
  g.pos = vec4f(origin.xyz+shift*0.9997,clamp(g.pos.w-0.055*motion.w,-6.0,5.0));
  let stepScale = descent(vec4f(ds,0),&m.scale,&v.scale);
  g.scale = vec4f(clamp(g.scale.xyz-0.019*stepScale.xyz,vec3f(g.scale.w-3.0),vec3f(g.scale.w+0.75)),g.scale.w);
  let spin = -0.006*descent(vec4f(torque,0),&m.quat,&v.quat).xyz;
  g.quat = normalize(g.quat+vec4f(-dot(spin,g.quat.yzw),spin*g.quat.x+cross(spin,g.quat.yzw)));
  let tint = vec4f(dc,0);
  g.rgb = clamp(g.rgb-0.022*descent(tint,&m.rgb,&v.rgb),vec4f(0),vec4f(1));
  let rate = cam.step.y*0.009;
  g.x -= rate*descent(tint*d.x+0.12*g.x,&m.x,&v.x);
  g.y -= rate*descent(tint*d.y+0.12*g.y,&m.y,&v.y);
  g.z -= rate*descent(tint*d.z+0.12*g.z,&m.z,&v.z);
  moments[i] = Adam(m,v,origin);
  points[i] = g;
}
`
