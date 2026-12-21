import { BufferTarget, CanvasSource, Mp4OutputFormat, Output, WebMOutputFormat, canEncodeVideo } from 'mediabunny'
import { viewAt } from './core/rail.mjs'

const fps = 24
export async function movieFormat(size) {
  const [width,height] = size.split('x').map(Number)
  const bitrate = Math.round(width*height*7)
  if (!globalThis.VideoEncoder || !globalThis.VideoFrame) return null
  for (const codec of ['avc','vp9','vp8']) {
    if (await canEncodeVideo(codec,{width,height,bitrate,frameRate:fps}).catch(() => false)) {
      return {width,height,codec,bitrate,extension:codec==='avc' ? 'mp4' : 'webm'}
    }
  }
  return null
}

export async function renderMovie(canvas,engine,project,format,signal,progress) {
  const {width,height,codec,bitrate,extension} = format
  const {duration,keys,loop,look} = project
  const count = Math.round(fps*duration)
  const target = new BufferTarget()
  const output = new Output({
    format:extension === 'mp4' ? new Mp4OutputFormat({fastStart:'in-memory'}) : new WebMOutputFormat(),
    target
  })
  const track = new CanvasSource(canvas,{codec,bitrate,keyFrameInterval:2})
  output.addVideoTrack(track,{frameRate:fps})
  try {
    await output.start()
    for (let i = 0; i < count; i++) {
      signal.throwIfAborted()
      // The loop returns to frame zero at the next tick. An open path instead
      // includes the final key in the very last encoded frame.
      const t = i/(loop ? count : count-1)
      await engine.draw(viewAt(keys,t,loop),look,width,height)
      signal.throwIfAborted()
      await track.add(i/fps,1/fps)
      progress(i+1,count)
      if (i%6 === 0) await new Promise(resolve => setTimeout(resolve,0))
    }
    await output.finalize()
    signal.throwIfAborted()
    if (!target.buffer?.byteLength) throw Error('encode')
    return new Blob([target.buffer],{type:'video/'+extension})
  } finally {
    if (output.state === 'started') await output.cancel()
  }
}
