import { serialize } from './tour.mjs'

function encode64(bytes) {
  const blocks = []
  // Use multiples of three so only the final chunk can have padding.
  for (let i=0; i<bytes.length; i+=24576) {
    blocks.push(btoa(String.fromCharCode(...bytes.subarray(i,i+24576))))
  }
  return blocks.join('')
}

export function cinemaPage(template, scene, state) {
  const {base,sh,kind,frame,terms} = scene
  const payload = serialize({
    format:'spinloom-splat/1',...state,frame,kind,terms,
    base:encode64(base),sh:sh?.length ? encode64(sh) : ''
  })
  const marker = 'id="splat-data"></script>'
  const at = template.indexOf(marker)
  if (at < 0) throw Error('template')
  const cut = at + marker.indexOf('</script>')
  return new Blob([template.slice(0,cut),payload,template.slice(cut)],{type:'text/html;charset=utf-8'})
}
