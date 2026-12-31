import type { Prisma } from '@prisma/client';
import { seriesYear } from '../../credit-notes/credit-note-series.helpers.js';
import { ensureLegalEntityFinanceSettings } from '../../finance/legal-entity-finance-settings.helpers.js';
import {
  calendarDateInTimeZone,
  resolvePrefixYear,
} from '../helpers/invoice-number.helpers.js';

export interface DeliveryDay {
  /** Midnight UTC of the calendar day at the site, as a date column stores it. */
  date: Date;
  year: number;
}

/** The calendar day of the site decides day, month and number year of a delivery (ADR-0045). */
export function deliveryDayOf(instant: Date, timeZone: string): DeliveryDay {
  const day = calendarDateInTimeZone(instant, timeZone);
  return {
    date: new Date(`${day}T00:00:00.000Z`),
    year: Number(day.slice(0, 4)),
  };
}

/** Six digits, e.g. LS-2026-000123. */
export function formatDeliveryNumber(
  prefix: string,
  year: number,
  sequenceNumber: number,
): string {
  return `${resolvePrefixYear(prefix, year)}${String(sequenceNumber).padStart(6, '0')}`;
}

/**
 * Next delivery number of the legal entity. The settings row of the entity is updated first, so concurrent
 * allocations queue on its row lock.
 */
export async function allocateDeliveryNumber(
  tx: Prisma.TransactionClient,
  tenantId: string,
  legalEntityId: string,
  year: number,
): Promise<string> {
  const settings = await ensureLegalEntityFinanceSettings(
    tx,
    tenantId,
    legalEntityId,
  );
  const { delivery_note_prefix: prefix } =
    await tx.legalEntityFinanceSettings.update({
      where: { id: settings.id },
      data: { updatedAt: new Date() },
    });
  const key = {
    tenant_id: tenantId,
    legal_entity_id: legalEntityId,
    year: seriesYear(prefix, year),
  };
  const sequence = await tx.salesDeliverySequence.upsert({
    where: { tenant_id_legal_entity_id_year: key },
    update: { current: { increment: 1 } },
    create: { ...key, current: 1 },
  });
  return formatDeliveryNumber(prefix, year, sequence.current);
}
