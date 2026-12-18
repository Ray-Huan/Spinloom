import * as T from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

function shape(path, height) {
  const footprint = new T.Shape(path.map(([e,n]) => new T.Vector2(e,n)))
  const geometry = height ? new T.ExtrudeGeometry(footprint,{depth:height,bevelEnabled:false}) : new T.ShapeGeometry(footprint)
  return geometry.rotateX(-Math.PI/2)
}

export function district(site, palette) {
  const root = new T.Group()
  function surface(geometry, key, y, cast = false) {
    const mesh = new T.Mesh(geometry, palette(key))
    mesh.receiveShadow = true
    mesh.castShadow = cast
    mesh.position.y = y
    root.add(mesh)
  }
  surface(shape(site.outline, 1.05),'ground',-1.17)
  for (const kind of [0,1]) {
    const geos = site.paths.filter(([type]) => type === kind).map(([,p]) => shape(p,0))
    if (geos.length) surface(mergeGeometries(geos),kind ? 'road' : 'walk', kind ? -0.08 : -0.1)
  }
  if (site.footprints.length) surface(mergeGeometries(site.footprints.map(p => shape(p,0.24))),'block',-0.12,true)
  function batch(geometry, key, instances) {
    if (!instances.length) return
    const set = new T.InstancedMesh(geometry,palette(key),instances.length)
    const dummy = new T.Object3D()
    instances.forEach(([x,y,z,w,h,d],i) => {
      dummy.position.set(x,y,z)
      dummy.scale.set(w,h,d)
      dummy.rotation.y = i*1.3
      dummy.updateMatrix()
      set.setMatrixAt(i,dummy.matrix)
    })
    set.castShadow = set.receiveShadow = true
    root.add(set)
  }
  const trunks = [], leaves = [[],[]], poles = [], caps = []
  for (const [e,n] of site.trees) {
    const h = 3.7 + Math.abs(Math.sin(e*4.12+n)) * 2.6
    const y = h * 0.66
    trunks.push([e, y/2-0.12, -n, 0.16, y, 0.16])
    leaves[Number(h>5)].push([e, y, -n, h*0.30, h*0.35, h*0.31])
  }
  for (const [e,n] of site.lamps) {
    poles.push([e,1.53,-n,0.074,3.3,0.074])
    caps.push([e,3.29,-n,0.19,0.29,0.19])
  }
  batch(new T.CylinderGeometry(0.72,1,1,7),'trunk',trunks)
  batch(new T.DodecahedronGeometry(1,1),'leaf',leaves[0])
  batch(new T.IcosahedronGeometry(1,1),'leaf2',leaves[1])
  batch(new T.CylinderGeometry(.7,1,1,6),'metal',poles)
  batch(new T.CylinderGeometry(1,.7,1,6),'lamp',caps)
  return root
}

// The optional infill is its own layer. The downloadable survey mesh never contains it.
export function estimates(panels, palette) {
  const group = new T.Group()
  if (!panels) return group
  for (const [key, positions] of Object.entries(panels)) {
    if (!['roof','inset','trim'].includes(key) || !positions.length) continue
    const shape = new T.BufferGeometry()
    shape.setAttribute('position', new T.Float32BufferAttribute(positions.flat(),3))
    shape.computeVertexNormals()
    const mesh = new T.Mesh(shape,palette(key))
    mesh.receiveShadow = mesh.castShadow = true
    group.add(mesh)
  }
  return group
}

export function stations(poses, size, material) {
  const vertices = []
  for (const [x,y,z,fx,fy,fz] of poses ?? []) {
    const centre = new T.Vector3(x,y,z)
    const front = new T.Vector3(fx,fy,fz)
    const right = new T.Vector3().crossVectors(front,new T.Vector3(0,1,0)).normalize().multiplyScalar(size * 0.5)
    const up = new T.Vector3().crossVectors(front,right).multiplyScalar(0.72)
    const axis = centre.clone().addScaledVector(front,size)
    const ring = [[1,1],[1,-1],[-1,-1],[-1,1]].map(([a,b]) =>
      axis.clone().addScaledVector(right,a).addScaledVector(up,b))
    ring.forEach((p,i) => vertices.push(centre, p, p, ring[(i+1)%4]))
  }
  return new T.LineSegments(new T.BufferGeometry().setFromPoints(vertices),material)
}
