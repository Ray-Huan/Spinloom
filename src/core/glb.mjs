const align4 = n => Math.ceil(n / 4) * 4

// One interleaved buffer. Four-byte alignment is required for vertex attributes.
export function encodeGlb({ positions, normals, uv, indices }, image, mimeType) {
  const count = positions.length / 3
  const small = count <= 65535
  const indexBytes = indices.length * (small ? 2 : 4)
  const vertices = new ArrayBuffer(count * 28)
  const floats = new Float32Array(vertices), ushorts = new Uint16Array(vertices)
  const min = [Infinity,Infinity,Infinity], max = [-Infinity,-Infinity,-Infinity]
  for (let i = 0; i < count; ++i) {
    for (let j = 0; j < 3; ++j) {
      const value = positions[3*i+j]
      min[j] = Math.min(min[j], value)
      max[j] = Math.max(max[j], value)
      floats[7*i+j] = value
      floats[7*i+3+j] = normals[3*i+j]
    }
    ushorts[14*i+12] = Math.round(uv[2*i] * 65535)
    ushorts[14*i+13] = Math.round(uv[2*i+1] * 65535)
  }
  const imageOffset = vertices.byteLength + align4(indexBytes)
  const byteLength = imageOffset + image.byteLength
  const root = {
    asset: { version: '2.0', generator: 'Spinloom' },
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] }],
    materials: [{
      pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.93 },
      doubleSided: true
    }],
    textures: [{ source: 0, sampler: 0 }],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }],
    images: [{ bufferView: 2, mimeType }],
    accessors: [
      { bufferView: 0, componentType: 5126, type: 'VEC3', count, min, max },
      { bufferView: 0, byteOffset: 12, componentType: 5126, type: 'VEC3', count },
      { bufferView: 0, byteOffset: 24, componentType: 5123, normalized: true, type: 'VEC2', count },
      { bufferView: 1, componentType: small ? 5123 : 5125, type: 'SCALAR', count: indices.length }
    ],
    bufferViews: [
      { buffer: 0, byteLength: vertices.byteLength, byteStride: 28, target: 34962 },
      { buffer: 0, byteOffset: vertices.byteLength, byteLength: indexBytes, target: 34963 },
      { buffer: 0, byteOffset: imageOffset, byteLength: image.byteLength }
    ],
    buffers: [{ byteLength }]
  }
  const json = new TextEncoder().encode(JSON.stringify(root))
  const offset = align4(json.length) + 28
  const output = new ArrayBuffer(offset + align4(byteLength))
  const bytes = new Uint8Array(output)
  new Uint32Array(output, 0, 5).set([0x46546c67, 2, output.byteLength, offset-28, 0x4e4f534a])
  bytes.fill(32, 20, offset-8)
  bytes.set(json, 20)
  new Uint32Array(output, offset-8, 2).set([align4(byteLength), 0x004e4942])
  bytes.set(new Uint8Array(vertices), offset)
  const Index = small ? Uint16Array : Uint32Array
  new Index(output, offset+vertices.byteLength, indices.length).set(indices)
  bytes.set(new Uint8Array(image), offset+imageOffset)
  return output
}

// The in-page viewer only consumes the files written above, never an arbitrary GLB.
export function modelParts(glb) {
  const offset = new Uint32Array(glb, 12, 1)[0] + 28
  const root = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, offset - 28)))
  const [v, t, a] = root.bufferViews
  const type = root.accessors[3].componentType
  return {
    vertices: new Uint8Array(glb, offset, v.byteLength),
    indices: new (type === 5123 ? Uint16Array : Uint32Array)(glb, offset + t.byteOffset, root.accessors[3].count),
    type, min: root.accessors[0].min, max: root.accessors[0].max,
    image: new Blob([new Uint8Array(glb, offset + a.byteOffset, a.byteLength)], { type: root.images[0].mimeType })
  }
}
