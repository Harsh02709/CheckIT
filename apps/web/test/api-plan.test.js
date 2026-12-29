import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { inspectApi, maxChecks, parseAssertion, types } from '../src/api-plan.js'

const fixture=()=>JSON.parse(readFileSync(new URL('../../../examples/api-baseline/checkit.json',import.meta.url)))

test('exact response supports every JSON value and rejects blank or unsafe input',()=>{
  for (const value of [null,false,0,'',[],[1,false],{nested:{value:null}}]) {
    const result=parseAssertion('body',JSON.stringify(value))
    assert.equal(result.error,undefined)
    assert.deepEqual(result.value,value)
  }
  for (const text of ['','  ','no','{','1e400','{"id":9007199254740992}','['.repeat(22)+'0'+']'.repeat(22)]) {
    assert.ok(parseAssertion('body',text).error)
  }
})

test('assertion editing rejects ambiguous fields before saving or serializing',()=>{
  assert.match(parseAssertion('fields','{"id":0,"id":1}').error,/Duplicate key/)
  assert.match(parseAssertion('body','{"id":41.999999999999999999}').error,/Unsafe JSON number/)
  assert.equal(parseAssertion('body','4.20e1').value,42)
})

test('field assertions validate maps, dotted keys, limits and JSON type names',()=>{
  for (const key of ['fields','required','optional']) {
    for (const text of ['{}','null','[]','{"":1}','{"bad key":true}']) assert.ok(parseAssertion(key,text).error)
    const fields=Object.fromEntries(Array.from({length:20},(_,i)=>['items.'+i+'.id','integer']))
    assert.deepEqual(parseAssertion(key,JSON.stringify(fields)).value,fields)
    assert.ok(parseAssertion(key,JSON.stringify({...fields,extra:'integer'})).error)
  }
  assert.ok(!parseAssertion('fields','{"items.0.stock":[false,null]}').error)
  for (const key of ['required','optional']) {
    for (const type of types) assert.ok(!parseAssertion(key,JSON.stringify({id:type})).error)
    for (const type of ['int','',false,['string'],null]) assert.ok(parseAssertion(key,JSON.stringify({id:type})).error)
  }
})

test('GET checks and workload use schema limits',()=>{
  const plan=fixture()
  plan.tests=Array.from({length:maxChecks},()=>({...plan.tests[0]}))
  assert.equal(inspectApi(plan),null)
  plan.tests.push(plan.tests[0])
  assert.ok(inspectApi(plan).raw)
  plan.tests=[]
  assert.match(inspectApi(plan).message,/Add at least/)
  for (const [key,value] of [['name',' '],['name','🙂'.repeat(81)],['path','//host'],['status',null],['status',199],['status',599.5],['status',600]]) {
    const other=fixture()
    other.tests[1][key]=value
    assert.equal(inspectApi(other).field,key+'1')
  }
  const other=fixture()
  other.performance.count=120
  assert.match(inspectApi(other).message,/six seconds/)
})

test('unsupported structures stay intact in the JSON editor',()=>{
  const plan=fixture()
  for (const patch of [{extra:true},{authentication:'other'},{journey:{}},{version:2},{performance:[]},{tests:[null]},
    {tests:{}},{tests:[{...plan.tests[0],status:'200'}]},
    {tests:[{...plan.tests[0],method:'POST'}]},{tests:[{...plan.tests[0],required:{id:123}}]},
    {openapi:null},{openapi:{...plan.openapi,paths:{'/items/42':{post:{}}}}}]) {
    const candidate={...plan,...patch}
    const copy=structuredClone(candidate)
    assert.equal(inspectApi(candidate).raw,true)
    assert.deepEqual(candidate,copy)
  }
})

test('each documented response requires both the path and the status',()=>{
  const plan=fixture()
  assert.equal(inspectApi(plan),null)
  const route=plan.openapi.paths['/items/42']
  route.get.responses[404]=route.get.responses[200]
  assert.match(inspectApi(plan).message,/GET \/items\/42 → 404/)
  plan.tests[1].path='/items/42'
  assert.equal(inspectApi(plan),null)
  plan.tests[1].status=202
  assert.match(inspectApi(plan).message,/404/)
  delete plan.openapi
  assert.equal(inspectApi(plan),null)
})

test('only supported inline response schemas appear in the form',()=>{
  const plan=fixture()
  const media=plan.openapi.paths['/items/42'].get.responses[200].content['application/json']
  for (const shape of [{type:'string',properties:{}},{type:'array',items:{type:'other'}},
    {type:'object',additionalProperties:{}},{type:'object',required:['']},{type:'object',extra:true}]) {
    media.schema=shape
    assert.equal(inspectApi(plan).raw,true)
  }
  media.schema={type:'array',items:{type:'object',properties:{id:{type:'integer'}},additionalProperties:false}}
  assert.equal(inspectApi(plan),null)
})
