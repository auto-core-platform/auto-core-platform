import type { AccountingExportSite } from './accounting-export-scope.js';
import {
  ACCOUNTING_EXPORT_BLOCKER_CODES,
  ACCOUNTING_EXPORT_DOCUMENT_KINDS,
} from './accounting-export-codes.js';
import { manifestKey } from './accounting-export-manifest.js';
import type { ExportedDocument } from './accounting-export-exported-documents.js';
import type {
  AccountingExportBlockedLine,
  AccountingExportBlocker,
  AccountingExportBlockerCode,
  AccountingExportCandidate,
  AccountingExportDocumentKind,
} from './accounting-export.types.js';
import { isCustomerMoneyKind } from './accounting-export.types.js';

export const ACCOUNTING_EXPORT_READINESS_SORT_FIELDS = [
  'number',
  'kind',
  'date',
  'site',
  'status',
  'party',
  'gross',
] as const;

export type AccountingExportReadinessSortField =
  (typeof ACCOUNTING_EXPORT_READINESS_SORT_FIELDS)[number];

export type AccountingExportReadinessSortDirection = 'asc' | 'desc';

export const ACCOUNTING_EXPORT_READINESS_STATUSES = [
  'EXPORTABLE',
  'BLOCKED',
] as const;

export type AccountingExportReadinessStatus =
  (typeof ACCOUNTING_EXPORT_READINESS_STATUSES)[number];

export const ACCOUNTING_EXPORT_STATUS_FILTERS = [
  'EXPORTED',
  'NOT_EXPORTED',
] as const;

export type AccountingExportStatusFilter =
  (typeof ACCOUNTING_EXPORT_STATUS_FILTERS)[number];

export type AccountingExportReadinessBlocker = {
  code: AccountingExportBlockerCode;
  message: string;
  /** Lines without a frozen account, when that is (one of) the causes. */
  lines?: AccountingExportBlockedLine[];
};

export type AccountingExportReadinessDocument = {
  id: string;
  kind: AccountingExportDocumentKind;
  number: string | null;
  date: string;
  site: { id: string; code: string; name: string } | null;
  partyName: string | null;
  vendorId: string | null;
  grossTotal: string | null;
  status: AccountingExportReadinessStatus;
  blockers: AccountingExportReadinessBlocker[];
  href: string;
  // Time of the latest export run that wrote this document; null if none did.
  exportedAt: string | null;
  changedSinceExport: boolean;
};

export type AccountingExportReadinessFilters = {
  status?: AccountingExportReadinessStatus;
  reason?: AccountingExportBlockerCode;
  documentKind?: AccountingExportDocumentKind;
  search?: string;
  exportStatus?: AccountingExportStatusFilter;
};

export type AccountingExportReadinessSummary = {
  documentCount: number;
  exportableCount: number;
  blockedCount: number;
  // Signed gross sums from the frozen snapshots; documents without one add 0.
  exportableGross: string;
  blockedGross: string;
  documentKinds: {
    kind: AccountingExportDocumentKind;
    documentCount: number;
    exportableCount: number;
    blockedCount: number;
  }[];
  reasons: { code: AccountingExportBlockerCode; documentCount: number }[];
};

const DOCUMENT_PAGE_PATH: Record<AccountingExportDocumentKind, string> = {
  INVOICE: '/sales/invoices/:id',
  CREDIT_NOTE: '/finance/credit-notes/:id',
  CREDIT_NOTE_REVERSAL: '/finance/credit-notes/:id',
  STOCK_ADJUSTMENT: '/inventory/:itemId/ledger?movement=:id',
  PURCHASE_INVOICE: '/purchase-bills/:id',
  // Supplier credit notes have no page of their own; they are listed under payables.
  VENDOR_CREDIT_NOTE: '/finance/payables',
  WRITE_OFF: '/sales/invoices/:id',
  // Payables are listed on the payables page, under the vehicle purchase type.
  VEHICLE_PURCHASE: '/finance/payables?type=vehicle',
  VEHICLE_PURCHASE_OFFSET: '/finance/payables?type=vehicle',
  VEHICLE_TRADE_IN_CORRECTION: '/vehicle-stock/sales/:itemId',
  VEHICLE_TRADE_IN_RETURN: '/vehicle-stock/sales/:itemId',
  VEHICLE_PREPARATION_COST: '/vehicle-stock/:itemId',
  VEHICLE_COST_OF_SALE: '/vehicle-stock/sales/:itemId',
  // Payments have no page of their own: the link opens the invoice they settle.
  CUSTOMER_PAYMENT: '/sales/invoices/:id',
  CUSTOMER_REFUND: '/sales/invoices/:id',
  CUSTOMER_OFFSET: '/sales/invoices/:id',
};

export function accountingExportDocumentHref(
  kind: AccountingExportDocumentKind,
  id: string,
  inventoryItemId?: string,
): string {
  if (kind === 'STOCK_ADJUSTMENT' && !inventoryItemId) {
    return '/inventory';
  }
  return DOCUMENT_PAGE_PATH[kind]
    .replace(':itemId', encodeURIComponent(inventoryItemId ?? ''))
    .replace(':id', encodeURIComponent(id.replace(/:reversal$/, '')));
}

export type AccountingExportReadinessInput = {
  // The loader returns candidates already sorted by date, kind, number and id.
  // Documents with equal sort values keep that order; the default sort is by
  // status, so blocked documents come first.
  candidates: AccountingExportCandidate[];
  ownershipBlockers: AccountingExportBlocker[];
  // Set when the export profile belongs to another country than the legal entity.
  profileCountryMismatch?: AccountingExportBlocker | null;
  sites: AccountingExportSite[];
  exportedDocuments?: ReadonlyMap<string, ExportedDocument>;
  filters: AccountingExportReadinessFilters;
  sortField?: AccountingExportReadinessSortField;
  sortDirection?: AccountingExportReadinessSortDirection;
  page: number;
  limit: number;
  hrefFor: (
    kind: AccountingExportDocumentKind,
    id: string,
    inventoryItemId?: string,
  ) => string;
};

export type AccountingExportReadinessView = {
  summary: AccountingExportReadinessSummary;
  tenantWideBlockers: AccountingExportBlocker[];
  data: AccountingExportReadinessDocument[];
  meta: { total: number; page: number; limit: number; pageCount: number };
};

const KIND_SEARCH_LABEL: Record<AccountingExportDocumentKind, string> = {
  INVOICE: 'invoice',
  CREDIT_NOTE: 'credit note',
  CREDIT_NOTE_REVERSAL: 'credit note reversal',
  STOCK_ADJUSTMENT: 'stock adjustment',
  PURCHASE_INVOICE: 'purchase invoice',
  VENDOR_CREDIT_NOTE: 'supplier credit note',
  WRITE_OFF: 'write-off',
  VEHICLE_PURCHASE: 'vehicle purchase',
  VEHICLE_PURCHASE_OFFSET: 'vehicle purchase offset',
  VEHICLE_TRADE_IN_CORRECTION: 'trade-in value correction',
  VEHICLE_TRADE_IN_RETURN: 'trade-in return',
  VEHICLE_PREPARATION_COST: 'vehicle preparation cost',
  VEHICLE_COST_OF_SALE: 'vehicle cost of sale',
  CUSTOMER_PAYMENT: 'customer payment',
  CUSTOMER_REFUND: 'customer refund',
  CUSTOMER_OFFSET: 'customer offset',
};

// The Date column shows the day as "05 Mar 2026", so search matches that text too.
// Same options as the page; UTC keeps the day the same in every time zone.
const DATE_SEARCH_LABEL = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

const SORT_VALUE: Record<
  AccountingExportReadinessSortField,
  (document: AccountingExportReadinessDocument) => string | number
> = {
  party: (document) => (document.partyName ?? '').toLowerCase(),
  gross: (document) => grossCents(document.grossTotal),
  number: (document) => document.number ?? '',
  kind: (document) => document.kind,
  date: (document) => document.date,
  site: (document) => document.site?.code ?? '',
  status: (document) => document.status,
};

export function buildAccountingExportReadiness(
  input: AccountingExportReadinessInput,
): AccountingExportReadinessView {
  const sitesById = new Map(input.sites.map((site) => [site.id, site]));
  const mismatch = input.profileCountryMismatch ?? null;
  const documents = input.candidates.map((candidate) =>
    toReadinessDocument(
      mismatch ? foldCountryBlockers(candidate, mismatch) : candidate,
      sitesById,
      input.hrefFor,
      input.exportedDocuments?.get(manifestKey(candidate)),
    ),
  );
  const filtered = sortDocuments(
    documents.filter((document) => matchesFilters(document, input.filters)),
    input.sortField,
    input.sortDirection,
  );
  const start = (input.page - 1) * input.limit;

  return {
    summary: summarize(documents),
    // Ownership notices are shown as the loader returns them, as export preview
    // shows them. A site-less document of this legal entity is redacted, so its
    // notice names no document and can repeat its row; that matches preview.
    tenantWideBlockers: mismatch
      ? [mismatch, ...input.ownershipBlockers]
      : input.ownershipBlockers,
    data: filtered.slice(start, start + input.limit),
    meta: {
      total: filtered.length,
      page: input.page,
      limit: input.limit,
      pageCount: Math.max(1, Math.ceil(filtered.length / input.limit)),
    },
  };
}

// With a profile of the wrong country every document fails the country rule.
// That is one configuration problem, so the per-document country blocker is
// replaced by a marker that names the profile as the cause. A document whose
// allocation country is neither DE nor AT stays blocked after the profile is
// fixed; the real cause shows then.
function foldCountryBlockers(
  candidate: AccountingExportCandidate,
  mismatch: AccountingExportBlocker,
): AccountingExportCandidate {
  if (
    !candidate.blockers.some(
      (blocker) => blocker.code === 'UNSUPPORTED_EXPORT_COUNTRY',
    )
  ) {
    return candidate;
  }
  return {
    ...candidate,
    blockers: candidate.blockers.map((blocker) =>
      blocker.code === 'UNSUPPORTED_EXPORT_COUNTRY'
        ? { ...blocker, code: mismatch.code, message: mismatch.message }
        : blocker,
    ),
  };
}

function toReadinessDocument(
  candidate: AccountingExportCandidate,
  sitesById: Map<string, AccountingExportSite>,
  hrefFor: AccountingExportReadinessInput['hrefFor'],
  exported: ExportedDocument | undefined,
): AccountingExportReadinessDocument {
  const blockers = uniqueBlockersByCode(candidate.blockers);
  const site = candidate.siteId ? sitesById.get(candidate.siteId) : undefined;

  return {
    id: candidate.id,
    kind: candidate.kind,
    number: candidate.number,
    date: candidate.date,
    site: site ? { id: site.id, code: site.code, name: site.name } : null,
    partyName: candidate.partyName ?? null,
    vendorId: candidate.vendorId ?? null,
    grossTotal: candidate.grossTotal ?? null,
    status: blockers.length > 0 ? 'BLOCKED' : 'EXPORTABLE',
    blockers,
    // A write-off has no page of its own: the link opens its invoice.
    href: hrefFor(
      candidate.kind,
      candidate.invoiceId ?? candidate.id,
      candidate.inventoryItemId ?? candidate.linkedId,
    ),
    ...exportState(candidate, exported),
  };
}

function exportState(
  candidate: AccountingExportCandidate,
  exported: ExportedDocument | undefined,
) {
  return {
    exportedAt: exported?.exportedAt ?? null,
    changedSinceExport: Boolean(
      exported?.snapshotHash &&
      exported.snapshotHash !== candidate.snapshotHash,
    ),
  };
}

function matchesExportStatus(
  document: AccountingExportReadinessDocument,
  status: AccountingExportStatusFilter | undefined,
): boolean {
  return !status || (status === 'EXPORTED') === (document.exportedAt !== null);
}

function uniqueBlockersByCode(
  blockers: AccountingExportBlocker[],
): AccountingExportReadinessBlocker[] {
  const byCode = new Map<
    AccountingExportBlockerCode,
    AccountingExportReadinessBlocker
  >();
  for (const { code, message, line } of blockers) {
    const entry = byCode.get(code) ?? { code, message };
    byCode.set(
      code,
      line ? { ...entry, lines: [...(entry.lines ?? []), line] } : entry,
    );
  }
  return [...byCode.values()];
}

function matchesFilters(
  document: AccountingExportReadinessDocument,
  filters: AccountingExportReadinessFilters,
): boolean {
  if (filters.status && document.status !== filters.status) {
    return false;
  }
  if (filters.documentKind && document.kind !== filters.documentKind) {
    return false;
  }
  if (!matchesExportStatus(document, filters.exportStatus)) {
    return false;
  }
  if (
    filters.reason &&
    !document.blockers.some((blocker) => blocker.code === filters.reason)
  ) {
    return false;
  }

  // Reasons are narrowed with the reason filter, not with the search term.
  const term = filters.search?.trim().toLowerCase();
  if (!term) {
    return true;
  }

  return matchesSearchTerm(document, term);
}

function matchesSearchTerm(
  document: AccountingExportReadinessDocument,
  term: string,
): boolean {
  return (
    [
      document.number ?? '',
      document.kind,
      KIND_SEARCH_LABEL[document.kind],
      document.status,
      document.date,
      DATE_SEARCH_LABEL.format(new Date(document.date)),
      document.site?.code ?? '',
      document.site?.name ?? '',
      document.partyName ?? '',
      ...amountSearchValues(document.grossTotal),
    ].some((value) => value.toLowerCase().includes(term)) ||
    matchesNormalizedNumber(document.number, term)
  );
}

// A number typed with spaces finds the hyphenated number: separators are ignored, the identifier
// itself still has to match exactly (no typo tolerance).
function normalizeIdentifier(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

function matchesNormalizedNumber(number: string | null, term: string): boolean {
  const normalizedTerm = normalizeIdentifier(term);
  return (
    normalizedTerm.length > 0 &&
    normalizeIdentifier(number ?? '').includes(normalizedTerm)
  );
}

const AMOUNT_SEARCH_FORMAT = new Intl.NumberFormat('de-DE', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

// Matches "18900.00", "18900" and the German "18.900,00" spelling.
function amountSearchValues(gross: string | null): string[] {
  if (gross === null) {
    return [];
  }
  const absolute = gross.replace(/^-/, '');
  return [absolute, AMOUNT_SEARCH_FORMAT.format(Number(absolute))];
}

function grossCents(gross: string | null): number {
  return gross === null ? 0 : Math.round(Number(gross) * 100);
}

function sumGross(documents: AccountingExportReadinessDocument[]): string {
  // Payments move money; adding them to the documents would count a sale twice.
  const cents = documents.reduce(
    (total, document) =>
      isCustomerMoneyKind(document.kind)
        ? total
        : total + grossCents(document.grossTotal),
    0,
  );
  return (cents / 100).toFixed(2);
}

function sortDocuments(
  documents: AccountingExportReadinessDocument[],
  sortField: AccountingExportReadinessSortField = 'status',
  sortDirection: AccountingExportReadinessSortDirection = 'asc',
): AccountingExportReadinessDocument[] {
  const value = SORT_VALUE[sortField];
  const direction = sortDirection === 'desc' ? -1 : 1;
  // Array.prototype.sort is stable, so documents with equal values keep the
  // loader order.
  return [...documents].sort(
    (left, right) => compareValues(value(left), value(right)) * direction,
  );
}

function summarize(
  documents: AccountingExportReadinessDocument[],
): AccountingExportReadinessSummary {
  const blockedCount = documents.filter(
    (document) => document.status === 'BLOCKED',
  ).length;

  return {
    documentCount: documents.length,
    exportableCount: documents.length - blockedCount,
    blockedCount,
    exportableGross: sumGross(
      documents.filter((document) => document.status === 'EXPORTABLE'),
    ),
    blockedGross: sumGross(
      documents.filter((document) => document.status === 'BLOCKED'),
    ),
    documentKinds: ACCOUNTING_EXPORT_DOCUMENT_KINDS.map((kind) => {
      const ofKind = documents.filter((document) => document.kind === kind);
      const blocked = ofKind.filter(
        (document) => document.status === 'BLOCKED',
      ).length;
      return {
        kind,
        documentCount: ofKind.length,
        exportableCount: ofKind.length - blocked,
        blockedCount: blocked,
      };
    }),
    reasons: ACCOUNTING_EXPORT_BLOCKER_CODES.map((code) => ({
      code,
      documentCount: documents.filter((document) =>
        document.blockers.some((blocker) => blocker.code === code),
      ).length,
    }))
      .filter((reason) => reason.documentCount > 0)
      .sort(
        (left, right) =>
          right.documentCount - left.documentCount ||
          compareStrings(left.code, right.code),
      ),
  };
}

function compareValues(left: string | number, right: string | number): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

function compareStrings(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}
