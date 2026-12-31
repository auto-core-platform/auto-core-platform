import { describe, expect, it, jest } from '@jest/globals';
import { SiteDeactivationGuardService } from './site-deactivation-guard.service.js';

const none = () => ({
  count: jest.fn<(args: object) => Promise<number>>().mockResolvedValue(0),
});

describe('SiteDeactivationGuardService', () => {
  it('does not count cancelled sales orders or rejected quotes as open work (AUT-3360, AUT-3370)', async () => {
    const client = {
      inventoryStock: none(),
      stockTransfer: none(),
      workshopOrder: none(),
      salesOrder: none(),
      purchaseOrder: none(),
      vehiclePurchase: none(),
      vehicleOrder: none(),
      vehicleSale: none(),
      vehicle: none(),
      vehicleStock: none(),
    };

    await new SiteDeactivationGuardService(
      client as never,
    ).guardSiteDeactivation('tenant-1', 'site-1');

    expect(client.salesOrder.count).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        site_id: 'site-1',
        // DELIVERED is not in the list: it is still to be invoiced (AUT-4530).
        status: { notIn: ['INVOICED', 'CANCELLED', 'QUOTE_REJECTED'] },
      },
    });
  });
});
