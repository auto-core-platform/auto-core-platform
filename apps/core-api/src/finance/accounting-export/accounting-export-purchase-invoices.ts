import {
  Prisma,
  PurchaseCostType,
  PurchaseInvoiceStatus,
  PurchaseTaxCode,
} from '@prisma/client';
import { ACCOUNT_NUMBER_PATTERN } from '../revenue-group.rules.js';
import { DEFAULT_DATEV_PURCHASE_TAX_KEYS } from '../accounting-profile/accounting-profile.serializer-params.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AccountingExportAllocationRules } from './accounting-export-allocation-rules.js';
import { DATEV_INPUT_TAX_KEY_BY_RATE } from './datev-format.constants.js';
import { computeSnapshotHash } from './accounting-export-hash.js';
import {
  deliveredIds,
  loadDeliveredKeys,
  toCounterBooking,
} from './accounting-export-delivery.js';
import {
  counterBooking,
  withReadableAccount,
  type CounterCandidate,
} from './accounting-export-mirror.js';
import { buildExportDocumentDateFilter } from './accounting-export-period.js';
import { billsPostedIn } from '../../purchase/purchase-posting-date.js';
import {
  ACTIVE_REVERSAL_SELECT,
  findBillsWithUnlinkedVehicle,
  splitComplainedVehicleLine,
  VEHICLE_LINE_SELECT,
  type VehicleLineFacts,
} from './accounting-export-vehicle-bill-lines.js';
import type {
  AccountingExportBlocker,
  AccountingExportBookingRow,
  AccountingExportCandidate,
} from './accounting-export.types.js';

const EXPORTABLE_STATUSES: PurchaseInvoiceStatus[] = [
  PurchaseInvoiceStatus.POSTED,
  PurchaseInvoiceStatus.PAID,
];

type PurchaseInvoiceLineFacts = VehicleLineFacts & {
  id: string;
  quantity: Prisma.Decimal;
  unit_price: Prisma.Decimal;
  tax_rate: Prisma.Decimal;
  tax_code: PurchaseTaxCode;
  export_tax_rate?: Prisma.Decimal | null;
  line_total: Prisma.Decimal;
  cost_type?: PurchaseCostType | null;
  /** Set on supplier credits: what the hash names instead of `cost_type` (AUT-4885). */
  hashed_cost_type?: string | null;
  is_rounding?: boolean;
  purchase_order_item: {
    purchase_order: {
      site_id: string | null;
      site: { legal_entity_id: string } | null;
    };
  } | null;
};

export type ExportPurchaseInvoice = {
  id: string;
  vendor_invoice_number: string;
  invoice_date: Date;
  /** AUT-4613; absent or null = the bill date. */
  posting_date?: Date | null;
  total_amount: Prisma.Decimal;
  legal_entity_id: string | null;
  vendor: { id: string; name: string; account_number: string | null };
  lines: PurchaseInvoiceLineFacts[];
  /** Active counter-entries of the bill. */
  reversals?: { id: string }[];
  /** The bill a counter-entry takes back. */
  reverses_invoice?: ExportPurchaseInvoice | null;
};

export type OwnedPurchaseInvoice = {
  invoice: ExportPurchaseInvoice;
  /** Null when the bill cannot be tied to exactly one legal entity. */
  legalEntityId: string | null;
  siteId: string | null;
};

/**
 * The owner is the legal entity stored on the bill (AUT-2882). Older bills
 * without one fall back to the entity of the sites of their purchase orders; a
 * bill without order lines belongs to the only legal entity of the tenant, if
 * there is exactly one. Otherwise the owner stays null ("legal entity missing").
 */
export function resolvePurchaseInvoiceOwner(
  invoice: Pick<ExportPurchaseInvoice, 'legal_entity_id'> & {
    lines: Pick<PurchaseInvoiceLineFacts, 'purchase_order_item'>[];
  },
  tenantLegalEntityIds: string[],
): { legalEntityId: string | null; siteId: string | null } {
  if (invoice.legal_entity_id) {
    return { legalEntityId: invoice.legal_entity_id, siteId: null };
  }
  const orders = invoice.lines.flatMap((line) =>
    line.purchase_order_item ? [line.purchase_order_item.purchase_order] : [],
  );
  const entityIds = new Set(
    orders.flatMap((order) => (order.site ? [order.site.legal_entity_id] : [])),
  );
  if (entityIds.size === 0 && orders.length === 0) {
    return {
      legalEntityId:
        tenantLegalEntityIds.length === 1 ? tenantLegalEntityIds[0] : null,
      siteId: null,
    };
  }
  if (entityIds.size !== 1) {
    return { legalEntityId: null, siteId: null };
  }
  const siteIds = new Set(orders.flatMap((order) => order.site_id ?? []));
  return {
    legalEntityId: [...entityIds][0],
    siteId: siteIds.size === 1 ? [...siteIds][0] : null,
  };
}

const BILL_SELECT = {
  id: true,
  vendor_invoice_number: true,
  invoice_date: true,
  posting_date: true,
  total_amount: true,
  legal_entity_id: true,
  vendor: { select: { id: true, name: true, account_number: true } },
  reversals: ACTIVE_REVERSAL_SELECT,
  lines: {
    select: {
      id: true,
      quantity: true,
      unit_price: true,
      tax_rate: true,
      tax_code: true,
      export_tax_rate: true,
      line_total: true,
      cost_type: true,
      is_rounding: true,
      ...VEHICLE_LINE_SELECT,
      purchase_order_item: {
        select: {
          purchase_order: {
            select: {
              site_id: true,
              site: { select: { legal_entity_id: true } },
            },
          },
        },
      },
    },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.PurchaseInvoiceSelect;

export async function loadOwnedPurchaseInvoices(
  prisma: PrismaService,
  tenantId: string,
  dateFrom: Date,
  dateTo: Date,
  selection: Prisma.PurchaseInvoiceWhereInput = {
    status: { in: EXPORTABLE_STATUSES },
  },
): Promise<OwnedPurchaseInvoice[]> {
  const [invoices, entities] = await Promise.all([
    prisma.purchaseInvoice.findMany({
      where: {
        tenant_id: tenantId,
        ...selection,
        // AUT-4613: the posting date decides which run holds the bill.
        ...billsPostedIn(buildExportDocumentDateFilter(dateFrom, dateTo)),
      },
      select: { ...BILL_SELECT, reverses_invoice: { select: BILL_SELECT } },
      orderBy: [{ invoice_date: 'asc' }, { id: 'asc' }],
    }),
    prisma.legalEntity.findMany({
      where: { tenant_id: tenantId, is_active: true },
      select: { id: true },
    }),
  ]);
  const entityIds = entities.map((entity) => entity.id);
  return invoices.map((invoice) => ({
    invoice,
    ...resolvePurchaseInvoiceOwner(invoice, entityIds),
  }));
}

function netOf(line: PurchaseInvoiceLineFacts): Prisma.Decimal {
  return line.quantity
    .mul(line.unit_price)
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

function blocker(
  invoice: ExportPurchaseInvoice,
  code: AccountingExportBlocker['code'],
  message: string,
): AccountingExportBlocker {
  return {
    code,
    message,
    documentId: invoice.id,
    documentKind: 'PURCHASE_INVOICE',
    documentNumber: invoice.vendor_invoice_number,
  };
}

function resolveLineExportTaxRate(
  line: PurchaseInvoiceLineFacts,
): '19.00' | '7.00' {
  if (
    line.export_tax_rate !== undefined &&
    line.export_tax_rate !== null &&
    Number(line.export_tax_rate) === 7
  ) {
    return '7.00';
  }
  return '19.00';
}

type ResolvedPurchaseLineTarget = {
  expenseAccount: string;
  buKey: string | null;
  groupRate: string;
  blocker?: { code: AccountingExportBlocker['code']; message: string };
};

function resolveDatevDomesticLineTarget(
  rate: string,
  baseExpenseAccount: string,
  rules: AccountingExportAllocationRules,
): ResolvedPurchaseLineTarget {
  if (!rules.purchaseTaxRateSupported(rate)) {
    return {
      expenseAccount: baseExpenseAccount,
      buKey: null,
      groupRate: rate,
      blocker: {
        code: 'PURCHASE_TAX_RATE_UNSUPPORTED',
        message: `VAT rate ${rate}% has no input tax key in the export profile.`,
      },
    };
  }
  return {
    expenseAccount: baseExpenseAccount,
    buKey: DATEV_INPUT_TAX_KEY_BY_RATE.get(rate) ?? null,
    groupRate: rate,
  };
}

function resolveDatevKeyedLineTarget(
  exportRate: '19.00' | '7.00',
  key: string | null | undefined,
  baseExpenseAccount: string,
  label: string,
): ResolvedPurchaseLineTarget {
  if (!key) {
    const pct = exportRate === '7.00' ? '7' : '19';
    return {
      expenseAccount: baseExpenseAccount,
      buKey: null,
      groupRate: exportRate,
      blocker: {
        code: 'PURCHASE_EXPORT_TAX_KEY_MISSING',
        message: `DATEV input tax key for ${label} (${pct}%) is missing in the export profile.`,
      },
    };
  }
  return {
    expenseAccount: baseExpenseAccount,
    buKey: key,
    groupRate: exportRate,
  };
}

function resolveLegacyRatedNonDomesticTarget(
  rate: string,
  baseExpenseAccount: string,
): ResolvedPurchaseLineTarget {
  return {
    expenseAccount: baseExpenseAccount,
    buKey: null,
    groupRate: rate,
    blocker: {
      code: 'PURCHASE_RATED_LINE_NOT_EXPORTABLE',
      message: `VAT rate ${rate}% on an intra-community, reverse charge or third-country line cannot be exported. Book this bill manually.`,
    },
  };
}

function resolveDatevThirdCountryTarget(
  rate: string,
  rules: AccountingExportAllocationRules,
): ResolvedPurchaseLineTarget {
  const thirdCountryAccount = rules.thirdCountryExpenseAccount?.trim() ?? '';
  if (!thirdCountryAccount) {
    return {
      expenseAccount: '',
      buKey: null,
      groupRate: rate,
      blocker: {
        code: 'PURCHASE_THIRD_COUNTRY_ACCOUNT_MISSING',
        message:
          'Third-country expense account is missing in the export profile.',
      },
    };
  }
  return { expenseAccount: thirdCountryAccount, buKey: null, groupRate: rate };
}

export function costTypeAccount(
  costType: PurchaseCostType | null | undefined,
  rules: AccountingExportAllocationRules,
): string {
  const account = costType && rules.purchaseCostTypeAccounts?.[costType];
  return account || (rules.purchaseExpenseAccount ?? '');
}

/**
 * AUT-3274: the account of the line's cost type, without one the profile's
 * default. A line of a purchase order is parts, also on bills saved before. A line
 * that names a car is vehicle stock (AUT-4881).
 */
function lineExpenseAccount(
  line: PurchaseInvoiceLineFacts,
  rules: AccountingExportAllocationRules,
): string {
  if (line.vehicle_purchase) return rules.vehiclePurchaseStockAccount ?? '';
  return costTypeAccount(
    line.purchase_order_item ? PurchaseCostType.PARTS : line.cost_type,
    rules,
  );
}

function resolveDatevPurchaseLineTarget(
  line: PurchaseInvoiceLineFacts,
  rules: AccountingExportAllocationRules,
): ResolvedPurchaseLineTarget {
  const rate = line.tax_rate.toFixed(2);
  const baseExpenseAccount = lineExpenseAccount(line, rules);
  const keys = rules.datevPurchaseTaxKeys ?? DEFAULT_DATEV_PURCHASE_TAX_KEYS;

  if (line.tax_code === PurchaseTaxCode.DOMESTIC) {
    return resolveDatevDomesticLineTarget(rate, baseExpenseAccount, rules);
  }
  // Lines saved before AUT-2570 may still carry a rate, so their gross includes
  // VAT: an IG/RC key would tax it again, a third-country account would expense it.
  if (!line.tax_rate.isZero()) {
    return resolveLegacyRatedNonDomesticTarget(rate, baseExpenseAccount);
  }
  if (line.tax_code === PurchaseTaxCode.INTRA_COMMUNITY) {
    const exportRate = resolveLineExportTaxRate(line);
    const key =
      exportRate === '7.00' ? keys.intraCommunity7 : keys.intraCommunity19;
    return resolveDatevKeyedLineTarget(
      exportRate,
      key,
      baseExpenseAccount,
      'intra-community acquisition',
    );
  }
  if (line.tax_code === PurchaseTaxCode.REVERSE_CHARGE) {
    const exportRate = resolveLineExportTaxRate(line);
    const key =
      exportRate === '7.00' ? keys.reverseCharge7 : keys.reverseCharge19;
    return resolveDatevKeyedLineTarget(
      exportRate,
      key,
      baseExpenseAccount,
      'reverse charge',
    );
  }
  // An imported car is stock like any other; it has no input tax key either.
  return line.vehicle_purchase
    ? { expenseAccount: baseExpenseAccount, buKey: null, groupRate: rate }
    : resolveDatevThirdCountryTarget(rate, rules);
}

/**
 * IG/§ 13b lines saved without a reference rate export with the 19 % key. The
 * preview names these bills so the assumption can be checked.
 */
function assumesExportTaxRate(
  invoice: ExportPurchaseInvoice,
  rules: AccountingExportAllocationRules,
): boolean {
  return (
    rules.countryIso === 'DE' &&
    Boolean(rules.supportsPurchaseInvoices) &&
    invoice.lines.some(
      (line) =>
        (line.tax_code === PurchaseTaxCode.INTRA_COMMUNITY ||
          line.tax_code === PurchaseTaxCode.REVERSE_CHARGE) &&
        line.tax_rate.isZero() &&
        line.export_tax_rate == null,
    )
  );
}

/** AUT-4613: the posting day of the candidate and its rows, only when it is not the document date. */
function withPostingDate(
  candidate: AccountingExportCandidate,
  postingDate: Date | null | undefined,
): AccountingExportCandidate {
  const day = postingDate?.toISOString().slice(0, 10);
  if (!day || day === candidate.date) return candidate;
  return {
    ...candidate,
    periodDate: day,
    rows: candidate.rows.map((row) => ({ ...row, postingDate: day })),
  };
}

/** A rounding line needs the rounding account; AT files also the Steuercode without VAT. */
function roundingBlockers(
  invoice: ExportPurchaseInvoice,
  rules: AccountingExportAllocationRules,
): AccountingExportBlocker[] {
  const mapped =
    rules.roundingAccount &&
    (rules.countryIso !== 'AT' || rules.roundingSteuercode);
  if (mapped || !invoice.lines.some((line) => line.is_rounding)) return [];
  return [
    blocker(
      invoice,
      'ROUNDING_ACCOUNT_MISSING',
      'The export profile is missing a non-VAT rounding mapping.',
    ),
  ];
}

/** A line that names a car needs the vehicle stock account (AUT-4881). */
function vehicleStockBlockers(
  invoice: ExportPurchaseInvoice,
  rules: AccountingExportAllocationRules,
): AccountingExportBlocker[] {
  if (
    rules.vehiclePurchaseStockAccount ||
    !invoice.lines.some((line) => line.vehicle_purchase)
  ) {
    return [];
  }
  return [
    blocker(
      invoice,
      'VEHICLE_STOCK_ACCOUNT_MISSING',
      'The vehicle stock account is missing in the export profile.',
    ),
  ];
}

/** AUT-3265: the rounding line books on the rounding account, without VAT and without a tax key. */
function resolvePurchaseLineTarget(
  line: PurchaseInvoiceLineFacts,
  rules: AccountingExportAllocationRules,
): { expenseAccount: string; buKey: string | null; groupRate: string } {
  const rate = line.tax_rate.toFixed(2);
  if (line.is_rounding) {
    return {
      expenseAccount: rules.roundingAccount ?? '',
      buKey: null,
      groupRate: 'rounding',
    };
  }
  return rules.countryIso === 'DE'
    ? resolveDatevPurchaseLineTarget(line, rules)
    : {
        expenseAccount: lineExpenseAccount(line, rules),
        buKey: null,
        groupRate: rate,
      };
}

/**
 * Blockers of one incoming bill. A bill the profile cannot carry is shown as
 * blocked with its reason, never left out silently (AUT-2430).
 */
export function collectBlockersForPurchaseInvoice(
  invoice: ExportPurchaseInvoice,
  rules: AccountingExportAllocationRules,
): AccountingExportBlocker[] {
  const blockers: AccountingExportBlocker[] = [];
  if (!rules.supportsPurchaseInvoices) {
    blockers.push(
      blocker(
        invoice,
        'PURCHASE_PROFILE_UNSUPPORTED',
        'The export profile cannot export incoming bills. Set a purchase expense account in a DATEV or RZL profile.',
      ),
    );
  } else if (rules.countryIso === 'DE') {
    const seen = new Set<string>();
    for (const line of invoice.lines.filter((l) => !l.is_rounding)) {
      const target = resolveDatevPurchaseLineTarget(line, rules);
      if (!target.blocker) continue;
      if (seen.has(target.blocker.code)) continue;
      seen.add(target.blocker.code);
      blockers.push(
        blocker(invoice, target.blocker.code, target.blocker.message),
      );
    }
  } else {
    const rates = [
      ...new Set(
        invoice.lines
          .filter((line) => !line.is_rounding)
          .map((line) => line.tax_rate.toFixed(2)),
      ),
    ].filter((rate) => !rules.purchaseTaxRateSupported(rate));
    if (rates.length > 0) {
      blockers.push(
        blocker(
          invoice,
          'PURCHASE_TAX_RATE_UNSUPPORTED',
          `VAT rate ${rates.join(', ')}% has no input tax key in the export profile.`,
        ),
      );
    }
  }
  blockers.push(
    ...roundingBlockers(invoice, rules),
    ...vehicleStockBlockers(invoice, rules),
  );
  if (
    !ACCOUNT_NUMBER_PATTERN.test((invoice.vendor.account_number ?? '').trim())
  ) {
    blockers.push(
      blocker(
        invoice,
        'MISSING_CREDITOR_ACCOUNT',
        `Vendor ${invoice.vendor.name} has no numeric creditor account.`,
      ),
    );
  }
  return blockers;
}

/** Marker appended to the booking text so the tax code reaches every serializer (DATEV, BMD, RZL). */
const PURCHASE_TAX_CODE_MARKER: Record<PurchaseTaxCode, string> = {
  [PurchaseTaxCode.DOMESTIC]: '',
  [PurchaseTaxCode.INTRA_COMMUNITY]: ' IG',
  [PurchaseTaxCode.REVERSE_CHARGE]: ' RC',
  [PurchaseTaxCode.THIRD_COUNTRY]: ' DL',
};
const PURCHASE_BOOKING_TEXT_MAX_LENGTH = 60;

function purchaseBookingText(
  invoiceNumber: string,
  taxCode: PurchaseTaxCode,
): string {
  const marker = PURCHASE_TAX_CODE_MARKER[taxCode];
  const room = PURCHASE_BOOKING_TEXT_MAX_LENGTH - marker.length;
  const prefixed = `ER ${invoiceNumber}`;
  // The number outranks the prefix: Belegfeld 1 may be shortened (AUT-2900).
  const text = prefixed.length > room ? invoiceNumber : prefixed;
  return text.slice(0, room).concat(marker);
}

/** One credit row per VAT rate, tax code, expense account and car: creditor (Konto) against the expense account; negative sums are debit rows. */
export function buildPurchaseInvoiceRows(
  invoice: ExportPurchaseInvoice,
  documentDate: string,
  rules: AccountingExportAllocationRules,
): AccountingExportBookingRow[] {
  const buckets = new Map<
    string,
    {
      rate: string;
      taxCode: PurchaseTaxCode;
      expenseAccount: string;
      buKey: string | null;
      net: Prisma.Decimal;
      gross: Prisma.Decimal;
      lineId: string;
      rounding: boolean;
    }
  >();
  for (const line of invoice.lines) {
    const rate = line.tax_rate.toFixed(2);
    const target = resolvePurchaseLineTarget(line, rules);
    const key = `${rate}|${line.tax_code}|${target.groupRate}|${target.expenseAccount}|${target.buKey ?? ''}|${line.vehicle_purchase?.id ?? ''}`;
    const bucket = buckets.get(key) ?? {
      rate,
      taxCode: line.tax_code,
      expenseAccount: target.expenseAccount,
      buKey: target.buKey,
      net: new Prisma.Decimal(0),
      gross: new Prisma.Decimal(0),
      lineId: line.id,
      rounding: Boolean(line.is_rounding),
    };
    buckets.set(key, {
      ...bucket,
      net: bucket.net.plus(netOf(line)),
      gross: bucket.gross.plus(line.line_total),
    });
  }
  return [...buckets.values()]
    .sort((left, right) => Number(left.rate) - Number(right.rate))
    .map((bucket) => {
      // A negative sum (return line or counter-entry) is written on the opposite side with a positive amount.
      const reversed = bucket.gross.isNegative();
      const money = (value: Prisma.Decimal): string =>
        (reversed ? value.abs() : value).toFixed(2);
      return {
        documentId: invoice.id,
        documentKind: 'PURCHASE_INVOICE' as const,
        documentNumber: invoice.vendor_invoice_number,
        documentDate,
        lineId: bucket.lineId,
        polarity: reversed ? ('S' as const) : ('H' as const),
        net: money(bucket.net),
        tax: money(bucket.gross.minus(bucket.net)),
        taxRate: bucket.rate,
        taxCode: bucket.taxCode,
        gross: money(bucket.gross),
        debtorAccount: (invoice.vendor.account_number ?? '').trim(),
        revenueAccount: bucket.expenseAccount,
        buKey: bucket.buKey,
        ...(bucket.rounding && rules.roundingSteuercode
          ? { roundingSteuercode: rules.roundingSteuercode }
          : {}),
        bookingText: purchaseBookingText(
          invoice.vendor_invoice_number,
          bucket.taxCode,
        ),
      };
    });
}

function hashedCostType(
  costType: PurchaseCostType | null | undefined,
  hashed: string | null | undefined,
): { costType?: string } {
  const value = hashed === undefined ? costType : hashed;
  return value ? { costType: value } : {};
}

export function buildPurchaseInvoiceCandidate(
  owned: OwnedPurchaseInvoice,
  rules: AccountingExportAllocationRules,
): AccountingExportCandidate {
  const invoice = {
    ...owned.invoice,
    lines: owned.invoice.lines.flatMap(splitComplainedVehicleLine),
  };
  const blockers = collectBlockersForPurchaseInvoice(invoice, rules);
  if (owned.legalEntityId === null) {
    blockers.unshift(
      blocker(
        invoice,
        'MISSING_LEGAL_ENTITY',
        'The bill is not assigned to a legal entity.',
      ),
    );
  }
  const date = invoice.invoice_date.toISOString().slice(0, 10);
  const candidate: AccountingExportCandidate = {
    id: invoice.id,
    kind: 'PURCHASE_INVOICE',
    number: invoice.vendor_invoice_number,
    date,
    siteId: owned.siteId ?? '',
    snapshotHash: computeSnapshotHash({
      id: invoice.id,
      number: invoice.vendor_invoice_number,
      date,
      creditor: invoice.vendor.account_number,
      total: invoice.total_amount.toFixed(2),
      lines: invoice.lines.map(({ hashed_cost_type, ...line }) => ({
        id: line.id,
        net: netOf(line).toFixed(2),
        rate: line.tax_rate.toFixed(2),
        ...(line.export_tax_rate != null
          ? { exportRate: line.export_tax_rate.toFixed(2) }
          : {}),
        // Only when set, so bills without one keep the hash they were exported with.
        ...hashedCostType(line.cost_type, hashed_cost_type),
        ...(line.is_rounding ? { rounding: true } : {}),
        ...(line.vehicle_purchase ? { vehicle: line.vehicle_purchase.id } : {}),
        gross: line.line_total.toFixed(2),
      })),
    }),
    rows:
      blockers.length > 0 ? [] : buildPurchaseInvoiceRows(invoice, date, rules),
    blockers,
    ...(assumesExportTaxRate(invoice, rules)
      ? { exportTaxRateAssumed: true }
      : {}),
    partyName: invoice.vendor.name,
    vendorId: invoice.vendor.id,
    // Incoming bills reduce what the company earns; shown as a credit like credit notes.
    grossTotal: invoice.total_amount.neg().toFixed(2),
  };
  return withPostingDate(candidate, invoice.posting_date);
}

/** The bill as its run booked it: the file names the supplier account, so a missing one does not matter. */
const deliveredBill = (
  owned: OwnedPurchaseInvoice,
  isDelivered: boolean,
): OwnedPurchaseInvoice =>
  isDelivered
    ? {
        ...owned,
        invoice: {
          ...owned.invoice,
          vendor: withReadableAccount(owned.invoice.vendor),
        },
      }
    : owned;

/** AUT-4888: a counter-entry books the rows of its bill on the opposite side, as a document of its own. */
function withReversedBill(
  candidate: AccountingExportCandidate,
  owned: OwnedPurchaseInvoice,
): CounterCandidate {
  const { invoice } = owned;
  const bill = invoice.reverses_invoice;
  if (!bill) return candidate;
  return {
    ...candidate,
    takesBack: {
      kind: 'PURCHASE_INVOICE',
      id: bill.id,
      amountsFrom: 'file',
      original: (rules, isDelivered) =>
        buildPurchaseInvoiceCandidate(
          deliveredBill(
            { ...owned, invoice: { ...bill, posting_date: null } },
            isDelivered,
          ),
          rules,
        ),
      reverse: (original) =>
        withPostingDate(
          {
            ...candidate,
            rows: original.rows.map((row, index) => ({
              ...row,
              documentId: candidate.id,
              documentNumber: invoice.vendor_invoice_number,
              documentDate: candidate.date,
              lineId: candidate.rows[index]?.lineId ?? row.lineId,
              polarity: row.polarity === 'S' ? 'H' : 'S',
              bookingText: purchaseBookingText(
                invoice.vendor_invoice_number,
                (row.taxCode as PurchaseTaxCode | undefined) ??
                  PurchaseTaxCode.DOMESTIC,
              ),
            })),
          },
          invoice.posting_date,
        ),
    },
  };
}

/** Bills of one legal entity, plus bills without a legal entity: those are listed as blocked, never dropped (AUT-2882). */
async function loadEntityPurchaseInvoices(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  dateFrom: Date,
  dateTo: Date,
  selection?: Prisma.PurchaseInvoiceWhereInput,
): Promise<OwnedPurchaseInvoice[]> {
  const owned = await loadOwnedPurchaseInvoices(
    prisma,
    tenantId,
    dateFrom,
    dateTo,
    selection,
  );
  return owned.filter(
    (entry) =>
      entry.legalEntityId === legalEntityId || entry.legalEntityId === null,
  );
}

/** Candidates of one legal entity; profiles without incoming-bill support get them as blocked. */
export async function loadPurchaseInvoiceCandidates(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  dateFrom: Date,
  dateTo: Date,
  rules: AccountingExportAllocationRules,
): Promise<CounterCandidate[]> {
  const owned = await loadEntityPurchaseInvoices(
    prisma,
    tenantId,
    legalEntityId,
    dateFrom,
    dateTo,
  );
  const unlinked = await findBillsWithUnlinkedVehicle(
    prisma,
    tenantId,
    owned.map((entry) => entry.invoice),
  );
  return owned.map((entry) => {
    const candidate = buildPurchaseInvoiceCandidate(entry, rules);
    return unlinked.has(entry.invoice.id)
      ? withUnlinkedVehicle(candidate, entry.invoice)
      : withReversedBill(candidate, entry);
  });
}

/** AUT-4881: never booked silently as an expense; the bill has to name the car. */
function withUnlinkedVehicle(
  candidate: AccountingExportCandidate,
  invoice: ExportPurchaseInvoice,
): AccountingExportCandidate {
  return {
    ...candidate,
    rows: [],
    blockers: [
      ...candidate.blockers,
      blocker(
        invoice,
        'VEHICLE_PURCHASE_NOT_LINKED',
        'The bill belongs to a received vehicle purchase, but no line names the vehicle. Cancel the bill, copy it as a draft and link the line.',
      ),
    ],
  };
}

/** AUT-4672: the counter bookings of cancelled bills that are already in a file. */
export async function loadCancelledPurchaseInvoiceCounters(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  dateFrom: Date,
  dateTo: Date,
  rules: AccountingExportAllocationRules,
  cancelledIds: string[],
): Promise<CounterCandidate[]> {
  if (cancelledIds.length === 0) return [];
  const owned = await loadEntityPurchaseInvoices(
    prisma,
    tenantId,
    legalEntityId,
    dateFrom,
    dateTo,
    { status: PurchaseInvoiceStatus.CANCELLED, id: { in: cancelledIds } },
  );
  return owned.map((entry) =>
    counterBooking(rules, {
      amountsFrom: 'file',
      original: (billRules, isDelivered) =>
        buildPurchaseInvoiceCandidate(
          deliveredBill(entry, isDelivered),
          billRules,
        ),
      reverse: toCounterBooking,
    }),
  );
}

/** Site ids of the entity's incoming bills in the period (export scope check). */
export async function listPurchaseInvoiceSiteIds(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  dateFrom: Date,
  dateTo: Date,
): Promise<string[]> {
  // AUT-4672: a cancelled bill that is already in a file is booked back, so its site counts too.
  const delivered = await loadDeliveredKeys(prisma, tenantId, legalEntityId);
  const load = (selection?: Prisma.PurchaseInvoiceWhereInput) =>
    loadEntityPurchaseInvoices(
      prisma,
      tenantId,
      legalEntityId,
      dateFrom,
      dateTo,
      selection,
    );
  const [open, cancelled] = await Promise.all([
    load(),
    load({
      status: PurchaseInvoiceStatus.CANCELLED,
      id: { in: deliveredIds(delivered, 'PURCHASE_INVOICE') },
    }),
  ]);
  return [...open, ...cancelled].flatMap((entry) =>
    entry.siteId ? [entry.siteId] : [],
  );
}
