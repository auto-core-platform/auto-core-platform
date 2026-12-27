import type { Page } from '@playwright/test';
import { AutoCorePage } from '../pom/AutoCorePage';
import { ensureDefaultScopeContextHandshake } from './scope-context-handshake';
import { createMockLegalEntity, createMockListResponse } from './mock-factories';

export type MockReadinessDocument = {
  id: string;
  number: string;
  kind?: string;
  date?: string;
  partyName?: string | null;
  vendorId?: string | null;
  grossTotal?: string | null;
  status?: 'EXPORTABLE' | 'BLOCKED';
  /** Blocker of a BLOCKED document; default CANCELLED_DOCUMENT. */
  blockerCode?: string;
  /** Several blockers of a BLOCKED document; wins over `blockerCode`. */
  blockerCodes?: string[];
  /** Link of the document row; default the sales invoice page. */
  href?: string;
};

export type MockReadinessOptions = {
  /** Every document of the period, before search and paging. */
  documents: MockReadinessDocument[];
  summary?: Record<string, unknown>;
  /** Called with the query of every readiness request. */
  onRequest?: (params: URLSearchParams) => void;
  /** Serves the documents filtered/sorted/paged like the API; default true. */
  applyQuery?: boolean;
  /** Only serves documents inside the requested dateFrom/dateTo like the API; default false. */
  filterByPeriod?: boolean;
  /** Signs in as this role (default: keep the harness default session) and sets the UI language. */
  session?: { role: string; locale?: string };
  /** Legal entity served by `/api/legal-entities`; default `le-1` "Werkstatt GmbH". */
  entity?: ReturnType<typeof createMockLegalEntity>;
  /** Fields merged over the generated readiness response (export profile, blockers, ...). */
  response?: Record<string, unknown>;
  /** Drafts in the requested range (AUT-2894); default none. */
  drafts?: { purchaseInvoices: number; creditNotes: number };
  /** Rows of "not in the booking file" and the single items of every row (AUT-4527); default nothing missing. */
  notExported?: { rows: Record<string, unknown>[]; items: Record<string, unknown>[]; controlSums?: Record<string, unknown>[] };
};

async function mockSession(page: Page, { role, locale = 'de' }: { role: string; locale?: string }) {
  await page.addInitScript(
    ({ activeRole, lang }) => {
      window.localStorage.setItem('e2e-active-role', activeRole);
      window.localStorage.setItem('acp:ui-language', lang);
    },
    { activeRole: role, lang: locale },
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        userId: 'user-acct',
        email: 'acct@example.com',
        tenantId: 'tenant-1',
        activeRole: role,
        activeSiteId: 'site-1',
        defaultLocale: locale,
        preferredLocale: locale,
        customFieldsEnabled: false,
        memberships: [{ tenantId: 'tenant-1', tenantName: 'Test', role }],
      }),
    }),
  );
  await ensureDefaultScopeContextHandshake(page);
}

function toBlockers(doc: MockReadinessDocument, status: string) {
  if (status !== 'BLOCKED') return [];
  return (doc.blockerCodes ?? [doc.blockerCode ?? 'CANCELLED_DOCUMENT']).map((code) => ({ code, message: 'x' }));
}

function toRow(doc: MockReadinessDocument) {
  const status = doc.status ?? 'EXPORTABLE';
  return {
    id: doc.id,
    number: doc.number,
    kind: doc.kind ?? 'INVOICE',
    date: doc.date ?? '2026-11-10',
    site: null,
    partyName: doc.partyName ?? null,
    vendorId: doc.vendorId ?? null,
    grossTotal: doc.grossTotal ?? null,
    status,
    blockers: toBlockers(doc, status),
    href: doc.href ?? `/sales/invoices/${doc.id}`,
  };
}

/** Counts and gross sums of the given rows, like the API's summary of the requested period. */
function summaryOf(rows: ReturnType<typeof toRow>[]) {
  const sum = (status: string) =>
    rows.filter((row) => row.status === status).reduce((total, row) => total + Number(row.grossTotal ?? 0), 0).toFixed(2);
  const blocked = rows.filter((row) => row.status === 'BLOCKED').length;
  return {
    documentCount: rows.length,
    exportableCount: rows.length - blocked,
    blockedCount: blocked,
    exportableGross: sum('EXPORTABLE'),
    blockedGross: sum('BLOCKED'),
    documentKinds: [],
    reasons: [],
  };
}

function isInPeriod(date: string, params: URLSearchParams) {
  return date >= (params.get('dateFrom') ?? '') && date <= (params.get('dateTo') ?? '');
}

function applyQuery(rows: ReturnType<typeof toRow>[], params: URLSearchParams) {
  const term = (params.get('search') ?? '').toLowerCase();
  const direction = params.get('sortDirection') === 'desc' ? -1 : 1;
  const status = params.get('status');
  const filtered = rows.filter(
    (row) => (!status || row.status === status) && (!term || `${row.partyName ?? ''} ${row.number}`.toLowerCase().includes(term)),
  );
  // Like the API: blocked first by default, each group in the given (date) order.
  if ((params.get('sortField') ?? 'status') === 'status') {
    return [...filtered].sort((a, b) => a.status.localeCompare(b.status) * direction);
  }
  if (params.get('sortField') !== 'gross') return filtered;
  return [...filtered].sort((a, b) => (Number(a.grossTotal ?? 0) - Number(b.grossTotal ?? 0)) * direction);
}

/** Mocks the readiness page's API calls (legal entity, readiness list, sites, saved views, settings). */
export async function mockAccountingExportReadiness(page: Page, options: MockReadinessOptions) {
  if (options.session) await mockSession(page, options.session);
  const entity = options.entity ?? createMockLegalEntity({ id: 'le-1', name: 'Werkstatt GmbH' });
  await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([entity]) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/accounting-export-readiness'), (route) => {
    const url = new URL(route.request().url());
    options.onRequest?.(url.searchParams);
    // Built per request, so a spec may change a document (e.g. after a save).
    const rows = options.documents.map(toRow);
    const limit = Number(url.searchParams.get('limit') ?? 25);
    const current = Number(url.searchParams.get('page') ?? 1);
    const inPeriod = options.filterByPeriod ? rows.filter((row) => isInPeriod(row.date, url.searchParams)) : rows;
    const matching = options.applyQuery === false ? inPeriod : applyQuery(inPeriod, url.searchParams);
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        legalEntityId: entity.id,
        dateFrom: url.searchParams.get('dateFrom'),
        dateTo: url.searchParams.get('dateTo'),
        periodClosed: true,
        lockDate: null,
        exportProfile: { configured: true, canGenerate: true, gaps: [], supplyPeriodOff: false },
        summary: { ...summaryOf(inPeriod), ...options.summary },
        tenantWideBlockers: [],
        data: matching.slice((current - 1) * limit, current * limit),
        meta: { total: matching.length, page: current, limit, pageCount: Math.max(1, Math.ceil(matching.length / limit)) },
        ...options.response,
      }),
    });
  });
  for (const [path, body] of [
    ['/api/finance/accounting-export-readiness/drafts', JSON.stringify(options.drafts ?? { purchaseInvoices: 0, creditNotes: 0 })],
    ['/api/finance/accounting-export-not-exported', JSON.stringify(options.notExported?.rows ?? [])],
    ['/api/finance/accounting-export-not-exported/control-sums', JSON.stringify(options.notExported?.controlSums ?? [])],
    ['/api/finance/accounting-export-not-exported/items', JSON.stringify(options.notExported?.items ?? [])],
    ['/api/me/sites', '[]'],
    ['/api/saved-views', JSON.stringify({ data: [] })],
    ['/api/finance/settings', JSON.stringify(createMockListResponse([]))],
  ] as const) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body }),
    );
  }
}
