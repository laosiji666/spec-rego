# L022-some: `some x, y`

`some x` and `some x, y` declare local variables, as OPA v1.23.0 writes them: the literal
binds nothing, and the declared variables are bound by the literals that use them or are
unsafe. A declared variable's scope is the body it stands in: a nested body (a
comprehension's, an `every`'s, an `and`/`or` operand's) captures it, and a `some` of the
same name there declares a new local that shadows it. The `locals` stage renames the
declarations apart; the `declarations` stage reports their misuse — declared twice
(`var x declared above`), assigned or referenced before the declaration, a function's
argument redeclared, a declared variable nothing uses (`declared var x unused`). A
wildcard declaration declares nothing (`some _` is accepted and binds no variable).

The parse reads the terms after `some` tighter than `in`, as OPA's parseSome does: when
`in` follows, the terms are the key and value patterns and the `some in` leaf (L024) reads
the rest, so patterns (`some {"a": a} in xs`) parse; otherwise every term must be a
variable (`expected var token`).

A root document may not be declared in a module (`variables must not shadow input (use a
different variable name)`), reported before the body's other errors as OPA's rewrite of
locals does; a `with` modifier on a declaration is refused (`with keyword cannot be used
with some declarations`). In a query a root document may be declared, and from the
declaration on the bare name reads as the variable it is: it must be bound before use
(`var input is unsafe`), a use before its binder is reordered after it as safety would,
and a nested declaration shadows it in its own body. A `with` target and a call's name
keep reading the document.
