import { UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  DEFAULT_INVOICE_PREFIX,
  ensureLegalEntityFinanceSettings,
  mirrorPrimaryToTenantSettings,
  resolveLegalEntityId,
} from '../../finance/legal-entity-finance-settings.helpers.js';

export { DEFAULT_INVOICE_PREFIX };
export const DEFAULT_NEXT_INVOICE_NUMBER = 1;
export const DEFAULT_INVOICE_TIME_ZONE = 'Europe/Vienna';

export function calendarYearInTimeZone(
  instant: Date,
  timeZone = DEFAULT_INVOICE_TIME_ZONE,
): number {
  const formatted = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
  }).format(instant);
  return Number(formatted);
}

export function calendarDateInTimeZone(
  instant: Date,
  timeZone = DEFAULT_INVOICE_TIME_ZONE,
): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
}

export function addCalendarDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function parseCalendarDateInTimeZone(
  value: string,
  timeZone = DEFAULT_INVOICE_TIME_ZONE,
): Date | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    // Noon UTC maps to the same calendar day in every timezone from UTC-11 to UTC+11.
    const parsed = new Date(`${value}T12:00:00.000Z`);
    if (
      Number.isNaN(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== value
    ) {
      return null;
    }
    return parsed;
  }
  const instant = new Date(value);
  if (Number.isNaN(instant.getTime())) {
    return null;
  }
  return new Date(`${calendarDateInTimeZone(instant, timeZone)}T12:00:00.000Z`);
}

export function resolvePrefixYear(prefix: string, year: number): string {
  return prefix.replaceAll('{YYYY}', String(year));
}

export function formatInvoiceNumber(
  prefix: string,
  year: number,
  sequenceNumber: number,
): string {
  const resolvedPrefix = resolvePrefixYear(prefix, year);
  return `${resolvedPrefix}${String(sequenceNumber).padStart(4, '0')}`;
}

export async function resolveSiteTimeZone(
  db: Pick<Prisma.TransactionClient, 'site'>,
  tenantId: string,
  siteId?: string | null,
): Promise<string> {
  if (!siteId || !db.site?.findFirst) {
    return DEFAULT_INVOICE_TIME_ZONE;
  }
  const site = await db.site.findFirst({
    where: { id: siteId, tenant_id: tenantId },
    select: { timezone: true },
  });
  return site?.timezone || DEFAULT_INVOICE_TIME_ZONE;
}

export interface GenerateInvoiceNumberOptions {
  siteId?: string | null;
  /** Legal entity whose number series is used; defaults to the one of the site. */
  legalEntityId?: string | null;
  now?: Date;
}

/**
 * Next invoice number of the legal entity (AUT-1651): every entity has its own prefix and gap-free
 * series. The entity settings row is updated first, so concurrent allocations queue on its row lock.
 */
export async function generateInvoiceNumber(
  tx: Prisma.TransactionClient,
  tenantId: string,
  options?: GenerateInvoiceNumberOptions,
): Promise<string> {
  const timeZone = await resolveSiteTimeZone(tx, tenantId, options?.siteId);
  const year = calendarYearInTimeZone(options?.now ?? new Date(), timeZone);
  const legalEntityId = await resolveLegalEntityId(tx, tenantId, options);
  if (!legalEntityId) {
    throw new UnprocessableEntityException(
      'An invoice number needs a legal entity.',
    );
  }

  const settings = await ensureLegalEntityFinanceSettings(
    tx,
    tenantId,
    legalEntityId,
  );
  // No-op write that takes the row lock which serialises this entity's allocations.
  await tx.legalEntityFinanceSettings.update({
    where: { id: settings.id },
    data: { invoice_prefix: settings.invoice_prefix },
  });

  const sequenceYear = settings.invoice_prefix.includes('{YYYY}') ? year : 0;
  const sequence = await tx.invoiceSequence.upsert({
    where: {
      tenant_id_legal_entity_id_year: {
        tenant_id: tenantId,
        legal_entity_id: legalEntityId,
        year: sequenceYear,
      },
    },
    update: { current: { increment: 1 } },
    create: {
      tenant_id: tenantId,
      legal_entity_id: legalEntityId,
      year: sequenceYear,
      current: 1,
    },
  });

  await tx.legalEntityFinanceSettings.update({
    where: { id: settings.id },
    data: { next_invoice_number: sequence.current + 1 },
  });
  await mirrorPrimaryToTenantSettings(tx, tenantId, legalEntityId, {
    next_invoice_number: sequence.current + 1,
  });

  return formatInvoiceNumber(settings.invoice_prefix, year, sequence.current);
}
