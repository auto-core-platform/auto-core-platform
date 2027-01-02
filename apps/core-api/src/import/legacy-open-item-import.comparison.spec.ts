import { describe, expect, it } from 'vitest';
import {
  compareOpenItemSnapshots,
  needsSnapshotConfirmation,
  openItemFingerprint,
  type ComparedOpenItem,
} from './legacy-open-item-import.comparison.js';

const item = (
  externalId: string,
  remaining = '10.00',
  source = 'a',
): ComparedOpenItem => ({
  source_system: source,
  external_id: externalId,
  remaining_amount: remaining,
  fingerprint: openItemFingerprint({
    doc_no: externalId,
    doc_date: '2026-01-01',
    due_date: null,
    customer_id: 'c-1',
    original_amount: remaining,
    remaining_amount: remaining,
    instalments: [],
  }),
});

const many = (count: number) =>
  Array.from({ length: count }, (_, index) => item(`OI${index}`));

const compare = (
  current: ComparedOpenItem[],
  incoming: ComparedOpenItem[],
  sourceSystem = 'a',
) =>
  compareOpenItemSnapshots({
    current,
    incoming,
    sourceSystem,
    currentAsOf: '2026-01-02',
  });

describe('compareOpenItemSnapshots', () => {
  it('counts dropped, new and changed items with signed sums', () => {
    const result = compare(
      [item('A'), item('B', '-2.50'), item('C')],
      [item('A', '4.00'), item('D')],
    );
    expect(result).toMatchObject({
      current_count: 3,
      current_sum: '17.50',
      current_as_of: '2026-01-02',
      incoming_count: 2,
      incoming_sum: '14.00',
      removed: 2,
      added: 1,
      changed: 1,
      large_drop: true,
      source_changed: false,
    });
  });

  it('asks for confirmation only when more than half drops out', () => {
    expect(needsSnapshotConfirmation(compare(many(4), many(2)))).toBe(false);
    expect(needsSnapshotConfirmation(compare(many(5), many(2)))).toBe(true);
  });

  it('asks for confirmation when the source system changes', () => {
    const result = compare([item('A')], [item('A', '10.00', 'b')], 'b');
    expect(result).toMatchObject({
      source_changed: true,
      current_sources: ['a'],
      removed: 1,
      added: 1,
    });
    expect(needsSnapshotConfirmation(result)).toBe(true);
  });

  it('asks nothing when there is no current snapshot', () => {
    const result = compare([], [item('A')]);
    expect(result).toMatchObject({ current_sum: '0.00', added: 1 });
    expect(needsSnapshotConfirmation(result)).toBe(false);
    expect(needsSnapshotConfirmation(null)).toBe(false);
  });
});
