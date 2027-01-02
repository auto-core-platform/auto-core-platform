import { describe, expect, it, vi } from 'vitest';
import { assertDestBinsValid } from './stock-transfer-line-validation.helpers.js';

const bin = { id: 'bin-1', code: 'F-1', site_id: 'site-2', type: 'bin' };

function txWith(location: Record<string, unknown>) {
  return {
    storageLocation: {
      findMany: vi
        .fn()
        .mockResolvedValue([
          { ...bin, is_active: true, deletedAt: null, ...location },
        ]),
    },
  } as never;
}

describe('assertDestBinsValid (AUT-2555)', () => {
  it('accepts an active bin on the to-site', async () => {
    await expect(
      assertDestBinsValid(txWith({}), 't-1', 'site-2', ['bin-1']),
    ).resolves.toBeUndefined();
  });

  it.each([
    ['deactivated', { is_active: false }],
    ['deleted', { deletedAt: new Date() }],
  ])(
    'answers 409 LOCATION_INACTIVE when a transfer is received into a %s bin',
    async (_name, state) => {
      await expect(
        assertDestBinsValid(txWith(state), 't-1', 'site-2', ['bin-1']),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'LOCATION_INACTIVE' },
      });
    },
  );

  it('keeps rejecting a location that is not a bin', async () => {
    await expect(
      assertDestBinsValid(txWith({ type: 'shelf' }), 't-1', 'site-2', [
        'bin-1',
      ]),
    ).rejects.toMatchObject({
      response: { code: 'STOCK_TRANSFER_DEST_BIN_INVALID' },
    });
  });
});
