import type { Prisma } from '@prisma/client';

/** What the caller holds beyond `site.read`. */
export type SiteDetailAccess = { legalEntity: boolean; memberships: boolean };

/** Needs `legal_entity.read`: tax, bank and register data of the company. */
const LEGAL_ENTITY_BILLING_SELECT = {
  address_street: true,
  address_line2: true,
  address_zip: true,
  address_city: true,
  tax_number: true,
  vat_id: true,
  iban: true,
  bic: true,
  bank_name: true,
  registration_number: true,
  registration_court: true,
} satisfies Prisma.LegalEntitySelect;

/** Needs `site.membership.read`: who works at the site, with e-mail address. */
const MEMBERSHIPS_SELECT = {
  select: {
    id: true,
    user_id: true,
    is_active: true,
    user: {
      select: { id: true, email: true, firstName: true, lastName: true },
    },
  },
} satisfies Prisma.Site$membershipsArgs;

/** AUT-3396: `GET /sites/:id` names every field; relations the caller may not read are not loaded. */
export function siteDetailSelect(access: SiteDetailAccess) {
  return {
    id: true,
    code: true,
    name: true,
    address_street: true,
    address_city: true,
    address_zip: true,
    address_country: true,
    timezone: true,
    is_active: true,
    legal_entity_id: true,
    legal_entity: {
      select: {
        id: true,
        name: true,
        country_iso: true,
        ...(access.legalEntity ? LEGAL_ENTITY_BILLING_SELECT : {}),
      },
    },
    openingHours: {
      select: {
        weekday: true,
        is_closed: true,
        open_time: true,
        close_time: true,
        break_start: true,
        break_end: true,
      },
      orderBy: { weekday: 'asc' },
    },
    memberships: access.memberships ? MEMBERSHIPS_SELECT : false,
  } satisfies Prisma.SiteSelect;
}
