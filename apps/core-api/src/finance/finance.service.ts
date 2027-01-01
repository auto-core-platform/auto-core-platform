import {
  assertSeriesPrefixesDistinct,
  assertCreditNotePrefixFree,
  assertCreditNoteSeriesFree,
  nextCreditNoteNumber,
  seriesYear,
  withNormalizedCreditNotePrefix,
} from '../credit-notes/credit-note-series.helpers.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { CreditNoteStatus, InvoiceStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { UpdateFinanceSettingsDto } from './dto/update-finance-settings.dto.js';
import {
  ensureLegalEntityFinanceSettings,
  listActiveLegalEntities,
  INVOICE_PREFIX_IN_USE_CODE,
  INVOICE_PREFIX_USED_BY_CREDIT_NOTES_CODE,
  mirrorPrimaryToTenantSettings,
  primaryLegalEntityId,
  resolveLegalEntityId,
  type LegalEntityFinanceSettingsRow,
} from './legal-entity-finance-settings.helpers.js';
import {
  periodChangeStamp,
  recordEntityLockDateAudit,
} from './finance-lock-date-audit.js';
import { withNormalizedInvoicePrefix } from './finance-invoice-prefix.helpers.js';
import { setNextInvoiceNumber } from './invoice-number-series.helpers.js';
import type { RevenueGroupWarningDto as RevenueGroupWarning } from './dto/finance-response.dto.js';
import { CreateRevenueGroupDto } from './dto/create-revenue-group.dto.js';
import {
  REVENUE_GROUP_ACCOUNT_SHARED_TAX_RATE,
  REVENUE_GROUP_TAX_RATE_INVALID,
  allowedRevenueGroupTaxRates,
} from './revenue-group.rules.js';
import { UpdateRevenueGroupDto } from './dto/update-revenue-group.dto.js';
import {
  REVENUE_GROUP_COUNTS,
  toRevenueGroupResponse,
} from './revenue-group.mapper.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  assertTenantAdmin,
  assertTenantOwner,
} from '../site/site.authorization.js';
import {
  assertInvoiceSeriesFree,
  calendarDateInTimeZone,
  calendarYearInTimeZone,
  DEFAULT_INVOICE_PREFIX,
  DEFAULT_NEXT_INVOICE_NUMBER,
  resolveSiteTimeZone,
} from '../sales/helpers/invoice-number.helpers.js';
import {
  assertNotInLockedFiscalPeriod,
  loadFiscalLock,
  lockFinanceSettings,
} from './fiscal-lock.helpers.js';
import { assertRegisterDaysClosed } from './register-days-lock.js';
import { localDateStartUtc } from '../workshop/workshop-kpi-reports.math.js';
import {
  aggregateRevenueReport,
  type RevenueCreditNoteRow,
  type RevenueInvoiceRow,
} from './finance-revenue-report.aggregate.js';
import {
  addCalendarDays,
  assertIsoDate,
  inclusiveDayCount,
  previousComparisonPeriod,
} from './finance-revenue-report.period.js';
import { assertDefaultRevenueGroupsValid } from './default-revenue-groups.helpers.js';
import {
  clearDefaultRevenueGroup,
  runRevenueGroupWrite,
  writeRevenueGroupUpdate,
} from './revenue-group-default.js';
import type { RevenueReportResult } from './finance-revenue-report.types.js';

const MAX_REPORT_DAYS = 366;
const FINAL_INVOICE_STATUSES = [
  InvoiceStatus.FINALIZED,
  InvoiceStatus.ISSUED,
  InvoiceStatus.PAID,
];

export type GetRevenueReportParams = {
  from: string;
  to: string;
  site_id?: string;
  compare_previous?: boolean;
  /** When true, finalized credit notes in the period are subtracted. Default true. */
  subtract_credit_notes?: boolean;
  /** Site-scoped (default) or tenant-wide across all sites. */
  scope?: 'site' | 'tenant';
  enforce_report_role?: boolean;
  /** Adds the per-document amounts behind the totals (AUT-4415). */
  include_documents?: boolean;
  /** Adds the net per invoice line to every document (AUT-4519 gross profit). */
  include_lines?: boolean;
};

/** A lock date must lie strictly before today (site time zone); it cannot be undone. */
function assertLockDateBeforeToday(
  nextLockDate: string | null,
  timeZone: string,
  now: Date = new Date(),
): void {
  if (nextLockDate === null) {
    return;
  }
  const nextDay = new Date(nextLockDate).toISOString().slice(0, 10);
  const today = calendarDateInTimeZone(now, timeZone);
  if (nextDay >= today) {
    throw new UnprocessableEntityException({
      code: 'FISCAL_LOCK_DATE_MUST_BE_PAST',
      message: 'Fiscal lock date must be before today.',
      today,
    });
  }
}

function assertValidLockDateTransition(
  existingLockDate: Date | null,
  nextLockDate: string | null,
): void {
  if (!existingLockDate) {
    return;
  }
  if (nextLockDate === null) {
    throw new UnprocessableEntityException({
      code: 'FISCAL_LOCK_DATE_CANNOT_REWIND',
      message:
        'Fiscal lock date cannot be cleared or moved to an earlier date.',
      lockDate: existingLockDate.toISOString(),
    });
  }
  const currentDay = existingLockDate.toISOString().slice(0, 10);
  const nextDay = new Date(nextLockDate).toISOString().slice(0, 10);
  if (nextDay < currentDay) {
    throw new UnprocessableEntityException({
      code: 'FISCAL_LOCK_DATE_CANNOT_REWIND',
      message:
        'Fiscal lock date cannot be cleared or moved to an earlier date.',
      lockDate: existingLockDate.toISOString(),
    });
  }
}

/**
 * Validates a lock date update: it must be before today (site time zone) unless
 * it is the stored value sent back unchanged, and it may never rewind.
 */
async function assertLockDateUpdate(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string | null,
  existingLockDate: Date | null,
  nextLockDate: string | null | undefined,
): Promise<void> {
  if (nextLockDate === undefined) {
    return;
  }
  const unchanged =
    existingLockDate !== null &&
    nextLockDate !== null &&
    new Date(nextLockDate).toISOString().slice(0, 10) ===
      existingLockDate.toISOString().slice(0, 10);
  if (!unchanged) {
    assertLockDateBeforeToday(
      nextLockDate,
      await resolveSiteTimeZone(tx, tenantId, siteId),
    );
  }
  assertValidLockDateTransition(existingLockDate, nextLockDate);
}

/** A new credit note prefix must be free and must not lead into issued credit numbers (AUT-2948). */
async function assertCreditNotePrefixChange(
  tx: Prisma.TransactionClient,
  current: LegalEntityFinanceSettingsRow,
  input: EntitySettingsUpdate,
): Promise<void> {
  const { tenantId, legalEntityId, siteId, creditNotePrefix } = input;
  if (
    creditNotePrefix === undefined ||
    creditNotePrefix === current.credit_note_prefix
  ) {
    return;
  }
  // Same row lock as issuing, so no credit note is numbered between this check and the write.
  await tx.legalEntityFinanceSettings.update({
    where: { id: current.id },
    data: { updatedAt: new Date() },
  });
  await assertCreditNotePrefixFree(
    tx,
    tenantId,
    legalEntityId,
    creditNotePrefix,
  );
  const year = calendarYearInTimeZone(
    new Date(),
    await resolveSiteTimeZone(tx, tenantId, siteId),
  );
  await assertCreditNoteSeriesFree(tx, tenantId, {
    legalEntityId,
    prefix: creditNotePrefix,
    year,
    nextNumber: await nextCreditNoteNumber(
      tx,
      tenantId,
      legalEntityId,
      seriesYear(creditNotePrefix, year),
    ),
  });
}

async function applyInvoiceSeriesChange(
  tx: Prisma.TransactionClient,
  activeSiteId: string | null,
  current: LegalEntityFinanceSettingsRow & { id: string },
  series: { tenantId: string; legalEntityId: string },
  data: Pick<
    UpdateFinanceSettingsDto,
    'invoice_prefix' | 'next_invoice_number'
  >,
): Promise<void> {
  const prefix = data.invoice_prefix ?? current.invoice_prefix;
  const nextNumber = data.next_invoice_number;
  if (nextNumber === undefined) {
    return;
  }
  const timeZone = await resolveSiteTimeZone(tx, series.tenantId, activeSiteId);
  await setNextInvoiceNumber(
    tx,
    {
      ...series,
      settingsId: current.id,
      storedPrefix: current.invoice_prefix,
      prefix,
      sequenceYear: prefix.includes('{YYYY}')
        ? calendarYearInTimeZone(new Date(), timeZone)
        : 0,
    },
    nextNumber,
  );
}

/** A new prefix or next number must not lead into already issued numbers (AUT-3468). */
async function assertNewSeriesFree(
  tx: Prisma.TransactionClient,
  current: LegalEntityFinanceSettingsRow,
  input: EntitySettingsUpdate,
): Promise<void> {
  const { tenantId, legalEntityId, siteId, nextInvoiceNumber } = input;
  const prefix = input.invoicePrefix ?? current.invoice_prefix;
  if (nextInvoiceNumber === undefined && prefix === current.invoice_prefix) {
    return;
  }
  await assertInvoiceSeriesFree(tx, tenantId, {
    legalEntityId,
    prefix,
    year: calendarYearInTimeZone(
      new Date(),
      await resolveSiteTimeZone(tx, tenantId, siteId),
    ),
    nextNumber:
      nextInvoiceNumber ??
      (await currentNextInvoiceNumber(
        tx,
        tenantId,
        legalEntityId,
        { ...current, invoice_prefix: prefix },
        siteId,
      )),
  });
}

/**
 * Number the next invoice gets: the counter of the current year (site time zone) when the prefix
 * contains {YYYY}, else the one without year. The stored value is only a snapshot of the last
 * issued number; without a counter the series starts at 1 like the issuance (AUT-3467).
 */
async function currentNextInvoiceNumber(
  db: Pick<Prisma.TransactionClient, 'invoiceSequence' | 'site'>,
  tenantId: string,
  legalEntityId: string,
  entity: LegalEntityFinanceSettingsRow,
  siteId: string | null,
): Promise<number> {
  const year = entity.invoice_prefix.includes('{YYYY}')
    ? calendarYearInTimeZone(
        new Date(),
        await resolveSiteTimeZone(db, tenantId, siteId),
      )
    : 0;
  const sequence = await db.invoiceSequence.findFirst({
    where: { tenant_id: tenantId, legal_entity_id: legalEntityId, year },
    select: { current: true },
  });
  // Without a counter the first invoice is number 1, exactly as the issuance allocates it.
  return sequence ? sequence.current + 1 : DEFAULT_NEXT_INVOICE_NUMBER;
}

/** Next credit note number with and without {YYYY}, so the preview fits whatever prefix is typed. */
async function currentNextCreditNoteNumbers(
  db: Pick<Prisma.TransactionClient, 'creditNoteSequence' | 'site'>,
  tenantId: string,
  legalEntityId: string,
  siteId: string | null,
) {
  const year = calendarYearInTimeZone(
    new Date(),
    await resolveSiteTimeZone(db, tenantId, siteId),
  );
  return {
    next_credit_note_number: await nextCreditNoteNumber(
      db,
      tenantId,
      legalEntityId,
      year,
    ),
    next_credit_note_number_without_year: await nextCreditNoteNumber(
      db,
      tenantId,
      legalEntityId,
      0,
    ),
  };
}

function withEntitySettings<T extends object>(
  tenantSettings: T,
  entity: LegalEntityFinanceSettingsRow,
  legalEntities: Array<{ id: string; name: string }>,
  creditNoteNumbers: {
    next_credit_note_number: number;
    next_credit_note_number_without_year: number;
  },
) {
  return {
    ...creditNoteNumbers,
    credit_note_prefix: entity.credit_note_prefix,
    ...tenantSettings,
    legal_entities: legalEntities,
    legal_entity_id: entity.legal_entity_id,
    invoice_prefix: entity.invoice_prefix,
    next_invoice_number: entity.next_invoice_number,
    lock_date: entity.lock_date,
    closing_date: entity.closing_date,
  };
}

/** Invoice numbers are unique per tenant, so two legal entities may not share a prefix. */
async function assertInvoicePrefixFree(
  tx: Prisma.TransactionClient,
  tenantId: string,
  legalEntityId: string,
  prefix: string,
): Promise<void> {
  const creditClash = await tx.legalEntityFinanceSettings.findFirst({
    where: { tenant_id: tenantId, credit_note_prefix: prefix },
    select: { id: true },
  });
  if (creditClash) {
    throw new ConflictException({
      code: INVOICE_PREFIX_USED_BY_CREDIT_NOTES_CODE,
      message: 'Credit notes already use this prefix.',
    });
  }
  const clash = await tx.legalEntityFinanceSettings.findFirst({
    where: {
      tenant_id: tenantId,
      invoice_prefix: prefix,
      legal_entity_id: { not: legalEntityId },
    },
    select: { id: true },
  });
  if (clash) {
    throw new ConflictException({
      code: INVOICE_PREFIX_IN_USE_CODE,
      message: 'Another legal entity already uses this invoice prefix.',
    });
  }
}

type EntitySettingsUpdate = {
  tenantId: string;
  legalEntityId: string;
  siteId: string | null;
  /** Calendar day (yyyy-MM-dd) or null to clear; undefined keeps the stored value. */
  lockDate: string | null | undefined;
  invoicePrefix: string | undefined;
  nextInvoiceNumber: number | undefined;
  creditNotePrefix: string | undefined;
};

/** AUT-4900: the closing date never lies before the lock date. */
function closingDateMovedAlong(
  closingDate: Date | null,
  lockDate: Date | null | undefined,
): { closing_date?: Date } {
  return closingDate && lockDate && closingDate < lockDate
    ? { closing_date: lockDate }
    : {};
}

const isPastDay = (date: Date): boolean =>
  calendarDateInTimeZone(date) < calendarDateInTimeZone(new Date());

/** Validates and applies prefix, next number and lock date of one legal entity (and mirrors the primary one). */
async function updateEntitySettings(
  tx: Prisma.TransactionClient,
  input: EntitySettingsUpdate,
) {
  const { tenantId, legalEntityId, invoicePrefix, nextInvoiceNumber } = input;
  const current = await ensureLegalEntityFinanceSettings(
    tx,
    tenantId,
    legalEntityId,
  );
  await assertLockDateUpdate(
    tx,
    tenantId,
    input.siteId,
    current.lock_date,
    input.lockDate,
  );
  if (input.lockDate) {
    await assertRegisterDaysClosed(
      tx,
      tenantId,
      legalEntityId,
      new Date(input.lockDate),
    );
  }
  assertSeriesPrefixesDistinct(current, input);
  if (invoicePrefix !== undefined && invoicePrefix !== current.invoice_prefix) {
    await assertInvoicePrefixFree(tx, tenantId, legalEntityId, invoicePrefix);
  }
  await applyInvoiceSeriesChange(
    tx,
    input.siteId,
    current,
    { tenantId, legalEntityId },
    { invoice_prefix: invoicePrefix, next_invoice_number: nextInvoiceNumber },
  );
  await assertNewSeriesFree(tx, current, input);
  await assertCreditNotePrefixChange(tx, current, input);

  const creditNotePrefix = input.creditNotePrefix;
  const entityData = {
    ...(invoicePrefix !== undefined && { invoice_prefix: invoicePrefix }),
    ...(nextInvoiceNumber !== undefined && {
      next_invoice_number: nextInvoiceNumber,
    }),
    ...(input.lockDate !== undefined && {
      lock_date:
        input.lockDate === null
          ? null
          : new Date(`${input.lockDate}T00:00:00.000Z`),
    }),
  };
  const updated = await tx.legalEntityFinanceSettings.update({
    where: { id: current.id },
    data: {
      ...entityData,
      ...closingDateMovedAlong(current.closing_date, entityData.lock_date),
      ...(entityData.lock_date &&
        entityData.lock_date.getTime() !== current.lock_date?.getTime() &&
        periodChangeStamp()),
    },
  });
  await mirrorPrimaryToTenantSettings(tx, tenantId, legalEntityId, entityData);
  // Credit note prefixes live on the entity row only, not on the tenant-wide one.
  if (creditNotePrefix === undefined) return updated;
  return tx.legalEntityFinanceSettings.update({
    where: { id: current.id },
    data: { credit_note_prefix: creditNotePrefix },
  });
}

/** Takes the finance-settings row lock, then resolves the legal entity the write applies to. */
async function lockAndResolveEntity(
  tx: Prisma.TransactionClient,
  tenantId: string,
  options: { legalEntityId?: string; siteId?: string },
): Promise<string | null> {
  await lockFinanceSettings(tx, tenantId);
  return resolveLegalEntityId(tx, tenantId, options);
}

/** Settings only the tenant owner may change. */
const OWNER_ONLY_SETTINGS = [
  'bank_reconciliation_enabled',
  'split_invoicing_enabled',
  'inventory_count_four_eyes',
] as const;

@Injectable()
export class FinanceService {
  constructor(
    private prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async ensureTenantSettings(tenantId: string) {
    return this.prisma.financeSettings.upsert({
      where: { tenant_id: tenantId },
      update: {},
      create: {
        tenant_id: tenantId,
        fiscal_year_start_month: 1,
        lock_date: null,
        next_invoice_number: DEFAULT_NEXT_INVOICE_NUMBER,
        invoice_prefix: DEFAULT_INVOICE_PREFIX,
        next_sales_order_number: 1001,
        sales_order_prefix: 'SO-{YYYY}-',
        next_workshop_order_number: 1,
        workshop_order_prefix: 'WO-{YYYY}-',
      },
    });
  }

  /** Tenant-wide settings with number series and lock date of one legal entity (AUT-1651). */
  async getSettings(legalEntityId?: string) {
    return this.withCustomerPaymentDefault(
      await this.readSettings(legalEntityId),
    );
  }

  /** AUT-4520: the setting lives on the tenant (companies from before keep "on account"). */
  private async withCustomerPaymentDefault<T extends object>(settings: T) {
    const tenant = await this.prisma.tenant.findUniqueOrThrow({
      where: { id: await this.tenantContext.getTenantId() },
      select: { default_customer_payment_mode: true },
    });
    return { ...settings, ...tenant };
  }

  private async readSettings(legalEntityId?: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const tenantSettings = await this.ensureTenantSettings(tenantId);
    const activeSite = (await this.siteContext.tryGetSite?.()) ?? null;
    const entityId = await resolveLegalEntityId(this.prisma, tenantId, {
      legalEntityId,
      siteId: activeSite?.id,
    });
    if (!entityId) {
      return { ...tenantSettings, legal_entities: [], legal_entity_id: null };
    }
    const entity = await ensureLegalEntityFinanceSettings(
      this.prisma,
      tenantId,
      entityId,
    );
    return withEntitySettings(
      tenantSettings,
      {
        ...entity,
        next_invoice_number: await currentNextInvoiceNumber(
          this.prisma,
          tenantId,
          entityId,
          entity,
          activeSite?.id ?? null,
        ),
      },
      await listActiveLegalEntities(this.prisma, tenantId),
      await currentNextCreditNoteNumbers(
        this.prisma,
        tenantId,
        entityId,
        activeSite?.id ?? null,
      ),
    );
  }

  async updateSettings(data: UpdateFinanceSettingsDto, legalEntityId?: string) {
    assertTenantAdmin(this.tenantContext);
    const { default_customer_payment_mode, ...settings } = data;
    const saved = await this.writeSettings(settings, legalEntityId);
    if (default_customer_payment_mode) {
      await this.prisma.tenant.update({
        where: { id: await this.tenantContext.getTenantId() },
        data: { default_customer_payment_mode },
      });
    }
    return this.withCustomerPaymentDefault(saved);
  }

  private async writeSettings(
    data: Omit<UpdateFinanceSettingsDto, 'default_customer_payment_mode'>,
    legalEntityId?: string,
  ) {
    if (OWNER_ONLY_SETTINGS.some((key) => data[key] !== undefined)) {
      assertTenantOwner(this.tenantContext);
    }
    const tenantId = await this.tenantContext.getTenantId();
    const normalized = withNormalizedCreditNotePrefix(
      withNormalizedInvoicePrefix(data),
    );
    const {
      lock_date: rawLockDate,
      invoice_prefix,
      next_invoice_number,
      credit_note_prefix,
      ...tenantWide
    } = normalized;
    // One calendar day (yyyy-MM-dd) drives both the rules and the stored value.
    const lock_date =
      typeof rawLockDate === 'string' ? rawLockDate.slice(0, 10) : rawLockDate;

    await this.ensureTenantSettings(tenantId);
    await assertDefaultRevenueGroupsValid(this.prisma, tenantId, {
      labor: tenantWide.default_revenue_group_labor_id,
      fee: tenantWide.default_revenue_group_fee_id,
      vehicle_margin: tenantWide.default_revenue_group_vehicle_margin_id,
      vehicle_standard: tenantWide.default_revenue_group_vehicle_standard_id,
      accessory: tenantWide.default_revenue_group_accessory_id,
      transfer: tenantWide.default_revenue_group_transfer_id,
      manual: tenantWide.default_revenue_group_manual_id,
    });
    const activeSite = (await this.siteContext.tryGetSite?.()) ?? null;
    const activeSiteId = activeSite?.id ?? null;
    return this.prisma.$transaction(async (tx) => {
      const entityId = await lockAndResolveEntity(tx, tenantId, {
        legalEntityId,
        siteId: activeSite?.id,
      });
      if (!entityId) {
        const tenantRow = await tx.financeSettings.update({
          where: { tenant_id: tenantId },
          data: tenantWide,
        });
        return { ...tenantRow, legal_entities: [], legal_entity_id: null };
      }

      const updated = await updateEntitySettings(tx, {
        tenantId,
        legalEntityId: entityId,
        siteId: activeSiteId,
        lockDate: lock_date,
        invoicePrefix: invoice_prefix,
        nextInvoiceNumber: next_invoice_number,
        creditNotePrefix: credit_note_prefix,
      });
      const tenantRow = await tx.financeSettings.update({
        where: { tenant_id: tenantId },
        data: tenantWide,
      });
      return withEntitySettings(
        tenantRow,
        {
          ...updated,
          next_invoice_number: await currentNextInvoiceNumber(
            tx,
            tenantId,
            entityId,
            updated,
            activeSiteId,
          ),
        },
        await listActiveLegalEntities(tx, tenantId),
        await currentNextCreditNoteNumbers(
          tx,
          tenantId,
          entityId,
          activeSiteId,
        ),
      );
    });
  }

  /**
   * Moves the lock date of one legal entity forward and nothing else (AUT-2891): the close-month step of
   * ACCOUNTING. Never rewinds; the role is checked by `finance.lock_date.advance`.
   */
  async advanceLockDate(rawLockDate: string, legalEntityId?: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const lockDate = rawLockDate.slice(0, 10);
    await this.ensureTenantSettings(tenantId);
    const activeSite = (await this.siteContext.tryGetSite?.()) ?? null;
    return this.prisma.$transaction(async (tx) => {
      const entityId = await lockAndResolveEntity(tx, tenantId, {
        legalEntityId,
        siteId: activeSite?.id,
      });
      if (!entityId) {
        throw new NotFoundException('Legal entity not found.');
      }
      const before = await ensureLegalEntityFinanceSettings(
        tx,
        tenantId,
        entityId,
      );
      // Read before the update: the row object may be updated in place.
      const previousLockDate = before.lock_date;
      const updated = await updateEntitySettings(tx, {
        tenantId,
        legalEntityId: entityId,
        siteId: activeSite?.id ?? null,
        lockDate,
        invoicePrefix: undefined,
        nextInvoiceNumber: undefined,
        creditNotePrefix: undefined,
      });
      if ((await primaryLegalEntityId(tx, tenantId)) !== entityId) {
        await recordEntityLockDateAudit(tx, {
          settingsId: updated.id,
          legalEntityId: entityId,
          before: previousLockDate,
          after: updated.lock_date,
        });
      }
      return { legal_entity_id: entityId, lock_date: lockDate };
    });
  }

  /**
   * Validates if a transaction date is allowed.
   * Transactions on a day that is closed for the caller (`loadFiscalLock`) are blocked.
   */
  async validateTransactionDate(
    date: Date,
    tx?: Prisma.TransactionClient,
    legalEntityId?: string | null,
  ) {
    const tenantId = await this.tenantContext.getTenantId();
    const db = tx ?? this.prisma;
    const activeSite = legalEntityId
      ? null
      : ((await this.siteContext.tryGetSite?.()) ?? null);
    const entityId = await resolveLegalEntityId(db, tenantId, {
      legalEntityId,
      siteId: activeSite?.id,
    });
    if (!entityId) return;
    // AUT-4900: only a past day can be closed. Its booking waits for a lock or closing date being set, or is seen by it.
    if (tx && isPastDay(date)) await lockFinanceSettings(tx, tenantId);
    assertNotInLockedFiscalPeriod(
      date,
      await loadFiscalLock(db, tenantId, entityId),
    );
  }

  async getRevenueGroups() {
    const tenantId = await this.tenantContext.getTenantId();
    const groups = await this.prisma.revenueGroup.findMany({
      where: { tenant_id: tenantId },
      orderBy: { id: 'asc' },
      include: REVENUE_GROUP_COUNTS,
    });
    return groups.map(toRevenueGroupResponse);
  }

  async createRevenueGroup(data: CreateRevenueGroupDto) {
    const tenantId = await this.tenantContext.getTenantId();
    await this.assertRevenueGroupTaxRateAllowed(tenantId, data.tax_rate);
    const taken = () =>
      new ConflictException({ code: 'REVENUE_GROUP_NAME_TAKEN' });
    const existing = await this.prisma.revenueGroup.findFirst({
      where: { tenant_id: tenantId, name: data.name },
      select: { id: true },
    });
    if (existing) throw taken();
    try {
      const created = await runRevenueGroupWrite(this.prisma, async (tx) => {
        if (data.is_default) await clearDefaultRevenueGroup(tx, tenantId);
        return tx.revenueGroup.create({
          data: {
            tenant_id: tenantId,
            ...data,
            tax_rate: new Prisma.Decimal(data.tax_rate),
          },
          include: REVENUE_GROUP_COUNTS,
        });
      });
      return {
        ...toRevenueGroupResponse(created),
        warnings: await this.revenueGroupSharedAccountWarnings(
          tenantId,
          created,
        ),
      };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw taken();
      }
      throw error;
    }
  }

  /** VAT rates a new revenue group may carry for this tenant (countries of its legal entities). */
  async getAllowedRevenueGroupTaxRates() {
    const tenantId = await this.tenantContext.getTenantId();
    return { allowed_tax_rates: await this.allowedTaxRates(tenantId) };
  }

  private async allowedTaxRates(tenantId: string) {
    const entities = await this.prisma.legalEntity.findMany({
      where: { tenant_id: tenantId },
      select: { country_iso: true },
    });
    return allowedRevenueGroupTaxRates(
      entities.map((entity) => entity.country_iso),
    );
  }

  /** Rejects a rate outside the VAT rates of the countries the tenant has legal entities in. */
  private async assertRevenueGroupTaxRateAllowed(
    tenantId: string,
    taxRate: number,
  ) {
    const allowed = await this.allowedTaxRates(tenantId);
    if (allowed.includes(taxRate)) return;
    throw new BadRequestException({
      code: REVENUE_GROUP_TAX_RATE_INVALID,
      message: `tax_rate must be one of ${allowed.join(', ')}`,
      field_issues: [
        { field: 'tax_rate', code: REVENUE_GROUP_TAX_RATE_INVALID },
      ],
      allowed_tax_rates: allowed,
    });
  }

  /** Same account with a different rate is allowed (one tax code per line); the client only gets a warning. */
  private async revenueGroupSharedAccountWarnings(
    tenantId: string,
    created: { id: number; account_number: string; tax_rate: Prisma.Decimal },
  ): Promise<RevenueGroupWarning[]> {
    const others = await this.prisma.revenueGroup.findMany({
      where: {
        tenant_id: tenantId,
        account_number: created.account_number,
        id: { not: created.id },
        tax_rate: { not: created.tax_rate },
      },
      select: { name: true },
      orderBy: { id: 'asc' },
    });
    if (others.length === 0) return [];
    return [
      {
        code: REVENUE_GROUP_ACCOUNT_SHARED_TAX_RATE,
        field: 'account_number',
        group_names: others.map((group) => group.name),
      },
    ];
  }

  async updateRevenueGroup(id: number, data: UpdateRevenueGroupDto) {
    const tenantId = await this.tenantContext.getTenantId();
    try {
      const updated = await runRevenueGroupWrite(this.prisma, (tx) =>
        writeRevenueGroupUpdate(tx, tenantId, id, data),
      );
      return toRevenueGroupResponse(updated);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({ code: 'REVENUE_GROUP_NAME_TAKEN' });
      }
      throw error;
    }
  }

  async getRevenueReport(
    params: GetRevenueReportParams,
  ): Promise<RevenueReportResult> {
    if (params.enforce_report_role !== false) {
      this.assertRevenueReportRole();
    }
    this.validateReportPeriod(params.from, params.to);
    const tenantId = await this.tenantContext.getTenantId();
    const scope = params.scope ?? 'site';
    const subtractCreditNotes = params.subtract_credit_notes ?? true;
    const { siteId, timezone, range } = await this.resolveReportScope(
      tenantId,
      params,
      scope,
    );
    const core = await this.buildRevenueReportCore({
      tenantId,
      siteId,
      timezone,
      from: params.from,
      to: params.to,
      range,
      subtractCreditNotes,
      includeDocuments: params.include_documents,
      includeLines: params.include_lines,
    });
    if (!params.compare_previous) {
      return core;
    }
    const previous = previousComparisonPeriod(params.from, params.to);
    const previousScope = await this.resolveReportScope(
      tenantId,
      { ...params, from: previous.from, to: previous.to },
      scope,
    );
    return {
      ...core,
      previous: await this.buildRevenueReportCore({
        tenantId,
        siteId: previousScope.siteId,
        timezone: previousScope.timezone,
        from: previous.from,
        to: previous.to,
        range: previousScope.range,
        subtractCreditNotes,
      }),
    };
  }

  private async resolveReportScope(
    tenantId: string,
    params: GetRevenueReportParams,
    scope: 'site' | 'tenant',
  ): Promise<{
    siteId: string | null;
    timezone: string;
    range: {
      start: Date;
      end: Date;
      creditFrom: Date;
      creditTo: Date;
    };
  }> {
    if (scope === 'tenant') {
      // Tenant scope has no site time zone: calendar days are UTC days, independent of the server zone.
      const start = new Date(`${params.from}T00:00:00.000Z`);
      const end = new Date(`${addCalendarDays(params.to, 1)}T00:00:00.000Z`);
      const creditFrom = new Date(`${params.from}T00:00:00.000Z`);
      const creditTo = new Date(`${params.to}T00:00:00.000Z`);
      return {
        siteId: null,
        timezone: 'UTC',
        range: { start, end, creditFrom, creditTo },
      };
    }
    const { siteId, timezone } = await this.resolveReportSite(
      tenantId,
      params.site_id,
    );
    return {
      siteId,
      timezone,
      range: this.siteLocalInvoiceRange(params.from, params.to, timezone),
    };
  }

  private assertRevenueReportRole(): void {
    const role = this.tenantContext.getAuthenticatedUser()?.role?.toUpperCase();
    if (!role || !['OWNER', 'ADMIN', 'SALES'].includes(role)) {
      throw new ForbiddenException(
        'Revenue reports are not available for this role',
      );
    }
  }

  private validateReportPeriod(from: string, to: string): void {
    try {
      assertIsoDate(from, 'from');
      assertIsoDate(to, 'to');
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error ? error.message : 'Invalid report period',
      );
    }
    if (from > to) {
      throw new BadRequestException('from must be on or before to');
    }
    if (inclusiveDayCount(from, to) > MAX_REPORT_DAYS) {
      throw new BadRequestException(
        `Revenue report range cannot exceed ${MAX_REPORT_DAYS} calendar days`,
      );
    }
  }

  private async resolveReportSite(
    tenantId: string,
    siteId?: string,
  ): Promise<{ siteId: string; timezone: string }> {
    const resolvedSiteId = siteId ?? (await this.siteContext.getSiteId());
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    if (!authorizedSiteIds.includes(resolvedSiteId)) {
      throw new NotFoundException('Revenue report site not found');
    }
    const site = await this.prisma.site.findFirst({
      where: { id: resolvedSiteId, tenant_id: tenantId, is_active: true },
      select: { id: true, timezone: true },
    });
    if (!site) {
      throw new NotFoundException('Revenue report site not found');
    }
    return { siteId: site.id, timezone: site.timezone };
  }

  private siteLocalInvoiceRange(
    from: string,
    to: string,
    timezone: string,
  ): { start: Date; end: Date; creditFrom: Date; creditTo: Date } {
    const start = localDateStartUtc(from, timezone);
    const end = localDateStartUtc(addCalendarDays(to, 1), timezone);
    const creditFrom = new Date(`${from}T00:00:00.000Z`);
    const creditTo = new Date(`${to}T00:00:00.000Z`);
    return { start, end, creditFrom, creditTo };
  }

  private async buildRevenueReportCore(input: {
    tenantId: string;
    siteId: string | null;
    timezone: string;
    from: string;
    to: string;
    subtractCreditNotes: boolean;
    includeDocuments?: boolean;
    includeLines?: boolean;
    range: {
      start: Date;
      end: Date;
      creditFrom: Date;
      creditTo: Date;
    };
  }) {
    const [invoices, creditNotes] = await Promise.all([
      this.loadRevenueInvoices({
        tenantId: input.tenantId,
        siteId: input.siteId ?? undefined,
        invoiceDate: { gte: input.range.start, lt: input.range.end },
      }),
      input.subtractCreditNotes && input.siteId
        ? this.loadRevenueCreditNotes({
            tenantId: input.tenantId,
            siteId: input.siteId,
            creditDate: {
              gte: input.range.creditFrom,
              lte: input.range.creditTo,
            },
          })
        : Promise.resolve([]),
    ]);
    const groups = await this.prisma.revenueGroup.findMany({
      where: { tenant_id: input.tenantId },
      select: { id: true, name: true },
    });
    return aggregateRevenueReport({
      period: { from: input.from, to: input.to, timezone: input.timezone },
      site_id: input.siteId,
      invoices,
      creditNotes,
      groupNames: new Map(groups.map((group) => [group.id, group.name])),
      includeDocuments: input.includeDocuments,
      includeLines: input.includeLines,
    });
  }

  private async loadRevenueInvoices(input: {
    tenantId: string;
    siteId?: string;
    invoiceDate: { gte: Date; lt?: Date };
  }): Promise<RevenueInvoiceRow[]> {
    return this.prisma.invoice.findMany({
      where: {
        tenant_id: input.tenantId,
        ...(input.siteId ? { site_id: input.siteId } : {}),
        status: { in: FINAL_INVOICE_STATUSES },
        date: input.invoiceDate,
      },
      select: {
        id: true,
        tax_mode: true,
        workshop_order_id: true,
        vehicle_sale_id: true,
        cost_bearer: true,
        global_discount_type: true,
        global_discount_value: true,
        snapshot: true,
        total_net: true,
        total_tax: true,
        total_gross: true,
        items: {
          where: { tenant_id: input.tenantId },
          select: {
            id: true,
            revenue_group_id: true,
            quantity: true,
            unit_price: true,
            line_total: true,
            line_discount_type: true,
            line_discount_value: true,
            tax_rate: true,
            non_revenue: true,
            core_value_net: true,
          },
          orderBy: { id: 'asc' },
        },
      },
      orderBy: { id: 'asc' },
    });
  }

  private async loadRevenueCreditNotes(input: {
    tenantId: string;
    siteId: string;
    creditDate: { gte: Date; lte: Date };
  }): Promise<RevenueCreditNoteRow[]> {
    const scope = {
      tenant_id: input.tenantId,
      site_id: input.siteId,
    };
    const select = {
      id: true,
      total_net: true,
      total_tax: true,
      total_gross: true,
      snapshot: true,
      original_invoice: {
        select: {
          workshop_order_id: true,
          vehicle_sale_id: true,
          cost_bearer: true,
          tax_mode: true,
          total_tax: true,
        },
      },
      items: {
        where: { tenant_id: input.tenantId },
        select: {
          snapshot: true,
          original_invoice_item: {
            select: { id: true, revenue_group_id: true, non_revenue: true },
          },
        },
      },
    } satisfies Prisma.CreditNoteSelect;
    const load = (where: Prisma.CreditNoteWhereInput) =>
      this.prisma.creditNote.findMany({
        where: { ...scope, ...where },
        select,
        orderBy: { id: 'asc' },
      });
    const [credits, reversals] = await Promise.all([
      load({
        status: {
          in: [CreditNoteStatus.FINALIZED, CreditNoteStatus.REVERSED],
        },
        date: input.creditDate,
      }),
      load({
        status: CreditNoteStatus.REVERSED,
        reversal_date: input.creditDate,
      }),
    ]);
    return [
      ...credits,
      ...reversals.map((row) => ({ ...row, reversal: true })),
    ];
  }
}
