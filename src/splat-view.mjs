import { camera, toSource } from './core/rail.mjs'
import { splatVertex, splatFragment, screenVertex, backdrop } from './splat-shaders.mjs'

export function decoder() {
  const url = URL.createObjectURL(new Blob([SPLAT_WORKER],{type:'text/javascript'}))
  const worker = new Worker(url)
  URL.revokeObjectURL(url)
  const pending = new Map()
  let next = 0, stopped = false
  worker.onmessage = ({data:{id, error, result}}) => {
    const task = pending.get(id)
    if (error) task.reject(Error(error))
    else task.resolve(result)
    pending.delete(id)
  }
  function stop() {
    stopped = true
    worker.terminate()
    for (const task of pending.values()) task.reject(Error('worker'))
    pending.clear()
  }
  worker.onerror = worker.onmessageerror = stop
  function request(op, args, transfer = []) {
    return new Promise((resolve,reject) => {
      if (stopped) throw Error('worker')
      const id = ++next
      worker.postMessage({id,op,args},transfer)
      pending.set(id,{resolve,reject})
    })
  }
  return {
    open:(buffer,type,meta) => request('open',[buffer,type,meta],meta.sh ? [buffer,meta.sh.buffer] : [buffer]),
    sort:(axis,order) => request('sort',[axis,order],order ? [order.buffer] : []),
    pick:(...args) => request('pick',args),
    stop
  }
}

function program(gl,vertex,fragment) {
  const p = gl.createProgram()
  for (const [type,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]) {
    const shader = gl.createShader(type)
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) {
      throw Error(gl.getShaderInfoLog(shader) || 'shader')
    }
    gl.attachShader(p, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(p)
  if (!gl.getProgramParameter(p,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p) || 'link')
  const fields = {}
  for (let i = 0; i < gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS); i++) {
    const {name} = gl.getActiveUniform(p,i)
    fields[name] = gl.getUniformLocation(p,name)
  }
  return {p, ...fields}
}

export function lensFor(view,up,width,height,projection) {
  const pose = camera(view, up)
  pose.plane = projection==='orthographic' ? view.d : 0
  pose.lens *= Math.min(1,width/height)
  return pose
}

function reflected({eye,back,above,right,lens,plane},tide,up) {
  const flip = ([x,y,z]) => toSource([x,-y,z],up)
  return {eye:toSource([eye[0],2*tide-eye[1],eye[2]],up),back:flip(back),above:flip(above),right:flip(right),lens,plane}
}

export function renderer(canvas) {
  const gl = canvas.getContext('webgl2',{alpha:false, antialias:false, depth:false, preserveDrawingBuffer:true})
  if (!gl) throw Error('webgl')
  const body = program(gl,splatVertex,splatFragment)
  const sky = program(gl,screenVertex,backdrop)
  const texture = gl.TEXTURE_2D
  const maximum = gl.getParameter(gl.MAX_TEXTURE_SIZE)
  const framebuffer = gl.createFramebuffer()
  const mirror = gl.createTexture()
  const main = {texture:gl.createTexture()}, sea = {texture:gl.createTexture()}
  let model, worker, base, sh, sw = 0, shgt = 0

  function settings(filter) {
    gl.texParameteri(texture,gl.TEXTURE_MIN_FILTER,filter)
    gl.texParameteri(texture,gl.TEXTURE_MAG_FILTER,filter)
    gl.texParameteri(texture,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE)
    gl.texParameteri(texture,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE)
  }
  function resizeMirror(w,h) {
    if (sw === w && shgt === h) return
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(texture,mirror)
    settings(gl.LINEAR)
    gl.texImage2D(texture,0,gl.RGBA8,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null)
    gl.bindFramebuffer(gl.FRAMEBUFFER,framebuffer)
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,texture,mirror,0)
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE) throw Error('gpu')
    gl.bindFramebuffer(gl.FRAMEBUFFER,null)
    sw = w
    shgt = h
  }
  resizeMirror(1,1)
  function upload(values, wide) {
    const t = gl.createTexture()
    gl.bindTexture(texture,t)
    settings(gl.NEAREST)
    const total = values.length / 4
    const w = Math.min(maximum, Math.max(1,Math.min(4096,total)))
    const h = Math.max(1,Math.ceil(total / w))
    if (h > maximum) {
      gl.deleteTexture(t)
      throw Error('gpu')
    }
    gl.texStorage2D(texture,1,wide ? gl.RGBA32UI : gl.RGBA8UI,w,h)
    const rows = Math.floor(total / w)
    const type = wide ? gl.UNSIGNED_INT : gl.UNSIGNED_BYTE
    if (rows) gl.texSubImage2D(texture,0,0,0,w,rows,gl.RGBA_INTEGER,type,values)
    if (total%w) gl.texSubImage2D(texture,0,0,rows,total%w,1,gl.RGBA_INTEGER,type,values,4*rows*w)
    if (gl.getError() !== gl.NO_ERROR) {
      gl.deleteTexture(t)
      throw Error('gpu')
    }
    return t
  }
  function bind(item, source) {
    gl.activeTexture(gl.TEXTURE0)
    const packed = upload(new Uint32Array(item.base.buffer),true)
    let colors
    try { colors = upload(item.sh,false) }
    catch (e) { gl.deleteTexture(packed); throw e }
    if (base) gl.deleteTexture(base)
    if (sh) gl.deleteTexture(sh)
    base = packed
    sh = colors
    model = item
    worker = source
    for (const buffer of [main,sea]) buffer.order = buffer.axis = undefined
  }

  async function sort(pass, axis) {
    if (pass.axis && axis.every((x,i) => pass.axis[i] === x)) return
    pass.order = await worker.sort(axis,pass.order)
    pass.axis = axis
    // Batch triangles through a rank texture. Some software WebGL drivers
    // submit an entire draw for each instance in drawArraysInstanced.
    const width = Math.min(2048,model.count)
    const rows = Math.floor(model.count/width), tail = model.count%width
    gl.activeTexture(gl.TEXTURE3)
    gl.bindTexture(texture,pass.texture)
    if (pass.count !== model.count) {
      settings(gl.NEAREST)
      gl.texImage2D(texture,0,gl.R32UI,width,Math.ceil(model.count/width),0,gl.RED_INTEGER,gl.UNSIGNED_INT,null)
      pass.count = model.count
    }
    gl.texSubImage2D(texture,0,0,0,width,rows,gl.RED_INTEGER,gl.UNSIGNED_INT,pass.order)
    if (tail) gl.texSubImage2D(texture,0,0,rows,tail,1,gl.RED_INTEGER,gl.UNSIGNED_INT,pass.order,width*rows)
  }
  function cameraUniforms(program,pose,w,h,exposure) {
    gl.viewport(0,0,w,h)
    gl.useProgram(program.p)
    gl.uniform2f(program.size,w,h)
    gl.uniform1f(program.focal,h*pose.lens)
    gl.uniform1f(program.plane,pose.plane)
    gl.uniform1f(program.exposure,exposure)
    for (const key of ['eye','back','right','above']) gl.uniform3fv(program[key],pose[key])
  }
  function drawBody(pass,pose,w,h,settings,exposure) {
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA)
    cameraUniforms(body,pose,w,h,exposure)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(texture,base)
    gl.uniform1i(body.model,0)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(texture,sh)
    gl.uniform1i(body.harmonics,1)
    gl.uniform1i(body.terms,model.terms)
    gl.uniform1i(body.points,settings.points)
    gl.uniform3fv(body.center,model.frame.center)
    gl.uniform1f(body.scale,1/model.frame.radius)
    gl.uniform1f(body.radius,settings.radius)
    gl.uniform1f(body.focus,pose.focus)
    gl.uniform1f(body.aperture,settings.aperture)
    gl.activeTexture(gl.TEXTURE3)
    gl.bindTexture(texture,pass.texture)
    gl.uniform1i(body.order,3)
    gl.drawArrays(gl.TRIANGLES,0,6*model.count)
    gl.disable(gl.BLEND)
  }
  async function draw(view, settings, w, h) {
    if (gl.isContextLost()) throw Error('lost')
    const pose = lensFor(view,settings.up,w,h,settings.projection)
    const exposure = 2 ** settings.ev
    const tide = settings.tide
    const upright = settings.up === 'y' ? pose : lensFor(view,'y',w,h,settings.projection)
    const reflect = settings.sky === 2 && upright.eye[1]>tide
    const reflectedPose = reflected(upright,tide,settings.up)
    pose.focus = reflectedPose.focus = view.d
    await Promise.all([sort(main,pose.back), reflect && sort(sea,reflectedPose.back)])
    if (canvas.width !== w) canvas.width = w
    if (canvas.height !== h) canvas.height = h
    if (reflect) {
      resizeMirror(Math.ceil(w/3),Math.ceil(h/3))
      gl.bindFramebuffer(gl.FRAMEBUFFER,framebuffer)
      gl.clearColor(0,0,0,0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      drawBody(sea,reflectedPose,sw,shgt,settings,1)
      gl.bindFramebuffer(gl.FRAMEBUFFER,null)
    }
    cameraUniforms(sky,upright,w,h,exposure)
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(texture,mirror)
    gl.uniform1i(sky.reflection,2)
    gl.uniform1i(sky.sky,settings.sky)
    gl.uniform1f(sky.tide,tide)
    gl.drawArrays(gl.TRIANGLES,0,3)
    drawBody(main,pose,w,h,settings,exposure)
  }
  return {bind, draw}
}
