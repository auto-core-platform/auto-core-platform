import { describe, expect, it, jest } from '@jest/globals';
import { RegisterPaymentService } from './register-payment.service.js';

type Stored = { signing_state: string; request_hash: string | null };

/** AUT-4490: a booking that was refused after its draft existed must not block the retry. */
describe('RegisterPaymentService.requestKey', () => {
  function service(rows: Record<string, Stored>) {
    const findFirst = jest.fn((args: { where: { idempotency_key: string } }) =>
      Promise.resolve(rows[args.where.idempotency_key] ?? null),
    );
    const unused = undefined as never;
    return new RegisterPaymentService(
      { cashMovement: { findFirst } } as never,
      unused,
      unused,
      unused,
      unused,
      unused,
    );
  }

  const refused = { signing_state: 'CANCELLED', request_hash: null };

  it.each([
    ['a new request', {}, 'k'],
    ['a refused one', { k: refused }, 'k~2'],
    ['one refused twice', { k: refused, 'k~2': refused }, 'k~3'],
    [
      'a booked one',
      { k: { signing_state: 'SIGNED', request_hash: 'h' } },
      'k',
    ],
    [
      'a booked retry',
      { k: refused, 'k~2': { signing_state: 'SIGNED', request_hash: 'h' } },
      'k~2',
    ],
    [
      'one still being booked',
      { k: { signing_state: 'DRAFT', request_hash: null } },
      'k',
    ],
  ])(
    'WHEN it is %s THEN its key is resolved',
    async (_case, rows, expected) => {
      await expect(
        service(rows).requestKey('tenant', 'k'),
      ).resolves.toMatchObject({ key: expected });
    },
  );
});
