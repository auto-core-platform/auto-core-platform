import { describe, expect, it, vi } from 'vitest';
import { seedDemoVehicleTradeInExample } from './vehicle-trade-in-demo.fixture.js';

describe('seedDemoVehicleTradeInExample', () => {
  it('creates the stock vehicle with a nested PURCHASE ledger entry without tenant_id', async () => {
    const tx = {
      vehicle: { create: vi.fn().mockResolvedValue({ id: 'vehicle-1' }) },
      vehiclePurchase: { create: vi.fn().mockResolvedValue({ id: 'purchase-1' }) },
      vehicleSale: { create: vi.fn().mockResolvedValue({ id: 'sale-1' }) },
    };
    const prisma = {
      customer: { create: vi.fn().mockResolvedValue({ id: 'customer-1' }) },
      $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<void>) => fn(tx)),
    } as any;
    const foundation = {
      defaultTenant: { id: 'tenant-1' },
      mainSite: { id: 'site-main' },
    } as any;

    await seedDemoVehicleTradeInExample(prisma, foundation, { id: 'showroom-1' }, { id: 'vendor-1' });

    const [{ data }] = tx.vehicle.create.mock.calls[0];
    expect(data.tenant_id).toBe('tenant-1');
    expect(data.purchases.create).not.toHaveProperty('tenant_id');
    expect(data.ledger_entries.create.entry_type).toBe('PURCHASE');
    expect(data.ledger_entries.create).not.toHaveProperty('tenant_id');
    expect(tx.vehicleSale.create).toHaveBeenCalledTimes(1);
  });
});
