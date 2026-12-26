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

test('names a column that became optional', () => {
  const current = previous.replace('  state State\n', '  state State?\n');
  assert.deepEqual(findRollbackHazards(previous, current), ['old reads fail: Order.state became optional']);
});

test('names a changed column type', () => {
  const current = previous.replace('  note  String?\n', '  note  Int?\n');
  assert.deepEqual(findRollbackHazards(previous, current), ['column type changed: Order.note String -> Int']);
});

test('names a removed enum value', () => {
  const current = previous.replace('  OPEN\n', '  DONE\n');
  assert.deepEqual(findRollbackHazards(previous, current), [
    'old reads fail: enum State gained DONE',
    'old writes fail: enum State lost OPEN',
  ]);
});
