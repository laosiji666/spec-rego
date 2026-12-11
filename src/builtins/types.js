// L054-types: is_array, is_boolean, is_null, is_number, is_object, is_set, is_string, type_name. Its row is
// in DESIGN.md "Leaves".
//
// OPA's type predicates (topdown/builtins.go: builtinIsArray and its siblings, builtinTypeName) answer over
// every value: the catalogue declares each operand `any`, so none of them ever errors -- a value of another
// type is simply false, and type_name is the type's name in OPA's words (ast.ValueName: "null", "boolean",
// "number", "string", "array", "object", "set"), which is core/value.js's typeName. The is_* checks are that
// module's own type tests, so a set is not an object and an array is neither, exactly as the value model
// keeps them apart.

import { defineBuiltin } from '../core/registry.js';
import { isArray, isBoolean, isNumber, isObject, isSet, isString, typeName } from '../core/value.js';

defineBuiltin('is_array', { fn: ([value]) => isArray(value) });
defineBuiltin('is_boolean', { fn: ([value]) => isBoolean(value) });
defineBuiltin('is_null', { fn: ([value]) => value === null });
defineBuiltin('is_number', { fn: ([value]) => isNumber(value) });
defineBuiltin('is_object', { fn: ([value]) => isObject(value) });
defineBuiltin('is_set', { fn: ([value]) => isSet(value) });
defineBuiltin('is_string', { fn: ([value]) => isString(value) });
defineBuiltin('type_name', { fn: ([value]) => typeName(value) });
