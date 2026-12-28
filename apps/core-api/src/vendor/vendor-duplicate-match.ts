import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { foldSearchText, phoneticCodes } from '../search/phonetic.js';
import type { VendorMatchReason } from './vendor-duplicate.js';
import { normalizeVendorVatId } from './vendor-tax-identity.validation.js';

const DUPLICATE_CANDIDATE_LIMIT = 5;

/** Dotted or spaced spellings of legal forms, which splitting into words would tear apart. */
const DOTTED_LEGAL_FORMS =
  /\b(ges\.?\s?m\.?\s?b\.?\s?h\b|g\.\s?m\.\s?b\.\s?h\b|e\.\s?u\b|e\.\s?k\b)\.?/g;

const LEGAL_FORMS = new Set(
  'gmbh gesmbh mbh ag kg og ohg keg ug se eu ek co ltd inc llc srl sro kft doo bv'.split(
    ' ',
  ),
);

/** The words that tell companies apart: folded (umlauts), without legal form. */
function coreWords(name: string): string[] {
  const words = foldSearchText(name)
    .replace(DOTTED_LEGAL_FORMS, ' ')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  const core = words.filter((word) => !LEGAL_FORMS.has(word));
  return core.length ? core : words;
}

/** Equal for names that differ only in umlaut spelling, legal form, punctuation or word order. */
export function vendorNameKey(name: string): string {
  return coreWords(name).sort().join(' ');
}

export type VendorDuplicateProbe = {
  name?: string | null;
  email?: string | null;
  vatId?: string | null;
  /** Only pass it for a caller who may see bank details. */
  iban?: string | null;
  excludeId?: string | null;
};

export type VendorDuplicateCandidate = {
  id: string;
  name: string;
  accountNumber: string | null;
  matchedOn: VendorMatchReason[];
};

type Wanted = {
  name?: string;
  nameKey?: string;
  email?: string;
  vatId?: string;
  iban?: string;
};

function toWanted(probe: VendorDuplicateProbe): Wanted {
  const name = probe.name?.trim();
  return {
    name: name?.toLowerCase() || undefined,
    nameKey: (name && vendorNameKey(name)) || undefined,
    email: probe.email?.trim().toLowerCase() || undefined,
    vatId: normalizeVendorVatId(probe.vatId) ?? undefined,
    iban: probe.iban?.replace(/\s+/g, '').toUpperCase() || undefined,
  };
}

/** Database pre-filter, a superset of the matches; `reasonsFor` decides. */
function toMatchers(wanted: Wanted): Prisma.VendorWhereInput[] {
  const matchers: Prisma.VendorWhereInput[] = [];
  const { name, email, vatId, iban } = wanted;
  if (name) matchers.push({ name: { equals: name, mode: 'insensitive' } });
  // AUT-1250: the stored codes find umlaut spellings and any word order.
  const codes = phoneticCodes([wanted.nameKey]);
  if (codes.length) {
    matchers.push({
      AND: codes.map((code) => ({ phonetic_codes: { has: code } })),
    });
  }
  if (email) matchers.push({ email: { equals: email, mode: 'insensitive' } });
  if (vatId) matchers.push({ vat_id: { equals: vatId, mode: 'insensitive' } });
  if (iban) matchers.push({ iban });
  return matchers;
}

type Row = {
  id: string;
  name: string;
  email: string | null;
  account_number: string | null;
  vat_id: string | null;
  iban: string | null;
};

function nameReason(row: Row, wanted: Wanted): VendorMatchReason[] {
  if (wanted.name === undefined) return [];
  if (row.name.trim().toLowerCase() === wanted.name) return ['name'];
  return vendorNameKey(row.name) === wanted.nameKey ? ['similarName'] : [];
}

function reasonsFor(row: Row, wanted: Wanted): VendorMatchReason[] {
  const reasons = nameReason(row, wanted);
  if (wanted.email && row.email?.trim().toLowerCase() === wanted.email) {
    reasons.push('email');
  }
  if (wanted.vatId && normalizeVendorVatId(row.vat_id) === wanted.vatId) {
    reasons.push('vatId');
  }
  if (wanted.iban && row.iban === wanted.iban) reasons.push('iban');
  return reasons;
}

/** Same UID or IBAN is the strongest sign and must survive the candidate limit. */
const rank = ({ matchedOn }: VendorDuplicateCandidate) =>
  matchedOn.some((reason) => reason === 'vatId' || reason === 'iban') ? 0 : 1;

/** Vendors of one tenant, active or not, that look like the probed one. */
export async function findVendorDuplicates(
  prisma: PrismaService,
  tenantId: string,
  probe: VendorDuplicateProbe,
): Promise<VendorDuplicateCandidate[]> {
  const wanted = toWanted(probe);
  const matchers = toMatchers(wanted);
  if (!matchers.length) return [];
  // No row cap: the pre-filter is wider than the match, and a cap could drop the vendor with the same IBAN.
  const rows = await prisma.vendor.findMany({
    where: {
      tenant_id: tenantId,
      OR: matchers,
      ...(probe.excludeId ? { id: { not: probe.excludeId } } : {}),
    },
    select: {
      id: true,
      name: true,
      email: true,
      account_number: true,
      vat_id: true,
      iban: true,
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  return rows
    .map((row) => ({
      id: row.id,
      name: row.name,
      accountNumber: row.account_number,
      matchedOn: reasonsFor(row, wanted),
    }))
    .filter((candidate) => candidate.matchedOn.length > 0)
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, DUPLICATE_CANDIDATE_LIMIT);
}
