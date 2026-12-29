import { useState } from 'react'
import { strictJson, JsonIssue } from '../../../runners/strict-json.mjs'
import { FileUp } from 'lucide-react'
import { Alert } from './ui'
import ApiFields from './api-fields'
import { inspectApi } from './api-plan.js'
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
function Fields({plan,change,issue,imported}) {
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
    {plan.kind==='api' && <ApiFields plan={plan} set={set} validate={validate}/>}
    {plan.kind==='web' && (imported || plan.build) && <section>
      <label className="ack">
        <input type="checkbox" ref={validate('build')} checked={plan.build==='typescript'}
          onChange={e=>set('build',e.target.checked?'typescript':undefined)}/>
        Build app.ts as a browser module
      </label>
      <small>Both sites need a root app.ts and must load /app.js. Use erasable types only. The offline build removes type annotations without installing packages or checking types.</small>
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
    </section>
  </>
}

export default function Plan({manifest,setManifest,imported}) {
  const [json,edit]=useState(false)
  const [error,warn]=useState('')
  const update=data=>setManifest(JSON.stringify(data,null,2))
  let plan,problem
  try { plan=strictJson(manifest) }
  catch (e) { if(e instanceof JsonIssue) problem=e.message }
  const issue=plan?.kind==='web' ? inspectWebsite(plan,imported)
    : plan?.kind==='api' ? inspectApi(plan)
    : {raw:true,message:problem||'Enter a valid JSON plan for an API or website.'}
  const canEdit=!!plan?.performance && !issue?.raw
  const raw=json||!canEdit
  async function load(e) {
    const file=e.target.files[0]
    if (!file) return
    e.target.value=''
    try {
      if (file.size>32768) throw Error('File exceeds 32 KiB.')
      const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
      const data=strictJson(text)
      if(data?.kind!==plan?.kind && plan?.kind) throw Error('Manifest type does not match the application.')
      setManifest(text)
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
      value={manifest} spellCheck={false} onChange={e=>{edit(true);setManifest(e.target.value)}}/></label>
      : <Fields imported={imported} plan={plan} change={update} issue={issue}/>}
    <Alert>{issue?.message}</Alert>
  </>
}
