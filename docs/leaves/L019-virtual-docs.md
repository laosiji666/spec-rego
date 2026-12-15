# L019-virtual-docs: Virtual documents

A ref that stops above rules reads a package as an object, as OPA v1.23.0 materializes virtual
documents: the extent of a rule-tree node holding no rules is an object of every child's document —
a child rule set's value, or a child package's extent, recursively. A child whose document is
undefined (an undefined rule, a function) contributes no key; a child package whose rules are all
undefined still contributes its empty object. A ref whose next segment is an unbound variable at
such a node (`data.pkg[x]`, `data[x]`) iterates the keys of the node's document — every virtual
child whose document is defined, and every base key no virtual child stands over — binding the
variable per key and walking on as the ground ref for that key would, so a value read through the
bound variable is the value the ground ref reads, base data below a package included. Ground
segments keep the core's walk and the partial-object leaf's key handling, conflicts included: a
conflicting rule raises through the extent and through iteration alike, while a ground key beside
it still reads. Registered as the `extent` hook, and as a Ref wrapper chained onto the
partial-object leaf's, which walks package nodes and delegates the rest of a ref to the wrapped
evaluator once the walk leaves them.
