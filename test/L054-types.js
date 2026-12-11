// L054-types: is_array, is_boolean, is_null, is_number, is_object, is_set, is_string, type_name. Expected
// outcomes are OPA v1.23.0's: every predicate answers over every value and never errors.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (query, extra = {}) => rego({ query, ...extra });
const value = (query, extra) => JSON.parse(run(query, extra))[0].expressions[0].value;

const VALUES = [
  ['null', 'null'],
  ['true', 'boolean'],
  ['false', 'boolean'],
  ['1', 'number'],
  ['1.50', 'number'],
  ['"x"', 'string'],
  ['[1, 2]', 'array'],
  ['{"a": 1}', 'object'],
  ['{1, 2}', 'set'],
  ['set()', 'set'],
];

test('type_name names every type in OPA\'s words', () => {
  for (const [term, name] of VALUES) assert.equal(value(`type_name(${term})`), name);
  assert.equal(value('type_name(input)', { input: '{"a":1}' }), 'object');
});

test('each is_* predicate holds of its own type only', () => {
  const predicates = ['is_null', 'is_boolean', 'is_number', 'is_string', 'is_array', 'is_object', 'is_set'];
  for (const [term, name] of VALUES) {
    for (const predicate of predicates) {
      assert.equal(value(`${predicate}(${term})`), predicate === `is_${name}`, `${predicate}(${term})`);
    }
  }
});

test('a false predicate answers false, and the output argument is matched', () => {
  assert.equal(value('is_array(1)'), false);
  assert.equal(run('x := is_array(1); x'), '[]');
  assert.equal(run('is_string("x", out)'), '[{"bindings":{"out":true},"expressions":[{"text":"is_string(\\"x\\", out)","value":true}]}]');
  assert.equal(run('type_name([1], "array")'), '[{"expressions":[{"text":"type_name([1], \\"array\\")","value":true}]}]');
  assert.equal(run('type_name([1], "object")'), '[]');
});
