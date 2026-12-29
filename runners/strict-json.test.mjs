import test from 'node:test';
import assert from 'node:assert/strict';
import { strictJson } from './strict-json.mjs';
import { functional, contracts } from './api.mjs';
import { prepare } from './transport.mjs';

test('distinct fields are scoped by object and lossless decimal notation is accepted', () => {
  const text = '[{"id":4.20e1},{"id":-42.0},0.1000,1e-7,5e-324,0.0e-111,0,{"__proto__":"ok"}]';
  assert.deepEqual(strictJson(text), JSON.parse(text));
  assert.deepEqual(strictJson('{"field":[-0,-0.00e100001,0e-100001]}'), { field: [0, 0, 0] });
  for (const value of ['-9007199254740992', '9007199254740992.0', '1e400', '0.0000000000000000000001e-999',
    '0.1234567890123456789012345', '"\\ud800"', '{"id":1,"id":1}', '{"__proto__":1,"__proto__":2}',
    '{"count": 1, /* note */ "status":2}', '1e', '['.repeat(50) + ']'.repeat(50)]) {
    assert.throws(() => strictJson(value), value);
  }
});

test('a rounded or overwritten response cannot pass the assertion or its contract', async t => {
  const servers = [];
  t.after(() => servers.forEach(server => server.close()));
  const plan = { tests: [{
    name: 'Stock', path: '/', status: 200,
    body: { id: 42, count: 0 }, fields: { id: 42 }, required: { id: 'integer' },
  }] };
  const responses = [
    ['{"id":41.999999999999999999,"count":0}', /Unsafe JSON number/],
    ['{"id":42,"count":1e-999}', /Unsafe JSON number/],
    ['{"id":"old","i\\u0064":42,"count":0}', /Duplicate key/],
  ];
  for (const [body, issue] of responses) {
    const sources = ['{"id":4.20e1,"count":-0}', body].map(payload => ({
      handler: (_, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(payload),
    }));
    const origins = await prepare({ sources }, servers);
    for (const [pair, result] of [[origins, 'FAIL'], [origins.toReversed(), 'INCONCLUSIVE']]) {
      const checks = await functional(plan, pair);
      const invalid = result === 'FAIL' ? checks[0].candidate : checks[0].baseline;
      assert.equal(checks[0].status, result);
      assert.match(invalid.errors[0], issue);
      assert.equal(invalid.body, undefined);
      assert.equal(contracts(plan, checks)[0].status, result);
    }
  }
});
