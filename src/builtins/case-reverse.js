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

// One family breaks the refuse-expansions rule: the Greek letters with ypogegrammeni
// (U+1F80-1F87, U+1F90-1F97, U+1FA0-1FA7, and U+1FB3/U+1FC3/U+1FF3) expand under
// JavaScript's full uppercase mapping (ᾀ -> ἈΙ) yet have a simple one-rune uppercase
// (ᾀ -> ᾈ, ᾳ -> ᾼ), which is what Go's unicode.ToUpper returns. Those runes take the
// simple mapping from this table instead of being left unchanged.
const SIMPLE_UPPER = new Map();
for (const base of [0x1f80, 0x1f90, 0x1fa0]) {
  for (let i = 0; i < 8; i++) SIMPLE_UPPER.set(base + i, base + i + 8);
}
SIMPLE_UPPER.set(0x1fb3, 0x1fbc).set(0x1fc3, 0x1fcc).set(0x1ff3, 0x1ffc);

function mapRunes(text, map) {
  let out = '';
  for (const rune of text) {
    const mapped = map(rune);
    out += [...mapped].length === 1 ? mapped : rune;
  }
  return out;
}

function upperRune(rune) {
  const simple = SIMPLE_UPPER.get(rune.codePointAt(0));
  return simple === undefined ? rune.toUpperCase() : String.fromCodePoint(simple);
}

defineBuiltin('lower', {
  fn: ([value]) => mapRunes(operandOf('lower', 1, value, 'string'), (rune) => rune.toLowerCase()),
});
defineBuiltin('upper', {
  fn: ([value]) => mapRunes(operandOf('upper', 1, value, 'string'), upperRune),
});
defineBuiltin('strings.reverse', {
  fn: ([value]) => [...operandOf('reverse', 1, value, 'string')].reverse().join(''),
});
