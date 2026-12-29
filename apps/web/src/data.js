import { sourceTerms } from './sources.js'
export const author = 'Harsh Khatri'
export const github = 'Harsh02709'
export const profile = 'https://github.com/' + github
export const repo = profile + '/CheckIT'
export const guide = repo + '#readme'
export const active = r => ['RUNNING', 'QUEUED'].includes(r.status)
export const label = kind => kind === 'web' ? 'Website' : 'HTTP API'
export const formatDate = iso => new Date(iso).toLocaleString(undefined, {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
})
export function duration(ms) {
  if (!Number.isFinite(ms)) return '—'
  return ms < 1000 ? Number(ms.toFixed(2)) + ' ms' : (ms / 1000).toFixed(2) + ' s'
}
export const kinds = { control: 'Control', regression: 'Regression', zip: 'ZIP', github: 'GitHub' }
export function matches(run, query) {
  const terms = [run.project, '#' + run.id, label(run.kind), run.status, kinds[run.scenario], ...sourceTerms(run)]
  return terms.join(' ').toLowerCase().includes(query.toLowerCase().trim())
}
export function tally(checks = []) {
  const passed = checks.filter(c => c.status === 'PASS').length
  const blockers = checks.filter(c => c.blocking && c.status !== 'PASS')
  const advisory = checks.filter(c => !c.blocking && c.status !== 'PASS')
  return { passed, blockers, advisory, total: checks.length }
}
export async function read(path) {
  const response = await fetch(path, { cache: 'no-store', signal: AbortSignal.timeout(15000) })
  return parseResponse(response)
}
export async function post(path, values) {
  const form = values instanceof FormData
  const headers = { 'X-CheckIT': '1' }
  if (!form) headers['Content-Type'] = 'application/json'
  const response = await fetch(path, {
    method: 'POST', headers, body: form ? values : JSON.stringify(values), signal: AbortSignal.timeout(30000)
  })
  return parseResponse(response)
}
async function parseResponse(response) {
  const data = await response.json().catch(() => null)
  if (!response.ok || data === null) {
    throw Error(data?.error || 'No valid response from CheckIT (HTTP ' + response.status + ').')
  }
  return data
}
