import type { Prisma, WorkshopOpeningHour } from '@prisma/client';
import { findCountryPack } from '../common/country-pack/country-pack.registry.js';
import { DEFAULT_OPENING_HOURS } from './workshop-hours.defaults.js';

export type SettingsCalendar = {
  id: string;
  timezone: string;
  openingHours: WorkshopOpeningHour[];
};

/**
 * Defaults for a tenant without a site, in the time zone of its company's
 * country. Nothing is stored, so `id` is empty.
 */
export async function unsavedSettings(
  client: { legalEntity: Pick<Prisma.LegalEntityDelegate, 'findFirst'> },
  tenantId: string,
): Promise<SettingsCalendar> {
  const legalEntity = await client.legalEntity.findFirst({
    where: { tenant_id: tenantId },
    orderBy: { createdAt: 'asc' },
    select: { country_iso: true },
  });
  return {
    id: '',
    timezone:
      findCountryPack(legalEntity?.country_iso)?.timeZone ?? 'Europe/Vienna',
    openingHours: DEFAULT_OPENING_HOURS.map((hour) => ({
      id: '',
      tenant_id: tenantId,
      site_id: '',
      weekday: hour.weekday,
      is_closed: hour.isClosed,
      open_time: hour.openTime,
      close_time: hour.closeTime,
      break_start: null,
      break_end: null,
    })),
  };
}
