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

/** Imports ending on the same day that can precede a statement. */
const PREDECESSOR_CANDIDATES = 5;

function balanceIssues(rows: ImportRow[]): BankImportBalanceIssueDto[] {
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
    const missing = balanceBreak(row, rows);
    if (missing) {
      issues.push({ ...period, kind: 'MISSING_STATEMENT', amount: missing });
    }
    return issues;
  });
}

function toImportDto(
  row: ImportRow,
  previous: ImportRow[],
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
    warnings: toImportWarnings(row.warnings),
    total_entries: row.total_entries,
    booking_from: row.booking_from ? isoDate(row.booking_from) : null,
    booking_to: row.booking_to ? isoDate(row.booking_to) : null,
    opening_balance: row.opening_balance?.toFixed(2) ?? null,
    closing_balance: row.closing_balance?.toFixed(2) ?? null,
    balance_difference: row.balance_difference?.toFixed(2) ?? null,
    balance_break: balanceBreak(row, previous),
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
    const accounts = await this.prisma.bankStatementImport.groupBy({
      by: ['receiving_iban'],
      where: { tenant_id: tenantId },
    });
    const data = await Promise.all(
      accounts.map(
        async ({ receiving_iban }): Promise<BankImportAccountDto> => {
          const [latest, recent] = await Promise.all([
            this.prisma.bankStatementImport.findFirstOrThrow({
              where: { tenant_id: tenantId, receiving_iban },
              orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
              select: IMPORT_SELECT,
            }),
            // Window by booking period, so a late upload of an older statement cannot push newer days out.
            this.prisma.bankStatementImport.findMany({
              where: {
                tenant_id: tenantId,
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
          return {
            legal_entity_id: latest.legal_entity_id,
            receiving_iban,
            last_import: toImportDto(latest, recent),
            booked_until: bookedUntil ? isoDate(bookedUntil) : null,
            gaps: findBookingGaps(covered),
            balance_issues: balanceIssues(recent),
          };
        },
      ),
    );
    data.sort((a, b) => a.receiving_iban.localeCompare(b.receiving_iban));
    return { data };
  }

  /** The statements just before each row, which may be outside the page. */
  private withPredecessors(tenantId: string, rows: ImportRow[]) {
    return Promise.all(
      rows.map(async (row) => ({
        ...row,
        previous:
          row.opening_balance && row.booking_from
            ? await this.prisma.bankStatementImport.findMany({
                where: {
                  tenant_id: tenantId,
                  receiving_iban: row.receiving_iban,
                  id: { not: row.id },
                  booking_to: { lte: row.booking_from },
                  NOT: {
                    booking_from: row.booking_from,
                    booking_to: row.booking_to,
                  },
                },
                orderBy: [{ booking_to: 'desc' }, { createdAt: 'desc' }],
                take: PREDECESSOR_CANDIDATES,
                select: IMPORT_SELECT,
              })
            : [],
      })),
    );
  }

  async listImports(
    query: ListBankStatementImportsQueryDto,
  ): Promise<ListBankStatementImportsResponseDto> {
    assertBankReconciliationRole(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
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
          ...(query.receiving_iban
            ? { receiving_iban: query.receiving_iban }
            : {}),
        },
      },
      {
        findMany: (where, orderBy, take) =>
          this.prisma.bankStatementImport
            .findMany({ where, orderBy, take, select: IMPORT_SELECT })
            .then((rows) => this.withPredecessors(tenantId, rows)),
        mapRow: (row) => toImportDto(row, row.previous),
        readSortValue: (row, prismaField) =>
          row[prismaField as keyof typeof row],
      },
    );
  }
}
