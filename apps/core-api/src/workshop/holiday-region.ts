import { BadRequestException } from '@nestjs/common';
import { SUPPORTED_LEGAL_ENTITY_COUNTRIES } from '../site/dto/site.dto.js';

const AT_SUBDIVISIONS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(
  (n) => `AT-${n}`,
);
const DE_SUBDIVISIONS = [
  'BW',
  'BY',
  'BE',
  'BB',
  'HB',
  'HH',
  'HE',
  'MV',
  'NI',
  'NW',
  'RP',
  'SL',
  'SN',
  'ST',
  'SH',
  'TH',
].map((code) => `DE-${code}`);

const SUBDIVISIONS_BY_COUNTRY: Record<string, readonly string[]> = {
  AT: AT_SUBDIVISIONS,
  DE: DE_SUBDIVISIONS,
};

export const WORKSHOP_HOLIDAY_REGION_INVALID_CODE =
  'WORKSHOP_HOLIDAY_REGION_INVALID';

export type HolidayRegionError = {
  field: 'holidayCountryIso' | 'holidaySubdivisionCode';
  message: string;
};

/** Returns the first field error for an unsupported country or a region that does not belong to it. */
export function findHolidayRegionError(
  countryIso: string,
  subdivisionCode: string | null | undefined,
): HolidayRegionError | null {
  if (
    !(SUPPORTED_LEGAL_ENTITY_COUNTRIES as readonly string[]).includes(
      countryIso,
    )
  ) {
    return {
      field: 'holidayCountryIso',
      message: `holidayCountryIso must be one of ${SUPPORTED_LEGAL_ENTITY_COUNTRIES.join(', ')}`,
    };
  }
  const code = subdivisionCode?.trim();
  if (code && !SUBDIVISIONS_BY_COUNTRY[countryIso]?.includes(code)) {
    return {
      field: 'holidaySubdivisionCode',
      message: `holidaySubdivisionCode '${code}' is not a valid region of ${countryIso}`,
    };
  }
  return null;
}

export function assertValidHolidayRegion(
  countryIso: string,
  subdivisionCode: string | null | undefined,
): void {
  const error = findHolidayRegionError(countryIso, subdivisionCode);
  if (error) {
    throw new BadRequestException({
      code: WORKSHOP_HOLIDAY_REGION_INVALID_CODE,
      message: error.message,
      field: error.field,
    });
  }
}
