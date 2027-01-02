import { describe, expect, it, vi } from 'vitest';
import { VehiclePurchaseStatus, VehicleTaxScheme } from '@prisma/client';
import { VehiclePurchaseTaxService } from './vehicle-purchase-tax.service.js';

/** AUT-3579: saving the tax case of a stored purchase reaches the car only for its current stock cycle. */
describe('VehiclePurchaseTaxService.confirm', () => {
  const setup = (latestPurchaseId: string) => {
    const tx = {
      vehiclePurchase: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'purchase-old',
          site_id: 'site-1',
          status: VehiclePurchaseStatus.RECEIVED,
          seller_type: 'VENDOR',
          inventory_role: 'USED',
          tax_basis: null,
          seller_invoice_number: null,
          vehicle_id: 'vehicle-1',
          customer: null,
          vehicle: { purchases: [{ id: latestPurchaseId }] },
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      vehicle: { updateMany: vi.fn() },
      user: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    const service = new VehiclePurchaseTaxService(
      {
        $transaction: (run: (client: typeof tx) => unknown) => run(tx),
      } as never,
      {
        getTenantId: () => 'tenant-1',
        getAuthenticatedUser: () => undefined,
      } as never,
      { listAuthorizedSiteIds: () => ['site-1'] } as never,
      { recordTenantMutation: vi.fn() } as never,
      { getSource: () => 'API' } as never,
    );
    return { service, tx };
  };

  it('WHEN the purchase is the current one THEN the car takes the tax type', async () => {
    const { service, tx } = setup('purchase-old');
    await service.confirm('purchase-old', { tax_basis: 'VAT_SHOWN' });
    expect(tx.vehicle.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { tax_scheme: VehicleTaxScheme.STANDARD },
      }),
    );
    // A sold car takes it too: a take-back returns it to stock with this tax type.
    expect(tx.vehicle.updateMany.mock.calls[0][0].where).not.toHaveProperty(
      'stock_status',
    );
  });

  it('WHEN the car was bought again since THEN only the old purchase is answered', async () => {
    const { service, tx } = setup('purchase-new');
    await service.confirm('purchase-old', { tax_basis: 'VAT_SHOWN' });
    expect(tx.vehiclePurchase.updateMany).toHaveBeenCalled();
    expect(tx.vehicle.updateMany).not.toHaveBeenCalled();
  });
});
