/**
 * A German seller under ZUGFeRD with one buyer and one stocked article, and the documents the
 * hybrid specs issue (AUT-4298).
 */
import { createHash, randomUUID } from 'node:crypto';
import request from 'supertest';
import { DEFAULT_DOCUMENT_BRAND_THEME } from '../../src/document-branding/theme-v1.js';
import { logoPng } from '../../src/pdf-typst/typst-pdf.spec.support.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from '../invoice-snapshot-v2-test-utils.js';
import { completeEInvoiceSeller } from './e-invoice-seller.js';
import type { createVehicleStockSuite } from './vehicle-stock-suite.js';

type Suite = Awaited<ReturnType<typeof createVehicleStockSuite>>;

export async function createHybridDocuments(
  suite: Suite,
  profile: string,
  removeDocuments: () => Promise<void>,
) {
  const send = (method: 'post' | 'put', url: string) =>
    request(suite.app.getHttpServer())
      [method](url)
      .set('Authorization', `Bearer ${suite.authToken}`);
  let customerId = '';
  let catalogItemId = '';
  let sellerName = '';

  const letterhead = (headerText: string, footerText: string) => ({
    ...DEFAULT_DOCUMENT_BRAND_THEME,
    headerBand: 'primary' as const,
    footerBand: 'secondary' as const,
    headerText,
    footerText,
  });

  /** A brand profile with a logo, so that issuing freezes a letterhead. */
  async function seedLetterhead() {
    const { prisma, tenantId, legalEntityId } = suite;
    const owned = { tenant_id: tenantId, legal_entity_id: legalEntityId };
    const asset = await prisma.documentBrandAsset.create({
      data: {
        ...owned,
        purpose: 'LOGO',
        state: 'READY',
        bucket: 'e2e-brand-assets',
        object_key: `logos/${tenantId}/${randomUUID()}.png`,
        object_generation: '1',
        sha256: createHash('sha256').update(logoPng).digest('hex'),
        byte_length: logoPng.length,
        detected_mime_type: 'image/png',
        pixel_width: 120,
        pixel_height: 40,
      },
    });
    await prisma.documentBrandProfile.create({
      data: {
        ...owned,
        active_revision: 1,
        active_theme: {
          ...letterhead('Alter Briefkopf', 'Alte Fusszeile'),
          logoAssetId: asset.id,
        },
        active_logo_asset_id: asset.id,
      },
    });
  }

  async function seedSellerAndBuyer() {
    const { prisma, tenantId, legalEntityId } = suite;
    const owned = { tenant_id: tenantId, legal_entity_id: legalEntityId };
    await seedReadySellerAndAccountingProfile(prisma, tenantId, {
      countryIso: 'DE',
      taxRate: '19.00',
    });
    await completeEInvoiceSeller(prisma, legalEntityId);
    sellerName = (
      await prisma.legalEntity.findUniqueOrThrow({
        where: { id: legalEntityId },
      })
    ).name;
    await seedLetterhead();
    await prisma.legalEntityFinanceSettings.upsert({
      where: {
        tenant_id_legal_entity_id: owned,
      },
      create: owned,
      update: {},
    });
    await prisma.legalEntityEInvoiceSetting.create({
      data: {
        ...owned,
        entitled: true,
        enabled: true,
        profile_codes: [profile],
      },
    });
    customerId = (await seedInvoiceReadyCustomer(prisma, tenantId)).id;
    await prisma.customer.update({
      where: { id: customerId },
      data: { type: 'COMPANY', address_country: 'DE' },
    });
    await prisma.eInvoiceRecipientRequirement.create({
      data: {
        ...owned,
        customer_id: customerId,
        customer_type: 'B2B',
        established_in_germany: true,
        required_profile: profile,
        electronic_address: 'eingang@kunde.example',
        electronic_address_scheme: 'EM',
        buyer_reference: '04011000-12345-34',
      },
    });
    const item = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `AUT4298-${randomUUID()}`,
        name: 'Bremsbelag',
        cost_price: 10,
        retail_price: 100,
        unit: 'pcs',
      },
    });
    catalogItemId = item.id;
    const site = await prisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId, code: 'MAIN' },
    });
    const location = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        code: `AUT4298-${randomUUID().slice(0, 8)}`,
        name: 'Lager',
        type: 'warehouse',
        site_id: site.id,
      },
    });
    await prisma.inventoryStock.create({
      data: {
        tenant_id: tenantId,
        catalog_item_id: catalogItemId,
        site_id: site.id,
        location_id: location.id,
        quantity_on_hand: 1000,
      },
    });
  }

  async function issuedInvoice(quantity: number) {
    const order = await send('post', '/api/sales-orders')
      .send({
        customer_id: customerId,
        items: [
          {
            description: 'Bremsbelag',
            quantity,
            unit_price: 100,
            tax_rate: 19,
            catalog_item_id: catalogItemId,
          },
        ],
      })
      .expect(201);
    const draft = await send(
      'post',
      `/api/sales-orders/${order.body.id}/create-invoice`,
    ).expect(201);
    await send('put', `/api/sales/invoices/${draft.body.id}/finalize`).expect(
      200,
    );
    return suite.prisma.invoice.findFirstOrThrow({
      where: { id: draft.body.id as string },
      include: { items: true },
    });
  }

  /** One invoice of one piece, or a credit note for one of the two pieces of an invoice. */
  async function issued(kind: 'invoice' | 'credit note') {
    if (kind === 'invoice') {
      const invoice = await issuedInvoice(1);
      return {
        parent: { invoice_id: invoice.id } as
          { invoice_id: string } | { credit_note_id: string },
        facts: [invoice.invoice_number!],
      };
    }
    const original = await issuedInvoice(2);
    // The original's own documents are not under test.
    await removeDocuments();
    const draft = await send(
      'post',
      `/api/invoices/${original.id}/credit-notes`,
    )
      .send({
        date: (original.snapshot as { date: string }).date,
        reason: 'Kratzer',
        mode: 'PARTIAL',
        lines: [{ originalItemId: original.items[0].id, quantity: '1' }],
      })
      .expect(201);
    const id = draft.body.id as string;
    await send('post', `/api/credit-notes/${id}/finalize`)
      .send({ expectedVersion: 1, idempotencyKey: `aut4298-${id}` })
      .expect(201);
    const note = await suite.prisma.creditNote.findFirstOrThrow({
      where: { id },
    });
    return {
      parent: { credit_note_id: id },
      facts: [note.credit_number!, original.invoice_number!],
    };
  }

  async function editMasterData() {
    await suite.prisma.customer.update({
      where: { id: customerId },
      data: { company_name: 'Umbenannt AG', address_city: 'Hamburg' },
    });
    await suite.prisma.catalogItem.update({
      where: { id: catalogItemId },
      data: { name: 'Umbenannter Artikel', retail_price: 999 },
    });
    await suite.prisma.legalEntity.update({
      where: { id: suite.legalEntityId },
      data: { name: 'Umbenannt Verkauf AG' },
    });
    await suite.prisma.documentBrandProfile.updateMany({
      where: { legal_entity_id: suite.legalEntityId },
      data: {
        active_revision: 2,
        active_theme: {
          ...letterhead('Umbenannt Briefkopf', 'Umbenannt Fusszeile'),
          logoAssetId: null,
        },
        active_logo_asset_id: null,
      },
    });
  }

  await seedSellerAndBuyer();

  async function resetMasterData() {
    await suite.prisma.customer.update({
      where: { id: customerId },
      data: { company_name: 'Muster Einkauf GmbH', address_city: 'Berlin' },
    });
    await suite.prisma.legalEntity.update({
      where: { id: suite.legalEntityId },
      data: { name: sellerName },
    });
    await suite.prisma.documentBrandProfile.deleteMany({
      where: { legal_entity_id: suite.legalEntityId },
    });
    await seedLetterhead();
  }

  return { issued, editMasterData, resetMasterData };
}
