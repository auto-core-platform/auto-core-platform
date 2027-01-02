import { describe, expect, it, vi } from 'vitest';
import { AtSigningService } from './at-signing.service.js';
import { AtProviderError } from './austrian-setup.types.js';

/** AUT-4499: a reported outage is over only once a receipt is signed. */
describe('AtSigningService for a register reported as OUTAGE', () => {
  const movement = {
    id: 'mov-1',
    tenant_id: 'tenant-1',
    register_id: 'reg-1',
    site_id: 'site-1',
    signing_state: 'UNSIGNED_REPLAY_PENDING',
    ended_at: new Date(),
    corrects_movement: null,
    request_body: { sign: {} },
  };

  function setup(signing: 'works' | 'down') {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ locked: true }]),
      cashMovement: {
        // The one waiting movement, then nothing more.
        findFirst: vi
          .fn()
          .mockResolvedValueOnce(movement)
          .mockResolvedValue(null),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      cashRegister: {
        findFirstOrThrow: vi.fn().mockResolvedValue({
          id: 'reg-1',
          tenant_id: 'tenant-1',
          state: 'OUTAGE',
          provider_register_id: 'provider-1',
        }),
        updateMany: vi.fn(),
      },
      registerOutage: {
        findFirst: vi.fn().mockResolvedValue({ id: 'outage-1' }),
        updateMany: vi.fn(),
        create: vi.fn(),
      },
    };
    const prisma = {
      cashMovement: {
        findMany: vi.fn().mockResolvedValue([{ register_id: 'reg-1' }]),
      },
      $transaction: (run: (client: typeof tx) => unknown) => run(tx),
    };
    const answer = () =>
      signing === 'works'
        ? Promise.resolve({ signed: true })
        : Promise.reject(
            new AtProviderError('unavailable', 'retrieveReceipt'),
          );
    const provider = {
      setRegisterState: vi.fn().mockResolvedValue(undefined),
      retrieveReceipt: vi.fn(answer),
      signReceipt: vi.fn(answer),
    };
    const accounts = {
      find: vi.fn().mockResolvedValue({}),
      credentialsOf: vi.fn().mockReturnValue({}),
    };
    const service = new AtSigningService(
      prisma as never,
      accounts as never,
      provider as never,
    );
    const states = () =>
      provider.setRegisterState.mock.calls.map((call: unknown[]) => call[2]);
    return { service, tx, states };
  }

  it('A8: WHEN signing still fails THEN the provider is set back to OUTAGE and no end is written', async () => {
    const { service, tx, states } = setup('down');

    await service.recover('tenant-1', new Date());

    expect(states()).toEqual(['INITIALIZED', 'OUTAGE']);
    expect(tx.cashRegister.updateMany).not.toHaveBeenCalled();
    expect(tx.registerOutage.updateMany).not.toHaveBeenCalled();
  });

  it('A8: WHEN the receipt is signed THEN the register is active and the end is written', async () => {
    const { service, tx, states } = setup('works');

    await service.recover('tenant-1', new Date());

    expect(states()).toEqual(['INITIALIZED']);
    expect(tx.cashRegister.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { state: 'ACTIVE' } }),
    );
    expect(tx.registerOutage.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { end_reported_at: expect.any(Date) },
      }),
    );
  });
});
