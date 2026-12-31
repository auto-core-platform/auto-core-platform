import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  GLOBAL_LIST_LIMIT_MAX,
  LIST_CURSOR_ENDPOINT,
  fetchKeysetListPage,
} from '../common/list-cursor/index.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertBankReconciliationRole } from './bank-access.js';
import { loadBankAccess } from './bank-matching.query.js';
import {
  BANK_USER_NAME_SELECT,
  userDisplayName,
} from './bank-user-display-name.js';
import { toImportWarnings } from './bank-import-screening.js';
import { balanceBreak } from './bank-statement-balances.js';
import { findBookingGaps, type BookingPeriod } from './bank-import-gaps.js';
import type {
  BankImportAccountDto,
  BankImportAccountsResponseDto,
  BankImportBalanceIssueDto,
  BankStatementImportItemDto,
  ListBankStatementImportsQueryDto,
  ListBankStatementImportsResponseDto,
} from './bank-reconciliation.dto.js';

const DEFAULT_LIST_LIMIT = 50;
/** Imports with the latest booking period per account that the header looks at for booked-until and gaps. */
const GAP_WINDOW_IMPORTS = 12;

type ImportRow = {
  id: string;
  legal_entity_id: string;
  receiving_iban: string;
  file_name: string;
  statement_id: string | null;
  imported_count: number;
  duplicate_count: number;
  skipped_zero_count: number;
  rejected_future_count: number;
  skipped_pending_count: number;
  warnings: unknown;
  total_entries: number;
  createdAt: Date;
  booking_from: Date | null;
  booking_to: Date | null;
  opening_balance: Prisma.Decimal | null;
  closing_balance: Prisma.Decimal | null;
  balance_difference: Prisma.Decimal | null;
  uploaded_by_user: {
    firstName: string | null;
    lastName: string | null;
    email: string;
  } | null;
};

const IMPORT_SELECT = {
  id: true,
  legal_entity_id: true,
  receiving_iban: true,
  file_name: true,
  statement_id: true,
  imported_count: true,
  duplicate_count: true,
  skipped_zero_count: true,
  rejected_future_count: true,
  skipped_pending_count: true,
  warnings: true,
  total_entries: true,
  createdAt: true,
  booking_from: true,
  booking_to: true,
  opening_balance: true,
  closing_balance: true,
  balance_difference: true,
  uploaded_by_user: { select: BANK_USER_NAME_SELECT },
} as const;

function isoDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

const PERIOD_SELECT = {
  id: true,
  receiving_iban: true,
  booking_from: true,
  booking_to: true,
  opening_balance: true,
  closing_balance: true,
} as const;

function balanceIssues(
  rows: ImportRow[],
  breaks: Map<string, string | null>,
): BankImportBalanceIssueDto[] {
  return rows.flatMap((row) => {
    const period = {
      import_id: row.id,
      booking_from: row.booking_from ? isoDate(row.booking_from) : null,
      booking_to: row.booking_to ? isoDate(row.booking_to) : null,
    };
    const issues: BankImportBalanceIssueDto[] = [];
    if (row.balance_difference && !row.balance_difference.isZero()) {
      const amount = row.balance_difference.toFixed(2);
      issues.push({ ...period, kind: 'DIFFERENCE', amount });
    }
    const missing = breaks.get(row.id);
    if (missing) {
      issues.push({ ...period, kind: 'MISSING_STATEMENT', amount: missing });
    }
    return issues;
  });
}

function toImportDto(
  row: ImportRow,
  missing: string | null,
): BankStatementImportItemDto {
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    receiving_iban: row.receiving_iban,
    file_name: row.file_name,
    statement_id: row.statement_id,
    uploaded_by: userDisplayName(row.uploaded_by_user),
    imported_count: row.imported_count,
    duplicate_count: row.duplicate_count,
    skipped_zero_count: row.skipped_zero_count,
    rejected_future_count: row.rejected_future_count,
    skipped_pending_count: row.skipped_pending_count,
    warnings: toImportWarnings(row.warnings),
    total_entries: row.total_entries,
    booking_from: row.booking_from ? isoDate(row.booking_from) : null,
    booking_to: row.booking_to ? isoDate(row.booking_to) : null,
    opening_balance: row.opening_balance?.toFixed(2) ?? null,
    closing_balance: row.closing_balance?.toFixed(2) ?? null,
    balance_difference: row.balance_difference?.toFixed(2) ?? null,
    balance_break: missing,
    createdAt: row.createdAt.toISOString(),
  };
}

@Injectable()
export class BankImportHistoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async listAccounts(): Promise<BankImportAccountsResponseDto> {
    assertBankReconciliationRole(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const access = await loadBankAccess(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const accounts = await this.prisma.bankStatementImport.groupBy({
      by: ['receiving_iban'],
      where: {
        tenant_id: tenantId,
        legal_entity_id: { in: access.legalEntityIds },
      },
    });
    const data = await Promise.all(
      accounts.map(
        async ({ receiving_iban }): Promise<BankImportAccountDto> => {
          const [latest, recent] = await Promise.all([
            this.prisma.bankStatementImport.findFirstOrThrow({
              where: {
                tenant_id: tenantId,
                legal_entity_id: { in: access.legalEntityIds },
                receiving_iban,
              },
              orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
              select: IMPORT_SELECT,
            }),
            // Window by booking period, so a late upload of an older statement cannot push newer days out.
            this.prisma.bankStatementImport.findMany({
              where: {
                tenant_id: tenantId,
                legal_entity_id: { in: access.legalEntityIds },
                receiving_iban,
                booking_to: { not: null },
              },
              orderBy: [{ booking_to: 'desc' }, { id: 'desc' }],
              take: GAP_WINDOW_IMPORTS,
              select: IMPORT_SELECT,
            }),
          ]);
          const covered: BookingPeriod[] = [];
          let bookedUntil: Date | null = null;
          for (const row of recent) {
            if (!row.booking_from || !row.booking_to) continue;
            covered.push({
              from: isoDate(row.booking_from),
              to: isoDate(row.booking_to),
            });
            if (!bookedUntil || row.booking_to > bookedUntil) {
              bookedUntil = row.booking_to;
            }
          }
          const breaks = await this.balanceBreaks(
            tenantId,
            access.legalEntityIds,
            [latest, ...recent],
          );
          return {
            legal_entity_id: latest.legal_entity_id,
            receiving_iban,
            last_import: toImportDto(latest, breaks.get(latest.id) ?? null),
            booked_until: bookedUntil ? isoDate(bookedUntil) : null,
            gaps: findBookingGaps(covered),
            balance_issues: balanceIssues(recent, breaks),
          };
        },
      ),
    );
    data.sort((a, b) => a.receiving_iban.localeCompare(b.receiving_iban));
    return { data };
  }

  /**
   * Missing-statement amount per row, for header and history alike. Two queries
   * whatever the number of rows: per account the latest end before the earliest
   * row (also outside the page), then the periods from there up to the latest row.
   */
  private async balanceBreaks(
    tenantId: string,
    legalEntityIds: readonly string[],
    rows: ImportRow[],
  ): Promise<Map<string, string | null>> {
    const spans = new Map<string, { first: Date; last: Date }>();
    for (const row of rows) {
      const from = row.booking_from;
      if (!from || !row.opening_balance) continue;
      const span = spans.get(row.receiving_iban);
      spans.set(row.receiving_iban, {
        first: span && span.first < from ? span.first : from,
        last: span && span.last > from ? span.last : from,
      });
    }
    if (spans.size === 0) return new Map();
    const floors = await this.prisma.bankStatementImport.groupBy({
      by: ['receiving_iban'],
      where: {
        tenant_id: tenantId,
        legal_entity_id: { in: [...legalEntityIds] },
        OR: [...spans].map(([receiving_iban, { first }]) => ({
          receiving_iban,
          booking_to: { lt: first },
        })),
      },
      _max: { booking_to: true },
    });
    const floorByIban = new Map(
      floors.map((f) => [f.receiving_iban, f._max.booking_to]),
    );
    const periods = await this.prisma.bankStatementImport.findMany({
      where: {
        tenant_id: tenantId,
        legal_entity_id: { in: [...legalEntityIds] },
        OR: [...spans].map(([receiving_iban, { first, last }]) => ({
          receiving_iban,
          booking_to: { gte: floorByIban.get(receiving_iban) ?? first },
          booking_from: { lte: last },
        })),
      },
      orderBy: [{ booking_to: 'desc' }, { createdAt: 'desc' }],
      select: PERIOD_SELECT,
    });
    return new Map(
      rows.map((row) => [
        row.id,
        balanceBreak(
          row,
          periods.filter((p) => p.receiving_iban === row.receiving_iban),
        ),
      ]),
    );
  }

  async listImports(
    query: ListBankStatementImportsQueryDto,
  ): Promise<ListBankStatementImportsResponseDto> {
    assertBankReconciliationRole(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const access = await loadBankAccess(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const siteId = (await this.siteContext.findSiteId()) ?? '';
    const limit = Math.min(
      Math.max(query.limit ?? DEFAULT_LIST_LIMIT, 1),
      GLOBAL_LIST_LIMIT_MAX,
    );
    return fetchKeysetListPage(
      {
        endpoint: LIST_CURSOR_ENDPOINT.bankStatementImports,
        tenantId,
        siteId,
        filterHashInput: { receiving_iban: query.receiving_iban ?? null },
        sortField: 'createdAt',
        sortDirection: 'desc',
        sortConfig: {
          prismaField: 'createdAt',
          valueKind: 'date',
          nullable: false,
        },
        cursor: query.cursor,
        limit,
        baseWhere: {
          tenant_id: tenantId,
          legal_entity_id: { in: access.legalEntityIds },
          ...(query.receiving_iban
            ? { receiving_iban: query.receiving_iban }
            : {}),
        },
      },
      {
        findMany: (where, orderBy, take) =>
          this.prisma.bankStatementImport
            .findMany({ where, orderBy, take, select: IMPORT_SELECT })
            .then(async (rows) => {
              const breaks = await this.balanceBreaks(
                tenantId,
                access.legalEntityIds,
                rows,
              );
              return rows.map((row) => ({
                ...row,
                missing: breaks.get(row.id) ?? null,
              }));
            }),
        mapRow: (row) => toImportDto(row, row.missing),
        readSortValue: (row, prismaField) =>
          row[prismaField as keyof typeof row],
      },
    );
  }
}
