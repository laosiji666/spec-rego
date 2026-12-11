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
// in front of it (core/eval.js intercept), as the landed leaves do over the core.

import { evalLiteral, intercept } from '../core/eval.js';
import { defineNode, defineSyntax } from '../core/registry.js';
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

defineSyntax('literal', 'not', parseNot);
defineNode('Not', evalNot);
intercept('literal', 'Not', (literal, env) => evalNot(literal, env));
