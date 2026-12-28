import { useState } from 'react'
import { ArrowRight, Plus, Search, ChevronRight, History, Clock3, ListChecks } from 'lucide-react'
import { active, duration, label, kinds, matches, formatDate, tally } from './data'
import { Empty, Kind, Status, Title, Install } from './ui'
import Pipeline from './pipeline'

function Spotlight({run}) {
  const scores = tally(run?.checks)
  return <section className="panel spotlight">
    <div>
      <div className="eyebrow">{run ? 'Latest comparison' : 'Getting started'}</div>
      {run ? <>
        <div className="row"><h2>{run.project}</h2><Status status={run.status}/></div>
        <p><code>#{run.id}</code> · {label(run.kind)} · {kinds[run.scenario]} {['control','regression'].includes(run.scenario) && 'example'}</p>
        <div className="stats">{active(run) ?
          <><Clock3/>{run.stages.at(-1)?.name||run.status}</> :
          <><ListChecks/>{scores.passed}/{scores.total} passed <Clock3/>{duration(run.durationMs)}</>}</div>
        <a className="btn" href={'#/run/'+run.id}>View run <ArrowRight/></a>
      </> : <>
        <h2>Run your first comparison</h2>
        <p>Try a sample API or website to review test evidence and see how a change affects a release.</p>
        {!__STATIC__ && <a className="btn" href="#/new">Choose a project <ArrowRight/></a>}
      </>}
    </div>
    <Pipeline stages={run?.stages}/>
  </section>
}

export default function Overview({runs, history}) {
  const [query, search] = useState('')
  const [kind, choose] = useState('')
  const [filter, setFilter] = useState('')
  const filtered = runs.filter(r=>(!kind || r.kind===kind) && (!filter || r.status===filter) && matches(r,query))
  return <>
    <Title title={history ? 'Run history' : 'Overview'} subtitle={history ? 'Search past validations and compare their evidence.' : 'Track release decisions across your projects.'}>
      {__STATIC__ ? <Install/> : <a className="btn primary" href="#/new"><Plus/>New comparison</a>}
    </Title>
    {!history && <Spotlight run={runs[0]}/>}
    <div className="toolbar">
      {history ? <>
        <label className="finder"><Search/><input type="search" placeholder="Search runs" aria-label="Search history" value={query} onChange={e=>search(e.target.value)}/></label>
        <select value={filter} onChange={e=>setFilter(e.target.value)} aria-label="Status">
          <option value="">All statuses</option>
          {Array.from(new Set(runs.map(r=>r.status))).map(s=><option key={s}>{s}</option>)}
        </select>
      </> : <h2>Recent runs</h2>}
      <div className="grow"/>
      <div className="switch">
        {['','api','web'].map(k=><button key={k} aria-pressed={kind === k} onClick={()=>choose(k)}>{k ? label(k) : 'All'}</button>)}
      </div>
    </div>
    <section className="panel scroll">
      {!filtered.length ? <Empty>{runs.length ? 'No matching runs.' : 'No runs recorded yet.'}</Empty> :
        <table className="runs">
          <thead><tr>{['Project', 'Run', 'Decision', 'Checks passed', 'Duration', 'Created', ''].map(h=><th key={h}>{h}</th>)}</tr></thead>
          <tbody>{filtered.slice(0,history ? undefined : 5).map(run=>{
            const {passed,total}=tally(run.checks)
            return <tr key={run.id}>
              <td><a className="project" href={'#/run/'+run.id}><Kind kind={run.kind}/><div><b>{run.project}</b><small>{label(run.kind)} · {kinds[run.scenario]}</small></div></a></td>
              <td><code>#{run.id}</code></td>
              <td><Status status={run.status}/></td>
              <td><span className="meter">{total ? passed + ' / ' + total : '—'}</span></td>
              <td>{active(run)?'—':duration(run.durationMs)}</td>
              <td><time dateTime={run.createdAt}>{formatDate(run.createdAt)}</time></td>
              <td><ChevronRight size={15}/></td>
            </tr>
          })}</tbody>
        </table>}
    </section>
    {!history && !!runs.length && <a className="history-link" href="#/history"><History size={15}/>View all runs <ArrowRight size={14}/></a>}
  </>
}
