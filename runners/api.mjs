import { isDeepStrictEqual } from 'node:util';
import { request } from './transport.mjs';
import { strictJson, JsonIssue } from './strict-json.mjs';
import { checkDepth } from './plan.mjs';

export function comparison(category, name, [baseline, candidate]) {
  const status = baseline.errors.length ? 'INCONCLUSIVE' : candidate.errors.length ? 'FAIL' : 'PASS';
  const message = status === 'INCONCLUSIVE'
    ? 'Baseline failed: ' + baseline.errors.join('; ')
    : candidate.errors.join('; ') || 'Both versions met the assertions';
  return { category, name, status, blocking: true, message: message.slice(0, 512), baseline, candidate };
}

function read(body, field) {
  return field.split('.').reduce((obj, key) => {
    if (obj && typeof obj === 'object' && Object.prototype.propertyIsEnumerable.call(obj, key)) return obj[key];
  }, body);
}

function typeOf(value) {
  if (Array.isArray(value)) return 'array';
  if (value === null) return 'null';
  return Number.isInteger(value) ? 'integer' : typeof value;
}

function matches(value, type) {
  return typeOf(value) === type || (type === 'number' && typeof value === 'number');
}

async function inspect(origin, test, timeout, bearer) {
  let response;
  try {
    response = await request(origin, test.path, timeout, bearer);
  } catch (error) {
    if (error.code === 'ABORT_ERR') return { errors: ['Request timeout'], status: null };
    throw error;
  }
  const { status, contentType, text } = response;
  const errors = [];
  if (status !== test.status) errors.push(`HTTP ${status} instead of ${test.status}`);
  // Decoding a malformed string with replacement characters can turn it into
  // valid JSON and even match an exact-body assertion.
  if (!response.utf8) return { status, errors: [...errors, 'Expected UTF-8 JSON'] };
  let body;
  try {
    body = strictJson(text);
    checkDepth(body);
  } catch (error) {
    const issue = error instanceof JsonIssue ? error.message : 'Expected a valid bounded JSON body';
    return { status, errors: [...errors, issue] };
  }
  if (bearer && JSON.stringify(body).includes(bearer)) {
    throw new Error('JSON contains a disposable credential. Evidence discarded.');
  }
  const jsonContentType = /^application\/json(?:;|$)/i.test(contentType);
  if (!jsonContentType) errors.push('Expected application/json');
  if ('body' in test && !isDeepStrictEqual(test.body, body)) errors.push('Unexpected JSON body');
  for (const [field, expected] of Object.entries(test.fields ?? {})) {
    if (!isDeepStrictEqual(read(body, field), expected)) errors.push(`Unexpected ${field}`);
  }
  return { status, body, jsonContentType, errors };
}

export async function functional(plan, origins, bearer) {
  const checks = [];
  for (const [index, test] of plan.tests.entries()) {
    const sides = await Promise.all(origins.map(origin => inspect(origin, test, plan.timeoutMs ?? 1500, bearer)));
    checks.push({ index, ...comparison('api', test.name, sides) });
  }
  return checks;
}

// Interpret only the allowlisted OpenAPI schema subset. Never resolve external references.
function shapeErrors(shape, value, errors, path = '$') {
  if (errors.length >= 10) return;
  if (!matches(value, shape.type)) {
    errors.push(`${path} expected ${shape.type}, got ${typeOf(value)}`);
  } else if (shape.type === 'object') {
    for (const key of shape.required ?? []) {
      if (!Object.hasOwn(value, key)) errors.push(`${path} missing ${key}`);
    }
    for (const [key, element] of Object.entries(value)) {
      if (Object.hasOwn(shape.properties ?? {}, key)) {
        shapeErrors(shape.properties[key], element, errors, path + '.' + key);
      } else if (shape.additionalProperties === false && errors.length < 10) {
        errors.push(`${path} contains unexpected properties`);
      }
    }
  } else if (shape.type === 'array' && shape.items) {
    value.forEach((item, i) => shapeErrors(shape.items, item, errors, `${path}[${i}]`));
  }
}

export function contracts(plan, checks) {
  const results = [];
  plan.tests.forEach((test, index) => {
    const response = plan.openapi?.paths[test.path]?.get.responses[test.status];
    if (!test.required && !test.optional && !response) return;
    const sides = [checks[index].baseline, checks[index].candidate].map(({ body, status }) => {
      const errors = [];
      const types = Object.create(null);
      if (body === undefined) errors.push('No valid response body');
      for (const group of ['required', 'optional']) {
        for (const [key, type] of Object.entries(test[group] ?? {})) {
          const value = read(body, key);
          if (value === undefined && group === 'optional') continue;
          types[key] = typeOf(value);
          if (!matches(value, type)) errors.push(`${key} expected ${type}, got ${types[key]}`);
        }
      }
      if (response) {
        if (status !== test.status) errors.push(`OpenAPI requires HTTP ${test.status}`);
        shapeErrors(response.content['application/json'].schema, body, errors);
      }
      return { types, openapi: Boolean(response), errors: errors.slice(0, 10) };
    });
    results.push({ index, ...comparison('contract', test.name + ' · schema', sides) });
  });
  return results;
}
