# L058-case-reverse

`lower`, `upper` and `strings.reverse`, as OPA v1.23.0 answers them.

`lower`/`upper` are Go's `strings.ToLower`/`ToUpper`: each rune mapped through the simple (one-rune) Unicode
case mapping. A rune whose full mapping would expand (ß, İ, the ﬀ ligature) stays as it is, and no context
applies (a word-final Σ lowers to σ, never ς).

`strings.reverse` reverses the code points, so combining marks and variation selectors move in front of the
character they followed.

A wrong operand type throws the `eval_type_error` of DESIGN.md "Errors", built with `core/operands.js` and
named as OPA names it (`reverse: operand 1 must be string but got number`); the evaluator decides whether it
leaves the call undefined or, under `strict`, answers the whole query.
