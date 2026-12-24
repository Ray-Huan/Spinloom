import { build } from 'esbuild'
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { serialize } from '../src/core/tour.mjs'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const read = path => readFile(path, 'utf8')
async function bundle(entry, define = {}) {
  const result = await build({
    entryPoints: ['src/' + entry], write: false, bundle: true, format:'iife', minify:true,
    // Escape line breaks in bundled GLSL without changing the shader source.
    supported:['campus.mjs','tour.mjs','splat.mjs'].includes(entry) ? {'template-literal':false} : {},
    charset:'utf8', legalComments:'none', target:['chrome99','firefox105','safari16.4'], define
  })
  return result.outputFiles[0].text.trim()
}
async function html(name, define) {
  const css = await bundle('shared.css') + await bundle(name + '.css')
  const script = await bundle(name + '.mjs', define)
  return (await read('src/' + name + '.html'))
    .replace('/* STYLES */', () => css)
    .replace('/* SCRIPT */', () => script.replaceAll(/<\/script/gi, '<\\/script'))
}
const player = await html('player')
await mkdir('out', {recursive:true})
await writeFile('out/player.html', player)
console.log('Player ' + Buffer.byteLength(player) + ' bytes')
if (process.argv.includes('--player')) process.exit(0)
const worker = await bundle('worker.mjs')
const samples = []
for (const name of (await readdir('fixtures/camera')).filter(n => n.endsWith('.webp')).sort()) {
  samples.push('data:image/webp;base64,' + (await readFile('fixtures/camera/' + name)).toString('base64'))
}
if (samples.length !== 24) throw Error('Expected the 24 camera views')
await mkdir('docs', {recursive:true})
const license = await read('node_modules/three/LICENSE')
const scene = (await html('campus')).replace('<head>', () => '<head>\n<!--\n' + license + '\n-->')
await writeFile('out/scene.html', scene)
console.log('Scene template ' + Buffer.byteLength(scene) + ' bytes')

// Embed only these three original renders. Do not enumerate user folders.
const gallery = {
  example:true, lang:'zh', title:'潮汐展馆', en:'Tide Gallery',
  stops:[
    {id:1, image:'pool', title:'水庭', en:'Court', view:{yaw:0,pitch:.041,fov:64},
      links:[{target:2,yaw:-.49,pitch:-.07},{target:3,yaw:.63,pitch:-.08}]},
    {id:2, image:'window', title:'圆窗', en:'Oculus', view:{yaw:0,pitch:.191,fov:67},
      links:[{target:1,yaw:2.47,pitch:-.09},{target:3,yaw:1.59,pitch:-.08}]},
    {id:3, image:'deck', title:'露台', en:'Terrace', view:{yaw:0,pitch:.046,fov:62},
      links:[{target:1,yaw:-3.03,pitch:-.08},{target:2,yaw:-2.17,pitch:-.08}]}
  ]
}
for (const stop of gallery.stops) {
  const bytes = await readFile('fixtures/tour/' + stop.image + '.jpg')
  stop.image = 'data:image/jpeg;base64,' + bytes.toString('base64')
}
const tour = (await html('tour'))
  .replace('<head>', () => '<head>\n<!--\n' + license + '\n-->')
  .replace('/* PANORAMAS */', () => serialize(gallery))
await writeFile('docs/tour.html', tour)
console.log('Panorama editor ' + Buffer.byteLength(tour) + ' bytes')

const splatWorker = await bundle('splat-worker.mjs')
const headland = await readFile('fixtures/headland.splat')
const headlandProject = {
  format:'spinloom-splat/1', lang:'zh', kind:'splat', terms:0,
  frame:{center:[0,4.75,0],radius:7.6}, base:headland.toString('base64'),
  project:{
    title:'余晖海岬', en:'Cape Ember', example:true, duration:14, loop:false,
    look:{up:'y',sky:2,tide:-4.75/7.6,ev:0,radius:1,points:false,aperture:0},
    keys:[
      {az:-.183,el:.118,d:3.58,fov:42,target:[0,0,0]},
      {az:.09,el:.18,d:2.72,fov:42,target:[-.015,.13,0]},
      {az:.46,el:.076,d:1.44,fov:38,target:[-.18,.58,-.04]},
      {az:.92,el:.165,d:1.9,fov:40,target:[-.09,.39,-.03]},
      {az:1.32,el:.29,d:3.58,fov:41,target:[0,0,0]}
    ]
  }
}
const movieLicense = await read('node_modules/mediabunny/LICENSE')
const moviePackage = JSON.parse(await read('node_modules/mediabunny/package.json'))
const notice = `Mediabunny ${moviePackage.version} · Copyright (c) 2026-present, Vanilagy and contributors
Source: https://registry.npmjs.org/mediabunny/-/mediabunny-${moviePackage.version}.tgz
${movieLicense}`
const cinemaTemplate = (await html('splat',{SPLAT_WORKER:JSON.stringify(splatWorker)}))
  .replace('<head>', () => '<head>\n<!--\n'+notice+'\n-->')
// Both examples open local scans. Keep their importer in sync without retraining S / 01.
const cameraProject = JSON.parse(await read('fixtures/camera/s-01.json'))
for (const [name, project] of [['splat',headlandProject],['camera',cameraProject]]) {
  const page = cinemaTemplate.replace('/* SPLATS */', () => serialize(project))
  await writeFile('docs/'+name+'.html',page)
  console.log(name+'.html '+Buffer.byteLength(page)+' bytes')
}

const app = await html('studio', {
  REFINE_WORKER:JSON.stringify(await bundle('refine-worker.mjs')),
  SPLAT_TEMPLATE:JSON.stringify(cinemaTemplate.replace('/* SPLATS */','')),
  PLAYER_TEMPLATE:JSON.stringify(player),
  WORKER_SOURCE:JSON.stringify(worker),
  SAMPLE:JSON.stringify(samples)
})
await writeFile('docs/index.html', app)
console.log('Studio ' + Buffer.byteLength(app) + ' bytes')
