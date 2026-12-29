import { strictJson, JsonIssue } from '../../../runners/strict-json.mjs'
import schema from '../../../schemas/checkit.schema.json' with { type: 'json' }

const {tests,performance,timeoutMs,openapi}=schema.properties
const {status,fields}=tests.items.properties
const path=new RegExp(schema.definitions.path.pattern)
const keyPattern=new RegExp(schema.definitions.key.pattern)
export const maxChecks=tests.maxItems
export const types=schema.definitions.typeName.enum
export const assertions=[
  ['body','Exact response','{"id": 42, "name": "Atlas"}'],
  ['fields','Field values','{"stock.available": 12}'],
  ['required','Required types','{"id": "integer"}'],
  ['optional','Optional types','{"stock.reserved": "integer"}']
]

const object=value=>value!==null && typeof value==='object' && !Array.isArray(value)
const only=(value,keys)=>object(value) && Object.keys(value).every(k=>Object.hasOwn(keys,k))
const bounded=(value,rule)=>Number.isFinite(value) && (rule.type!=='integer'||Number.isInteger(value)) &&
  value>=rule.minimum && value<=rule.maximum

// Check before serializing. JSON.stringify would turn overflowing numbers into null.
function bounds(value,depth) {
  if (depth>24) return 'Use up to 24 levels of JSON nesting in the plan.'
  if (typeof value==='number' && (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))) {
    return 'Use safe JSON numbers. Put large identifiers in quotes.'
  }
  if (value && typeof value==='object') {
    for (const child of Object.values(value)) {
      const issue=bounds(child,depth+1)
      if (issue) return issue
    }
  }
}

function assertionError(key,value) {
  if (key==='body') return
  if (!object(value) || !Object.keys(value).length || Object.keys(value).length>fields.maxProperties) {
    return `Enter a JSON object with 1–${fields.maxProperties} fields.`
  }
  for (const [field,type] of Object.entries(value)) {
    if (!keyPattern.test(field)) return 'Use 1–80 letters, digits, dots, underscores or hyphens per field name.'
    if (key!=='fields' && !types.includes(type)) return `Choose a type for ${field} from ${types.join(', ')}.`
  }
}

export function parseAssertion(key,text) {
  let value
  if (!text.trim()) return {error:'Enter JSON or turn off this assertion.'}
  try { value=strictJson(text) }
  catch (e) { return {error:e instanceof JsonIssue ? e.message : 'Enter valid JSON. Use double quotes for keys and strings.'} }
  return {value,error:bounds(value,3)||assertionError(key,value)}
}

// Unknown OpenAPI structures must stay in the JSON editor. Only the runner
// interprets these schemas against actual responses.
function supportedShape(shape) {
  if (!only(shape,schema.definitions.shape.properties) || !types.includes(shape.type)) return false
  if ('items' in shape && (shape.type!=='array' || !supportedShape(shape.items))) return false
  if (shape.type!=='object') return !('required' in shape || 'properties' in shape || 'additionalProperties' in shape)
  if ('additionalProperties' in shape && typeof shape.additionalProperties!=='boolean') return false
  if ('required' in shape && (!Array.isArray(shape.required) || !shape.required.length ||
      !shape.required.every(key=>typeof key==='string' && keyPattern.test(key)))) return false
  return !('properties' in shape) || (object(shape.properties) &&
    Object.entries(shape.properties).every(([key,value])=>keyPattern.test(key) && supportedShape(value)))
}

export function contractResponses(contract) {
  if (!only(contract,openapi.properties) || !openapi.properties.openapi.enum.includes(contract.openapi) ||
      typeof contract.info?.title!=='string' || typeof contract.info?.version!=='string' ||
      !object(contract.paths) || Object.keys(contract.paths).length>10) return null
  const entries=[]
  for (const [route,entry] of Object.entries(contract.paths)) {
    const responses=entry?.get?.responses
    if (!path.test(route) || !only(entry,{get:true}) || !only(entry.get,{responses:true}) ||
        !object(responses) || !Object.keys(responses).length || Object.keys(responses).length>10) return null
    for (const [code,response] of Object.entries(responses)) {
      const content=response?.content
      const json=content?.['application/json']
      if (!/^[2-5][0-9]{2}$/.test(code) || !only(response,{description:true,content:true}) ||
          typeof response.description!=='string' || !only(content,{'application/json':true}) ||
          !only(json,{schema:true}) || !supportedShape(json.schema)) return null
      entries.push({path:route,status:Number(code)})
    }
  }
  return entries.length ? entries : null
}

export function inspectApi(plan) {
  const raw=message=>({raw:true,message})
  const perf=plan.performance
  if (plan.kind!=='api' || plan.version!==1 || !only(plan,schema.properties) ||
      Object.keys(schema.then.properties).some(k=>Object.hasOwn(plan,k)) ||
      ('authentication' in plan && plan.authentication!=='job-bearer') || !only(perf,performance.properties)) {
    return raw('Use a version 1 API plan with supported settings in the JSON editor.')
  }
  if (!Array.isArray(plan.tests) || plan.tests.length>maxChecks) return raw(`Include 1–${maxChecks} GET checks in tests.`)
  const problem=bounds(plan,0)
  if (problem) return raw(problem)
  const responses='openapi' in plan ? contractResponses(plan.openapi) : []
  if (!responses) return raw('Check the inline OpenAPI 3.1 contract, GET paths and JSON responses in the JSON plan.')
  for (const [i,test] of plan.tests.entries()) {
    if (!only(test,tests.items.properties) ||
        ['name','path'].some(k=>k in test && typeof test[k]!=='string') ||
        ('status' in test && test.status!==null && typeof test.status!=='number')) {
      return raw(`Check ${i+1} needs a name, path, numeric status and supported GET check settings.`)
    }
    for (const [key,label] of assertions) {
      if (!(key in test)) continue
      const error=assertionError(key,test[key])
      if (error) return raw(`Check ${i+1} · ${label}. ${error}`)
    }
  }
  if (!plan.tests.length) return {field:'Readiness',message:'Add at least one GET check.'}
  for (const [i,test] of plan.tests.entries()) {
    const fail=(field,message)=>({field:field+i,message:`Check ${i+1} · ${message}`})
    if (typeof test.name!=='string' || !test.name.trim() || [...test.name].length>schema.definitions.name.maxLength) {
      return fail('name','Enter a name of 1–80 characters.')
    }
    if (typeof test.path!=='string' || !path.test(test.path)) return fail('path','Use a local path starting with one slash, such as /items/42.')
    if (!bounded(test.status,status)) return fail('status','Use a whole HTTP status from 200 to 599.')
  }
  for (const {path:route,status:code} of responses) {
    if (!plan.tests.some(t=>t.path===route && t.status===code)) {
      return {field:'path0',message:`OpenAPI expects GET ${route} → ${code}. Add a matching check, edit the JSON plan or remove the contract.`}
    }
  }
  for (const [field,value] of [['Readiness',plan.readyPath],['Request',perf.path]]) {
    if (typeof value!=='string' || !path.test(value)) return {field,message:field+' path must start with one slash and stay within the application.'}
  }
  if ('timeoutMs' in plan && !bounded(plan.timeoutMs,timeoutMs)) return {message:'Timeout must be between 100 and 3000 ms.'}
  for (const [key,rule] of Object.entries(performance.properties)) {
    if (key==='path' || (key==='maxErrorPercent' && !(key in perf))) continue
    if (!bounded(perf[key],rule)) return {message:`Performance ${key} must be between ${rule.minimum} and ${rule.maximum}.`}
  }
  if (perf.count>perf.rps*6) return {field:'Request',message:'Reduce the request count or increase the rate to fit six seconds.'}
  if (new TextEncoder().encode(JSON.stringify(plan)).length>32768) return {field:'name0',message:'Reduce the API plan to 32 KiB or less.'}
  return null
}
