// L022-some, the declared-root reading: a root document a `some` declares is the variable of its
// name from the declaration on, and a declaration's shadow and `with` misuse are errors.

import { walk } from '../../core/ast-walk.js';
import { CLOSURES, isBareRoot, isRootVar, someLiterals } from './shared.js';

// The shadow and `with` errors of the `Some` literals under `roots`, [{line, col, message}].
export function declarationErrors(roots, shadow) {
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
export function declareQueryRoots(body, declared = new Set()) {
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
