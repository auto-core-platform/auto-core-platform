import { describe, expect, it } from 'vitest';
import {
  buildReturnCorrectionNote,
  resolveReturnCorrection,
} from './loaner-return-correction.helpers.js';

const stored = { odometer_in: 101000, fuel_in: 50, damage_notes_in: 'Delle' };

describe('resolveReturnCorrection', () => {
  it('lists every changed value with its old one', () => {
    expect(
      resolveReturnCorrection(stored, {
        odometerIn: 10100,
        fuelIn: 75,
        damageNotesIn: '',
        newDamages: [{ zone: 'ROOF', note: 'Delle Dach' }],
        reason: 'x',
      }),
    ).toEqual({
      damageNotesIn: null,
      changes: ['km 101000 → 10100', 'Tank 50% → 75%', '"Delle" → "–"', '+1 ⚠'],
    });
  });

  it('keeps an omitted damage text and reports no change', () => {
    expect(
      resolveReturnCorrection(stored, {
        odometerIn: 101000,
        fuelIn: 50,
        reason: 'x',
      }),
    ).toEqual({ damageNotesIn: 'Delle', changes: [] });
  });
});

describe('buildReturnCorrectionNote', () => {
  it('appends one history line in workshop time to the note', () => {
    expect(
      buildReturnCorrectionNote(
        'Abholung am Abend',
        ['km 101000 → 10100'],
        'Tippfehler',
        new Date('2026-12-06T09:15:00.000Z'),
      ),
    ).toBe(
      'Abholung am Abend\n✎ 06.12.2026 10:15 · km 101000 → 10100 · Tippfehler',
    );
  });
});
