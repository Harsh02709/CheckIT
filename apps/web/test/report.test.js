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

import { profileFor } from '../src/profiles.js'
test('project settings exclude files and repository details',()=>{
  const profile={project:'Atlas',kind:'api',scenario:'github',manifest:{kind:'api',version:1}}
  assert.deepEqual(profileFor({...profile,repository:'owner/repo',baseline:'archive.zip'}),profile)
  for (const extra of [{readyPath:'/?x=1'},{journey:{steps:[{fill:'value'}]}},{apiKey:'value'}]){
    assert.throws(()=>profileFor({...profile,manifest:{...profile.manifest,...extra}}),/Cannot save/)
  }
})

import { changes } from '../src/diff.js'
test('semantic diff is bounded and preserves literal JSON pointer keys',()=>{
  const input={a:1,b:[{count:'3'}],c:null,'a/~':3}
  assert.deepEqual(changes(input,{c:null,b:[{count:'3'}],a:1,'a/~':3}),[])
  const output={a:1,b:[{count:3}],d:false,'a/~':4}
  assert.deepEqual(changes(input,output),[
    {path:'/b/0/count',message:'string → number'},
    {path:'/c',message:'Removed'},
    {path:'/a~1~0',message:'Changed'},
    {path:'/d',message:'Added'}
  ])
  assert.equal(changes(input,output,2).length,2)
})

import { sourceRows } from '../src/sources.js'
test('reports distinguish requested refs and resolved commits and escape source text',()=>{
  const commits = {baseline:'1'.repeat(40),candidate:'2'.repeat(40)}
  const archiveDigests = {baseline:'a'.repeat(64),candidate:'b'.repeat(64)}
  const run = {scenario:'github',repository:'org/catalog',checks:[],baselineRef:'stable',candidateRef:'<script>',
    baselineRoot:'api/legacy',candidateRoot:'api/next',stages:[
      {name:'Source intake',status:'PASS',archiveDigests},
      {name:'Archive extraction',status:'PASS',commits}
    ]}
  const html=htmlReport(run)
  assert(!html.includes('<script>'))
  for (const value of ['org/catalog','&lt;script&gt;','stable','/api/legacy','/api/next',...Object.values(commits),...Object.values(archiveDigests)]) {
    assert(html.includes(value),value)
  }
  assert(matches(run,'org/catalog'))
  assert(matches(run,'api/next'))
  assert(matches(run,commits.candidate.slice(0,12)))
  run.stages[1].status='ERROR'
  assert(!htmlReport(run).includes(commits.candidate))
  assert.equal(sourceRows({...run,scenario:'zip'})[0].fields.length,1)
  assert.deepEqual(sourceRows({...run,scenario:'control'}),[])
})
