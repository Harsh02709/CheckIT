import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { expectation, evidencePath, referenced } from '../src/observations.js'
import { changes } from '../src/diff.js'

const archive = JSON.parse(readFileSync(new URL('../../../reports/runs.json',import.meta.url)))
const api = archive.find(r=>r.kind==='api' && r.scenario==='regression')
const site = archive.find(r=>r.kind==='web')

test('stage links use report positions and expectations use plan indices',()=>{
  const contract = api.checks.find(c=>c.category==='contract')
  const stage = api.stages.find(s=>s.name==='Contract')
  assert.deepEqual(referenced(api,stage),[contract])
  assert.equal(evidencePath(api,contract),'#/run/'+api.id+'/tests/2')
  assert.equal(contract.index,0)
  assert.equal(expectation(api,contract).details.schema.type,'object')
  assert.equal(expectation(api,api.checks[0]).details.fields.id,42)
  assert.equal(expectation(api,api.checks[1]).details.body.error,'item_not_found')
  const visual = site.checks.find(c=>c.category==='visual' && c.index===1)
  assert.equal(expectation(site,visual).details.viewport,site.manifest.viewports[1])
  assert.equal(expectation(site,visual).details.maxChangedPercent,site.manifest.maxChangedPercent)
})

test('unavailable references and unvalidated plans do not guess assertions',()=>{
  assert.deepEqual(referenced(api,{}),[])
  assert.deepEqual(referenced(api,{checkRefs:[-1,50,'1',null]}),[])
  assert.equal(expectation({...api,stages:[]},api.checks[0]),null)
  assert.equal(expectation(api,{...api.checks[0],index:undefined}),null)
})

test('change previews preserve JSON types, missing values and literal pointer components',()=>{
  const rows=changes({'/x':42,'a.b':false},{'/x':'42',text:'x'.repeat(200)},51,true)
  assert.deepEqual(rows[0],{path:'/~1x',message:'number → string',before:'42',after:'"42"'})
  assert.equal(rows[1].before,'false')
  assert.equal(rows[1].after,'Missing')
  assert.equal(rows[2].after.length,96)
})
