import { modelParts } from './core/glb.mjs'

const vertexShader = `
attribute vec3 position;
attribute vec3 normal;
attribute vec2 texcoord;
uniform vec3 centre;
uniform mat3 rotation;
uniform vec2 fit;
uniform float radius;
varying vec3 N;
varying vec2 uv;
void main(){
  vec3 p = rotation * (position - centre) / radius;
  gl_Position = vec4(p.xy * fit, -0.42 * p.z, 1.0 - 0.10 * p.z);
  uv = texcoord;
  N = rotation * normal;
}`

const fragmentShader = `
precision highp float;
uniform sampler2D photo;
uniform int style;
varying vec3 N;
varying vec2 uv;
void main(){
  vec3 n = normalize(N);
  float key = max(dot(n, normalize(vec3(-0.53, 0.86, 0.67))), 0.0);
  float rim = pow(1.0 - max(0.0, n.z), 2.0);
  vec3 color;
  if (style == 0) {
    color = texture2D(photo, uv).rgb * (0.94 + 0.09*key + 0.018*n.y);
  } else if (style == 3) {
    color = vec3(0.15,0.28,0.48);
  } else {
    vec3 sky = vec3(0.21,0.23,0.26) * (0.5 + n.y*0.5);
    color = vec3(0.26,0.31,0.38) + 0.50*key + sky + vec3(0.05,0.10,0.16)*rim;
    if (style == 2) color = 0.48*color + 0.52;
  }
  gl_FragColor = vec4(color,1.0);
}`

function compile(gl, type, source) {
  const shader = gl.createShader(type)
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader))
  return shader
}

export class Renderer {
  constructor(canvas) {
    const opts = { alpha: true, antialias: true, premultipliedAlpha: false, preserveDrawingBuffer: true }
    const gl = canvas.getContext('webgl2', opts) || canvas.getContext('webgl', opts)
    if (!gl) throw Error('webgl')
    this.gl = gl
    this.modern = typeof gl.texStorage2D === 'function'
    this.large = this.modern || !!gl.getExtension('OES_element_index_uint')
    const program = gl.createProgram()
    for (const [kind, source] of [[gl.VERTEX_SHADER,vertexShader],[gl.FRAGMENT_SHADER,fragmentShader]]) {
      const shader = compile(gl, kind, source)
      gl.attachShader(program, shader)
      gl.deleteShader(shader)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program))
    gl.useProgram(program)
    this.locations = Object.fromEntries(['centre','rotation','fit','style','radius'].map(
      name => [name, gl.getUniformLocation(program, name)]
    ))
    this.program = program
    gl.enable(gl.DEPTH_TEST)
    gl.clearColor(0,0,0,0)
  }

  async load(bytes) {
    const gl = this.gl
    const { image, indices, vertices, type, min, max } = modelParts(bytes)
    if (!this.large && type === gl.UNSIGNED_INT) throw Error('webgl')
    const seq = this.version = (this.version ?? 0) + 1
    const bitmap = await createImageBitmap(image)
    if (seq !== this.version) {
      bitmap.close()
      return
    }
    this.release()
    this.vertexBuffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW)
    for (const [name, n, offset, fmt] of [
      ['position', 3, 0, gl.FLOAT], ['normal', 3, 12, gl.FLOAT], ['texcoord', 2, 24, gl.UNSIGNED_SHORT]
    ]) {
      const i = gl.getAttribLocation(this.program, name)
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i, n, fmt, fmt !== gl.FLOAT, 28, offset)
    }
    this.indices = indices
    this.indexBuffer = gl.createBuffer()
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW)
    this.type = type
    this.texture = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap)
    bitmap.close()
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, this.modern ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
    if (this.modern) gl.generateMipmap(gl.TEXTURE_2D)
    if (gl.getError() !== gl.NO_ERROR) throw Error('webgl')
    const ranges = max.map((v, i) => (v - min[i]) * 0.5)
    this.radius = Math.max(...ranges)
    this.height = ranges[1] / this.radius
    this.width = Math.hypot(ranges[0], ranges[2]) / this.radius
    gl.uniform3fv(this.locations.centre, min.map((x,i) => (x+max[i])*0.5))
    gl.uniform1f(this.locations.radius, this.radius)
  }

  draw({ yaw, pitch, zoom, style }, width, height) {
    if (!this.indexBuffer || !width || !height) return
    const gl = this.gl
    gl.viewport(0, 0, width, height)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    const ca = Math.cos(yaw), sa = Math.sin(yaw), ce = Math.cos(pitch), se = Math.sin(pitch)
    const scale = 0.83 * zoom * Math.min(width / this.width, height / Math.max(0.87, this.height + 0.16))
    gl.uniformMatrix3fv(this.locations.rotation, false, [ca,-sa*se,sa*ce, 0,ce,se, -sa,-ca*se,ca*ce])
    gl.uniform2f(this.locations.fit, scale / width, scale / height)
    gl.uniform1i(this.locations.style, style)
    if (style === 2) {
      gl.enable(gl.POLYGON_OFFSET_FILL)
      gl.polygonOffset(1.2, 1.4)
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer)
    gl.drawElements(gl.TRIANGLES, this.indices.length, this.type, 0)
    if (style === 2) {
      gl.disable(gl.POLYGON_OFFSET_FILL)
      if (!this.lines) {
        const idx = this.indices
        const lines = new idx.constructor(idx.length * 2)
        for (let i = 0; i < idx.length; ++i) {
          lines[2*i] = idx[i]
          lines[2*i+1] = idx[i%3 === 2 ? i-2 : i+1]
        }
        this.lines = gl.createBuffer()
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.lines)
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, lines, gl.STATIC_DRAW)
      } else gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.lines)
      gl.uniform1i(this.locations.style, 3)
      gl.drawElements(gl.LINES, this.indices.length * 2, this.type, 0)
    }
  }

  release() {
    const gl = this.gl
    if (this.texture) gl.deleteTexture(this.texture)
    for (const key of ['lines','vertexBuffer','indexBuffer']) {
      if (this[key]) gl.deleteBuffer(this[key])
      this[key] = null
    }
    this.texture = this.indices = null
  }
}
