// L058-case-reverse: lower, upper (Go's per-rune case maps), strings.reverse. Its row is in DESIGN.md "Leaves".
//
// OPA's lower/upper (topdown/builtins.go: builtinLower, builtinUpper) are Go's strings.ToLower/ToUpper, which
// map each rune through unicode.ToLower/ToUpper: the simple (one-rune) case mapping, never a full mapping that
// expands one rune into several. JavaScript's toLowerCase/toUpperCase apply full mappings (ß -> SS, İ -> i̇,
// ﬀ -> FF) and context (a word-final Σ -> ς), so each code point is mapped on its own and a mapping that does
// not stay one code point is refused, leaving the rune as it is -- Go's answer for those runes.
//
// strings.reverse (builtinStringsReverse) reverses the runes: code points, so a combining mark or a variation
// selector ends up in front of the character it followed. A wrong operand type is the eval_type_error of
// core/operands.js, named `reverse` as OPA names it.

import { operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';

function mapRunes(text, map) {
  let out = '';
  for (const rune of text) {
    const mapped = map(rune);
    out += [...mapped].length === 1 ? mapped : rune;
  }
  return out;
}

defineBuiltin('lower', {
  fn: ([value]) => mapRunes(operandOf('lower', 1, value, 'string'), (rune) => rune.toLowerCase()),
});
defineBuiltin('upper', {
  fn: ([value]) => mapRunes(operandOf('upper', 1, value, 'string'), (rune) => rune.toUpperCase()),
});
defineBuiltin('strings.reverse', {
  fn: ([value]) => [...operandOf('reverse', 1, value, 'string')].reverse().join(''),
});
