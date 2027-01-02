import { describe, expect, it } from 'vitest';
import { WorkshopEstimateStatus } from '@prisma/client';
import { signatureDecisionBlock } from './workshop-estimate-decision.helpers.js';

const VALID_UNTIL = new Date('2026-12-01T10:00:00Z');
const BEFORE = new Date(VALID_UNTIL.getTime() - 1);
const AFTER = new Date(VALID_UNTIL.getTime() + 1);

describe('signatureDecisionBlock (AUT-2733)', () => {
  it.each([
    [WorkshopEstimateStatus.SENT, BEFORE, 'OPEN'],
    [WorkshopEstimateStatus.SENT, VALID_UNTIL, 'OPEN'],
    [WorkshopEstimateStatus.SENT, AFTER, 'LATE'],
    // The lazy expiry flipped the version, but the signature was in time.
    [WorkshopEstimateStatus.EXPIRED, BEFORE, 'OPEN'],
    [WorkshopEstimateStatus.EXPIRED, AFTER, 'LATE'],
    [WorkshopEstimateStatus.APPROVED, BEFORE, 'DECIDED'],
    [WorkshopEstimateStatus.DECLINED, BEFORE, 'DECIDED'],
    [WorkshopEstimateStatus.SUPERSEDED, BEFORE, 'LATE'],
    [WorkshopEstimateStatus.DRAFT, BEFORE, 'LATE'],
  ] as const)('%s signed at %s is %s', (status, signedAt, expected) => {
    expect(
      signatureDecisionBlock({ status, valid_until: VALID_UNTIL }, signedAt),
    ).toBe(expected);
  });

  it('treats a version without valid_until as open', () => {
    expect(
      signatureDecisionBlock(
        { status: WorkshopEstimateStatus.SENT, valid_until: null },
        AFTER,
      ),
    ).toBe('OPEN');
  });
});
