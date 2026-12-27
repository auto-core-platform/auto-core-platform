import type { DisplayLanguage } from '../../common/i18n/display-language.js';
import type { TypstDocument } from '../../pdf-typst/typst-document.js';
import { buildMessageDocument } from '../purchase-mail.shared.js';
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
  return buildMessageDocument(
    tenantId,
    language,
    cancellationText(data, language),
  );
}
