import SourcePanel from './source-panel'
import { useState } from 'react'
import { ArrowUpRight, Info } from 'lucide-react'
import { active, duration, formatDate, kinds, label, tally } from './data'
import { Status, Empty } from './ui'
import { compareHistory, historyOptions, measured, suggestedRun } from './history.js'
import { evidencePath } from './observations'
import './history.css'

function RunCard({run, title}) {
  const { passed, total } = tally(run.checks)
  return <article className="panel">
    <div className="row">
      <span className="eyebrow">{title} · #{run.id}</span>
      <Status status={run.status}/>
    </div>
    <a href={'#/run/'+run.id} aria-label={'Open run #'+run.id+' · '+run.project}>{run.project} <ArrowUpRight size={16}/></a>
    <p>{formatDate(run.createdAt)} · {kinds[run.scenario]} · {duration(run.durationMs)}</p>
    {run.error ? <p>{run.error}</p> : <p>{total ? passed+' of '+total+' checks passed' : 'No checks recorded'}</p>}
    <SourcePanel run={run}/>
  </article>
}

function Explanation({reason, differences}) {
  return <div className="panel history-note">
    <div className="row"><Info/><b>{reason}</b></div>
    <p>Check results and performance changes are compared only for matching runs.</p>
    {!!differences?.length && <>
      <h3>Plan changes from the selected run{differences.length > 8 && ' · first 8 only'}</h3>
      {differences.slice(0,8).map(({path,message}) =>
        <div key={path} className="row"><code>{path}</code><span>{message}</span></div>)}
    </>}
  </div>
}

function Outcome({check,run}) {
  return <td>
    <a className="evidence-link" href={evidencePath(run,check)}
      aria-label={'Open '+check.name+' · '+check.status+' in run #'+run.id}>
      <Status status={check.status}/>
    </a>
    {check.status !== 'PASS' && <small>{check.message}</small>}
  </td>
}

function Outcomes({rows, changed, selected, current, onlyChanges, filter}) {
  return <>
    <div className="toolbar">
      <h2>Check outcomes</h2>
      <div className="grow"/>
      <div className="switch">
        <button aria-pressed={!onlyChanges} onClick={()=>filter(false)}>All {rows.length}</button>
        <button aria-pressed={onlyChanges} onClick={()=>filter(true)}>Changed {changed}</button>
      </div>
    </div>
    <div className="panel scroll">
      {onlyChanges && !changed ? <Empty>No check outcomes changed.</Empty> :
        <table aria-label="Check outcomes">
          <thead><tr><th>Check</th><th>Selected #{selected.id}</th><th>This run #{current.id}</th></tr></thead>
          <tbody>{rows.filter(row=>!onlyChanges || row.changed).map(({key,before,after,changed})=>
            <tr key={key} className={changed?'changed':''}>
              <th scope="row">{after.name}<small>{after.category}{Number.isInteger(after.index) && after.category!=='performance' && ' #'+(after.index+1)} · {after.blocking?'Required':'Advisory'}</small></th>
              <Outcome check={before} run={selected}/><Outcome check={after} run={current}/>
            </tr>)}</tbody>
        </table>}
    </div>
  </>
}

const percent = n => Number(n.toFixed(2)) + '%'
const ms = n => Number(n.toFixed(3)) + ' ms'
const signed = n => (n > 0 ? '+' : n < 0 ? '−' : '') + ms(Math.abs(n))

function Measurements({selected,current}) {
  const left = measured(selected), right = measured(current)
  const plan = current.manifest.performance
  if (!left || !right) return <div className="panel history-note">
    <b>Performance comparison unavailable</b>
    <p>Both runs need complete workloads, at least 20 requests per version and a reliable baseline.</p>
  </div>
  const metrics = [
    ['Baseline p95', m=>ms(m.baseline)],
    ['Candidate p95', m=>ms(m.candidate)],
    ['p95 change within run', m=>signed(m.increase)],
    ['Baseline error rate', m=>percent(m.baselineErrors)],
    ['Candidate error rate', m=>percent(m.candidateErrors)],
  ]
  return <>
    <div className="toolbar"><h2>Performance</h2><code>GET {plan.path}</code></div>
    <div className="panel scroll">
      <div className="history-budget">
        <b>Candidate p95 across runs · {signed(right.candidate - left.candidate)}</b>
        <p>{plan.count} requests per version at up to {plan.rps}/s. Each run allows up to {plan.maxP95IncreaseMs} ms of p95 increase from baseline and an error rate of {plan.maxErrorPercent ?? 0}%.</p>
      </div>
      <table aria-label="Performance measurements">
        <thead><tr><th>Metric</th><th>Selected #{selected.id}</th><th>This run #{current.id}</th></tr></thead>
        <tbody>{metrics.map(([name,format])=><tr key={name}>
          <th scope="row">{name}</th><td>{format(left)}</td><td>{format(right)}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </>
}

export default function HistoryComparison({run,runs}) {
  const options = historyOptions(run,runs)
  // Preserve the exact pair and filter on Back from an evidence link.
  // Only numeric IDs and a flag belong in this navigation entry.
  const [view, setView] = useState(()=>{
    const saved = window.history.state?.comparison
    return saved?.runId===run.id ? saved : {
      runId:run.id, id:String(suggestedRun(run,options)?.id ?? ''), onlyChanges:false
    }
  })
  const {id,onlyChanges}=view
  function choose(id,onlyChanges=false) {
    const comparison = {runId:run.id,id,onlyChanges}
    window.history.replaceState({...window.history.state,comparison},'')
    setView(comparison)
  }
  if (active(run)) return <Empty>Wait for this run to finish before comparing results.</Empty>
  if (!options.length) return <Empty>There are no other finished {label(run.kind)} runs to compare.</Empty>
  const selected = options.find(r=>String(r.id)===id)
  const comparison = selected && compareHistory(selected,run)
  return <section className="history-comparison">
    <div className="toolbar">
      <h2>Compare runs</h2><div className="grow"/>
      <select aria-label="Choose a run to compare" value={selected ? id : ''} onChange={e=>choose(e.target.value)}>
        <option value="">Choose a run…</option>
        {options.map(r=><option value={r.id} key={r.id}>#{r.id} · {r.project} · {r.status} · {formatDate(r.createdAt)}</option>)}
      </select>
    </div>
    {!selected ? <Empty>{id ? 'That run is no longer in history. Choose another run.' : 'Choose another run to review the two releases together.'}</Empty> : <>
      <div className="pair">
        <RunCard run={selected} title="Selected"/>
        <RunCard run={run} title="This run"/>
      </div>
      {comparison.reason ? <Explanation {...comparison}/> : <>
        <Outcomes {...comparison} selected={selected} current={run} onlyChanges={onlyChanges} filter={value=>choose(id,value)}/>
        <Measurements selected={selected} current={run}/>
      </>}
    </>}
  </section>
}
