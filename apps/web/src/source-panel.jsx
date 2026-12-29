import { sourceRows } from './sources'
import './source-panel.css'

export default function SourcePanel({run}) {
  const rows = sourceRows(run)
  if (!rows.length) return null
  return <details className="panel sources">
    <summary>Source versions <code>{run.repository||'ZIP archives'}</code></summary>
    <div className="pair">
      {rows.map(({title,fields})=><div key={title}>
        <h3>{title}</h3>
        <dl>{fields.map(([name,value])=><div key={name}>
          <dt>{name}</dt><dd><code>{value}</code></dd>
        </div>)}</dl>
      </div>)}
    </div>
  </details>
}
