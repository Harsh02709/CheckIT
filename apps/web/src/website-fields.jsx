import { useLayoutEffect, useRef } from 'react'
import { ArrowUp, ArrowDown, Plus, Trash2 } from 'lucide-react'
import { actionOf, changeAction, maxSteps, maxViews, nextSize, sizes } from './website-plan.js'
import './website-fields.css'

const string = value => typeof value==='string' ? value : ''
const replace = (items,index,value) => items.map((old,i)=>index===i ? value : old)
const remove = (items,index) => items.filter((_,i)=>index!==i)

function useEntryFocus() {
  const section=useRef(null)
  const pending=useRef(null)
  // Focus the newly rendered row before the next keystroke can target another input.
  useLayoutEffect(()=>{
    if (!pending.current) return
    const {index,selector}=pending.current
    pending.current=null
    section.current.querySelectorAll('[role=group]')[index]?.querySelector(selector)?.focus()
  })
  function focus(index,selector) {
    pending.current={index,selector}
  }
  return [section,focus]
}

function ActionButton({label,disabled,onClick,icon:Icon}) {
  return <button type="button" title={label} aria-label={label} disabled={disabled} onClick={onClick}><Icon size={16}/></button>
}

function Steps({items,update,validate}) {
  const [section,focus]=useEntryFocus()
  function move(index, offset) {
    const copy=[...items]
    const [moved]=copy.splice(index,1)
    copy.splice(index+offset,0,moved)
    update(copy)
    focus(index+offset,'select')
  }
  function add() {
    update([...items,{selector:'',text:''}])
    focus(items.length,'input')
  }
  function drop(i) {
    update(remove(items,i))
    focus(Math.min(i,items.length-2),'select')
  }
  return <section className="journey-steps" ref={section}>
    <h3>Journey steps</h3>
    <p>Steps run in order. Use a single selector such as <code>h1</code>, <code>.title</code> or <code>#reserve</code>.</p>
    {items.map((step,i)=>{
      const action=actionOf(step)
      const edit=value=>update(replace(items,i,value))
      return <div key={i} role="group" aria-label={'Step '+(i+1)} className={'journey-step '+action}>
        <span className="entry-index">{i+1}</span>
        <label>Action
          <select value={action} ref={validate('action'+i)} onChange={e=>edit(changeAction(step,e.target.value))}>
            <option value="text">Check text</option><option value="click">Click</option><option value="fill">Fill</option>
          </select>
        </label>
        <label className="selector">Selector
          <input required value={string(step.selector)} placeholder="#element" spellCheck={false}
            ref={validate('selector'+i)} onChange={e=>edit({...step,selector:e.target.value})}/>
        </label>
        {action!=='click' && <label className="step-value">{action==='text'?'Expected text':'Fill value'}
          <textarea rows={1} required={action==='text'} value={string(step[action])} ref={validate('value'+i)}
            onChange={e=>edit({...step,[action]:e.target.value})}/>
        </label>}
        <div className="step-buttons">
          <ActionButton label={`Move step ${i+1} up`} icon={ArrowUp} disabled={!i} onClick={()=>move(i,-1)}/>
          <ActionButton label={`Move step ${i+1} down`} icon={ArrowDown} disabled={i===items.length-1} onClick={()=>move(i,1)}/>
          <ActionButton label={`Remove step ${i+1}`} icon={Trash2} disabled={items.length===1} onClick={()=>drop(i)}/>
        </div>
      </div>
    })}
    <div className="row">
      <button type="button" className="btn" disabled={items.length>=maxSteps}
        onClick={add}><Plus/>Add step</button>
      <span>{items.length} / {maxSteps}</span>
    </div>
    <small>Include at least one exact text check. CheckIT trims the visible text before matching.</small>
    {items.some(step=>'fill' in step) && <small>Use synthetic values only. Fill values appear in evidence and prevent saving this plan in the browser.</small>}
  </section>
}

function Viewports({items,update,validate}) {
  const [section,focus]=useEntryFocus()
  function add() {
    update([...items,nextSize(items)])
    focus(items.length,'input')
  }
  function drop(i) {
    update(remove(items,i))
    focus(Math.min(i,items.length-2),'input')
  }
  return <section className="browser-views" ref={section}>
    <h3>Viewports</h3>
    <p>Run the journey and capture screenshots at each size. Use a width of 320–1600 px and a height of 300–1000 px.</p>
    {items.map((view,i)=>
      <div key={i} className="view-size" role="group" aria-label={'Viewport '+(i+1)}>
        <span className="entry-index">{i+1}</span>
        {['width','height'].map(key=>
          <label key={key}>{key==='width'?'Width (px)':'Height (px)'}
            <input type="number" required min={sizes[key].minimum} max={sizes[key].maximum}
              value={Number.isFinite(view[key])?view[key]:''} ref={validate(key+i)}
              onChange={e=>update(replace(items,i,{...view,[key]:e.target.value===''?null:e.target.valueAsNumber}))}/>
          </label>)}
        <ActionButton icon={Trash2} label={`Remove viewport ${i+1}`} disabled={items.length===1} onClick={()=>drop(i)}/>
      </div>)}
    <div className="row">
      <button type="button" className="btn" disabled={items.length>=maxViews}
        onClick={add}><Plus/>Add viewport</button>
      <span>{items.length} / {maxViews}</span>
    </div>
  </section>
}

export default function WebsiteFields({plan,set,validate}) {
  const {journey}=plan
  const edit=patch=>set('journey',{...journey,...patch})
  return <>
    <section>
      <h3>Browser journey</h3>
      <div className="pair">
        <label>Journey name<input required value={string(journey.name)} ref={validate('name')}
          onChange={e=>edit({name:e.target.value})}/></label>
        <label>Starting path<input required value={string(journey.path)} ref={validate('Starting')}
          onChange={e=>edit({path:e.target.value})}/></label>
      </div>
    </section>
    <Steps items={journey.steps} update={steps=>edit({steps})} validate={validate}/>
    <Viewports items={plan.viewports} update={items=>set('viewports',items)} validate={validate}/>
    <section>
      <label>Visual change tolerance (%)
        <input type="number" min={0} max={100} required step="any" ref={validate('tolerance')}
          value={Number.isFinite(plan.maxChangedPercent)?plan.maxChangedPercent:''}
          onChange={e=>set('maxChangedPercent',e.target.value===''?null:e.target.valueAsNumber)}/>
      </label>
      <small>Changes above this threshold are advisory. They do not block release on their own.</small>
    </section>
  </>
}
