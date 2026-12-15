// L021-not: Negation: `not expr`, undefined as true. Expected outcomes are OPA v1.23.0's.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (query, extra = {}) => rego({ query, input: '{"x":1,"f":false,"xs":[1,2,3],"obj":{"a":1,"b":2},"s":"hi"}', ...extra });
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
  assert.equal(holds('not count(input.xs) == 4'), true);
  assert.equal(holds('not count(input.xs) == 3'), false);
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

test('what OPA lifts out of the negation binds its variables outside', () => {
  // A ref that is an argument of the negated call is evaluated outside the negation: its
  // variables iterate there and escape, one row per binding under which the rest fails.
  const rows = JSON.parse(run('not input.xs[i] > 2'));
  assert.deepEqual(rows.map((r) => r.bindings), [{ i: 0 }, { i: 1 }]);
  assert.deepEqual(JSON.parse(run('not input.xs[i] == 3')).map((r) => r.bindings), [{ i: 0 }, { i: 1 }]);
  assert.deepEqual(JSON.parse(run('not input.xs[i] + 1 == 3')).map((r) => r.bindings), [{ i: 0 }, { i: 2 }]);
  assert.deepEqual(JSON.parse(run('not [input.xs[i], 1] == [2, 1]')).map((r) => r.bindings), [{ i: 0 }, { i: 2 }]);
  assert.deepEqual(JSON.parse(run('not input.xs[i] in [1, 2]')).map((r) => r.bindings), [{ i: 2 }]);
  const modules = ['package t\nf(x) := x > 2'];
  assert.deepEqual(JSON.parse(run('not data.t.f(input.xs[i])', { modules })).map((r) => r.bindings), [{ i: 0 }, { i: 1 }]);
  // A ref on a side of `=` stays in place: its variables bind nothing outside, and alone they are unsafe.
  assert.throws(() => run('not input.xs[i] = 3'), /var i is unsafe/);
  assert.throws(() => run('not x = 1'), /var x is unsafe/);
  assert.throws(() => run('not count(input.xs, n)'), /var n is unsafe/);
  // A lifted ref that is undefined leaves the literal undefined, where an in-place one holds.
  assert.equal(run('not input.xs[5] == 1'), '[]');
  assert.equal(holds('not input.xs[5] = 1'), true);
  assert.equal(run('not count(input.missing) == 0'), '[]');
  assert.equal(run('not input.xs[input.missing] = 9'), '[]');
  assert.equal(holds('not input.obj[input.s] = 1'), true);
});

test('lifted bindings escape into rules and later literals', () => {
  const modules = ['package t\np contains i if { not input.xs[i] > 2 }'];
  assert.equal(holds('data.t.p == {0, 1}', { modules }), true);
  assert.deepEqual(JSON.parse(run('not input.obj[k] > 1; k == "a"')).map((r) => r.bindings), [{ k: 'a' }]);
  assert.equal(holds('not input.xs[i] > 5 with input.xs as [9, 9]'), false);
  const rows = JSON.parse(run('not input.xs[i] == 3 with input.xs as [9, 9]'));
  assert.deepEqual(rows.map((r) => r.bindings), [{ i: 0 }, { i: 1 }]);
});

test('errors inside the negation propagate', () => {
  const modules = ['package t\np := 1 if { true }\np := 2 if { true }'];
  assert.throws(() => run('not data.t.p', { modules }), /conflicting values/);
  assert.throws(() => run('not 1 / 0 == 1', { strict: true }), /divide by zero/);
  assert.equal(run('not 1 / 0 == 1'), '[]');
  assert.equal(holds('not 1 / 0'), true);
});

test('negation among every, some-in and comprehensions', () => {
  assert.equal(holds('every v in input.xs { not v == 4 }'), true);
  assert.equal(holds('every v in input.xs { not v == 2 }'), false);
  assert.deepEqual(JSON.parse(run('some v in input.xs; not v == 2')).map((r) => r.bindings), [{ v: 1 }, { v: 3 }]);
  assert.equal(holds('[x | some x in input.xs; not x == 2] == [1, 3]'), true);
  assert.equal(holds('not count([x | some x in input.xs; not x == 2]) == 3'), true);
  assert.equal(holds('not 5 in input.xs'), true);
  assert.equal(holds('not 2 in input.xs'), false);
});

test('a module rule reads == as =, a keyword-importing one keeps the call', () => {
  const plain = ['package t\np if { not input.missing == 1 }'];
  assert.equal(holds('data.t.p', { modules: plain }), true);
  const keyword = ['package t\nimport future.keywords.not\np if { not input.missing == 1 }'];
  assert.equal(holds('data.t.p', { modules: keyword }), true);
  const lifted = ['package t\np contains i if { not input.xs[i] > 2 }'];
  assert.equal(holds('data.t.p == {0, 1}', { modules: lifted }), true);
});
