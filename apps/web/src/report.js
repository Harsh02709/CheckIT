import { duration, tally } from './data.js'

export const screenshot = value => typeof value==='string' && /^data:image\/png;base64,[a-zA-Z0-9+/]+=*$/.test(value)
export const trace = value => typeof value==='string' && /^data:application\/zip;base64,[a-zA-Z0-9+/]+=*$/.test(value)
const escape = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')

function observation(check,key) {
  const value=check[key]
  const image = check.category==='visual' && screenshot(value)
  const link=check.category==='browser' && trace(check.traces?.[key])
  const output=image ? '<img alt="'+key+' screenshot" src="'+value+'">' : '<pre>'+escape(JSON.stringify(value,null,2)??'Unavailable')+'</pre>'
  return '<div><b>'+key+'</b>'+output+(link?'<a download="'+key+'.zip" href="'+check.traces[key]+'">Trace</a>':'')+'</div>'
}

export function htmlReport(run) {
  const scores=tally(run.checks)
  const title=escape(run.project)+' · #'+escape(run.id)
  return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';img-src data:">
<title>CheckIT · ${title}</title>
<style>body{max-width:980px;margin:auto;padding:5%;font:16px/1.6 system-ui;color:#192327;overflow-wrap:anywhere}
section{border-top:1px solid #ced5da;margin-top:1em}section>div{display:flex;gap:2%}
img{max-width:100%}section>div>div{width:49%}pre{white-space:pre-wrap;background:#f1f4f5;padding:1em}
@media(max-width:640px){section>div{display:block}section>div>div{width:100%}}</style>
<body><b>CheckIT · Release report</b><h1>${title} · ${escape(run.status)}</h1>
<p>${escape(run.createdAt)} · ${escape(run.kind)} · ${escape(run.scenario)} · ${duration(run.durationMs)}</p>
<p>${escape(run.error||'')}</p>
<p>${scores.passed} of ${scores.total} checks passed · ${scores.blockers.length} unresolved requirements · ${scores.advisory.length} advisory findings</p>
<h2>Stages</h2><ol>${run.stages.map(s=>`<li>${escape(s.name)} · ${escape(s.status)} · ${duration(s.durationMs)}<br>${escape(s.message)}</li>`).join('')}</ol>
<h2>Evidence</h2>${run.checks.map(check=>`<section><h3>${escape(check.name)} · ${escape(check.status)}</h3>
<p>${check.blocking?'Required':'Advisory'} · ${escape(check.category)} · ${escape(check.message)}</p>
<div>${observation(check,'baseline')}${observation(check,'candidate')}</div></section>`).join('')}
<h2>Performance</h2><pre>${escape(JSON.stringify(run.metrics ?? 'Unavailable',null,2))}</pre></body></html>`
}
export function download(run,format) {
  const value=format==='html' ? htmlReport(run) : JSON.stringify(run,null,2)
  const objectURL=URL.createObjectURL(new Blob([value],{type:format==='html'?'text/html':'application/json'}))
  const anchor=document.createElement('a')
  anchor.download='checkit-'+run.id+'.'+format
  anchor.href=objectURL
  anchor.click()
  setTimeout(()=>URL.revokeObjectURL(objectURL),30000)
}
