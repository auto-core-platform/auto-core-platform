import type { PrismaService } from '../src/prisma/prisma.service.js';
import { createTenantAwarePrisma } from './tenant-test-utils.js';
import { FIXED_SOURCE_CATEGORY_KEYS } from '../src/finance/accounting-profile/accounting-profile.types.js';

function buildDefaultMappingRules(
  taxRate: string,
  includeVehicleMargin = false,
) {
  return [
    {
      sourceCategoryKey: FIXED_SOURCE_CATEGORY_KEYS.MANUAL_LINE,
      sourceCategoryLabel: 'Manual invoice lines',
      taxMode: 'STANDARD',
      taxRate,
      revenueAccount: '8400',
      taxTreatment: 'automatic',
    },
    {
      sourceCategoryKey: FIXED_SOURCE_CATEGORY_KEYS.LABOR,
      sourceCategoryLabel: 'Labor / workshop services',
      taxMode: 'STANDARD',
      taxRate,
      revenueAccount: '8500',
      taxTreatment: 'automatic',
    },
    ...(includeVehicleMargin
      ? [
          {
            sourceCategoryKey: FIXED_SOURCE_CATEGORY_KEYS.VEHICLE_MARGIN,
            sourceCategoryLabel: 'Vehicle margin scheme',
            taxMode: 'MARGIN_SCHEME',
            taxRate: '0.00',
            revenueAccount: '8600',
            taxTreatment: 'automatic',
          },
        ]
      : []),
  ];
}

export async function seedReadySellerAndAccountingProfile(
  prisma: PrismaService,
  tenantId: string,
  options: {
    countryIso?: 'AT' | 'DE';
    taxRate?: string;
    includeVehicleMargin?: boolean;
  } = {},
) {
  const countryIso = options.countryIso ?? 'AT';
  const taxRate = options.taxRate ?? '20.00';
  const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
  // The tenant's oldest entity, i.e. the one createTestTenant seeds. Without an
  // order Postgres returns whichever row comes first physically, so a suite that
  // adds its own entity first (accounting-export-readiness adds a DE one) could
  // get that entity back and overwrite its address and mapping rules.
  const entity = await tenantPrisma.legalEntity.findFirstOrThrow({
    where: { tenant_id: tenantId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });

  await tenantPrisma.legalEntity.update({
    where: { id: entity.id },
    data: {
      address_street: 'Hauptstraße 1',
      address_zip: '1010',
      address_city: 'Wien',
      vat_id: countryIso === 'AT' ? 'ATU12345678' : null,
      tax_number: countryIso === 'DE' ? '27/010/12345' : null,
      payment_terms_days: 14,
      payment_terms_text: 'Zahlbar innerhalb von 14 Tagen.',
    },
  });

  const mappingRules = buildDefaultMappingRules(
    taxRate,
    options.includeVehicleMargin,
  );

  const profile = await tenantPrisma.legalEntityAccountingProfile.upsert({
    where: {
      tenant_id_legal_entity_id: {
        tenant_id: tenantId,
        legal_entity_id: entity.id,
      },
    },
    update: {
      mapping_rules: mappingRules,
    },
    create: {
      tenant_id: tenantId,
      legal_entity_id: entity.id,
      profile_code: 'ACP-DATEV-DE-EUR-1',
      format_version: 'EXTF-700-Buchungsstapel-13',
      advisor_number: '12345',
      client_number: '1',
      account_length: 4,
      default_debtor_account: '1000',
      mapping_rules: mappingRules,
    },
  });

  return { entity, profile };
}

export async function seedInvoiceReadyCustomer(
  prisma: PrismaService,
  tenantId: string,
) {
  const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
  return tenantPrisma.customer.create({
    data: {
      tenant_id: tenantId,
      first_name: 'Max',
      last_name: 'Mustermann',
      email: 'max@example.com',
      address_street: 'Kundenstraße 2',
      address_zip: '1020',
      address_city: 'Wien',
      address_country: 'AT',
      type: 'PRIVATE',
      // AUT-4520: a new company's customers pay "sofort"; these specs test payment terms in days.
      payment_mode: 'ON_ACCOUNT',
    },
  });
}

/** The lines of a stored draft as `PATCH /api/sales/invoices/:id` takes them. */
export function draftItemPayload(
  items: ReadonlyArray<{
    description: string;
    quantity: unknown;
    unit_price: unknown;
    tax_rate: unknown;
  }>,
) {
  return items.map((item) => ({
    description: item.description,
    quantity: Number(item.quantity),
    unitPrice: Number(item.unit_price),
    taxRate: Number(item.tax_rate),
  }));
}
