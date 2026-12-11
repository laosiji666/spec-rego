// L043-count: count over arrays, objects, sets and strings (code points). Its row is in DESIGN.md "Leaves".
//
// OPA's count (topdown/builtins.go: builtinCount) answers the length of an array, the number of keys of an
// object, the number of elements of a set, and for a string the number of runes -- code points, never UTF-16
// units (DESIGN.md "Values"). Any other operand is the eval_type_error DESIGN.md "Errors" spells out:
// `count: operand 1 must be one of {array, object, set, string} but got number`, built by core/operands.js.
// Whether that error stops the query (strict) or leaves the call undefined is the evaluator's business.
//
// L005-eval answers `count` inside the evaluator (eval/eval/builtins.js SIMPLE_BUILTINS) as a stopgap until
// this leaf lands, and that stopgap counts a string by UTF-16 units and leaves a wrong-typed operand
// undefined instead of erroring. Registering the table entry alone would never be reached, so this module
// also retires `count` from SIMPLE_BUILTINS, as L015-compare does for its six names: from then on the
// evaluator's builtin-table path (output argument, strict errors and all) calls the function below.

import { SIMPLE_BUILTINS } from '../eval/eval/builtins.js';
import { num } from '../core/number.js';
import { operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { isArray, isObject, isSet, isString } from '../core/value.js';

SIMPLE_BUILTINS.delete('count');

function countOf(value) {
  if (isString(value)) return [...value].length;
  if (isArray(value)) return value.length;
  if (isObject(value) || isSet(value)) return value.size;
  return undefined;
}

defineBuiltin('count', {
  fn: ([value]) => num(BigInt(countOf(operandOf('count', 1, value, 'array', 'object', 'set', 'string')))),
});
