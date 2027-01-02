import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StockMoveService } from './stock-move.service.js';

describe('StockMoveService unit check (AUT-1467)', () => {
  const tx = {
    storageLocation: {
      findMany: vi.fn().mockResolvedValue([
        { id: 'bin-a', site_id: 'site-1', type: 'bin' },
        { id: 'bin-b', site_id: 'site-1', type: 'bin' },
      ]),
    },
    catalogItem: { findFirst: vi.fn() },
    $queryRaw: vi.fn().mockResolvedValue([]),
    inventoryStock: {
      findFirst: vi.fn().mockResolvedValue({
        quantity_on_hand: '10',
        quantity_reserved: '0',
      }),
    },
    site: { findFirst: vi.fn().mockResolvedValue(null) },
    averageCostValuation: { findFirst: vi.fn().mockResolvedValue(null) },
  };
  const ledger = { recordTransactions: vi.fn() };
  const tenantContext = { getTenantId: vi.fn().mockResolvedValue('t-1') };
  const siteContext = {
    listAuthorizedSiteIds: vi.fn().mockResolvedValue(['site-1']),
  };
  const service = new StockMoveService(
    { $transaction: vi.fn() } as never,
    ledger as never,
    tenantContext as never,
    siteContext as never,
    { setForLocation: vi.fn() } as never,
  );
  const params = {
    itemId: 'i-1',
    fromLocationId: 'bin-a',
    toLocationId: 'bin-b',
  };

  beforeEach(() => vi.clearAllMocks());

  it('rejects a fractional move of a piece item, scoped to the tenant', async () => {
    tx.catalogItem.findFirst.mockResolvedValue({ id: 'i-1', unit: 'pcs' });

    await expect(
      service.moveWithinSite({ ...params, quantity: 0.5 }, tx as never),
    ).rejects.toMatchObject({ response: { code: 'STOCK_QUANTITY_NOT_WHOLE' } });
    expect(tx.catalogItem.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'i-1', tenant_id: 't-1' } }),
    );
    expect(ledger.recordTransactions).not.toHaveBeenCalled();
  });

  it('still moves fractional litres', async () => {
    tx.catalogItem.findFirst.mockResolvedValue({ id: 'i-1', unit: 'l' });

    const result = await service.moveWithinSite(
      { ...params, quantity: 0.5 },
      tx as never,
    );

    expect(result.quantity).toBe('0.5');
    expect(ledger.recordTransactions).toHaveBeenCalledWith(
      [
        expect.objectContaining({ type: 'TRANSFER_OUT' }),
        expect.objectContaining({ type: 'TRANSFER_IN' }),
      ],
      tx,
    );
  });

  describe('inactive or deleted target (AUT-2555)', () => {
    const moveInto = async (target: Record<string, unknown>) => {
      tx.storageLocation.findMany.mockResolvedValueOnce([
        {
          id: 'bin-a',
          site_id: 'site-1',
          type: 'bin',
          is_active: true,
          deletedAt: null,
        },
        { id: 'bin-b', site_id: 'site-1', type: 'bin', ...target },
      ]);
      tx.catalogItem.findFirst.mockResolvedValue({ id: 'i-1', unit: 'pcs' });
      return service.moveWithinSite({ ...params, quantity: 1 }, tx as never);
    };

    it.each([
      ['deactivated', { is_active: false, deletedAt: null }],
      ['deleted', { is_active: true, deletedAt: new Date() }],
    ])(
      'answers 409 LOCATION_INACTIVE for a %s target bin and books nothing',
      async (_name, target) => {
        await expect(moveInto(target)).rejects.toMatchObject({
          status: 409,
          response: { code: 'LOCATION_INACTIVE' },
        });
        expect(ledger.recordTransactions).not.toHaveBeenCalled();
      },
    );

    it('still moves stock out of a deactivated source bin', async () => {
      tx.storageLocation.findMany.mockResolvedValueOnce([
        {
          id: 'bin-a',
          site_id: 'site-1',
          type: 'bin',
          is_active: false,
          deletedAt: null,
        },
        {
          id: 'bin-b',
          site_id: 'site-1',
          type: 'bin',
          is_active: true,
          deletedAt: null,
        },
      ]);
      tx.catalogItem.findFirst.mockResolvedValue({ id: 'i-1', unit: 'pcs' });
      await service.moveWithinSite({ ...params, quantity: 1 }, tx as never);
      expect(ledger.recordTransactions).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            locationId: 'bin-a',
            type: 'TRANSFER_OUT',
          }),
          expect.objectContaining({ locationId: 'bin-b', type: 'TRANSFER_IN' }),
        ],
        tx,
      );
    });
  });

  describe('staging totes and transit locations (AUT-3136)', () => {
    it.each([
      ['from a tote', 'staging_tote', 'bin'],
      ['into a tote', 'bin', 'staging_tote'],
      ['from a transit location', 'in_transit', 'bin'],
      ['into a transit location', 'bin', 'in_transit'],
    ])(
      'WHEN moving %s THEN answers 422 and books nothing',
      async (_name, fromType, toType) => {
        tx.storageLocation.findMany.mockResolvedValueOnce([
          { id: 'bin-a', site_id: 'site-1', type: fromType },
          { id: 'bin-b', site_id: 'site-1', type: toType },
        ]);

        await expect(
          service.moveWithinSite({ ...params, quantity: 1 }, tx as never),
        ).rejects.toMatchObject({
          status: 422,
          response: { code: 'STOCK_LOCATION_PICKING_MANAGED' },
        });
        expect(ledger.recordTransactions).not.toHaveBeenCalled();
      },
    );
  });
});
