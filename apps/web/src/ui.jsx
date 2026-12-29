import { CircleCheck, CircleX, CircleSlash, TriangleAlert, Clock3, Loader, MinusCircle, Globe2, Braces, ArrowUpRight, Download, ArrowRight } from 'lucide-react'
import { guide, repo } from './data'
import Tour from './tour'

const icons = {
  PASS: CircleCheck, FAIL: CircleX, ERROR: TriangleAlert, INCONCLUSIVE: CircleSlash,
  CANCELLED: MinusCircle, SKIPPED: MinusCircle, RUNNING: Loader, QUEUED: Clock3
}
export function Status({ status }) {
  const Icon = icons[status] || TriangleAlert
  return <span className={'badge ' + status}><Icon size={14}/>{status}</span>
}
export function Kind({ kind }) {
  const Icon = kind === 'web' ? Globe2 : Braces
  return <span className={'kind ' + kind}><Icon size={19}/></span>
}
export function Brand() {
  return <a className="brand" href="#/"><img src="./mark.svg" alt="" width="30"/>CheckIT</a>
}
export function Alert({ children }) {
  if (!children) return null
  return <div role="alert" className="alert"><TriangleAlert size={16}/>{children}</div>
}
export function Title({ title, subtitle, children }) {
  return <div className="page-title"><div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>{children}</div>
}
export function Empty({ children }) {
  return <p className="empty">{children}</p>
}
export function Install() {
  return <a className="btn" href={guide}><Download/>Download app</a>
}
export function Landing() {
  return <div className="landing">
    <header><Brand/><div className="row"><a href={repo}>GitHub <ArrowUpRight size={14}/></a><Install/></div></header>
    <main>
      <section>
        <span className="eyebrow">Release validation</span>
        <h1>Is this release <em>ready?</em></h1>
        <p>Compare two versions of your API or website. See what changed and what needs fixing before you ship.</p>
        <div className="row">
          <a className="btn primary" href="#/overview">View live demo <ArrowRight/></a>
        </div>
        <small>Explore recorded results here. Download the Linux app from the README to run your own tests.</small>
      </section>
      <Tour preview/>
    </main>
    <footer>CheckIT — by Harsh Khatri</footer>
  </div>
}
