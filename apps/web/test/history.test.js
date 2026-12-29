import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compareHistory, measured, historyOptions, suggestedRun } from '../src/history.js'

const archive = JSON.parse(readFileSync(new URL('../../../reports/runs.json',import.meta.url)))
const current = archive.find(run => run.kind === 'api' && run.scenario === 'regression')
const control = archive.find(run => run.kind === 'api' && run.scenario === 'control')

test('the archive matches complete runs and preserves the distinction between advisory and blocking changes',()=>{
  for (const kind of ['api','web']) {
    const [newer, older] = archive.filter(run=>run.kind===kind)
    const options = historyOptions(newer,[...archive,{...older,id:42,status:'RUNNING'}])
    assert.deepEqual(options,[older])
    assert.equal(suggestedRun(newer,options),older)
    assert.equal(suggestedRun(older,[newer]),newer)
    const summary = run => ({...run, checks:run.checks.map(({baseline,candidate,traces,...rest})=>rest)})
    const {rows,changed} = compareHistory(summary(older),summary(newer))
    assert.equal(changed,newer.checks.filter(c=>c.status!=='PASS').length)
    assert.ok(rows.some(row=>row.changed && row.after.blocking))
    if (kind === 'web') assert.ok(rows.some(row=>row.changed && !row.after.blocking))
    assert.equal(compareHistory(older,older).changed,0)
  }
})

test('test indices align duplicate names without relying on result order, older labels must be unique',()=>{
  const checks = [0,1].map(index=>({category:'api',index,name:'Item',blocking:true,status:'PASS'}))
  const before = {...control,checks}
  const after = {...current,checks:[{...checks[1],status:'FAIL'},checks[0]]}
  const {changed,rows} = compareHistory(before,after)
  assert.equal(changed,1)
  assert.equal(rows[0].before.index,1)
  const legacy = {...control,checks:checks.map(c=>({...c,index:undefined}))}
  assert.match(compareHistory(legacy,after).reason,/unambiguously/)
  assert.match(compareHistory({...before,checks:[checks[0]]},after).reason,/unambiguously/)
})

test('a different project, profile, plan or unfinished run suppresses outcome and workload changes',()=>{
  const manifest = structuredClone(control.manifest)
  manifest.performance.rps++
  const mismatched = compareHistory(control,{...current,manifest})
  assert.equal(mismatched.differences[0].path,'/performance/rps')
  assert.ok(!mismatched.rows)
  for (const patch of [{project:'Other'},{scenario:'zip'},{manifest:null},
    ...['CANCELLED','ERROR','RUNNING','QUEUED'].map(status=>({status}))]) {
    const comparison = compareHistory(control,{...current,...patch})
    assert.ok(comparison.reason)
    assert.ok(!comparison.rows)
  }
})

test('performance numbers come only from complete, paired measurements',()=>{
  const {baseline,candidate} = control.metrics
  assert.equal(measured(control).increase,Number((candidate.p95-baseline.p95).toFixed(3)))
  const metrics = { baseline:{...baseline,p95:20}, candidate:{...candidate,p95:20.001} }
  assert.equal(measured({...control,metrics}).increase,0.001)
  assert.equal(measured({...control,status:'INCONCLUSIVE'}).candidate,candidate.p95)
  for (const patch of [{metrics:null},{status:'ERROR'},{checks:[]},
    ...[{samples:[]},{count:3},{p95:null},{errors:baseline.count}].map(values=>({
      metrics:{baseline:{...baseline,...values},candidate}
    }))]) {
    assert.equal(measured({...control,...patch}),null)
  }
})

test('matching GitHub workloads require the same project directories on each side',()=>{
  const a = {...control,scenario:'github',repository:'owner/shop',baselineRoot:'inventory',candidateRoot:'inventory',candidateRef:'issue-1'}
  const b = {...a,id:101,candidateRef:'issue-2'}
  assert.ok(compareHistory(a,b).rows)
  assert.equal(suggestedRun(b,[{...a,id:100,baselineRoot:'other'},a]),a)
  for (const change of [{baselineRoot:'billing'},{candidateRoot:'billing'},{candidateRoot:undefined}]) {
    assert.match(compareHistory(a,{...b,...change}).reason,/directories/)
  }
})
