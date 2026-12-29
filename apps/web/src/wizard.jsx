import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Play, Globe2, Braces, Package, GitBranch, FileArchive } from 'lucide-react'
import { strictJson } from '../../../runners/strict-json.mjs'
import Plan from './plan'
import { loadProjects, saveProject, removeProject } from './profiles'
import { post, read, repo } from './data'
import { Alert, Title } from './ui'

const sources = [
  ['regression','Regression example','Compare a working baseline with a changed candidate.',Package],
  ['control','Control example','Compare the baseline with itself.',Package],
  ['zip','ZIP archives','Two reviewed archives, up to 5 MiB each.',FileArchive],
  ['github','GitHub refs','Two branches, tags or commits from one repository.',GitBranch]
]
export default function Wizard({ health, refresh }) {
  const files=useRef(null)
  const [step,next]=useState(1)
  const [kind,select]=useState('api')
  const [project,name]=useState('')
  const [projects,list]=useState([])
  const [profile,apply]=useState(null)
  const [saved,savedAs]=useState('')
  const [scenario,choose]=useState('regression')
  const [manifest,setManifest]=useState('')
  const [error,warn]=useState('')
  const [busy,submit]=useState(false)
  const [source,setSource]=useState({})
  const custom = scenario==='zip' || scenario==='github'
  const example = kind==='api' ? 'Atlas' : 'Waypost'
  const website = kind==='web'
  const allowed = website ? health?.webImports : health?.imports
  const blocked = website ? health?.webImportsReason : health?.importsReason
  const set = (key,value)=>setSource({...source,[key]:value})
  const projectName=project.trim()||example
  useEffect(()=>{
    try { list(loadProjects()) }
    catch(e) { warn(e.message) }
  },[])
  useEffect(()=>{
    if (profile) return
    let stale=false
    read('/api/manifests/'+kind).then(data=>{
      if(!stale) setManifest(JSON.stringify(data,null,2))
    }).catch(e=>{ if(!stale) warn(e.message) })
    return ()=>{stale=true}
  },[kind,profile])
  function load(value) {
    const entry=projects.find(p=>p.project===value)
    apply(entry||null)
    setSource({})
    for (const file of files.current?.elements ?? []) file.value=''
    warn('')
    savedAs('')
    name(value)
    select(entry?.kind||'api')
    choose(entry?.scenario||'regression')
    setManifest(entry ? JSON.stringify(entry.manifest,null,2) : '')
  }
  function save(event) {
    if (!event.currentTarget.form.reportValidity()) return
    try {
      const values={project:projectName,kind,scenario,manifest:strictJson(manifest)}
      list(saveProject(values))
      apply(values)
      savedAs(manifest)
      warn('')
    } catch(e) {warn(e.message)}
  }
  function remove() {
    if (!confirm('Delete the saved plan for '+profile.project+'? Run history is preserved.')) return
    try {list(removeProject(profile.project));load('')}
    catch(e){warn(e.message)}
  }
  async function launch(e) {
    e.preventDefault()
    warn('')
    if (!health?.ok) return warn('Execution is unavailable until the controller recovers.')
    if (custom && !allowed) return warn('Imports unavailable.')
    if (step===1) {
      savedAs('')
      if (custom && !project.trim()) return warn('Name this validation project.')
      if (scenario==='zip' && [source.baseline, source.candidate].some(f=>!f?.size || f.size>5*1024*1024)) return warn('Select two ZIP files up to 5 MiB each.')
      next(2)
      return
    }
    try {
      const values = { project:projectName,kind,scenario,manifest:strictJson(manifest) }
      if (values.manifest?.kind!==kind || values.manifest.version!==1) throw Error('Expected a version 1 manifest for this project type.')
      const perf=values.manifest.performance
      if (perf && perf.count>perf.rps*6) throw Error('Performance workload exceeds six seconds per version.')
      let payload=values
      if(scenario==='github') {
        for(const [key,value] of Object.entries(source)) if(value) values[key]=value
      }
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
      {step===1 && <>
        {projects.length>0 && <div className="row">
          <label className="grow">Saved project
            <select value={profile?.project||''} onChange={e=>load(e.target.value)}>
              <option value="">Create a new project</option>
              {projects.map(entry=><option key={entry.project}>{entry.project}</option>)}
            </select>
          </label>
          {profile && <button type="button" className="btn" onClick={remove}>Delete saved plan</button>}
        </div>}
        <h2>Application type</h2>
        <div className="pair">{[['api','HTTP API',Braces],['web','Website',Globe2]].map(([key,text,Icon])=>
          <button key={key} type="button" aria-pressed={kind===key} onClick={()=>{
            if(kind!==key){warn('');setManifest('');apply(null);select(key);choose('regression');setSource({})}
          }}><Icon/>{text}</button>)}</div>
        <label>Project name<input maxLength={64} value={project} onChange={e=>name(e.target.value)} placeholder={custom?'Project name':example} required={custom}/></label>
        <h2>Version source</h2>
        <div className="pair">{sources.map(([key,text,description,Icon],index)=>
          <button key={key} type="button" disabled={index>1&&!allowed} aria-pressed={scenario===key} onClick={()=>{if(scenario!==key){choose(key);setSource({})}}}>
            <Icon/><div>{text}<small>{description}</small></div>
          </button>)}</div>
        {!allowed && <p>Imports need local Docker isolation. {blocked || 'Check the controller in Settings.'}</p>}
        {custom && <p>{website
          ? 'Provide index.html and local assets. You can build a single app.ts in the next step. External network access and server scripts are disabled.'
          : 'Provide a Node.js server.mjs listening on port 3000 with built-in modules only.'} <a href={repo+'/blob/main/docs/IMPORTS.md'}>See requirements ↗</a></p>}
        {scenario==='github' && <>
          {['repository','baselineRef','candidateRef'].map((key,i)=><label key={key}>{['GitHub repository','Baseline ref','Candidate ref'][i]}<input required placeholder={['owner/repo','main','feature'][i]} value={source[key]||''} onChange={e=>set(key,e.target.value.trim())}/></label>)}
          <div className="pair">
            {['baselineRoot','candidateRoot'].map((key,i)=>
              <label key={key}>{i===0?'Baseline':'Candidate'} directory (optional)
                <input maxLength={120} placeholder="Repository root" value={source[key]||''} onChange={e=>set(key,e.target.value.trim())}/>
              </label>)}
          </div>
          <p>Choose the folder containing {website?'index.html':'server.mjs'}. Leave both blank to test the root. Use full commit IDs to pin reviewed versions.</p>
        </>}
      </>}
      {scenario==='zip' && <fieldset ref={files} className="source-files" hidden={step!==1} disabled={step!==1}>
        <div className="pair">
          {['baseline','candidate'].map(key=><label key={key}>{key} ZIP<input type="file" required accept=".zip" onChange={e=>set(key,e.target.files[0])}/></label>)}
        </div>
      </fieldset>}
      {step===2 && <>
        <h2>{project.trim()||example} · {sources.find(s=>s[0]===scenario)[1]}</h2>
        {custom && <div className="source-review">
          <b>{scenario==='zip'?'Selected archives':source.repository}</b>
          <div className="pair">
            {['baseline','candidate'].map((side,index)=><div key={side}>
              <small>{index===0?'Baseline A':'Candidate B'}</small>
              {scenario==='zip' ? source[side].name : <code>{source[side+'Ref']} · /{source[side+'Root']||''}</code>}
            </div>)}
          </div>
        </div>}
        <p>Set application paths, expected behavior and budgets in the JSON test plan. Do not enter secrets. <a href={repo+'/blob/main/docs/MANIFEST.md'}>Manifest guide ↗</a></p>
        <Plan imported={custom} manifest={manifest} setManifest={setManifest}/>
        <div className="profile-edit">
          <div className="row">
            <button type="button" className="btn" onClick={save}>{projects.some(p=>p.project===projectName)?'Update saved project':'Save project'}</button>
            {saved && saved===manifest && <output>Saved locally</output>}
          </div>
          <small>Optional. Store this name, source type and non-secret plan on this browser only. Files and repository details are never saved in the project.</small>
        </div>
        {custom && <label className="ack"><input type="checkbox" required/>I reviewed both sources and authorize running them in isolated local Docker environments.</label>}
      </>}
      <Alert>{error}</Alert>
      <div className="row">
        {step===2 && <button className="btn" type="button" disabled={busy} onClick={()=>{next(1);warn('')}}><ArrowLeft/>Back</button>}
        <div className="grow"/>
        <button className="btn primary" disabled={!health?.ok||(step===1&&!manifest)||busy} type="submit">{step===1 ? <>Configure tests <ArrowRight/></> : <><Play/>{busy?'Launching…':'Launch validation'}</>}</button>
      </div>
    </form>
  </>
}
