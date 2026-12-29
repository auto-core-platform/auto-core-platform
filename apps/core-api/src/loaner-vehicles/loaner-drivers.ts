import { siteDay } from '../common/i18n/vienna-date-time.js';
import type { LoanerHandOverDriverDto } from './dto/loaner-driver.dto.js';
import {
  loanerAbroadCountriesRequiredException,
  loanerDriverDetailsRequiredException,
  loanerLicenceExpiredException,
  loanerLicenceValidityRequiredException,
} from './loaner.errors.js';

/** Name and address of a driver; all null for the customer, whose data is on the customer record. */
function driverIdentity(driver: LoanerHandOverDriverDto, isCustomer: boolean) {
  if (isCustomer) {
    return {
      name: null,
      address_street: null,
      address_zip: null,
      address_city: null,
      address_country: null,
    };
  }
  const { name, addressStreet, addressZip, addressCity } = driver;
  if (!name || !addressStreet || !addressZip || !addressCity) {
    throw loanerDriverDetailsRequiredException();
  }
  return {
    name,
    address_street: addressStreet,
    address_zip: addressZip,
    address_city: addressCity,
    address_country: driver.addressCountry || null,
  };
}

/** A licence is still valid on its expiry day, counted in the workshop time zone. */
function driverLicence(driver: LoanerHandOverDriverDto, handOverDay: string) {
  const noExpiry = driver.licenceNoExpiry === true;
  const validUntil = noExpiry ? undefined : driver.licenceValidUntil;
  if (!noExpiry && !validUntil) throw loanerLicenceValidityRequiredException();
  if (validUntil && validUntil < handOverDay) {
    throw loanerLicenceExpiredException(validUntil);
  }
  return {
    licence_class: driver.licenceClass || null,
    licence_valid_until: validUntil
      ? new Date(`${validUntil}T00:00:00.000Z`)
      : null,
    licence_no_expiry: noExpiry,
  };
}

/** Rows to store for a hand-over; throws when a driver is incomplete or a licence expired (AUT-3990). */
export function buildLoanerDriverRows(
  drivers: LoanerHandOverDriverDto[],
  handedOverAt: Date,
) {
  const day = siteDay(handedOverAt);
  return drivers.map((driver, position) => {
    const isCustomer = position === 0 && driver.isCustomer === true;
    return {
      position,
      is_customer: isCustomer,
      ...driverIdentity(driver, isCustomer),
      ...driverLicence(driver, day),
    };
  });
}

/** The countries of a permitted trip abroad; none when it is not permitted. */
export function loanerAbroadColumns(dto: {
  abroadAllowed?: boolean;
  abroadCountries?: string;
}) {
  if (!dto.abroadAllowed) {
    return { abroad_allowed: false, abroad_countries: null };
  }
  if (!dto.abroadCountries) throw loanerAbroadCountriesRequiredException();
  return { abroad_allowed: true, abroad_countries: dto.abroadCountries };
}
