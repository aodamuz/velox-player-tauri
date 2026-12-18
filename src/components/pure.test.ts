import test from 'node:test';
import assert from 'node:assert/strict';
import { shallowEqualProps } from './pure';

test('shallowEqualProps returns true for identical references and equal shallow fields', () => {
  const fn = () => {};
  const obj = { a: 1, b: 'ok', fn };
  assert.equal(shallowEqualProps(obj, obj), true);
  assert.equal(shallowEqualProps({ a: 1, b: 'ok', fn }, { a: 1, b: 'ok', fn }), true);
});

test('shallowEqualProps uses Object.is semantics for NaN and signed zero', () => {
  assert.equal(shallowEqualProps({ value: Number.NaN }, { value: Number.NaN }), true);
  assert.equal(shallowEqualProps({ value: 0 }, { value: -0 }), false);
});

test('shallowEqualProps detects added, removed, or changed keys', () => {
  assert.equal(shallowEqualProps({ a: 1 }, { a: 1, b: 2 }), false);
  assert.equal(shallowEqualProps({ a: 1, b: 2 }, { a: 1 }), false);
  assert.equal(shallowEqualProps({ a: 1 }, { a: 2 }), false);
  assert.equal(shallowEqualProps({ a: undefined }, { b: undefined }), false);
});
