import { describe, expect, it } from 'vitest';
import {
  operationFromSoapAction,
  parseSoapCall,
  SoapRequestRejectedError,
} from './soap-xml.js';

const wrap = (body: string, prefix = '') =>
  `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">${prefix}<s:Body>${body}</s:Body></s:Envelope>`;

const reason = (xml: string) => {
  try {
    parseSoapCall(xml);
  } catch (error) {
    return (error as SoapRequestRejectedError).reason;
  }
  return undefined;
};

describe('parseSoapCall', () => {
  it('dispatches on the first child of the body and reads strings only', () => {
    const call = parseSoapCall(
      wrap(
        `<GetArticles xmlns="http://autoscan.cssteam.at"><request><InstallationId>0012</InstallationId><UserId>u-1</UserId></request></GetArticles>`,
      ),
    );
    expect(call).toEqual({
      operation: 'GetArticles',
      request: { InstallationId: '0012', UserId: 'u-1' },
    });
  });

  it('decodes the predefined entities', () => {
    const call = parseSoapCall(
      wrap(`<Op><request><UserId>a&amp;b</UserId></request></Op>`),
    );
    expect(call.request['UserId']).toBe('a&b');
  });

  it('rejects a DOCTYPE and entity declarations before parsing', () => {
    expect(
      reason(
        `<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>` +
          wrap(`<Op><request>&xxe;</request></Op>`),
      ),
    ).toBe('declaration');
    expect(reason(wrap(`<!ENTITY a "b"><Op/>`))).toBe('declaration');
  });

  it('allows comments and CDATA', () => {
    const call = parseSoapCall(
      wrap(
        `<!-- c --><Op><request><UserId><![CDATA[x<y]]></UserId></request></Op>`,
      ),
    );
    expect(call.request['UserId']).toBe('x<y');
  });

  it('rejects malformed XML and non-SOAP documents', () => {
    expect(reason('<a><b></a>')).toBe('malformed');
    expect(reason('')).toBe('malformed');
    expect(reason('<root><x/></root>')).toBe('not_soap');
    expect(reason(wrap(''))).toBe('not_soap');
  });

  it('rejects an operation name that is not an identifier', () => {
    expect(reason(wrap(`<a-b/>`))).toBe('not_soap');
  });

  it('rejects very deep nesting', () => {
    const deep = '<a>'.repeat(200) + '</a>'.repeat(200);
    expect(reason(wrap(`<Op><request>${deep}</request></Op>`))).toBe(
      'malformed',
    );
  });
});

describe('operationFromSoapAction', () => {
  it.each([
    ['"http://autoscan.cssteam.at/GetHealth"', 'GetHealth'],
    ['http://autoscan.cssteam.at/GetArticles', 'GetArticles'],
    ['urn:x#Op', 'Op'],
    ['""', undefined],
    ['', undefined],
    [undefined, undefined],
  ])('%s -> %s', (header, expected) => {
    expect(operationFromSoapAction(header)).toBe(expected);
  });
});
