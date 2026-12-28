import { useState } from 'react'
import { Download, Search } from 'lucide-react'
import { duration } from './data'
import { Status, Empty } from './ui'
import { changes } from './diff'
import { screenshot, trace } from './report'

const variants = ['baseline','candidate']
function Observation({check,version}) {
  const value = check[version]
  const traceUrl=check.traces?.[version]
  return <div>
    <h3>{version==='baseline' ? 'Baseline A' : 'Candidate B'}</h3>
    {check.category==='visual' ? screenshot(value)
      ? <a href={value} download={version+'.png'}><img src={value} alt={version+' screenshot'}/><Download size={14}/> Save PNG</a>
      : <Empty>Screenshot unavailable</Empty>
      : <pre>{JSON.stringify(value,null,2) ?? 'Unavailable'}</pre>}
    {check.category==='browser' && trace(traceUrl) && <a className="btn" href={traceUrl} download={version+'.zip'}><Download/>Playwright trace</a>}
  </div>
}
function FieldsChanged({check}) {
  const diff=changes(check.baseline,check.candidate,51)
  return <div className="fields">
    {diff.length ? <>
      <h3>Changed fields{diff.length>50?' · first 50 only':''}</h3>
      {diff.slice(0,50).map(({path,message})=><div key={path} className="row"><code>{path||'Response'}</code><small>{message}</small></div>)}
    </> : <small>No field changes.</small>}
  </div>
}
function Screenshots({check}) {
  const [split,change]=useState(false)
  const [position,set]=useState(50)
  const visual=check.category==='visual'&&screenshot(check.baseline)&&screenshot(check.candidate)
  return <>
    {visual && <div className="switch split">
      <button aria-pressed={!split} onClick={()=>change(false)}>Side by side</button>
      <button aria-pressed={split} onClick={()=>change(true)}>Overlay</button>
    </div>}
    {split&&visual ? <div className="overlay-images">
      <label>Baseline A · {position}%<input type="range" value={position} aria-label="Visible baseline width" onChange={e=>set(Number(e.target.value))}/>Candidate B</label>
      <div>
        <img src={check.candidate} alt="Candidate"/>
        <img src={check.baseline} alt="Baseline" style={{clipPath:'inset(0 '+(100-position)+'% 0 0)'}}/>
        <span style={{left:position+'%'}}/>
      </div>
    </div> : <div className="pair">{variants.map(key=><Observation key={key} check={check} version={key}/>)}</div>}
  </>
}
function Evidence({check,expand}) {
  return <details className="panel evidence" open={expand}>
    <summary><Status status={check.status}/><b>{check.name}</b><span className="grow"/><small>{check.category} · {check.blocking?'Required':'Advisory'}</small></summary>
    <p>{check.message}</p>
    {['api','contract'].includes(check.category)&&<FieldsChanged check={check}/>}
    <Screenshots check={check}/>
  </details>
}
export function Explorer({checks,tab}) {
  const [query,search]=useState('')
  const [status,select]=useState('')
  const filtered=checks.filter(c=>{
    if(tab==='diff' && !['api','contract'].includes(c.category)) return false
    if(tab==='visual' && c.category!=='visual') return false
    return (!status || c.status===status) && [c.category,c.name,c.message].join(' ').toLowerCase().includes(query.toLowerCase())
  })
  return <>
    <div className="toolbar">
      <label className="finder"><Search/><input type="search" aria-label="Filter checks" placeholder="Find a check" value={query} onChange={e=>search(e.target.value)}/></label>
      <select aria-label="Check result" value={status} onChange={e=>select(e.target.value)}>
        <option value="">All results</option>
        {Array.from(new Set(checks.map(c=>c.status))).map(s=><option key={s}>{s}</option>)}
      </select>
      <span className="grow"/><small>{filtered.length} checks</small>
    </div>
    {tab==='visual'&&<p>Visual differences are findings for review. Select a screenshot to download the original.</p>}
    {tab==='diff'&&<p>Changed fields are listed by JSON Pointer. Required assertions determine the verdict.</p>}
    {filtered.length ? filtered.map((check,i)=><Evidence key={check.name+i} check={check} expand={tab!=='tests'||check.status!=='PASS'}/>) : <Empty>No matching evidence.</Empty>}
  </>
}
function Chart({metrics}) {
  const series=variants.map(v=>metrics[v].samples||[])
  const max=Math.max(...series.flat(),1)
  const n=Math.max(...series.map(s=>s.length))
  if(n<2) return null
  return <div className="chart">
    <h3>Response time by sample</h3>
    <div className="row"><span>Baseline A</span><span>Candidate B</span></div>
    <small>{duration(max)}</small>
    <svg viewBox="0 0 640 130" preserveAspectRatio="none" role="img" aria-label="Request latency in milliseconds by sample">
      {[5,65,125].map(y=><path key={y} d={'M0 '+y+'H640'} stroke="var(--line)" strokeDasharray="4 3"/>)}
      {series.map((samples,i)=><polyline key={i} points={samples.map((s,j)=>j/(n-1)*640+','+(125-120*s/max)).join(' ')} stroke={i?'var(--PASS)':'var(--RUNNING)'} fill="none" vectorEffect="non-scaling-stroke" strokeWidth={2}/>)}
    </svg>
    <div className="row"><small>0 ms</small><div className="grow"/><small>{n} samples</small></div>
  </div>
}
export function Performance({metrics,checks}) {
  const stats = {
    Requests:m=>m.count,
    'Error rate':m=>m.count?(100*m.errors/m.count).toFixed(1)+'%':'—',
    'Median':m=>duration(m.p50), p95:m=>duration(m.p95), p99:m=>duration(m.p99)
  }
  return <>
    {metrics?.baseline&&metrics?.candidate ?
      <section className="panel scroll">
        <Chart metrics={metrics}/>
        <table><thead><tr><th>Metric</th><th>Baseline A</th><th>Candidate B</th></tr></thead>
          <tbody>{Object.entries(stats).map(([key,format])=><tr key={key}><td>{key}</td>{variants.map(v=><td key={v}>{format(metrics[v])}</td>)}</tr>)}</tbody>
        </table>
        <p className="note">A dash indicates an unavailable measurement. The p95 needs 20 samples and p99 needs 100.</p>
      </section> : <Empty>No performance measurements available.</Empty>}
    {checks.filter(c=>c.category==='performance').map((check,i)=><Evidence key={i} check={check} expand/>)}
  </>
}
