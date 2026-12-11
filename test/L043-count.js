// L043-count: count over arrays, objects, sets and strings (code points). Expected outcomes are OPA
// v1.23.0's: a string counts runes, and a wrong-typed operand is an eval_type_error (undefined unless
// strict, when the whole query answers that error).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (query, extra = {}) => rego({ query, ...extra });
const value = (query, extra) => JSON.parse(run(query, extra))[0].expressions[0].value;

test('arrays, objects and sets count their elements', () => {
  assert.equal(value('count([1, 2, 3])'), 3);
  assert.equal(value('count([])'), 0);
  assert.equal(value('count({"a": 1, "b": 2})'), 2);
  assert.equal(value('count({})'), 0);
  assert.equal(value('count({1, 2, 2, 3})'), 3);
  assert.equal(value('count(set())'), 0);
  assert.equal(value('count(input.xs)', { input: '{"xs":[true,null]}' }), 2);
});

test('strings count code points, never UTF-16 units', () => {
  assert.equal(value('count("hello")'), 5);
  assert.equal(value('count("")'), 0);
  assert.equal(value('count("héllo")'), 5);
  assert.equal(value('count("a😀b")'), 3);
  assert.equal(value('count("😀😁")'), 2);
});

test('the output argument is matched', () => {
  assert.equal(run('count([1, 2], n)'), '[{"bindings":{"n":2},"expressions":[{"text":"count([1, 2], n)","value":true}]}]');
  assert.equal(run('count("abc", 3)'), '[{"expressions":[{"text":"count(\\"abc\\", 3)","value":true}]}]');
  assert.equal(run('count("abc", 4)'), '[]');
});

test('a wrong-typed operand is undefined, or the strict error', () => {
  for (const bad of ['1', 'true', 'null']) {
    assert.equal(run('count(input)', { input: bad }), '[]');
    assert.throws(() => run('count(input)', { input: bad, strict: true }), (err) => {
      const type = bad === '1' ? 'number' : bad === 'true' ? 'boolean' : 'null';
      assert.deepEqual(
        [err.name, err.code, err.message],
        ['RegoError', 'eval_type_error', `count: operand 1 must be one of {array, object, set, string} but got ${type}`],
      );
      return true;
    });
  }
});
