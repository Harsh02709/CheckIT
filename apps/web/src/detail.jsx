import SourcePanel from './source-panel'
import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, ChevronRight, Download, Square, CircleCheck, CircleSlash, CircleX, Info, TriangleAlert, MinusCircle, ListTree } from 'lucide-react'
import { read, post, active, duration, formatDate, kinds, label } from './data'
import { download } from './report'
import { evidencePath, referenced } from './observations'
import { coverage } from './coverage'
import { decisionSummary, findingName, findingReason } from './findings'
import { Alert, Title, Status, Empty } from './ui'
import { Byline, Loading } from './identity'
import HistoryComparison from './history.jsx'
import { Explorer, Performance } from './evidence'
import './detail.css'

const icons = { PASS: CircleCheck, FAIL: CircleX, INCONCLUSIVE: CircleSlash, ERROR: TriangleAlert, CANCELLED: MinusCircle }

function Findings({run, checks, title, tone}) {
  if (!checks.length) return null
  return <section className={'findings ' + tone}>
    <h3>{title}</h3>
    <ul>{checks.map(check => {
      const id = 'reason-' + run.checks.indexOf(check)
      return <li key={id}>
        <a href={evidencePath(run, check)} aria-describedby={id}>{findingName(check)}</a>
        <span id={id}>{findingReason(run, check)}</span>
        <ChevronRight size={16} aria-hidden="true"/>
      </li>
    })}</ul>
  </section>
}

function Score({run}) {
  if (active(run)) {
    const stages = run.stages ?? []
    const latest = stages.at(-1)
    return <div className="panel score">
      <h2>Validation progress</h2>
      <div role="status">
        <p>{run.status === 'QUEUED' ? 'Waiting for a worker.' : latest?.name || 'Starting the comparison…'}</p>
        <small>{stages.filter(s=>s.status!=='RUNNING').length} stages finished</small>
      </div>
      <Byline/>
    </div>
  }

  const { title, reason, passed, total, failed, incomplete, advisory } = decisionSummary(run)
  const { missing, skipped } = coverage(run)
  const Icon = icons[run.status] ?? Info
  return <section className="panel score verdict">
    <div className="verdict-top">
      <h2 className="eyebrow">Release readiness</h2>
      <small>{kinds[run.scenario]} · {label(run.kind)} · {duration(run.durationMs)}</small>
    </div>
    <div className="decision" data-status={run.status}>
      <Icon aria-hidden="true"/>
      <div>
        <strong>{title}</strong>
        <p>{reason}</p>
      </div>
    </div>
    <Findings run={run} checks={failed} title="Blocks release" tone="blocking"/>
    <Findings run={run} checks={incomplete} title="Incomplete checks" tone="uncertain"/>
    <Findings run={run} checks={advisory} title="For review only" tone="advisory"/>
    {missing===null && ['ERROR','CANCELLED'].includes(run.status) && <p>Plan coverage unavailable.</p>}
    {[[missing,'Missing evidence'],[skipped,'Skipped checks']].map(([items,name])=>items?.length
      ? <details className="coverage" key={name}><summary>{name} · {items.length}</summary>
        <ul>{items.map((text,i)=><li key={i}>{text}</li>)}</ul></details>
      : null)}
    <div className="verdict-bottom">
      {total ? <>
        <span>{passed} of {total} recorded checks passed</span>
        <a href={'#/run/' + run.id + '/tests'}>View all checks <ArrowRight size={15}/></a>
      </> : 'No checks recorded.'}
    </div>
  </section>
}

function Summary({run}) {
  return <>
    <Score run={run}/>
    <details className="panel technical-details" open={active(run) || run.status === 'ERROR'}>
      <summary><ListTree size={17}/>Technical details</summary>
      <div className="stages">
        <Alert>{run.error}</Alert>
        <SourcePanel run={run}/>
        <h2>Execution log</h2>
        {run.stages?.length ? run.stages.map((s,i)=><div key={i}>
          <div className="row"><Status status={s.status}/><b>{s.name}</b><span className="grow"/><code>{s.status==='RUNNING'?'…':duration(s.durationMs)}</code></div>
          {s.message && <p>{s.message}</p>}
          {!active(run) && referenced(run,s).map((check,j)=>
            <a key={j} className="stage-link evidence-link" href={evidencePath(run,check)}>
              <span className={check.status}>{check.status}</span> {check.name}
            </a>)}
        </div>) : <Empty>{active(run)?'Waiting for stage updates…':'No stages recorded.'}</Empty>}
      </div>
    </details>
  </>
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
    {tab!=='summary' && <Alert>{run.error}</Alert>}
    {tab==='report' && <SourcePanel run={current}/>}
    {tab==='summary' ? <Summary run={current}/> :
      tab==='compare' ? <HistoryComparison run={current} runs={runs}/> :
      !ready ? <Loading>{waiting?'Evidence will be available when the run ends.':'Loading evidence…'}</Loading> :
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
