// L022-some, declared-root safety: the safety stage reads a declared `input`/`data` as the
// document and never asks whether the variable is bound, so the check is run again over a copy
// of the query with each declared root renamed apart, and its errors are reported where safety
// stands in OPA's order.

import { walk } from '../../core/ast-walk.js';
import { afterStages, onStageError } from '../../core/compile.js';
import { CODES, compileErrors } from '../../core/errors.js';
import { copyOf } from '../../core/respell.js';
import { checkSafety } from '../../compiler/safety.js';
import { CLOSURES, isRootVar, someLiterals } from './shared.js';
import { reorderQueryRoots } from './analysis.js';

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
