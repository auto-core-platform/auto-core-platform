import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  hasValidDueDay,
  isBlockActive,
  proposedLevel,
  reachedLevel,
  type ProposalLevelConfig,
} from './dunning-proposal.rules.js';

const config = (level: number, days: number): ProposalLevelConfig => ({
  level,
  days_after_due: days,
  min_amount: new Prisma.Decimal(0),
  fee_amount_private: null,
  postage_amount_private: null,
  consumer_fee_agb_confirmed: false,
});
const LEVELS = [config(0, 7), config(1, 21), config(2, 35)];

describe('dunning proposal rules', () => {
  it('reaches the highest level whose threshold is met', () => {
    expect(reachedLevel(LEVELS, 0)).toBeNull();
    expect(reachedLevel(LEVELS, 6)).toBeNull();
    expect(reachedLevel(LEVELS, 7)?.level).toBe(0);
    expect(reachedLevel(LEVELS, 21)?.level).toBe(1);
    expect(reachedLevel(LEVELS, 400)?.level).toBe(2);
  });

  it('proposes only levels above the current one', () => {
    expect(proposedLevel(LEVELS, 30, 0)?.level).toBe(1);
    expect(proposedLevel(LEVELS, 30, 1)).toBeNull();
    expect(proposedLevel(LEVELS, 40, 1)?.level).toBe(2);
    expect(proposedLevel(LEVELS, 40, 2)).toBeNull();
  });

  it('holds a block through its last day', () => {
    expect(isBlockActive(false, null, '2026-06-29')).toBe(false);
    expect(isBlockActive(true, null, '2026-06-29')).toBe(true);
    expect(isBlockActive(true, new Date('2026-06-29'), '2026-06-29')).toBe(
      true,
    );
    expect(isBlockActive(true, new Date('2026-06-28'), '2026-06-29')).toBe(
      false,
    );
  });

  it('rejects a missing or pre-invoice due day', () => {
    expect(hasValidDueDay(null, '2026-01-01')).toBe(false);
    expect(hasValidDueDay('2025-12-31', '2026-01-01')).toBe(false);
    expect(hasValidDueDay('2026-01-01', '2026-01-01')).toBe(true);
  });
});
