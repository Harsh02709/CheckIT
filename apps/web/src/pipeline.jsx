import { useState, useEffect } from 'react'

const groups = [
  ['Sources','Source intake','Import configuration','Archive extraction','Ingestion','Configuration'],
  ['Startup','Isolated startup','Build','Preparation','Readiness'],
  ['Checks','Functional','Contract','Browser','Accessibility','Visual','Performance'],
  ['Report','Evidence','Report']
]
const colors = { PASS:'#72e4bc', FAIL:'#ff827a', ERROR:'#ff827a', RUNNING:'#85b6ff', INCONCLUSIVE:'#ffd083', SKIPPED:'#939cae', CANCELLED:'#939cae' }
function groupsFor(stages) {
  return groups.map(([name,...names])=>{
    const items = stages.filter(stage=>names.includes(stage.name))
    const status = ['ERROR','FAIL','RUNNING','INCONCLUSIVE','CANCELLED','PASS','SKIPPED'].find(s=>items.some(i=>i.status===s))
    return {name,status}
  })
}

// An orthographic view of the grouped validation stages, with a static
// isometric projection for small screens and motion-sensitive displays.
export default function Pipeline({stages=[]}) {
  const [project,setProject]=useState(null)
  useEffect(()=>{
    if (matchMedia('(prefers-reduced-motion: reduce), (max-width: 800px)').matches || navigator.hardwareConcurrency < 4 || navigator.connection?.saveData) return
    let disposed = false
    import('./projection').then(mod=>{ if (!disposed) setProject(()=>mod.project) }).catch(()=>{ /* retain SVG projection */ })
    return ()=>{ disposed=true }
  },[])
  const [angle,rotate]=useState(0)
  return <div className="diagram" onPointerMove={event=>{
    if (project) rotate((event.clientX-event.currentTarget.getBoundingClientRect().left)/event.currentTarget.clientWidth - 0.5)
  }} onPointerLeave={()=>rotate(0)}>
    <svg viewBox="0 0 460 170" role="img" aria-label="Validation stages">
      <path d="M0 86H460" stroke="currentColor" strokeDasharray="4 4" opacity=".48"/>
      {groupsFor(stages).map(({name,status},i)=>{
        const color=colors[status] || '#8991a6'
        const box=project ? project(angle) : ['0,-21 38,0 0,21 -38,0','-38,0 0,21 0,31 -38,10','0,21 38,0 38,10 0,31']
        return <g key={name} transform={'translate('+(65+i*110)+',77)'}>
          <title>{name} · {status || 'Pending'}</title>
          {[12,0,-12].map(y=><g transform={'translate(0,'+y+')'} key={y}>
            {box.map((points,j)=><g key={j}><polygon points={points} fill="var(--panel)"/><polygon points={points} fill={color} stroke={color} strokeWidth=".95" fillOpacity={(y===-12?.5:.12) + (j===2?.12:0)}/></g>)}
          </g>)}
          <text textAnchor="middle" y="69" fill="var(--ink)" fontSize="12">{name}</text>
          <text textAnchor="middle" y="-53" fontSize="10" fontFamily="var(--mono)" fill={status?'var(--'+status+',var(--muted))':'var(--muted)'}>{status}</text>
        </g>
      })}
    </svg>
  </div>
}
