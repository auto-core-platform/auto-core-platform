import { describe, expect, it } from 'vitest';
import { resolveImportUndoBaseline } from './import-undo.helpers.js';

describe('resolveImportUndoBaseline', () => {
  const createdAt = new Date('2026-10-01T08:00:00.000Z');
  const early = new Date('2026-10-01T09:00:00.000Z');
  const late = new Date('2026-10-01T10:00:00.000Z');

  it.each([
    {
      label: 'appliedAt only',
      appliedAt: early,
      failed_at: null,
      expected: early,
    },
    {
      label: 'failed_at only',
      appliedAt: null,
      failed_at: late,
      expected: late,
    },
    {
      label: 'later failed_at',
      appliedAt: early,
      failed_at: late,
      expected: late,
    },
    {
      label: 'later appliedAt',
      appliedAt: late,
      failed_at: early,
      expected: late,
    },
    {
      label: 'neither: createdAt, never updatedAt',
      appliedAt: null,
      failed_at: null,
      expected: createdAt,
    },
  ])('$label', ({ appliedAt, failed_at, expected }) => {
    expect(resolveImportUndoBaseline({ appliedAt, failed_at, createdAt })).toBe(
      expected,
    );
  });
});
