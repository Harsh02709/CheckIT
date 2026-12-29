// A partial run may contain only successful observations. Count those separately
// from checks for which the controller never received terminal evidence.
const explanations = {
  PASS: 'The required checks passed for this plan. Review any advisory findings before release.',
  FAIL: 'Hold the release. The candidate failed a required check or exceeded a budget.',
  INCONCLUSIVE: 'No release approval. Resolve the baseline or measurement gaps and run again.',
  CANCELLED: 'Validation was cancelled. Any results below are partial.',
  ERROR: 'Execution stopped without a release decision. Review the execution log before retrying.'
}

export function coverage(run) {
  const explanation = explanations[run.status]
  const checks = run.checks ?? []
  const skipped = checks.filter(check => check.status === 'SKIPPED').map(check => check.name)
  const plan = run.manifest
  const configured = run.stages?.some(s => s.name === 'Configuration' && s.status === 'PASS')
  // Only derive missing observations from validated, indexed plans. Legacy
  // recordings lack indices and a name can refer to more than one assertion.
  if (!configured || !plan || checks.some(c => !Number.isInteger(c.index))) {
    return { explanation, skipped, missing: null }
  }
  const observed = new Set(checks.map(c => c.category + '/' + c.index))
  const missing = []
  function expect(category, index, label) {
    if (!observed.has(category + '/' + index)) missing.push(label)
  }
  if (run.kind === 'api' && Array.isArray(plan.tests)) {
    plan.tests.forEach((test, index) => {
      const label = 'Check ' + (index + 1) + ' · ' + test.name
      expect('api', index, label)
      if (test.required || test.optional || plan.openapi?.paths?.[test.path]?.get?.responses?.[test.status]) {
        expect('contract', index, label + ' · schema')
      }
    })
  } else if (run.kind === 'web' && Array.isArray(plan.viewports)) {
    plan.viewports.forEach(({width, height}, index) => {
      const size = ' · ' + width + ' × ' + height
      expect('browser', index, 'Browser journey' + size)
      expect('accessibility', index, 'Accessibility' + size)
      expect('visual', index, 'Visual comparison' + size)
    })
  } else return { explanation, skipped, missing: null }
  expect('performance', 0, 'Latency and reliability')
  return { explanation, skipped, missing }
}

// A visual threshold alone is advisory, even if the Visual stage reports FAIL.
// Higher-priority blocking outcomes keep their original labels in the diagram.
const groups = [
  ['Sources','Source intake','Import configuration','Archive extraction','Ingestion','Configuration'],
  ['Startup','Isolated startup','Build','Preparation','Readiness'],
  ['Checks','Functional','Contract','Browser','Accessibility','Visual','Performance'],
  ['Report','Evidence','Report']
]

const priority = ['ERROR','FAIL','RUNNING','INCONCLUSIVE','CANCELLED','ADVISORY','PASS','SKIPPED']
export function groupsFor(stages) {
  return groups.map(([name,...names])=>{
    const statuses = stages.filter(stage=>names.includes(stage.name))
      .map(stage=>stage.name==='Visual' && stage.status==='FAIL' ? 'ADVISORY' : stage.status)
    return {name,status:priority.find(status=>statuses.includes(status))}
  })
}
