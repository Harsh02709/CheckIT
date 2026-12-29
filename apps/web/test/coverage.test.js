import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { coverage, groupsFor } from '../src/coverage.js'
import { htmlReport } from '../src/report.js'

const read = file => JSON.parse(readFileSync(new URL('../../../'+file,import.meta.url)))
const interrupted = kind => ({
  status:'ERROR', kind, manifest:read('examples/'+kind+'-baseline/checkit.json'),
  stages:[{name:'Configuration',status:'PASS'}], checks:[]
})

test('an interrupted API comparison distinguishes partial evidence from a successful run',()=>{
  const run=interrupted('api')
  run.manifest.tests[1].name=run.manifest.tests[0].name
  run.checks.push({category:'api',index:0,status:'PASS',name:'Read inventory',blocking:true})
  run.stages.push({name:'Functional',status:'PASS',checkRefs:[0]})
  const result=coverage(run)
  assert.deepEqual(result.missing,[
    'Check 1 · Read inventory · schema','Check 2 · Read inventory','Latency and reliability'
  ])
  assert.match(result.explanation,/without a release decision/)
  const html=htmlReport(run)
  assert.match(html,/Missing evidence/)
  assert.match(html,/0 recorded blocking findings/)
  assert.doesNotMatch(html,/0 unresolved requirements/)
  assert.match(html,/href="#check-0"/)
  assert.match(html,/section id="check-0"/)
  assert.match(html,/Validation plan/)
})

test('a cancelled website lists missing viewport evidence separately from skipped checks',()=>{
  const run=interrupted('web')
  run.status='CANCELLED'
  run.checks.push({category:'browser',index:1,status:'PASS'},
    {category:'accessibility',index:1,status:'SKIPPED',name:'Mobile scan'})
  const {missing,skipped}=coverage(run)
  assert.equal(missing.length,5)
  assert.ok(missing.includes('Visual comparison · 390 × 844'))
  assert.ok(!missing.includes('Browser journey · 390 × 844'))
  assert.deepEqual(skipped,['Mobile scan'])
})

test('missing coverage is unknown before configuration or without stable indices',()=>{
  assert.equal(coverage({status:'ERROR',manifest:{tests:[null]}}).missing,null)
  const run=interrupted('api')
  run.checks.push({category:'api',status:'PASS'})
  assert.equal(coverage(run).missing,null)
})

test('report escapes plan contents, unobserved check names and evidence links',()=>{
  const run=interrupted('api')
  const label='<img src=x onerror=alert(1)>'
  run.manifest.tests[0].name=label
  run.stages.push({name:'Functional',checkRefs:[0,'"><script>']})
  run.checks.push({category:'api',index:1,name:label,status:'PASS'})
  const html=htmlReport(run)
  assert.ok(!html.includes(label))
  assert.ok(!html.includes('<script>'))
  assert.ok(html.includes('&lt;img'))
})

test('a visual difference alone never turns the pipeline into a blocking failure',()=>{
  const stages=[{name:'Browser',status:'PASS'},{name:'Visual',status:'FAIL'}]
  const checks=()=>groupsFor(stages).find(group=>group.name==='Checks').status
  assert.equal(checks(),'ADVISORY')
  for (const status of ['RUNNING','INCONCLUSIVE','FAIL','ERROR']) {
    stages[0].status=status
    assert.equal(checks(),status)
  }
})

test('inconclusive and skipped checks do not count as failures in a downloaded report',()=>{
  const run=interrupted('web')
  run.status='INCONCLUSIVE'
  run.checks.push({category:'performance',index:0,status:'INCONCLUSIVE',blocking:true},
    {category:'visual',index:0,status:'SKIPPED',name:'Desktop screenshot',blocking:false})
  const html=htmlReport(run)
  assert.match(html,/0 recorded blocking findings · 1 incomplete · 0 advisory findings/)
  assert.match(html,/Skipped checks<\/h3><ul><li>Desktop screenshot/)
})
