import { isBmdProfileCode } from '../accounting-profile/bmd-profile.codes.js';
import {
  isDatevProfileCode,
  isRzlProfileCode,
} from '../accounting-profile/accounting-profile.codes.js';
import type { AccountingExportBlocker } from './accounting-export.types.js';

const PROFILE_LABEL = {
  DE: 'DATEV (Germany)',
  AT: 'RZL or BMD (Austria)',
} as const;

const COUNTRY_LABEL = { DE: 'Germany', AT: 'Austria' } as const;

function profileCountry(profileCode: string | null): 'DE' | 'AT' | null {
  if (isDatevProfileCode(profileCode)) {
    return 'DE';
  }
  if (isRzlProfileCode(profileCode) || isBmdProfileCode(profileCode)) {
    return 'AT';
  }
  return null;
}

/**
 * One tenant-wide blocker when the profile's country (DATEV: DE, RZL/BMD: AT)
 * differs from the legal entity's country. No profile or an unknown code: none.
 */
export function exportProfileCountryMismatch(
  profileCode: string | null,
  entityCountryIso: string,
): AccountingExportBlocker | null {
  const country = profileCountry(profileCode);
  if (!country || country === entityCountryIso) {
    return null;
  }
  const entityCountry =
    COUNTRY_LABEL[entityCountryIso as keyof typeof COUNTRY_LABEL] ??
    entityCountryIso;
  const wanted = entityCountryIso === 'DE' ? 'DATEV' : 'RZL or BMD';
  return {
    code: 'EXPORT_PROFILE_COUNTRY_MISMATCH',
    message: `Export profile ${PROFILE_LABEL[country]} does not match the legal entity in ${entityCountry}. Choose ${wanted}.`,
  };
}
