import {
  Prisma,
  PurchaseTaxCode,
  VehicleLedgerEntryType,
} from '@prisma/client';
import { calendarDateInTimeZone } from '../../sales/helpers/invoice-number.helpers.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  isBookedAsBill,
  loadBilledSellerInvoiceKeys,
} from '../../vehicle-stock/payables/vehicle-payable.queries.js';
import { vatInGross } from '../../vehicle-stock/vehicle-tax.js';
import { ACCOUNT_NUMBER_PATTERN } from '../revenue-group.rules.js';
import type { AccountingExportAllocationRules } from './accounting-export-allocation-rules.js';
import { uncreditedDrop } from '../../vehicle-stock/loan/vehicle-loan.split.js';
import { parseAllocation } from './accounting-export-booking-rows.js';
import { computeSnapshotHash } from './accounting-export-hash.js';
import {
  buildTradeInCorrectionCandidates,
  findExportCorrections,
} from './accounting-export-trade-in-corrections.js';
import {
  buildTradeInReturnCandidates,
  findExportTradeInReturns,
} from './accounting-export-trade-in-returns.js';
import { TRADE_IN_ACCOUNT_MISSING_MESSAGE } from './accounting-export-margin.js';
import {
  buildExportDocumentDateFilter,
  buildExportInstantFilter,
} from './accounting-export-period.js';
import {
  counterBooking,
  withReadableAccount,
  type CounterCandidate,
} from './accounting-export-mirror.js';
import { buildPurchaseInvoiceCandidate } from './accounting-export-purchase-invoices.js';
import {
  plainRow,
  toBlockers,
} from './accounting-export-vehicle-booking-row.js';
import { REVERSAL_SUFFIX } from './accounting-export-write-off-ids.js';
import type {
  AccountingExportBlockerCode,
  AccountingExportCandidate,
} from './accounting-export.types.js';

/**
 * AUT-4417: a received car is posted to the vehicle stock account against the seller, an offset clears the seller
 * against the customer's debtor account. Each is exported exactly once; a cancellation after the export gets one
 * counter booking. A trade-in (AUT-4528) is posted to the stock account against the trade-in account, where the
 * sale invoice booked its value.
 */

const STANDARD_VAT_PERCENT = { DE: 19, AT: 20 } as const;

const PURCHASE_SELECT = {
  id: true,
  purchase_number: true,
  acquisition_kind: true,
  purchase_price: true,
  tax_basis: true,
  received_at: true,
  payable_cancelled_at: true,
  export_booked_at: true,
  export_reversed_at: true,
  site_id: true,
  vendor_id: true,
  seller_invoice_number: true,
  trade_in_revaluations: {
    where: { applied_at: { not: null } },
    select: {
      old_value: true,
      new_value: true,
      stock_booked: true,
      invoiced: true,
    },
  },
  vendor: { select: { id: true, name: true, account_number: true } },
  customer: {
    select: { first_name: true, last_name: true, company_name: true },
  },
  loan: { select: { amount: true } },
  trade_in_sales: {
    where: { status: { in: ['INVOICED', 'REVERSED'] } },
    select: {
      invoice: {
        select: {
          snapshot: true,
          payments: {
            where: { method: 'TRADE_IN_OFFSET' },
            select: { id: true },
            take: 1,
          },
        },
      },
    },
  },
} satisfies Prisma.VehiclePurchaseSelect;

export type ExportVehiclePurchase = Prisma.VehiclePurchaseGetPayload<{
  select: typeof PURCHASE_SELECT;
}>;

const BILL_DIFFERENCE_SELECT = {
  id: true,
  amount: true,
  posting_date: true,
  export_booked_at: true,
  vehicle_purchase: { select: PURCHASE_SELECT },
} satisfies Prisma.VehicleLedgerEntrySelect;

export type ExportVehicleBillDifference = Prisma.VehicleLedgerEntryGetPayload<{
  select: typeof BILL_DIFFERENCE_SELECT;
}>;

const OFFSET_SELECT = {
  id: true,
  amount: true,
  paid_at: true,
  cancelled_at: true,
  export_booked_at: true,
  export_reversed_at: true,
  vehicle_purchase: { select: PURCHASE_SELECT },
  invoice_payment: {
    select: {
      invoice: {
        select: {
          invoice_number: true,
          items: { select: { accounting_snapshot: true } },
        },
      },
    },
  },
} satisfies Prisma.VehiclePurchasePaymentSelect;

export type ExportVehicleOffset = Prisma.VehiclePurchasePaymentGetPayload<{
  select: typeof OFFSET_SELECT;
}>;

function sellerName(purchase: ExportVehiclePurchase): string {
  if (purchase.vendor) return purchase.vendor.name;
  const customer = purchase.customer;
  return (
    customer?.company_name ||
    [customer?.first_name, customer?.last_name].filter(Boolean).join(' ')
  );
}

const isTradeIn = (purchase: ExportVehiclePurchase) =>
  purchase.acquisition_kind === 'TRADE_IN';

/**
 * Companies keep their own creditor number; private sellers share the configured account. A trade-in
 * is paid by the sale it offsets, so its counter account is the trade-in account.
 */
function sellerAccount(
  purchase: ExportVehiclePurchase,
  rules: AccountingExportAllocationRules,
): string {
  if (isTradeIn(purchase)) return rules.marginScheme.tradeInAccount ?? '';
  return (
    (purchase.vendor
      ? purchase.vendor.account_number
      : rules.vehiclePurchaseSellerAccount
    )?.trim() ?? ''
  );
}

function accountBlockers(
  purchase: ExportVehiclePurchase,
  rules: AccountingExportAllocationRules,
  needsStockAccount: boolean,
): { code: AccountingExportBlockerCode; message: string }[] {
  const issues: { code: AccountingExportBlockerCode; message: string }[] = [];
  if (needsStockAccount && !rules.vehiclePurchaseStockAccount) {
    issues.push({
      code: 'VEHICLE_STOCK_ACCOUNT_MISSING',
      message: 'Vehicle stock account is missing in the export profile.',
    });
  }
  if (ACCOUNT_NUMBER_PATTERN.test(sellerAccount(purchase, rules))) {
    return issues;
  }
  issues.push(sellerAccountIssue(purchase));
  return issues;
}

function sellerAccountIssue(purchase: ExportVehiclePurchase): {
  code: AccountingExportBlockerCode;
  message: string;
} {
  if (isTradeIn(purchase)) {
    return {
      code: 'TRADE_IN_ACCOUNT_MISSING',
      message: TRADE_IN_ACCOUNT_MISSING_MESSAGE,
    };
  }
  if (purchase.vendor) {
    return {
      code: 'MISSING_CREDITOR_ACCOUNT',
      message: `Vendor ${purchase.vendor.name} has no numeric creditor account.`,
    };
  }
  return {
    code: 'VEHICLE_SELLER_ACCOUNT_MISSING',
    message:
      'Creditor account for private vehicle sellers is missing in the export profile.',
  };
}

/** `current_price` is set once `atBookedPrice` has put the booked price in `purchase_price`. */
type PricedPurchase = ExportVehiclePurchase & {
  current_price?: Prisma.Decimal;
};

/**
 * AUT-4601: the part of a financed trade-in that goes to the bank, which the sale invoice does not book.
 * The invoice decides once there is one; until then the loan itself.
 */
function bankShare(purchase: PricedPurchase): Prisma.Decimal {
  const invoice = purchase.trade_in_sales?.[0]?.invoice;
  if (invoice?.snapshot) return invoicedBankShare(purchase, invoice);
  return Prisma.Decimal.min(
    purchase.loan?.amount ?? 0,
    purchase.current_price ?? purchase.purchase_price,
  );
}

/**
 * The frozen offset decides, even if the loan was removed afterwards. Without one, the invoice booked
 * nothing when there is a loan or a later offset payment (the loan was not below the price).
 */
function invoicedBankShare(
  purchase: PricedPurchase,
  invoice: NonNullable<
    ExportVehiclePurchase['trade_in_sales'][number]['invoice']
  >,
): Prisma.Decimal {
  // The offset is frozen, so it compares with the value the invoice used (AUT-4602).
  const invoicedValue = purchase.trade_in_revaluations
    .filter((row) => row.invoiced)
    .reduce(
      (sum, row) => sum.add(row.old_value).sub(row.new_value),
      purchase.current_price ?? purchase.purchase_price,
    );
  const { in_kind_offset: offset } = invoice.snapshot as {
    in_kind_offset?: { amount: string };
  };
  if (offset) {
    return lessUncredited(purchase, invoicedValue.minus(offset.amount));
  }
  const financed = Boolean(purchase.loan) || Boolean(invoice.payments?.length);
  return financed
    ? lessUncredited(purchase, invoicedValue)
    : new Prisma.Decimal(0);
}

/**
 * A value lowered after the invoice also lowers what reaches the stock account. Before the car was in
 * stock the purchase row takes that off; afterwards the correction does, and a cancellation takes back
 * the current figure.
 */
function lessUncredited(
  purchase: PricedPurchase,
  share: Prisma.Decimal,
): Prisma.Decimal {
  if (share.isZero()) return share;
  const booking = purchase.current_price !== undefined;
  return purchase.trade_in_revaluations
    .filter((row) => row.invoiced && !(booking && row.stock_booked))
    .reduce(
      (rest, row) =>
        rest.sub(uncreditedDrop(row.old_value, row.new_value, purchase.loan)),
      share,
    );
}

/** With one account for both, the sale invoice debits the stock account with the trade-in credit. */
function sharesStockAccount(
  purchase: ExportVehiclePurchase,
  rules: AccountingExportAllocationRules,
): boolean {
  return (
    isTradeIn(purchase) &&
    Boolean(rules.vehiclePurchaseStockAccount) &&
    rules.marginScheme.tradeInAccount === rules.vehiclePurchaseStockAccount
  );
}

/** VAT shown or a tax-free EU delivery: booked like a supplier bill, at the full price for the VAT. */
const isTaxed = (purchase: ExportVehiclePurchase) =>
  purchase.tax_basis === 'VAT_SHOWN' || purchase.tax_basis === 'EU_TAX_FREE';

/** With one account and no tax to declare, the sale invoice has already booked the car. */
function bookedByTheSale(
  purchase: ExportVehiclePurchase,
  rules: AccountingExportAllocationRules,
): boolean {
  return !isTaxed(purchase) && sharesStockAccount(purchase, rules);
}

/**
 * Then only the bank share is missing on the stock account. It is owed like a private purchase, so it
 * is booked against the account of private sellers, where the payment to the bank clears it.
 */
function toBookable(
  purchase: ExportVehiclePurchase,
  rules: AccountingExportAllocationRules,
): ExportVehiclePurchase {
  if (!bookedByTheSale(purchase, rules)) return purchase;
  return {
    ...purchase,
    acquisition_kind: 'DIRECT',
    purchase_price: bankShare(purchase),
    vendor: null,
  };
}

/**
 * RZL and BMD book no trade-in sale, so its car is entered by hand with it.
 */
function booksPurchase(
  purchase: ExportVehiclePurchase,
  rules: AccountingExportAllocationRules,
): boolean {
  if (!isTradeIn(purchase)) return true;
  if (!rules.marginScheme.switchable) return false;
  return !bookedByTheSale(purchase, rules) || bankShare(purchase).gt(0);
}

const POLARITY_REVERSED = { S: 'H', H: 'S' } as const;

function asReversal(
  candidate: AccountingExportCandidate,
): AccountingExportCandidate {
  const id = `${candidate.id}${REVERSAL_SUFFIX}`;
  return {
    ...candidate,
    id,
    snapshotHash: computeSnapshotHash({ reversal: candidate.snapshotHash }),
    rows: candidate.rows.map((row) => ({
      ...row,
      documentId: id,
      polarity: POLARITY_REVERSED[row.polarity],
      bookingText: `Storno ${row.bookingText}`.slice(0, 60),
    })),
    blockers: candidate.blockers.map((blocker) => ({
      ...blocker,
      documentId: id,
    })),
    grossTotal: candidate.grossTotal
      ? new Prisma.Decimal(candidate.grossTotal).neg().toFixed(2)
      : null,
  };
}

/** VAT shown on the seller's invoice (input tax) and EU acquisitions are booked like a supplier bill. */
function taxedPurchaseCandidate(
  purchase: ExportVehiclePurchase,
  date: string,
  rules: AccountingExportAllocationRules,
): AccountingExportCandidate {
  const gross = purchase.purchase_price;
  const intraCommunity = purchase.tax_basis === 'EU_TAX_FREE';
  const rate = new Prisma.Decimal(
    intraCommunity ? 0 : STANDARD_VAT_PERCENT[rules.countryIso],
  );
  const net = intraCommunity ? gross : gross.minus(vatInGross(gross, rate));
  const stockAccount = rules.vehiclePurchaseStockAccount;
  const candidate = buildPurchaseInvoiceCandidate(
    {
      invoice: {
        id: purchase.id,
        vendor_invoice_number: purchase.purchase_number,
        invoice_date: new Date(`${date}T00:00:00.000Z`),
        total_amount: gross,
        legal_entity_id: null,
        vendor: {
          id: purchase.vendor?.id ?? '',
          name: sellerName(purchase),
          account_number: sellerAccount(purchase, rules),
        },
        lines: [
          {
            id: purchase.id,
            quantity: new Prisma.Decimal(1),
            unit_price: net,
            tax_rate: rate,
            tax_code: intraCommunity
              ? PurchaseTaxCode.INTRA_COMMUNITY
              : PurchaseTaxCode.DOMESTIC,
            line_total: gross,
            purchase_order_item: null,
          },
        ],
      },
      // The entity comes from the purchase's site, so it is never missing here.
      legalEntityId: purchase.id,
      siteId: purchase.site_id,
    },
    {
      ...rules,
      purchaseExpenseAccount: stockAccount,
      supportsPurchaseInvoices:
        rules.supportsPurchaseInvoices || Boolean(stockAccount),
    },
  );
  const blockers = toBlockers(accountBlockers(purchase, rules, true), {
    id: purchase.id,
    kind: 'VEHICLE_PURCHASE',
    number: purchase.purchase_number,
  });
  // The account blockers name the missing setting; the generic creditor blocker would repeat one.
  const others = candidate.blockers
    .filter((entry) => entry.code !== 'MISSING_CREDITOR_ACCOUNT')
    .map((entry) => ({ ...entry, documentKind: 'VEHICLE_PURCHASE' as const }));
  const all = [...blockers, ...others];
  return {
    ...candidate,
    kind: 'VEHICLE_PURCHASE',
    vendorId: purchase.vendor?.id,
    blockers: all,
    rows:
      all.length > 0
        ? []
        : candidate.rows.map((row) => ({
            ...row,
            bookingText: `FZ ${purchase.purchase_number}`,
          })),
  };
}

function untaxedPurchaseCandidate(
  purchase: ExportVehiclePurchase,
  date: string,
  rules: AccountingExportAllocationRules,
): AccountingExportCandidate {
  const head = {
    id: purchase.id,
    kind: 'VEHICLE_PURCHASE' as const,
    number: purchase.purchase_number,
  };
  const blockers = toBlockers(accountBlockers(purchase, rules, true), head);
  return {
    ...head,
    date,
    siteId: purchase.site_id ?? '',
    snapshotHash: computeSnapshotHash({
      id: purchase.id,
      date,
      total: purchase.purchase_price.toFixed(2),
      creditor: sellerAccount(purchase, rules),
      account: rules.vehiclePurchaseStockAccount ?? '',
    }),
    rows:
      blockers.length > 0
        ? []
        : [
            plainRow({
              ...head,
              date,
              amount: purchase.purchase_price,
              account: rules.vehiclePurchaseStockAccount!,
              counterAccount: sellerAccount(purchase, rules),
              text: `FZ ${purchase.purchase_number}`,
            }),
          ],
    blockers,
    partyName: sellerName(purchase),
    vendorId: purchase.vendor?.id,
    grossTotal: purchase.purchase_price.neg().toFixed(2),
  };
}

/**
 * AUT-4601: a taxed trade-in is booked at its full price, but with one account the sale invoice has only
 * debited the seller's part. The bank share is a row of its own, owed like a private purchase.
 */
function withBankShare(
  candidate: AccountingExportCandidate,
  purchase: PricedPurchase,
  date: string,
  rules: AccountingExportAllocationRules,
): AccountingExportCandidate {
  if (!sharesStockAccount(purchase, rules)) return candidate;
  const share = bankShare(purchase);
  if (!share.gt(0)) return candidate;
  const head = {
    id: purchase.id,
    kind: 'VEHICLE_PURCHASE' as const,
    number: purchase.purchase_number,
  };
  const account = rules.vehiclePurchaseSellerAccount?.trim() ?? '';
  const missing = ACCOUNT_NUMBER_PATTERN.test(account)
    ? []
    : [
        sellerAccountIssue({
          ...purchase,
          acquisition_kind: 'DIRECT',
          vendor: null,
        }),
      ];
  const blockers = [...candidate.blockers, ...toBlockers(missing, head)];
  return {
    ...candidate,
    snapshotHash: computeSnapshotHash({
      purchase: candidate.snapshotHash,
      bankShare: share.toFixed(2),
      account,
    }),
    blockers,
    rows:
      blockers.length > 0
        ? []
        : [
            ...candidate.rows,
            {
              ...plainRow({
                ...head,
                date,
                amount: share,
                account: rules.vehiclePurchaseStockAccount!,
                counterAccount: account,
                text: `FZ ${purchase.purchase_number} Bank`,
              }),
              lineId: `${purchase.id}:bank`,
            },
          ],
  };
}

/**
 * The price the car was booked in with. A value agreed anew after that is a booking of its own (AUT-4602),
 * so the purchase keeps being exported at the earlier price; a cancellation takes back the current one.
 */
function atBookedPrice(purchase: ExportVehiclePurchase): PricedPurchase {
  return {
    ...purchase,
    current_price: purchase.purchase_price,
    purchase_price: purchase.trade_in_revaluations
      .filter((row) => row.stock_booked)
      .reduce(
        (sum, row) => sum.add(row.old_value).sub(row.new_value),
        purchase.purchase_price,
      ),
  };
}

/** The purchase as its run booked it: the file names the seller's account, so a missing one does not matter. */
const deliveredPurchase = <T extends ExportVehiclePurchase>(
  purchase: T,
  isDelivered: boolean,
): T =>
  isDelivered && purchase.vendor
    ? { ...purchase, vendor: withReadableAccount(purchase.vendor) }
    : purchase;

export function buildVehiclePurchaseCandidate(
  purchase: ExportVehiclePurchase,
  isReversal: boolean,
  rules: AccountingExportAllocationRules,
): CounterCandidate {
  if (isReversal) {
    return counterBooking(rules, {
      amountsFrom: 'document',
      original: (purchaseRules, isDelivered) =>
        bookedPurchase(
          deliveredPurchase(purchase, isDelivered),
          purchase.payable_cancelled_at!,
          purchaseRules,
        ),
      reverse: asReversal,
      isBooked: (purchaseRules) => booksPurchase(purchase, purchaseRules),
    });
  }
  return bookedPurchase(purchase, purchase.received_at!, rules);
}

function bookedPurchase(
  purchase: ExportVehiclePurchase,
  day: Date,
  rules: AccountingExportAllocationRules,
): AccountingExportCandidate {
  const date = calendarDateInTimeZone(day);
  const bookable = toBookable(purchase, rules);
  return isTaxed(purchase)
    ? withBankShare(
        taxedPurchaseCandidate(bookable, date, rules),
        purchase,
        date,
        rules,
      )
    : untaxedPurchaseCandidate(bookable, date, rules);
}

export function buildVehicleOffsetCandidate(
  offset: ExportVehicleOffset,
  isReversal: boolean,
  rules: AccountingExportAllocationRules,
): CounterCandidate {
  if (!isReversal) {
    return bookedOffset(
      offset,
      offset.paid_at.toISOString().slice(0, 10),
      rules,
    );
  }
  return counterBooking(rules, {
    amountsFrom: 'document',
    original: (offsetRules, isDelivered) =>
      bookedOffset(
        {
          ...offset,
          vehicle_purchase: deliveredPurchase(
            offset.vehicle_purchase,
            isDelivered,
          ),
        },
        calendarDateInTimeZone(offset.cancelled_at!),
        offsetRules,
      ),
    reverse: asReversal,
  });
}

function bookedOffset(
  offset: ExportVehicleOffset,
  date: string,
  rules: AccountingExportAllocationRules,
): AccountingExportCandidate {
  const purchase = offset.vehicle_purchase;
  const invoice = offset.invoice_payment?.invoice;
  const debtorAccount =
    invoice?.items
      .map((item) => parseAllocation(item.accounting_snapshot)?.debtorAccount)
      .find(Boolean) ?? '';
  const head = {
    id: offset.id,
    kind: 'VEHICLE_PURCHASE_OFFSET' as const,
    number: purchase.purchase_number,
  };
  const issues = accountBlockers(purchase, rules, false);
  if (!debtorAccount) {
    issues.push({
      code: 'ACCOUNTING_MAPPING_INCOMPLETE',
      message: `Invoice ${invoice?.invoice_number ?? ''} has no frozen debtor account.`,
    });
  }
  const blockers = toBlockers(issues, head);
  return {
    ...head,
    date,
    siteId: purchase.site_id ?? '',
    snapshotHash: computeSnapshotHash({
      id: offset.id,
      date,
      total: offset.amount.toFixed(2),
      creditor: sellerAccount(purchase, rules),
      debtorAccount,
    }),
    rows:
      blockers.length > 0
        ? []
        : [
            plainRow({
              ...head,
              date,
              amount: offset.amount,
              account: sellerAccount(purchase, rules),
              counterAccount: debtorAccount,
              text: `Verr. ${purchase.purchase_number} ${invoice?.invoice_number ?? ''}`,
            }),
          ],
    blockers,
    partyName: sellerName(purchase),
    vendorId: purchase.vendor?.id,
    grossTotal: offset.amount.toFixed(2),
  };
}

/** Marks the id of a bill difference, whose booked row is a ledger entry and not the purchase. */
const BILL_DIFFERENCE_SUFFIX = ':bill';

/**
 * AUT-4605: the difference of the supplier bill (and its counter entry) is booked like the purchase,
 * on its own booking day, so the accounting export contains it once.
 */
export function buildVehicleBillCandidate(
  correction: ExportVehicleBillDifference,
  rules: AccountingExportAllocationRules,
): AccountingExportCandidate {
  const purchase = correction.vehicle_purchase!;
  const built = bookedPurchase(
    { ...purchase, purchase_price: correction.amount.abs() },
    correction.posting_date,
    rules,
  );
  const candidate = correction.amount.isNegative() ? asReversal(built) : built;
  const id = `${correction.id}${BILL_DIFFERENCE_SUFFIX}`;
  return {
    ...candidate,
    id,
    rows: candidate.rows.map((row) => ({ ...row, documentId: id })),
    blockers: candidate.blockers.map((entry) => ({ ...entry, documentId: id })),
  };
}

function findExportBillDifferences(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  dateFrom: Date,
  dateTo: Date,
) {
  return prisma.vehicleLedgerEntry.findMany({
    where: {
      tenant_id: tenantId,
      entry_type: VehicleLedgerEntryType.PURCHASE_CORRECTION,
      posting_date: buildExportInstantFilter(dateFrom, dateTo),
      // AUT-4881: a supplier bill is exported with its difference.
      purchase_invoice_id: null,
      vehicle_purchase: {
        is: entityPurchaseWhere(tenantId, legalEntityId),
      },
    },
    select: BILL_DIFFERENCE_SELECT,
    orderBy: [{ posting_date: 'asc' }, { id: 'asc' }],
  });
}

function entityPurchaseWhere(
  tenantId: string,
  legalEntityId: string,
): Prisma.VehiclePurchaseWhereInput {
  return {
    tenant_id: tenantId,
    site: { legal_entity_id: legalEntityId },
  };
}

async function findExportPurchases(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  dateFrom: Date,
  dateTo: Date,
) {
  const range = buildExportInstantFilter(dateFrom, dateTo);
  const sites = await prisma.site.findMany({
    where: { tenant_id: tenantId, legal_entity_id: legalEntityId },
    select: { id: true },
  });
  const siteIds = sites.map((site) => site.id);
  const base: Prisma.VehiclePurchaseWhereInput = {
    tenant_id: tenantId,
    acquisition_kind: { in: ['DIRECT', 'TRADE_IN'] },
    payable_due_date: { not: null },
  };
  const [booked, reversed] = await Promise.all([
    // Cancelled before any export: nothing to book and nothing to take back.
    prisma.vehiclePurchase.findMany({
      where: {
        ...base,
        site_id: { in: siteIds },
        received_at: range,
        payable_cancelled_at: null,
      },
      select: PURCHASE_SELECT,
      orderBy: [{ received_at: 'asc' }, { id: 'asc' }],
    }),
    prisma.vehiclePurchase.findMany({
      where: {
        ...base,
        site_id: { in: siteIds },
        payable_cancelled_at: range,
        export_booked_at: { not: null },
      },
      select: PURCHASE_SELECT,
      orderBy: [{ payable_cancelled_at: 'asc' }, { id: 'asc' }],
    }),
  ]);
  const keys = await loadBilledSellerInvoiceKeys(prisma, tenantId, booked);
  return {
    booked: booked.filter((purchase) => !isBookedAsBill(keys, purchase)),
    reversed,
  };
}

async function findExportOffsets(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  dateFrom: Date,
  dateTo: Date,
) {
  const base: Prisma.VehiclePurchasePaymentWhereInput = {
    tenant_id: tenantId,
    method: 'OFFSET',
    vehicle_purchase: entityPurchaseWhere(tenantId, legalEntityId),
  };
  const [booked, reversed] = await Promise.all([
    prisma.vehiclePurchasePayment.findMany({
      where: {
        ...base,
        paid_at: buildExportDocumentDateFilter(dateFrom, dateTo),
        cancelled_at: null,
      },
      select: OFFSET_SELECT,
      orderBy: [{ paid_at: 'asc' }, { id: 'asc' }],
    }),
    prisma.vehiclePurchasePayment.findMany({
      where: {
        ...base,
        cancelled_at: buildExportInstantFilter(dateFrom, dateTo),
        export_booked_at: { not: null },
      },
      select: OFFSET_SELECT,
      orderBy: [{ cancelled_at: 'asc' }, { id: 'asc' }],
    }),
  ]);
  return { booked, reversed };
}

/** Everything of the entity's vehicle purchases that an export of the period looks at. */
async function findVehicleBookings(
  ...args: Parameters<typeof findExportPurchases>
) {
  const [purchases, offsets, differences, corrections, returns] =
    await Promise.all([
      findExportPurchases(...args),
      findExportOffsets(...args),
      findExportBillDifferences(...args),
      findExportCorrections(...args),
      findExportTradeInReturns(...args),
    ]);
  return { purchases, offsets, differences, corrections, returns };
}

export async function loadVehiclePurchaseCandidates(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  dateFrom: Date,
  dateTo: Date,
  rules: AccountingExportAllocationRules,
  delivered: ReadonlySet<string> = new Set(),
): Promise<CounterCandidate[]> {
  const { purchases, offsets, differences, corrections, returns } =
    await findVehicleBookings(
      prisma,
      tenantId,
      legalEntityId,
      dateFrom,
      dateTo,
    );
  const written = (candidate: CounterCandidate, at: Date | null) =>
    at ? { ...candidate, alreadyExported: true } : candidate;
  const books = (row: ExportVehiclePurchase) => booksPurchase(row, rules);
  return [
    ...purchases.booked
      .map(atBookedPrice)
      .filter(books)
      .map((row) =>
        written(
          buildVehiclePurchaseCandidate(row, false, rules),
          row.export_booked_at,
        ),
      ),
    // Whether the purchase was booked at all is up to the run that wrote it (`isBooked`).
    ...purchases.reversed.map((row) =>
      written(
        buildVehiclePurchaseCandidate(row, true, rules),
        row.export_reversed_at,
      ),
    ),
    ...offsets.booked.map((row) =>
      written(
        buildVehicleOffsetCandidate(row, false, rules),
        row.export_booked_at,
      ),
    ),
    ...offsets.reversed.map((row) =>
      written(
        buildVehicleOffsetCandidate(row, true, rules),
        row.export_reversed_at,
      ),
    ),
    ...buildTradeInCorrectionCandidates(corrections, rules),
    ...(await buildTradeInReturnCandidates(
      prisma,
      { tenantId, legalEntityId },
      returns,
      rules,
      delivered,
    )),
    ...differences.map((row) =>
      written(buildVehicleBillCandidate(row, rules), row.export_booked_at),
    ),
  ];
}

/** Site ids of the entity's vehicle bookings in the period (export scope check). */
export async function listVehiclePurchaseSiteIds(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  dateFrom: Date,
  dateTo: Date,
): Promise<string[]> {
  const { purchases, offsets, differences, corrections, returns } =
    await findVehicleBookings(
      prisma,
      tenantId,
      legalEntityId,
      dateFrom,
      dateTo,
    );
  return [
    ...differences.map((row) => row.vehicle_purchase!),
    ...purchases.booked,
    ...purchases.reversed,
    ...[...offsets.booked, ...offsets.reversed].map(
      (offset) => offset.vehicle_purchase,
    ),
    ...corrections.map((row) => row.vehicle_purchase),
    ...returns.flatMap((sale) => sale.invoice ?? []),
  ].flatMap((purchase) => (purchase.site_id ? [purchase.site_id] : []));
}

/** Marks what a run wrote, so it is never written again; `false` when another run claimed one first. */
export async function markVehicleBookingsExported(
  tx: Prisma.TransactionClient,
  tenantId: string,
  candidates: readonly AccountingExportCandidate[],
  exportedAt: Date,
): Promise<boolean> {
  const idsOf = (kind: AccountingExportCandidate['kind'], reversal: boolean) =>
    candidates
      .filter(
        (candidate) =>
          candidate.kind === kind &&
          candidate.id.endsWith(REVERSAL_SUFFIX) === reversal &&
          candidate.rows.length > 0,
      )
      .map((candidate) => candidate.id.replace(REVERSAL_SUFFIX, ''));
  const purchaseIds = idsOf('VEHICLE_PURCHASE', false);
  const claims = [
    {
      model: 'purchase',
      ids: purchaseIds.filter((id) => !id.endsWith(BILL_DIFFERENCE_SUFFIX)),
      field: 'export_booked_at',
    },
    {
      model: 'purchase',
      ids: idsOf('VEHICLE_PURCHASE', true),
      field: 'export_reversed_at',
    },
    {
      model: 'offset',
      ids: idsOf('VEHICLE_PURCHASE_OFFSET', false),
      field: 'export_booked_at',
    },
    {
      model: 'offset',
      ids: idsOf('VEHICLE_PURCHASE_OFFSET', true),
      field: 'export_reversed_at',
    },
    {
      model: 'ledger',
      ids: [
        ...idsOf('VEHICLE_PREPARATION_COST', false),
        ...idsOf('VEHICLE_COST_OF_SALE', false),
        ...purchaseIds
          .filter((id) => id.endsWith(BILL_DIFFERENCE_SUFFIX))
          .map((id) => id.slice(0, -BILL_DIFFERENCE_SUFFIX.length)),
      ],
      field: 'export_booked_at',
    },
    {
      model: 'correction',
      ids: idsOf('VEHICLE_TRADE_IN_CORRECTION', false),
      field: 'export_booked_at',
    },
  ] as const;
  for (const claim of claims) {
    if (claim.ids.length === 0) continue;
    const where = {
      tenant_id: tenantId,
      id: { in: [...claim.ids] },
      [claim.field]: null,
    };
    const data = { [claim.field]: exportedAt };
    const tables = {
      purchase: tx.vehiclePurchase,
      offset: tx.vehiclePurchasePayment,
      ledger: tx.vehicleLedgerEntry,
      correction: tx.vehicleTradeInRevaluation,
    };
    const table = tables[claim.model] as typeof tx.vehiclePurchase;
    const updated = await table.updateMany({ where, data });
    if (updated.count !== claim.ids.length) return false;
  }
  return true;
}
