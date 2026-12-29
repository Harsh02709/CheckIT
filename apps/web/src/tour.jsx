import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Play, X } from 'lucide-react'
import { Byline } from './identity'
import tour from '../../../reports/tour.json' with { type: 'json' }
import './tour.css'

function time(seconds) {
  return Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0')
}

export default function Tour({preview=false}) {
  const dialog=useRef(null)
  const player=useRef(null)
  const [watching,show]=useState(false)
  const [failed,fail]=useState(false)
  const [ready,setReady]=useState(false)
  useEffect(()=>{
    if (!watching) return
    const video=player.current
    const controller=new AbortController()
    let objectUrl
    // The short recording fits in memory. A local blob keeps timestamp
    // navigation available even on static hosts without byte ranges.
    async function load() {
      for (const [extension,type] of [['mp4','video/mp4; codecs="avc1.64001f"'],['webm','video/webm; codecs="vp9"']]) {
        if (!video.canPlayType(type)) continue
        try {
          const response=await fetch('./reports/walkthrough.'+extension,{
            signal:AbortSignal.any([controller.signal,AbortSignal.timeout(30000)])
          })
          if (!response.ok) continue
          const recording=await response.blob()
          if (controller.signal.aborted) return
          objectUrl=URL.createObjectURL(recording)
          video.src=objectUrl
          return
        } catch {
          if (controller.signal.aborted) return
        }
      }
      fail(true)
    }
    load()
    return ()=>{
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  },[watching])
  function open() {
    setReady(false)
    fail(false)
    show(true)
    dialog.current.showModal()
  }
  function seek(at) {
    const video=player.current
    video.currentTime=at
    video.focus()
    video.scrollIntoView({block:'nearest'})
    video.play().catch(error=>{ if (error.name!=='AbortError') fail(true) })
  }
  function close() {
    player.current?.pause()
    show(false)
    dialog.current.querySelector('details').open=false
  }
  return <>
    <button className={preview?'preview tour-preview':'tour-link'} onClick={open}
      aria-haspopup="dialog">
      {preview && <img src="./reports/dashboard.png" width="1440" height="960" alt=""/>}
      <span className="play-action"><Play fill="currentColor" aria-hidden="true" size={16}/>
        {preview?'Watch walkthrough':'Watch tour'} <time dateTime={'PT'+tour.seconds+'S'}>{time(tour.seconds)}</time>
      </span>
    </button>
    {createPortal(<dialog ref={dialog} className="tour-dialog" aria-label="CheckIT walkthrough"
      onClose={close} onClick={event=>{if(event.target===dialog.current) dialog.current.close()}}>
      <div className="tour-title">
        <div><h2>Comparison walkthrough</h2><Byline/></div>
        <button aria-label="Close walkthrough" onClick={()=>dialog.current.close()}><X/></button>
      </div>
      {watching && <video ref={player} controls playsInline autoPlay muted
        aria-label="Local comparison walkthrough with on-screen captions" onError={()=>fail(true)}
        onLoadedMetadata={()=>setReady(true)}/>}
      {watching && !ready && !failed && <p role="status">Loading walkthrough…</p>}
      {failed && <p role="alert">Playback unavailable. <a href="./reports/walkthrough.mp4" download>Download the video</a> or read the transcript.</p>}
      <details className="tour-text">
        <summary>Transcript</summary>
        <ol>{tour.cues.map(({at,section,message})=><li key={at}>
          <button disabled={!ready || failed} onClick={()=>seek(at)} aria-label={'Play from '+time(at)+' · '+section}>{time(at)}</button>
          <span>{message}</span>
        </li>)}</ol>
      </details>
    </dialog>,document.body)}
  </>
}
