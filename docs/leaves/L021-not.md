# L021-not

Negation: `not expr`. A negated literal holds exactly when the literal under it does not — its expression
is `false`, or undefined, as a ref into a missing document is. Undefined reads as true under `not`, which
is the whole of the construct.

The variables bound around the negation are seen inside it, and nothing bound inside escapes: the env a
holding negation yields is the env it was reached under, unchanged. An error the inner literal raises
propagates as OPA's answer rather than reading as `false`.

What OPA lifts out of the expression before the negation runs — a call nested in it, a ref that is an
argument of its call, the refs among a ref's segments — is evaluated outside instead: a variable such a
ref binds (`not input.xs[i] > 5`) iterates there and escapes, one row per binding under which the rest
has no solution, and a lifted term that is undefined leaves the literal undefined. A ref on a side of
`=` stays in place, so its variables bind nothing outside.

The syntax reads one expression literal after `not` (an `=` or `:=` making it the `eq` or `assign` call,
as in any body) and marks it `negated`; the evaluator stands in front of the evaluation core's reduced
reading of a negated literal, under which a call or a `false` never held.
