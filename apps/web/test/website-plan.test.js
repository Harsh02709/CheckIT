import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { actionOf, changeAction, inspectWebsite, nextSize, maxViews, maxSteps } from '../src/website-plan.js'

const fixture=()=>JSON.parse(readFileSync(new URL('../../../examples/web-baseline/checkit.json',import.meta.url)))

test('switching actions keeps the selector and exactly one allowed action',()=>{
  const click=changeAction({selector:'#reserve',text:'Reserve'},'click')
  assert.deepEqual(click,{selector:'#reserve',click:true})
  assert.deepEqual(changeAction(click,'fill'),{selector:'#reserve',fill:''})
  assert.equal(actionOf({selector:'h1',text:'Title',fill:'text'}),null)
  assert.equal(actionOf({selector:'h1',fill:''}),'fill')
})

test('viewport presets are distinct and editable up to the schema limit',()=>{
  const plan=fixture()
  assert.equal(inspectWebsite(plan),null)
  plan.viewports.push(nextSize(plan.viewports))
  assert.equal(plan.viewports.length,maxViews)
  assert.equal(inspectWebsite(plan),null)
  plan.viewports[2]={...plan.viewports[0]}
  assert.match(inspectWebsite(plan).message,/repeats/)
  plan.viewports[2]={width:320,height:1000}
  assert.equal(inspectWebsite(plan),null)
  for(const [key,value] of [['width',319],['width',1601],['height',299],['height',1001],['width',500.5],['height',null]]) {
    const other=fixture()
    other.viewports[1][key]=value
    assert.equal(inspectWebsite(other).field,key+'1')
  }
})

test('the journey needs visible text, bounded values and simple selectors',()=>{
  const plan=fixture()
  plan.journey.steps=[{selector:'#reserve',click:true}]
  assert.match(inspectWebsite(plan).message,/Check text/)
  plan.journey.steps.push({selector:'h1',text:''})
  assert.equal(inspectWebsite(plan).field,'value1')
  plan.journey.steps[1].text='🙂'.repeat(200)
  assert.equal(inspectWebsite(plan),null)
  plan.journey.steps[1].text+='!'
  assert.equal(inspectWebsite(plan).field,'value1')
  for(const selector of ['button:first','#a > b','.','',null]) {
    plan.journey.steps[0].selector=selector
    assert.equal(inspectWebsite(plan).field,'selector0')
  }
})

test('malformed and oversize structures stay in the raw editor',()=>{
  const step={selector:'h1',text:'Title'}
  for(const steps of [[null],[{...step,click:true}],[{selector:'h1',click:false}],
    [{...step,extra:true}],Array(maxSteps+1).fill(step),'text']) {
    const plan=fixture()
    plan.journey.steps=steps
    assert.equal(inspectWebsite(plan).raw,true)
  }
  for(const patch of [{authentication:'job-bearer'},{version:2},{extra:true},{performance:null},
    {viewports:[null]},{viewports:Array(maxViews+1).fill({width:400,height:700})}]) {
    assert.equal(inspectWebsite({...fixture(),...patch}).raw,true)
  }
  for(const patch of [{viewports:[]},{readyPath:'//example.com'},{timeoutMs:3001},{maxChangedPercent:101}]) {
    assert.ok(inspectWebsite({...fixture(),...patch}))
  }
})

test('TypeScript is explicit and only available to imported websites',()=>{
  const plan={...fixture(),build:'typescript'}
  assert.equal(inspectWebsite(plan,true),null)
  assert.equal(inspectWebsite(plan,false).field,'build')
  for (const build of ['npm install',{},false,1]) {
    assert.equal(inspectWebsite({...plan,build},true).raw,true)
  }
})
