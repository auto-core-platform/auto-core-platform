export type AddressColumns = {
  address_street: string | null;
  address_zip: string | null;
  address_city: string | null;
};

export function joinAddress(parts: Array<string | null>): string | null {
  const [street, zip, city] = parts.map((part) => part?.trim() ?? '');
  const place = [zip, city].filter(Boolean).join(' ');
  const line = [street, place].filter(Boolean).join(', ');
  return line === '' ? null : line;
}

function lineOf(from: AddressColumns): string | null {
  return joinAddress([
    from.address_street,
    from.address_zip,
    from.address_city,
  ]);
}

/** The site's own address, else the legal entity's: one rule for the booking mails and the booking page. */
export function bookingAddress(
  site: AddressColumns & { legal_entity: AddressColumns },
): AddressColumns {
  return lineOf(site) ? site : site.legal_entity;
}

export function bookingAddressLine(
  site: AddressColumns & { legal_entity: AddressColumns },
): string | null {
  return lineOf(bookingAddress(site));
}
