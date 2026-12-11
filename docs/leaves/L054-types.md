# L054-types

`is_array`, `is_boolean`, `is_null`, `is_number`, `is_object`, `is_set`, `is_string` and `type_name`, as
OPA v1.23.0 answers them. The catalogue declares every operand `any`, so none of these builtins errors:
a value of another type is simply `false`, and `type_name` is the name of the value's type in OPA's words
(`null`, `boolean`, `number`, `string`, `array`, `object`, `set`).

The checks are `core/value.js`'s own type tests, so the value model's distinctions stand: a set is not an
object, an array is neither, and `false` is a boolean like any other value.
