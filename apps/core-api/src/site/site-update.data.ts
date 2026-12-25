import type { Site } from '@prisma/client';
import type { UpdateSiteDto } from './dto/site.dto.js';

/** undefined keeps the stored value; an empty string clears it. */
function patchOptional(value: string | undefined, current: string | null) {
  return value === undefined ? current : value.trim() || null;
}

export function buildSiteUpdateData(dto: UpdateSiteDto, existing: Site) {
  return {
    name: dto.name?.trim() ?? existing.name,
    address_street: patchOptional(dto.addressStreet, existing.address_street),
    address_city: patchOptional(dto.addressCity, existing.address_city),
    address_zip: patchOptional(dto.addressZip, existing.address_zip),
    address_country: patchOptional(
      dto.addressCountry,
      existing.address_country,
    ),
    timezone: dto.timezone ?? existing.timezone,
    holiday_country_iso: dto.holidayCountryIso ?? existing.holiday_country_iso,
    holiday_subdivision_code: patchOptional(
      dto.holidaySubdivisionCode,
      existing.holiday_subdivision_code,
    ),
    is_active: dto.isActive ?? existing.is_active,
    parts_pickup_reminder_days:
      dto.partsPickupReminderDays ?? existing.parts_pickup_reminder_days,
  };
}
