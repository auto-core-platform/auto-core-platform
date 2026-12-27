import {
  InvoiceTaxMode,
  VehicleDepositStatus,
  VehicleSaleStatus,
  type Prisma,
} from '@prisma/client';
import { splitLoan } from '../loan/vehicle-loan.split.js';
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

const EXTENSION_RULE_VERSION = 'at-used-vehicle-vgg-2026-10-v2';

/** Everything of a sale the Kaufvertrag is built from. */
export const KAUFVERTRAG_SALE_INCLUDE = {
  vehicle: true,
  customer: true,
  site: { include: { legal_entity: true } },
  financing: { select: { driver_customer_id: true } },
  invoice: { select: { tax_mode: true, total_net: true, total_tax: true } },
  lines: { where: { line_type: 'NOVA' }, select: { line_type: true } },
} satisfies Prisma.VehicleSaleInclude;

export type LoadedSale = Prisma.VehicleSaleGetPayload<{
  include: typeof KAUFVERTRAG_SALE_INCLUDE;
}>;

/** What the frozen facts are read from; a locked draft at finalize carries no invoice yet. */
export type KaufvertragSigningSource = Omit<
  LoadedSale,
  'site' | 'invoice' | 'lines'
> & {
  site: {
    address_city: string | null;
    legal_entity: { country_iso: string; address_city: string | null } | null;
  } | null;
  invoice?: LoadedSale['invoice'];
};

/**
 * The contract facts other records keep changing after the sale: a later check-in, plate, sticker
 * or trade-in revaluation must not rewrite a signed contract. Frozen on the sale at finalize.
 */
export type KaufvertragSigningFacts = {
  mileage: number | null;
  contract: Pick<
    KaufvertragContract,
    | 'plate'
    | 'pickerl_valid_until'
    | 'handover_city'
    | 'vat'
    | 'trade_in'
    | 'deposit'
    | 'amount_due'
  >;
};

function payoffFacts(
  value: Prisma.Decimal,
  split: NonNullable<ReturnType<typeof splitLoan>>,
): NonNullable<KaufvertragTradeIn['payoff']> {
  const { bankAmount, customerShare, customerOwes } = split;
  return {
    bank_part: bankAmount && value.minus(customerShare).toFixed(2),
    owed_extra: customerOwes.gt(0) ? customerOwes.toFixed(2) : null,
  };
}

async function loadTradeIn(
  db: Prisma.TransactionClient,
  tenantId: string,
  sale: KaufvertragSigningSource,
): Promise<{
  facts: KaufvertragTradeIn;
  /** What the invoice credits for the car; null while the loan amount is unknown. */
  credit: Prisma.Decimal | null;
} | null> {
  const { trade_in_purchase_id: id, site_id: siteId } = sale;
  if (!id || !siteId) return null;
  const purchase = await db.vehiclePurchase.findFirst({
    where: { id, tenant_id: tenantId, site_id: siteId },
    include: { loan: { select: { bank: true, amount: true } } },
  });
  if (!purchase) return null;
  // A recorded loan (AUT-4601) is newer than what was noted when the car was taken in.
  const { loan } = purchase;
  const value = purchase.purchase_price;
  // Same split as the invoice: only a recorded loan lowers the credit.
  const split = splitLoan(value, { loan });
  return {
    credit: split ? split.bankAmount && split.customerShare : value,
    facts: {
      payoff: split ? payoffFacts(value, split) : null,
      make: purchase.make,
      model: purchase.model,
      vin: purchase.vin,
      plate: purchase.plate,
      mileage: purchase.mileage,
      value: purchase.purchase_price.toFixed(2),
      loan_open: loan ? true : purchase.loan_open,
      loan_bank: loan?.bank ?? purchase.loan_bank,
      loan_amount:
        loan?.amount?.toFixed(2) ?? purchase.loan_amount?.toFixed(2) ?? null,
      known_accidents: purchase.known_accidents,
      known_defects: purchase.known_defects,
    },
  };
}

/** The day the buyer paid the reservation deposit, when one was recorded. */
async function loadDepositDay(
  db: Prisma.TransactionClient,
  tenantId: string,
  sale: KaufvertragSigningSource,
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

/** The invoice decides the tax treatment once it exists; the vehicle may have changed since. */
function saleVat(
  sale: KaufvertragSigningSource,
  country: KaufvertragCountry,
): KaufvertragContract['vat'] {
  const rate = vehicleSaleVatRate(country);
  const { invoice } = sale;
  if (!invoice) {
    return isStandardSale(sale.vehicle, sale.margin_waived)
      ? splitVat(sale.sale_price, rate)
      : null;
  }
  return invoice.tax_mode === InvoiceTaxMode.STANDARD
    ? {
        rate: rate.toString(),
        net: invoice.total_net.toFixed(2),
        tax: invoice.total_tax.toFixed(2),
      }
    : null;
}

/** Reads the facts that are frozen at finalize from the records that hold them. */
async function loadSigningFacts(
  db: Prisma.TransactionClient,
  tenantId: string,
  sale: KaufvertragSigningSource,
): Promise<KaufvertragSigningFacts> {
  const deposit = saleReservationDeposit(sale);
  const [tradeIn, depositDay, pickerl] = await Promise.all([
    loadTradeIn(db, tenantId, sale),
    deposit ? loadDepositDay(db, tenantId, sale) : null,
    loadPickerlValidUntil(db, tenantId, sale.vehicle_id),
  ]);
  const country = contractCountry(sale.site?.legal_entity?.country_iso);
  return {
    mileage: sale.vehicle.mileage,
    contract: {
      plate: sale.vehicle.plate,
      pickerl_valid_until: pickerl,
      handover_city:
        sale.site?.address_city ??
        sale.site?.legal_entity?.address_city ??
        null,
      vat: saleVat(sale, country),
      trade_in: tradeIn?.facts ?? null,
      deposit: deposit
        ? { amount: deposit.toFixed(2), paid_on: depositDay }
        : null,
      amount_due:
        tradeIn && !tradeIn.credit
          ? null
          : amountDue(sale.sale_price, [tradeIn?.credit, deposit]),
    },
  };
}

function contractCountry(iso: string | undefined): KaufvertragCountry {
  return iso === 'DE' ? 'DE' : 'AT';
}

/**
 * The facts to store on a sale that is being invoiced. `sale` is the locked draft as read before the
 * stock write cleared the reservation and handed the car to the customer.
 */
export function freezeKaufvertragSigningFacts(
  tx: Prisma.TransactionClient,
  tenantId: string,
  sale: KaufvertragSigningSource,
): Promise<KaufvertragSigningFacts> {
  return loadSigningFacts(tx, tenantId, sale);
}

/** The frozen facts of a sale past DRAFT; null for a draft and for sales invoiced before AUT-3587. */
function frozenSigningFacts(sale: LoadedSale): KaufvertragSigningFacts | null {
  if (sale.status === VehicleSaleStatus.DRAFT) return null;
  return sale.kaufvertrag_signing_facts as KaufvertragSigningFacts | null;
}

/** The sale's own entries next to the trade-in, deposit and vehicle facts. */
export async function loadKaufvertragContract(
  db: Prisma.TransactionClient,
  input: { tenantId: string; sale: LoadedSale },
): Promise<{ contract: KaufvertragContract; mileage: number | null }> {
  const { tenantId, sale } = input;
  const signing =
    frozenSigningFacts(sale) ?? (await loadSigningFacts(db, tenantId, sale));
  return {
    mileage: signing.mileage,
    contract: {
      ...signing.contract,
      country: contractCountry(sale.site?.legal_entity?.country_iso),
      previous_owner_count: sale.previous_owner_count,
      handover_items: sale.handover_items,
      payment_method: sale.payment_method_note,
      payment_terms: sale.payment_terms_note,
      known_defects: sale.known_defects,
      shortening_reason: sale.shortening_reason,
      statutory_ends_on: statutoryEndsOn(sale),
      improvement_extends:
        sale.gewaehrleistung_rule_version === EXTENSION_RULE_VERSION,
      warranty_excluded: sale.warranty_excluded,
      oral_promises: sale.oral_promises,
    },
  };
}
