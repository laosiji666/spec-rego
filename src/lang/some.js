// L022-some: `some x, y`, declared locals and their scope (DESIGN.md "Leaves"). The literal
// declares its variables in the body it stands in: the `locals` stage (L012-assign) renames
// them apart and the `declarations` stage (L032) reports their misuse (declared twice,
// assigned before, unused), so evaluation is a no-op — the declaration binds nothing, and a
// declared variable is bound by the literals that use it, or unsafe. A declared variable's
// scope is its body: a nested body (a comprehension's, an `every`'s) captures it, and a
// `some` of the same name there declares a new local that shadows it.
//
// The parse reads the terms after `some` tighter than `in`, as OPA's parseSome does: when
// `in` follows, the terms are the key and value patterns and the `some in` entry (L024)
// reads the rest; otherwise every term must be a variable. A root document may not be
// declared in a module (`variables must not shadow input`), as OPA's rewrite of locals
// refuses it before its other errors; in a query it may, and from the declaration on the
// bare name reads as the variable it is. A `with` modifier on a declaration is refused:
// `with keyword cannot be used with some declarations`.

import { catalogueEntry } from '../core/catalogue.js';
import { walk } from '../core/ast-walk.js';
import { afterStages, onStageError } from '../core/compile.js';
import { CODES, compileErrors } from '../core/errors.js';
import { intercept } from '../core/eval.js';
import { defineNode, defineSyntax, ruleOf, syntaxOf } from '../core/registry.js';
import { copyOf } from '../core/respell.js';
import { INFIX, ROOT_DOCUMENTS } from '../core/syntax.js';
import { checkSafety } from '../compiler/safety.js';

// Operands bind tighter than `in`: the landed parseTerm(min) keeps operators of power >= min.
const POWER = INFIX.in.power + 1;

const CLOSURES = new Set(['ArrayCompr', 'SetCompr', 'ObjectCompr']);

// A bare root document read as a term is the variable of its name in a declaration:
// `some input` declares `input` (refused in a module by the prepare check below).
const asDeclared = (term) => (term.kind === 'Ref' && term.path.length === 0
  && term.head.kind === 'Var' && ROOT_DOCUMENTS.includes(term.head.name)
  ? { kind: 'Var', name: term.head.name, text: term.text, line: term.line, col: term.col, start: term.start }
  : term);

function parseSome(p, token) {
  if (p.peek() === token) p.next();
  const terms = [asDeclared(p.parseTerm(POWER))];
  while (p.accept(',')) terms.push(asDeclared(p.parseTerm(POWER)));
  if (p.at('in')) {
    if (terms.length > 2) p.fail('expected term');
    return syntaxOf('literal', 'some in')(p, token, terms);
  }
  for (const term of terms) {
    if (term.kind !== 'Var') p.fail('expected var token');
  }
  return { kind: 'Some', text: p.text(token), vars: terms, negated: false, with: [] };
}

defineSyntax('literal', 'some', parseSome);

// A declaration binds nothing: the body goes on under the env it had.
function* evalSome(literal, env) {
  yield env;
}

defineNode('Some', evalSome);

// The core this leaf lands over answers `Some` itself; this stands in front of it.
intercept('literal', 'Some', (literal, env) => evalSome(literal, env));

const isRootVar = (v) => ROOT_DOCUMENTS.includes(v.name);
const isBareRoot = (node) => node.kind === 'Ref' && node.path.length === 0
  && node.head.kind === 'Var' && ROOT_DOCUMENTS.includes(node.head.name);

// Every `Some` literal under `roots`, nested bodies included.
function someLiterals(roots) {
  const out = [];
  walk(roots, (node) => {
    if (node.kind === 'Some') out.push(node);
  });
  return out;
}

// The shadow and `with` errors of the `Some` literals under `roots`, [{line, col, message}].
function declarationErrors(roots, shadow) {
  const errors = [];
  for (const lit of someLiterals(roots)) {
    if (shadow) {
      for (const v of lit.vars) {
        if (isRootVar(v)) {
          errors.push({
            line: v.line ?? lit.line ?? 0,
            col: v.col ?? lit.col ?? 0,
            message: `variables must not shadow ${v.name} (use a different variable name)`,
          });
        }
      }
    }
    if ((lit.with ?? []).length > 0) {
      errors.push({
        line: lit.line ?? 0,
        col: lit.col ?? 0,
        message: 'with keyword cannot be used with some declarations',
      });
    }
  }
  return errors;
}

// `node` with each bare mention of a root document in `declared` read as the variable, in
// place; nested bodies are scoped by `body` below, so their nodes are left to it.
function readRoots(node, declared) {
  if (declared.size === 0) return;
  walk([node], (inner) => {
    if (CLOSURES.has(inner.kind) || inner.kind === 'Every' || inner.kind === 'And' || inner.kind === 'Or') return false;
    for (const [field, value] of Object.entries(inner)) {
      if (field === 'with') {
        for (const mod of value) readRoots(mod.value, declared);
        continue;
      }
      const read = (item) => (item?.kind === 'Ref' && isBareRoot(item) && declared.has(item.head.name)
        ? { kind: 'Var', name: item.head.name, text: item.text, line: item.line, col: item.col, start: item.start }
        : item);
      inner[field] = Array.isArray(value)
        ? value.map((item) => (Array.isArray(item) ? item.map(read) : read(item)))
        : read(value);
    }
    return undefined;
  });
}

// The query body `body` with the root documents its `some` declarations declare read as
// variables from each declaration on; a nested body captures the outer declarations and
// keeps its own.
function declareQueryRoots(body, declared = new Set()) {
  for (const lit of body) {
    if (lit.kind === 'Some') {
      for (const v of lit.vars) if (isRootVar(v)) declared.add(v.name);
      continue;
    }
    readRoots(lit, declared);
    walk([lit], (node) => {
      if (CLOSURES.has(node.kind)) {
        const inner = new Set(declared);
        declareQueryRoots(node.body, inner);
        for (const field of ['term', 'key', 'value']) if (node[field]) readRoots(node[field], inner);
        return false;
      }
      if (node.kind === 'Every') {
        readRoots(node.domain, declared);
        declareQueryRoots(node.body, new Set(declared));
        return false;
      }
      if (node.kind === 'And' || node.kind === 'Or') {
        declareQueryRoots(node.left, new Set(declared));
        declareQueryRoots(node.right, new Set(declared));
        return false;
      }
      return undefined;
    });
  }
}

// OPA rewrites the locals before it checks anything else of a body, and its shadow errors
// come first of them: the check rides the complete rule's prepare step, which the compiler
// runs before every stage.
const complete = ruleOf('complete');
const prepare = complete.prepare;
complete.prepare = (program) => {
  prepare?.(program);
  // A wildcard declaration binds nothing and is never unused: `some _` declares no var.
  const stripWildcards = (body) => {
    for (const lit of someLiterals(body)) lit.vars = lit.vars.filter((v) => v.text !== '_');
  };
  for (const module of program.modules) {
    for (const rule of module.rules) {
      for (let r = rule; r; r = r.else) stripWildcards(r.body);
    }
  }
  stripWildcards(program.query);
  const errors = [];
  for (const module of program.modules) {
    const found = declarationErrors(module.rules, true);
    found.sort((a, b) => a.line - b.line || a.col - b.col);
    errors.push(...found);
  }
  errors.push(...declarationErrors(program.query, false));
  if (errors.length > 0) {
    throw compileErrors(errors.map(({ message }) => ({ code: CODES.compile, message })));
  }
  declareQueryRoots(program.query);
};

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
function needsOf(lit, bound) {
  const out = new Set();
  if (lit.kind === 'Some') return out;
  const patterns = new Set();
  if (!lit.negated && lit.kind === 'Expr' && isCallOf(lit.term, 'eq')) {
    for (const arg of lit.term.args) patternVarNodes(arg, patterns);
  } else if (!lit.negated && lit.kind === 'Expr' && isCallOf(lit.term, 'assign')) {
    patternVarNodes(lit.term.args[0], patterns);
  } else if (!lit.negated && lit.kind === 'SomeIn') {
    patternVarNodes(lit.key, patterns);
    patternVarNodes(lit.value, patterns);
  }
  const keep = new Set();
  walk([lit], (node) => {
    if (node.kind === 'Call') keep.add(node.fn);
    for (const mod of node.with ?? []) keep.add(mod.target);
  });
  const own = bindsOf(lit);
  walk([lit], (node) => {
    if (CLOSURES.has(node.kind)) {
      for (const r of bodyNeeds(node.body, bound)) out.add(r);
      const innerBound = bodyBound(node.body, bound);
      for (const field of ['term', 'key', 'value']) {
        if (node[field]) for (const r of termNeeds(node[field], innerBound)) out.add(r);
      }
      return false;
    }
    if (node.kind === 'Every') {
      for (const r of termNeeds(node.domain, bound)) out.add(r);
      const inner = new Set(bound);
      patternVarNames(node.key, inner);
      patternVarNames(node.value, inner);
      for (const r of bodyNeeds(node.body, inner)) out.add(r);
      return false;
    }
    if (node.kind === 'And') {
      for (const r of bodyNeeds(node.left, bound)) out.add(r);
      const afterLeft = new Set([...bound, ...bodyBound(node.left, bound)]);
      for (const r of bodyNeeds(node.right, afterLeft)) out.add(r);
      return false;
    }
    if (node.kind === 'Or') {
      for (const r of bodyNeeds(node.left, bound)) out.add(r);
      for (const r of bodyNeeds(node.right, bound)) out.add(r);
      return false;
    }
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

// The variables bound after `body` holds, from `bound`: a literal binds its variables
// once its own reads are met, and a `some` shadows the outer variable for the body.
function bodyBound(body, bound) {
  const here = new Set(bound);
  for (const lit of body) {
    if (lit.kind === 'Some') for (const v of lit.vars) here.delete(v.name);
  }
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
  const here = new Set(bound);
  for (const lit of body) {
    if (lit.kind === 'Some') for (const v of lit.vars) here.delete(v.name);
  }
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

function reorderQueryRoots(body) {
  const declared = someLiterals(body).some((lit) => lit.vars.some(isRootVar));
  if (!declared) return;
  reorderBody(body, new Set());
}

// A root document a query declares is a variable like any other, and safety must bind it
// before use; the safety stage reads the name as the document, so it never asks. The check
// runs safety itself over a copy of the query with each declared root renamed apart — a
// nested declaration of the same root gets its own name, as the locals stage would give
// it — and reports its unsafe roots under their source names.
function renameRoots(node, declared) {
  if (declared.size === 0) return;
  // A `with` target and a call's name are paths the compiler reads as written, never the
  // declared variable: their refs keep the document's name.
  const keep = new Set();
  walk([node], (inner) => {
    if (inner.kind === 'Call') keep.add(inner.fn);
    for (const mod of inner.with ?? []) keep.add(mod.target);
  });
  walk([node], (inner) => {
    if (CLOSURES.has(inner.kind) || inner.kind === 'Every' || inner.kind === 'And' || inner.kind === 'Or') return false;
    if (keep.has(inner)) return false;
    if (inner.kind === 'Var' && declared.has(inner.name)) inner.name = declared.get(inner.name);
    if (inner.kind === 'Ref' && inner.head.kind === 'Var' && declared.has(inner.head.name)) {
      inner.head.name = declared.get(inner.head.name);
    }
    return undefined;
  });
}

function renameBodyRoots(body, declared, pairs, next) {
  for (const lit of body) {
    if (lit.kind === 'Some') {
      for (const v of lit.vars) {
        if (isRootVar(v)) {
          const fresh = `__some_${v.name}_${next()}__`;
          declared.set(v.name, fresh);
          pairs.push([fresh, v.name]);
          v.name = fresh;
        }
      }
      continue;
    }
    renameRoots(lit, declared);
    walk([lit], (node) => {
      if (CLOSURES.has(node.kind)) {
        const inner = new Map(declared);
        renameBodyRoots(node.body, inner, pairs, next);
        for (const field of ['term', 'key', 'value']) if (node[field]) renameRoots(node[field], inner);
        return false;
      }
      if (node.kind === 'Every') {
        renameRoots(node.domain, declared);
        renameBodyRoots(node.body, new Map(declared), pairs, next);
        return false;
      }
      if (node.kind === 'And' || node.kind === 'Or') {
        renameBodyRoots(node.left, new Map(declared), pairs, next);
        renameBodyRoots(node.right, new Map(declared), pairs, next);
        return false;
      }
      return undefined;
    });
  }
}

// The unsafe-root errors of `program`'s query, [{code, message}], by the safety stage's
// own check over the renamed copy.
function rootSafetyErrors(program) {
  const declared = someLiterals(program.query).some((lit) => lit.vars.some(isRootVar));
  if (!declared) return [];
  const clone = { modules: copyOf(program.modules), query: copyOf(program.query), tree: program.tree };
  const pairs = [];
  let counter = 0;
  renameBodyRoots(clone.query, new Map(), pairs, () => counter++);
  try {
    checkSafety(clone);
    return [];
  } catch (error) {
    const seen = new Set();
    const out = [];
    for (const e of error.errors ?? []) {
      const pair = pairs.find(([fresh]) => e.message.includes(fresh));
      if (pair === undefined) continue;
      const message = pairs.reduce((m, [fresh, root]) => m.split(fresh).join(root), e.message);
      if (seen.has(message)) continue;
      seen.add(message);
      out.push({ code: e.code, message });
    }
    return out;
  }
}

const byMessage = (a, b) => (a.message < b.message ? -1 : a.message > b.message ? 1 : 0);

// Safety comes before recursion and types in OPA's order, so an unsafe root is reported
// where safety stands: with safety's own errors when it has some, else in their place.
onStageError((stage, error, program) => {
  // The core raises some type errors in its `modules` stage, before safety stands in
  // OPA's order; an unsafe root is reported in their place.
  if (stage === 'modules' && error?.code !== CODES.type) return false;
  if (stage !== 'modules' && stage !== 'safety' && stage !== 'recursion' && stage !== 'types') return false;
  const ours = rootSafetyErrors(program);
  if (ours.length === 0) return false;
  if (stage === 'safety') throw compileErrors([...error.errors, ...ours].sort(byMessage));
  throw compileErrors(ours);
});

afterStages((program) => {
  const ours = rootSafetyErrors(program);
  if (ours.length > 0) throw compileErrors(ours);
  reorderQueryRoots(program.query);
});
