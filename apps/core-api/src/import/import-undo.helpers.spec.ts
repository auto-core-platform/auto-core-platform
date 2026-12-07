import { resolveImportUndoBaseline } from './import-undo.helpers.js';

describe('resolveImportUndoBaseline', () => {
  const createdAt = new Date('2026-10-01T08:00:00.000Z');
  const early = new Date('2026-10-01T09:00:00.000Z');
  const late = new Date('2026-10-01T10:00:00.000Z');

  it('uses appliedAt for an applied job', () => {
    expect(
      resolveImportUndoBaseline({
        appliedAt: early,
        failed_at: null,
        createdAt,
      }),
    ).toBe(early);
  });

  it('uses failed_at when appliedAt is missing', () => {
    expect(
      resolveImportUndoBaseline({
        appliedAt: null,
        failed_at: late,
        createdAt,
      }),
    ).toBe(late);
  });

  it('uses the later of appliedAt and failed_at', () => {
    expect(
      resolveImportUndoBaseline({
        appliedAt: early,
        failed_at: late,
        createdAt,
      }),
    ).toBe(late);
    expect(
      resolveImportUndoBaseline({
        appliedAt: late,
        failed_at: early,
        createdAt,
      }),
    ).toBe(late);
  });

  it('falls back to createdAt, never updatedAt', () => {
    expect(
      resolveImportUndoBaseline({
        appliedAt: null,
        failed_at: null,
        createdAt,
      }),
    ).toBe(createdAt);
  });
});
