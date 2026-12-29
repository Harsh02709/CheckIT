import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { decisionSummary, findingName, findingReason } from '../src/findings.js'

const runs = JSON.parse(readFileSync(new URL('../../../reports/runs.json', import.meta.url)))
const regression = kind => runs.find(run => run.kind === kind && run.status === 'FAIL')

test('reported API failures show the affected values and expected format', () => {
  const run = regression('api')
  const { failed, passed, total } = decisionSummary(run)
  assert.equal(passed, 1)
  assert.equal(total, 4)
  assert.equal(findingName(failed[0]), 'Read inventory')
  assert.match(findingReason(run, failed[0]), /id and stock.available/)
  assert.match(findingReason(run, failed[1]), /item_not_found.*unknown_sku/)
  assert.match(findingReason(run, failed[2]), /whole number.*text/)
  assert.doesNotMatch(findingReason(run, { ...failed[2], candidate: undefined }), /whole number/)
})

test('website findings keep visual changes separate from blocking checks', () => {
  const run = regression('web')
  const { failed, advisory } = decisionSummary(run)
  assert.equal(failed.length, 4)
  assert.equal(advisory.length, 2)
  assert.match(findingReason(run, failed[0]), /Seat reserved.*Payment pending/)
  assert.match(findingReason(run, failed[2]), /contrast/)
  assert.match(findingName(failed[2]), /^Accessibility/)
  assert.match(findingName(advisory[0]), /^Screenshot/)
  assert.match(findingReason(run, advisory[0]), /% of the screen changed/)
  const review = decisionSummary({ status: 'PASS', checks: advisory })
  assert.equal(review.failed.length, 0)
  assert.equal(review.advisory.length, 2)
})

test('unfinished and missing evidence never count as failed checks or a release approval', () => {
  const check = { category: 'performance', status: 'INCONCLUSIVE', blocking: true }
  const result = decisionSummary({ status: 'INCONCLUSIVE', checks: [check] })
  assert.deepEqual(result.incomplete, [check])
  assert.equal(result.failed.length, 0)
  assert.match(findingReason({}, check), /too few measurements/)
  for (const status of ['CANCELLED', 'ERROR']) {
    assert.match(decisionSummary({status, checks: []}).reason, /No release decision/)
  }
})
