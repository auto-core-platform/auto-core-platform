import { jest } from '@jest/globals';
import { Prisma } from '@prisma/client';
import { VehicleMarginVatCorrectionsService } from './vehicle-margin-vat-corrections.service.js';

type AnyFn = (...args: unknown[]) => Promise<unknown>;
const dec = (value: string) => new Prisma.Decimal(value);

const sale = (
  id: string,
  country: 'AT' | 'DE',
  salePrice: string,
  storedTax: string,
) => ({
  id,
  vehicle_id: `vehicle-${id}`,
  sale_price: dec(salePrice),
  margin_vat_snapshot: dec(storedTax),
  invoice: {
    id: `invoice-${id}`,
    invoice_number: `RE-${id}`,
    date: new Date(),
    legal_entity: { country_iso: country },
  },
});

const purchase = (saleId: string) => [
  {
    vehicle_id: `vehicle-${saleId}`,
    entry_type: 'PURCHASE',
    amount: dec('10000'),
    posting_date: new Date(Date.UTC(2026, 0, 1)),
    reversal_of_id: null,
    vehicle_sale_id: null,
  },
];
const soldRow = (saleId: string) => ({
  vehicle_id: `vehicle-${saleId}`,
  entry_type: 'SALE',
  amount: dec('-1'),
  posting_date: new Date(Date.UTC(2026, 0, 2)),
  reversal_of_id: null,
  vehicle_sale_id: saleId,
});

function setup(sales: ReturnType<typeof sale>[]) {
  const prisma = {
    vehicleSale: { findMany: jest.fn<AnyFn>().mockResolvedValue(sales) },
    vehicleLedgerEntry: {
      findMany: jest
        .fn<AnyFn>()
        .mockResolvedValue([
          ...purchase('at'),
          soldRow('at'),
          ...purchase('de'),
          soldRow('de'),
          ...purchase('right'),
          soldRow('right'),
          soldRow('unknown'),
        ]),
    },
    accountingExport: {
      findMany: jest
        .fn<AnyFn>()
        .mockResolvedValue([{ document_manifest: [{ id: 'invoice-de' }] }]),
    },
  };
  const service = new VehicleMarginVatCorrectionsService(
    prisma as never,
    { getTenantId: jest.fn<AnyFn>().mockResolvedValue('tenant-1') } as never,
    {
      listAuthorizedSiteIds: jest.fn<AnyFn>().mockResolvedValue(['site-1']),
    } as never,
  );
  return { service, prisma };
}

describe('VehicleMarginVatCorrectionsService (AUT-3568)', () => {
  it('lists old and new VAT per country, the export flag, and skips correct sales', async () => {
    const { service } = setup([
      sale('at', 'AT', '16000', '600'),
      sale('de', 'DE', '16000', '1000'),
      sale('right', 'AT', '16000', '1000'),
    ]);

    const { data } = await service.list();

    expect(data).toEqual([
      expect.objectContaining({
        invoice_number: 'RE-at',
        purchase_price: '10000.00',
        tax_old: '600.00',
        tax_new: '1000.00',
        difference: '400.00',
        exported: false,
      }),
      expect.objectContaining({
        invoice_number: 'RE-de',
        tax_new: '957.98',
        difference: '-42.02',
        exported: true,
      }),
    ]);
  });

  it('lists a sale without a recorded purchase price with empty new figures, never against 0', async () => {
    const { service } = setup([sale('unknown', 'AT', '16000', '600')]);
    const { data } = await service.list();
    expect(data).toEqual([
      expect.objectContaining({
        purchase_price: null,
        tax_new: null,
        difference: null,
      }),
    ]);
  });

  it('scopes every query to the tenant and reads nothing more without sales', async () => {
    const { service, prisma } = setup([sale('at', 'AT', '16000', '600')]);
    await service.list();
    for (const query of [
      prisma.vehicleSale.findMany,
      prisma.vehicleLedgerEntry.findMany,
      prisma.accountingExport.findMany,
    ]) {
      expect(query).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ tenant_id: 'tenant-1' }),
        }),
      );
    }

    const empty = setup([]);
    await expect(empty.service.list()).resolves.toEqual({ data: [] });
    expect(empty.prisma.vehicleLedgerEntry.findMany).not.toHaveBeenCalled();
  });
});
