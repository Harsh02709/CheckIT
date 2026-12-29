function kind(value) {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value
}

// Compare JSON values by key and arrays by position. A JSON Pointer names
// each changed property without conflating dotted keys or literal slashes.
export function changes(left, right, limit = 50, values = false) {
  const result = []
  function add(path, message, before, after) {
    result.push(values ? {path, message, before:preview(before), after:preview(after)} : {path, message})
  }
  function walk(a, b, path) {
    if (a === b || result.length >= limit) return
    const type = kind(a)
    const other = kind(b)
    if (type!==other) {
      const message = type === 'undefined' ? 'Added' : other === 'undefined' ? 'Removed' : type + ' → ' + other
      add(path,message,a,b)
    } else if (type === 'array' || type === 'object') {
      const keys = new Set([...Object.keys(a), ...Object.keys(b)])
      for (const key of keys) {
        const child = path + '/' + key.replaceAll('~','~0').replaceAll('/','~1')
        walk(Object.hasOwn(a,key) ? a[key] : undefined, Object.hasOwn(b,key) ? b[key] : undefined, child)
        if (result.length>=limit) break
      }
    } else {
      add(path,'Changed',a,b)
    }
  }
  walk(left,right,'')
  return result
}

function preview(value) {
  if (value === undefined) return 'Missing'
  const json = JSON.stringify(value)
  return json.length > 96 ? json.slice(0,95)+'…' : json
}
