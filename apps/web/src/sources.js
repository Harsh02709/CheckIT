export const sides = ['baseline','candidate']

// Use only successful stage metadata for source identities. A requested ref
// may have moved or failed to resolve. Never infer a commit from a branch name.
export function sourceRows(run) {
  const github = run.scenario==='github'
  if (!github && run.scenario!=='zip') return []
  const passed = name=>run.stages?.find(s=>s.name===name && s.status==='PASS')
  const archives = passed('Source intake')?.archiveDigests
  const commits = passed('Archive extraction')?.commits
  const outputs = passed('Build')?.outputDigests
  return sides.map((side,i)=>{
    const fields = []
    if (github) {
      fields.push(['Requested ref',run[side+'Ref']],['Directory','/'+(run[side+'Root']||'')])
      fields.push(['Commit',commits?.[side] ?? 'Unavailable'])
    }
    fields.push(['ZIP SHA-256',archives?.[side] ?? 'Unavailable'])
    if (outputs) fields.push(['app.js SHA-256',outputs[side]])
    return {title:i?'Candidate B':'Baseline A',fields}
  })
}

export function sourceTerms(run) {
  const values = sourceRows(run).flatMap(row=>row.fields.map(([,value])=>value))
  return [run.repository,...values.filter(v=>v!=='Unavailable')]
}
