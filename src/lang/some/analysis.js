// L022-some, the body analysis the declared-root safety work stands on: what a literal binds,
// what it reads unbound, and putting a query body in an order safety accepts with its declared
// roots read as variables.

import { catalogueEntry } from '../../core/catalogue.js';
import { walk } from '../../core/ast-walk.js';
import { CLOSURES, isRootVar, someLiterals } from './shared.js';

// The variables a pattern binds: itself, or what a composite of them holds.
function patternVarNames(term, out = new Set()) {
  if (term === null || term === undefined) return out;
  if (term.kind === 'Var') out.add(term.name);
  else if (term.kind === 'ArrayTerm' || term.kind === 'SetTerm') term.items.forEach((t) => patternVarNames(t, out));
  else if (term.kind === 'ObjectTerm') term.entries.forEach(([, v]) => patternVarNames(v, out));
  return out;
}

// The Var nodes of a pattern: the positions a match binds.
function patternVarNodes(term, out = new Set()) {
  if (term === null || term === undefined) return out;
  if (term.kind === 'Var') out.add(term);
  else if (term.kind === 'ArrayTerm' || term.kind === 'SetTerm') term.items.forEach((t) => patternVarNodes(t, out));
  else if (term.kind === 'ObjectTerm') term.entries.forEach(([, v]) => patternVarNodes(v, out));
  return out;
}

const isCallOf = (term, name) => term?.kind === 'Call' && term.target?.kind === 'builtin' && term.target.name === name;

// The variables a ref's path binds by iteration.
function refPathVars(lit, out = new Set()) {
  walk([lit], (node) => {
    if (CLOSURES.has(node.kind) || node.kind === 'Every' || node.kind === 'And' || node.kind === 'Or') return false;
    if (node.kind === 'Ref') {
      for (const seg of node.path) walk([seg], (n) => { if (n.kind === 'Var') out.add(n.name); });
      return false;
    }
    return undefined;
  });
  return out;
}

// The variables `lit` binds when it holds: an `=` pattern's, an assignment's target's, a
// `some … in` pattern's, a builtin's output argument's, a ref path's.
function bindsOf(lit) {
  const out = new Set();
  if (lit.negated) return out;
  if (lit.kind === 'Expr' && isCallOf(lit.term, 'eq')) {
    patternVarNames(lit.term.args[0], out);
    patternVarNames(lit.term.args[1], out);
  } else if (lit.kind === 'Expr' && isCallOf(lit.term, 'assign')) {
    patternVarNames(lit.term.args[0], out);
  } else if (lit.kind === 'Expr' && lit.term.kind === 'Call') {
    const entry = catalogueEntry(lit.term.target?.name);
    if (entry !== undefined && lit.term.args.length === entry.arity + 1) patternVarNames(lit.term.args.at(-1), out);
  } else if (lit.kind === 'SomeIn') {
    patternVarNames(lit.key, out);
    patternVarNames(lit.value, out);
  } else if (lit.kind === 'And') {
    for (const r of bindsOf(lit.left)) out.add(r);
    for (const r of bindsOf(lit.right)) out.add(r);
  } else if (lit.kind === 'Or') {
    const left = bindsOf(lit.left);
    for (const r of bindsOf(lit.right)) if (left.has(r)) out.add(r);
  }
  for (const r of refPathVars(lit)) out.add(r);
  return out;
}

// The variables `lit` reads that `bound` does not already bind and `lit` does not bind
// itself: a Var, a ref's head, outside the patterns that bind them, a `with` target and
// a call's name; a nested body's reads count unless the body binds or shadows them.
// A declared root reads as the variable it is, where safety reads the document.
// The Var nodes a literal's binding patterns hold: an `=` pattern's, an assignment's target's,
// a `some … in` pattern's. A negated literal binds nothing.
function patternNodesOf(lit) {
  const patterns = new Set();
  if (lit.negated) return patterns;
  if (lit.kind === 'Expr' && isCallOf(lit.term, 'eq')) {
    for (const arg of lit.term.args) patternVarNodes(arg, patterns);
  } else if (lit.kind === 'Expr' && isCallOf(lit.term, 'assign')) {
    patternVarNodes(lit.term.args[0], patterns);
  } else if (lit.kind === 'SomeIn') {
    patternVarNodes(lit.key, patterns);
    patternVarNodes(lit.value, patterns);
  }
  return patterns;
}

// The reads of a nested body under `node`, added to `out`; true when `node` holds one, so the
// walk does not descend into it again.
function nestedNeeds(node, bound, out) {
  if (CLOSURES.has(node.kind)) {
    for (const r of bodyNeeds(node.body, bound)) out.add(r);
    const innerBound = bodyBound(node.body, bound);
    for (const field of ['term', 'key', 'value']) {
      if (node[field]) for (const r of termNeeds(node[field], innerBound)) out.add(r);
    }
    return true;
  }
  if (node.kind === 'Every') {
    for (const r of termNeeds(node.domain, bound)) out.add(r);
    const inner = new Set(bound);
    patternVarNames(node.key, inner);
    patternVarNames(node.value, inner);
    for (const r of bodyNeeds(node.body, inner)) out.add(r);
    return true;
  }
  if (node.kind === 'And') {
    for (const r of bodyNeeds(node.left, bound)) out.add(r);
    const afterLeft = new Set([...bound, ...bodyBound(node.left, bound)]);
    for (const r of bodyNeeds(node.right, afterLeft)) out.add(r);
    return true;
  }
  if (node.kind === 'Or') {
    for (const r of bodyNeeds(node.left, bound)) out.add(r);
    for (const r of bodyNeeds(node.right, bound)) out.add(r);
    return true;
  }
  return false;
}

function needsOf(lit, bound) {
  const out = new Set();
  if (lit.kind === 'Some') return out;
  const patterns = patternNodesOf(lit);
  const keep = new Set();
  walk([lit], (node) => {
    if (node.kind === 'Call') keep.add(node.fn);
    for (const mod of node.with ?? []) keep.add(mod.target);
  });
  const own = bindsOf(lit);
  walk([lit], (node) => {
    if (nestedNeeds(node, bound, out)) return false;
    if (keep.has(node)) return false;
    if (node.kind === 'Var' && !patterns.has(node) && !bound.has(node.name) && !own.has(node.name)) out.add(node.name);
    if (node.kind === 'Ref' && node.head.kind === 'Var' && !bound.has(node.head.name) && !own.has(node.head.name)) {
      out.add(node.head.name);
    }
    return undefined;
  });
  return out;
}

// The variables a term reads that `bound` does not bind.
function termNeeds(term, bound) {
  return needsOf({ kind: 'Expr', term, negated: false, with: [] }, bound);
}

// `bound` as `body` first sees it: a `some` in the body shadows the outer variable of its
// name for the whole body, so those names start unbound however the outer body bound them.
function shadowedBound(body, bound) {
  const here = new Set(bound);
  for (const lit of body) {
    if (lit.kind === 'Some') for (const v of lit.vars) here.delete(v.name);
  }
  return here;
}

// The variables bound after `body` holds, from `bound`: a literal binds its variables
// once its own reads are met, and a `some` shadows the outer variable for the body.
function bodyBound(body, bound) {
  const here = shadowedBound(body, bound);
  let grew = true;
  while (grew) {
    grew = false;
    for (const lit of body) {
      if (needsOf(lit, here).size > 0) continue;
      for (const r of bindsOf(lit)) {
        if (!here.has(r)) {
          here.add(r);
          grew = true;
        }
      }
    }
  }
  return here;
}

// The variables `body` reads that `bound` does not bind.
function bodyNeeds(body, bound) {
  const here = bodyBound(body, bound);
  const out = new Set();
  for (const lit of body) for (const r of needsOf(lit, here)) out.add(r);
  return out;
}

// Safety reorders a body so a variable is bound before use, but reads a declared root as
// the document and never moves its binder before a use of the ref; the query's bodies are
// put in an order safety accepts with the roots as variables, as OPA's safety would.
function reorderBody(body, bound) {
  const here = shadowedBound(body, bound);
  const rest = [...body];
  const ordered = [];
  while (rest.length > 0) {
    const i = rest.findIndex((lit) => needsOf(lit, here).size === 0);
    if (i === -1) break;
    const [lit] = rest.splice(i, 1);
    reorderNested(lit, here);
    ordered.push(lit);
    for (const r of bindsOf(lit)) here.add(r);
  }
  ordered.push(...rest);
  body.splice(0, body.length, ...ordered);
}

function reorderNested(lit, bound) {
  walk([lit], (node) => {
    if (CLOSURES.has(node.kind)) {
      reorderBody(node.body, bound);
      return false;
    }
    if (node.kind === 'Every') {
      const inner = new Set(bound);
      patternVarNames(node.key, inner);
      patternVarNames(node.value, inner);
      reorderBody(node.body, inner);
      return false;
    }
    if (node.kind === 'And') {
      reorderBody(node.left, bound);
      reorderBody(node.right, bodyBound(node.left, bound));
      return false;
    }
    if (node.kind === 'Or') {
      reorderBody(node.left, bound);
      reorderBody(node.right, bound);
      return false;
    }
    return undefined;
  });
}


export function reorderQueryRoots(body) {
  const declared = someLiterals(body).some((lit) => lit.vars.some(isRootVar));
  if (!declared) return;
  reorderBody(body, new Set());
}

