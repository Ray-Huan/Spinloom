import { decodeScene, depthSorter } from './core/splat.mjs'
import { pick } from './core/rail.mjs'

let sort, positions, alpha
self.onmessage = ({data:{id, op, args}}) => {
  try {
    if (op === 'open') {
      const result = decodeScene(...args)
      positions = result.positions
      delete result.positions
      alpha = new Uint8Array(result.count)
      for (let i = 0; i < alpha.length; i++) alpha[i] = result.base[i*32+27]
      sort = depthSorter(positions)
      postMessage({id, result}, [result.base.buffer, result.sh.buffer])
    } else if (op === 'sort') {
      const result = sort(...args)
      postMessage({id, result}, [result.buffer])
    } else if (op === 'pick') {
      postMessage({id, result:pick(positions,alpha,...args)})
    }
  } catch (e) {
    postMessage({id, error:e.message})
  }
}
