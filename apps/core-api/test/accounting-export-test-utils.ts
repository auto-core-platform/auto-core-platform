import type { INestApplication } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import {
  FIXED_SOURCE_CATEGORY_KEYS,
  revenueGroupSourceCategoryKey,
} from '../src/finance/accounting-profile/accounting-profile.types.js';
import { createTenantAwarePrisma } from './tenant-test-utils.js';
import { seedTenantLockDate } from './fiscal-lock-test-utils.js';
import { backdateIssuedInvoice } from './invoice-date-test-utils.js';

export function buildDeMappingRules(
  taxRate = '19.00',
  revenueGroups: {
    id: number;
    name: string;
    tax_rate: { toString(): string };
  }[] = [],
) {
  const revenueGroupRules = revenueGroups.map((group) => ({
    sourceCategoryKey: revenueGroupSourceCategoryKey(group.id),
    sourceCategoryLabel: group.name,
    taxMode: 'STANDARD' as const,
    taxRate: Number.parseFloat(group.tax_rate.toString()).toFixed(2),
    revenueAccount: '8400',
    taxTreatment: 'automatic' as const,
  }));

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
    ...revenueGroupRules,
  ];
}

export async function seedDeAccountingExportProfile(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  options: {
    isEnabled?: boolean;
    serializerParams?: Prisma.InputJsonObject;
  } = {},
) {
  const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
  const revenueGroups = await tenantPrisma.revenueGroup.findMany({
    where: { tenant_id: tenantId },
    orderBy: { id: 'asc' },
  });
  const mappingRules = buildDeMappingRules('19.00', revenueGroups);

  return tenantPrisma.legalEntityAccountingProfile.upsert({
    where: {
      tenant_id_legal_entity_id: {
        tenant_id: tenantId,
        legal_entity_id: legalEntityId,
      },
    },
    update: {
      mapping_rules: mappingRules,
      advisor_number: '12345',
      client_number: '1',
      account_length: 4,
      fiscal_year_start_month: 1,
      default_debtor_account: '1000',
      profile_code: 'ACP-DATEV-DE-EUR-1',
      format_version: 'EXTF-700-Buchungsstapel-13',
      chart: 'SKR03',
      is_enabled: options.isEnabled ?? false,
      ...(options.serializerParams
        ? { serializer_params: options.serializerParams }
        : {}),
    },
    create: {
      tenant_id: tenantId,
      legal_entity_id: legalEntityId,
      profile_code: 'ACP-DATEV-DE-EUR-1',
      format_version: 'EXTF-700-Buchungsstapel-13',
      chart: 'SKR03',
      advisor_number: '12345',
      client_number: '1',
      account_length: 4,
      fiscal_year_start_month: 1,
      default_debtor_account: '1000',
      mapping_rules: mappingRules,
      is_enabled: options.isEnabled ?? false,
      ...(options.serializerParams
        ? { serializer_params: options.serializerParams }
        : {}),
    },
  });
}

export async function closeFinancePeriod(
  prisma: PrismaService,
  tenantId: string,
  lockDate: string,
) {
  const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
  const currentYear = new Date().getFullYear();
  const settings = await tenantPrisma.financeSettings.upsert({
    where: { tenant_id: tenantId },
    update: { lock_date: new Date(`${lockDate}T23:59:59.999Z`) },
    create: {
      tenant_id: tenantId,
      fiscal_year_start_month: 1,
      lock_date: new Date(`${lockDate}T23:59:59.999Z`),
      next_invoice_number: 1001,
      invoice_prefix: `RE-${currentYear}-`,
      next_sales_order_number: 1001,
      sales_order_prefix: `SO-${currentYear}-`,
      next_workshop_order_number: 1,
      workshop_order_prefix: `WO-${currentYear}-`,
    },
  });
  // The export reads the lock of each legal entity (AUT-2881), so every entity gets it.
  await seedTenantLockDate(
    tenantPrisma,
    tenantId,
    new Date(`${lockDate}T23:59:59.999Z`),
  );
  return settings;
}

export async function createAccountingExportInvoice(
  context: {
    app: INestApplication;
    tenantPrisma: PrismaService;
    authToken: string;
    customerId: string;
    catalogItemId: string;
  },
  input: {
    quantity: number;
    unitPrice: number;
    invoiceDate: string;
    siteId: string;
    legalEntityId: string;
    /** Number of equal positions on the order; one when unset. */
    lineCount?: number;
  },
) {
  const { app, tenantPrisma, authToken, customerId, catalogItemId } = context;
  const { quantity, unitPrice, invoiceDate, siteId, legalEntityId } = input;
  const item = {
    catalog_item_id: catalogItemId,
    description: 'Brake Disc',
    quantity,
    unit_price: unitPrice,
  };
  const orderRes = await request(app.getHttpServer())
    .post('/api/sales-orders')
    .set('Authorization', `Bearer ${authToken}`)
    .send({
      customer_id: customerId,
      items: Array.from({ length: input.lineCount ?? 1 }, () => item),
    })
    .expect(201);

  // Pin the standard rate of the entity's country (DE 19 %, otherwise 20 %): the
  // API only accepts the rates of the legal entity country.
  const entity = await tenantPrisma.legalEntity.findFirstOrThrow({
    where: { id: legalEntityId },
    select: { country_iso: true },
  });
  await tenantPrisma.salesOrderItem.updateMany({
    where: { sales_order_id: orderRes.body.id },
    data: { tax_rate: entity.country_iso === 'DE' ? 19 : 20 },
  });

  await tenantPrisma.salesOrder.updateMany({
    where: { id: orderRes.body.id },
    data: { status: 'CONFIRMED' },
  });

  const invoiceRes = await request(app.getHttpServer())
    .post(`/api/sales-orders/${orderRes.body.id}/create-invoice`)
    .set('Authorization', `Bearer ${authToken}`)
    .expect(201);

  await tenantPrisma.invoice.updateMany({
    where: { id: invoiceRes.body.id },
    data: {
      site_id: siteId,
      legal_entity_id: legalEntityId,
    },
  });

  const finalized = await request(app.getHttpServer())
    .put(`/api/sales/invoices/${invoiceRes.body.id}/finalize`)
    .set('Authorization', `Bearer ${authToken}`);

  if (finalized.status !== 200) {
    throw new Error(
      `Invoice finalize failed (${finalized.status}): ${JSON.stringify(finalized.body)}`,
    );
  }

  await backdateIssuedInvoice(tenantPrisma, invoiceRes.body.id, invoiceDate);

  return finalized.body as { id: string };
}

export async function openAccountingExportFinancePeriod(
  tenantPrisma: PrismaService,
  tenantId: string,
) {
  const currentYear = new Date().getFullYear();
  await tenantPrisma.financeSettings.upsert({
    where: { tenant_id: tenantId },
    update: { lock_date: null },
    create: {
      tenant_id: tenantId,
      fiscal_year_start_month: 1,
      lock_date: null,
      next_invoice_number: 1001,
      invoice_prefix: `RE-${currentYear}-`,
      next_sales_order_number: 1001,
      sales_order_prefix: `SO-${currentYear}-`,
      next_workshop_order_number: 1,
      workshop_order_prefix: `WO-${currentYear}-`,
    },
  });
  await seedTenantLockDate(tenantPrisma, tenantId, null);
}

/** The bytes of a generated export file. */
export async function downloadAccountingExport(
  app: INestApplication,
  exportId: string,
  authToken: string,
): Promise<Buffer> {
  const file = await request(app.getHttpServer())
    .get(`/api/finance/accounting-exports/${exportId}/download`)
    .set('Authorization', `Bearer ${authToken}`)
    .buffer(true)
    .parse((response, callback) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => callback(null, Buffer.concat(chunks)));
    })
    .expect(200);
  return file.body as Buffer;
}
