import { kernels, side, capacity, maxTiles } from './refine-kernels.mjs'
import { stride } from './core/refine.mjs'

export async function optimizer(device, points, photos, views) {
  const count = points.length/stride
  const tiles = Math.max(...views.map(f => Math.ceil(f.w/side)*Math.ceil(f.h/side)))
  const pixels = Math.max(...views.map(f => f.w*f.h))
  if (tiles>maxTiles || photos.byteLength>device.limits.maxStorageBufferBindingSize) throw Error('density')
  const { STORAGE, COPY_DST, COPY_SRC, MAP_READ, UNIFORM } = GPUBufferUsage
  const buffer = (size,usage=STORAGE) => device.createBuffer({size,usage})
  const bindings = [
    buffer(96,UNIFORM|COPY_DST),
    buffer(points.byteLength,STORAGE|COPY_DST|COPY_SRC),
    buffer(48*count),
    buffer(4*(maxTiles+capacity*tiles),STORAGE|COPY_DST),
    buffer(36*count,STORAGE|COPY_DST),
    buffer(count*(8*stride+16)),
    buffer(photos.byteLength,STORAGE|COPY_DST),
    buffer(4+4*pixels,STORAGE|COPY_SRC)
  ]
  const staging = buffer(Math.max(points.byteLength,4+4*pixels),MAP_READ|COPY_DST)
  const queue = device.queue
  queue.writeBuffer(bindings[1],0,points)
  queue.writeBuffer(bindings[6],0,photos)
  const module = device.createShaderModule({code:kernels})
  async function pass(entryPoint,indices) {
    const pipeline = await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint}})
    const group = device.createBindGroup({
      layout:pipeline.getBindGroupLayout(0),
      entries:indices.map(binding => ({binding,resource:{buffer:bindings[binding]}}))
    })
    return (encoder,x,y=1) => {
      encoder.setPipeline(pipeline)
      encoder.setBindGroup(0,group)
      encoder.dispatchWorkgroups(x,y)
    }
  }
  const [project,integrate,update] = await Promise.all([
    pass('project',[0,1,2,3,7]), pass('integrate',[0,2,3,4,6,7]), pass('update',[0,1,2,4,5])
  ])
  const uniform = new Float32Array(24)
  const dimensions = new Uint32Array(uniform.buffer,64,4)

  function step({w,h,offset,matrix},iteration=0,total=1) {
    uniform.set(matrix)
    dimensions.set([w,h,offset,count])
    const t = iteration/total
    const rate = .12+.88*(.5+.5*Math.cos(Math.PI*t))
    const correction = iteration ? Math.sqrt(1-.99**iteration)/(1-.9**iteration) : 0
    uniform.set([rate,Math.min(1,t*5),correction,iteration],20)
    queue.writeBuffer(bindings[0],0,uniform)
    const encoder = device.createCommandEncoder()
    encoder.clearBuffer(bindings[3],0,4*tiles)
    if (iteration) encoder.clearBuffer(bindings[4])
    const compute = encoder.beginComputePass()
    project(compute,Math.ceil(count/128))
    integrate(compute,Math.ceil(w/side),Math.ceil(h/side))
    if (iteration) update(compute,Math.ceil(count/128))
    compute.end()
    queue.submit([encoder.finish()])
  }

  async function read(index,size) {
    const encoder = device.createCommandEncoder()
    encoder.copyBufferToBuffer(bindings[index],0,staging,0,size)
    queue.submit([encoder.finish()])
    await staging.mapAsync(GPUMapMode.READ,0,size)
    try {
      const bytes = staging.getMappedRange(0,size)
      if (index===7 && new Uint32Array(bytes,0,1)[0]) throw Error('density')
      return bytes.slice(index===7 ? 4 : 0)
    } finally {
      staging.unmap()
    }
  }

  return {
    step,
    seed: values => queue.writeBuffer(bindings[1],0,values),
    fence: () => read(7,4),
    preview(view) {
      step(view)
      return read(7,4+4*view.w*view.h)
    },
    async result() {
      return new Float32Array(await read(1,points.byteLength))
    }
  }
}
