import { describe, expect, it } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import {
  FISCAL_PERIOD_UNLOCK_FORBIDDEN_CODE,
  FiscalPeriodUnlockService,
} from './fiscal-period-unlock.service.js';

describe('FiscalPeriodUnlockService role gate (AUT-2921)', () => {
  const serviceFor = (role: string) =>
    new FiscalPeriodUnlockService(
      {} as never,
      { getAuthenticatedUser: () => ({ role }) } as never,
      {} as never,
      {} as never,
      {} as never,
    );

  it.each(['ACCOUNTING', 'SALES', 'TECH', 'DEMO'])(
    'refuses %s with FISCAL_PERIOD_UNLOCK_FORBIDDEN before anything is read',
    async (role) => {
      const service = serviceFor(role);
      const attempts = [
        service.preview(),
        service.unlock({ new_lock_date: null, reason: 'Grund' }),
      ];

      for (const attempt of attempts) {
        const error: unknown = await attempt.catch((e: unknown) => e);
        expect(error).toBeInstanceOf(ForbiddenException);
        expect((error as ForbiddenException).getResponse()).toMatchObject({
          code: FISCAL_PERIOD_UNLOCK_FORBIDDEN_CODE,
        });
      }
    },
  );
});
