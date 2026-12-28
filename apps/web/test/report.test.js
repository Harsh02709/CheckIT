import test from 'node:test'
import assert from 'node:assert/strict'
import { tally, duration, matches } from '../src/data.js'
import { htmlReport, screenshot, trace } from '../src/report.js'

test('reports are inert even with HTML input',()=>{
  const input='<script>alert("markup")</script>'
  const result=htmlReport({project:input,checks:[{name:input,message:input,candidate:input}],stages:[{name:input,message:input}]})
  assert.ok(!result.includes('<script>'))
  assert.match(result,/&lt;script&gt;/)
  assert.ok(!screenshot('data:image/svg+xml;base64,aGVsbG8='))
  assert.ok(!trace('data:application/zip;base64,aGVsbG8="'))
})
test('no skipped check counts as passing',()=>{
  const checks=[{status:'SKIPPED',blocking:true},{status:'INCONCLUSIVE',blocking:false}]
  const score=tally(checks)
  assert.equal(score.passed,0)
  assert.deepEqual(score.blockers,[checks[0]])
  assert.deepEqual(score.advisory,[checks[1]])
  assert.equal(duration(null),'—')
  assert.equal(duration(0),'0 ms')
})
test('search respects run id, kind, project and verdict',()=>{
  const run={project:'Example',status:'CANCELLED',kind:'web',id:21}
  for(const query of ['#21','website','example','cancel']) assert.ok(matches(run,query))
  assert.ok(!matches(run,'pass'))
})
