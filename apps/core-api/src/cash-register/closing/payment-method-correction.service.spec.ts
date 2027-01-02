import { describe, expect, it, vi } from 'vitest';
import { PaymentMethodCorrectionService } from './payment-method-correction.service.js';

describe('PaymentMethodCorrectionService', () => {
  it('WHEN the movement is Austrian THEN it is refused before anything is read or booked', async () => {
    const payments = {
      movement: vi.fn().mockResolvedValue({ id: 'mov-1', country: 'AT' }),
    };
    // Every other collaborator is empty: touching one would fail the test.
    const service = new PaymentMethodCorrectionService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      payments as never,
      {} as never,
    );

    await expect(
      service.correct('site-1', 'mov-1', {
        idempotencyKey: 'key',
        kind: 'CARD',
        reason: 'Falsch',
      }),
    ).rejects.toMatchObject({
      response: { code: 'CASH_REGISTER_NOT_AVAILABLE' },
    });
  });
});
