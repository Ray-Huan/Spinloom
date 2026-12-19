export const limit = (value, min, max) => Math.max(min, Math.min(max, value))
export const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle))
export const defaultView = () => ({ yaw:0, pitch:0, fov:64 })
export const extent = { pitch:1.55, minFov:28, maxFov:94 }

export function checkSize(width, height) {
  if (!height || Math.abs(width / height - 2) > .01) return 'ratio'
  if (width > 8192 || height > 4096) return 'large'
  return ''
}

// Positive yaw looks right, positive pitch looks up. The camera is at the
// centre of a unit sphere, so links stay locked to rays through the image.
export function project(direction, view, width, height) {
  const azimuth = direction.yaw - view.yaw
  const h = Math.cos(direction.pitch)
  const up = Math.sin(direction.pitch)
  const forward = Math.cos(azimuth) * h
  const depth = forward * Math.cos(view.pitch) + up * Math.sin(view.pitch)
  if (depth <= 0) return null
  const factor = height / (2 * depth * Math.tan(view.fov * Math.PI / 360))
  const x = width / 2 + Math.sin(azimuth) * h * factor
  const y = height / 2 - (up * Math.cos(view.pitch) - forward * Math.sin(view.pitch)) * factor
  return x > 0 && x < width && y > 0 && y < height ? {x, y} : null
}

export function linkHere(stop, target, view) {
  if (target === stop.id) throw Error('Choose another stop')
  const links = stop.links.filter(link => link.target !== target)
  links.push({target, yaw:wrap(view.yaw), pitch:view.pitch})
  return {...stop, links}
}

export function withoutStop(stops, id) {
  return stops.filter(item => item.id !== id).map(item => ({
    ...item, links:item.links.filter(link => link.target !== id)
  }))
}

export function serialize(document) {
  // Never let user text end the inert script element, even inside a label.
  return JSON.stringify(document).replaceAll('<','\\u003c').replaceAll('>','\\u003e').replaceAll('&','\\u0026')
}

export function validateTour(tour) {
  const finite = (n, low, high) => Number.isFinite(n) && n >= low && n <= high
  const label = (name, n) => typeof name === 'string' && name.trim().length && name.length <= n
  const validAngles = v => v && finite(v.yaw,-Math.PI,Math.PI) && finite(v.pitch,-extent.pitch,extent.pitch)
  if (tour?.format !== 'spinloom-tour/1' || !Array.isArray(tour.stops) || !tour.stops.length ||
      !label(tour.title,80) || !['zh','en'].includes(tour.lang)) throw Error('Invalid tour')
  const ids = new Set(tour.stops.map(s => s.id))
  if (tour.stops.length !== ids.size) throw Error('Duplicate stop')
  return {format:tour.format,title:tour.title,lang:tour.lang,stops:tour.stops.map(s => {
    const {yaw,pitch,fov} = s.view
    if (!Number.isSafeInteger(s.id) || s.id < 1 || !label(s.title,48) || !validAngles(s.view) ||
        !finite(fov,extent.minFov,extent.maxFov) || !Array.isArray(s.links) ||
        typeof s.image !== 'string' || !s.image.startsWith('data:image/jpeg;base64,/9j/') ||
        /[^a-zA-Z0-9+/=]/.test(s.image.slice(23))) throw Error('Invalid stop')
    const used = new Set()
    const links = s.links.map(link => {
      if (!validAngles(link) || !ids.has(link.target) || link.target===s.id || used.has(link.target)) {
        throw Error('Invalid destination')
      }
      used.add(link.target)
      return {target:link.target,yaw:link.yaw,pitch:link.pitch}
    })
    return {id:s.id,title:s.title,image:s.image,view:{yaw,pitch,fov},links}
  })}
}

export function readTour(text) {
  // Read the payload as text. Do not open or execute uploaded HTML.
  const tag = '<script type="application/json" id="tour-data">'
  const start = text.indexOf(tag)
  const end = text.indexOf('</script>',start+tag.length)
  if (start < 0 || end < 0) throw Error('Unknown format')
  return validateTour(JSON.parse(text.slice(start+tag.length,end)))
}
