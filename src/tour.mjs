import { fillIcons, fullScreen, setIcon } from './icons.mjs'
import { checkSize, defaultView, linkHere, readTour, serialize, withoutStop } from './core/tour.mjs'
import { panorama } from './tour-view.mjs'

const $ = id => document.getElementById(id)
const all = selector => [...document.querySelectorAll(selector)]
const source = $('tour-data')
const seed = JSON.parse(source.textContent)
source.textContent = ''
// Capture only the blank player, before the first photo or edit reaches the DOM.
const template = '<!DOCTYPE html>\n' + document.documentElement.outerHTML
const viewer = !seed.example
const language = new URLSearchParams(location.search).get('lang') || seed.lang
let english = language==='en'
let tour = seed, current = tour.stops[0], app, animation = false, importing = false
let ticket = 0, timeout, history = [], waiting = false
const tr = (zh,en) => english?en:zh
const labels = [...all('[data-en]')].map(el=>[el,el.textContent])
const nameOf = item => item.en && english ? item.en : item.title
const index = () => tour.stops.indexOf(current)
const selected = (el,on) => el.setAttribute('aria-pressed',String(on))
const num = n => String(n).padStart(2,'0')
const find = id => tour.stops.find(item=>item.id===id)
const editorOpen = () => !$('panel').hidden

function button(text, label, run, glyph) {
  const el = document.createElement('button')
  el.type='button'
  el.title=label
  el.setAttribute('aria-label',label)
  if (glyph) {
    const icon=document.createElement('span')
    setIcon(icon,glyph)
    el.append(icon)
  }
  if (text) {
    const span=document.createElement('span')
    span.textContent=text
    el.append(span)
  } else el.className='square'
  el.onclick=run
  return el
}

function toast(text, duration=3700) {
  clearTimeout(timeout)
  $('toast').textContent=text
  $('toast').hidden=false
  if (duration) timeout=setTimeout(()=>$('toast').hidden=true,duration)
}
function save(blob, filename) {
  if (!blob) throw Error('Nothing to save')
  const url=URL.createObjectURL(blob)
  const a=document.createElement('a')
  a.href=url
  a.download=filename
  a.click()
  setTimeout(()=>URL.revokeObjectURL(url),30000)
}
function spin(on) {
  animation=on
  selected($('auto'),on)
  app?.spin(on)
}
function reset() {
  if (!current) return
  spin(false)
  app.set(current.view)
}
function updateLanguage() {
  document.documentElement.lang=tr('zh-CN','en')
  for (const [el,zh] of labels) el.textContent=tr(zh,el.dataset.en)
  for (const el of all('[data-label]')) {
    el.title=tr(...el.dataset.label.split('|'))
    el.setAttribute('aria-label',el.title)
  }
  $('language').textContent=tr('EN','中文')
  $('language').title=tr('Switch to English','切换到中文')
  $('places').setAttribute('aria-label',tr('切换地点','Stops'))
  $('space').setAttribute('aria-label',tr('全景漫游','Panorama tour'))
  $('sphere').setAttribute('aria-label',tr('拖动环顾，滚轮缩放','Drag to look around, scroll to zoom'))
}

let marks=[]
function markLinks() {
  $('targets').replaceChildren()
  marks=[]
  const destination=Number($('destination').value)
  $('reticle').hidden=!editorOpen()||!destination
  for (const link of current?.links||[]) {
    const item=find(link.target)
    if (editorOpen()&&destination===item.id) continue
    const title=nameOf(item)
    const el=button(title,tr('前往 ','Go to ')+title,()=>openStop(item),'up')
    el.hidden=true
    $('targets').append(el)
    marks.push({link,el})
  }
  app.refresh()
}
function projectLinks(project) {
  const w=$('space').clientWidth, h=$('space').clientHeight
  const occupied=[]
  for (const {link,el} of marks) {
    const point=project(link)
    el.hidden=!point||point.x<19||point.x>w-19||point.y<22||point.y>h-22
    if (el.hidden) continue
    const {x,y}=point
    const width=el.offsetWidth
    const over=x+width-18>w-4
    const left=over?x+18-width:x-18
    el.hidden=occupied.some(r=>Math.abs(r.y-y)<40&&left<r.right+4&&left+width+4>r.left)
    if (el.hidden) continue
    occupied.push({y,left,right:left+width})
    el.classList.toggle('over',over)
    el.style.left=x+'px'
    el.style.top=y+'px'
  }
}
function updatePanel() {
  $('tourName').value=nameOf(tour)
  $('undo').disabled=!history.length||importing
  $('sampleNotice').hidden=!tour.example
  $('selection').hidden=!current
  $('export').disabled=!current||waiting||importing
  $('list').replaceChildren()
  for (const [i,item] of tour.stops.entries()) {
    const entry=button(nameOf(item),nameOf(item),()=>openStop(item))
    const counter=document.createElement('small')
    counter.textContent=num(i+1)
    entry.prepend(counter)
    selected(entry,item===current)
    $('list').append(entry)
  }
  if (!current) return
  $('stopName').value=nameOf(current)
  $('earlier').disabled=!index()
  $('later').disabled=index()===tour.stops.length-1
  $('links').replaceChildren()
  for (const link of current.links) {
    const target=find(link.target)
    const row=document.createElement('div')
    row.className='row'
    row.append(
      button(nameOf(target),tr('前往 ','Go to ')+nameOf(target),()=>openStop(target),'right'),
      button('',tr('移除跳转点 ','Remove link to ')+nameOf(target),()=>{
        changeStop({...current,links:current.links.filter(x=>x!==link)})
      },'remove')
    )
    $('links').append(row)
  }
  $('solo').hidden=tour.stops.length>1
  $('addLink').hidden=tour.stops.length<=1
  const menu=$('destination')
  menu.replaceChildren(new Option(tr('选择地点','Choose a stop'),''))
  for (const item of tour.stops) if (item!==current) menu.add(new Option(nameOf(item),String(item.id)))
  $('place').disabled=true
}
function update() {
  document.title=nameOf(tour)+' · Spinloom'
  $('title').textContent=nameOf(tour)
  $('title').title=nameOf(tour)
  $('blank').hidden=!!current
  document.querySelector('footer').hidden=!current
  $('name').textContent=current?nameOf(current):''
  $('number').textContent=num(index()+1)+' / '+num(tour.stops.length)
  $('sample').hidden=viewer||!tour.example
  const multiple=tour.stops.length>1
  for (const el of [$('prev'),$('next'),$('places'),$('tools').querySelector('i')]) el.hidden=!multiple
  $('places').replaceChildren()
  for (const item of tour.stops) {
    const tab=button(nameOf(item),nameOf(item),()=>openStop(item))
    selected(tab,item===current)
    $('places').append(tab)
  }
  if (!viewer) updatePanel()
  markLinks()
  for (const list of [$('places'),$('list')]) {
    const active=list.querySelector('[aria-pressed=true]')
    if (!active||!list.clientWidth) continue
    if (list.id==='places') list.scrollLeft=active.offsetLeft-list.offsetLeft+(active.offsetWidth-list.clientWidth)/2
    else list.scrollTop=active.offsetTop-list.offsetTop+(active.offsetHeight-list.clientHeight)/2
  }
}
function edit(on) {
  if (viewer) return
  spin(false)
  $('panel').hidden=!on
  $('desk').toggleAttribute('data-edit',on)
  $('edit').hidden=on
  $('import').hidden=on
  update()
}

async function openStop(item) {
  if (!item||importing) return false
  const id=++ticket
  spin(false)
  waiting=true
  $('panel').inert=true
  $('loading').hidden=false
  $('export').disabled=true
  try {
    if (!await app.open(item)||id!==ticket) return false
    current=item
    update()
    return true
  } catch {
    if (id===ticket) toast(tr('无法载入此全景。请检查图片。','This panorama could not be loaded.'),7000)
    return false
  } finally {
    if (id===ticket) {
      waiting=false
      $('panel').inert=false
      $('loading').hidden=true
      $('export').disabled=!current||importing
    }
  }
}

function remember() {
  history.push({tour,id:current?.id})
  if (history.length>12) history.shift()
}
function changeStop(next) {
  remember()
  tour={...tour,stops:tour.stops.map(item=>item===current?next:item)}
  current=next
  update()
}
function move(step) {
  const a=index(), b=a+step
  if (!tour.stops[b]) return
  const items=tour.stops.slice()
  ;[items[a],items[b]]=[items[b],items[a]]
  remember()
  tour={...tour,stops:items}
  update()
}
function undo() {
  if (!history.length||importing) return
  const prior=history.pop()
  tour=prior.tour
  const stop=find(prior.id)
  if (stop) openStop(stop)
  else { current=null; app.clear(); update() }
}
function remove() {
  if (!current||waiting) return
  const at=index(), stops=withoutStop(tour.stops,current.id)
  remember()
  tour={...tour,stops}
  if (stops.length) openStop(stops[Math.min(at,stops.length-1)])
  else { current=null; app.clear(); update() }
  toast(tr('已移除地点，可撤销。','Stop removed. Undo to restore.'))
}
function navigate(n) {
  if (current && tour.stops.length>1) openStop(tour.stops[(index()+n+tour.stops.length)%tour.stops.length])
}

const reason = code => ({
  ratio:tr('请使用宽高比为 2∶1 的全景图。','Use a 2 × 1 equirectangular panorama.'),
  large:tr('全景图不能超过 8192 × 4096。','The maximum size is 8192 × 4096.'),
  format:tr('请选择 JPEG、PNG 或 WebP 全景图。','Choose JPEG, PNG or WebP panoramas.'),
  project:tr('请单独选择一个由 Spinloom 导出的全景网页。','Select a single exported Spinloom tour page.'),
  decode:tr('无法解码图片，请检查文件。','Could not decode the image. Check the file.')
})[code]

function dimension(width,height) {
  const code=checkSize(width,height)
  if (code) throw Error(reason(code))
}
async function fromPhoto(file) {
  if (!['image/jpeg','image/png','image/webp'].includes(file.type)) throw Error(reason('format'))
  const image=await createImageBitmap(file)
  try {
    dimension(image.width,image.height)
    const c=document.createElement('canvas')
    c.width=image.width
    c.height=image.height
    const ctx=c.getContext('2d',{alpha:false})
    ctx.drawImage(image,0,0)
    // Encode pixels only. File names and camera metadata stay out of the tour.
    const jpeg=c.toDataURL('image/jpeg',.93)
    c.width=c.height=1
    if (!jpeg.startsWith('data:image/jpeg;base64,/9j/')) throw Error(reason('decode'))
    return jpeg
  } finally { image.close() }
}
async function readPage(file) {
  try {
    const saved=readTour(await file.text())
    for (const item of saved.stops) {
      const image=new Image()
      image.src=item.image
      await image.decode()
      dimension(image.naturalWidth,image.naturalHeight)
      image.src=''
    }
    return saved
  } catch {throw Error(reason('project'))}
}
async function load(files) {
  if (!files.length||importing||viewer||waiting) return
  const pages=files.filter(f=>f.name.toLowerCase().endsWith('.html'))
  if (pages.length&&files.length!==1) return toast(reason('project'))
  importing=true
  spin(false)
  $('panel').inert=true
  $('space').inert=true
  let next,first
  try {
    if (pages.length) {
      toast(tr('正在读取漫游…','Opening tour…'),0)
      next=await readPage(pages[0])
      first=next.stops[0]
    } else {
      const blank=tour.example||!tour.stops.length
      const stops=blank?[]:tour.stops.slice()
      let id=1+stops.reduce((n,s)=>Math.max(n,s.id),0)
      for (const [i,f] of files.entries()) {
        toast(tr('正在导入 ','Importing ')+(i+1)+' / '+files.length,0)
        const image=await fromPhoto(f)
        const item={id,title:tr('地点 ','Stop ')+id,image,view:defaultView(),links:[]}
        stops.push(item)
        first??=item
        id++
      }
      next=blank ? {title:tr('我的全景漫游','My tour'),stops} : {...tour,stops}
    }
    // Do not replace the current tour until every image and the opening
    // texture can be read. One failed file leaves the whole project intact.
    if (!await app.open(first)) throw Error(reason('decode'))
    remember()
    tour=next
    current=first
    edit(true)
    $('toast').hidden=true
    if (app.maxSize<8192) toast(tr('此设备会缩小超出纹理上限的图像预览。','Very large previews are scaled to this device’s texture limit.'))
  } catch (e) {
    const reasons=['ratio','large','format','project','decode'].map(reason)
    toast(reasons.includes(e.message)?e.message:reason('decode'),6500)
  } finally {
    importing=false
    $('panel').inert=false
    $('space').inert=false
    updatePanel()
  }
}

function exportPage() {
  if (!current||waiting||importing) return
  const stops=tour.stops.map(item=>({
    id:item.id,title:nameOf(item),image:item.image,view:item.view,links:item.links
  }))
  const payload=serialize({format:'spinloom-tour/1',title:nameOf(tour),lang:tr('zh','en'),stops})
  const html=template.replace('id="tour-data"></script>',()=>'id="tour-data">'+payload+'</script>')
  if (html===template) return toast(tr('导出失败，请重新打开编辑器。','Export failed. Please reopen the editor.'))
  save(new Blob([html],{type:'text/html;charset=utf-8'}),'Spinloom-tour.html')
  toast(tr('已生成离线网页。','Your offline page is ready.'))
}

function author() {
  const files=$('files')
  for (const id of ['import','open','add']) $(id).onclick=()=>files.click()
  files.onchange=()=>{const selected=[...files.files];files.value='';load(selected)}
  const fileDrag=e=>e.dataTransfer?.types.includes('Files')
  window.addEventListener('dragover',e=>{
    if (!fileDrag(e)) return
    e.preventDefault()
    $('drop').hidden=false
  })
  window.addEventListener('dragleave',e=>{if (!e.relatedTarget) $('drop').hidden=true})
  window.addEventListener('drop',e=>{
    if (!fileDrag(e)) return
    e.preventDefault()
    $('drop').hidden=true
    load([...e.dataTransfer.files])
  })
  $('edit').onclick=()=>edit(true)
  $('close').onclick=()=>edit(false)
  $('undo').onclick=undo
  $('remove').onclick=remove
  $('earlier').onclick=()=>move(-1)
  $('later').onclick=()=>move(1)
  $('export').onclick=exportPage
  $('tourName').onchange=e=>{
    const name=e.target.value.trim()
    if (!name||name===nameOf(tour)) {
      e.target.value=nameOf(tour)
      return
    }
    remember()
    tour={...tour,title:name,en:undefined}
    e.target.value=name
    $('title').title=$('title').textContent=name
    $('undo').disabled=false
    document.title=name+' · Spinloom'
  }
  $('stopName').onchange=e=>{
    const name=e.target.value.trim()
    if (!name||name===nameOf(current)) {
      e.target.value=nameOf(current)
      return
    }
    remember()
    const at=index()
    const id=current.id
    current={...current,title:name,en:undefined}
    tour={...tour,stops:tour.stops.map((item,i)=>i===at?current:item)}
    e.target.value=name
    $('name').textContent=name
    $('undo').disabled=false
    for (const el of all('#list [aria-pressed=true],#places [aria-pressed=true]')) {
      el.title=name
      el.setAttribute('aria-label',name)
      el.querySelector('span').textContent=name
      el.onclick=()=>openStop(find(id))
    }
  }
  $('remember').onclick=()=>{
    spin(false)
    changeStop({...current,view:app.pose})
    toast(tr('已保存该站的初始视角。','Starting view saved.'))
  }
  $('destination').onchange=()=>{
    spin(false)
    $('place').disabled=!$('destination').value
    markLinks()
  }
  $('place').onclick=()=>{
    const target=Number($('destination').value)
    if (!target) return
    changeStop(linkHere(current,target,app.pose))
    toast(tr('已设置跳转点。','Link placed.'))
  }
}
function fail(){
  $('problem').hidden=false
  $('problem').querySelector('p').textContent=tr('无法显示全景。请开启 WebGL 2 并重试。','Cannot show panoramas. Enable WebGL 2 and try again.')
}
function controls() {
  $('language').onclick=()=>{
    english=!english
    updateLanguage()
    update()
  }
  $('prev').onclick=()=>navigate(-1)
  $('next').onclick=()=>navigate(1)
  $('full').onclick=async()=>{
    try{
      if (!document.fullscreenEnabled) throw Error()
      await fullScreen($('desk'))
    }catch{toast(tr('浏览器不支持全屏或拒绝了请求。','Fullscreen not available.'))}
  }
  document.addEventListener('fullscreenchange',()=>setIcon($('full'),document.fullscreenElement?'exit':'fit'))
  $('picture').onclick=async()=>{
    try { save(await app.capture(),'Spinloom-view.png') }
    catch { toast(tr('无法保存画面。','Could not save picture.')) }
  }
  $('home').onclick=reset
  $('auto').onclick=()=>spin(!animation)
  $('plus').onclick=()=>{spin(false);app.zoom(.86)}
  $('minus').onclick=()=>{spin(false);app.zoom(1/.86)}
  $('help').onclick=()=>{spin(false);$('guide').showModal()}
  $('dismiss').onclick=()=>$('guide').close()
  $('guide').onclose=()=>app.refresh()
  $('sphere').ondblclick=reset
  window.addEventListener('keydown',e=>{
    if (importing||e.ctrlKey||e.metaKey||e.altKey||$('guide').open||e.target.matches('input,textarea,select')) return
    if (e.key==='Escape'&&editorOpen()) edit(false)
    if (!current) return
    const k=e.key
    if (k==='Home') reset()
    else if (k==='PageUp') navigate(-1)
    else if (k==='PageDown') navigate(1)
    else if (k==='+'||k==='=') $('plus').click()
    else if (k==='-') $('minus').click()
    else if (k.startsWith('Arrow')) {
      spin(false)
      app.look(.082*((k==='ArrowRight')-(k==='ArrowLeft')),.07*((k==='ArrowUp')-(k==='ArrowDown')))
    } else return
    e.preventDefault()
  })
}

async function boot(){
  fillIcons()
  updateLanguage()
  $('retry').onclick=()=>location.reload()
  if (viewer) {
    for (const id of ['import','edit','authorHelp']) $(id).hidden=true
  } else author()
  app=panorama($('sphere'),projectLinks,()=>spin(false),fail)
  controls()
  if (!await openStop(current)) fail()
}
boot().catch(fail)
