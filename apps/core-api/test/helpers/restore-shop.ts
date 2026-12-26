/** AUT-4264: a synthetic shop with an issued invoice, a payment, stock and a signed document. */
import { PrismaService } from '../../src/prisma/prisma.service.js';
import {
  createTenantAwarePrisma,
  createTestTenant,
  resolveTestMainSiteId,
} from '../tenant-test-utils.js';

export type Shop = { tenantId: string; db: PrismaService; stockId: string };
export async function seedShop(
  prisma: PrismaService,
  name: string,
): Promise<Shop> {
  const { tenantId } = await createTestTenant(prisma, name);
  const db = createTenantAwarePrisma(prisma, tenantId);
  const siteId = await resolveTestMainSiteId(prisma, tenantId);
  const { id: legalEntityId } = await db.legalEntity.findFirstOrThrow({
    where: { tenant_id: tenantId },
    select: { id: true },
  });
  const customer = await db.customer.create({
    data: {
      tenant_id: tenantId,
      type: 'PRIVATE',
      first_name: 'Synthetic',
      last_name: name,
    },
  });
  const invoice = await db.invoice.create({
    data: {
      tenant_id: tenantId,
      customer_id: customer.id,
      site_id: siteId,
      legal_entity_id: legalEntityId,
      invoice_number: `RE-${name}-1`,
      status: 'ISSUED',
      due_date: new Date(),
      total_net: 100,
      total_tax: 20,
      total_gross: 120,
    },
  });
  await db.payment.create({
    data: {
      tenant_id: tenantId,
      invoice_id: invoice.id,
      site_id: siteId,
      legal_entity_id: legalEntityId,
      status: 'SETTLED',
      method: 'CASH',
      amount: 50,
      currency: 'EUR',
      idempotency_key: `${name}-pay`,
      request_hash: 'h',
    },
  });
  const item = await db.catalogItem.create({
    data: {
      tenant_id: tenantId,
      sku: `${name}-SKU`,
      name: 'Synthetic part',
      retail_price: 10,
    },
  });
  const location = await db.storageLocation.create({
    data: {
      tenant_id: tenantId,
      site_id: siteId,
      code: `${name}-L1`,
      name: 'Shelf',
      type: 'shelf',
    },
  });
  const stock = await db.inventoryStock.create({
    data: {
      tenant_id: tenantId,
      site_id: siteId,
      catalog_item_id: item.id,
      location_id: location.id,
      quantity_on_hand: 7,
    },
  });
  await db.inventoryTransaction.create({
    data: {
      tenant_id: tenantId,
      site_id: siteId,
      item_id: item.id,
      location_id: location.id,
      quantity: 7,
      type: 'PURCHASE_RECEIPT',
    },
  });
  await signDocument(db, tenantId, siteId, legalEntityId, customer.id);
  return { tenantId, db, stockId: stock.id };
}

async function signDocument(
  db: PrismaService,
  tenantId: string,
  siteId: string,
  legalEntityId: string,
  customerId: string,
): Promise<void> {
  const connection = await db.autosignConnection.create({
    data: {
      tenant_id: tenantId,
      legal_entity_id: legalEntityId,
      base_url: 'https://autosign.example.com',
      api_user_id: 'synthetic',
      api_key_envelope: 'envelope:test',
    },
  });
  const template = await db.privacyDeclarationTemplate.create({
    data: {
      tenant_id: tenantId,
      legal_entity_id: legalEntityId,
      customer_type: 'PRIVATE',
    },
  });
  const version = await db.privacyDeclarationTemplateVersion.create({
    data: {
      tenant_id: tenantId,
      template_id: template.id,
      version_number: 1,
      notice_text_version: '1',
      consent_text_version: '1',
      pdf_file_name: 'synthetic.pdf',
      pdf_size_bytes: 4,
      pdf_sha256: 'a'.repeat(64),
      pdf_bytes: Buffer.from('%PDF'),
    },
  });
  await db.signatureRequest.create({
    data: {
      tenant_id: tenantId,
      site_id: siteId,
      legal_entity_id: legalEntityId,
      connection_id: connection.id,
      kind: 'CUSTOMER_PRIVACY_DECLARATION',
      privacy_template_version_id: version.id,
      customer_id: customerId,
      channel: 'TABLET',
      status: 'SIGNED',
      external_folder_id: `folder-${tenantId}`,
      document_sha256: 'b'.repeat(64),
      signed_pdf_sha256: 'c'.repeat(64),
      signed_at: new Date(),
    },
  });
}
