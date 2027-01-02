import { jest } from '@jest/globals';
import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  Prisma,
  VehicleInventoryRole,
  VehicleLedgerEntryType,
  VehicleSaleStatus,
  VehicleStockStatus,
} from '@prisma/client';

type AnyFn = (...args: unknown[]) => Promise<unknown>;
const setOwnerInTx = jest.fn<AnyFn>().mockResolvedValue(undefined);
jest.unstable_mockModule('../vehicle/vehicle-party.writer.js', () => ({
  partyWriteContext: (tenantId: string) => ({ tenantId }),
  setOwnerInTx,
  addPartyInTx: jest.fn(),
  toPartyInterval: jest.fn(),
}));
jest.unstable_mockModule('../site/document-retarget.helpers.js', () => ({
  assertPersistedSiteId: (id: string) => id,
  lockSitesAndAssertActive: jest.fn<AnyFn>().mockResolvedValue(undefined),
  lockSitesBeforeFinanceSettings: jest.fn<AnyFn>().mockResolvedValue(undefined),
}));
jest.unstable_mockModule('./vehicle-sale.audit.js', () => ({
  findAuditActorId: jest.fn<AnyFn>().mockResolvedValue('actor-1'),
}));
const { VehicleSaleReversalService } =
  await import('./vehicle-sale-reversal.service.js');

const dec = (value: string) => new Prisma.Decimal(value);

const buildSale = (overrides: Record<string, unknown> = {}) => ({
  id: 'sale-1',
  tenant_id: 'tenant-1',
  site_id: 'site-1',
  sale_number: 'VS-2026-0001',
  status: VehicleSaleStatus.INVOICED,
  vehicle_id: 'vehicle-1',
  customer_id: 'buyer-1',
  sale_price: dec('19900.00'),
  cost_basis_snapshot: dec('15000.00'),
  inventory_role_snapshot: VehicleInventoryRole.USED,
  trade_in_purchase_id: null,
  purchase_price_snapshot: dec('12000.00'),
  vehicle: {
    inventory_role: VehicleInventoryRole.CUSTOMER,
    stock_status: null,
    customer_id: 'buyer-1',
  },
  invoice: {
    total_net: dec('16583.33'),
    credit_notes: [{ total_net: dec('16583.33') }],
  },
  ...overrides,
});

function setup(sale: ReturnType<typeof buildSale> | null) {
  const tx = {
    vehicleSale: {
      findFirst: jest.fn<AnyFn>().mockResolvedValue(sale),
      count: jest.fn<AnyFn>().mockResolvedValue(0),
      updateMany: jest.fn<AnyFn>().mockResolvedValue({ count: 1 }),
    },
    vehicle: { updateMany: jest.fn<AnyFn>().mockResolvedValue({ count: 1 }) },
    $queryRaw: jest.fn<AnyFn>().mockResolvedValue([]),
    vehiclePurchaseBill: { findMany: jest.fn<AnyFn>().mockResolvedValue([]) },
    vehicleLedgerEntry: {
      findFirst: jest.fn<AnyFn>().mockResolvedValue({ id: 'ledger-sale-1' }),
      findMany: jest.fn<AnyFn>().mockResolvedValue([]),
    },
  };
  const prisma = {
    ...tx,
    $transaction: jest.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
  };
  const ledger = {
    append: jest.fn<AnyFn>().mockResolvedValue({}),
    listForVehicle: jest.fn<AnyFn>().mockResolvedValue([]),
  };
  const audit = {
    recordTenantMutation: jest.fn<AnyFn>().mockResolvedValue(undefined),
  };
  const afterCommit = jest.fn<AnyFn>().mockResolvedValue(undefined);
  const tradeInReturn = {
    describe: jest.fn<AnyFn>().mockResolvedValue(null),
    keepCarTx: jest.fn<AnyFn>().mockResolvedValue(null),
    returnCarTx: jest.fn<AnyFn>().mockResolvedValue(afterCommit),
  };
  const service = new VehicleSaleReversalService(
    prisma as never,
    { getTenantId: jest.fn<AnyFn>().mockResolvedValue('tenant-1') } as never,
    {
      listAuthorizedSiteIds: jest.fn<AnyFn>().mockResolvedValue(['site-1']),
    } as never,
    ledger as never,
    audit as never,
    { getSource: () => 'API' } as never,
    tradeInReturn as never,
  );
  return { service, tx, ledger, audit, tradeInReturn, afterCommit };
}

describe('VehicleSaleReversalService (AUT-2946)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('reports an eligible fully credited sale', async () => {
    const { service } = setup(buildSale());
    await expect(service.getStatus('sale-1')).resolves.toMatchObject({
      eligible: true,
      blockedCode: null,
    });
  });

  it('scopes the sale lookup to tenant and authorized sites', async () => {
    const { service, tx } = setup(buildSale());
    await service.getStatus('sale-1');
    expect(tx.vehicleSale.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          site_id: { in: ['site-1'] },
        }),
      }),
    );
  });

  it('throws 404 for a sale outside the scope', async () => {
    const { service } = setup(null);
    await expect(service.getStatus('missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('takes the vehicle back into stock at the original cost basis', async () => {
    const { service, tx, ledger, audit } = setup(buildSale());
    await service.reverse('sale-1');

    expect(tx.vehicleSale.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: 'sale-1', tenant_id: 'tenant-1', status: 'INVOICED' },
      data: { status: VehicleSaleStatus.REVERSED },
    });
    expect(tx.vehicle.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: 'vehicle-1', tenant_id: 'tenant-1', customer_id: 'buyer-1' },
      data: {
        inventory_role: VehicleInventoryRole.USED,
        stock_status: VehicleStockStatus.IN_STOCK,
        stock_cost_basis: dec('12000.00'),
        decommissioned_at: null,
        decommission_reason: null,
      },
    });
    expect(setOwnerInTx).toHaveBeenCalledWith(
      tx,
      expect.anything(),
      'vehicle-1',
      null,
      expect.anything(),
    );
    expect(ledger.append).toHaveBeenCalledWith(
      expect.objectContaining({
        entryType: VehicleLedgerEntryType.SALE,
        amount: dec('19900.00'),
        reversalOfId: 'ledger-sale-1',
      }),
      tx,
    );
    // Purchase price and costs go back as separate rows: only the first lowers the margin VAT.
    expect(ledger.append).toHaveBeenCalledWith(
      expect.objectContaining({
        entryType: VehicleLedgerEntryType.PURCHASE,
        amount: dec('12000.00'),
      }),
      tx,
    );
    expect(ledger.append).toHaveBeenCalledWith(
      expect.objectContaining({
        entryType: VehicleLedgerEntryType.ADJUSTMENT,
        amount: dec('3000'),
      }),
      tx,
    );
    expect(audit.recordTenantMutation).toHaveBeenCalledTimes(1);
  });

  it('AUT-3589: adds a bill difference to the purchase price, a late cost only to the cost basis', async () => {
    const { service, tx, ledger } = setup(buildSale());
    tx.vehiclePurchaseBill.findMany.mockResolvedValue([
      { difference: dec('230.00') },
    ]);
    tx.vehicleLedgerEntry.findMany.mockResolvedValue([
      {
        id: 'bill-row',
        entry_type: VehicleLedgerEntryType.COST_OF_SALE_CORRECTION,
        amount: dec('191.67'),
        cost_category: null,
      },
      {
        id: 'late-row',
        entry_type: VehicleLedgerEntryType.COST_OF_SALE_CORRECTION,
        amount: dec('250.00'),
        cost_category: 'PAINT',
      },
    ]);

    await service.reverse('sale-1');

    for (const [entryType, amount] of [
      [VehicleLedgerEntryType.PURCHASE, '12230'],
      [VehicleLedgerEntryType.ADJUSTMENT, '3250'],
    ] as const) {
      expect(ledger.append).toHaveBeenCalledWith(
        expect.objectContaining({ entryType, amount: dec(amount) }),
        tx,
      );
    }
  });

  it('AUT-4881: adds the difference of a supplier bill to the purchase price and does not book it back', async () => {
    const { service, tx, ledger } = setup(buildSale());
    tx.vehicleLedgerEntry.findMany.mockResolvedValue([
      {
        id: 'supplier-bill-row',
        entry_type: VehicleLedgerEntryType.PURCHASE_CORRECTION,
        amount: dec('230.00'),
        cost_category: null,
      },
    ]);

    await service.reverse('sale-1');

    expect(ledger.append).toHaveBeenCalledWith(
      expect.objectContaining({
        entryType: VehicleLedgerEntryType.PURCHASE,
        amount: dec('12230'),
      }),
      tx,
    );
    expect(ledger.append).not.toHaveBeenCalledWith(
      expect.objectContaining({ reversalOfId: 'supplier-bill-row' }),
      tx,
    );
  });

  it('reads the purchase price of a sale invoiced before the snapshot from its ledger cycle', async () => {
    const { service, tx, ledger } = setup(
      buildSale({ purchase_price_snapshot: null }),
    );
    const row = (entry_type: string, amount: string, day: number) => ({
      entry_type,
      amount: dec(amount),
      createdAt: new Date(Date.UTC(2026, 0, day)),
      reversal_of_id: null,
      vehicle_sale_id: entry_type === 'SALE' ? 'sale-1' : null,
    });
    ledger.listForVehicle.mockResolvedValue([
      row('PURCHASE', '12000', 1),
      row('WORKSHOP_COST', '3000', 2),
      row('SALE', '-19900', 3),
    ]);
    await service.reverse('sale-1');
    expect(ledger.append).toHaveBeenCalledWith(
      expect.objectContaining({
        entryType: VehicleLedgerEntryType.PURCHASE,
        amount: dec('12000'),
      }),
      tx,
    );
  });

  it.each([
    [
      'partial credit',
      {
        invoice: {
          total_net: dec('100'),
          credit_notes: [{ total_net: dec('50') }],
        },
      },
      'VEHICLE_SALE_REVERSAL_NOT_FULLY_CREDITED',
    ],
    [
      'already reversed',
      { status: VehicleSaleStatus.REVERSED },
      'VEHICLE_SALE_REVERSAL_NOT_INVOICED',
    ],
    [
      'resold vehicle',
      {
        vehicle: {
          inventory_role: VehicleInventoryRole.USED,
          stock_status: VehicleStockStatus.IN_STOCK,
          customer_id: null,
        },
      },
      'VEHICLE_SALE_REVERSAL_VEHICLE_RESOLD',
    ],
  ])(
    'refuses with a code and changes nothing: %s',
    async (_name, patch, code) => {
      const { service, tx, ledger } = setup(buildSale(patch));
      const error = await service.reverse('sale-1').catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code,
      });
      expect(tx.vehicleSale.updateMany).not.toHaveBeenCalled();
      expect(tx.vehicle.updateMany).not.toHaveBeenCalled();
      expect(ledger.append).not.toHaveBeenCalled();
    },
  );

  it('AUT-4284: names the fields the take-back cleared from the former owner', async () => {
    const cleared = { key: 'nr', label: 'Nummer', label_en: null };
    setOwnerInTx.mockImplementationOnce(async (...args: unknown[]) => {
      const context = args[1] as { clearedCustomFields?: unknown[] };
      context.clearedCustomFields?.push(cleared);
    });
    const { service } = setup(buildSale());
    await expect(service.reverse('sale-1')).resolves.toMatchObject({
      cleared_custom_fields: [cleared],
    });
  });

  it('refuses when a concurrent sale took the vehicle in the meantime', async () => {
    const { service, tx } = setup(buildSale());
    tx.vehicle.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.reverse('sale-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('AUT-4418: keeps the trade-in by default and touches nothing of it', async () => {
    const { service, tradeInReturn, audit } = setup(
      buildSale({ trade_in_purchase_id: 'purchase-1' }),
    );
    await service.reverse('sale-1');
    expect(tradeInReturn.returnCarTx).not.toHaveBeenCalled();
    expect(audit.recordTenantMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        after: expect.objectContaining({ trade_in: 'KEEP' }),
      }),
      expect.anything(),
    );
  });

  it('AUT-4418: returns the trade-in car in the same transaction, then runs the follow-up', async () => {
    const { service, tx, tradeInReturn, afterCommit } = setup(
      buildSale({ trade_in_purchase_id: 'purchase-1' }),
    );
    await service.reverse('sale-1', 'RETURN');
    expect(tradeInReturn.returnCarTx).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ trade_in_purchase_id: 'purchase-1' }),
      'tenant-1',
      ['site-1'],
    );
    expect(afterCommit).toHaveBeenCalledTimes(1);
  });

  it('AUT-4418: ignores RETURN on a sale without trade-in', async () => {
    const { service, tradeInReturn } = setup(buildSale());
    await service.reverse('sale-1', 'RETURN');
    expect(tradeInReturn.returnCarTx).not.toHaveBeenCalled();
  });
});
