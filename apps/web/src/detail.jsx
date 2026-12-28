import { useEffect, useState } from 'react'
import { ArrowLeft, Download, Square, CircleCheck, CircleSlash, Info, ChevronRight } from 'lucide-react'
import { read, post, active, duration, formatDate, kinds, label, tally } from './data'
import { download } from './report'
import { Alert, Title, Status, Empty } from './ui'
import { Explorer, Performance } from './evidence'

function Score({run}) {
  const {passed,total,blockers,advisory}=tally(run.checks)
  const stages=run.stages||[]
  const latest=stages.at(-1)
  if(active(run)) return <div className="panel score" role="status">
    <h2>Validation progress <Status status={run.status}/></h2>
    <p>{run.status==='QUEUED' ? 'Waiting for a worker.' : latest?.name || 'Starting the comparison…'}</p>
    <div className="row"><CircleCheck/>{stages.filter(s=>s.status!=='RUNNING').length} stages finished</div>
    <p>Release readiness will be evaluated once the required checks finish.</p>
  </div>
  return <div className="panel score">
    <h2>Release readiness <Status status={run.status}/></h2>
    <p>{kinds[run.scenario]} · {label(run.kind)} · {duration(run.durationMs)}</p>
    <div className="row"><CircleCheck/>{passed} of {total} checks passed</div>
    <div className="row"><CircleSlash/>{blockers.length} unresolved requirements</div>
    <div className="row"><Info/>{advisory.length} advisory findings</div>
    {!total && <p>No checks recorded. No release approval.</p>}
    {[...blockers,...advisory].map((c,i)=><p key={i}><b>{c.name}</b> · {c.blocking?'Required':'Advisory'}<br/>{c.message}</p>)}
  </div>
}

function Previous({run,runs}) {
  const options=runs.filter(r=>r.id!==run.id && r.kind===run.kind && !active(r))
  const [id,choose]=useState('')
  const comparison=options.find(r=>String(r.id)===id)
  if(!options.length) return null
  return <section className="previous">
    <div className="toolbar"><h2>Compare runs</h2>
      <select aria-label="Choose a run to compare" value={id} onChange={e=>choose(e.target.value)}>
        <option value="">Choose a run…</option>
        {options.map(r=><option value={r.id} key={r.id}>#{r.id} · {r.project} · {formatDate(r.createdAt)}</option>)}
      </select></div>
    {comparison && <div className="pair">{[run,comparison].map(r=><div key={r.id}>
      <a href={'#/run/'+r.id}>#{r.id} · {r.project} <ChevronRight size={15}/></a><Score run={r}/></div>)}</div>}
  </section>
}

function Summary({run,runs}) {
  return <>
    <div className="summary">
      <Score run={run}/>
      <section className="panel stages">
        <h2>Execution log</h2>
        {run.stages?.length ? run.stages.map((s,i)=><div key={i}>
          <div className="row"><Status status={s.status}/><b>{s.name}</b><span className="grow"/><code>{s.status==='RUNNING'?'…':duration(s.durationMs)}</code></div>
          {s.message && <p>{s.message}</p>}
        </div>) : <Empty>{active(run)?'Waiting for stage updates…':'No stages recorded.'}</Empty>}
      </section>
    </div>
    <Previous run={run} runs={runs}/>
  </>
}
export default function Detail({run,tab='summary',refresh,runs}) {
  const [full,show]=useState(null)
  const [error,warn]=useState('')
  const [retry,reload]=useState(0)
  const waiting=active(run)
  const endpoint='/api/runs/'+run.id
  useEffect(()=>{
    if(__STATIC__ || waiting) return
    let stale=false
    read(endpoint).then(data=>{ if(!stale) show(data) }).catch(e=>{ if(!stale) warn(e.message) })
    return ()=>{stale=true}
  },[endpoint,waiting,retry])
  const current=full||run
  const ready=!waiting && (__STATIC__ || full)
  const tabs=[['summary','Overview'],['tests','Test explorer'],run.kind==='api'?['diff','API diff']:['visual','Screenshots'],['performance','Performance'],['report','Report']]
  const cancel=async ()=>{
    try { await post(endpoint+'/cancel',{}); refresh() }
    catch(e) {warn(e.message)}
  }
  return <>
    <a className="back" href="#/history"><ArrowLeft size={15}/>Run history</a>
    <Title title={run.project} subtitle={'#'+run.id+' · '+formatDate(run.createdAt)}>
      <div className="row"><Status status={run.status}/>
        {!__STATIC__ && waiting && <button className="btn" onClick={cancel}><Square/>Cancel</button>}
      </div>
    </Title>
    <nav className="tabs">{tabs.map(([key,name])=><a href={'#/run/'+run.id+'/'+key} key={key} aria-current={key===tab?'page':undefined}>{name}</a>)}</nav>
    {error && <Alert>{error}<button onClick={()=>{warn('');reload(retry+1)}}>Retry</button></Alert>}
    <Alert>{run.error}</Alert>
    {tab==='summary' ? <Summary run={current} runs={runs}/> :
      !ready ? <Empty>{waiting?'Evidence will be available when the run ends.':'Loading evidence…'}</Empty> :
      tab==='report' ? <>
        <div className="toolbar"><h2>Release report</h2><span className="grow"/>{['html','json'].map(format=>
          <button key={format} className="btn" onClick={()=>download(current,format)}><Download/>{format.toUpperCase()}</button>)}</div>
        <Score run={current}/>
        <Explorer tab="report" checks={current.checks}/>
      </> :
      tab==='performance' ? <Performance metrics={current.metrics} checks={current.checks}/> :
      <Explorer key={tab} tab={tab} checks={current.checks}/>}
  </>
}
