import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const rowsOf = (query, setup = {}) => JSON.parse(rego({ query, ...setup }));
const valuesOf = (query, setup) => rowsOf(query, setup).map(({ expressions }) => expressions.at(-1).value);
const bindingsOf = (query, setup) => rowsOf(query, setup).map(({ bindings }) => bindings);

const numbers = ['package app\nfirst := 1\nsecond := 2\n'];
const nested = ['package app.sub\nfirst := 1\nsecond := 2\n'];
const mixed = ['package app\nfirst := 1\n', 'package app.sub\nsecond := 2\n'];
const partials = ['package app\ns contains x if { x := [1,2,3][_] }\np[k] := v if { [k,v] := [["a",1],["b",2]][_] }\n'];
const refhead = ['package app\np.q.r := 1\np.q.s := 2\n'];
const conflicts = ['package app\np := 1\np := 2\nq := 3\n'];
const objectConflicts = ['package app\np[k] := v if { [k,v] := [["a",1],["a",2]][_] }\n'];

const extents = [
  ['a package is an object of its rules', 'data.app', [{ first: 1, second: 2 }], { modules: numbers }],
  ['a nested package nests', 'data.app', [{ sub: { first: 1, second: 2 } }], { modules: nested }],
  ['rules and subpackages side by side', 'data.app', [{ first: 1, sub: { second: 2 } }], { modules: mixed }],
  ['the root is an object of packages', 'data', [{ app: { first: 1, second: 2 } }], { modules: numbers }],
  ['partial set and object rules are documents', 'data.app', [{ p: { a: 1, b: 2 }, s: [1, 2, 3] }],
    { modules: partials }],
  ['an undefined rule contributes no key', 'data.app', [{ q: 2 }],
    { modules: ['package app\np := 1 if input.x\nq := 2\n'], input: '{}' }],
  ['a function contributes no key', 'data.app', [{ p: 3 }],
    { modules: ['package app\nf(x) := x + 1\np := 3\n'] }],
  ['a function-only package is the empty object', 'data.app', [{}],
    { modules: ['package app\nf(x) := x\n'] }],
  ['a package of undefined rules is the empty object', 'data.app', [{}],
    { modules: ['package app\np := 1 if false\n'] }],
  ['a subpackage of undefined rules is an empty object inside its parent', 'data.app', [{ sub: {} }],
    { modules: ['package app.sub\np := 1 if false\n'] }],
  ['ref-head rules nest', 'data.app', [{ p: { q: { r: 1, s: 2 } } }], { modules: refhead }],
  ['a ref-head node is its extent', 'data.app.p', [{ q: { r: 1, s: 2 } }], { modules: refhead }],
  ['base siblings stand in the extent', 'data.app', [{ first: 1, real: 4, second: 2 }],
    { modules: numbers, data: '{"app":{"real":4}}' }],
  ['base keys merge into a child package in the extent', 'data.app', [{ sub: { a: 2, b: 1 } }],
    { modules: ['package app.sub\na := 2\n'], data: '{"app":{"sub":{"b":1}}}' }],
  ['base keys merge at the root extent', 'data', [{ app: { b: 2, p: 1 }, other: { x: 1 } }],
    { modules: ['package app\np := 1\n'], data: '{"other":{"x":1},"app":{"b":2}}' }],
  ['base keys merge three levels deep', 'data.app', [{ sub: { c: 3, deep: { a: 2, b: 1 } } }],
    { modules: ['package app.sub.deep\na := 2\n'], data: '{"app":{"sub":{"deep":{"b":1},"c":3}}}' }],
  ['base keys merge into a ref-head node in the extent', 'data.app', [{ p: { q: { r: 1, s: 2 }, t: 3 } }],
    { modules: ['package app\np.q.r := 1\n'], data: '{"app":{"p":{"q":{"s":2},"t":3}}}' }],
  ['an undefined-only package reads its base keys in the extent', 'data.app', [{ sub: { b: 1 } }],
    { modules: ['package app.sub\np := 1 if false\n'], data: '{"app":{"sub":{"b":1}}}' }],
  ['a function-only package reads its base keys in the extent', 'data.app', [{ sub: { b: 1 } }],
    { modules: ['package app.sub\nf(x) := x\n'], data: '{"app":{"sub":{"b":1}}}' }],
  ['a base array stands under an undefined-only package', 'data.app', [{ sub: [1, 2] }],
    { modules: ['package app.sub\np := 1 if false\n'], data: '{"app":{"sub":[1,2]}}' }],
  ['a virtual package shadows a base array at its path', 'data.app', [{ sub: { a: 2 } }],
    { modules: ['package app.sub\na := 2\n'], data: '{"app":{"sub":[1,2]}}' }],
  ['the deep-merged extent compares as a value', 'data.app == {"sub": {"a": 2, "b": 1}}', [true],
    { modules: ['package app.sub\na := 2\n'], data: '{"app":{"sub":{"b":1}}}' }],
  ['count reads the deep-merged extent', 'count(data.app.sub)', [2],
    { modules: ['package app.sub\na := 2\n'], data: '{"app":{"sub":{"b":1}}}' }],
  ['an input-chosen segment reads the deep-merged extent', 'data[input.k]', [{ sub: { a: 2, b: 1 } }],
    { modules: ['package app.sub\na := 2\n'], data: '{"app":{"sub":{"b":1}}}', input: '{"k":"app"}' }],
  ['a default rule answers in the extent', 'data.app', [{ p: 7 }],
    { modules: ['package app\ndefault p := 7\np := 1 if input.x\n'], input: '{}' }],
  ['an else chain answers in the extent', 'data.app', [{ p: 2 }],
    { modules: ['package app\np := 1 if input.x else := 2 if true\n'], input: '{}' }],
  ['a missing package is undefined', 'data.nope', [], { modules: numbers }],
  ['a missing key is undefined', 'data.app.zzz', [], { modules: numbers }],
  ['the extent compares as a value', 'data.app == {"first": 1, "second": 2}', [true], { modules: numbers }],
  ['count reads the extent', 'count(data.app)', [2], { modules: numbers }],
];

const iterations = [
  ['iterate a flat package', 'data.app[x]', [{ x: 'first' }, { x: 'second' }], { modules: numbers }],
  ['iterate binds the value too', '[x, data.app[x]]', [{ x: 'first' }, { x: 'second' }], { modules: numbers }],
  ['iterate a nested package', 'data.app[x]', [{ x: 'sub' }], { modules: nested }],
  ['iterate into a nested package', 'data.app.sub[x]', [{ x: 'first' }, { x: 'second' }], { modules: nested }],
  ['iterate a mixed package', 'data.app[x]', [{ x: 'first' }, { x: 'sub' }], { modules: mixed }],
  ['iterate the root', 'data[x]', [{ x: 'app' }], { modules: numbers }],
  ['iterate two packages at the root', 'data[x]', [{ x: 'a' }, { x: 'b' }],
    { modules: ['package a\np := 1\n', 'package b\nq := 2\n'] }],
  ['iterate two levels', 'data[x][y]', [{ x: 'app', y: 'first' }, { x: 'app', y: 'sub' }], { modules: mixed }],
  ['iterate a ref-head node', 'data.app.p[x]', [{ x: 'q' }], { modules: refhead }],
  ['iterate ref-heads three deep', 'data.app[x][y][z]', [{ x: 'p', y: 'q', z: 'r' }],
    { modules: ['package app\np.q.r := 1\n'] }],
  ['iterate base and virtual keys together', 'data.app[x]',
    [{ x: 'first' }, { x: 'real' }, { x: 'second' }], { modules: numbers, data: '{"app":{"real":4}}' }],
  ['iterate a nested package over base data', 'data.app[x]', [{ x: 'real' }, { x: 'sub' }],
    { modules: nested, data: '{"app":{"real":4}}' }],
  ['a bound value reads through the iteration', 'data.app[x][y]', [{ x: 'sub', y: 'a' }, { x: 'sub', y: 'b' }],
    { modules: ['package app.sub\na := 2\n'], data: '{"app":{"sub":{"b":1}}}' }],
  ['iterate below a ground segment into base and virtual', 'data.app.sub[x]', [{ x: 'a' }, { x: 'b' }],
    { modules: ['package app.sub\na := 2\n'], data: '{"app":{"sub":{"b":1}}}' }],
  ['an empty subpackage still iterates', 'data.app[x]', [{ x: 'sub' }],
    { modules: ['package app.sub\np := 1 if false\n'] }],
  ['an undefined rule does not iterate', 'data.app[x]', [{ x: 'q' }],
    { modules: ['package app\np := 1 if input.x\nq := 2\n'], input: '{}' }],
  ['a function does not iterate', 'data.app[x]', [{ x: 'p' }],
    { modules: ['package app\nf(x) := x + 1\np := 3\n'] }],
  ['a function-only package iterates nothing', 'data.app[x]', [],
    { modules: ['package app\nf(x) := x\n'] }],
  ['a missing package iterates nothing', 'data.nope[x]', [], { modules: numbers }],
  ['iterate a partial set', 'data.app.s[x]', [{ x: 1 }, { x: 2 }, { x: 3 }], { modules: partials }],
  ['iterate a partial object', 'data.app.p[x]', [{ x: 'a' }, { x: 'b' }], { modules: partials }],
  ['iterate a complete object rule', 'data.app.p[x]', [{ x: 'a' }, { x: 'b' }],
    { modules: ['package app\np := {"a": 1, "b": 2}\n'] }],
  ['iterate a complete array rule', 'data.app.p[x]', [{ x: 0 }, { x: 1 }],
    { modules: ['package app\np := [10, 20]\n'] }],
  ['a bound variable segment reads ground', 'x := "first"; data.app[x]', [{ x: 'first' }], { modules: numbers }],
  ['a bound variable reaches a nested package', 'x := "sub"; data.app[x].first', [{ x: 'sub' }],
    { modules: ['package app.sub\nfirst := 1\n'] }],
  ['iterate below an input-chosen segment', 'data.app[input.k][x]', [{ x: 'first' }, { x: 'second' }],
    { modules: nested, input: '{"k":"sub"}' }],
  ['the same variable twice in one ref', 'data.app[x][x]', [{ x: 'p' }],
    { modules: ['package app\np := {"p": 7}\n'] }],
  ['filter an iteration', 'data.app[x]; x == "second"', [{ x: 'second' }], { modules: numbers }],
  ['compare an iterated value', 'data.app[x] == 2', [{ x: 'second' }], { modules: numbers }],
  ['some-in over a package', 'some k, v in data.app; v == 2', [{ k: 'second', v: 2 }], { modules: numbers }],
  ['iterate base keys under a package', 'data.app[x]', [{ x: 'arr' }, { x: 'p' }],
    { modules: ['package app\np := 1\n'], data: '{"app":{"arr":[10,20]}}' }],
  ['iterate into a base array below a package', 'data.app.arr[x]', [{ x: 0 }, { x: 1 }],
    { modules: ['package app\np := 1\n'], data: '{"app":{"arr":[10,20]}}' }],
  ['iterate the deep-merged keys of a child package', 'data.app.sub[x]', [{ x: 'a' }, { x: 'b' }],
    { modules: ['package app.sub\na := 2\n'], data: '{"app":{"sub":{"b":1}}}' }],
  ['iterate three levels over base and virtual', 'data[x][y][z]',
    [{ x: 'a', y: 'b', z: 'c' }, { x: 'a', y: 'b', z: 'f' }],
    { modules: ['package a.b.c\nd := 1\n'], data: '{"a":{"b":{"c":{"e":2},"f":3},"g":4}}' }],
  ['a base array under a defined package does not iterate', 'data.app.sub[x]', [{ x: 'a' }],
    { modules: ['package app.sub\na := 2\n'], data: '{"app":{"sub":[1,2]}}' }],
  ['a base array under an undefined-only package iterates', 'data.app.sub[x]', [{ x: 0 }, { x: 1 }],
    { modules: ['package app.sub\np := 1 if false\n'], data: '{"app":{"sub":[1,2]}}' }],
  ['read through an iterated key into merged base', 'data.app[x].b', [{ x: 'sub' }],
    { modules: ['package app.sub\na := 2\n'], data: '{"app":{"sub":{"b":1}}}' }],
];

for (const [label, query, expected, setup] of extents) {
  test(`extent: ${label}`, () => {
    assert.deepEqual(valuesOf(query, setup), expected);
  });
}

for (const [label, query, expected, setup] of iterations) {
  test(`iterate: ${label}`, () => {
    assert.deepEqual(bindingsOf(query, setup), expected);
  });
}

test('a wildcard iterates values', () => {
  assert.deepEqual(valuesOf('data.app[_]', { modules: numbers }), [1, 2]);
  assert.deepEqual(valuesOf('data[_][_]', { modules: nested }), [{ first: 1, second: 2 }]);
});

test('dynamic dispatch by input', () => {
  assert.deepEqual(valuesOf('data.app[input.k]', { modules: numbers, input: '{"k":"first"}' }), [1]);
  assert.deepEqual(valuesOf('data[x][input.k]', { modules: numbers, input: '{"k":"first"}' }), [1]);
});

test('iteration in comprehensions', () => {
  assert.deepEqual(valuesOf('[k | data.app[k]]', { modules: numbers }), [['first', 'second']]);
  assert.deepEqual(valuesOf('[v | v := data.app[_]]', { modules: numbers }), [[1, 2]]);
});

test('iteration values match the extent', () => {
  assert.deepEqual(valuesOf('[x, data.app[x]]', { modules: mixed }), [['first', 1], ['sub', { second: 2 }]]);
  assert.deepEqual(valuesOf('data.app[x]', { modules: ['package app.sub\na := 2\n'], data: '{"app":{"sub":{"b":1}}}' }),
    [{ a: 2, b: 1 }]);
});

test('the extent and iteration agree on deep merges', () => {
  const setup = { modules: ['package app.sub\na := 2\n'], data: '{"app":{"sub":{"b":1}}}' };
  assert.deepEqual(valuesOf('{k: v | v := data.app[k]}', setup), [{ sub: { a: 2, b: 1 } }]);
  assert.deepEqual(valuesOf('[k | data.app.sub[k]]', setup), [['a', 'b']]);
  assert.deepEqual(valuesOf('data.app.sub == {"b": 1, "a": 2}', setup), [true]);
});

test('a rule in another package reads the deep-merged extent', () => {
  const modules = ['package app.sub\na := 2\n', 'package b\nq := data.app\n'];
  assert.deepEqual(valuesOf('data.b.q', { modules, data: '{"app":{"sub":{"b":1}}}' }), [{ sub: { a: 2, b: 1 } }]);
});

test('negation over a deep-merged key', () => {
  const setup = { modules: ['package app.sub\na := 2\n'], data: '{"app":{"sub":{"b":1}}}' };
  assert.deepEqual(valuesOf('not data.app.sub.b', setup), []);
  assert.deepEqual(valuesOf('not data.app.sub.zzz', setup), [true]);
});

test('the deep-merged extent under with', () => {
  const setup = { modules: ['package app.sub\na := 2\n'], data: '{"app":{"sub":{"b":1}}}' };
  assert.deepEqual(valuesOf('data.app with data.app.sub.b as 7', setup), [{ sub: { a: 2, b: 7 } }]);
  assert.deepEqual(valuesOf('data.app.sub with data.app.sub as {"z": 9}', setup), [{ z: 9 }]);
});

test('rules read other packages through iteration', () => {
  const modules = ['package a\np := 1\nr := 2\n', 'package b\nq := count([k | data.a[k]])\n'];
  assert.deepEqual(valuesOf('data.b.q', { modules }), [2]);
});

test('a rule reads its own package ground keys', () => {
  const modules = ['package app\np := 1\nq := data.app.p + 1\n'];
  assert.deepEqual(valuesOf('data.app.q', { modules }), [2]);
});

test('a conflicting rule raises through the extent', () => {
  assert.throws(() => valuesOf('data.app', { modules: conflicts }),
    (err) => err.code === 'eval_conflict_error');
});

test('a conflicting rule raises through iteration', () => {
  assert.throws(() => bindingsOf('data.app[x]', { modules: conflicts }),
    (err) => err.code === 'eval_conflict_error');
});

test('a ground key beside a conflicting rule still reads', () => {
  assert.deepEqual(valuesOf('data.app.q', { modules: conflicts }), [3]);
});

test('an object key conflict raises through package iteration', () => {
  assert.throws(() => bindingsOf('data.app[x]', { modules: objectConflicts }),
    (err) => err.code === 'eval_conflict_error');
});

test('an object key conflict raises on the ground key', () => {
  assert.throws(() => valuesOf('data.app.p.a', { modules: objectConflicts }),
    (err) => err.code === 'eval_conflict_error');
});

test('reading a package extent from its own rule is recursion', () => {
  const modules = ['package app\np := 1\nq := count(data.app)\n'];
  assert.throws(() => valuesOf('data.app.q', { modules }),
    (err) => err.code === 'rego_recursion_error');
});

test('iteration under with sees the replacement', () => {
  assert.deepEqual(bindingsOf('data.app[x] with data.app as {"z": 9}', { modules: numbers }), [{ x: 'z' }]);
  assert.deepEqual(valuesOf('data.app[x] with data.app.first as 8', { modules: numbers }), [8, 2]);
});

test('negation over a package ref', () => {
  assert.deepEqual(valuesOf('not data.app.zzz', { modules: numbers }), [true]);
  const modules = ['package app\np := 1\nq := true if { not data.app.zzz }\n'];
  assert.deepEqual(valuesOf('data.app.q', { modules }), [true]);
});
