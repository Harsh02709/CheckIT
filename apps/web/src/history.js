import { active } from './data.js'
import { changes } from './diff.js'

const complete = run => ['PASS', 'FAIL', 'INCONCLUSIVE'].includes(run.status)

export function historyOptions(current, runs) {
  return runs.filter(run => run.kind === current.kind && run.id !== current.id && !active(run))
}

export function suggestedRun(current, options) {
  // The archive is newest first. Keep the same selection across subsequent refreshes.
  const project = options.filter(run => run.project === current.project && complete(run))
  const compatible = project.filter(run => compareHistory(run,current).rows)
  const choices = compatible.length ? compatible : project
  return choices.find(run => run.id < current.id) ?? choices.at(-1)
}

function byCheck(checks, indexed) {
  // Older archives have no indices. Never guess which duplicate label a result belongs to.
  const result = new Map()
  for (const check of checks) {
    const key = JSON.stringify([check.category, indexed ? check.index : check.name])
    if (result.has(key)) return null
    result.set(key, check)
  }
  return result
}

export function compareHistory(selected, current) {
  if (![selected, current].every(complete)) {
    return { reason: 'Both runs need a completed comparison. Review their execution logs for details.' }
  }
  if (!selected.manifest || !current.manifest) return { reason: 'A test plan is unavailable.' }
  const differences = changes(selected.manifest, current.manifest, 9)
  if (differences.length) return { reason: 'Test plans differ.', differences }
  if (selected.project !== current.project || selected.kind !== current.kind) {
    return { reason: 'These runs belong to different projects.' }
  }
  const profile = run => ['control', 'regression'].includes(run.scenario) ? 'example' : run.scenario
  if (profile(selected) !== profile(current) || selected.repository !== current.repository) {
    return { reason: 'The source profiles or repositories differ.' }
  }
  if (current.scenario==='github' && ['baselineRoot','candidateRoot'].some(key=>
    (selected[key] ?? '') !== (current[key] ?? ''))) {
    return { reason: 'The GitHub project directories differ.' }
  }
  const unavailable = { reason: 'The checks could not be matched unambiguously.' }
  if (!selected.checks?.length || !current.checks?.length) return unavailable
  const indexed = [...selected.checks, ...current.checks].every(check => Number.isInteger(check.index))
  const left = byCheck(selected.checks, indexed)
  const right = byCheck(current.checks, indexed)
  if (!left || !right || left.size !== right.size) return unavailable
  const rows = []
  for (const [key, after] of right) {
    const before = left.get(key)
    if (!before || before.name !== after.name || before.blocking !== after.blocking) return unavailable
    rows.push({ key, before, after, changed: before.status !== after.status })
  }
  return { rows, changed: rows.filter(row => row.changed).length }
}

// Only show deltas for paired, complete workloads with a usable baseline.
// An inconclusive *functional* check does not invalidate a separate latency measurement.
export function measured(run) {
  const result = run.checks?.find(check => check.category === 'performance')
  const plan = run.manifest?.performance
  if (!complete(run) || !['PASS', 'FAIL'].includes(result?.status) || !(plan?.count >= 20)) return null
  const { baseline, candidate } = run.metrics ?? {}
  for (const m of [baseline, candidate]) {
    if (m?.count !== plan.count || m.samples?.length !== m.count || !Number.isFinite(m.p95) ||
        !Number.isInteger(m.errors) || m.errors < 0 || m.errors > m.count) return null
  }
  const rate = m => m.errors * 100 / m.count
  if (rate(baseline) > (plan.maxErrorPercent ?? 0)) return null
  return {
    baseline: baseline.p95, candidate: candidate.p95,
    increase: (Math.round(candidate.p95 * 1000) - Math.round(baseline.p95 * 1000)) / 1000,
    baselineErrors: rate(baseline), candidateErrors: rate(candidate),
  }
}
