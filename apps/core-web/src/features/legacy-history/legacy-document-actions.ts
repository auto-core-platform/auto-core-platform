import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import { fetchLegacyDocumentPdf, type LegacyDocumentDetail } from '@/api/legacy-documents'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from '@/features/actions/entity-action'
import { triggerBlobDownload } from '@/lib/download'
import { buildLegacyCorrectionPath } from './legacy-history-model'

export function createLegacyDocumentActions(t: TFunction) {
  const downloadPdf: EntityActionDefinition<LegacyDocumentDetail, undefined> = {
    id: ids.legacyDocumentDownloadPdf,
    kind: 'run',
    label: t('legacyHistory.pdf'),
    isAllowedForRole: () => true,
    isEnabled: (doc) => doc.has_pdf,
    run: async (doc) => {
      triggerBlobDownload(await fetchLegacyDocumentPdf(doc.id), `${doc.doc_no}.pdf`)
    },
  }
  const createCorrection: EntityActionDefinition<LegacyDocumentDetail, NavigateFunction> = {
    id: ids.legacyDocumentCreateCorrection,
    kind: 'run',
    label: t('legacyHistory.correction'),
    isAllowedForRole: () => true,
    isEnabled: () => true,
    run: (doc, navigate) => navigate(buildLegacyCorrectionPath(doc)),
  }
  return { downloadPdf, createCorrection }
}
