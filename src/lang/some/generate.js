// L022-some, generation by refs: a declared variable is bound by a ref that names it, as in
// `some foo; foo == input.foos[foo]` — OPA iterates the ref, binding foo to each key, and only
// then compares (its fixpoint reading of the comparison). The core reads a comparison's
// arguments left to right, so the unbound variable on the left is undefined before the ref on
// the right can bind it. Comparisons and membership calls therefore stand in front of the core
// here: every ref in their input arguments that names a variable unbound in the env is
// evaluated first, in argument order, and the call then runs as usual under each env those
// refs bound. Nested bodies (comprehensions, `every`, logic operands) keep their own
// variables, so no ref under one generates for the call around it; a call's `fn` names a
// function, never a variable, so it is no generating ref either.

import { children } from '../../core/ast-walk.js';
import { evaluate, intercept } from '../../core/eval.js';

// The calls whose inputs a generating ref may bind for: the comparisons and membership,
// by builtin name and input arity (a call may carry one more argument, its output).
const INPUT_ARITY = {
  equal: 2, neq: 2, gt: 2, gte: 2, lt: 2, lte: 2, 'internal.member_2': 2, 'internal.member_3': 3,
};

const NESTED_BODIES = new Set(['ArrayCompr', 'SetCompr', 'ObjectCompr', 'Every', 'And', 'Or']);

// The nodes directly under `node` that a search of this leaf descends into: a call's arguments,
// never its `fn`.
const under = (node) => (node.kind === 'Call' ? node.args : children(node));

// The variables `node` names that `env` does not bind, nested bodies aside.
function unboundVars(node, env, out) {
  if (NESTED_BODIES.has(node.kind)) return out;
  if (node.kind === 'Var' && !env.isBound(node.name)) out.add(node.name);
  for (const child of under(node)) unboundVars(child, env, out);
  return out;
}

// The refs under `term`, in order, whose path names a variable unbound in `env`: evaluating
// one binds that variable to each of its keys. A ref with no path binds nothing.
function generatingRefs(term, env, out) {
  if (NESTED_BODIES.has(term.kind)) return out;
  if (term.kind === 'Ref') {
    if (term.path.length > 0) {
      const named = new Set();
      for (const segment of term.path) unboundVars(segment, env, named);
      if (named.size > 0) out.push(term);
    }
    return out;
  }
  for (const child of under(term)) generatingRefs(child, env, out);
  return out;
}

// The envs `refs` bind, each evaluated in turn under the envs the earlier ones bound. A ref
// that yields nothing once its variables stand bound is simply undefined, and the walk goes
// on under the env it had (the call around it then reads undefined as usual); a ref that
// still names an unbound variable binds nothing here, and no env comes of it.
function* bindByRefs(refs, index, env) {
  if (index === refs.length) {
    yield env;
    return;
  }
  let yielded = false;
  for (const [, bound] of evaluate(refs[index], env)) {
    yielded = true;
    yield* bindByRefs(refs, index + 1, bound);
  }
  if (!yielded && generatingRefs(refs[index], env, []).length === 0) {
    yield* bindByRefs(refs, index + 1, env);
  }
}

// The envs a comparison or membership call's generating refs bind, or null when the call is
// neither, or no ref in its inputs names an unbound variable.
function generatingEnvs(call, env) {
  if (call.kind !== 'Call' || call.target?.kind !== 'builtin') return null;
  const arity = INPUT_ARITY[call.target.name];
  if (arity === undefined || (call.args.length !== arity && call.args.length !== arity + 1)) return null;
  const refs = [];
  for (const term of call.args.slice(0, arity)) generatingRefs(term, env, refs);
  return refs.length === 0 ? null : bindByRefs(refs, 0, env);
}

/** Registers the generating intercepts for comparison and membership calls, as terms and as literals. */
export function registerGeneration() {
  intercept('node', 'Call', function* generatingCall(call, env, next) {
    const envs = generatingEnvs(call, env);
    if (envs === null) yield* next();
    else for (const bound of envs) yield* next(bound);
  });
  intercept('literal', 'Expr', function* generatingLiteral(literal, env, next) {
    const envs = generatingEnvs(literal.term, env);
    if (envs === null) yield* next();
    else for (const bound of envs) yield* next(bound);
  });
}
