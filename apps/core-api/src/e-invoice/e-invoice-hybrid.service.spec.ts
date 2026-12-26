import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { createHash } from 'node:crypto';
import { resolveSecretKek } from '../common/crypto/secret-envelope.js';
import type { DocumentBrandingAssetStorage } from '../document-branding/document-branding-asset-storage.js';
import type { InvoicePdfRenderer } from '../invoices/invoice-pdf.renderer.js';
import { hashInvoiceSnapshot } from '../invoices/invoice-snapshot-hash.js';
import { TypstRenderError } from '../pdf-typst/typst-render.error.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { EInvoiceHybridService } from './e-invoice-hybrid.service.js';
import { sealEInvoiceStage } from './e-invoice-stage.js';

const LOGO = Buffer.from('frozen logo');
const XML = Buffer.from('<xml/>');
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

const creditSnapshot = (branding?: object) => ({
  schema_version: 2,
  document_kind: 'CREDIT_NOTE',
  credit_title: 'Stornorechnung',
  original_document: {},
  items: [],
  ...(branding ? { template_version: 'invoice-brand-v1', branding } : {}),
});

const frozenBranding = {
  logo: { bucket: 'b', key: 'k', generation: '1', sha256: sha(LOGO) },
};

describe('EInvoiceHybridService', () => {
  const previousKey = process.env.SECRET_ENCRYPTION_KEY;

  beforeAll(() => {
    process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  });

  afterAll(() => {
    if (previousKey === undefined) delete process.env.SECRET_ENCRYPTION_KEY;
    else process.env.SECRET_ENCRYPTION_KEY = previousKey;
  });

  /** A document whose render ends in `failure`: a credit note, or an invoice. The fake offers no brand profile. */
  function setUp(options: {
    branding?: object;
    storedLogo?: () => Promise<Buffer>;
    failure?: Error;
    xmlSha256?: string;
    invoiceSnapshot?: object;
  }) {
    const invoiceId = options.invoiceSnapshot ? 'invoice-1' : null;
    const snapshot =
      options.invoiceSnapshot ?? creditSnapshot(options.branding);
    const updateMany = jest.fn<(args: unknown) => Promise<unknown>>();
    const render = jest
      .fn<InvoicePdfRenderer['render']>()
      .mockRejectedValue(options.failure ?? new Error('stop after render'));
    const document = {
      id: 'document-1',
      profile_code: 'ZUGFERD_EN16931',
      invoice_id: invoiceId,
      credit_note_id: invoiceId ? null : 'note-1',
      snapshot_sha256: hashInvoiceSnapshot(snapshot),
      xml_sha256: options.xmlSha256 ?? sha(XML),
      artifacts: [],
      stages: [
        {
          kind: 'XML',
          encrypted_bytes: sealEInvoiceStage({
            tenantId: 'tenant-1',
            documentId: 'document-1',
            kind: 'XML',
            bytes: XML,
            kek: resolveSecretKek()!,
          }),
        },
      ],
    };
    const prisma = {
      eInvoiceDocument: { findFirst: async () => document },
      eInvoiceDispatch: { updateMany },
      client: {
        invoice: {
          findFirstOrThrow: async () => ({ id: invoiceId, snapshot }),
          findFirst: async () => ({
            id: invoiceId,
            invoice_number: 'RE-1',
            snapshot,
          }),
        },
        creditNote: {
          findFirstOrThrow: async () => ({
            id: 'note-1',
            credit_number: 'GS-1',
            snapshot,
          }),
        },
      },
    };
    const service = new EInvoiceHybridService(
      prisma as unknown as PrismaService,
      { render } as unknown as InvoicePdfRenderer,
      {
        readGeneration: options.storedLogo ?? (async () => LOGO),
      } as unknown as DocumentBrandingAssetStorage,
    );
    const build = () => service.buildHybrid('tenant-1', 'document-1');
    return { build, render, updateMany };
  }

  const quarantinedAs = (rule: string) =>
    expect.objectContaining({
      data: expect.objectContaining({
        state: 'QUARANTINED',
        error_code: rule,
      }),
    });

  it.each([
    [
      'the frozen logo no longer has its digest',
      'HYBRID_RENDER_INPUT',
      {
        branding: frozenBranding,
        storedLogo: async () => Buffer.from('another logo'),
      },
    ],
    [
      'the renderer rejects the input for good',
      'HYBRID_RENDER_FAILED',
      { failure: new TypstRenderError('COMPILE_FAILED', 'rejected') },
    ],
    [
      'the staged XML is not the committed one',
      'HYBRID_XML_DIGEST',
      { xmlSha256: sha(Buffer.from('<other/>')) },
    ],
  ])('quarantines when %s', async (_case, rule, options) => {
    const { build, updateMany } = setUp(options);

    await build();

    expect(updateMany).toHaveBeenCalledWith(quarantinedAs(rule));
  });

  it.each([
    [
      'the renderer timed out',
      { failure: new TypstRenderError('TIMEOUT', 'deadline') },
    ],
    [
      'the branding bucket cannot be read',
      {
        branding: frozenBranding,
        storedLogo: async () => Promise.reject(new Error('unreachable')),
      },
    ],
  ])('stays retryable when %s', async (_case, options) => {
    const { build, updateMany } = setUp(options);

    await expect(build()).rejects.toThrow();

    expect(updateMany).not.toHaveBeenCalled();
  });

  it('prints the parts discount in the PDF even if the invoice hides it, as the XML does (AUT-4354)', async () => {
    const snapshot = {
      schema_version: 2,
      document_kind: 'INVOICE',
      site_id: 'site-1',
      legal_entity_id: 'le-1',
      currency: 'EUR',
      seller: { name: 'E2E GmbH' },
      customer: {},
      date: '2026-09-20',
      due_date: '2026-10-04',
      items: [
        {
          description: 'Brake pad',
          quantity: '100.000',
          unit_price: '10.33',
          tax_rate: '19.00',
          line_discount_type: 'PERCENTAGE',
          line_discount_value: '15.00',
          net: '878.05',
          tax: '166.83',
          gross: '1044.88',
        },
      ],
      tax_breakdown: [],
      total_net: '878.05',
      total_tax: '166.83',
      total_gross: '1044.88',
      notes: null,
      tax_mode: 'STANDARD',
      snapshot_created_at: '2026-09-20T12:00:00.000Z',
      hide_parts_discount: true,
    };
    const { build, render } = setUp({ invoiceSnapshot: snapshot });

    await expect(build()).rejects.toThrow('stop after render');

    const [, rendered] = render.mock.calls[0];
    expect(rendered.items[0]).toMatchObject({
      unit_price: '10.33',
      line_discount_type: 'PERCENTAGE',
      line_discount_value: '15.00',
    });
  });

  it('renders a credit note without a frozen letterhead neutrally', async () => {
    const { build, render } = setUp({});

    await expect(build()).rejects.toThrow('stop after render');

    const [, snapshot, assets] = render.mock.calls[0];
    expect(snapshot.branding).toBeUndefined();
    expect(assets).toEqual({ logoPng: undefined });
  });
});
