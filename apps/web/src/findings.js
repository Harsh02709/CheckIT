import { tally } from './data.js'
import { changes } from './diff.js'

export function decisionSummary(run) {
  const { passed, total, blockers, advisory } = tally(run.checks)
  const failed = blockers.filter(check => check.status === 'FAIL')
  const incomplete = blockers.filter(check => check.status === 'INCONCLUSIVE')
  const reasons = {
    PASS: ['Required checks passed', 'Both versions met the requirements in this test plan.'],
    FAIL: ['Hold this release', failed.length
      ? failed.length + ' required ' + (failed.length === 1 ? 'check failed.' : 'checks failed.')
      : 'A required step failed. Review the execution log.'],
    INCONCLUSIVE: ['More evidence needed', 'Resolve the incomplete checks and compare again.'],
    ERROR: ['Validation stopped', 'No release decision. Check the technical details before retrying.'],
    CANCELLED: ['Validation cancelled', 'No release decision. Only completed checks have results.']
  }
  const [title, reason] = reasons[run.status] ?? ['No release decision', 'Check the technical details.']
  return { title, reason, passed, total, failed, incomplete,
    advisory: advisory.filter(check => check.status !== 'SKIPPED') }
}

function apiReason(check, test) {
  const { status, errors } = check.candidate ?? {}
  if (status === null) return 'The new version took too long to respond.'
  if (test && Number.isInteger(status) && test.status !== status) {
    return 'Expected HTTP ' + test.status + ' but received ' + status + '.'
  }
  const fields = Object.keys(test?.fields ?? {}).filter(field => errors?.includes('Unexpected ' + field))
  if (fields.length === 1) return 'The value of ' + fields[0] + ' changed.'
  if (fields.length === 2) return 'The values of ' + fields.join(' and ') + ' changed.'
  if (fields.length > 2) return fields.length + ' fields returned unexpected values.'
  if (errors?.includes('Unexpected JSON body')) {
    const differences = changes(check.baseline?.body, check.candidate.body, 2, true)
    if (differences.length === 1 && differences[0].message === 'Changed') {
      const { before, after } = differences[0]
      if (before.length + after.length < 90) return 'The response changed from ' + before + ' to ' + after + '.'
    }
  }
  return 'The response did not match the expected data.'
}

function formatReason(check, test) {
  const types = { string: 'text', integer: 'a whole number', number: 'a number',
    array: 'a list', object: 'an object', boolean: 'true or false', null: 'null' }
  const expected = { ...test?.optional, ...test?.required }
  for (const [field, actual] of Object.entries(check.candidate?.types ?? {})) {
    if (!Object.hasOwn(expected, field)) continue
    if (actual === 'undefined') return 'The ' + field + ' field is missing.'
    if (actual === expected[field] || (actual === 'integer' && expected[field] === 'number')) continue
    if (Object.hasOwn(types, actual) && Object.hasOwn(types, expected[field])) {
      return 'The ' + field + ' field should contain ' + types[expected[field]] + ' but returned ' + types[actual] + '.'
    }
  }
  return 'The response no longer matches the required format.'
}

export function findingName(check) {
  if (check.category === 'accessibility') return check.name.replace(/^WCAG checks · /, 'Accessibility · ')
  if (check.category === 'visual') return check.name.replace(/^Viewport · /, 'Screenshot · ')
  return check.name
}

// A run summary omits paired bodies until the full report loads. Fall back
// to the check's category without assuming which field or assertion failed.
export function findingReason(run, check) {
  if (check.status === 'INCONCLUSIVE') {
    if (check.category !== 'performance') return 'The current version failed this check, so the comparison is inconclusive.'
    const plan = run.manifest?.performance
    const complete = plan && [run.metrics?.baseline, run.metrics?.candidate]
      .every(side => side?.count === plan.count && Number.isFinite(side?.p95))
    return complete && run.metrics.baseline.errorPercent > (plan.maxErrorPercent ?? 0)
      ? 'Too many requests failed on the current version.'
      : 'There were too few measurements to compare response times.'
  }
  switch (check.category) {
    case 'api':
      return apiReason(check, run.manifest?.tests?.[check.index])
    case 'contract':
      return formatReason(check, run.manifest?.tests?.[check.index])
    case 'browser': {
      const step = check.candidate?.steps?.find(s => typeof s.expected === 'string' && s.expected !== s.actual)
      return step && typeof step.actual === 'string' && step.actual.length + step.expected.length < 100
        ? 'Expected “' + step.expected + '” but saw “' + step.actual + '”.'
        : 'The new version failed a step or reported a browser error.'
    }
    case 'accessibility':
      return check.candidate?.violations?.some(item => item.id === 'color-contrast')
        ? 'Text has too little contrast against its background.'
        : 'The new version failed an accessibility check.'
    case 'visual': {
      const percent = check.changedPercent
      if (!Number.isFinite(percent)) return 'The screenshots differ.'
      return (percent > 0 && percent < 0.01 ? 'Less than 0.01' : percent.toFixed(2)) + '% of the screen changed.'
    }
    case 'performance':
      return run.metrics?.candidate?.errorPercent > (run.manifest?.performance?.maxErrorPercent ?? 0)
        ? 'Too many requests failed on the new version.'
        : 'Response times increased beyond the allowed limit.'
    default:
      return check.message
  }
}
