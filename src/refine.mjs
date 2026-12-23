import { $, tr } from './labels.mjs'
import { trainingPlan } from './core/refine.mjs'
import { decodeScene } from './core/splat.mjs'
import { save } from './media.mjs'

function display(canvas,w,h,pixels,straight=false) {
  canvas.width = w
  canvas.height = h
  const image = new ImageData(w,h)
  image.data.set(pixels)
  // The GPU returns premultiplied RGBA. Canvas expects straight colours.
  if (!straight) {
    const rgba = image.data
    for (let j=0; j<rgba.length; j+=4) {
      if (!rgba[j+3] || rgba[j+3]===255) continue
      const factor = 255/rgba[j+3]
      for (let k=0; k<3; k++) rgba[j+k] *= factor
    }
  }
  canvas.getContext('2d').putImageData(image,0,0)
}

function message(reason) {
  if (reason==='adapter') return tr(
    '无法启用 WebGPU。请检查浏览器硬件加速和页面权限，或在导出菜单里直接保存运镜工程。',
    'WebGPU is unavailable. Check hardware acceleration and site permissions, or export a Splat Cinema project directly.')
  if (reason==='density') return tr(
    '局部高斯点太密。请试用快速模式，或裁掉照片中过多的留白后重建。',
    'Too many splats overlap. Try Quick mode or crop excess space around the subject and rebuild.')
  if (reason==='interrupted') return tr(
    '显卡已中断。请关闭其他图形程序再试。','GPU disconnected. Close other graphics applications and retry.')
  if (reason==='cancel') return tr('训练已取消，原有结果保留。','Cancelled. Previous results are intact.')
  if (reason==='save') return tr('保存失败，请释放内存后重试。','Could not save. Free some memory and retry.')
  return tr('精修未完成。请尝试快速模式，或更新浏览器后重试。原网格已保留。',
            'Training failed. Try Quick mode or update the browser. The original mesh is intact.')
}

export function openRefinement(model, frames, options, index, orbitPage) {
  const dialog = $('refineDialog')
  const alert = dialog.querySelector('[role=alert]')
  const events = new AbortController()
  const on = (id,run,event='click') => $(id).addEventListener(event,run,{signal:events.signal})
  const fine = () => $('detail').value==='fine'
  let worker, shot = 0, original = false
  const preview = $('previewPhoto')
  const rendered = $('previewSplat')
  const explain = reason => {
    alert.hidden = !reason
    alert.textContent = reason ? message(reason) : ''
  }

  const workload = ({count,total}) => count.toLocaleString('en-US')+tr(' 高斯点 · ',' splats · ')+total+tr(' 步',' steps')
  function budget() {
    $('budget').textContent = workload(trainingPlan(fine(),frames.length))
  }

  function split(show,training=false) {
    for (const id of ['previewSplat','wipeLabels','divider','splitView']) $(id).hidden = !show
    $('wipeLeft').textContent = original ? tr('原图','Photo') : tr('初始采样','Initial')
    $('wipeRight').textContent = training ? tr('训练中','Training') : tr('精修','Refined')
    $('comparePhoto').textContent = original ? tr('对照初始采样','Use initial') : tr('对照原图','Use photo')
  }

  function compare() {
    const {id,w,h,before,after,reference,start,end} = model.refined.shots[shot]
    display(preview,w,h,original ? reference : before,original)
    display(rendered,w,h,after)
    $('shotLabel').textContent = tr('照片 ','Photo ')+(id+1)+' / '+frames.length
    $('errorChange').textContent = start==null ? '–' : start.toFixed(1)+' → '+end.toFixed(1)
    split(true)
  }

  function idle(reason) {
    const trained = !!model.refined
    $('fitProgress').hidden = true
    $('startFit').hidden = false
    $('startFit').disabled = !navigator.gpu
    $('startFit').textContent = trained ? tr('重新训练','Train again') : tr('开始训练','Start training')
    $('startFit').classList.toggle('primary',!trained)
    $('startFit').classList.toggle('outline',trained)
    $('detail').disabled = false
    $('refined').hidden = $('compare').hidden = !trained
    $('fitNote').hidden = $('fitGuide').hidden = trained
    $('trainingMode').textContent = trained ? tr('下次训练','Next run') : tr('训练模式','Training')
    if (trained) {
      $('trainedBudget').textContent = workload(model.refined)
      compare()
    } else {
      const {bitmap,w,h} = frames[index]
      preview.width = w
      preview.height = h
      preview.getContext('2d').drawImage(bitmap,0,0)
      split(false)
    }
    explain(reason || (!navigator.gpu && 'adapter'))
  }

  function finish(reason) {
    worker?.terminate()
    worker = null
    idle(reason)
  }

  function start() {
    if (worker) return
    explain()
    $('detail').disabled = true
    $('fitGuide').hidden = false
    $('trainingMode').textContent = tr('训练模式','Training')
    $('startFit').hidden = $('refined').hidden = $('compare').hidden = $('fitNote').hidden = true
    $('fitProgress').hidden = false
    $('fitStatus').textContent = tr('正在准备训练','Preparing views')
    $('fitMeter').removeAttribute('value')
    $('cancelFit').focus()
    original = false
    split(false)
    const url = URL.createObjectURL(new Blob([REFINE_WORKER],{type:'text/javascript'}))
    try {
      const task = worker = new Worker(url)
      let first
      task.onerror = task.onmessageerror = () => { if (task===worker) finish('compute') }
      task.onmessage = ({data}) => {
        if (task!==worker) return
        if (data.error) return finish(data.error)
        if (data.result) {
          model.refined = data.result
          shot = 0
          finish()
          $('watchFit').focus({preventScroll:true})
          return
        }
        if (data.first) {
          first = data.first
          $('fitMeter').max = data.total
          display(preview,first.w,first.h,first.before)
        } else {
          display(rendered,first.w,first.h,new Uint8ClampedArray(data.pixels))
          split(true,true)
        }
        const step = data.done || 0
        $('fitMeter').value = step
        $('fitStatus').textContent = tr('训练 ','Step ')+step+' / '+$('fitMeter').max
      }
      task.postMessage({frames:frames.map(({bitmap,redo,...f}) => f),
        options,glb:model.glb,index,fine:fine()})
    } catch {
      finish('compute')
    } finally {
      URL.revokeObjectURL(url)
    }
  }

  function publish(watch) {
    try {
      const blob = orbitPage(decodeScene(model.refined.ply,'ply'),'-y')
      if (!watch) return save(blob,'spinloom-trained.html')
      const url = URL.createObjectURL(blob)
      window.open(url,'_blank','noopener')
      setTimeout(() => URL.revokeObjectURL(url),60000)
    } catch {
      explain('save')
    }
  }

  $('photoCount').textContent = frames.length+tr(' 个视角',' views')
  $('detail').value = model.refined?.fine===false ? 'quick' : 'fine'
  $('splitView').value = 38
  const move = () => $('wipe').style.setProperty('--position',$('splitView').value+'%')
  move()
  budget()
  idle()
  on('splitView',move,'input')
  on('detail',budget,'change')
  on('comparePhoto',() => { original = !original; compare() })
  for (const [button,delta] of [['prevShot',-1],['nextShot',1]]) {
    on(button,() => {
      const n = model.refined.shots.length
      shot = (shot+n+delta)%n
      compare()
    })
  }
  on('startFit',start)
  on('cancelFit',() => { finish('cancel'); $('startFit').focus() })
  on('savePly',() => save(new Blob([model.refined.ply]),'spinloom-trained.ply'))
  on('saveRefined',() => publish(false))
  on('watchFit',() => publish(true))
  on('closeRefine',() => dialog.close())
  dialog.addEventListener('close',() => {
    events.abort()
    worker?.terminate()
    worker = null
    preview.width = rendered.width = 1
  },{once:true})
  dialog.showModal()
}
