import { withPhoneDigits } from '../../customer/customer-phone.util.js';
import { normalizePlate } from '../../vehicle/vehicle-plate.util.js';
import {
  CustomerType,
  InvoiceStatus,
  InvoiceTaxMode,
  VehicleInventoryRole,
  VehicleLedgerEntryType,
  VehiclePurchaseSellerType,
  VehiclePurchaseStatus,
  VehicleSaleStatus,
  VehicleStockStatus,
  VehicleTaxScheme,
  Prisma,
} from '@prisma/client';
import { viennaIsoDay } from '../../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { computeGewaehrleistung } from '../../vehicle-stock/gewaehrleistung/compute-gewaehrleistung.js';
import { costBasis, marginVatGross } from '../../vehicle-stock/vehicle-cost.js';
import { daysInStock } from '../../vehicle-stock/vehicle-stock-reports.math.js';
import { InvoiceSnapshotCommitService } from '../../invoices/invoice-snapshot-commit.service.js';
import { generateInvoiceNumber } from '../../sales/helpers/invoice-number.helpers.js';
import type { SiteContextService } from '../../site/site-context.service.js';
import type { SeedPrismaClient, TenantFoundationContext } from './types.js';
import {
  DEMO_GEWAHRLEISTUNG_CASES,
  demoGewaehrleistungDates,
  type DemoGewaehrleistungCase,
} from './gewaehrleistung-demo.constants.js';

type Tx = Parameters<Parameters<SeedPrismaClient['$transaction']>[0]>[0];

type SeedContext = {
  tenantId: string;
  legalEntityId: string;
  vendorId: string;
  siteId: string;
  locationId: string | null;
  now: Date;
  snapshotCommit: InvoiceSnapshotCommitService;
};

type DemoSale = {
  demoCase: DemoGewaehrleistungCase;
  customerId: string;
  contractConcludedAt: Date;
  handedOverAt: Date;
  firstRegistrationDate: Date;
  buyerIsConsumer: boolean;
  snapshot: ReturnType<typeof computeGewaehrleistung>;
};

function createDemoCustomer(
  prisma: SeedPrismaClient,
  tenantId: string,
  demoCase: DemoGewaehrleistungCase,
  index: number,
) {
  const isB2b = demoCase.endsInDays === null;
  return prisma.customer.create({
    data: withPhoneDigits({
      tenant_id: tenantId,
      type: isB2b ? CustomerType.COMPANY : CustomerType.PRIVATE,
      ...(isB2b
        ? { company_name: 'Demo Fuhrpark GmbH', vat_id: 'ATU12345678' }
        : {}),
      first_name: 'Demo',
      last_name: isB2b
        ? 'Fuhrpark'
        : `Gewaehrleistung ${demoCase.saleNumber.replace('DEMO-GW-', '')}`,
      email: demoCase.email,
      phone: `+43 660 555 01${String(index).padStart(2, '0')}`,
      address_street: `Demo Gewaehrleistung ${index + 1}`,
      address_zip: '1010',
      address_city: 'Vienna',
      address_country: 'AT',
    }),
  });
}

function buildDemoSale(
  demoCase: DemoGewaehrleistungCase,
  customerId: string,
  today: string,
): DemoSale {
  const dates = demoGewaehrleistungDates(today, demoCase);
  const buyerIsConsumer = demoCase.endsInDays !== null;
  const snapshot = computeGewaehrleistung({
    contractConcludedAt: dates.contractConcludedAt,
    handedOverAt: dates.handedOverAt,
    buyerIsConsumer,
    shortenedNegotiated: demoCase.shortened,
    firstRegistrationDate: dates.firstRegistrationDate,
  });
  if (snapshot.error) {
    throw new Error(
      `Invalid synthetic Gewaehrleistung sale ${demoCase.saleNumber}: ${snapshot.error.code}`,
    );
  }
  return { demoCase, customerId, buyerIsConsumer, snapshot, ...dates };
}

async function createVehicleAndSale(
  tx: Tx,
  ctx: SeedContext,
  sale: DemoSale,
  purchaseDate: Date,
  basis: Prisma.Decimal,
) {
  const { demoCase } = sale;
  const vehicle = await tx.vehicle.create({
    data: {
      tenant_id: ctx.tenantId,
      site_id: ctx.siteId,
      location_id: ctx.locationId,
      inventory_role: VehicleInventoryRole.USED,
      stock_status: VehicleStockStatus.IN_STOCK,
      stock_received_at: purchaseDate,
      stock_cost_basis: basis,
      tax_scheme: VehicleTaxScheme.MARGIN,
      make: demoCase.make,
      model: demoCase.model,
      year: demoCase.year,
      vin: demoCase.vin,
      plate: demoCase.saleNumber,
      plate_normalized: normalizePlate(demoCase.saleNumber),
      first_registration_date: sale.firstRegistrationDate,
      purchases: {
        create: {
          site_id: ctx.siteId,
          purchase_number: `AUT408-GW-${demoCase.saleNumber}`,
          status: VehiclePurchaseStatus.RECEIVED,
          seller_type: VehiclePurchaseSellerType.VENDOR,
          vendor_id: ctx.vendorId,
          make: demoCase.make,
          model: demoCase.model,
          year: demoCase.year,
          purchase_price: basis,
          location_id: ctx.locationId,
          received_at: purchaseDate,
        },
      },
      ledger_entries: {
        create: {
          entry_type: VehicleLedgerEntryType.PURCHASE,
          amount: basis,
          posting_date: purchaseDate,
        },
      },
    },
  });
  const createdSale = await tx.vehicleSale.create({
    data: {
      tenant_id: ctx.tenantId,
      site_id: ctx.siteId,
      sale_number: demoCase.saleNumber,
      status: demoCase.cancelled
        ? VehicleSaleStatus.CANCELLED
        : VehicleSaleStatus.DRAFT,
      vehicle_id: vehicle.id,
      customer_id: sale.customerId,
      sale_price: demoCase.salePrice,
      contract_concluded_at: sale.contractConcludedAt,
      handed_over_at: sale.handedOverAt,
      buyer_is_consumer: sale.buyerIsConsumer,
      gewaehrleistung_shortened_negotiated: demoCase.shortened,
      gewaehrleistung_ends_on: sale.snapshot.baseEndsOn,
      presumption_ends_on: sale.snapshot.presumptionEndsOn,
      gewaehrleistung_rule_version: sale.snapshot.ruleVersion,
    },
  });
  return { vehicle, createdSale };
}

async function invoiceDemoSale(
  tx: Tx,
  ctx: SeedContext,
  sale: DemoSale,
  created: Awaited<ReturnType<typeof createVehicleAndSale>>,
  purchaseDate: Date,
  basis: Prisma.Decimal,
  marginVat: Prisma.Decimal,
) {
  const { demoCase } = sale;
  const { vehicle, createdSale } = created;
  const { tenantId, siteId, legalEntityId } = ctx;
  const invoiceDate = ctx.now;
  const dueDate = new Date(invoiceDate);
  dueDate.setDate(dueDate.getDate() + 14);
  const invoiceNumber = await generateInvoiceNumber(tx, tenantId, {
    siteId,
    now: invoiceDate,
  });
  const invoice = await tx.invoice.create({
    data: {
      tenant_id: tenantId,
      customer_id: sale.customerId,
      vehicle_id: vehicle.id,
      vehicle_sale_id: createdSale.id,
      site_id: siteId,
      legal_entity_id: legalEntityId,
      currency: 'EUR',
      tax_mode: InvoiceTaxMode.MARGIN_SCHEME,
      status: InvoiceStatus.FINALIZED,
      invoice_number: invoiceNumber,
      date: invoiceDate,
      due_date: dueDate,
      total_net: new Prisma.Decimal(demoCase.salePrice).sub(marginVat),
      total_tax: marginVat,
      total_gross: demoCase.salePrice,
      items: {
        create: {
          tenant_id: tenantId,
          description: `${demoCase.year} ${demoCase.make} ${demoCase.model} VIN ${demoCase.vin}`,
          quantity: new Prisma.Decimal(1),
          unit_price: demoCase.salePrice,
          tax_rate: new Prisma.Decimal(20),
          line_total: demoCase.salePrice,
          revenue_group_name: 'Vehicle used (margin)',
        },
      },
    },
    include: { items: true, customer: true, vehicle: true },
  });
  await ctx.snapshotCommit.commitV2Snapshot({
    tx,
    tenantId,
    invoice,
    invoiceNumber,
    margin: {
      cost_basis: basis.toFixed(2),
      // Demo cars have no other costs: the cost basis is the purchase price.
      purchase_price: basis.toFixed(2),
      margin_tax: marginVat.toFixed(2),
      tax_rate: '20.00',
      calculation_profile: 'vehicle-margin-v2',
    },
    commitmentContext: {
      tenantId,
      sourceIdentity: {
        sales_order_id: null,
        workshop_order_id: null,
        vehicle_sale_id: createdSale.id,
        site_id: siteId,
        legal_entity_id: legalEntityId,
      },
      authorizedSiteIds: [siteId],
      ownership: { siteId, legalEntityId },
    },
  });
  await tx.vehicleSale.update({
    where: { id: createdSale.id },
    data: {
      status: VehicleSaleStatus.INVOICED,
      cost_basis_snapshot: basis,
      purchase_price_snapshot: basis,
      inventory_role_snapshot: VehicleInventoryRole.USED,
      margin_vat_snapshot: marginVat,
      days_to_sell_snapshot: daysInStock(purchaseDate, invoiceDate),
    },
  });
  await tx.vehicle.update({
    where: { id: vehicle.id },
    data: {
      inventory_role: VehicleInventoryRole.CUSTOMER,
      stock_status: null,
      stock_received_at: null,
      stock_cost_basis: null,
      customer_id: sale.customerId,
      reserved_for_customer_id: null,
    },
  });
  await tx.vehicleLedgerEntry.create({
    data: {
      tenant_id: tenantId,
      vehicle_id: vehicle.id,
      entry_type: VehicleLedgerEntryType.SALE,
      amount: new Prisma.Decimal(demoCase.salePrice).negated(),
      posting_date: invoiceDate,
      vehicle_sale_id: createdSale.id,
    },
  });
}

async function seedDemoSale(
  prisma: SeedPrismaClient,
  ctx: SeedContext,
  sale: DemoSale,
) {
  const { demoCase } = sale;
  const purchaseDate = new Date(sale.handedOverAt);
  purchaseDate.setUTCDate(purchaseDate.getUTCDate() - 30);
  const basis = costBasis([
    {
      entry_type: VehicleLedgerEntryType.PURCHASE,
      amount: new Prisma.Decimal(demoCase.purchasePrice),
    },
  ]);
  const marginVat = marginVatGross(
    new Prisma.Decimal(demoCase.salePrice),
    basis,
    new Prisma.Decimal(20),
  );
  await prisma.$transaction(async (tx) => {
    const created = await createVehicleAndSale(
      tx,
      ctx,
      sale,
      purchaseDate,
      basis,
    );
    // A cancelled sale keeps its vehicle in stock and never gets an invoice.
    if (demoCase.cancelled) return;
    await invoiceDemoSale(
      tx,
      ctx,
      sale,
      created,
      purchaseDate,
      basis,
      marginVat,
    );
  });
}

export async function seedDemoGewaehrleistungSales(
  prisma: SeedPrismaClient,
  foundation: TenantFoundationContext,
  showroom: { id: string },
  vendor: { id: string },
  snapshotCommit = new InvoiceSnapshotCommitService({} as SiteContextService),
  now = new Date(),
): Promise<void> {
  const today = viennaIsoDay(now);
  const tenantId = foundation.defaultTenant.id;
  for (const [index, demoCase] of DEMO_GEWAHRLEISTUNG_CASES.entries()) {
    const isGrz = demoCase.site === 'grz';
    const customer = await createDemoCustomer(
      prisma,
      tenantId,
      demoCase,
      index,
    );
    await seedDemoSale(
      prisma,
      {
        tenantId,
        legalEntityId: foundation.defaultLegalEntity.id,
        vendorId: vendor.id,
        siteId: isGrz ? foundation.grzSite.id : foundation.mainSite.id,
        locationId: isGrz ? null : showroom.id,
        now,
        snapshotCommit,
      },
      buildDemoSale(demoCase, customer.id, today),
    );
  }
}
