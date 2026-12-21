const glyphs = {
  iris: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM14 8.54l-5.23-6.0M10 8.54 2.23 9.94M8 12l-2.6 7.52M10 15.46l5.2 6M14 15.46l7.77-1.4M16 12l2.6-7.5M16 12l-2 3.46h-4L8 12l2-3.46h4Z',
  walk: 'M14 5a1.55 1.55 0 1 1 0-3.1A1.55 1.55 0 0 1 14 5ZM5 12l2-3 5-2 3 5 4 1m-7-6-2 8 4 2 2 5M10 15l-1 3-4 3',
  up: 'M5 15l7-7 7 7',
  logo: 'M12 2 22 7.5 12 13 2 7.5 12 2ZM2 12 12 17.5 22 12M2 16.5 12 22 22 16.5',
  book: 'M12 6C9 4 5 4 2 5v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1ZM12 6v14',
  moon: 'M20.5 13A9 9 0 0 1 11 3.5 9 9 0 1 0 20.5 13Z',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  export: 'M4 15v4c0 1 .9 2 2 2h12c1.1 0 2-1 2-2v-4M12 3v12m-5-5 5 5 5-5',
  upload: 'M3 15v4c0 1 .9 2 2 2h14c1.1 0 2-1 2-2v-4M12 16V3m-5 5 5-5 5 5',
  photo: 'M4 4h16q1 0 1 1v14q0 1-1 1H4q-1 0-1-1V5q0-1 1-1ZM4 17l5-5 4 4 3-3 5 5M17 9a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Z',
  spin: 'M12 7c5.5 0 10 2.1 10 5s-4.5 5-10 5S2 14.9 2 12c0-2 2-3.7 5-4.5M9 14l3 3-3 3',
  box: 'M12 2 21 7v10l-9 5-9-5V7l9-5ZM3 7l9 5 9-5m-9 5v10',
  mask: 'M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3M3 16v3q0 2 2 2h3m8 0h3q2 0 2-2v-3M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0Z',
  close: 'M5 5l14 14M5 19 19 5',
  play: 'M7 4l13 8-13 8V4Z',
  pause: 'M7 4h2v16H7V4Zm8 0h2v16h-2V4Z',
  left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7', down: 'M5 9l7 7 7-7',
  redo: 'M20 10V4m0 6h-6m6 0a8 8 0 1 0-1 7',
  reset: 'M4 10V4m0 6h6m-6 0a8 8 0 1 1 1 7',
  eraser: 'm3 12 9-9q1-1 2 0l7 7q1 1 0 2l-9 9H8l-5-5q-2-2 0-4ZM8 7l9 9M12 21h9',
  brush: 'M9 14 18 3a2 2 0 0 1 3 3l-11 9M3 21c2-2 0-3 2-6a3.5 3.5 0 1 1 5 5c-1.5 1-4 1-7 1Z',
  dropper: 'm11 5 8 8M13 7l4-4a3 3 0 0 1 4 4l-4 4m-5-3-8 8v2l-1 3 3-1h2l8-8',
  add: 'M5 12h14M12 5v14', minus: 'M5 12h14',
  fit: 'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6',
  exit: 'M9 3v6H3m12-6v6h6M3 15h6v6m6 0v-6h6',
  remove: 'M3 6h18M9 6V3h6v3m3 0-1 15H7L6 6m4 4v7m4-7v7',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3m-4 4v3',
  sliders: 'M3 7h6m4 0h8M3 17h10m4 0h4M13 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm4 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  check: 'M4 12l5 5L20 6',
  code: 'm7 6-5 6 5 6M17 6l5 6-5 6M14 3l-4 18',
  grid: 'M3 3h18v18H3ZM3 9h18m-18 6h18M9 3v18m6-18v18',
  rotate: 'M20 9V3m0 6h-6m6 0a8 8 0 0 0-15-2M4 15v6m0-6h6m-6 0a8 8 0 0 0 15 2',
  pointer: 'M8 11V4a1.5 1.5 0 0 1 3 0v7-3a1.5 1.5 0 0 1 3 0v3-2a1.5 1.5 0 0 1 3 0v3-1a1.5 1.5 0 0 1 3 0v5c0 2-2 5-4 5h-4c-3 0-6-4-9-8-1-2 1-3 2-2l3 2Z'
}

export function setIcon(element, key) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', glyphs[key])
  if (key === 'play' || key === 'pause') path.setAttribute('fill', 'currentColor')
  svg.append(path)
  element.replaceChildren(svg)
}

export function fillIcons() {
  document.querySelectorAll('[data-icon]').forEach(el => setIcon(el, el.dataset.icon))
}

export function fullScreen(target) {
  if (document.fullscreenElement) return document.exitFullscreen()
  if (target.requestFullscreen) return target.requestFullscreen()
  target.classList.toggle('maximized')
  return Promise.resolve()
}
