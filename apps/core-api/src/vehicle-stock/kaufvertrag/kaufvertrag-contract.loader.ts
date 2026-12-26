import { VehicleDepositStatus, type Prisma } from '@prisma/client';
import { privatePartyId } from '../financing/vehicle-sale-financing.rules.js';
import { computeGewaehrleistung } from '../gewaehrleistung/compute-gewaehrleistung.js';
import { saleReservationDeposit } from '../vehicle-reservation.js';
import { isStandardSale } from '../vehicle-sale-tax.js';
import { vehicleSaleVatRate } from '../vehicle-sale-vat.js';
import {
  amountDue,
  splitVat,
  type KaufvertragContract,
  type KaufvertragCountry,
  type KaufvertragTradeIn,
} from './kaufvertrag-contract.js';
import type { LoadedSale } from './kaufvertrag-pdf.snapshot.service.js';

const EXTENSION_RULE_VERSION = 'at-used-vehicle-vgg-2026-10-v2';

/** True when the sale holds an entry only the contract template of AUT-3587 prints. */
export function hasContractEntries(sale: LoadedSale): boolean {
  return Boolean(
    sale.known_defects ||
    sale.shortening_reason ||
    sale.warranty_excluded ||
    sale.eu_warranty_notice_shown ||
    sale.previous_owner_count != null ||
    sale.handover_items ||
    sale.payment_method_note ||
    sale.payment_terms_note ||
    sale.oral_promises,
  );
}

async function loadTradeIn(
  db: Prisma.TransactionClient,
  tenantId: string,
  sale: LoadedSale,
): Promise<{ facts: KaufvertragTradeIn; value: Prisma.Decimal } | null> {
  const { trade_in_purchase_id: id, site_id: siteId } = sale;
  if (!id || !siteId) return null;
  const purchase = await db.vehiclePurchase.findFirst({
    where: { id, tenant_id: tenantId, site_id: siteId },
  });
  if (!purchase) return null;
  return {
    value: purchase.purchase_price,
    facts: {
      make: purchase.make,
      model: purchase.model,
      vin: purchase.vin,
      plate: purchase.plate,
      mileage: purchase.mileage,
      value: purchase.purchase_price.toFixed(2),
      loan_open: purchase.loan_open,
      loan_bank: purchase.loan_bank,
      loan_amount: purchase.loan_amount?.toFixed(2) ?? null,
      known_accidents: purchase.known_accidents,
      known_defects: purchase.known_defects,
    },
  };
}

/** The day the buyer paid the reservation deposit, when one was recorded. */
async function loadDepositDay(
  db: Prisma.TransactionClient,
  tenantId: string,
  sale: LoadedSale,
): Promise<string | null> {
  const deposit = await db.vehicleDeposit.findFirst({
    where: {
      tenant_id: tenantId,
      vehicle_id: sale.vehicle_id,
      customer_id: privatePartyId(sale),
      status: {
        in: [VehicleDepositStatus.HELD, VehicleDepositStatus.APPLIED],
      },
    },
    orderBy: { createdAt: 'desc' },
    select: { received_on: true },
  });
  return deposit?.received_on.toISOString().slice(0, 10) ?? null;
}

async function loadPickerlValidUntil(
  db: Prisma.TransactionClient,
  tenantId: string,
  vehicleId: string,
): Promise<string | null> {
  const record = await db.vehicleInspectionRecord.findFirst({
    where: { tenant_id: tenantId, vehicle_id: vehicleId },
    orderBy: [{ inspected_on: 'desc' }, { createdAt: 'desc' }],
    select: {
      plaketten_valid_until_year: true,
      plaketten_valid_until_month: true,
    },
  });
  if (!record) return null;
  const month = String(record.plaketten_valid_until_month).padStart(2, '0');
  return `${record.plaketten_valid_until_year}-${month}`;
}

function statutoryEndsOn(sale: LoadedSale): string | null {
  const { baseEndsOn } = computeGewaehrleistung({
    contractConcludedAt: sale.contract_concluded_at,
    handedOverAt: sale.handed_over_at,
    buyerIsConsumer: sale.buyer_is_consumer ?? false,
    shortenedNegotiated: false,
    firstRegistrationDate: null,
  });
  return baseEndsOn?.toISOString().slice(0, 10) ?? null;
}

/** Reads the trade-in, deposit and sticker of a sale and puts them next to the sale's own entries. */
export async function loadKaufvertragContract(
  db: Prisma.TransactionClient,
  input: { tenantId: string; sale: LoadedSale; country: string },
): Promise<KaufvertragContract> {
  const { tenantId, sale } = input;
  const country: KaufvertragCountry = input.country === 'DE' ? 'DE' : 'AT';
  const deposit = saleReservationDeposit(sale);
  const [tradeIn, depositDay, pickerl] = await Promise.all([
    loadTradeIn(db, tenantId, sale),
    deposit ? loadDepositDay(db, tenantId, sale) : null,
    loadPickerlValidUntil(db, tenantId, sale.vehicle_id),
  ]);
  const standard = isStandardSale(sale.vehicle, sale.margin_waived);
  return {
    country,
    plate: sale.vehicle.plate,
    previous_owner_count: sale.previous_owner_count,
    handover_items: sale.handover_items,
    pickerl_valid_until: pickerl,
    handover_city: sale.site?.legal_entity.address_city ?? null,
    vat: standard
      ? splitVat(sale.sale_price, vehicleSaleVatRate(country))
      : null,
    trade_in: tradeIn?.facts ?? null,
    deposit: deposit
      ? { amount: deposit.toFixed(2), paid_on: depositDay }
      : null,
    amount_due: amountDue(sale.sale_price, [tradeIn?.value, deposit]),
    payment_method: sale.payment_method_note,
    payment_terms: sale.payment_terms_note,
    known_defects: sale.known_defects,
    shortening_reason: sale.shortening_reason,
    statutory_ends_on: statutoryEndsOn(sale),
    improvement_extends:
      sale.gewaehrleistung_rule_version === EXTENSION_RULE_VERSION,
    warranty_excluded: sale.warranty_excluded,
    oral_promises: sale.oral_promises,
  };
}
