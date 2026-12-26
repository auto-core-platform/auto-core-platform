import type { DisplayLanguage } from '../../common/i18n/display-language.js';
import {
  plainBranding,
  type TypstDocument,
} from '../../pdf-typst/typst-document.js';
import {
  cancellationText,
  type CancellationMessage,
} from './part-cancellation.rules.js';

/** The request as a PDF: the same words as the e-mail. */
export function buildCancellationDocument(
  tenantId: string,
  data: CancellationMessage,
  language: DisplayLanguage,
): TypstDocument {
  const { subject, text } = cancellationText(data, language);
  return {
    snapshot: {
      schema_version: 2,
      tenant_id: tenantId,
      locale: language,
      title: subject,
      issued_on: new Date().toISOString().slice(0, 10),
      footer: { label: subject, page_numbers: true },
      watermark: null,
      branding: plainBranding(),
      blocks: [
        { type: 'title', text: subject },
        { type: 'text', text },
      ],
    },
  };
}
