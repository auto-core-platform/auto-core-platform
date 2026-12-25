import { ExternalLink } from 'lucide-react'
import type { TFunction } from 'i18next'

import { openDocumentInNewTab } from '@/lib/open-document'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type PdfPreviewActionContext = { pdf: Blob; fileName: string }

/** The shown preview in a new tab: iOS Safari shows only the first page of a framed PDF (ADR-0055). */
export function createPdfPreviewActions(
  t: TFunction<'common'>,
): EntityActionDefinition<object, PdfPreviewActionContext>[] {
  return [
    {
      id: ENTITY_ACTION_IDS.pdfPreviewOpenInNewTab,
      kind: 'run',
      label: t('pdfPreview.openInNewTab'),
      icon: ExternalLink,
      isAllowed: () => true,
      isEnabled: () => true,
      // The blob is already loaded, so the tab opens inside the click. A blocked popup downloads the file instead.
      run: (_record, { pdf, fileName }) => openDocumentInNewTab(async () => pdf, fileName),
    },
  ]
}
