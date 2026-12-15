// L033-recursion: Recursive rules and functions are a compile error (DESIGN.md "Compile stages").
// Every expectation below was cross-checked against OPA v1.23.0's checkRecursion: one
// `rego_recursion_error` per rule on a cycle, `is recursive` for a cycle of static edges and
// `may be recursive` with the dynamic edge's cause when every cycle passes through a variable ref term.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkRecursion } from '../src/compiler/recursion.js';
import { rego } from '../src/index.js';

const evalValue = (modules, query, opts = {}) => {
  const rows = JSON.parse(rego({ modules, query, ...opts }));
  return rows.map((r) => r.expressions[0].value);
};

function expectErrs(modules, query, messages, opts = {}) {
  assert.throws(
    () => rego({ modules, query, ...opts }),
    (err) => {
      assert.equal(err.name, 'RegoError');
      assert.equal(err.code, 'rego_recursion_error');
      assert.deepEqual(err.errors.map((e) => e.message), messages);
      assert.ok(err.errors.every((e) => e.code === 'rego_recursion_error'));
      return true;
    },
  );
}

const recursive = (modules, query, message, opts = {}) => expectErrs(modules, query, [message], opts);

test('direct and mutual recursion of complete rules', () => {
  assert.equal(typeof checkRecursion, 'function');
  recursive(['package t\np := p'], 'data.t.p', 'rule data.t.p is recursive: data.t.p -> data.t.p');
  recursive(['package t\np := data.t.p.x'], 'data.t.p', 'rule data.t.p is recursive: data.t.p -> data.t.p');
  recursive(['package t\np := data'], 'data.t.p', 'rule data.t.p is recursive: data.t.p -> data.t.p');
  recursive(['package t\np := data.t'], 'data.t.p', 'rule data.t.p is recursive: data.t.p -> data.t.p');
  expectErrs(
    ['package policy\nrule_a := rule_b\nrule_b := rule_a'],
    'data.policy.rule_a',
    [
      'rule data.policy.rule_a is recursive: data.policy.rule_a -> data.policy.rule_b -> data.policy.rule_a',
      'rule data.policy.rule_b is recursive: data.policy.rule_b -> data.policy.rule_a -> data.policy.rule_b',
    ],
  );
  expectErrs(
    ['package t\na := b\nb := c\nc := d\nd := e\ne := a'],
    'data.t.a',
    [
      'rule data.t.a is recursive: data.t.a -> data.t.b -> data.t.c -> data.t.d -> data.t.e -> data.t.a',
      'rule data.t.b is recursive: data.t.b -> data.t.c -> data.t.d -> data.t.e -> data.t.a -> data.t.b',
      'rule data.t.c is recursive: data.t.c -> data.t.d -> data.t.e -> data.t.a -> data.t.b -> data.t.c',
      'rule data.t.d is recursive: data.t.d -> data.t.e -> data.t.a -> data.t.b -> data.t.c -> data.t.d',
      'rule data.t.e is recursive: data.t.e -> data.t.a -> data.t.b -> data.t.c -> data.t.d -> data.t.e',
    ],
  );
  expectErrs(
    ['package t\na := [data.t.b, data.t.c]\nb := data.t.a\nc := data.t.a'],
    'data.t.a',
    [
      'rule data.t.a is recursive: data.t.a -> data.t.b -> data.t.a',
      'rule data.t.b is recursive: data.t.b -> data.t.a -> data.t.b',
      'rule data.t.c is recursive: data.t.c -> data.t.a -> data.t.c',
    ],
  );
  expectErrs(
    ['package z\np := data.a.q', 'package a\nq := data.z.p'],
    'data.z.p',
    [
      'rule data.a.q is recursive: data.a.q -> data.z.p -> data.a.q',
      'rule data.z.p is recursive: data.z.p -> data.a.q -> data.z.p',
    ],
  );
});

test('recursive functions, and functions and rules in one cycle', () => {
  recursive(
    ['package t\nf(x) := f(x)\np := f(1)'],
    'data.t.p',
    'rule data.t.f is recursive: data.t.f -> data.t.f',
  );
  expectErrs(
    ['package t\nf(x) := g(x)\ng(x) := f(x)\np := f(1)'],
    'data.t.p',
    [
      'rule data.t.f is recursive: data.t.f -> data.t.g -> data.t.f',
      'rule data.t.g is recursive: data.t.g -> data.t.f -> data.t.g',
    ],
  );
  expectErrs(
    ['package t\nf(x) := data.t.p\np := f(1)'],
    'data.t.p',
    [
      'rule data.t.f is recursive: data.t.f -> data.t.p -> data.t.f',
      'rule data.t.p is recursive: data.t.p -> data.t.f -> data.t.p',
    ],
  );
  recursive(
    ['package t\nf(k) := data[k].f\np := f("t")'],
    'data.t.p',
    'rule data.t.f may be recursive: data.t.f -> data.t.f (data[k].f refers to data.t.f if k is "t" (k is an argument of data.t.f))',
  );
  recursive(
    ['package t\nf([a, b]) := data[a].f\np := f(["t", 1])'],
    'data.t.p',
    'rule data.t.f may be recursive: data.t.f -> data.t.f (data[a].f refers to data.t.f if a is "t")',
  );
});

test('else clauses, partial rules and general refs are graph nodes of their own', () => {
  recursive(
    ['package t\np := 1 if { false } else := data.t.p if { true }'],
    'data.t.p',
    'rule data.t.p is recursive: data.t.p -> data.t.p',
  );
  expectErrs(
    ['package t\np := 1 if { false } else := data.t.q if { true }\nq := data.t.p'],
    'data.t.p',
    [
      'rule data.t.p is recursive: data.t.p -> data.t.q -> data.t.p',
      'rule data.t.q is recursive: data.t.q -> data.t.p -> data.t.q',
    ],
  );
  recursive(
    ['package t\ns contains v if { v := data.t.s[_] }'],
    'data.t.s',
    'rule data.t.s is recursive: data.t.s -> data.t.s',
  );
  recursive(
    ['package t\ns contains 1 if { data.t.s }\ns contains 2 if { true }'],
    'data.t.s',
    'rule data.t.s is recursive: data.t.s -> data.t.s',
  );
  recursive(
    ['package t\nobj[k] := data[k].obj if { k := input.k }\np := 1'],
    'data.t.p',
    'rule data.t.obj[k] may be recursive: data.t.obj[k] -> data.t.obj[k] (data[k].obj refers to data.t.obj[k] if k is "t" (k comes from input.k))',
  );
  recursive(
    ['package t\nobj[k] := 1 if { data[k].obj == 1; k = input.k }\np := 1'],
    'data.t.p',
    'rule data.t.obj[k] may be recursive: data.t.obj[k] -> data.t.obj[k] (data[k].obj refers to data.t.obj[k] if k is "t" (k is a key of data.t.obj[k]))',
  );
  recursive(
    ['package t\nobj["k"] := data.t.obj\np := 1'],
    'data.t.p',
    'rule data.t.obj.k is recursive: data.t.obj.k -> data.t.obj.k',
  );
  recursive(
    ['package t\nobj["a b"] := data.t.obj\np := 1'],
    'data.t.p',
    'rule data.t.obj["a b"] is recursive: data.t.obj["a b"] -> data.t.obj["a b"]',
  );
  recursive(
    ['package t\nobj[1] := data.t.obj\np := 1'],
    'data.t.p',
    'rule data.t.obj[1] is recursive: data.t.obj[1] -> data.t.obj[1]',
  );
  recursive(
    ['package t\na[x].b := data.t.a if { x := input.x }\np := 1'],
    'data.t.p',
    'rule data.t.a[x].b is recursive: data.t.a[x].b -> data.t.a[x].b',
  );
  assert.deepEqual(evalValue(['package t\na[x].b := 1 if { x := input.x }\np := data.t.a.q.c'], 'data.t.p', { input: '{"x": "q"}' }), []);
  expectErrs(
    ['package t\na[x].b := data.t.p if { x := input.x }\np := data.t.a.q.b'],
    'data.t.p',
    [
      'rule data.t.a[x].b is recursive: data.t.a[x].b -> data.t.p -> data.t.a[x].b',
      'rule data.t.p is recursive: data.t.p -> data.t.a[x].b -> data.t.p',
    ],
  );
});

test('a variable ref term makes the cycle only possible, with its cause', () => {
  recursive(
    ['package policy\nrule := data[input.path]'],
    'data.policy.rule',
    'rule data.policy.rule may be recursive: data.policy.rule -> data.policy.rule (data[input.path] refers to data.policy.rule if input.path is "policy")',
  );
  recursive(
    ['package policy\ndeny contains msg if { some name in ["policy", "other"]; some msg in data[name].deny }'],
    'data.policy.deny',
    'rule data.policy.deny may be recursive: data.policy.deny -> data.policy.deny (data[name].deny refers to data.policy.deny if name is "policy" (name is one of ["policy", "other"]))',
  );
  recursive(
    ['package t\np := 1 if { x := input.x; data[x].p == 1 }'],
    'data.t.p',
    'rule data.t.p may be recursive: data.t.p -> data.t.p (data[x].p refers to data.t.p if x is "t" (x comes from input.x))',
  );
  recursive(
    ['package t\np := data[x].p if { x := data.t.k }\nk := "t"'],
    'data.t.p',
    'rule data.t.p may be recursive: data.t.p -> data.t.p (data[x].p refers to data.t.p if x is "t" (x comes from rule data.t.k, whose value isn\'t known at compile time))',
  );
  recursive(
    ['package t\np := data[data.t.k].p\nk := "t"'],
    'data.t.p',
    'rule data.t.p may be recursive: data.t.p -> data.t.p (data[data.t.k].p refers to data.t.p if data.t.k is "t" (rule values aren\'t known at compile time))',
  );
  recursive(
    ['package t\np := data[s].p if { s := sprintf("%v", [input.x]) }'],
    'data.t.p',
    'rule data.t.p may be recursive: data.t.p -> data.t.p (data[s].p refers to data.t.p if s is "t" (s is computed by sprintf))',
  );
  recursive(
    ['package t\np := data[n].p if { n := count(input.xs) }'],
    'data.t.p',
    'rule data.t.p may be recursive: data.t.p -> data.t.p (data[n].p could refer to data.t.p)',
  );
  recursive(
    ['package t\np := data[_].p'],
    'data.t.p',
    'rule data.t.p may be recursive: data.t.p -> data.t.p (data[_].p refers to data.t.p if _ is "t")',
  );
  recursive(
    ['package t\np := data[x][y].p if { x := input.x; y := input.y }'],
    'data.t.p',
    'rule data.t.p may be recursive: data.t.p -> data.t.p (data[x][y] refers to data.t.p if x is "t" (x comes from input.x) and y is "p" (y comes from input.y))',
  );
  recursive(
    ['package a.b\np := data[x][y][z].p if { x := input.x; y := input.y; z := input.z }'],
    'data.a.b.p',
    'rule data.a.b.p may be recursive: data.a.b.p -> data.a.b.p (data[x][y][z] could refer to data.a.b.p)',
  );
  recursive(
    ['package t\np := data[x][x] if { x := input.x }'],
    'data.t.p',
    'rule data.t.p may be recursive: data.t.p -> data.t.p (data[x][x] could refer to data.t.p)',
  );
  recursive(
    ['package t\nt := data[x][x] if { x := input.x }'],
    'data.t.t',
    'rule data.t.t may be recursive: data.t.t -> data.t.t (data[x][x] refers to data.t.t if x is "t" (x comes from input.x))',
  );
  recursive(
    ['package t\np := data[x].p.y if { x := input.x }'],
    'data.t.p',
    'rule data.t.p may be recursive: data.t.p -> data.t.p (data[x].p refers to data.t.p if x is "t" (x comes from input.x))',
  );
  expectErrs(
    ['package t\na := data[x].b if { x := input.x }\nb := data.t.a'],
    'data.t.a',
    [
      'rule data.t.a may be recursive: data.t.a -> data.t.b -> data.t.a (data[x].b refers to data.t.b if x is "t" (x comes from input.x))',
      'rule data.t.b may be recursive: data.t.b -> data.t.a -> data.t.b (data[x].b in data.t.a refers to data.t.b if x is "t" (x comes from input.x))',
    ],
  );
  recursive(
    ['package t\np := [x | some x in ["t", "u"]; data[x].p]'],
    'data.t.p',
    'rule data.t.p may be recursive: data.t.p -> data.t.p (data[x].p refers to data.t.p if x is "t")',
  );
});

test('an unbound variable term enumerates, so the edge is static', () => {
  recursive(
    ['package t\np := 1 if { data[x].p == 1 }'],
    'data.t.p',
    'rule data.t.p is recursive: data.t.p -> data.t.p',
  );
  recursive(
    ['package t\np := 1 if { data[_].p == 1 }'],
    'data.t.p',
    'rule data.t.p is recursive: data.t.p -> data.t.p',
  );
  recursive(
    ['package t\np := [data[x].p, data.t.p] if { x := input.x }'],
    'data.t.p',
    'rule data.t.p is recursive: data.t.p -> data.t.p',
  );
  expectErrs(
    ['package t\nb := data.t.a\nc := data.t.a\na := [data[x].b, data.t.c] if { x := input.x }'],
    'data.t.a',
    [
      'rule data.t.a is recursive: data.t.a -> data.t.c -> data.t.a',
      'rule data.t.b may be recursive: data.t.b -> data.t.a -> data.t.b (data[x].b in data.t.a refers to data.t.b if x is "t" (x comes from input.x))',
      'rule data.t.c is recursive: data.t.c -> data.t.a -> data.t.c',
    ],
  );
});

test('constant bindings narrow a variable ref before edges are drawn', () => {
  assert.deepEqual(evalValue(['package t\np := data[x].q if { x = "other" }\nq := 1'], 'data.t.p'), []);
  recursive(
    ['package t\np := data[x].p if { x = "t" }'],
    'data.t.p',
    'rule data.t.p is recursive: data.t.p -> data.t.p',
  );
  recursive(
    ['package t\np := data[x].p if { x := "t" }'],
    'data.t.p',
    'rule data.t.p is recursive: data.t.p -> data.t.p',
  );
  recursive(
    ['package t\np := data[x].p if { some x in ["t", "u"] }'],
    'data.t.p',
    'rule data.t.p may be recursive: data.t.p -> data.t.p (data[x].p refers to data.t.p if x is "t" (x is one of ["t", "u"]))',
  );
  recursive(
    ['package t\np := data[x].p if { xs = ["t", "u"]; x = xs[_] }'],
    'data.t.p',
    'rule data.t.p may be recursive: data.t.p -> data.t.p (data[x].p refers to data.t.p if x is "t" (x is one of ["t", "u"]))',
  );
  recursive(
    ['package t\np := data[x].p if { xs = ["t", "u"]; x = xs[0] }'],
    'data.t.p',
    'rule data.t.p is recursive: data.t.p -> data.t.p',
  );
  recursive(
    ['package t\np := data[x].p if { some x in {"t", "u"} }'],
    'data.t.p',
    'rule data.t.p may be recursive: data.t.p -> data.t.p (data[x].p refers to data.t.p if x is "t" (x is one of {"t", "u"}))',
  );
  assert.deepEqual(evalValue(['package t\np := data[x].p if { some x in ["a", "b"] }'], 'data.t.p'), []);
  recursive(
    ['package t\np := data[x].p if { x = xs[_]; xs = ["u"] }'],
    'data.t.p',
    'rule data.t.p may be recursive: data.t.p -> data.t.p (data[x].p could refer to data.t.p)',
  );
  const big = ['"t"', ...Array.from({ length: 10 }, (_, i) => `"v${i}"`)].join(', ');
  recursive(
    [`package t\np := data[x].p if { xs := [${big}]; x = xs[_] }`],
    'data.t.p',
    'rule data.t.p may be recursive: data.t.p -> data.t.p (data[x].p refers to data.t.p if x is "t" (x is one of 11 values))',
  );
  const huge = Array.from({ length: 65 }, (_, i) => `"v${i}"`).join(', ');
  recursive(
    [`package t\np := data[x].p if { xs := [${huge}]; x = xs[_] }`],
    'data.t.p',
    'rule data.t.p may be recursive: data.t.p -> data.t.p (data[x].p could refer to data.t.p)',
  );
  recursive(
    ['package t\np := data[k].p if { some k, v in {"t": 1} }'],
    'data.t.p',
    'rule data.t.p may be recursive: data.t.p -> data.t.p (data[k].p refers to data.t.p if k is "t")',
  );
});

test('refs under negation, every, comprehensions and with count as dependencies', () => {
  recursive(
    ['package t\np := 1 if { not data.t.p == 1 }'],
    'data.t.p',
    'rule data.t.p is recursive: data.t.p -> data.t.p',
  );
  recursive(
    ['package t\np := 1 if { every x in [1, 2] { data.t.p == x } }'],
    'data.t.p',
    'rule data.t.p is recursive: data.t.p -> data.t.p',
  );
  recursive(
    ['package t\np := [1 | data.t.p == 1]'],
    'data.t.p',
    'rule data.t.p is recursive: data.t.p -> data.t.p',
  );
  recursive(
    ['package t\np := 1 if { data.t.q == 1 with data.t.q as data.t.p }\nq := 1'],
    'data.t.p',
    'rule data.t.p is recursive: data.t.p -> data.t.p',
  );
  expectErrs(
    ['package t\nimport data.t.q as qq\np := qq\nq := data.t.p'],
    'data.t.p',
    [
      'rule data.t.p is recursive: data.t.p -> data.t.q -> data.t.p',
      'rule data.t.q is recursive: data.t.q -> data.t.p -> data.t.q',
    ],
  );
});

test('acyclic programs compile and evaluate as before', () => {
  assert.deepEqual(evalValue(['package t\np := data.t.q\nq := 1'], 'data.t.p'), [1]);
  assert.deepEqual(evalValue(['package t\np := data.children[input.path]'], 'data.t.p', { input: '{"path": "x"}' }), []);
  assert.deepEqual(evalValue(['package t\np := input.x'], 'data.t.p', { input: '{"x": 3}' }), [3]);
  assert.deepEqual(
    evalValue(['package t\nf(x) := x + 1\np := f(data.t.q)\nq := 2'], 'data.t.p'),
    [3],
  );
  assert.deepEqual(
    evalValue(['package t\ns contains v if { v := data.t.obj[_] }\nobj := {"a": 1, "b": 2}'], 'data.t.s'),
    [[1, 2]],
  );
  assert.deepEqual(
    evalValue(['package t\np := data[x].q if { some x in ["t", "u"] }\nq := 7'], 'data.t.p'),
    [7],
  );
});

test('recursion keeps OPA stage precedence', () => {
  // Module safety errors come first; reordering the unsafe rule away exposes the recursion.
  assert.throws(
    () => rego({ modules: ['package t\np := p\nq := y if { y > 1 }'], query: 'data.t.p' }),
    (err) => err.code === 'rego_unsafe_var_error' && err.message === 'var y is unsafe',
  );
  // An undefined function is reported before recursion; a type error after it.
  assert.throws(
    () => rego({ modules: ['package t\np := p\nq := nosuchfn(1)'], query: 'data.t.p' }),
    (err) => err.code === 'rego_type_error' && err.message === 'undefined function nosuchfn',
  );
  expectErrs(
    ['package t\np := data.t.q + "s"\nq := data.t.p'],
    'data.t.p',
    [
      'rule data.t.p is recursive: data.t.p -> data.t.q -> data.t.p',
      'rule data.t.q is recursive: data.t.q -> data.t.p -> data.t.q',
    ],
  );
  // Module recursion beats a query safety error.
  recursive(['package t\np := p'], 'x > 1', 'rule data.t.p is recursive: data.t.p -> data.t.p');
});

test('the written body order decides bindings, not the safety-reordered one', () => {
  recursive(
    ['package t\np := 1 if { data[x].p == y; x = "t"; y = 1 }'],
    'data.t.p',
    'rule data.t.p is recursive: data.t.p -> data.t.p',
  );
  recursive(
    ['package t\np := 1 if { x = "t"; data[x].p == y; y = 1 }'],
    'data.t.p',
    'rule data.t.p is recursive: data.t.p -> data.t.p',
  );
  recursive(
    ['package t\np := data[x].p if { x = ["t"][0] }'],
    'data.t.p',
    'rule data.t.p is recursive: data.t.p -> data.t.p',
  );
  assert.deepEqual(evalValue(['package t\np := data[x].p if { x = [1, 2][0] }'], 'data.t.p'), []);
});

test('head keys, else chains, binding chains and the expansion cap', () => {
  expectErrs(
    ['package t\nobj[data.t.k] := 1\nk := data.t.obj'],
    'data.t.k',
    [
      'rule data.t.k is recursive: data.t.k -> data.t.obj[data.t.k] -> data.t.k',
      'rule data.t.obj[data.t.k] is recursive: data.t.obj[data.t.k] -> data.t.k -> data.t.obj[data.t.k]',
    ],
  );
  recursive(
    ['package t\np := 1 if { false } else := 2 if { false } else := data.t.p if { true }'],
    'data.t.p',
    'rule data.t.p is recursive: data.t.p -> data.t.p',
  );
  recursive(
    ['package t\np := data[b].p if { a := input.x; b := a }'],
    'data.t.p',
    'rule data.t.p may be recursive: data.t.p -> data.t.p (data[b].p refers to data.t.p if b is "t" (b comes from input.x))',
  );
  recursive(
    ['package t\np := data[x].p if { x = {"t", "u"}[_] }'],
    'data.t.p',
    'rule data.t.p may be recursive: data.t.p -> data.t.p (data[x].p refers to data.t.p if x is "t" (x is one of {"t", "u"}))',
  );
  const nine = (first) => [first, ...Array.from({ length: 8 }, (_, i) => `"v${i}"`)].join(', ');
  recursive(
    [`package t\np := data[x][y].p if { xs := [${nine('"t"')}]; ys := [${nine('"p"')}]; x = xs[_]; y = ys[_] }`],
    'data.t.p',
    'rule data.t.p may be recursive: data.t.p -> data.t.p (data[x][y] refers to data.t.p if x is "t" (x is one of 9 values) and y is "p" (y is one of 9 values))',
  );
  expectErrs(
    ['package a.b\np := q\nq := p'],
    'data.a.b.p',
    [
      'rule data.a.b.p is recursive: data.a.b.p -> data.a.b.q -> data.a.b.p',
      'rule data.a.b.q is recursive: data.a.b.q -> data.a.b.p -> data.a.b.q',
    ],
  );
  expectErrs(
    ['package t\np := q', 'package t\nq := p'],
    'data.t.p',
    [
      'rule data.t.p is recursive: data.t.p -> data.t.q -> data.t.p',
      'rule data.t.q is recursive: data.t.q -> data.t.p -> data.t.q',
    ],
  );
});

test('a segment variable shadowed by a declaration is bound, not enumerating', () => {
  recursive(
    ['package t\np := 1 if { some p; data[p].p == 1 }'],
    'data.t.p',
    'rule data.t.p may be recursive: data.t.p -> data.t.p (data[p].p refers to data.t.p if p is "t")',
  );
  // The segment resolves to the rule's own ref, a static self-edge inside the dynamic outer ref.
  recursive(
    ['package t\np := data[p].p'],
    'data.t.p',
    'rule data.t.p is recursive: data.t.p -> data.t.p',
  );
});

test('origins and narrowing follow bindings through some-in variables', () => {
  recursive(
    ['package t\np := data[x].p if { some xs in [["t", "u"]]; x = xs[_] }'],
    'data.t.p',
    'rule data.t.p may be recursive: data.t.p -> data.t.p (data[x].p refers to data.t.p if x is "t")',
  );
  recursive(
    ['package t\np := data[k].p if { some k in data.t.ks }\nks := ["t"]'],
    'data.t.p',
    'rule data.t.p may be recursive: data.t.p -> data.t.p (data[k].p refers to data.t.p if k is "t" (k comes from rule data.t.ks, whose value isn\'t known at compile time))',
  );
});
