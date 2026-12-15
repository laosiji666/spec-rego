# L033-recursion: Recursion

The `recursion` compile stage, OPA v1.23.0's `checkRecursion`: rules and functions that depend on
themselves are a compile error, `rego_recursion_error`. The stage builds the rule dependency graph —
one node per rule, an else clause a node of its own, an edge for every data ref a rule's body or head
(head arguments, key and value) may select, refs under negation, `every`, comprehensions and `with`
included — and reports every rule that can reach itself, one error per such rule in rule-tree order
(children in key order, a rule before its else clauses). A cycle of static edges is `rule <ref> is
recursive: <chain>`; when every cycle passes through a ref whose variable term may or may not select
the rule that closes it, the error is `may be recursive` and names the first dynamic edge: the ref
(truncated at the target's length, `in <rule>` when it is not the cycle's first edge), the values its
terms need (`refers to <target> if <term> is <value>`, at most two conditions, `could refer to` when
there is no such short condition or a condition cannot hold), and where each term gets its value when
known (input, a rule, a constant collection, a builtin, a head key or argument).

Before edges are drawn, a variable ref term is narrowed to the constant values earlier body bindings
give it — equalities (including `:=`) and `some … in` over constant collections, resolved in written
body order, first binding per variable, chains that only resolve backwards not followed, at most 64
expanded refs. A variable not bound ahead of the ref and occurring once in it enumerates like a
wildcard, so its edge is static; any other variable term makes the edge dynamic. Because OPA builds
its graph before safety reorders bodies, the stage recovers the written body order by re-parsing each
module's source and matching literals by text (literals safety synthesized sort just after the literal
before them); a module that cannot be paired keeps its compiled order. The stage supersedes the
modules stage's reduced recursion check through the stage-error review, so recursion is reported in
OPA's stage order: after module safety, before type checking, and ahead of query safety errors.
