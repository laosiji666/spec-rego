// Shared pieces of L022-some (src/lang/some.js and its submodules): the nested-body kinds, the
// root-document tests, and the `Some` literals under a node.

import { walk } from '../../core/ast-walk.js';
import { ROOT_DOCUMENTS } from '../../core/syntax.js';

export const CLOSURES = new Set(['ArrayCompr', 'SetCompr', 'ObjectCompr']);

export const isRootVar = (v) => ROOT_DOCUMENTS.includes(v.name);

export const isBareRoot = (node) => node.kind === 'Ref' && node.path.length === 0
  && node.head.kind === 'Var' && ROOT_DOCUMENTS.includes(node.head.name);

// Every `Some` literal under `roots`, nested bodies included.
export function someLiterals(roots) {
  const out = [];
  walk(roots, (node) => {
    if (node.kind === 'Some') out.push(node);
  });
  return out;
}

