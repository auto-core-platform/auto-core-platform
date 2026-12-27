import { jest } from '@jest/globals';

type Where = { tenant_id: string };
type Args = { where: Where };

/** Rows per tenant; every fake query answers only for the `tenant_id` it was asked for. */
export type SetupRows = {
  legalEntities?: object[];
  profiles?: object[];
  revenueGroups?: object[];
  sites?: { id: string; is_active: boolean }[];
  staffedSiteIds?: string[];
  bay?: boolean;
  workshopOrder?: boolean;
  salesOrder?: boolean;
  invoice?: boolean;
};

export const AT_SELLER = {
  id: 'le-1',
  country_iso: 'AT',
  name: 'Autohaus GmbH',
  address_street: 'Ringstraße 1',
  address_zip: '1010',
  address_city: 'Wien',
  vat_id: 'ATU12345678',
  tax_number: null,
  payment_terms_days: 14,
  payment_terms_text: '14 Tage netto',
};

const rule = (sourceCategoryKey: string, taxRate: string, taxMode: string) => ({
  sourceCategoryKey,
  sourceCategoryLabel: sourceCategoryKey,
  revenueAccount: '4000',
  taxMode,
  taxRate,
  taxTreatment: 'automatic',
  buKey: null,
});

/** A profile that books labor and manual lines at the given rates plus the margin scheme. */
export function mappedProfile(rates: number[], legalEntityId = 'le-1') {
  return {
    legal_entity_id: legalEntityId,
    default_debtor_account: '20000',
    profile_code: null,
    version: 1,
    mapping_rules: [
      ...rates.flatMap((rate) =>
        ['labor', 'manual_line'].map((key) =>
          rule(key, rate.toFixed(2), 'STANDARD'),
        ),
      ),
      rule('vehicle_margin', '0.00', 'MARGIN_SCHEME'),
    ],
  };
}

export const COMPLETE_ROWS: SetupRows = {
  legalEntities: [AT_SELLER],
  profiles: [mappedProfile([20, 13, 10, 0])],
  sites: [{ id: 'site-1', is_active: true }],
  staffedSiteIds: ['site-1'],
  bay: true,
  workshopOrder: true,
  invoice: true,
};

const found = (flag: boolean | undefined) => (flag ? { id: 'row' } : null);

export function fakeSetupPrisma(tenants: Record<string, SetupRows>) {
  const rows = ({ where }: Args) => tenants[where.tenant_id] ?? {};
  const fake = <T>(answer: (r: SetupRows) => T) =>
    jest.fn((args: Args) => Promise.resolve(answer(rows(args))));
  return {
    legalEntity: { findMany: fake((r) => r.legalEntities ?? []) },
    legalEntityAccountingProfile: { findMany: fake((r) => r.profiles ?? []) },
    revenueGroup: { findMany: fake((r) => r.revenueGroups ?? []) },
    financeSettings: { findFirst: fake(() => null) },
    catalogItem: { findFirst: fake(() => null) },
    workshopTaskLineItem: { findFirst: fake(() => null) },
    invoiceItem: { findFirst: fake(() => null) },
    site: { findMany: fake((r) => r.sites ?? []) },
    siteMembership: {
      findMany: fake((r) =>
        (r.staffedSiteIds ?? []).map((site_id) => ({ site_id })),
      ),
    },
    bay: { findFirst: fake((r) => found(r.bay)) },
    workshopOrder: { findFirst: fake((r) => found(r.workshopOrder)) },
    salesOrder: { findFirst: fake((r) => found(r.salesOrder)) },
    invoice: { findFirst: fake((r) => found(r.invoice)) },
  };
}
