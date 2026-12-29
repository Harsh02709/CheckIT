import SourcePanel from './source-panel'
import { useEffect, useState } from 'react'
import { ArrowLeft, Download, Square, CircleCheck, CircleSlash, Info } from 'lucide-react'
import { read, post, active, duration, formatDate, kinds, label, tally } from './data'
import { download } from './report'
import { evidencePath, referenced } from './observations'
import { coverage } from './coverage'
import { Alert, Title, Status, Empty } from './ui'
import HistoryComparison from './history.jsx'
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
  const {explanation,missing,skipped}=coverage(run)
  return <div className="panel score">
    <h2>Release readiness <Status status={run.status}/></h2>
    <p>{kinds[run.scenario]} · {label(run.kind)} · {duration(run.durationMs)}</p>
    <p>{explanation}</p>
    <div className="row"><CircleCheck/>{passed} of {total} recorded checks passed</div>
    <div className="row"><CircleSlash/>{blockers.length} recorded blocking findings</div>
    <div className="row"><Info/>{advisory.length} advisory findings</div>
    {!total && <p>No checks recorded. No release approval.</p>}
    {missing===null && ['ERROR','CANCELLED'].includes(run.status) && <p>Plan coverage unavailable.</p>}
    {[[missing,'Missing evidence'],[skipped,'Skipped checks']].map(([items,title])=>items?.length
      ? <details className="coverage" key={title} open><summary>{title} · {items.length}</summary>
        <ul>{items.map((name,i)=><li key={i}>{name}</li>)}</ul></details>
      : null)}
    {[...blockers,...advisory].map((c,i)=><p key={i}><a className="evidence-link" href={evidencePath(run,c)}><b>{c.name}</b></a> · {c.blocking?'Required':'Advisory'}<br/>{c.message}</p>)}
  </div>
}

function Summary({run}) {
  return <div className="summary">
    <Score run={run}/>
    <section className="panel stages">
      <h2>Execution log</h2>
      {run.stages?.length ? run.stages.map((s,i)=><div key={i}>
        <div className="row"><Status status={s.status}/><b>{s.name}</b><span className="grow"/><code>{s.status==='RUNNING'?'…':duration(s.durationMs)}</code></div>
        {s.message && <p>{s.message}</p>}
        {!active(run) && referenced(run,s).map((check,j)=>
          <a key={j} className="stage-link evidence-link" href={evidencePath(run,check)}>
            <span className={check.status}>{check.status}</span> {check.name}
          </a>)}
      </div>) : <Empty>{active(run)?'Waiting for stage updates…':'No stages recorded.'}</Empty>}
    </section>
  </div>
}
export default function Detail({run,tab='summary',target,refresh,runs,writable}) {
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
  const tabs=[['summary','Overview'],['tests','Test explorer'],run.kind==='api'?['diff','API diff']:['visual','Screenshots'],['performance','Performance'],['compare','Compare runs'],['report','Report']]
  const cancel=async ()=>{
    try { await post(endpoint+'/cancel',{}); refresh() }
    catch(e) {warn(e.message)}
  }
  return <>
    <a className="back" href="#/history"><ArrowLeft size={15}/>Run history</a>
    <Title title={run.project} subtitle={'#'+run.id+' · '+formatDate(run.createdAt)}>
      <div className="row"><Status status={run.status}/>
        {!__STATIC__ && writable && waiting && <button className="btn" onClick={cancel}><Square/>Cancel</button>}
      </div>
    </Title>
    <nav className="tabs run-tabs" aria-label="Run details">{tabs.map(([key,name])=><a href={'#/run/'+run.id+'/'+key} key={key} aria-current={key===tab?'page':undefined}>{name}</a>)}</nav>
    {error && <Alert>{error}<button onClick={()=>{warn('');reload(retry+1)}}>Retry</button></Alert>}
    <Alert>{run.error}</Alert>
    {['summary','report'].includes(tab) && <SourcePanel run={current}/>}
    {tab==='summary' ? <Summary run={current}/> :
      tab==='compare' ? <HistoryComparison run={current} runs={runs}/> :
      !ready ? <Empty>{waiting?'Evidence will be available when the run ends.':'Loading evidence…'}</Empty> :
      tab==='report' ? <>
        <div className="toolbar"><h2>Release report</h2><span className="grow"/>{['html','json'].map(format=>
          <button key={format} className="btn" onClick={()=>download(current,format)}><Download/>{format.toUpperCase()}</button>)}</div>
        <Score run={current}/>
        <Explorer tab="report" run={current}/>
      </> :
      tab==='performance' ? <Performance run={current}/> :
      <Explorer key={tab+'/'+target} tab={tab} target={target} run={current}/>}
  </>
}
