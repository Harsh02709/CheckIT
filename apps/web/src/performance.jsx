import { useState } from 'react'
import { measured } from './history.js'
import './performance.css'

const sides = ['baseline','candidate']
const latency = value => Number.isFinite(value) ? value.toFixed(3) + ' ms' : '—'
const percent = value => Number.isFinite(value) ? Number(value.toFixed(3)) + '%' : '—'

function Samples({metrics}) {
  const [index, select] = useState(0)
  const series = sides.map(side => metrics[side].samples ?? [])
  const count = Math.max(...series.map(values=>values.length))
  if (count < 2) return null
  const max = Math.max(...series.flat(),0.001)
  const x = i => i/(count-1)*640
  const y = ms => 125-120*ms/max
  const inspect = event => {
    const bounds = event.currentTarget.getBoundingClientRect()
    const fraction = (event.clientX-bounds.left)/bounds.width
    select(Math.max(0,Math.min(count-1,Math.round(fraction*(count-1)))))
  }
  return <div className="chart">
    <div className="row">
      <h3>Response time by sample</h3>
      <div className="grow"/>
      <code>Sample {index+1} / {count}</code>
    </div>
    <div className="row legend">
      {series.map((samples,i)=><span key={i}>{i?'Candidate B':'Baseline A'} · {latency(samples[index])}</span>)}
    </div>
    <small>{latency(max)}</small>
    <svg viewBox="0 0 640 130" preserveAspectRatio="none" role="img" aria-label="Request latency in milliseconds by sample"
      onPointerMove={inspect} onPointerDown={inspect}>
      {[5,65,125].map(y=><path key={y} d={'M0 '+y+'H640'} stroke="var(--edge)" strokeDasharray="4 3"/>)}
      <path d={'M'+x(index)+' 0V130'} stroke="var(--quiet)" strokeDasharray="3 3"/>
      {series.map((samples,i)=><g key={i} stroke={i?'var(--PASS)':'var(--RUNNING)'}>
        <polyline points={samples.map((ms,j)=>x(j)+','+y(ms)).join(' ')} fill="none"
          vectorEffect="non-scaling-stroke" strokeWidth={2} strokeDasharray={i?'':'6 3'}/>
        {Number.isFinite(samples[index]) &&
          <circle cx={x(index)} cy={y(samples[index])} r={3.4} strokeWidth={2} fill="var(--panel)"/>}
      </g>)}
    </svg>
    <small>0 ms</small>
    <input type="range" aria-label="Inspect latency sample" min="1" max={count} value={index+1}
      aria-valuetext={'Sample '+(index+1)+', baseline '+latency(series[0][index])+', candidate '+latency(series[1][index])}
      onChange={event=>select(Number(event.target.value)-1)}/>
  </div>
}

export default function Measurements({run}) {
  const {metrics} = run
  const workload = run.manifest?.performance
  const result = measured(run)
  const stats = [
    ['Requests',m=>m.count], ['Errors',m=>m.errors],
    ['Error rate',m=>percent(m.count ? 100*m.errors/m.count : null)],
    ['Median',m=>latency(m.p50)], ['p95',m=>latency(m.p95)], ['p99',m=>latency(m.p99)]
  ]
  return <section className="panel performance">
    {workload && <div className="workload">
      <div>
        <small>Workload per version</small>
        <b>{workload.count} requests · up to {workload.rps}/s</b>
        <code>GET {workload.path}</code>
      </div>
      <div>
        <small>p95 change</small>
        <b>{result ? (result.increase>0?'+':'')+latency(result.increase) : 'Unavailable'}</b>
        <small>Allowed increase · {workload.maxP95IncreaseMs} ms</small>
      </div>
      <div>
        <small>Candidate error rate</small>
        <b>{percent(metrics.candidate.errorPercent)}</b>
        <small>Allowed rate · {workload.maxErrorPercent ?? 0}%</small>
      </div>
    </div>}
    <Samples metrics={metrics}/>
    <div className="scroll"><table aria-label="Latency and reliability">
      <thead><tr><th>Metric</th><th>Baseline A</th><th>Candidate B</th></tr></thead>
      <tbody>{stats.map(([key,format])=><tr key={key}><th scope="row">{key}</th>
        {sides.map(side=><td key={side}>{format(metrics[side])}</td>)}</tr>)}</tbody>
    </table></div>
    <p className="note">A dash indicates an unavailable measurement. The p95 needs 20 samples and p99 needs 100.
      {!result && ' A p95 change requires two complete workloads and a reliable baseline.'}</p>
  </section>
}
