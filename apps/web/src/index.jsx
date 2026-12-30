import { useState, useEffect, useRef, useCallback } from 'react'
import { createRoot } from 'react-dom/client'
import { PanelsTopLeft, History, Settings2, BookOpen, Command, Search, Sun, Moon, Plus, X, Menu, ChevronRight, HardDrive, Layers3, Archive } from 'lucide-react'
import { Alert, Empty, Title, Landing, Install, Kind, Status } from './ui'
import { Brand, Byline, Loading } from './identity'
import { guide, matches, read, active, repo } from './data'
import Overview from './overview'
import Tour from './tour'
import Detail from './detail'
import Wizard from './wizard'
import './style.css'

const nav = [['overview','Overview', PanelsTopLeft], ['history', 'Run history', History], ['new', 'New comparison', Plus], ['settings', 'Settings', Settings2]]
function current() {
  return location.hash.slice(2) || (__STATIC__ ? 'home' : 'overview')
}

function initialTheme() {
  try {
    return localStorage.getItem('theme') === 'light' ? 'light' : 'dark'
  } catch {
    // Reading browser storage can be disabled even on the public site.
    return 'dark'
  }
}

function App() {
  const [route, navigate] = useState(current)
  const [theme, choose] = useState(initialTheme)
  const [temporaryTheme, setTemporaryTheme] = useState(false)
  const [open, toggle] = useState(false)
  const [runs, update] = useState(null)
  const [health, setHealth] = useState(null)
  const [error, warn] = useState('')
  const [query, search] = useState('')
  const dialog = useRef(null)
  const sequence = useRef(0)
  const refresh = useCallback(async () => {
    const request = ++sequence.current
    try {
      const [data, state] = __STATIC__
        ? [await read('./reports/runs.json'), null]
        : await Promise.all([
          read('/api/runs'),
          read('/api/health').catch(e=>({ok:false, error:e.message}))
        ])
      if (!Array.isArray(data)) throw Error('Unable to open the run archive.')
      if (request === sequence.current) {
        update(data)
        setHealth(state)
        warn(!__STATIC__ && !state?.ok ? (state?.error || 'Worker unavailable.') : '')
      }
    } catch (e) {
      if(request === sequence.current) {
        setHealth(null)
        warn(e.message)
      }
    }
  }, [])
  useEffect(() => {
    const change = () => {
      navigate(current())
      toggle(false)
      dialog.current?.close()
      window.scrollTo(0,0)
    }
    const keys = event => {
      if (event.key === 'Escape') toggle(false)
      if ((event.metaKey || event.ctrlKey) && event.key === 'k' && dialog.current && !document.querySelector('dialog[open]')) {
        event.preventDefault()
        dialog.current.showModal()
      }
    }
    window.addEventListener('hashchange',change)
    window.addEventListener('keydown',keys)
    return () => {
      window.removeEventListener('hashchange',change)
      window.removeEventListener('keydown',keys)
    }
  }, [])
  const waiting = runs?.some(active)
  const loaded = __STATIC__ && !!runs
  useEffect(() => {
    if (loaded || (__STATIC__ && route === 'home')) return
    let stopped = false, timer
    // A slow response must finish before another poll supersedes it.
    async function poll() {
      await refresh()
      if (!stopped && !__STATIC__) timer = setTimeout(poll, waiting ? 1200 : 8000)
    }
    poll()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [refresh, route, waiting, loaded])
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try {
      localStorage.setItem('theme', theme)
      setTemporaryTheme(false)
    } catch {
      setTemporaryTheme(true)
    }
  }, [theme])
  if (__STATIC__ && route === 'home') return <Landing/>
  const [page,id,tab,target] = route.split('/')
  const run = runs?.find(r => String(r.id) === id)
  const title = nav.find(([key]) => key === page)?.[1] || 'Run detail'
  const switchTheme = () => choose(theme === 'dark' ? 'light' : 'dark')
  const palette = theme === 'dark' ? <Sun/> : <Moon/>
  const results = runs?.filter(r => matches(r,query)).slice(0,10)
  return <div className={'shell ' + (open ? 'expanded' : '')}>
    <a className="skip" href="#main" onClick={e=>{e.preventDefault();document.querySelector('main').focus()}}>Skip to content</a>
    {open && <button className="overlay" aria-label="Close navigation" onClick={()=>toggle(false)}/>}
    <aside>
      <Brand/>
      <small className="eyebrow">Workspace</small>
      <nav aria-label="Workspace">
        {nav.map(([key,caption,Icon])=>(key !== 'new' || !__STATIC__) &&
          <a key={key} href={'#/'+key} onClick={()=>toggle(false)} aria-current={key === page ? 'page' : undefined}><Icon/>{caption}</a>)}
      </nav>
      <div className="grow"/>
      <a href={guide}><BookOpen/>Documentation</a>
      <div className="profile">
        {__STATIC__ ? <Archive/> : <HardDrive/>}
        <div><b>{__STATIC__ ? 'Demo workspace' : 'Local workspace'}</b><small>{__STATIC__ ? 'Read-only' : health?.ok ? 'Connected' : health ? 'Read-only' : error ? 'Disconnected' : 'Connecting…'}</small></div>
      </div>
    </aside>
    <div className="workspace">
      <header className="top">
        <button className="mobile" aria-label="Open navigation" onClick={()=>toggle(true)}><Menu/></button>
        <Byline/>
        <a href="#/overview" className="crumb"><Layers3/>Workspace</a><ChevronRight className="crumb"/>
        <b>{title}</b>
        <div className="grow"/>
        <button className="search-key" aria-label="Find a run" onClick={()=>dialog.current.showModal()}><Search/><span>Find a run…</span><kbd><Command/> K</kbd></button>
        <button aria-label="Change theme" onClick={switchTheme}>{palette}</button>
      </header>
      <main tabIndex={-1} id="main">
        {__STATIC__ && <div className="demo"><Archive/><span>Demo mode · Recorded runs only. Use the local app to run tests.</span><Tour/></div>}
        <Alert>{error && <span>{error} <button onClick={refresh}>Retry</button></span>}</Alert>
        {!runs ? (!error && <Loading>Loading workspace…</Loading>) :
          page === 'run' ? (run ? <Detail key={id} run={run} tab={tab} target={target} refresh={refresh} runs={runs} writable={health?.ok}/> : <Empty>Run unavailable. <a href="#/history">Open history</a></Empty>) :
          page === 'new' && !__STATIC__ ? <Wizard health={health} refresh={refresh}/> :
          page === 'settings' || page === 'new' ? <>
            <Title title="Settings" subtitle="Workspace and display preferences"/>
            <section className="panel settings">
              <div><b>Appearance</b><button className="btn" onClick={switchTheme}>{palette}Use {theme === 'dark'?'light':'dark'} theme</button></div>
              {temporaryTheme && <p>Browser storage is unavailable. Theme changes last until reload.</p>}
              <div><b>Data source</b><span>{__STATIC__ ? 'Bundled reports' : location.origin}</span></div>
              {!__STATIC__ && !health?.ok && <p>Execution is unavailable. Saved reports remain accessible.</p>}
              {health?.platform==='windows' && <div><b>Windows app</b>
                <a className="btn" href={repo+'/blob/main/docs/WINDOWS.md'}>Browser and import setup ↗</a></div>}
              {health?.ok && health.platform!=='windows' && <div><b>Trusted API imports</b><p>{health?.imports ? 'Enabled' : health?.importsReason || 'Disabled — start with --trusted-imports'}</p></div>}
              {health?.ok && health.platform!=='windows' && <div><b>Trusted website imports</b><p>{health?.webImports ? 'Enabled' : health?.webImportsReason || 'Disabled — start with --trusted-web-imports'}</p></div>}
              <div><b>Local installation</b><Install/></div>
              <div><b>About</b><Byline/></div>
            </section>
          </> : <Overview key={page} runs={runs} history={page==='history'}/>}
      </main>
    </div>
    <dialog ref={dialog} onClose={()=>search('')} aria-label="Find a run">
      <div className="row"><Search/><input autoFocus type="search" value={query} onChange={e=>search(e.target.value)} placeholder="Search project, status or run ID" aria-label="Search runs"/><button onClick={()=>dialog.current.close()} aria-label="Close search"><X/></button></div>
      {results?.length ? results.map(r=><a key={r.id} className="result" href={'#/run/'+r.id} onClick={()=>dialog.current.close()}><Kind kind={r.kind}/>{r.project} <code>#{r.id}</code><div className="grow"/><Status status={r.status}/></a>) : <Empty>No matching runs.</Empty>}
    </dialog>
  </div>
}
createRoot(document.getElementById('root')).render(<App/>)
