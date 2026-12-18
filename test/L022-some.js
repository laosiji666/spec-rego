// L022-some: `some x, y` declarations (DESIGN.md "Leaves"). Expected outcomes are
// OPA v1.23.0's.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const bindings = (query, extra = {}) => JSON.parse(rego({ query, ...extra }))
  .map((row) => JSON.stringify(row.bindings ?? {}));

function fails(query, code, message, extra = {}) {
  assert.throws(() => rego({ query, ...extra }), (err) => {
    assert.deepEqual([err.name, err.code, err.message], ['RegoError', code, message]);
    return true;
  });
}

const compileError = (query, message, extra) => fails(query, 'rego_compile_error', message, extra);
const parseError = (query, message, extra) => fails(query, 'rego_parse_error', message, extra);
const unsafe = (query, message, extra) => fails(query, 'rego_unsafe_var_error', message, extra);

test('a declaration binds nothing; the body binds the variable', () => {
  assert.deepEqual(bindings('some x; x = 1'), ['{"x":1}']);
  assert.deepEqual(bindings('some x, y; x = 1; y = x + 1'), ['{"x":1,"y":2}']);
  assert.deepEqual(bindings('some x; some y; y = 5; x = y'), ['{"x":5,"y":5}']);
  assert.deepEqual(bindings('some x; x = [1, 2][_]'), ['{"x":1}', '{"x":2}']);
  assert.deepEqual(bindings('some x; [x, y] = [1, 2]'), ['{"x":1,"y":2}']);
  assert.deepEqual(bindings('some x; x = input.a', { input: '{"a":7}' }), ['{"x":7}']);
  assert.deepEqual(bindings('some x; x = 1; x == 2'), []);
});

test('a declared variable is bound before use, or unsafe', () => {
  assert.deepEqual(bindings('some x; x > 0; x = 3'), ['{"x":3}']);
  unsafe('some x; x > 0', 'var x is unsafe');
  unsafe('some x; not x = 1', 'var x is unsafe');
  assert.deepEqual(bindings('some x; x = 1; not x = 2'), ['{"x":1}']);
  unsafe('some x; y = [x | x > 0]', 'var x is unsafe');
  assert.deepEqual(bindings('some x; y = [x | x = 7]'), ['{"y":[7]}']);
});

test('misused declarations are compile errors', () => {
  compileError('some x; x > 0; x = 1; some x', 'var x declared above');
  compileError('some x, x; x = 1', 'var x declared above');
  compileError('some x; some x; x = 1', 'var x declared above');
  compileError('x := 1; some x', 'var x assigned above');
  compileError('some x; x := 1', 'var x declared above');
  compileError('x = 1; some x', 'var x referenced above');
  compileError('some x', 'declared var x unused');
  compileError('some x, y; x = 1', 'declared var y unused');
  compileError('some x; y = [x | some x; x = 2]', 'declared var x unused');
});

test('a wildcard declaration declares nothing', () => {
  assert.deepEqual(bindings('some _'), ['{}']);
  assert.deepEqual(bindings('some _, x; x = 1'), ['{"x":1}']);
  assert.deepEqual(bindings('some _; _ = 1'), ['{}']);
});

test('only variables may be declared', () => {
  parseError('some x.y', 'expected var token');
  parseError('some f(x)', 'expected var token');
  parseError('some 1', 'expected var token');
  parseError('some "x"', 'expected var token');
  parseError('some -x', 'expected var token');
  parseError('some x == 1', 'expected var token');
  parseError('some x = 1', 'unexpected token "="');
  parseError('some x,; x = 1', 'unexpected token ";"');
  parseError('some; x = 1', 'unexpected ";" token after "some"');
  parseError('not some x; x = 1', 'unexpected token "some"');
});

test('the declaration\'s scope is its body', () => {
  assert.deepEqual(bindings('some x; x = 1; y = [x | x > 0]'), ['{"x":1,"y":[1]}']);
  assert.deepEqual(bindings('x = 1; y = [x | x = 2]'), ['{"x":1,"y":[]}']);
  assert.deepEqual(bindings('y = [x | some x; x = [1, 2][_]]'), ['{"y":[1,2]}']);
  assert.deepEqual(bindings('x := 1; y = [x | some x; x = 2]; x == 1'), ['{"x":1,"y":[2]}']);
  assert.deepEqual(bindings('some x; x = 1; y = [[x | some x; x = 2] | x > 0]'), ['{"x":1,"y":[[2]]}']);
  assert.deepEqual(bindings('y = {k: v | some k; some v; k = "a"; v = 1}'), ['{"y":{"a":1}}']);
  assert.deepEqual(bindings('y = {x | some x; x = [1, 2][_]}'), ['{"y":[1,2]}']);
  compileError('some x; x = 1; y = [x | some x; some x; x = 2]', 'var x declared above');
  compileError('every x in [1] { some x; x > 0 }', 'var x declared above');
});

test('a declared variable may be used only in a nested body', () => {
  assert.deepEqual(bindings('some x; y = [1 | x = 2]'), ['{"y":[1]}']);
  unsafe('y = [x | some x; x > 0]', 'var x is unsafe');
  assert.deepEqual(bindings('some x; x = 1; y = [x | some x; x = 2]'), ['{"x":1,"y":[2]}']);
});

test('with modifiers', () => {
  compileError('some x with input as 1; x = 1', 'with keyword cannot be used with some declarations');
  assert.deepEqual(bindings('some x; x = input with input as 3'), ['{"x":3}']);
  assert.deepEqual(bindings('some x; x = 1; y = input with input as x'), ['{"x":1,"y":1}']);
});

test('in rules', () => {
  const modules = ['package test\n\np := x if {\n\tsome x\n\tx = 3\n}\n'];
  assert.deepEqual(bindings('data.test.p = v', { modules }), ['{"v":3}']);
  const head = ['package test\n\np := [x | some x; x = [1, 2][_]]\n'];
  assert.deepEqual(bindings('data.test.p = v', { modules: head }), ['{"v":[1,2]}']);
  const object = ['package test\n\np := {"a": 1} if {\n\tsome x\n\tx = 1\n}\n'];
  assert.deepEqual(bindings('data.test.p = v', { modules: object }), ['{"v":{"a":1}}']);
  compileError('1', 'declared var x unused', { modules: ['package test\n\np := 1 if {\n\tsome x\n}\n'] });
  compileError('1', 'arg x redeclared', { modules: ['package test\n\nf(x) := 1 if {\n\tsome x\n\tx > 0\n}\n'] });
  const els = ['package test\n\np := 1 if {\n\tsome x\n\tx = 2\n\tx == 3\n} else := 2 if {\n\tsome x\n\tx = 2\n}\n'];
  assert.deepEqual(bindings('data.test.p = v', { modules: els }), ['{"v":2}']);
});

test('a query may declare the root documents', () => {
  assert.deepEqual(bindings('some input; input = 5; input'), ['{"input":5}']);
  assert.deepEqual(bindings('some data; data = 5; data'), ['{"data":5}']);
  assert.deepEqual(bindings('some input; input = {"a": 1}; input.a'), ['{"input":{"a":1}}']);
  assert.deepEqual(bindings('some input; input.x = 1; input = {"x": 1}'), ['{"input":{"x":1}}']);
  assert.deepEqual(bindings('some input; input > 0; [input, y] = [3, 4]'), ['{"input":3,"y":4}']);
  assert.deepEqual(bindings('some input; y = [input | input > 0]; input = 3'), ['{"input":3,"y":[3]}']);
  assert.deepEqual(bindings('some input; not input = 2; input = 1'), ['{"input":1}']);
  assert.deepEqual(bindings('some input; input = 9; y = [input | some input; input.x = 1; input = {"x": 1}]'),
    ['{"input":9,"y":[{"x":1}]}']);
  assert.deepEqual(bindings('some input in [1, 2]'), ['{"input":1}', '{"input":2}']);
  unsafe('some input; input > 1', 'var input is unsafe');
  unsafe('some input; input = input', 'var input is unsafe');
  unsafe('some input; x = input.a', 'var input is unsafe');
  unsafe('some input; input = 1; y = [input | some input; input > 0]', 'var input is unsafe');
  unsafe('some input, x; input > 1; x > 1', 'var input is unsafe');
  unsafe('some input; input > 1; y = count(1)', 'var input is unsafe');
});

test('a module may not declare the root documents', () => {
  compileError('1', 'variables must not shadow input (use a different variable name)',
    { modules: ['package test\n\np := 1 if {\n\tsome input\n\tinput = 1\n}\n'] });
  compileError('1', 'variables must not shadow data (use a different variable name)',
    { modules: ['package test\n\np := 1 if {\n\tsome data\n\tdata = 1\n}\n'] });
  compileError('1', 'variables must not shadow input (use a different variable name)',
    { modules: ['package test\n\np := [x | some input; input = 1; x = input]\n'] });
  // The shadow error stands before the body's other errors, wherever it stands.
  compileError('1', 'variables must not shadow input (use a different variable name)',
    { modules: ['package test\n\np := 1 if {\n\t1 := 1\n\tsome input\n\tinput = 1\n}\n'] });
});

test('the terms before `in` are patterns of the some-in leaf', () => {
  assert.deepEqual(bindings('some {"a": a} in [{"a": 1}]'), ['{"a":1}']);
  assert.deepEqual(bindings('some [a, b] in [[1, 2]]'), ['{"a":1,"b":2}']);
  assert.deepEqual(bindings('some "foo" in ["foo", "bar"]'), ['{}']);
  assert.deepEqual(bindings('some k, v in {"a": 1}'), ['{"k":"a","v":1}']);
  parseError('some a, b, c in [1]', 'expected term');
  parseError('some x in', 'unexpected token "eof"');
  compileError('some x; some x in [1]', 'var x declared above');
  compileError('some x in [1]; some x', 'var x declared above');
});

test('a declared variable is generated by a ref that names it', () => {
  assert.deepEqual(bindings('some x; x == [2, 1, 0][x]'), ['{"x":1}']);
  assert.deepEqual(bindings('some x; x < [2, 1, 0][x]'), ['{"x":0}']);
  assert.deepEqual(bindings('some x; x != [2, 1, 0][x]'), ['{"x":0}', '{"x":2}']);
  assert.deepEqual(bindings('some x; [x] == [[2, 1, 0][x]]'), ['{"x":1}']);
  assert.deepEqual(bindings('some x; x == {"a": "a"}[x]'), ['{"x":"a"}']);
  assert.deepEqual(bindings('some x; x in [[2, 1, 0][x]]'), ['{"x":1}']);
  assert.deepEqual(bindings('some x; [2, 1, 0][x] == x'), ['{"x":1}']);
  assert.deepEqual(bindings('some x; x > 0; x == [2, 1, 0][x]'), ['{"x":1}']);
  assert.deepEqual(bindings('some x; x == [10, 20][x]'), []);
  assert.deepEqual(bindings('data.test.p = v', {
    modules: ['package test\n\np := foo if {\n\tsome foo\n\tfoo == input.foos[foo]\n}\n'],
    input: '{"foos":[2,1,0]}',
  }), ['{"v":1}']);
  assert.deepEqual(bindings('data.test.p = v', {
    modules: ['package test\n\np if {\n\tsome foo\n\tfoo == input.foos[foo]\n}\n'],
    input: '{"foos":["foo"]}',
  }), []);
  assert.deepEqual(bindings('data.test.p = v', {
    modules: ['package test\n\np := [x | some x; x == [2, 1, 0][x]]\n'],
  }), ['{"v":[1]}']);
});
