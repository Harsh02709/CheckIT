import { readFile } from 'node:fs/promises';
import Ajv from 'ajv';

const schema = JSON.parse(await readFile(new URL('../schemas/checkit.schema.json', import.meta.url)));
const validate = new Ajv({ ownProperties: true, strictRequired: false }).compile(schema);

// Bound nesting before handing untrusted data to recursive schema checks.
export function checkDepth(data, depth = 0) {
  if (typeof data === 'number' && (!Number.isFinite(data) ||
      (Number.isInteger(data) && !Number.isSafeInteger(data)))) {
    throw new Error('Unsafe JSON number. Encode large identifiers as strings');
  }
  if (depth > 24) throw new Error('JSON nesting exceeds 24 levels');
  if (data && typeof data === 'object') {
    for (const value of Object.values(data)) checkDepth(value, depth + 1);
  }
}

function validateShape(shape) {
  if (shape.type !== 'object' && ('properties' in shape || 'required' in shape || 'additionalProperties' in shape)) {
    throw new Error('OpenAPI object constraints need type object');
  }
  if (shape.items && shape.type !== 'array') throw new Error('OpenAPI items need type array');
  if (shape.items) validateShape(shape.items);
  Object.values(shape.properties ?? {}).forEach(validateShape);
}

export function validatePlan(plan, kind) {
  checkDepth(plan);
  if (Buffer.byteLength(JSON.stringify(plan)) > 32768) throw new Error('Manifest exceeds 32 KiB');
  if (!validate(plan)) {
    const issue = validate.errors[0];
    throw new Error(`Manifest ${issue.instancePath || '/'} ${issue.message}`);
  }
  if (plan.kind !== kind) throw new Error('Manifest kind must match the project');
  if (plan.performance.count > plan.performance.rps * 6) {
    throw new Error('Performance workload exceeds six seconds per version');
  }
  for (const [path, { get }] of Object.entries(plan.openapi?.paths ?? {})) {
    for (const code of Object.keys(get.responses)) {
      validateShape(get.responses[code].content['application/json'].schema);
      if (!plan.tests.some(t => t.path === path && t.status === Number(code))) {
        throw new Error('Every OpenAPI response must have a corresponding test');
      }
    }
  }
  if (kind === 'web' && !plan.journey.steps.some(step => step.text)) {
    throw new Error('A journey must assert visible text');
  }
  return plan;
}
