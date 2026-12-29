import type { LoanerTermsVersion, Prisma } from '@prisma/client';
import { LOANER_RETENTION_SELECT } from './loaner-driver-retention.js';

/** AUT-3992: loan terms as they applied at hand-over, frozen on the booking. */
export type LoanerTermsSnapshot = {
  version: number;
  language: 'de' | 'en';
  /** The approved text, filled in except `{drivers}`: names follow the driver retention (AUT-3990). */
  text: string;
  returnPlace: string | null;
  deductibleCents: number | null;
  dailyRateCents: number | null;
  freeKm: number | null;
  pricePerKmCents: number | null;
  insuranceNote: string | null;
};

const DEFAULT_RETENTION_MONTHS = { AT: 13, DE: 12 } as const;

const FRAGMENTS = {
  de: {
    yes: 'ja',
    no: 'nein',
    none: 'keine',
    accidentPhone: 'die Werkstatt',
    fuelSurcharge: (amount: string) => ` + ${amount} Aufwand`,
    processingFee: (amount: string) =>
      ` Für die Bearbeitung je Strafzettel verrechnen wir ${amount}.`,
  },
  en: {
    yes: 'yes',
    no: 'no',
    none: 'none',
    accidentPhone: 'the workshop',
    fuelSurcharge: (amount: string) => ` + ${amount} handling`,
    processingFee: (amount: string) =>
      ` We charge ${amount} for handling each fine.`,
  },
} as const;

export function termsLanguage(value: string): 'de' | 'en' {
  return value === 'en' ? 'en' : 'de';
}

export function formatTermsMoney(cents: number, language: 'de' | 'en'): string {
  return new Intl.NumberFormat(language === 'de' ? 'de-AT' : 'en-IE', {
    style: 'currency',
    currency: 'EUR',
  }).format(cents / 100);
}

/** Fills `{name}` placeholders of the approved text; unknown ones stay visible so the operator sees them. */
export function resolveTermsText(
  version: LoanerTermsVersion,
  input: { countries: string | null; retentionMonths: number },
): string {
  const language = termsLanguage(version.language);
  const copy = FRAGMENTS[language];
  const money = (cents: number | null, wrap: (amount: string) => string) =>
    cents ? wrap(formatTermsMoney(cents, language)) : '';
  const values: Record<string, string> = {
    countries: input.countries || copy.none,
    accidentPhone: version.accident_phone || copy.accidentPhone,
    fuelSurcharge: money(version.fuel_surcharge_cents, copy.fuelSurcharge),
    processingFee: money(version.fine_processing_cents, copy.processingFee),
    vignette: version.vignette ? copy.yes : copy.no,
    casco: version.casco ? copy.yes : copy.no,
    retentionMonths: String(input.retentionMonths),
  };
  return version.body.replace(
    /\{(\w+)\}/g,
    (match, key: string) => values[key] ?? match,
  );
}

export const LOANER_TERMS_BOOKING_SELECT = {
  id: true,
  agreed_daily_rate_cents: true,
  abroad_allowed: true,
  abroad_countries: true,
  customer: {
    select: {
      first_name: true,
      last_name: true,
      company_name: true,
      address_street: true,
      address_zip: true,
      address_city: true,
    },
  },
  loaner_vehicle: {
    select: {
      insurance_note: true,
      site: {
        select: {
          legal_entity_id: true,
          ...LOANER_RETENTION_SELECT.site.select,
        },
      },
    },
  },
} as const;

export type LoanerTermsBooking = Prisma.LoanerBookingGetPayload<{
  select: typeof LOANER_TERMS_BOOKING_SELECT;
}>;

type Address = {
  address_street: string | null;
  address_zip: string | null;
  address_city: string | null;
};

/** "Name, address", leaving out what is not (or no longer) stored. */
function nameAndAddress(name: string | null, address: Address): string {
  const city = [address.address_zip, address.address_city]
    .filter(Boolean)
    .join(' ');
  return [name, address.address_street, city].filter(Boolean).join(', ');
}

/**
 * Who may drive, read when the protocol is shown or signed: the drivers of the hand-over (AUT-3990), so a
 * purged driver does not live on in the frozen text. Before the hand-over only the customer is known.
 */
export function namedDrivers(booking: {
  customer: Address & {
    first_name: string | null;
    last_name: string | null;
    company_name: string | null;
  };
  drivers: (Address & { is_customer: boolean; name: string | null })[];
}): string {
  const { customer, drivers } = booking;
  const borrower = nameAndAddress(
    [customer.first_name, customer.last_name].filter(Boolean).join(' ') ||
      customer.company_name,
    customer,
  );
  if (drivers.length === 0) return borrower;
  return drivers
    .map((driver) =>
      driver.is_customer ? borrower : nameAndAddress(driver.name, driver),
    )
    .filter(Boolean)
    .join('; ');
}

export function withNamedDrivers(
  terms: LoanerTermsSnapshot | null,
  drivers: string,
): LoanerTermsSnapshot | null {
  return (
    terms && { ...terms, text: terms.text.replace(/\{drivers\}/g, drivers) }
  );
}

export function buildTermsSnapshot(
  version: LoanerTermsVersion,
  booking: LoanerTermsBooking,
): LoanerTermsSnapshot {
  const entity = booking.loaner_vehicle.site.legal_entity;
  return {
    version: version.version,
    language: termsLanguage(version.language),
    text: resolveTermsText(version, {
      countries: booking.abroad_allowed ? booking.abroad_countries : null,
      retentionMonths:
        entity.loaner_driver_retention_months ??
        DEFAULT_RETENTION_MONTHS[entity.country_iso],
    }),
    returnPlace: version.return_place,
    deductibleCents: version.deductible_cents,
    dailyRateCents: booking.agreed_daily_rate_cents,
    freeKm: version.free_km,
    pricePerKmCents: version.price_per_km_cents,
    insuranceNote: booking.loaner_vehicle.insurance_note,
  };
}

export function readTermsSnapshot(
  value: Prisma.JsonValue | null | undefined,
): LoanerTermsSnapshot | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as unknown as LoanerTermsSnapshot;
}

export function findCurrentTerms(
  db: Pick<Prisma.TransactionClient, 'loanerTermsVersion'>,
  tenantId: string,
  legalEntityId: string,
): Promise<LoanerTermsVersion | null> {
  return db.loanerTermsVersion.findFirst({
    where: { tenant_id: tenantId, legal_entity_id: legalEntityId },
    orderBy: { version: 'desc' },
  });
}

/** Freezes the approved terms on a booking at hand-over; without approved terms nothing is stored. */
export async function freezeLoanerTerms(
  tx: Prisma.TransactionClient,
  tenantId: string,
  bookingId: string,
): Promise<void> {
  const version = await tx.loanerTermsVersion.findFirst({
    where: {
      tenant_id: tenantId,
      legal_entity: {
        sites: {
          some: {
            loanerVehicles: { some: { bookings: { some: { id: bookingId } } } },
          },
        },
      },
    },
    orderBy: { version: 'desc' },
  });
  if (!version) return;
  const booking = await tx.loanerBooking.findFirstOrThrow({
    where: { tenant_id: tenantId, id: bookingId },
    select: LOANER_TERMS_BOOKING_SELECT,
  });
  await tx.loanerBooking.updateMany({
    where: { tenant_id: tenantId, id: bookingId },
    data: {
      terms_snapshot: buildTermsSnapshot(version, booking),
    },
  });
}
