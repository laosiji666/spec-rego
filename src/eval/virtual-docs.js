// L019-virtual-docs: Virtual documents: a ref that stops above rules (a package as an object), variables in refs
// over the rule tree, dynamic dispatch (DESIGN.md "Rules and documents").
//
// The extent of a rule-tree node holding no rules is an object of every child's document: a child rule set's
// value, or the extent of a child package, recursively. A child whose document is undefined (an undefined rule,
// a function) contributes no key; a child package whose rules are all undefined still contributes its empty
// object, as OPA materializes it.
//
// A ref whose next segment is an unbound variable at such a node (`data.pkg[x]`, `data[x]`) iterates the keys
// of the node's document — every virtual child whose document is defined, and every base key no virtual
// child stands over — binding the variable per key and walking on as the ground ref for that key would.
// Ground segments keep the core's walk (and the partial-object leaf's key handling, chained through its Ref
// wrapper); this leaf intercepts a data ref only to walk package nodes itself, delegating the rest of the
// ref to the wrapped evaluator once the walk leaves package nodes, so rule-set lookup semantics stay with
// their leaves.

import { writtenKey } from '../compiler/modules.js';
import { evaluate } from '../core/eval.js';
import { num } from '../core/number.js';
import { defineHook, ruleOf } from '../core/registry.js';
import { isArray, isObject, keyOf, objectOf } from '../core/value.js';
import { baseStep } from './eval/lookup.js';
import { nodeDocument } from './eval/rules.js';
// The partial-object leaf registers the 'object' rule entry whose Ref wrapper this leaf chains onto;
// importing it here loads it before this module's body runs (modules.js loads this file first).
import '../lang/partial-object.js';

// A child's document. Object rule sets go through their registered evaluator (the partial-object leaf's,
// which raises the key conflict), cached on the context as the core cache caches other kinds; package
// children recurse into this leaf's extent, so no document on the way bypasses that evaluator.
function childDocument(child, ctx) {
  const rs = child.rules;
  if (rs === null) return extent(child, ctx);
  if (rs.kind === 'object') {
    if (!ctx.cache.has(rs)) ctx.cache.set(rs, ruleOf('object').value(rs, ctx));
    return ctx.cache.get(rs);
  }
  return nodeDocument(child, ctx);
}

/** The extent of a rule-tree node: an object of every child's document (DESIGN.md "Rules and documents"). */
function extent(node, ctx) {
  if (node.rules !== null) return childDocument(node, ctx);
  const pairs = [];
  for (const child of node.children.values()) {
    const v = childDocument(child, ctx);
    if (v !== undefined) pairs.push([child.key, v]);
  }
  return objectOf(pairs);
}

defineHook('extent', extent);

// The keys of a base document value, as OPA enumerates them: array indices, object keys.
function* baseKeys(base) {
  if (isArray(base)) {
    for (let i = 0; i < base.length; i += 1) yield num(i);
  } else if (isObject(base)) {
    for (const [k] of base.entries()) yield k;
  }
}

const constant = (value) => ({ kind: 'Scalar', value, text: '' });

function isPackageNode(node) {
  return node !== undefined && node.rules === null && node.children.size > 0;
}

// Walk a data ref from `idx`, descending package nodes by ground segments ourselves so that an unbound
// segment at any package node iterates its merged document. `prefix` holds the ground keys already walked;
// once the walk reaches a node that is not a package node, the rest of the ref goes to the wrapped evaluator
// as a ref over those constant keys, keeping rule-set lookup (and its conflicts) with the inner walk.
function* walkVirtual(inner, ref, prefix, idx, node, base, env) {
  if (!isPackageNode(node) || idx === ref.path.length) {
    const path = [...prefix.map(constant), ...ref.path.slice(idx)];
    yield* inner({ ...ref, path }, env);
    return;
  }
  const seg = ref.path[idx];
  if (seg.kind === 'Var' && !env.isBound(seg.name)) {
    // The keys of the node's document: every virtual child whose document is defined, and every base key
    // no virtual child stands over. Each key then walks on as a ground segment would, so a value read
    // through the bound variable is the value the ground ref reads.
    const keys = [];
    const seen = new Set();
    for (const child of node.children.values()) {
      if (childDocument(child, env.ctx) === undefined) continue;
      keys.push(child.key);
      seen.add(keyOf(child.key));
    }
    if (base !== undefined) {
      for (const k of baseKeys(base)) {
        if (!seen.has(keyOf(k))) keys.push(k);
      }
    }
    for (const k of keys) {
      const child = node.children.get(writtenKey(k));
      const baseChild = base !== undefined ? baseStep(base, k) : undefined;
      yield* walkVirtual(inner, ref, [...prefix, k], idx + 1, child, baseChild, env.bind(seg.name, k));
    }
    return;
  }
  for (const [k, e] of evaluate(seg, env)) {
    const child = node.children.get(writtenKey(k));
    const baseChild = base !== undefined ? baseStep(base, k) : undefined;
    yield* walkVirtual(inner, ref, [...prefix, k], idx + 1, child, baseChild, e);
  }
}

const refWrappers = new WeakMap();

function wrapRef(inner) {
  let wrapped = refWrappers.get(inner);
  if (wrapped !== undefined) return wrapped;
  wrapped = function* evalRefWithVirtualDocs(node, env) {
    if (node.head.kind === 'Var' && node.head.name === 'data' && !env.isBound('data')) {
      yield* walkVirtual(inner, node, [], 0, env.ctx.program.tree, env.ctx.data, env);
      return;
    }
    yield* inner(node, env);
  };
  refWrappers.set(inner, wrapped);
  return wrapped;
}

const objectRule = ruleOf('object');
if (objectRule !== undefined && typeof objectRule.wrapRef === 'function') {
  const prevWrapRef = objectRule.wrapRef;
  objectRule.wrapRef = (fn) => wrapRef(prevWrapRef(fn));
}
