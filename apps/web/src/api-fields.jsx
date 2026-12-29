import { useEffect, useRef, useState } from 'react'
import { Braces, Plus, Trash2 } from 'lucide-react'
import { assertions, contractResponses, maxChecks, parseAssertion, types } from './api-plan.js'
import './api-fields.css'

const string=value=>typeof value==='string' ? value : ''

function Assertions({test,index,apply,close}) {
  const dialog=useRef(null)
  const [draft,set]=useState(()=>Object.fromEntries(assertions.map(([key])=>[
    key,{enabled:key in test,text:key in test ? JSON.stringify(test[key],null,2) : ''}
  ])))
  useEffect(()=>{ dialog.current.showModal() },[])
  const update=(key,patch)=>set({...draft,[key]:{...draft[key],...patch}})
  function save() {
    const next={...test}
    for (const [key] of assertions) {
      const {enabled,text}=draft[key]
      if (enabled) {
        const {value,error}=parseAssertion(key,text)
        if (error) {
          dialog.current.querySelector('#assert-'+key).reportValidity()
          return
        }
        next[key]=value
      } else delete next[key]
    }
    apply(next)
    dialog.current.close()
  }
  return <dialog ref={dialog} className="api-assertions" aria-labelledby="assert-title" onClose={close}>
    <h2 id="assert-title">Response assertions · Check {index+1}</h2>
    <p>Match the entire JSON response or use dotted fields like <code>items.0.id</code>. Optional fields are checked only when present.</p>
    <p>Types · {types.join(', ')}</p>
    <div className="assert-grid">
      {assertions.map(([key,label,example])=>{
        const {enabled,text}=draft[key]
        const error=enabled && parseAssertion(key,text).error
        return <div key={key}>
          <label className="ack">
            {/* Enter on a checkbox would otherwise submit the enclosing launch form. */}
            <input type="checkbox" checked={enabled} onKeyDown={e=>{if(e.key==='Enter') e.preventDefault()}}
              onChange={e=>update(key,{enabled:e.target.checked})}/>
            {label}
          </label>
          <textarea id={'assert-'+key} aria-label={label+' JSON'} placeholder={example}
            rows={4} spellCheck={false} disabled={!enabled} required={enabled} value={text}
            aria-invalid={!!error} aria-describedby={error?'error-'+key:undefined}
            ref={input=>input?.setCustomValidity(error||'')} onChange={e=>update(key,{text:e.target.value})}/>
          {error && <div className="assert-error" id={'error-'+key}>{error}</div>}
        </div>
      })}
    </div>
    <div className="row">
      <div className="grow"/>
      <button type="button" onClick={()=>dialog.current.close()}>Cancel</button>
      <button type="button" className="btn primary" onClick={save}>Apply assertions</button>
    </div>
  </dialog>
}

export default function ApiFields({plan,set,validate}) {
  const {tests,openapi}=plan
  const section=useRef(null)
  const [editing,edit]=useState(null)
  const replace=(index,value)=>set('tests',tests.map((old,i)=>i===index?value:old))
  function focus(i) {
    requestAnimationFrame(()=>section.current?.querySelectorAll('[role=group]')[i]?.querySelector('input')?.focus())
  }
  function add() {
    set('tests',[...tests,{name:'',path:'',status:200}])
    focus(tests.length)
  }
  function drop(i) {
    set('tests',tests.filter((_,index)=>index!==i))
    focus(Math.min(i,tests.length-2))
  }
  return <section className="api-checks" ref={section}>
    <h3>GET requests</h3>
    <p>Each check expects a JSON response. Add assertions to compare values or verify field types.</p>
    {tests.map((test,i)=>{
      const update=(key,value)=>replace(i,{...test,[key]:value})
      const summary=assertions.filter(([key])=>key in test).map(([,label])=>label).join(' · ')
      return <div className="api-check" key={i} role="group" aria-label={'Check '+(i+1)}>
        <div className="test-entry">
          <label>Check {i+1}<input required value={string(test.name)} ref={validate('name'+i)}
            placeholder="Check name" onChange={e=>update('name',e.target.value)}/></label>
          <label>Path<input required spellCheck={false} value={string(test.path)} ref={validate('path'+i)}
            placeholder="/items/42" onChange={e=>update('path',e.target.value)}/></label>
          <label>Expected status<input type="number" min="200" max="599" required ref={validate('status'+i)}
            value={Number.isFinite(test.status)?test.status:''}
            onChange={e=>update('status',e.target.value===''?null:e.target.valueAsNumber)}/></label>
        </div>
        <div className="row">
          <button type="button" aria-haspopup="dialog" onClick={()=>edit(i)}><Braces/> Edit assertions</button>
          <span className="grow">{summary||'Status and JSON only'}</span>
          <button type="button" aria-label={'Remove check '+(i+1)} title="Remove check"
            disabled={tests.length===1} onClick={()=>drop(i)}><Trash2/></button>
        </div>
      </div>
    })}
    <div className="row">
      <button type="button" className="btn" onClick={add} disabled={tests.length>=maxChecks}><Plus/>Add check</button>
      <span aria-live="polite">{tests.length} / {maxChecks}</span>
    </div>
    {openapi && <div className="api-contract">
      <h3>OpenAPI contract · {openapi.info.title}</h3>
      <p>Each documented response needs a matching check. Edit schemas in the JSON plan.</p>
      {contractResponses(openapi).map(({path,status})=>{
        const matched=tests.findIndex(test=>test.path===path && test.status===status)
        return <div className="row" key={path+' '+status}>
          <code>GET {path} → {status}</code>
          {matched>=0 ? <span>Check {matched+1}</span> : <span className="assert-error">Missing check</span>}
        </div>
      })}
      <button type="button" className="btn" onClick={()=>{
        if (confirm('Remove the inline OpenAPI contract? All GET checks and their assertions will stay in the plan.')) set('openapi',undefined)
      }}>Remove OpenAPI contract</button>
    </div>}
    {editing!==null && <Assertions test={tests[editing]} index={editing} apply={value=>replace(editing,value)} close={()=>edit(null)}/>}
  </section>
}
