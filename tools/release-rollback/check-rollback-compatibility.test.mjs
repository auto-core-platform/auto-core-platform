import test from 'node:test';
import assert from 'node:assert/strict';

import { findRollbackHazards } from './check-rollback-compatibility.mjs';

const previous = `
model Order {
  id    String @id
  note  String?
  state State
  items Item[]
}
enum State {
  OPEN
}
`;

test('additive optional, defaulted and relation fields are safe', () => {
  const current = previous.replace(
    'items Item[]',
    'items Item[]\n  extra String?\n  flag Boolean @default(false)',
  );
  assert.deepEqual(findRollbackHazards(previous, current), []);
});

test('names removed columns, new required columns and new enum values', () => {
  const current = previous
    .replace('  note  String?\n', '  site  String\n')
    .replace('  OPEN\n', '  OPEN\n  CLOSED\n');
  assert.deepEqual(findRollbackHazards(previous, current), [
    'removed column Order.note',
    'old inserts fail: Order.site is required without default',
    'old reads fail: enum State gained CLOSED',
  ]);
});

test('names a removed model', () => {
  assert.deepEqual(findRollbackHazards(previous, ''), ['removed model Order']);
});
