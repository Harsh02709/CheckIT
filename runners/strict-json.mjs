import { visit } from 'jsonc-parser';

// Compare decimal values before and after JSON serialization. Notation such
// as 4.20e1 is equivalent to 42, but rounding 41.999999999999999999 is not.
function decimal(token) {
  const [mantissa, exponent = '0'] = token.split(/e/i);
  const [whole, fraction = ''] = mantissa.split('.');
  const digits = (whole.replace('-', '') + fraction).replace(/^0+/, '');
  if (!digits) return '0';
  let end = digits.length;
  while (digits[end - 1] === '0') end--;
  const power = Number(exponent) - fraction.length + digits.length - end;
  return (whole.startsWith('-') ? '-' : '') + digits.slice(0, end) + 'e' + power;
}

export class JsonIssue extends Error {}

function validString(value) {
  if (/[\uD800-\uDFFF]/u.test(value)) throw new JsonIssue('Invalid Unicode in JSON string.');
}

export function parseValues(text) {
  // JSON reports serialize -0 as 0. Match that representation in nested
  // exact-value comparisons, where Object.is would otherwise distinguish them.
  return JSON.parse(text, (_, value) => value === 0 ? 0 : value);
}

// Keep native syntax validation and object semantics, including "__proto__".
// Inspect tokens as well, before a duplicate key or a rounded number can
// silently replace a required check, assertion value or response field.
export function strictJson(text) {
  const result = parseValues(text);
  const keys = [];
  function enter(object) {
    if (keys.length > 24) throw new JsonIssue('Use up to 24 levels of JSON nesting.');
    keys.push(object ? new Set() : null);
  }
  visit(text, {
    onObjectBegin() { enter(true); },
    onObjectEnd() { keys.pop(); },
    onArrayBegin() { enter(false); },
    onArrayEnd() { keys.pop(); },
    onObjectProperty(name) {
      validString(name);
      const seen = keys.at(-1);
      if (seen.has(name)) throw new JsonIssue('Duplicate key in JSON object.');
      seen.add(name);
    },
    onLiteralValue(value, offset, length) {
      if (typeof value === 'string') validString(value);
      if (typeof value !== 'number') return;
      const token = text.slice(offset, offset + length);
      if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)) ||
          decimal(token) !== decimal(String(value))) {
        throw new JsonIssue('Unsafe JSON number. Encode high-precision values as strings.');
      }
    },
    onError() { throw new JsonIssue('Invalid JSON.'); },
  });
  return result;
}
