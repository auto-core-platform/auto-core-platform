import type { Prisma } from '@prisma/client';
import { escapeLike } from '../common/utils/like-escape.util.js';
import { normalizePhone } from '../customer/customer-phone.util.js';
import { foldSearchText } from '../search/phonetic.js';
import { maskIban } from './vendor-bank.js';

/** The one supplier search of the list and Strg+K (AUT-3706): every word on its own, numbers without separators. */

/** Part of the e-mail (domain) is found from 4 chars (AUT-1848). */
const EMAIL_CONTAINS_MIN_LENGTH = 4;
/** Shorter compacted numbers would match nearly every phone or address. */
const MIN_COMPACT_LENGTH = 4;
const MIN_IBAN_LENGTH = 6;
const MAX_TERMS = 8;

export type VendorSearchOptions = {
  /** Only for members who may see bank details (`vendor.bank.manage`). */
  iban: boolean;
};

export type VendorMatchField =
  'contact' | 'phone' | 'ownCustomerNumber' | 'vatId' | 'address' | 'iban';

export type VendorSearchMatch = { field: VendorMatchField; value: string };

function compact(value: string): string {
  return foldSearchText(value).replace(/[^a-z0-9]/g, '');
}

function searchTerms(text: string): string[] {
  return text.split(/\s+/).filter(Boolean).slice(0, MAX_TERMS);
}

/** Spellings of the whole input as one number: "+43 1 234-5", "AT61 1904 3002", "ATU 1234 5675". */
function numberKeys(text: string): string[] {
  if (!/\d/.test(text)) return [];
  const phone = /^[+\d\s/().-]+$/.test(text) ? normalizePhone(text) : null;
  return [...new Set([compact(text), phone ?? ''])].filter(
    (key) => key.length >= MIN_COMPACT_LENGTH,
  );
}

function ibanKey(text: string): string | null {
  const key = text.replace(/[\s.-]/g, '').toUpperCase();
  return key.length >= MIN_IBAN_LENGTH &&
    /^[A-Z0-9]+$/.test(key) &&
    /\d{4}/.test(key)
    ? key
    : null;
}

function keyContains(value: string): Prisma.VendorWhereInput {
  return { search_key: { contains: escapeLike(value) } };
}

function termConditions(term: string): Prisma.VendorWhereInput[] {
  const contains = {
    contains: escapeLike(term),
    mode: 'insensitive' as const,
  };
  const folded = foldSearchText(term);
  const joined = compact(term);
  return [
    { name: contains },
    { account_number: contains },
    ...(term.length >= EMAIL_CONTAINS_MIN_LENGTH ? [{ email: contains }] : []),
    ...(folded ? [keyContains(folded)] : []),
    ...(joined !== folded && joined.length >= MIN_COMPACT_LENGTH
      ? [keyContains(joined)]
      : []),
  ];
}

/** Contains-match over all identifiers: every word somewhere, or the whole input as one number. */
export function vendorSearchMatchWhere(
  text: string,
  options: VendorSearchOptions,
): Prisma.VendorWhereInput {
  const terms = searchTerms(text);
  const words =
    terms.length > 1
      ? [{ AND: terms.map((term) => ({ OR: termConditions(term) })) }]
      : termConditions(terms[0] ?? text);
  const iban = options.iban ? ibanKey(text) : null;
  return {
    OR: [
      ...words,
      ...numberKeys(text).map(keyContains),
      ...(iban
        ? [{ iban: { contains: iban, mode: 'insensitive' as const } }]
        : []),
    ],
  };
}

/** Columns a result needs; the bank account is read only for members who may see it. */
export function vendorSearchSelect(options: VendorSearchOptions) {
  return {
    id: true,
    name: true,
    email: true,
    account_number: true,
    phone: true,
    contacts: true,
    own_customer_number: true,
    vat_id: true,
    address_street: true,
    address_zip: true,
    address_city: true,
    iban: options.iban,
  } as const;
}

const MATCH_LABELS: Record<'de' | 'en', Record<VendorMatchField, string>> = {
  de: {
    contact: 'Ansprechpartner',
    phone: 'Telefon',
    ownCustomerNumber: 'Unsere Kundennr.',
    vatId: 'UID',
    address: 'Adresse',
    iban: 'IBAN',
  },
  en: {
    contact: 'Contact',
    phone: 'Phone',
    ownCustomerNumber: 'Our customer no.',
    vatId: 'VAT ID',
    address: 'Address',
    iban: 'IBAN',
  },
};

export function vendorMatchText(
  match: VendorSearchMatch,
  lang: 'de' | 'en',
): string {
  return `${MATCH_LABELS[lang][match.field]} ${match.value}`;
}

export type VendorSearchRow = {
  name: string;
  phone?: string | null;
  contacts?: Prisma.JsonValue;
  own_customer_number?: string | null;
  vat_id?: string | null;
  address_street?: string | null;
  address_zip?: string | null;
  address_city?: string | null;
  iban?: string | null;
};

function contactsOf(value: Prisma.JsonValue | undefined) {
  return (Array.isArray(value) ? value : []).flatMap((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    const { name, phone } = entry;
    return typeof name === 'string'
      ? [{ name, phone: typeof phone === 'string' ? phone : null }]
      : [];
  });
}

/** Searchable values besides name, e-mail and creditor number, which every result already shows. */
function matchCandidates(
  row: VendorSearchRow,
  options: VendorSearchOptions,
): (VendorSearchMatch & { keys: string[] })[] {
  const candidate = (
    field: VendorMatchField,
    value: string | null | undefined,
    keys: (string | null)[] = [],
  ) =>
    value
      ? [{ field, value, keys: [value, ...keys.filter((key) => key !== null)] }]
      : [];
  const address = [
    row.address_street,
    [row.address_zip, row.address_city].filter(Boolean).join(' '),
  ]
    .filter(Boolean)
    .join(', ');
  return [
    ...contactsOf(row.contacts).flatMap((contact) => [
      ...candidate('contact', contact.name),
      ...candidate(
        'contact',
        contact.phone &&
          [contact.name, contact.phone].filter(Boolean).join(', '),
        [contact.phone, normalizePhone(contact.phone)],
      ),
    ]),
    ...candidate('phone', row.phone, [normalizePhone(row.phone)]),
    ...candidate('ownCustomerNumber', row.own_customer_number),
    ...candidate('vatId', row.vat_id),
    ...candidate('address', address),
    ...(options.iban ? candidate('iban', row.iban) : []),
  ];
}

/** Why a hit matches, when the name alone does not explain it; `null` otherwise. */
export function vendorSearchMatch(
  row: VendorSearchRow,
  text: string,
  options: VendorSearchOptions,
): VendorSearchMatch | null {
  const name = foldSearchText(row.name);
  const open = searchTerms(text).filter(
    (term) => !name.includes(foldSearchText(term)),
  );
  if (open.length === 0) return null;
  const whole = numberKeys(text);
  const wanted = [...whole, ...open.map(compact)].filter(Boolean);
  const candidates = matchCandidates(row, options);
  for (const key of wanted) {
    const hit = candidates.find((candidate) =>
      candidate.keys.some((value) => compact(value).includes(key)),
    );
    // A result never carries the full account number (recent hits are kept in the browser).
    if (hit) {
      const value = hit.field === 'iban' ? maskIban(hit.value) : hit.value;
      return { field: hit.field, value };
    }
  }
  return null;
}
