function kind(value) {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value
}

// Compare JSON values by key and arrays by position. A JSON Pointer names
// each changed property without conflating dotted keys or literal slashes.
export function changes(left, right, limit = 50) {
  const result = []
  function walk(a, b, path) {
    if (a === b || result.length >= limit) return
    const type = kind(a)
    const other = kind(b)
    if (type!==other) {
      const message = type === 'undefined' ? 'Added' : other === 'undefined' ? 'Removed' : type + ' → ' + other
      result.push({path,message})
    } else if (type === 'array' || type === 'object') {
      const keys = new Set([...Object.keys(a), ...Object.keys(b)])
      for (const key of keys) {
        const child = path + '/' + key.replaceAll('~','~0').replaceAll('/','~1')
        walk(Object.hasOwn(a,key) ? a[key] : undefined, Object.hasOwn(b,key) ? b[key] : undefined, child)
        if (result.length>=limit) break
      }
    } else {
      result.push({path,message:'Changed'})
    }
  }
  walk(left,right,'')
  return result
}
