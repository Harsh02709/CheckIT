import { useState } from 'react'
import { FileUp } from 'lucide-react'
import { Alert } from './ui'
import WebsiteFields from './website-fields'
import { inspectWebsite } from './website-plan.js'

const strings = value => typeof value==='string' ? value : ''
const number = value => Number.isFinite(value) ? value : ''

function Budget({label, value, min, max, step=1, update}) {
  return <label>{label}
    <input type="number" required min={min} max={max} step={step} value={number(value)}
      onChange={e=>update(e.target.value==='' ? null : e.target.valueAsNumber)}/>
  </label>
}
function Fields({plan,change,issue}) {
  const validate=field=>input=>input?.setCustomValidity(issue?.field===field ? issue.message : '')
  const perf=plan.performance
  const set=(key,value)=>change({...plan,[key]:value})
  const tune=(key,value)=>set('performance',{...perf,[key]:value})
  return <>
    <div className="pair">
      <label>Readiness path<input ref={validate('Readiness')} required value={strings(plan.readyPath)} onChange={e=>set('readyPath',e.target.value)}/></label>
      <Budget label="Timeout (ms)" min={100} max={3000} value={plan.timeoutMs===undefined?1500:plan.timeoutMs} update={v=>set('timeoutMs',v)}/>
    </div>
    {plan.kind==='api' && <section>
      <label className="ack">
        <input type="checkbox" checked={plan.authentication==='job-bearer'}
          onChange={e=>set('authentication', e.target.checked ? 'job-bearer' : undefined)}/>
        Use a temporary bearer token
      </label>
      <small>CheckIT creates one token per run. Imported services can read CHECKIT_TEST_BEARER to verify requests.</small>
    </section>}
    {plan.kind==='api' && Array.isArray(plan.tests) && plan.tests.length<=10 &&
      <section className="test-list"><h3>GET requests</h3>
        {plan.tests.map((test,index)=>{
          function edit(key,value) {
            set('tests',plan.tests.map((old,i)=>i===index ? {...test,[key]:value} : old))
          }
          return <div className="test-entry" key={index}>
            <label>Check {index+1}<input required value={strings(test?.name)} onChange={e=>edit('name',e.target.value)}/></label>
            <label>Path<input required value={strings(test?.path)} onChange={e=>edit('path',e.target.value)}/></label>
            <Budget label="Expected status" min={200} max={599} value={test?.status} update={v=>edit('status',v)}/>
          </div>
        })}
        <small>Edit the JSON plan to adjust field assertions and OpenAPI responses. Each documented path and status must have a matching check.</small>
      </section>}
    {plan.kind==='web' && <WebsiteFields plan={plan} set={set} validate={validate}/>}
    <section><h3>Performance budget</h3>
      <div className="pair">
        <label>Request path<input ref={validate('Request')} required value={strings(perf.path)} onChange={e=>tune('path',e.target.value)}/></label>
        <Budget label="Allowed error rate (%)" min={0} max={100} step="any" value={perf.maxErrorPercent===undefined?0:perf.maxErrorPercent} update={v=>tune('maxErrorPercent',v)}/>
        <Budget label="Requests per version" min={1} max={120} value={perf.count} update={v=>tune('count',v)}/>
        <Budget label="Requests per second" min={1} max={20} value={perf.rps} update={v=>tune('rps',v)}/>
        <Budget label="Allowed p95 increase (ms)" min={0} max={3000} step="any" value={perf.maxP95IncreaseMs} update={v=>tune('maxP95IncreaseMs',v)}/>
      </div>
      <small>Maximum six seconds per workload. Fewer than 20 requests means p95 is inconclusive.</small>
      {!issue && perf.count>perf.rps*6 && <Alert>Reduce the request count or increase the rate to fit six seconds.</Alert>}
    </section>
  </>
}

export default function Plan({manifest,setManifest}) {
  const [json,edit]=useState(false)
  const [error,warn]=useState('')
  const update=data=>setManifest(JSON.stringify(data,null,2))
  let plan
  try { plan=JSON.parse(manifest) } catch { /* Keep the raw editor usable for incomplete JSON. */ }
  const issue=plan?.kind==='web' ? inspectWebsite(plan) : null
  const canEdit=!!plan?.performance && !issue?.raw
  const raw=json||!canEdit
  async function load(e) {
    const file=e.target.files[0]
    if (!file) return
    e.target.value=''
    try {
      if (file.size>32768) throw Error('File exceeds 32 KiB.')
      const data=JSON.parse(await file.text())
      if(data?.kind!==plan?.kind && plan?.kind) throw Error('Manifest type does not match the application.')
      update(data)
      warn('')
    } catch(err){warn(err.message)}
  }
  return <>
    <div className="row">
      <div className="switch">
        <button type="button" aria-pressed={!raw} onClick={()=>edit(false)} disabled={!canEdit}>Form</button>
        <button type="button" aria-pressed={raw} onClick={()=>edit(true)}>JSON plan</button>
      </div>
      <div className="grow"/>
      <label className="file"><FileUp size={16}/>Load checkit.json<input type="file" accept=".json" onChange={load}/></label>
    </div>
    <Alert>{error}</Alert>
    {raw ? <label>checkit.json<textarea required rows={18} ref={input=>input?.setCustomValidity(issue?.message||'')}
      value={manifest} spellCheck={false} onChange={e=>setManifest(e.target.value)}/></label>
      : <Fields plan={plan} change={update} issue={issue}/>}
    <Alert>{issue?.message}</Alert>
  </>
}
