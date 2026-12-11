// L021-not: Negation: `not expr`, undefined as true. Expected outcomes are OPA v1.23.0's.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (query, extra = {}) => rego({ query, input: '{"x":1,"f":false,"xs":[1,2]}', ...extra });
const holds = (query, extra) => JSON.parse(run(query, extra)).length === 1;

test('not holds of false and of undefined, not of true', () => {
  assert.equal(holds('not false'), true);
  assert.equal(holds('not true'), false);
  assert.equal(holds('not input.f'), true);
  assert.equal(holds('not input.x'), false);
  assert.equal(holds('not input.missing'), true);
  assert.equal(holds('not input.missing.deep'), true);
  assert.equal(holds('not 1 == 2'), true);
  assert.equal(holds('not 1 == 1'), false);
  assert.equal(holds('not 1 < 2'), false);
  assert.equal(holds('not count(input.xs) == 3'), true);
  assert.equal(holds('not count(input.xs) == 2'), false);
});

test('variables around the negation are seen inside, bindings inside do not escape', () => {
  assert.equal(holds('x := 1; not x == 2'), true);
  assert.equal(holds('x := 1; not x == 1'), false);
  assert.equal(holds('i := 0; not input.xs[i] == 3'), true);
  assert.equal(holds('i := 1; not input.xs[i] == 2'), false);
  const rows = JSON.parse(run('not input.missing; y := 2'));
  assert.deepEqual(rows[0].bindings, { y: 2 });
});

test('negation in a rule body', () => {
  const modules = ['package t\np if { not input.f }\nq if { not input.x }'];
  assert.equal(holds('data.t.p', { modules }), true);
  assert.equal(run('data.t.q', { modules }), '[]');
});

test('a negated unification', () => {
  assert.equal(holds('x := 1; not x = 2'), true);
  assert.equal(holds('x := 1; not x = 1'), false);
});
