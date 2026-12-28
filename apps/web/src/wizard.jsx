import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, Play, Globe2, Braces, Package, GitBranch, FileArchive } from 'lucide-react'
import { post, read, guide } from './data'
import { Alert, Title } from './ui'

const sources = [
  ['regression','Regression example','Compare a working baseline with a changed candidate.',Package],
  ['control','Control example','Compare the baseline with itself.',Package],
  ['zip','ZIP archives','Two reviewed archives, up to 5 MiB each.',FileArchive],
  ['github','GitHub refs','Two branches, tags or commits from one repository.',GitBranch]
]
export default function Wizard({ health, refresh }) {
  const [step,next]=useState(1)
  const [kind,select]=useState('api')
  const [project,name]=useState('')
  const [scenario,choose]=useState('regression')
  const [manifest,setManifest]=useState('')
  const [error,warn]=useState('')
  const [busy,submit]=useState(false)
  const [source,setSource]=useState({})
  const custom = scenario==='zip' || scenario==='github'
  const example = kind==='api' ? 'Atlas' : 'Waypost'
  const allowed = kind==='api' && health?.imports
  const set = (key,value)=>setSource({...source,[key]:value})
  useEffect(()=>{
    let stale=false
    read('/api/manifests/'+kind).then(data=>{
      if(!stale) setManifest(JSON.stringify(data,null,2))
    }).catch(e=>{ if(!stale) warn(e.message) })
    return ()=>{stale=true}
  },[kind])
  async function launch(e) {
    e.preventDefault()
    warn('')
    if (step===1) {
      if (custom && !allowed) return warn('Imports unavailable.')
      if (custom && !project.trim()) return warn('Name this validation project.')
      if (scenario==='zip' && [source.baseline, source.candidate].some(f=>!f || f.size>5*1024*1024)) return warn('Select two ZIP files up to 5 MiB each.')
      next(2)
      return
    }
    try {
      const values = { project:project.trim()||example,kind,scenario,manifest:JSON.parse(manifest) }
      let payload=values
      if(scenario==='github') Object.assign(values,source)
      if(scenario==='zip') {
        payload=new FormData()
        payload.set('request',JSON.stringify(values))
        for(const key of ['baseline','candidate']) payload.set(key,source[key])
      }
      submit(true)
      const run=await post('/api/runs',payload)
      location.hash='/run/'+run.id
      refresh()
    } catch (err) { warn(err.message); submit(false) }
  }
  return <>
    <Title title="New comparison" subtitle={step===1?'Step 1 of 2 · Choose a project and its sources.':'Step 2 of 2 · Review the validation manifest.'}/>
    <form className="panel wizard" onSubmit={launch}>
      {step===1 ? <>
        <h2>Application type</h2>
        <div className="pair">{[['api','HTTP API',Braces],['web','Website',Globe2]].map(([key,text,Icon])=>
          <button key={key} type="button" aria-pressed={kind===key} onClick={()=>{
            if(kind!==key){warn('');setManifest('');select(key);choose('regression');setSource({})}
          }}><Icon/>{text}</button>)}</div>
        <label>Project name<input maxLength={64} value={project} onChange={e=>name(e.target.value)} placeholder={custom?'Project name':example} required={custom}/></label>
        <h2>Version source</h2>
        <div className="pair">{sources.map(([key,text,description,Icon],index)=>
          <button key={key} type="button" disabled={index>1&&!allowed} aria-pressed={scenario===key} onClick={()=>{if(scenario!==key){choose(key);setSource({})}}}>
            <Icon/><div>{text}<small>{description}</small></div>
          </button>)}</div>
        {!allowed && <p>{kind==='web' ? 'Website comparisons currently support the Waypost example only.' :
          'API imports need Docker isolation and --trusted-imports. '+(health?.importsReason||'')}</p>}
        {custom && <p>Provide a Node.js server.mjs listening on 0.0.0.0:3000 with built-in modules only. <a href={guide}>See requirements ↗</a></p>}
        {scenario==='github' && <>
          {['repository','baselineRef','candidateRef'].map((key,i)=><label key={key}>{['GitHub repository','Baseline ref','Candidate ref'][i]}<input required placeholder={['owner/repo','main','feature'][i]} value={source[key]||''} onChange={e=>set(key,e.target.value.trim())}/></label>)}
        </>}
        {scenario==='zip' && <div className="pair">
          {['baseline','candidate'].map(key=><label key={key}>{key} ZIP<input type="file" required accept=".zip" onChange={e=>set(key,e.target.files[0])}/></label>)}
        </div>}
      </> : <>
        <h2>{project.trim()||example} · {sources.find(s=>s[0]===scenario)[1]}</h2>
        <p>Set application paths, expected behavior and budgets in the JSON test plan. Do not enter secrets. <a href={guide}>Manifest guide ↗</a></p>
        <label>checkit.json<textarea required rows={18} value={manifest} spellCheck={false} onChange={e=>setManifest(e.target.value)}/></label>
        {custom && <label className="ack"><input type="checkbox" required/>I reviewed both sources and authorize running them in local Docker containers.</label>}
      </>}
      <Alert>{error}</Alert>
      <div className="row">
        {step===2 && <button className="btn" type="button" disabled={busy} onClick={()=>{next(1);warn('')}}><ArrowLeft/>Back</button>}
        <div className="grow"/>
        <button className="btn primary" disabled={!manifest||busy} type="submit">{step===1 ? <>Configure tests <ArrowRight/></> : <><Play/>{busy?'Launching…':'Launch validation'}</>}</button>
      </div>
    </form>
  </>
}
