import { useEffect, useRef, useState } from 'react'
import { Download, Search } from 'lucide-react'
import { Loading } from './identity'
import Measurements from './performance.jsx'
import { Status, Empty } from './ui'
import { changes } from './diff'
import { screenshot, trace } from './report'
import { expectation } from './observations'
import './evidence.css'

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
  const diff=changes(check.baseline,check.candidate,51,true)
  return <div className="fields">
    {diff.length ? <>
      <h3>Changed fields{diff.length>50?' · first 50 only':''}</h3>
      <table aria-label="Changed fields">
        <thead><tr><th>Field</th><th>Baseline A</th><th>Candidate B</th></tr></thead>
        <tbody>{diff.slice(0,50).map(({path,message,before,after})=><tr key={path}>
          <th scope="row"><code>{path||'Response'}</code><small>{message}</small></th>
          <td><code>{before}</code></td><td><code>{after}</code></td>
        </tr>)}</tbody>
      </table>
    </> : <small>No field changes.</small>}
  </div>
}
function Difference({check}) {
  const [image,show] = useState(null)
  const [failed,fail] = useState(false)
  useEffect(()=>{
    let stale=false
    import('./changed-pixels.js').then(({highlight})=>highlight(check))
      .then(url=>{ if (!stale) show(url) })
      .catch(()=>{ if (!stale) fail(true) })
    return ()=>{ stale=true }
  },[check])
  if (failed) return <p role="alert">Could not reproduce the recorded pixel comparison in this browser. Use the original screenshots for review.</p>
  if (!image) return <Loading>Comparing recorded screenshots…</Loading>
  return <figure className="pixel-map">
    <figcaption>
      <span>{check.changedPixels.toLocaleString()} changed pixels highlighted on the candidate</span>
      <a href={image} download={'changes-'+(check.index+1)+'.png'}><Download size={14}/> Save difference</a>
    </figcaption>
    <img src={image} alt={'Highlighted changes for '+check.name}/>
  </figure>
}
function Screenshots({check}) {
  const [mode,change]=useState('pair')
  const [position,set]=useState(50)
  const visual=check.category==='visual'&&screenshot(check.baseline)&&screenshot(check.candidate)
  return <>
    {visual && <div className="switch split">
      <button aria-pressed={mode==='pair'} onClick={()=>change('pair')}>Side by side</button>
      <button aria-pressed={mode==='overlay'} onClick={()=>change('overlay')}>Overlay</button>
      {Number.isSafeInteger(check.changedPixels) &&
        <button aria-pressed={mode==='diff'} onClick={()=>change('diff')}>Difference</button>}
    </div>}
    {mode==='diff' && visual ? <Difference check={check}/> : mode==='overlay' && visual ? <div className="overlay-images">
      <label>Baseline A · {position}%<input type="range" value={position} aria-label="Visible baseline width" onChange={e=>set(Number(e.target.value))}/>Candidate B</label>
      <div>
        <img src={check.candidate} alt="Candidate"/>
        <img src={check.baseline} alt="Baseline" style={{clipPath:'inset(0 '+(100-position)+'% 0 0)'}}/>
        <span style={{left:position+'%'}}/>
      </div>
    </div> : <div className="pair">{variants.map(key=><Observation key={key} check={check} version={key}/>)}</div>}
  </>
}
function Evidence({run,check,expand,selected}) {
  const heading=useRef(null)
  useEffect(()=>{
    if (!selected) return
    heading.current.focus({preventScroll:true})
    heading.current.scrollIntoView({block:'start'})
  },[selected])
  const expected = expectation(run,check)
  return <details className={'panel evidence'+(selected?' targeted':'')} open={expand}>
    <summary ref={heading}><Status status={check.status}/><b>{check.name}</b><span className="grow"/><small>{check.category} · {check.blocking?'Required':'Advisory'}</small></summary>
    <p>{check.message}</p>
    {expected && <details className="expected">
      <summary>Expected <code>{expected.title}</code></summary>
      <pre>{JSON.stringify(expected.details,null,2)}</pre>
    </details>}
    {['api','contract'].includes(check.category)&&<FieldsChanged check={check}/>}
    {check.category==='visual' ? <Screenshots check={check}/> :
      <details className="raw-evidence">
        <summary>{check.category==='browser' ? 'Journey details and traces' : 'Technical details'}</summary>
        <div className="pair">{variants.map(key=><Observation key={key} check={check} version={key}/>)}</div>
      </details>}
  </details>
}
export function Explorer({run,tab,target}) {
  const {checks}=run
  const selected=tab==='tests' && /^(0|[1-9]\d*)$/.test(target) ? checks[Number(target)] : null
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
    {tab==='visual'&&<p>Check the highlighted changes. Visual differences alone never block a release.</p>}
    {tab==='diff'&&<p>Compare the current response (A) with the proposed response (B).</p>}
    {tab==='tests' && target!==undefined && !selected && <Empty>That evidence reference is unavailable. Showing all checks.</Empty>}
    {filtered.length ? filtered.map(check=><Evidence key={checks.indexOf(check)} run={run} check={check}
      selected={check===selected} expand={selected?check===selected:tab!=='tests'||check.status!=='PASS'}/>) : <Empty>No matching evidence.</Empty>}
  </>
}
export function Performance({run}) {
  return <>
    {run.metrics?.baseline && run.metrics?.candidate
      ? <Measurements run={run}/> : <Empty>No performance measurements available.</Empty>}
    {run.checks.filter(c=>c.category==='performance').map((check,i)=><Evidence key={i} run={run} check={check} expand/>)}
  </>
}
