# L043-count

`count` over arrays, objects, sets and strings, as OPA v1.23.0's `builtinCount` answers it: an array's
length, an object's number of keys, a set's number of elements, and a string's number of code points
(runes), never UTF-16 units.

Any other operand throws the `eval_type_error` of DESIGN.md "Errors"
(`count: operand 1 must be one of {array, object, set, string} but got number`), built with
`core/operands.js`; the evaluator decides whether it leaves the call undefined or, under `strict`,
answers the whole query.

The module also retires `count` from L005-eval's `SIMPLE_BUILTINS` stopgap, which counted strings by
UTF-16 units and left a wrong-typed operand undefined, so the builtin-table path (output argument and
strict errors included) is the one that runs, as L015-compare does for its names.
