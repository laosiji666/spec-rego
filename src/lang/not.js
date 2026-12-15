// L021-not: Negation: `not expr`, undefined as true. Its row is in DESIGN.md "Leaves".
//
// A negated literal holds exactly when the literal under it does not: its expression is false, or undefined
// (a ref into a missing document, a call with no result). The variables around it are seen inside, but
// nothing bound inside escapes: the env that holds is the env the literal was reached under, unchanged.
// An error the inner literal raises is OPA's answer still, so it propagates rather than reading as false.
//
// The parser core reads `not` as a fallback while this leaf is a stub, marking the inner literal
// `negated`; the syntax here reads the same shape itself. The evaluation core answers a negated literal in
// its own reduced way (a call or a `false` under `not` never holds there), so this leaf's evaluator stands
// in front of it (core/eval.js intercept), as the landed leaves do over the core. The shared negation
// evaluation (core/negation.js) answers negated expression literals in front of this one, lifting what OPA
// lifts out of the expression (core/negation-lift.js) before the negation runs; this evaluator answers the
// negated literals that reach it.
//
// OPA lifts the dynamic terms of a negated expression out before safety runs, so a variable a lifted ref
// binds (`not input.xs[i] > 5`) is safe and escapes. Safety here hoists nested calls and non-variable ref
// heads, not the refs themselves, so this leaf readies each negated expression the same way before the
// stages run: every term core/negation-lift.js would take out is wrapped as `{"v": term}.v`, whose object
// head safety hoists into an equality that binds the ref's variables, and which evaluates to the term's
// value, undefined exactly when the term is.

import { clone, rewriteChildren, walk } from '../core/ast-walk.js';
import { evalLiteral, intercept } from '../core/eval.js';
import { lifted } from '../core/negation-lift.js';
import { defineNode, defineSyntax, ruleOf } from '../core/registry.js';
import { ASSIGN, UNIFY } from '../core/syntax.js';
import { makeBuiltinRef, tryCommaIn } from '../parser/expr.js';

// `not` is already consumed: the rest is one expression literal, an `=` or `:=` making it the call of
// `eq` or `assign` as in any body, marked negated.
function parseNot(p, start) {
  let term = tryCommaIn(p, p.parseTerm(0));
  if (p.at('=') || p.at(':=')) {
    const op = p.next();
    const right = p.parseTerm(0);
    term = {
      kind: 'Call',
      text: p.text(start),
      fn: makeBuiltinRef(op.value === ':=' ? ASSIGN : UNIFY),
      args: [term, right],
      target: null,
      infix: op.value,
    };
  }
  return { kind: 'Expr', text: p.text(start), term, negated: true, with: [] };
}

function* evalNot(literal, env) {
  const inner = { ...literal, negated: false };
  const it = evalLiteral(inner, env)[Symbol.iterator]();
  const holds = !it.next().done;
  it.return?.();
  if (!holds) yield env;
}

// `term` read through an object head, `{"v": term}.v`: the term's value, undefined when it is, with its
// ref variables bound by the equality safety hoists the head into.
function throughObject(term) {
  const key = { kind: 'Scalar', value: 'v', text: '"v"' };
  return {
    kind: 'Ref',
    text: term.text,
    head: { kind: 'ObjectTerm', text: term.text, entries: [[key, term]] },
    path: [{ kind: 'Scalar', value: 'v', text: 'v' }],
  };
}

// `term` with each variable named in `subs` replaced by its term, cloned in.
function substituted(term, subs) {
  if (term.kind === 'Var' && subs.has(term.name)) return clone(subs.get(term.name));
  rewriteChildren(term, (child) => substituted(child, subs));
  return term;
}

// The builtin name a call's function ref spells, before the compiler resolves its target.
function fnName(call) {
  const { fn } = call;
  if (fn?.kind !== 'Ref' || fn.head?.kind !== 'Var') return undefined;
  if (!fn.path.every((seg) => seg.kind === 'Scalar' && typeof seg.value === 'string')) return undefined;
  return [fn.head.name, ...fn.path.map((seg) => seg.value)].join('.');
}

// The negated expression `term` with what OPA lifts out of it wrapped, so safety binds what the lifts
// bind; the expression itself, unchanged in value and in when it is undefined. The lift reads a call's
// resolved target to tell `=` and `==` from other calls, so the copy it reads carries those two targets
// as the parser spelled them.
function liftWrapped(term, inQuery) {
  const copy = clone(term);
  walk([copy], (node) => {
    if (node.kind === 'Call' && node.target === null) {
      const name = fnName(node);
      if (name === 'eq' || name === 'equal') node.target = { kind: 'builtin', name };
    }
  });
  const { term: rest, lifts } = lifted(copy, inQuery);
  if (lifts.length === 0) return term;
  const subs = new Map();
  for (const lift of lifts) subs.set(lift.name, throughObject(substituted(lift.term, subs)));
  return substituted(rest, subs);
}

// Every negated expression literal under `roots`, its term lift-wrapped; `inQuery` as core/negation.js
// reads it (a query's `==` stays a call, a module rule's is read as `=`).
function readyNegations(roots, inQuery) {
  walk(roots, (node) => {
    if (node.kind === 'Expr' && node.negated === true) node.term = liftWrapped(node.term, inQuery);
  });
}

const complete = ruleOf('complete');
const { prepare } = complete;
complete.prepare = (program) => {
  readyNegations(program.query, true);
  for (const module of program.modules) readyNegations(module.rules, false);
  prepare?.(program);
};

defineSyntax('literal', 'not', parseNot);
defineNode('Not', evalNot);
intercept('literal', 'Not', (literal, env) => evalNot(literal, env));
