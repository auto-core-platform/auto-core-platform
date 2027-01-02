import { describe, expect, it } from 'vitest';
import { attachPickerlDue } from './attach-pickerl-due.js';

/** AUT-4238: the Austauschplakette hint is never shown after a heavy defect. */
describe('attachPickerlDue Austauschplakette hint', () => {
  const vehicle = {
    hu_au_applies: false,
    hu_au_due_date: null,
    first_registration_date: '2019-09-10',
    inspection_records: [
      {
        inspected_on: '2026-09-15',
        plaketten_valid_until_year: 2027,
        plaketten_valid_until_month: 9,
      },
    ],
  };
  const codes = (barriers?: {
    negativeBarrier?: boolean;
    externalConflictBarrier?: boolean;
  }) =>
    attachPickerlDue(
      { ...vehicle, pickerl_barriers: barriers },
      new Date('2027-06-01T12:00:00.000Z'),
    ).pickerl_due.warnings.map((warning) => warning.code);

  it('shows the hint without a barrier', () => {
    expect(codes()).toContain('AUSTAUSCHPLAKETTE_NOT_TRACKED');
  });

  it('hides it after a negative result', () => {
    const result = codes({ negativeBarrier: true });

    expect(result).not.toContain('AUSTAUSCHPLAKETTE_NOT_TRACKED');
    expect(result).toContain('EXTERNAL_RESULT_REQUIRES_REVIEW');
  });

  it('keeps it for a mere exchange conflict', () => {
    expect(codes({ externalConflictBarrier: true })).toContain(
      'AUSTAUSCHPLAKETTE_NOT_TRACKED',
    );
  });
});
