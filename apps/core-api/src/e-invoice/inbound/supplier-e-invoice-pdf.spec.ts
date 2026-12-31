import { describe, expect, it } from '@jest/globals';
import {
  ciiInvoice,
  pdfWithAttachments,
  ublInvoice,
} from '../../../test/support/supplier-e-invoice-samples.js';
import { readSupplierFile } from './supplier-e-invoice-pdf.js';

const TIMEOUT_MS = 30_000;
const note = { name: 'notiz.xml', content: Buffer.from('<note/>') };

const readPdf = (pdf: Buffer) => readSupplierFile(pdf, true);

describe('readSupplierFile (AUT-4301, AUT-4302)', () => {
  it(
    'finds the invoice of a PDF by content, not by file name',
    async () => {
      const xml = ciiInvoice();
      await expect(
        readPdf(
          pdfWithAttachments([note, { name: 'anhang.bin', content: xml }]),
        ),
      ).resolves.toMatchObject({
        kind: 'XML',
        xml,
        reading: { parsed: { syntax: 'CII', content: { netTotal: '99.17' } } },
      });
    },
    TIMEOUT_MS,
  );

  it(
    'answers NONE without an invoice inside',
    async () => {
      await expect(readPdf(pdfWithAttachments([note]))).resolves.toEqual({
        kind: 'NONE',
      });
    },
    TIMEOUT_MS,
  );

  it(
    'reports a file with the name of an invoice that it cannot read',
    async () => {
      const order = { name: 'Factur-X.xml', content: Buffer.from('<order/>') };
      await expect(readPdf(pdfWithAttachments([order]))).resolves.toEqual({
        kind: 'REJECTED',
        finding: 'UNSUPPORTED_PROFILE',
      });
    },
    TIMEOUT_MS,
  );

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
      await expect(readPdf(pdf)).resolves.toEqual({
        kind: 'REJECTED',
        finding: 'AMBIGUOUS_PAYLOAD',
      });
    },
    TIMEOUT_MS,
  );

  it(
    'takes the invoice next to another file with the same name',
    async () => {
      const xml = ciiInvoice();
      const pdf = pdfWithAttachments([{ ...note, content: xml }, note]);
      await expect(readPdf(pdf)).resolves.toMatchObject({ kind: 'XML', xml });
    },
    TIMEOUT_MS,
  );

  it.each([
    ['broken', Buffer.from('%PDF-1.7 broken')],
    ['encrypted', pdfWithAttachments([note], { encrypted: true })],
  ])(
    'reports a PDF that is %s',
    async (_name, pdf) => {
      await expect(readPdf(pdf)).resolves.toEqual({
        kind: 'REJECTED',
        finding: 'PDF_UNREADABLE',
      });
    },
    TIMEOUT_MS,
  );

  it(
    'reads an XML file and keeps the reason when it cannot',
    async () => {
      const xml = ublInvoice();
      await expect(readSupplierFile(xml, false)).resolves.toMatchObject({
        kind: 'XML',
        xml,
        reading: { parsed: { syntax: 'UBL' } },
      });
      const broken = Buffer.from('<a><b></a>');
      await expect(readSupplierFile(broken, false)).resolves.toEqual({
        kind: 'XML',
        xml: broken,
        reading: { rejection: 'XML_MALFORMED' },
      });
    },
    TIMEOUT_MS,
  );

  it(
    'keeps answering while a start tag with megabytes of spaces is read',
    async () => {
      const xml = Buffer.from(
        ublInvoice()
          .toString('utf8')
          .replace('<Invoice ', `<Invoice${' '.repeat(3 * 1024 * 1024)}`),
      );
      let ticks = 0;
      const timer = setInterval(() => (ticks += 1), 20);
      // Read or stopped by the time limit: both are fine, only this process must stay free.
      await readSupplierFile(xml, false).catch(() => null);
      clearInterval(timer);
      expect(ticks).toBeGreaterThan(0);
    },
    TIMEOUT_MS,
  );
});
