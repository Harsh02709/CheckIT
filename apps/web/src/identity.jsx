import { ArrowUpRight } from 'lucide-react'
import { author, github, profile } from './data'
import './identity.css'

export function Byline({compact=false}) {
  return <span className="byline">
    <span>{!compact && <b>CheckIT </b>}by {author}</span>{' '}
    <a className="author-link" href={profile} target="_blank" rel="noopener noreferrer"
      title={author+' on GitHub'}>@{github}<ArrowUpRight aria-hidden="true" size={13}/></a>
  </span>
}

export function Brand() {
  return <div className="identity">
    <a className="brand" href="#/"><img src="./mark.svg" alt="" width="30"/>CheckIT</a>{' '}
    <Byline compact/>
  </div>
}

export function Loading({children}) {
  return <div className="loading-brand">
    <img src="./mark.svg" alt="" width="36" height="36"/>
    <Byline/>
    <p role="status">{children}</p>
  </div>
}
