import {
  openingHoursError,
  WORKSHOP_CLOSE_BEFORE_OPEN,
  WORKSHOP_OPENING_HOURS_INCOMPLETE,
} from '../workshop/workshop-hours.errors.js';
import {
  BadRequestException,
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { DEFAULT_OPENING_HOURS } from '../workshop/workshop-hours.defaults.js';
import {
  CreateLegalEntityDto,
  CreateSiteDto,
  SUPPORTED_LEGAL_ENTITY_COUNTRIES,
  UpdateSiteDto,
} from './dto/site.dto.js';
import { findCountryPack } from '../common/country-pack/country-pack.registry.js';
import { SYSTEM_LOCATION_TYPE } from './site.constants.js';
import { LEGAL_ENTITY_ERROR_CODES } from './legal-entity.errors.js';

export type ResolvedSiteCreateDefaults = {
  timezone: string;
  holidayCountry: string;
  slotMinutes: number;
  openingHours: readonly {
    weekday: number;
    isClosed: boolean;
    openTime: string;
    closeTime: string;
  }[];
};

export function validateLegalEntityCreateInput(
  dto: CreateLegalEntityDto,
  existing: { id: string } | null,
): void {
  const countryIso = dto.countryIso;
  if (!SUPPORTED_LEGAL_ENTITY_COUNTRIES.includes(countryIso)) {
    throw new BadRequestException(
      `countryIso must be one of ${SUPPORTED_LEGAL_ENTITY_COUNTRIES.join(', ')}`,
    );
  }

  if (existing) {
    throw new ConflictException({
      code: LEGAL_ENTITY_ERROR_CODES.NAME_TAKEN,
      message: 'A legal entity with that name already exists in this tenant.',
    });
  }
}

export function validateSiteCreateInput(
  dto: CreateSiteDto,
  legalEntityCountry: string,
): ResolvedSiteCreateDefaults {
  const country = legalEntityCountry;
  const timezone =
    dto.timezone ?? findCountryPack(country)?.timeZone ?? 'Europe/Vienna';
  const holidayCountry = dto.holidayCountryIso ?? country;
  const slotMinutes = dto.slotMinutes ?? 30;
  const openingHours: readonly {
    weekday: number;
    isClosed: boolean;
    openTime: string;
    closeTime: string;
  }[] = dto.openingHours ?? DEFAULT_OPENING_HOURS;

  const weekdays = openingHours
    .map((hour) => hour.weekday)
    .sort((a, b) => a - b);
  if (
    weekdays.length !== 7 ||
    weekdays.some((weekday, index) => weekday !== index + 1)
  ) {
    throw openingHoursError(WORKSHOP_OPENING_HOURS_INCOMPLETE, 'openingHours');
  }
  for (const [index, hour] of openingHours.entries()) {
    if (!hour.isClosed && hour.closeTime <= hour.openTime) {
      throw openingHoursError(
        WORKSHOP_CLOSE_BEFORE_OPEN,
        `openingHours.${index}.closeTime`,
      );
    }
  }

  return {
    timezone,
    holidayCountry,
    slotMinutes,
    openingHours,
  };
}

function assertValidTimezone(timezone: string): void {
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
  } catch {
    throw new BadRequestException('timezone must be a valid IANA time zone');
  }
}

export function assertSiteUpdatePayloadValid(dto: UpdateSiteDto): void {
  if (dto.timezone !== undefined) {
    assertValidTimezone(dto.timezone);
  }
  const attemptedLegalEntityChange = (dto as { legalEntityId?: unknown })
    .legalEntityId;
  if (attemptedLegalEntityChange !== undefined) {
    throw new BadRequestException(
      'Site.legal_entity_id is immutable and cannot be changed.',
    );
  }
}

export function validateSiteUpdateInput(
  dto: UpdateSiteDto,
  existingSite: {
    id: string;
    is_active: boolean;
    legal_entity_id: string;
    holiday_country_iso?: string;
  },
  parentLegalEntityActive?: boolean,
): void {
  assertSiteUpdatePayloadValid(dto);

  const region = dto.holidaySubdivisionCode?.trim();
  const country = dto.holidayCountryIso ?? existingSite.holiday_country_iso;
  if (region && country && !region.startsWith(`${country}-`)) {
    throw new BadRequestException(
      'holidaySubdivisionCode must belong to the holiday country',
    );
  }

  if (
    dto.isActive === true &&
    !existingSite.is_active &&
    !parentLegalEntityActive
  ) {
    throw new UnprocessableEntityException(
      'Cannot reactivate a site whose legal entity is inactive. Reactivate the entity first.',
    );
  }
}

export function assertSiteDeletable(
  site: {
    _count: { memberships: number; bays: number; cash_registers?: number };
    storageLocations: { is_system: boolean; type: string }[];
  },
  parkedVehiclesCount: number,
): boolean {
  if (site._count.memberships > 0) {
    throw new ConflictException(
      'Cannot hard-delete a site that has memberships.',
    );
  }
  if (site._count.bays > 0) {
    throw new ConflictException('Cannot hard-delete a site that has bays.');
  }
  if (site._count.cash_registers) {
    throw new ConflictException(
      'Cannot hard-delete a site that has cash registers.',
    );
  }
  const hasOnlySystemTransit =
    site.storageLocations.length === 1 &&
    site.storageLocations[0].is_system &&
    site.storageLocations[0].type === SYSTEM_LOCATION_TYPE;
  if (!hasOnlySystemTransit) {
    throw new ConflictException(
      'Cannot hard-delete a site that has storage locations other than its empty system in_transit location.',
    );
  }

  if (parkedVehiclesCount > 0) {
    throw new ConflictException(
      'Cannot hard-delete a site that has parked dealer vehicles on a lot at this site.',
    );
  }

  return hasOnlySystemTransit;
}

export function validateSiteMembershipCreateInput(
  member: { id: string; is_active: boolean } | null,
  existingMembership: { id: string } | null,
): void {
  if (!member) {
    throw new BadRequestException(
      'No TenantMember exists for that user in this tenant.',
    );
  }
  if (!member.is_active) {
    throw new UnprocessableEntityException(
      'Cannot grant a site membership to an inactive TenantMember.',
    );
  }

  if (existingMembership) {
    throw new ConflictException(
      'That user already has a membership in this site.',
    );
  }
}
