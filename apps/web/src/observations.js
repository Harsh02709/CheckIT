// A stage reference is a position in checks[]. The manifest index is local
// to a category, so an API observation and its contract can share that index.
export const evidencePath = (run, check) => '#/run/'+run.id+'/tests/'+run.checks.indexOf(check)

export function referenced(run,stage) {
  return (stage.checkRefs ?? []).filter(i=>Number.isSafeInteger(i) && run.checks[i])
    .map(i=>run.checks[i])
}

export function expectation(run,check) {
  const plan = run.manifest
  if (!plan || !Number.isSafeInteger(check.index) || check.index < 0 ||
      !run.stages?.some(s=>s.name==='Configuration' && s.status==='PASS')) return null
  if (check.category==='performance' && check.index===0 && plan.performance) {
    return { title:'GET '+plan.performance.path, details:plan.performance }
  }
  if (run.kind==='api' && ['api','contract'].includes(check.category)) {
    const test = plan.tests?.[check.index]
    if (!test) return null
    const {path,status,fields,body,required,optional} = test
    const schema = plan.openapi?.paths?.[path]?.get?.responses?.[status]?.content?.['application/json']?.schema
    return {
      title:'GET '+path+' · HTTP '+status,
      details:check.category==='api' ? {status,fields,body} : {required,optional,schema}
    }
  }
  const viewport = plan.viewports?.[check.index]
  if (run.kind!=='web' || !viewport) return null
  const title = plan.journey.path+' · '+viewport.width+' × '+viewport.height
  if (check.category==='visual') return {title,details:{viewport,maxChangedPercent:plan.maxChangedPercent}}
  if (check.category==='browser') return {title,details:{viewport,steps:plan.journey.steps,build:plan.build}}
  return null
}
