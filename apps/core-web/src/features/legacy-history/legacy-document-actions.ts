import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import { fetchLegacyDocumentPdf, type LegacyDocumentDetail } from '@/api/legacy-documents'
import { can } from '@/access/access'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from '@/features/actions/entity-action'
import { triggerBlobDownload } from '@/lib/download'
import { buildLegacyCorrectionPath } from './legacy-history-model'

/** `id` is the id of the customer or vehicle page the document is shown on, so Cmd+K finds it there. */
export type LegacyActionRecord = { id: string; doc: LegacyDocumentDetail }

export function createLegacyDocumentActions(t: TFunction) {
  const downloadPdf: EntityActionDefinition<LegacyActionRecord, NavigateFunction> = {
    id: ids.legacyDocumentDownloadPdf,
    kind: 'run',
    label: t('legacyHistory.pdf'),
    isAllowed: (access) => can(access, 'legacy_document.read'),
    isEnabled: ({ doc }) => doc.has_pdf,
    run: async ({ doc }) => {
      triggerBlobDownload(await fetchLegacyDocumentPdf(doc.id), `${doc.doc_no}.pdf`)
    },
  }
  const createCorrection: EntityActionDefinition<LegacyActionRecord, NavigateFunction> = {
    id: ids.legacyDocumentCreateCorrection,
    kind: 'navigate',
    label: t('legacyHistory.correction'),
    isAllowed: (access) => can(access, 'sales.order.create'),
    isEnabled: () => true,
    // After a microtask so a `?action=` link removes its own param first and cannot undo this navigation.
    run: ({ doc }, navigate) => queueMicrotask(() => navigate(buildLegacyCorrectionPath(doc))),
  }
  return { downloadPdf, createCorrection }
}
