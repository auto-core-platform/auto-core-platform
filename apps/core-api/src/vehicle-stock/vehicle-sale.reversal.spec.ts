import {
  Prisma,
  VehicleInventoryRole,
  VehicleSaleStatus,
  VehicleStockStatus,
} from '@prisma/client';
import {
  VEHICLE_SALE_REVERSAL_BLOCKED,
  findReversalBlock,
  type VehicleSaleReversalFacts,
} from './vehicle-sale.reversal.js';

const dec = (value: string) => new Prisma.Decimal(value);

const eligibleFacts = (
  overrides: Partial<VehicleSaleReversalFacts> = {},
): VehicleSaleReversalFacts => ({
  status: VehicleSaleStatus.INVOICED,
  customer_id: 'buyer',
  trade_in_purchase_id: null,
  inventory_role_snapshot: VehicleInventoryRole.USED,
  cost_basis_snapshot: dec('15000.00'),
  invoiceTotalNet: dec('1000.00'),
  finalizedCreditsNet: [dec('1000.00')],
  vehicle: {
    inventory_role: VehicleInventoryRole.CUSTOMER,
    stock_status: null,
    customer_id: 'buyer',
  },
  otherInvoicedSales: 0,
  ...overrides,
});

describe('findReversalBlock (AUT-2946)', () => {
  it('allows a fully credited margin-scheme sale whose vehicle still belongs to the buyer', () => {
    expect(findReversalBlock(eligibleFacts())).toBeNull();
  });

  it('allows the full credit to be split over several credit notes', () => {
    expect(
      findReversalBlock(
        eligibleFacts({ finalizedCreditsNet: [dec('400.00'), dec('600.00')] }),
      ),
    ).toBeNull();
  });

  it('blocks a partial credit', () => {
    expect(
      findReversalBlock(
        eligibleFacts({ finalizedCreditsNet: [dec('999.99')] }),
      ),
    ).toBe(VEHICLE_SALE_REVERSAL_BLOCKED.notFullyCredited);
  });

  it('blocks a sale without credit note or invoice', () => {
    expect(findReversalBlock(eligibleFacts({ finalizedCreditsNet: [] }))).toBe(
      VEHICLE_SALE_REVERSAL_BLOCKED.notFullyCredited,
    );
    expect(findReversalBlock(eligibleFacts({ invoiceTotalNet: null }))).toBe(
      VEHICLE_SALE_REVERSAL_BLOCKED.notFullyCredited,
    );
  });

  it.each([VehicleSaleStatus.DRAFT, VehicleSaleStatus.REVERSED])(
    'blocks a %s sale',
    (status) => {
      expect(findReversalBlock(eligibleFacts({ status }))).toBe(
        VEHICLE_SALE_REVERSAL_BLOCKED.notInvoiced,
      );
    },
  );

  it('blocks a sale with a trade-in (decision: clean up the trade-in first)', () => {
    expect(
      findReversalBlock(eligibleFacts({ trade_in_purchase_id: 'purchase-1' })),
    ).toBe(VEHICLE_SALE_REVERSAL_BLOCKED.tradeIn);
  });

  it.each([VehicleInventoryRole.NEW, VehicleInventoryRole.DEMO])(
    'AUT-3579: a sold %s car can be taken back',
    (inventory_role_snapshot) => {
      expect(
        findReversalBlock(eligibleFacts({ inventory_role_snapshot })),
      ).toBeNull();
    },
  );

  it('blocks a sale without a dealer-stock snapshot or cost basis', () => {
    expect(
      findReversalBlock(
        eligibleFacts({
          inventory_role_snapshot: VehicleInventoryRole.CUSTOMER,
        }),
      ),
    ).toBe(VEHICLE_SALE_REVERSAL_BLOCKED.notMarginStock);
    expect(
      findReversalBlock(eligibleFacts({ inventory_role_snapshot: null })),
    ).toBe(VEHICLE_SALE_REVERSAL_BLOCKED.notMarginStock);
    expect(
      findReversalBlock(eligibleFacts({ cost_basis_snapshot: null })),
    ).toBe(VEHICLE_SALE_REVERSAL_BLOCKED.notMarginStock);
  });

  it('blocks once the vehicle is back in stock, owned by someone else or sold again', () => {
    const resold = VEHICLE_SALE_REVERSAL_BLOCKED.vehicleResold;
    expect(
      findReversalBlock(
        eligibleFacts({
          vehicle: {
            inventory_role: VehicleInventoryRole.USED,
            stock_status: VehicleStockStatus.IN_STOCK,
            customer_id: null,
          },
        }),
      ),
    ).toBe(resold);
    expect(
      findReversalBlock(
        eligibleFacts({
          vehicle: {
            inventory_role: VehicleInventoryRole.CUSTOMER,
            stock_status: null,
            customer_id: 'someone-else',
          },
        }),
      ),
    ).toBe(resold);
    expect(findReversalBlock(eligibleFacts({ otherInvoicedSales: 1 }))).toBe(
      resold,
    );
  });
});
