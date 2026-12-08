import { Injectable } from '@nestjs/common';
import {
  GLOBAL_LIST_LIMIT_MAX,
  LIST_CURSOR_ENDPOINT,
  fetchKeysetListPage,
} from '../common/list-cursor/index.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertTenantAdmin } from '../site/site.authorization.js';
import { findBookingGaps, type BookingPeriod } from './bank-import-gaps.js';
import type {
  BankImportAccountDto,
  BankImportAccountsResponseDto,
  BankStatementImportItemDto,
  ListBankStatementImportsQueryDto,
  ListBankStatementImportsResponseDto,
} from './bank-reconciliation.dto.js';

const DEFAULT_LIST_LIMIT = 50;

type ImportRow = {
  id: string;
  legal_entity_id: string;
  receiving_iban: string;
  file_name: string;
  statement_id: string | null;
  imported_count: number;
  duplicate_count: number;
  total_entries: number;
  createdAt: Date;
  uploaded_by_user: {
    firstName: string | null;
    lastName: string | null;
    email: string;
  } | null;
};

type Period = { from: Date; to: Date };

const IMPORT_SELECT = {
  id: true,
  legal_entity_id: true,
  receiving_iban: true,
  file_name: true,
  statement_id: true,
  imported_count: true,
  duplicate_count: true,
  total_entries: true,
  createdAt: true,
  uploaded_by_user: {
    select: { firstName: true, lastName: true, email: true },
  },
} as const;

function isoDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function uploaderName(row: ImportRow): string | null {
  const user = row.uploaded_by_user;
  if (!user) return null;
  const name = [user.firstName, user.lastName].filter(Boolean).join(' ');
  return name || user.email;
}

function toImportDto(
  row: ImportRow,
  period: Period | undefined,
): BankStatementImportItemDto {
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    receiving_iban: row.receiving_iban,
    file_name: row.file_name,
    statement_id: row.statement_id,
    uploaded_by: uploaderName(row),
    imported_count: row.imported_count,
    duplicate_count: row.duplicate_count,
    total_entries: row.total_entries,
    booking_from: period ? isoDate(period.from) : null,
    booking_to: period ? isoDate(period.to) : null,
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

  private async loadPeriods(
    tenantId: string,
    importIds?: string[],
  ): Promise<Map<string, Period>> {
    const groups = await this.prisma.bankTransaction.groupBy({
      by: ['import_id'],
      where: {
        tenant_id: tenantId,
        ...(importIds ? { import_id: { in: importIds } } : {}),
      },
      _min: { booking_date: true },
      _max: { booking_date: true },
    });
    const periods = new Map<string, Period>();
    for (const group of groups) {
      const from = group._min.booking_date;
      const to = group._max.booking_date;
      if (from && to) periods.set(group.import_id, { from, to });
    }
    return periods;
  }

  async listAccounts(): Promise<BankImportAccountsResponseDto> {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const imports = await this.prisma.bankStatementImport.findMany({
      where: { tenant_id: tenantId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: IMPORT_SELECT,
    });
    const periods = await this.loadPeriods(tenantId);

    const byIban = new Map<string, ImportRow[]>();
    for (const row of imports) {
      const list = byIban.get(row.receiving_iban) ?? [];
      list.push(row);
      byIban.set(row.receiving_iban, list);
    }

    const data: BankImportAccountDto[] = [];
    for (const [iban, rows] of byIban) {
      const covered: BookingPeriod[] = [];
      let bookedUntil: Date | null = null;
      for (const row of rows) {
        const period = periods.get(row.id);
        if (!period) continue;
        covered.push({ from: isoDate(period.from), to: isoDate(period.to) });
        if (!bookedUntil || period.to > bookedUntil) bookedUntil = period.to;
      }
      data.push({
        legal_entity_id: rows[0].legal_entity_id,
        receiving_iban: iban,
        last_import: toImportDto(rows[0], periods.get(rows[0].id)),
        booked_until: bookedUntil ? isoDate(bookedUntil) : null,
        gaps: findBookingGaps(covered),
      });
    }
    data.sort((a, b) => a.receiving_iban.localeCompare(b.receiving_iban));
    return { data };
  }

  async listImports(
    query: ListBankStatementImportsQueryDto,
  ): Promise<ListBankStatementImportsResponseDto> {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = (await this.siteContext.findSiteId()) ?? '';
    const limit = Math.min(
      Math.max(query.limit ?? DEFAULT_LIST_LIMIT, 1),
      GLOBAL_LIST_LIMIT_MAX,
    );
    const periodsByImport = new Map<string, Period>();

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
        findMany: async (where, orderBy, take) => {
          const rows = await this.prisma.bankStatementImport.findMany({
            where,
            orderBy,
            take,
            select: IMPORT_SELECT,
          });
          const periods = await this.loadPeriods(
            tenantId,
            rows.map((r) => r.id),
          );
          for (const [id, period] of periods) periodsByImport.set(id, period);
          return rows;
        },
        mapRow: (row) => toImportDto(row, periodsByImport.get(row.id)),
        readSortValue: (row, prismaField) =>
          row[prismaField as keyof typeof row],
      },
    );
  }
}
