// L058-case-reverse: lower, upper, strings.reverse (DESIGN.md "Leaves").

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const value = (query) => JSON.parse(rego({ query }))[0].bindings.x;

test('lower and upper map every rune', () => {
  assert.equal(value('x := lower("AbCdEf")'), 'abcdef');
  assert.equal(value('x := upper("AbCdEf")'), 'ABCDEF');
  assert.equal(value('x := lower("")'), '');
  assert.equal(value('x := upper("héllo ß")'), 'HÉLLO ß');
  assert.equal(value('x := lower("İΣΣ")'), 'İσσ');
  assert.equal(value('x := upper("ﬀςµ")'), 'ﬀΣΜ');
  // Greek ypogegrammeni letters: Go's simple uppercase exists even though the full
  // mapping expands (ᾀ -> ἈΙ), so upper takes the one-rune form.
  assert.equal(value('x := upper("ᾀᾳῃῳ")'), 'ᾈᾼῌῼ');
  assert.equal(value('x := lower("ᾈᾼ")'), 'ᾀᾳ');
});

test('strings.reverse reverses code points', () => {
  assert.equal(value('x := strings.reverse("bar")'), 'rab');
  assert.equal(value('x := strings.reverse("")'), '');
  assert.equal(value('x := strings.reverse("1😀𝛾")'), '𝛾😀1');
});

test('a wrong operand type is the eval_type_error, strict only', () => {
  assert.throws(
    () => rego({ query: 'x := strings.reverse(data.foo)', data: '{"foo":123}', strict: true }),
    (err) => err.code === 'eval_type_error'
      && err.message === 'reverse: operand 1 must be string but got number',
  );
  assert.equal(rego({ query: 'x := lower(data.foo)', data: '{"foo":1}' }), '[]');
});
