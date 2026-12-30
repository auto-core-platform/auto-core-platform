import { describe, expect, it } from '@jest/globals';
import {
  ciiInvoice,
  pdfWithAttachments,
  ublInvoice,
} from '../../../test/support/supplier-e-invoice-samples.js';
import { extractEmbeddedInvoiceXml } from './supplier-e-invoice-pdf.js';

const note = { name: 'factur-x.xml', content: Buffer.from('<note/>') };

describe('extractEmbeddedInvoiceXml (AUT-4301)', () => {
  it('finds the invoice by content, not by file name', async () => {
    const xml = ciiInvoice();
    await expect(
      extractEmbeddedInvoiceXml(
        pdfWithAttachments([note, { name: 'anhang.bin', content: xml }]),
      ),
    ).resolves.toEqual({ kind: 'XML', xml });
  }, 30_000);

  it('answers NONE without an invoice inside', async () => {
    await expect(
      extractEmbeddedInvoiceXml(pdfWithAttachments([note])),
    ).resolves.toEqual({ kind: 'NONE' });
  }, 30_000);

  it.each([
    ['two names', 'a.xml', 'b.xml'],
    ['one name', 'factur-x.xml', 'factur-x.xml'],
  ])(
    'does not choose between two invoices with %s',
    async (_name, first, second) => {
      const pdf = pdfWithAttachments([
        { name: first, content: ciiInvoice() },
        { name: second, content: ublInvoice() },
      ]);
      await expect(extractEmbeddedInvoiceXml(pdf)).resolves.toEqual({
        kind: 'REJECTED',
        finding: 'AMBIGUOUS_PAYLOAD',
      });
    },
    30_000,
  );

  it('takes the invoice next to another file with the same name', async () => {
    const xml = ciiInvoice();
    const pdf = pdfWithAttachments([{ ...note, content: xml }, note]);
    await expect(extractEmbeddedInvoiceXml(pdf)).resolves.toEqual({
      kind: 'XML',
      xml,
    });
  }, 30_000);

  it.each([
    ['broken', Buffer.from('%PDF-1.7 broken')],
    ['encrypted', pdfWithAttachments([note], { encrypted: true })],
  ])(
    'reports a PDF that is %s',
    async (_name, pdf) => {
      await expect(extractEmbeddedInvoiceXml(pdf)).resolves.toEqual({
        kind: 'REJECTED',
        finding: 'PDF_UNREADABLE',
      });
    },
    30_000,
  );
});
