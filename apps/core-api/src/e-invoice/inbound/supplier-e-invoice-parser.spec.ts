import { describe, expect, it } from '@jest/globals';
import {
  ciiInvoice,
  type SampleInvoice,
  ublInvoice,
  XRECHNUNG_GUIDELINE,
  ZUGFERD_GUIDELINE,
} from '../../../test/support/supplier-e-invoice-samples.js';
import { parseSupplierEInvoice } from './supplier-e-invoice-parser.js';
import {
  detectInvoiceSyntax,
  looksLikeXml,
  SUPPLIER_XML_MAX_BYTES,
  type SupplierXmlRejection,
  SupplierXmlRejectedError,
} from './supplier-e-invoice-xml.js';

const FACTS = {
  number: 'RE-2027-0815',
  issueDate: '2027-01-15',
  typeCode: '380',
  currency: 'EUR',
  sellerName: 'Teile Groß & Söhne GmbH',
  sellerVatId: 'DE123456789',
  sellerTaxNumber: '12/345/67890',
  buyerName: 'Autohaus Muster GmbH',
  buyerVatId: 'DE987654321',
  grandTotal: '119.00',
};

function rejection(xml: Buffer | string): SupplierXmlRejection | null {
  try {
    parseSupplierEInvoice(Buffer.from(xml));
    return null;
  } catch (error) {
    if (error instanceof SupplierXmlRejectedError) return error.code;
    throw error;
  }
}

const replaced = (xml: Buffer, from: string, to: string) =>
  Buffer.from(xml.toString('utf8').replace(from, to));

describe('parseSupplierEInvoice (AUT-4301)', () => {
  const buyerVatId = FACTS.buyerVatId;

  it('reads the facts of a CII invoice', () => {
    expect(parseSupplierEInvoice(ciiInvoice({ buyerVatId }))).toEqual({
      syntax: 'CII',
      facts: { ...FACTS, guidelineId: ZUGFERD_GUIDELINE },
    });
  });

  it('reads the same facts of a UBL invoice', () => {
    expect(parseSupplierEInvoice(ublInvoice({ buyerVatId }))).toEqual({
      syntax: 'UBL',
      facts: { ...FACTS, guidelineId: XRECHNUNG_GUIDELINE },
    });
  });

  it('reads the type of a UBL credit note', () => {
    const { facts } = parseSupplierEInvoice(ublInvoice({}, 'CreditNote'));
    expect(facts.typeCode).toBe('381');
  });

  it('leaves out values that are no date or amount', () => {
    const { facts } = parseSupplierEInvoice(
      replaced(ciiInvoice(), '119.00', '1.19,00'),
    );
    expect(facts.grandTotal).toBeNull();
    for (const xml of [
      replaced(ciiInvoice(), '20270115', '20270230'),
      // The database has no year 0.
      replaced(ciiInvoice(), '20270115', '00000101'),
      replaced(ublInvoice(), '2027-01-15', '0000-01-01'),
    ]) {
      expect(parseSupplierEInvoice(xml).facts.issueDate).toBeNull();
    }
  });

  it.each<[string, (sample: SampleInvoice) => Buffer]>([
    ['CII', ciiInvoice],
    ['UBL', ublInvoice],
  ])('decodes character references in a %s invoice', (_syntax, build) => {
    const { facts } = parseSupplierEInvoice(
      build({
        number: 'RE&#45;1',
        sellerName: '&lt;M&#xFC;ller&gt; &amp;#252;',
        buyerName: 'Autohaus M&#252;ller GmbH',
      }),
    );
    expect(facts).toMatchObject({
      number: 'RE-1',
      sellerName: '<Müller> &#252;',
      buyerName: 'Autohaus Müller GmbH',
    });
  });

  it.each([
    ['DOCTYPE', '<!DOCTYPE Invoice>'],
    ['ENTITY', '<!DOCTYPE a [<!ENTITY x "y">]>'],
    ['external entity', '<!DOCTYPE a SYSTEM "http://example.test/a.dtd">'],
  ])('refuses a %s before parsing', (_name, declaration) => {
    const xml = replaced(ublInvoice(), '<Invoice', `${declaration}<Invoice`);
    expect(rejection(xml)).toBe('XML_DECLARATION_FORBIDDEN');
  });

  it.each<[SupplierXmlRejection, Buffer | string]>([
    ['XML_TOO_LARGE', Buffer.alloc(SUPPLIER_XML_MAX_BYTES + 1, ' ')],
    ['XML_ENCODING_UNSUPPORTED', Buffer.from('\ufeff<a/>', 'utf16le')],
    ['XML_ENCODING_UNSUPPORTED', '<?xml version="1.0" encoding="latin1"?><a/>'],
    ['XML_MALFORMED', '<a><b></a>'],
    ['XML_MALFORMED', `${'<a>'.repeat(200)}${'</a>'.repeat(200)}`],
    ['XML_MALFORMED', '<a>&#0;</a>'],
    ['XML_MALFORMED', '<a>&#x110000;</a>'],
    ['UNSUPPORTED_PROFILE', '<Invoice xmlns="urn:other"/>'],
    ['UNSUPPORTED_PROFILE', '<order/>'],
  ])('answers %s', (code, xml) => {
    expect(rejection(xml)).toBe(code);
  });
});

describe('invoice detection (AUT-4301)', () => {
  it('needs the root element and its namespace', () => {
    expect(detectInvoiceSyntax(ciiInvoice())).toBe('CII');
    expect(detectInvoiceSyntax(ublInvoice())).toBe('UBL');
    expect(detectInvoiceSyntax(Buffer.from('<Invoice/>'))).toBeNull();
    // A comment is no root element.
    const commented = ublInvoice()
      .toString('utf8')
      .replace(/<Invoice .*?>/, '<!-- $& -->');
    expect(detectInvoiceSyntax(Buffer.from(commented))).toBeNull();
  });

  it('finds a UTF-16 invoice, which is then refused', () => {
    const utf16 = Buffer.from(`\ufeff${ciiInvoice().toString()}`, 'utf16le');
    for (const xml of [utf16, Buffer.from(utf16).swap16()]) {
      expect(detectInvoiceSyntax(xml)).toBe('CII');
      expect(rejection(xml)).toBe('XML_ENCODING_UNSUPPORTED');
    }
  });

  it('knows XML from other files', () => {
    expect(looksLikeXml(ublInvoice())).toBe(true);
    expect(looksLikeXml(Buffer.from('\ufeff<a/>'))).toBe(true);
    expect(looksLikeXml(Buffer.from('\ufeff<a/>', 'utf16le'))).toBe(true);
    expect(looksLikeXml(Buffer.from('\ufefftext', 'utf16le'))).toBe(false);
    expect(looksLikeXml(Buffer.from('%PDF-1.7'))).toBe(false);
    expect(looksLikeXml(Buffer.from('a < b'))).toBe(false);
  });
});
