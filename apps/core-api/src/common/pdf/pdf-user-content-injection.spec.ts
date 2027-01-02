import { beforeAll, describe, expect, it } from 'vitest';
import { documentText } from '../../invoices/invoice-pdf.spec.support.js';
import type { TypstDocument } from '../../pdf-typst/typst-document.js';
import {
  inspectPdf,
  installTypst,
} from '../../pdf-typst/typst-pdf.spec.support.js';
import { TypstRenderer } from '../../pdf-typst/typst-renderer.js';
import { PDF_USER_CONTENT_INJECTION_PAYLOADS } from './pdf-user-content-injection.fixture.js';
import {
  buildInvoiceInjectionDocument,
  buildKaufvertragInjectionDocument,
  buildWarrantyClaimInjectionDocument,
  buildWorkshopEstimateInjectionDocument,
} from './pdf-user-content-injection.spec.support.js';

/** Without whitespace, because a long payload may wrap inside a table cell. */
const compact = (text: string) => text.replace(/\s/g, '');

async function expectPrintedAsLiteralText(document: TypstDocument) {
  const { pages } = await inspectPdf(
    await new TypstRenderer().render({
      tenantId: document.snapshot.tenant_id,
      snapshot: document.snapshot,
    }),
  );
  const printed = compact(pages.map((page) => page.text).join(''));
  for (const payload of PDF_USER_CONTENT_INJECTION_PAYLOADS) {
    expect(documentText(document)).toContain(payload);
    expect(printed).toContain(compact(payload));
  }
}

describe('PDF user content injection (AUT-974)', () => {
  beforeAll(() => {
    installTypst();
  }, 180_000);

  it.each([
    ['invoice', buildInvoiceInjectionDocument],
    ['kaufvertrag', buildKaufvertragInjectionDocument],
    ['workshop estimate', buildWorkshopEstimateInjectionDocument],
    ['warranty claim', buildWarrantyClaimInjectionDocument],
  ])(
    'prints script and xml payloads as literal text in the %s',
    async (_name, build) => {
      await expectPrintedAsLiteralText(build());
    },
  );
});
